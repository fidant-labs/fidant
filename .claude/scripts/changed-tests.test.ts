import assert from "node:assert/strict";
import { test } from "node:test";
import { plan } from "./changed-tests.ts";

const repoFiles = ["{./apps/e2e}", "{./packages/protocol}"];
const nothing = { all: false, scripts: false, filters: [], what: [] };
const select = (paths: string[]) => {
  const { all, scripts, filters } = plan(paths);
  return { all, scripts, filters };
};

test("nothing changed runs nothing", () => {
  assert.deepEqual(plan([]), nothing);
});

test("a package runs it and its dependents", () => {
  assert.deepEqual(select(["apps/cli/src/send.ts"]), {
    all: false,
    scripts: false,
    filters: ["...{./apps/cli}"],
  });
  assert.deepEqual(select(["packages/protocol/src/signaling.ts"]).filters, [
    "...{./packages/protocol}",
  ]);
  assert.deepEqual(select(["spikes/werift/x.ts"]).filters, ["...{./spikes/werift}"]);
});

test("two files in one package give one filter", () => {
  assert.deepEqual(select(["apps/cli/a.ts", "apps/cli/src/b.ts"]).filters, ["...{./apps/cli}"]);
});

test(".claude/scripts runs the script tests only", () => {
  assert.deepEqual(select([".claude/scripts/plugin-guard.sh"]), {
    all: false,
    scripts: true,
    filters: [],
  });
});

test("docs and other files run the tests that read repo files", () => {
  for (const path of ["docs/how-fidant-works/keys.md", "AGENTS.md", ".github/workflows/ci.yml"]) {
    assert.deepEqual(select([path]), { all: false, scripts: false, filters: repoFiles }, path);
  }
});

test("any .claude/ path also runs the script tests", () => {
  assert.deepEqual(select([".claude/settings.json"]), {
    all: false,
    scripts: true,
    filters: repoFiles,
  });
  assert.deepEqual(select([".claude/scripts/x.sh", "apps/cli/a.ts"]), {
    all: false,
    scripts: true,
    filters: ["...{./apps/cli}"],
  });
});

test("root config runs every test", () => {
  for (const path of [
    "pnpm-lock.yaml",
    "package.json",
    "tsconfig.base.json",
    "biome.json",
    ".node-version",
  ]) {
    assert.deepEqual(
      plan(["apps/cli/a.ts", path]),
      { all: true, scripts: false, filters: [], what: ["every package"] },
      path,
    );
  }
});

test("a nested config file is not root config", () => {
  assert.deepEqual(select(["apps/cli/package.json"]).filters, ["...{./apps/cli}"]);
  assert.deepEqual(select(["docs/biome.json"]).filters, repoFiles);
});

test("a mix selects both", () => {
  assert.deepEqual(select(["apps/cli/src/send.ts", "docs/how-fidant-works/keys.md", "README.md"]), {
    all: false,
    scripts: false,
    filters: ["...{./apps/cli}", ...repoFiles],
  });
});
