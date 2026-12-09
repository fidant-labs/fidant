import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// `biome ci` has a flag that fails on warnings but none for notices (severity "info"), so biome.json
// raises each recommended rule that is a notice by default. This fails when a Biome upgrade adds one.
const root = new URL("../../../", import.meta.url);
const pkg = realpathSync(new URL("node_modules/@biomejs/biome/package.json", root));
const require = createRequire(pkg);
// ponytail: the native binary, since the npm wrapper starts Node once per rule; no musl support.
const bin = require.resolve(`@biomejs/cli-${process.platform}-${process.arch}/biome`);

async function biome(...args: string[]): Promise<string> {
  const env = { ...process.env, NO_COLOR: "1" };
  return (await promisify(execFile)(bin, args, { cwd: fileURLToPath(root), env })).stdout;
}

test("every enabled lint rule that is a notice by default fails pnpm lint", async () => {
  const { linter } = JSON.parse(readFileSync(new URL("biome.json", root), "utf8")) as {
    linter: { rules: Record<string, string | Record<string, unknown>> };
  };
  const raised = (group: string, rule: string) => {
    const rules = linter.rules[group];
    return typeof rules === "object" && rules[rule] === "error";
  };
  const enabled = [...(await biome("rage", "--linter")).matchAll(/^ +([a-z0-9]+)\/(\w+)$/gm)];
  const notices = await Promise.all(
    enabled.map(async ([, group = "", rule = ""]) => {
      const severity = /^- Default severity: (\w+)/m.exec(await biome("explain", rule))?.[1];
      assert.ok(severity, `biome explain ${rule} names no default severity`);
      return severity === "info" ? { group, rule } : undefined;
    }),
  );
  const found = notices.filter((notice) => notice !== undefined);
  assert.ok(found.length > 0, "biome rage --linter listed no notice rule, so its output changed");
  assert.deepEqual(
    found.filter(({ group, rule }) => !raised(group, rule)),
    [],
    'set these rules to "error" in biome.json',
  );
});
