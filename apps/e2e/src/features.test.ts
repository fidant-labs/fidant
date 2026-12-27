import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// FID-727: docs/features.md lists each feature with an id, and each decision record names
// the ids it decides in its `Features:` line (FID-793), so a new record touches no shared line.
// These checks keep the two from going stale as records, paths and specs change.
const root = new URL("../../..", import.meta.url);
const records = execFileSync("git", ["ls-files", "docs/decisions/"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\n")
  .filter((path) => /^docs\/decisions\/\d{4}-.*\.md$/.test(path))
  .map((path) => {
    const text = readFileSync(new URL(path, root), "utf8");
    return {
      path,
      superseded: /^- Status: Superseded/m.test(text),
      features: text.match(/^- Features: (.*)$/m)?.[1]?.split(", "),
    };
  });
const rows = readFileSync(new URL("docs/features.md", root), "utf8")
  .split("\n")
  .filter((line) => /^\| (?!Feature |-)/.test(line))
  .map((line) => line.split(" | "));
const ids = rows.map((cells) => cells[2]?.match(/^`([a-z-]+)`$/)?.[1]);

test("every row of docs/features.md has its own id", () => {
  assert.ok(ids.every(Boolean), "an id cell is not a single `id`");
  assert.equal(new Set(ids).size, ids.length, "two rows share an id");
});

test("every decision record that is not superseded names features in docs/features.md", () => {
  const known = new Set<string | undefined>(ids);
  const wrong = records
    .filter((r) => !r.superseded || r.features)
    .filter((r) => !r.features || r.features.some((id) => !known.has(id)))
    .map((r) => `${r.path}: ${r.features?.join(", ") ?? "no Features: line"}`);
  assert.deepEqual(wrong, []);
});

test("every feature in docs/features.md has a record that is not superseded", () => {
  const used = new Set(records.filter((r) => !r.superseded).flatMap((r) => r.features ?? []));
  assert.deepEqual(
    ids.filter((id) => !used.has(id ?? "")),
    [],
  );
});

test("docs/features.md names only paths and specs that exist", () => {
  const unknown: string[] = [];
  for (const [, , , , code = "", specs = ""] of rows) {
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

// Decision 0192: a summary in docs/features/ links each record in force that names its feature.
test("every summary in docs/features/ links the records in force of its feature", () => {
  const inForce = records.filter((r) => !r.superseded);
  const wrong = execFileSync("git", ["ls-files", "docs/features/"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .flatMap((path) => {
      const id = path.match(/^docs\/features\/(.+)\.md$/)?.[1];
      if (!id || !ids.includes(id)) {
        return [`${path}: not named after an id in docs/features.md`];
      }
      const text = readFileSync(new URL(path, root), "utf8");
      const linked = new Set(
        [...text.matchAll(/\]\(\.\.\/(decisions\/[^)#]+)/g)].map((match) => `docs/${match[1]}`),
      );
      return [
        ...inForce
          .filter((r) => r.features?.includes(id) && !linked.has(r.path))
          .map((r) => `${path}: write the rules of ${r.path} into it and link that record`),
        ...[...linked]
          .filter((record) => !inForce.some((r) => r.path === record))
          .map((record) => `${path}: ${record} is superseded or missing, link what replaced it`),
      ];
    });
  assert.deepEqual(wrong, []);
});
