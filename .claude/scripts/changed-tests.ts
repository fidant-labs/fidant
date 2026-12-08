// Runs the tests that the branch's changes can affect: `pnpm check:quick`. `pnpm check` stays the full gate.
import { execFileSync, spawnSync } from "node:child_process";

const ROOT_CONFIG =
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.node-version|tsconfig[^/]*\.json|biome\.json)$/;
const PACKAGE = /^((?:apps|packages|spikes)\/[^/]+)\//;

export type Plan = { all: boolean; scripts: boolean; filters: string[]; what: string[] };

export function plan(paths: string[]): Plan {
  const filters = new Set<string>();
  const what = new Set<string>();
  let scripts = false;
  for (const path of paths) {
    if (ROOT_CONFIG.test(path)) {
      return { all: true, scripts: false, filters: [], what: ["every package"] };
    }
    const dir = PACKAGE.exec(path)?.[1];
    // Any .claude/ path can be read by a script test (plugin-guard.test.ts reads settings.json).
    if (path.startsWith(".claude/")) {
      scripts = true;
      what.add(".claude/scripts");
    }
    if (dir) {
      filters.add(`...{./${dir}}`);
      what.add(`${dir} and its dependents`);
    } else if (!path.startsWith(".claude/scripts/")) {
      // ponytail: these two packages hold the tests that read docs, workflows and other repo files.
      filters.add("{./apps/e2e}").add("{./packages/protocol}");
      what.add("apps/e2e and packages/protocol");
    }
  }
  return { all: false, scripts, filters: [...filters], what: [...what] };
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: "inherit" }).status ?? 1;

if (import.meta.main) {
  let base: string;
  try {
    base = git("merge-base", "origin/main", "HEAD").trim();
  } catch {
    console.error("check:quick: no merge base with origin/main, so running every test");
    process.exit(run("pnpm", ["run", "test"]));
  }
  const changed = [
    ...new Set([
      ...git("diff", "--name-only", "--no-renames", "-z", base).split("\0"),
      ...git("ls-files", "--others", "--exclude-standard", "-z").split("\0"),
    ]),
  ].filter(Boolean);
  if (changed.length === 0) {
    console.log("check:quick: nothing changed since origin/main, so no tests");
    process.exit(0);
  }
  const p = plan(changed);
  const shown =
    changed.slice(0, 3).join(", ") + (changed.length > 3 ? ` and ${changed.length - 3} more` : "");
  console.log(`check:quick: testing ${p.what.join("; ")} (changed: ${shown})`);
  if (p.all) {
    process.exit(run("pnpm", ["run", "test"]));
  }
  let status = p.scripts ? run(process.execPath, ["--test", ".claude/scripts/*.test.ts"]) : 0;
  if (status === 0 && p.filters.length > 0) {
    status = run("pnpm", [
      "-r",
      "--no-sort",
      "--if-present",
      ...p.filters.flatMap((f) => ["--filter", f]),
      "run",
      "test",
    ]);
  }
  process.exit(status);
}
