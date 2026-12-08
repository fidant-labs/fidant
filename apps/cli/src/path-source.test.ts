import assert from "node:assert/strict";
import { appendFile, mkdtemp, open, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openPathSource } from "./path-source.ts";

async function inDir(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "fidant-path-source-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const read = async (
  source: { slice(a: number, b: number): { arrayBuffer(): Promise<ArrayBuffer> } },
  a: number,
  b: number,
) => new Uint8Array(await source.slice(a, b).arrayBuffer());

test("a file over 4 GiB has its exact size and reads bytes past 2^32", () =>
  inDir(async (dir) => {
    // Sparse on APFS and ext4, so it costs no disk.
    const path = join(dir, "big.bin");
    const size = 2 ** 32 + 10;
    const at = 2 ** 32 + 3;
    const handle = await open(path, "w");
    try {
      await handle.truncate(size);
      await handle.write(Uint8Array.of(1, 2, 3, 4), 0, 4, at);
    } finally {
      await handle.close();
    }
    const source = await openPathSource(path);
    try {
      assert.equal(source.size, size);
      assert.equal(source.name, "big.bin");
      assert.deepEqual(await read(source, at - 1, at + 5), Uint8Array.of(0, 1, 2, 3, 4, 0));
    } finally {
      await source.close();
    }
  }));

test("a file that changes or goes away rejects that read and every later one", () =>
  inDir(async (dir) => {
    for (const change of [
      (path: string) => appendFile(path, "!"),
      (path: string) => unlink(path),
    ]) {
      const path = join(dir, "file.txt");
      await writeFile(path, "hello");
      const source = await openPathSource(path);
      try {
        assert.deepEqual(await read(source, 1, 4), new TextEncoder().encode("ell"));
        await change(path);
        await assert.rejects(read(source, 0, 5));
        await writeFile(path, "hello");
        await assert.rejects(read(source, 0, 5), "still lost after the file comes back");
      } finally {
        await source.close();
      }
    }
  }));
