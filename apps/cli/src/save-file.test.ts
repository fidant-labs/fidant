import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  lstat,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { MAX_NAME_BYTES } from "@fidant/transfer/file-name";
import { createFileSink } from "./save-file.ts";

let root: string;
let count = 0;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "fidant-save-"));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});
async function folder(): Promise<string> {
  return mkdtemp(join(root, `${count++}-`));
}

test("a sink writes the file 0600 under the safe name and keeps it on close", async () => {
  const dir = await folder();
  const { sink, path } = await createFileSink(dir, "../a.txt");
  assert.equal(path, join(dir, "_._a.txt"));
  await sink.write(new TextEncoder().encode("hello "));
  await sink.write(new TextEncoder().encode("world"));
  assert.equal(await sink.close(), undefined);
  await sink.abort();
  assert.equal(await readFile(path, "utf8"), "hello world");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test("abort removes the file", async () => {
  const dir = await folder();
  const { sink, path } = await createFileSink(dir, "a.txt");
  await sink.write(new Uint8Array([1, 2, 3]));
  void sink.abort();
  // The second abort, started while the first is under way, resolves only once the file is gone.
  await sink.abort();
  await assert.rejects(stat(path), { code: "ENOENT" });
  await assert.rejects(sink.write(new Uint8Array([1])));
});

test("an existing file is left alone and the new one gets (1)", async () => {
  const dir = await folder();
  await writeFile(join(dir, "a.txt"), "old");
  const { sink, path } = await createFileSink(dir, "a.txt");
  assert.equal(path, join(dir, "a (1).txt"));
  await sink.close();
  assert.equal(await readFile(join(dir, "a.txt"), "utf8"), "old");
});

test("a symlink at the name, dangling or not, is left alone", async () => {
  const dir = await folder();
  const target = join(dir, "target");
  await writeFile(target, "target");
  await symlink(target, join(dir, "a.txt"));
  await symlink(join(dir, "missing"), join(dir, "a (1).txt"));
  const { sink, path } = await createFileSink(dir, "a.txt");
  assert.equal(path, join(dir, "a (2).txt"));
  await sink.write(new Uint8Array([1]));
  await sink.close();
  assert.equal(await readFile(target, "utf8"), "target");
  assert.equal(await readlink(join(dir, "a (1).txt")), join(dir, "missing"));
  await assert.rejects(stat(join(dir, "missing")), { code: "ENOENT" });
  assert.ok((await lstat(path)).isFile());
});

test("the suffix fits in 255 bytes", async () => {
  const dir = await folder();
  const name = `${"a".repeat(300)}.txt`;
  const first = await createFileSink(dir, name);
  const second = await createFileSink(dir, name);
  await first.sink.close();
  await second.sink.close();
  assert.ok(second.path.endsWith(" (1).txt"));
  assert.ok(Buffer.byteLength(second.path.slice(dir.length + 1)) <= MAX_NAME_BYTES);
});

test("no free name after (99) is an error", async () => {
  const dir = await folder();
  await writeFile(join(dir, "a.txt"), "");
  for (let n = 1; n <= 99; n++) {
    await writeFile(join(dir, `a (${n}).txt`), "");
  }
  await assert.rejects(createFileSink(dir, "a.txt"), /no free file name/);
});

test("a mark that can't be set is said, and the file is still written", async () => {
  const dir = await folder();
  const { sink, path, unmarked } = await createFileSink(dir, "a.txt", async () => {
    throw new Error("no marks here");
  });
  assert.equal(unmarked, true);
  await sink.write(new TextEncoder().encode("hello"));
  await sink.close();
  assert.equal(await readFile(path, "utf8"), "hello");
});

test("macOS's quarantine mark is set before the first byte and stays after close", {
  skip: process.platform !== "darwin",
}, async (t) => {
  const dir = await folder();
  const probe = await stat(dir);
  if (!(await stat(`/.vol/${probe.dev}/${probe.ino}`).catch(() => undefined))) {
    t.skip("this file system has no /.vol");
    return;
  }
  const before = Math.floor(Date.now() / 1000);
  const { sink, path, unmarked } = await createFileSink(dir, "my report (final).txt");
  const mark = async () =>
    (
      await promisify(execFile)("/usr/bin/xattr", ["-p", "com.apple.quarantine", path])
    ).stdout.trim();
  assert.equal(unmarked, false);
  assert.equal((await stat(path)).size, 0);
  const set = await mark();
  const time = Number.parseInt(/^0081;([0-9a-f]+);Fidant;$/.exec(set)?.[1] ?? "", 16);
  assert.ok(time >= before && time <= Date.now() / 1000, set);
  await sink.write(new TextEncoder().encode("hello"));
  await sink.close();
  assert.equal(await mark(), set);
  assert.equal(await readFile(path, "utf8"), "hello");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

/** Runs `body` in a CLI-like process of its own, with make() to start a file in `dir`; its end removes what wasn't kept. */
function inProcess(dir: string, body: string) {
  const code = `
    import { linkSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
    const { createFileSink } = await import(${JSON.stringify(new URL("./save-file.ts", import.meta.url).href)});
    process.chdir(${JSON.stringify(dir)});
    const make = async (name) => {
      const file = await createFileSink(".", name);
      await file.sink.write(new Uint8Array(3));
      return file;
    };
    ${body}
  `;
  return promisify(execFile)(process.execPath, ["--input-type=module", "--eval", code]);
}

for (const [how, ending] of [
  ["an uncaught error", "setTimeout(() => { throw new Error('boom') })"],
  ["an unhandled rejection", "void Promise.reject(new Error('boom'))"],
  ["process.exit", "process.exit(1)"],
  ["a run that can't end", "await new Promise(() => {})"],
] as const) {
  test(`${how} removes the files that weren't kept, a complete one too, and no other`, async () => {
    const dir = await folder();
    const body = `
      const kept = await make("kept.txt");
      await kept.sink.close();
      kept.keep();
      await (await make("complete.txt")).sink.close();
      await make("partial.txt");
      console.log(readdirSync(".").length);
      ${ending};
    `;
    await assert.rejects(inProcess(dir, body), { stdout: "3\n" });
    assert.deepEqual(await readdir(dir), ["kept.txt"]);
  });
}

for (const [how, ending] of [
  ["the exit", ""],
  ["abort", "await file.sink.abort();"],
  ["the exit after the file was complete", "await file.sink.close();"],
  ["discard", "await file.sink.close(); await file.discard();"],
] as const) {
  test(`${how} leaves another program's file at the same path alone`, async () => {
    const dir = await folder();
    const body = `
      const file = await make("a.txt");
      renameSync("a.txt", "moved.txt");
      writeFileSync("a.txt", "another program's");
      ${ending}
    `;
    await inProcess(dir, body);
    assert.equal(await readFile(join(dir, "a.txt"), "utf8"), "another program's");
    assert.deepEqual((await readdir(dir)).sort(), ["a.txt", "moved.txt"]);
  });
}

for (const [how, ending] of [
  ["the exit", ""],
  ["discard", "await file.discard();"],
] as const) {
  // ext4 gives the new file the old one's inode: on Linux this fails without the birth time.
  test(`${how} leaves the file alone that replaced a complete one deleted by hand`, async () => {
    const dir = await folder();
    const body = `
      const file = await make("a.txt");
      await file.sink.close();
      await new Promise((resolve) => setTimeout(resolve, 20));
      unlinkSync("a.txt");
      writeFileSync("a.txt", "another program's");
      ${ending}
    `;
    await inProcess(dir, body);
    assert.equal(await readFile(join(dir, "a.txt"), "utf8"), "another program's");
  });
}

test("a file removed by hand frees its name, and neither the next file there nor the exit is confused", async () => {
  const dir = await folder();
  const body = `
    const first = await make("a.txt");
    unlinkSync("a.txt");
    const second = await make("a.txt");
    await first.sink.abort();
    await second.sink.close();
    second.keep();
  `;
  await inProcess(dir, body);
  assert.deepEqual(await readdir(dir), ["a.txt"]);
});

for (const [how, gone] of [
  ["removed by abort", ""],
  ["removed by hand before abort", 'unlinkSync("a.txt");'],
] as const) {
  test(`a file ${how} is forgotten: the exit removes nothing at its path`, async () => {
    const dir = await folder();
    // The link brings the same inode back, which no other program's file could be told apart by.
    const body = `
      const file = await make("a.txt");
      linkSync("a.txt", "spare.txt");
      ${gone}
      await file.sink.abort();
      console.log(readdirSync(".").join());
      linkSync("spare.txt", "a.txt");
    `;
    assert.equal((await inProcess(dir, body)).stdout, "spare.txt\n");
    assert.deepEqual((await readdir(dir)).sort(), ["a.txt", "spare.txt"]);
  });
}
