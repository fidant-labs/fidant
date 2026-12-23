import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import {
  BLOB_TYPE,
  BlobSink,
  canPickFolder,
  canPickSaveFile,
  createFolderSinks,
  createSink,
  FileSystemSink,
  filesGoTo,
  isPickerCancel,
  isPickerLapsed,
  type SaveWritable,
  type ShowDirectoryPicker,
  type ShowSaveFilePicker,
  savedAs,
} from "./sink.ts";

test("BlobSink keeps every byte in order across folds", async () => {
  const sink = new BlobSink(1000);
  const chunks = [10, 999, 1, 1500, 0, 3000, 7].map((n) => new Uint8Array(randomBytes(n)));
  for (const chunk of chunks) {
    await sink.write(chunk);
  }
  const blob = await sink.close();
  const expected = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    expected.set(chunk, offset);
    offset += chunk.length;
  }
  assert.equal(blob.type, BLOB_TYPE);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), expected);
});

test("BlobSink of nothing is an empty Blob", async () => {
  const blob = await new BlobSink().close();
  assert.equal(blob.size, 0);
});

test("BlobSink refuses writes after close or abort", async () => {
  const closed = new BlobSink();
  await closed.close();
  await assert.rejects(closed.write(new Uint8Array(1)));
  const aborted = new BlobSink();
  await aborted.write(new Uint8Array(10));
  await aborted.abort();
  await aborted.abort();
  await assert.rejects(aborted.write(new Uint8Array(1)));
  await assert.rejects(aborted.close());
});

function fakeWritable() {
  const log: string[] = [];
  const writable: SaveWritable = {
    async write(data) {
      log.push(`write ${data.length}`);
    },
    async close() {
      log.push("close");
    },
    async abort() {
      log.push("abort");
    },
  };
  return { log, writable };
}

test("FileSystemSink writes through and aborts only while open", async () => {
  const done = fakeWritable();
  const sink = new FileSystemSink(done.writable);
  await sink.write(new Uint8Array(5));
  assert.equal(await sink.close(), undefined);
  await sink.abort();
  assert.deepEqual(done.log, ["write 5", "close"]);

  const failed = fakeWritable();
  const other = new FileSystemSink(failed.writable);
  await other.write(new Uint8Array(3));
  await other.abort();
  await other.abort();
  await assert.rejects(other.write(new Uint8Array(1)));
  assert.deepEqual(failed.log, ["write 3", "abort"]);
});

test("FileSystemSink removes the picked file on abort, not after close", async () => {
  const handleFor = (f: ReturnType<typeof fakeWritable>) => ({
    name: "a.bin",
    createWritable: async () => f.writable,
    async remove() {
      f.log.push("remove");
    },
  });
  const failed = fakeWritable();
  const sink = new FileSystemSink(failed.writable, handleFor(failed));
  await sink.write(new Uint8Array(3));
  await sink.abort();
  await sink.abort();
  assert.deepEqual(failed.log, ["write 3", "abort", "remove"]);

  const done = fakeWritable();
  const kept = new FileSystemSink(done.writable, handleFor(done));
  await kept.close();
  await kept.abort();
  assert.deepEqual(done.log, ["close"]);
});

test("FileSystemSink removes a file whose close failed, and on discard one already closed", async () => {
  const log: string[] = [];
  const sinkOf = (close: () => Promise<void>) =>
    new FileSystemSink(
      { ...fakeWritable().writable, close },
      {
        name: "a.bin",
        createWritable: async () => fakeWritable().writable,
        remove: async () => void log.push("remove"),
      },
    );
  const full = sinkOf(() => Promise.reject(new DOMException("No space.", "QuotaExceededError")));
  await assert.rejects(full.close(), { name: "QuotaExceededError" });
  await full.abort();
  assert.deepEqual(log, ["remove"]);

  const done = sinkOf(async () => {});
  await done.close();
  await done.discard();
  assert.deepEqual(log, ["remove", "remove"]);
});

