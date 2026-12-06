import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  parseRecord,
  READ_BY_HAND,
  readmeUrl,
  readRecords,
  renderIndex,
  root,
  withIndex,
} from "./decision-index.ts";

const records = readRecords();
const features = readFileSync(new URL("docs/features.md", root), "utf8");
const rows = features
  .split("\n")
  .filter(
    (line) => line.startsWith("| ") && !line.startsWith("| Feature") && !line.startsWith("| ---"),
  );

test("the index in docs/decisions/README.md is current (run node apps/e2e/src/decision-index.ts)", () => {
  // The formatter pads the table's columns, so compare with runs of spaces and dashes collapsed.
  const loose = (text: string) => text.replace(/ {2,}/g, " ").replace(/-{3,}/g, "---");
  const readme = readFileSync(readmeUrl, "utf8");
  assert.equal(loose(readme), loose(withIndex(readme, renderIndex(records))));
});

test("every record that is not superseded is in a row of docs/features.md", () => {
  const listed = new Set(rows.flatMap((row) => row.split(" | ")[2]?.match(/\b\d{4}\b/g) ?? []));
  const missing = records.filter(
    (r) => !r.status.startsWith("Superseded") && !listed.has(r.number),
  );
  assert.deepEqual(
    missing.map((r) => r.file),
    [],
  );
});

test("docs/features.md names only records, paths and specs that exist", () => {
  const numbers = new Set(records.map((r) => r.number));
  const unknown: string[] = [];
  for (const row of rows) {
    const [, , decisions = "", , code = "", specs = ""] = row.split(" | ");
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
    for (const [, spec] of specs.matchAll(/`([a-z-]+)`/g)) {
      if (!existsSync(new URL(`apps/e2e/tests/${spec}.spec.ts`, root))) {
        unknown.push(`${spec}.spec.ts`);
      }
    }
  }
  assert.deepEqual(unknown, []);
});

test("a record's amends and supersedes are read from its opening lines", () => {
  const text = [
    "# 0059: Example",
    "",
    "- Status: Accepted",
    "- Date: 2026-12-06",
    "- Linear: FID-1",
    "",
    "This record supersedes 0067 (`0067-non-modal-sheet-passes-the-csp.md`) and amends 0005, 0040 and 0042's mentions of x.",
    "",
    "## Context",
    "",
    "0019 amends 0007, which this record does not.",
  ].join("\n");
  const record = parseRecord("0059-native-menu-and-traces-panel.md", text);
  assert.deepEqual(
    { amends: record.amends, supersedes: record.supersedes, status: record.status },
    { amends: ["0005", "0040", "0042"], supersedes: ["0067"], status: "Accepted" },
  );
});

test("a record that mentions amending, superseding or narrowing has relations the index can read", () => {
  const unread = records
    .filter((r) => {
      const opening = readFileSync(new URL(`docs/decisions/${r.file}`, root), "utf8").split(
        /\n## /,
      )[0];
      return (
        /\b(amend|supersed|narrow)/i.test(opening ?? "") &&
        r.amends.length === 0 &&
        r.supersedes.length === 0 &&
        !(r.number in READ_BY_HAND)
      );
    })
    .map((r) => `${r.file}: add its relations to READ_BY_HAND in decision-index.ts`);
  assert.deepEqual(unread, []);
});
