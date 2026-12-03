import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// FID-596: two pull requests open at once each took the next free number, and main
// ended up with two or more records under one number, so a citation of it was
// ambiguous. Numbers may have gaps (0022 never existed).
const root = new URL("../../..", import.meta.url);
const dir = new URL("docs/decisions/", root);
const records = readdirSync(dir)
  .filter((name) => name !== "README.md")
  .sort();

test("every decision record is named NNNN-slug.md", () => {
  const misnamed = records.filter((name) => !/^\d{4}-[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(name));
  assert.deepEqual(misnamed, []);
});

test("no two decision records share a number", () => {
  const byNumber = new Map<string, string[]>();
  for (const name of records) {
    const number = name.slice(0, 4);
    byNumber.set(number, [...(byNumber.get(number) ?? []), name]);
  }
  const clashes = [...byNumber.values()].filter((names) => names.length > 1);
  assert.deepEqual(clashes, []);
});

test("each record's title line carries its file's number", () => {
  const wrong = records.filter((name) => {
    const first = readFileSync(new URL(name, dir), "utf8").split("\n", 1)[0] ?? "";
    return !first.startsWith(`# ${name.slice(0, 4)}: `);
  });
  assert.deepEqual(wrong, []);
});

test("every record file that a tracked file names exists", () => {
  let found = "";
  try {
    found = execFileSync(
      "git",
      ["grep", "-h", "-o", "-I", "-P", String.raw`(?<![0-9A-Za-z-])\d{4}-[a-z][a-z0-9-]*\.md`],
      { cwd: root, encoding: "utf8" },
    );
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if ((error as { status?: number }).status !== 1) {
      throw error;
    }
  }
  const named = [...new Set(found.split("\n").filter(Boolean))].sort();
  assert.ok(named.length > 0);
  assert.deepEqual(
    named.filter((name) => !existsSync(new URL(name, dir))),
    [],
  );
});
