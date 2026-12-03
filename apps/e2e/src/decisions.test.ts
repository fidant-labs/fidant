import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// FID-596: two pull requests open at once each took the next free number, and main
// ended up with two or more records under one number, so a citation of it was
// ambiguous. Numbers may have gaps (0022 never existed).
const root = new URL("../../..", import.meta.url);
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
// Tracked files only, so an untracked .DS_Store or draft doesn't fail the check.
const records = git("ls-files", "docs/decisions/")
  .split("\n")
  .filter(Boolean)
  .map((path) => path.slice("docs/decisions/".length))
  .filter((name) => name !== "README.md");

test("every decision record is named NNNN-slug.md", () => {
  const misnamed = records.filter((name) => !/^\d{4}-[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(name));
  assert.deepEqual(misnamed, []);
});

test("no two decision records share a number", () => {
  const byNumber = Object.groupBy(records, (name) => name.slice(0, 4));
  const clashes = Object.values(byNumber).filter((names) => names && names.length > 1);
  assert.deepEqual(clashes, []);
});

test("each record's title line carries its file's number", () => {
  const wrong = records.filter((name) => {
    const text = readFileSync(new URL(`docs/decisions/${name}`, root), "utf8");
    return !text.startsWith(`# ${name.slice(0, 4)}: `);
  });
  assert.deepEqual(wrong, []);
});

test("every record file that a tracked file names exists", () => {
  // git grep exits 1, and so throws, when nothing matches, which fails the test too.
  const found = git(
    "grep",
    "-h",
    "-o",
    "-I",
    "-P",
    String.raw`(?<![0-9A-Za-z-])\d{4}-[a-z0-9][a-z0-9-]*\.md`,
  );
  const named = new Set(found.split("\n").filter(Boolean));
  assert.deepEqual([...named].filter((name) => !records.includes(name)).sort(), []);
});
