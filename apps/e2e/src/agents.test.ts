import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// FID-666: every session, reviewer lane and CI review loads the root AGENTS.md, and
// every edit to it needs a maintainers approval. It holds rules; procedures live in
// docs/runbooks/ and the exceptions to the invariants in docs/invariant-exceptions.md.
const root = new URL("../../..", import.meta.url);
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const agents = readFileSync(new URL("AGENTS.md", root), "utf8");

test("the root AGENTS.md stays under 6,000 words", () => {
  const words = agents.split(/\s+/).filter(Boolean).length;
  assert.ok(words < 6000, `AGENTS.md has ${words} words`);
});

test("the root AGENTS.md keeps the sections other tools read by name", () => {
  // claude-review.yml, .claude/review/ and the fidant-workflow plugin read these.
  const headings = [
    "Layout",
    "Conventions",
    "Agent workflow",
    "Merging",
    "Releasing",
    "Invariants",
  ];
  const missing = headings.filter((h) => !new RegExp(`^## ${h}$`, "m").test(agents));
  assert.deepEqual(missing, []);
});

test("every runbook and the exceptions file that a tracked file names exists", () => {
  const found = git(
    "grep",
    "-h",
    "-o",
    "-I",
    "-E",
    "docs/(runbooks/[a-z0-9-]+\\.md|invariant-exceptions\\.md)",
  )
    .split("\n")
    .filter(Boolean);
  const missing = [...new Set(found)].filter((path) => !existsSync(new URL(path, root)));
  assert.deepEqual(missing, []);
});
