import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./next-decision-number.sh", import.meta.url));

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

type Sources = { main?: string[]; pr?: string[]; worktree?: string[]; ghFails?: boolean };

// Runs the script with stub `git` and `gh` first on PATH that serve records with the given numbers.
function run({ main = [], pr = [], worktree = [], ghFails = false }: Sources) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "next-decision-number-")));
  dirs.push(dir);
  const bin = join(dir, "bin");
  const tree = join(dir, "tree");
  mkdirSync(bin);
  mkdirSync(join(tree, "docs", "decisions"), { recursive: true });
  for (const name of worktree) {
    writeFileSync(join(tree, "docs", "decisions", `${name}-r.md`), "");
  }
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub(
    "git",
    `case "$1" in
fetch) exit 0 ;;
ls-tree) printf 'docs/decisions/%s\\n' ${main.map((n) => `'${n}-r.md'`).join(" ")} ;;
worktree) echo 'worktree ${tree}' ;;
esac`,
  );
  stub(
    "gh",
    `[ "${ghFails}" = true ] && exit 1
case "$1" in
pr) echo 7 ;;
api) printf 'docs/decisions/%s\\n' ${pr.map((n) => `'${n}-r.md'`).join(" ")} ;;
esac`,
  );
  return spawnSync("sh", [script], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: "utf8",
  });
}

test("the highest of main, a pull request and a worktree wins, zero-padded", () => {
  const result = run({
    main: ["0118", "0001"],
    pr: ["0121"],
    worktree: ["0120"],
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "0122\n");
});

test("a failing gh fails the script", () => {
  const result = run({ main: ["0118"], ghFails: true });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
});

test("no records at all fails the script", () => {
  const result = run({});
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
});
