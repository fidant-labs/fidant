import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// `biome ci` has a flag that fails on warnings but none for notices (severity "info"), so biome.json
// raises each recommended rule that is a notice by default. This fails when a Biome upgrade adds one.
const root = new URL("../../../", import.meta.url);
const pkg = realpathSync(new URL("node_modules/@biomejs/biome/package.json", root));
const require = createRequire(pkg);
// ponytail: the native binary, since the npm wrapper starts Node once per rule; no musl support.
const bin = require.resolve(`@biomejs/cli-${process.platform}-${process.arch}/biome`);

function biome(...args: string[]): string {
  const env = { ...process.env, NO_COLOR: "1" };
  return execFileSync(bin, args, { cwd: fileURLToPath(root), env, encoding: "utf8" });
}

test("every enabled lint rule that is a notice by default fails pnpm lint", () => {
  const { linter } = JSON.parse(readFileSync(new URL("biome.json", root), "utf8")) as {
    linter: { rules: Record<string, string | Record<string, unknown>> };
  };
  const raised = (group: string, rule: string) => {
    const rules = linter.rules[group];
    return typeof rules === "object" && rules[rule] === "error";
  };
  const enabled = biome("rage", "--linter").matchAll(/^ +([a-z0-9]+)\/(\w+)$/gm);
  // One at a time: a burst of processes would slow the timed tests that run next to this one.
  const notices = [...enabled].filter(([, , rule = ""]) => {
    const severity = /^- Default severity: (\w+)/m.exec(biome("explain", rule))?.[1];
    assert.ok(severity, `biome explain ${rule} names no default severity`);
    return severity === "info";
  });
  assert.ok(notices.length > 0, "found no notice rule, so the output of biome rage changed");
  const missing = notices.filter(([, group = "", rule = ""]) => !raised(group, rule));
  assert.deepEqual(
    missing.map(([name]) => name.trim()),
    [],
    'set these rules to "error" in biome.json',
  );
});