test("a second discard leaves a new file of the same name alone", async (t) => {
  const g = globalThis as { showDirectoryPicker?: ShowDirectoryPicker };
  t.after(() => {
    delete g.showDirectoryPicker;
  });
  const folder = fakeFolder([]);
  g.showDirectoryPicker = folder.picker;
  const [sink] = (await createFolderSinks(["a.txt"])) as [FileSystemSink];
  await sink.close();
  await sink.discard();
  assert.deepEqual([...folder.files.keys()], []);
  folder.files.set("a.txt", "new");
  await sink.discard();
  assert.deepEqual([...folder.files], [["a.txt", "new"]]);
});

test("createSink falls back to a BlobSink without showSaveFilePicker", async () => {
  assert.equal(canPickSaveFile(), false);
  assert.ok((await createSink("a.bin")) instanceof BlobSink);
});

test("createSink opens the save picker synchronously", async (t) => {
  const g = globalThis as { showSaveFilePicker?: ShowSaveFilePicker };
  t.after(() => {
    delete g.showSaveFilePicker;
  });
  const names: Array<string | undefined> = [];
  const fake = fakeWritable();
  g.showSaveFilePicker = async (options) => {
    names.push(options?.suggestedName);
    return { name: "mine.bin", createWritable: async () => fake.writable };
  };
  assert.equal(canPickSaveFile(), true);
  const pending = createSink("report.bin");
  assert.deepEqual(names, ["report.bin"]);
  const sink = await pending;
  assert.ok(sink instanceof FileSystemSink);
  assert.equal(savedAs(sink, "report.bin"), "mine.bin");
  assert.equal(savedAs(sink, "mine.bin"), undefined);

  g.showSaveFilePicker = async () => {
    throw new DOMException("The user aborted a request.", "AbortError");
  };
  const cancelled = await createSink("x").catch((error: unknown) => error);
  assert.equal(isPickerCancel(cancelled), true);
});

test("isPickerLapsed tells a lapsed activation from a cancel", async (t) => {
  const g = globalThis as { showSaveFilePicker?: ShowSaveFilePicker };
  t.after(() => {
    delete g.showSaveFilePicker;
  });
  // Chromium throws at once, without the click's activation.
  g.showSaveFilePicker = () => {
    throw new DOMException(
      "Must be handling a user gesture to show a file picker.",
      "SecurityError",
    );
  };
  const lapsed = await createSink("x").catch((error: unknown) => error);
  assert.equal(isPickerLapsed(lapsed), true);
  assert.equal(isPickerCancel(lapsed), false);
  assert.equal(isPickerLapsed(new DOMException("not allowed", "NotAllowedError")), true);
  const cancel = new DOMException("The user aborted a request.", "AbortError");
  assert.equal(isPickerLapsed(cancel), false);
  assert.equal(isPickerCancel(cancel), true);
  assert.equal(isPickerLapsed(new TypeError("SecurityError")), false);
});

/** A folder in memory: file name to bytes written and closed. */
function fakeFolder(existing: string[], failOn?: string) {
  const files = new Map<string, string>(existing.map((name) => [name, "old"]));
  const picks: unknown[] = [];
  const picker: ShowDirectoryPicker = async (options) => {
    picks.push(options);
    return {
      async getFileHandle(name, options) {
        if (!files.has(name) && !options?.create) {
          throw new DOMException("not found", "NotFoundError");
        }
        if (name === failOn) {
          throw new DOMException("no room", "QuotaExceededError");
        }
        if (!files.has(name)) {
          files.set(name, "");
        }
        return {
          name,
          createWritable: async () => ({
            async write(data) {
              files.set(name, `${files.get(name)}${data.length}`);
            },
            async close() {},
            async abort() {},
          }),
          async remove() {
            files.delete(name);
          },
        };
      },
    };
  };
  return { files, picks, picker };
}

test("createFolderSinks saves each file under a new name in the picked folder", async (t) => {
  const g = globalThis as { showDirectoryPicker?: ShowDirectoryPicker };
  t.after(() => {
    delete g.showDirectoryPicker;
  });
  assert.equal(canPickFolder(), false);
  const folder = fakeFolder(["a.txt"]);
  g.showDirectoryPicker = folder.picker;
  assert.equal(canPickFolder(), true);
  const pending = createFolderSinks(["a.txt", "b.bin", "b.bin", "../c"]);
  assert.deepEqual(folder.picks, [{ mode: "readwrite" }]);
  const sinks = await pending;
  for (const [i, sink] of sinks.entries()) {
    await sink.write(new Uint8Array(i + 1));
    await sink.close();
  }
  assert.deepEqual(Object.fromEntries(folder.files), {
    "a.txt": "old",
    "a (1).txt": "1",
    "b.bin": "2",
    "b (1).bin": "3",
    "_._c": "4",
  });
});

