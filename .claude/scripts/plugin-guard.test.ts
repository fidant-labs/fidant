import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./plugin-guard.sh", import.meta.url));
const pin = "a".repeat(40);
const other = "b".repeat(40);
const plugin = "fidant-workflow@fidant-tools";
const create = "gh pr create --title x";

const baseEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});
const tmp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "plugin-guard-")));
  dirs.push(dir);
  return dir;
};
const git = (dir: string, ...args: string[]) => {
  const result = spawnSync(
    "git",
    ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args],
    { env: baseEnv },
  );
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
};

type Entry = { scope: string; gitCommitSha: string; projectPath?: string };

// A main checkout that pins `pin`, a worktree of it, and a home with the installs that `entries` gives for the main checkout's path. Null means no file.
function setup(entries: ((main: string) => Entry[]) | null) {
  const main = join(tmp(), "main");
  mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  git(main, "commit", "--allow-empty", "-qm", "x");
  mkdirSync(join(main, ".claude"));
  const settings = JSON.stringify({
    extraKnownMarketplaces: {
      "fidant-tools": {
        source: {
          plugins: [
            { name: "ponytail", source: { sha: other } },
            { name: "fidant-workflow", source: { sha: pin } },
          ],
        },
      },
    },
  });
  writeFileSync(join(main, ".claude", "settings.json"), settings);
  const worktree = join(tmp(), "wt");
  git(main, "worktree", "add", "-q", "-b", "wt", worktree);
  mkdirSync(join(worktree, ".claude"), { recursive: true });
  writeFileSync(join(worktree, ".claude", "settings.json"), settings);
  const home = tmp();
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  if (entries) {
    writeFileSync(
      join(home, ".claude", "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins: { [plugin]: entries(main) } }),
    );
  }
  return { main, worktree, home };
}

function run(command: string, projectDir: string, home: string, env: Record<string, string> = {}) {
  const result = spawnSync("bash", [script], {
    env: { ...baseEnv, HOME: home, CLAUDE_PROJECT_DIR: projectDir, ...env },
    input: JSON.stringify({ tool_input: { command } }),
    timeout: 5000,
    encoding: "utf8",
  });
  return { status: result.status, stderr: result.stderr };
}
const guard = (command: string, projectDir: string, home: string) =>
  run(command, projectDir, home).status;
const blocked = /^Blocked: the fidant-workflow plugin is not installed/;

test("denies a pull request while the plugin is not installed", () => {
  const { main, home } = setup(null);
  for (const command of [create, "gh pr new", "cd /x && gh pr create --fill"]) {
    const result = run(command, main, home);
    assert.equal(result.status, 2, command);
    assert.match(result.stderr, blocked, command);
  }
});

test("denies the other ways to write a pull request command", () => {
  const { main, home } = setup(null);
  for (const command of [
    "gh -R x pr create --fill",
    "gh --repo x pr create",
    "gh pr --repo x create",
    'gh "pr" create',
    "gh pr \\\n create",
  ]) {
    const result = run(command, main, home);
    assert.equal(result.status, 2, command);
    assert.match(result.stderr, blocked, command);
  }
});

test("without jq it blocks only a pull request command", () => {
  const { main, home } = setup(null);
  const bin = tmp();
  for (const name of ["bash", "git", "cat", "dirname"]) {
    const found = spawnSync("bash", ["-c", `command -v ${name}`], {
      encoding: "utf8",
    }).stdout.trim();
    symlinkSync(found, join(bin, name));
  }
  const env = { PATH: bin };
  const pr = run(create, main, home, env);
  assert.equal(pr.status, 2);
  assert.match(pr.stderr, /^Blocked: .*jq is missing/);
  assert.equal(run("gh -R x pr create", main, home, env).status, 2);
  assert.equal(run("ls", main, home, env).status, 0);
});

test("registers the guard as a PreToolUse hook for Bash", () => {
  const settings = JSON.parse(
    readFileSync(fileURLToPath(new URL("../settings.json", import.meta.url)), "utf8"),
  );
  const entries = settings.hooks.PreToolUse.filter(
    (entry: { matcher: string; hooks: { command: string }[] }) =>
      entry.matcher === "Bash" &&
      entry.hooks.some((hook) => hook.command.includes(".claude/scripts/plugin-guard.sh")),
  );
  assert.equal(entries.length, 1);
});

test("denies a pull request while the install is at another sha", () => {
  const { main, worktree, home } = setup((path) => [
    { scope: "project", gitCommitSha: other, projectPath: path },
    { scope: "user", gitCommitSha: other },
  ]);
  assert.equal(guard(create, main, home), 2);
  assert.equal(guard(create, worktree, home), 2);
});

test("allows a pull request with a project install at the pin for the main checkout", () => {
  const { main, worktree, home } = setup((path) => [
    { scope: "project", gitCommitSha: pin, projectPath: path },
  ]);
  assert.equal(guard(create, main, home), 0);
  assert.equal(guard(create, worktree, home), 0);
});

test("allows a pull request with a project install for the session's own folder", () => {
  const { worktree, home } = setup(() => []);
  writeFileSync(
    join(home, ".claude", "plugins", "installed_plugins.json"),
    JSON.stringify({
      version: 2,
      plugins: { [plugin]: [{ scope: "project", gitCommitSha: pin, projectPath: worktree }] },
    }),
  );
  assert.equal(guard(create, worktree, home), 0);
});

test("allows a pull request with a user install at the pin", () => {
  const { main, home } = setup(() => [{ scope: "user", gitCommitSha: pin }]);
  assert.equal(guard(create, main, home), 0);
});

test("denies a pull request when the install is for another project", () => {
  const { main, worktree, home } = setup(() => [
    { scope: "project", gitCommitSha: pin, projectPath: "/somewhere/else" },
    { scope: "local", gitCommitSha: pin },
  ]);
  assert.equal(guard(create, main, home), 2);
  assert.equal(guard(create, worktree, home), 2);
});

test("denies a pull request when a file is unreadable", () => {
  const { main, home } = setup(null);
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), "not json");
  assert.equal(guard(create, main, home), 2);
  assert.equal(guard(create, join(tmp(), "none"), home), 2);
});

test("allows commands that open no pull request", () => {
  const { main, home } = setup(null);
  for (const command of [
    "gh pr view 1",
    "gh pr list",
    "gh pr merge --merge 1",
    "git push origin fid-1",
    "pnpm check",
  ]) {
    assert.equal(guard(command, main, home), 0, command);
  }
});
