import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// FID-727: docs/features.md points each feature at the decision records in force for it.
// These checks keep it from going stale as records, paths and specs change.
const root = new URL("../../..", import.meta.url);
const records = execFileSync("git", ["ls-files", "docs/decisions/"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\n")
  .filter((path) => /^docs\/decisions\/\d{4}-.*\.md$/.test(path))
  .map((path) => ({
    path,
    number: path.slice("docs/decisions/".length, "docs/decisions/".length + 4),
  }));
const rows = readFileSync(new URL("docs/features.md", root), "utf8")
  .split("\n")
  .filter((line) => /^\| (?!Feature |-)/.test(line))
  .map((line) => line.split(" | "));

test("every decision record that is not superseded is in a row of docs/features.md", () => {
  const listed = new Set(rows.flatMap((cells) => cells[2]?.match(/\b\d{4}\b/g) ?? []));
  const missing = records.filter(({ path, number }) => {
    const status = readFileSync(new URL(path, root), "utf8").match(/^- Status: (.*)$/m)?.[1];
    return !status?.startsWith("Superseded") && !listed.has(number);
  });
  assert.deepEqual(
    missing.map((r) => r.path),
    [],
  );
});

test("docs/features.md names only records, paths and specs that exist", () => {
  const numbers = new Set(records.map((r) => r.number));
  const unknown: string[] = [];
  for (const [, , decisions = "", , code = "", specs = ""] of rows) {
    for (const n of decisions.match(/\b\d{4}\b/g) ?? []) {
      if (!numbers.has(n)) {
        unknown.push(n);
      }
    }
    for (const [, path] of code.matchAll(/`([^`]+)`/g)) {
      if (path && !existsSync(new URL(path, root))) {
        unknown.push(path);
      }
    }
    for (const [, spec] of specs.matchAll(/`([\w-]+)`/g)) {
      if (!existsSync(new URL(`apps/e2e/tests/${spec}.spec.ts`, root))) {
        unknown.push(`${spec}.spec.ts`);
      }
    }
  }
  assert.deepEqual(unknown, []);
});
