import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createFileSink, MAX_NAME_BYTES, safeName } from "./save-file.ts";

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

test("safeName keeps a plain name", () => {
  assert.equal(safeName("report 2026.pdf"), "report 2026.pdf");
  assert.equal(safeName("åäö.txt"), "åäö.txt");
});

test("safeName makes paths and odd names plain", () => {
  const cases: [string, string][] = [
    ["../../x", "_._.._x"],
    ["a/b", "a_b"],
    ["a\\b", "a_b"],
    ['a<b>c:d"e|f?g*h', "a_b_c_d_e_f_g_h"],
    ["a\u0000b", "a_b"],
    [".bashrc", "_bashrc"],
    ["CON.txt", "_CON.txt"],
    ["com1", "_com1"],
    ["nul.tar.gz", "_nul.tar.gz"],
    ["console.txt", "console.txt"],
    ["name.", "name"],
    ["name . .", "name"],
    [".", "file"],
    ["..", "file"],
    ["___", "file"],
    ["///", "file"],
    ["", "file"],
  ];
  for (const [name, expected] of cases) {
    assert.equal(safeName(name), expected, JSON.stringify(name));
  }
});

test("safeName trims a long name to 255 bytes, keeping its extension and whole characters", () => {
  const stem = "€".repeat(100); // 300 bytes, 3 per character
  const safe = safeName(`${stem}.txt`);
  assert.ok(Buffer.byteLength(safe) <= MAX_NAME_BYTES);
  assert.ok(safe.endsWith(".txt"));
  const kept = safe.slice(0, -".txt".length);
  assert.ok(stem.startsWith(kept));
  assert.equal(kept.length, Math.floor((MAX_NAME_BYTES - 4) / 3));
});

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