test("savedAs gives a file's name in the folder only when it isn't the sender's", async (t) => {
  const g = globalThis as { showDirectoryPicker?: ShowDirectoryPicker };
  t.after(() => {
    delete g.showDirectoryPicker;
  });
  g.showDirectoryPicker = fakeFolder([]).picker;
  const long = `${"å".repeat(200)}.pdf`;
  const cases: [string, string | undefined][] = [
    ["plan.pdf", undefined],
    ["plan.pdf", "plan (1).pdf"],
    ["CON.txt", "_CON.txt"],
    ["..", "file"],
    ["a\u202eb\u0007.txt", "a\u202eb_.txt"],
    [long, `${"å".repeat(125)}.pdf`],
  ];
  const names = cases.map(([name]) => name);
  const sinks = await createFolderSinks(names);
  assert.deepEqual(
    sinks.map((sink, i) => [names[i], savedAs(sink, names[i] as string)]),
    cases,
  );
  // One name in two Unicode forms looks the same, so there is nothing to tell.
  const [composed] = (await createFolderSinks(["\u00e5.txt"])) as [FileSystemSink];
  assert.equal(savedAs(composed, "a\u030a.txt"), undefined);
  // Memory: the browser names the download.
  assert.equal(savedAs(new BlobSink(), "plan.pdf"), undefined);
});

test("filesGoTo picks a folder, the save dialog or memory", (t) => {
  const g = globalThis as {
    showSaveFilePicker?: ShowSaveFilePicker;
    showDirectoryPicker?: ShowDirectoryPicker;
  };
  t.after(() => {
    delete g.showSaveFilePicker;
    delete g.showDirectoryPicker;
  });
  const cases: [string, number, boolean, ("save" | "folder")[], ReturnType<typeof filesGoTo>][] = [
    ["several files", 2, false, ["save", "folder"], "folder"],
    ["several files, no folder picker", 2, false, ["save"], "memory"],
    ["one file and texts", 1, false, ["save", "folder"], "dialog"],
    ["one file and texts, no save dialog", 1, false, ["folder"], "memory"],
    ["only texts", 0, false, ["save", "folder"], "memory"],
    ["several files taken unasked", 2, true, ["save", "folder"], "memory"],
    ["one file taken unasked", 1, true, ["save", "folder"], "memory"],
  ];
  for (const [name, files, unasked, pickers, expected] of cases) {
    delete g.showSaveFilePicker;
    delete g.showDirectoryPicker;
    if (pickers.includes("save")) {
      g.showSaveFilePicker = async () => ({
        name: "a.bin",
        createWritable: async () => fakeWritable().writable,
      });
    }
    if (pickers.includes("folder")) {
      g.showDirectoryPicker = fakeFolder([]).picker;
    }
    assert.equal(filesGoTo(files, unasked), expected, name);
  }
});

test("createFolderSinks removes the files it made when one can't be made", async (t) => {
  const g = globalThis as { showDirectoryPicker?: ShowDirectoryPicker };
  t.after(() => {
    delete g.showDirectoryPicker;
  });
  const folder = fakeFolder(["keep.txt"], "b.bin");
  g.showDirectoryPicker = folder.picker;
  await assert.rejects(createFolderSinks(["a.bin", "keep.txt", "b.bin"]), {
    name: "QuotaExceededError",
  });
  assert.deepEqual([...folder.files.keys()], ["keep.txt"]);

  g.showDirectoryPicker = () => {
    throw new DOMException("Must be handling a user gesture.", "SecurityError");
  };
  assert.equal(isPickerLapsed(await createFolderSinks(["a"]).catch((e: unknown) => e)), true);
  g.showDirectoryPicker = async () => {
    throw new DOMException("The user aborted a request.", "AbortError");
  };
  assert.equal(isPickerCancel(await createFolderSinks(["a"]).catch((e: unknown) => e)), true);
});
