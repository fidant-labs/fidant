import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { builtinModules } from "node:module";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildTarball, releasePackage } from "./tarball.ts";

const cliDir = fileURLToPath(new URL("..", import.meta.url));

test("the tarball holds one runnable bundle, the license and a release package.json", async () => {
  // Under apps/cli (in the ignored dist/), so the bundle finds node-datachannel in
  // apps/cli/node_modules as it would in an install.
  await mkdir(join(cliDir, "dist"), { recursive: true });
  const outDir = await mkdtemp(join(cliDir, "dist", "test-"));
  try {
    const { version } = JSON.parse(await readFile(join(cliDir, "package.json"), "utf8")) as {
      version: string;
    };
    const { tarball, stage } = await buildTarball(outDir);
    assert.equal(basename(tarball), `fidant-${version}.tgz`);
    const listed = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).trim().split("\n");
    assert.deepEqual(listed.sort(), [
      "package/LICENSE",
      "package/dist/fidant.mjs",
      "package/package.json",
    ]);

    const bundlePath = join(stage, "dist", "fidant.mjs");
    const bundle = await readFile(bundlePath, "utf8");
    assert.ok(bundle.startsWith("#!/usr/bin/env node\n"), "the bundle starts with its shebang");
    assert.equal((await stat(bundlePath)).mode & 0o111, 0o111, "the bundle is executable");
    // Everything but Node's own modules and node-datachannel is inside the bundle.
    const imported = [...bundle.matchAll(/^import .*? from "([^"]+)";$/gm)].map(
      (match) => match[1],
    );
    assert.ok(imported.includes("node-datachannel/polyfill"));
    for (const specifier of imported) {
      assert.ok(
        specifier?.startsWith("node:") ||
          builtinModules.includes(specifier ?? "") ||
          specifier?.startsWith("node-datachannel"),
        `the bundle imports ${specifier} from outside it`,
      );
    }

    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(process.execPath, [bundlePath, "--version"], { timeout: 5000 }, (error, out) =>
        error ? reject(error) : resolve(out),
      );
    });
    assert.equal(stdout, `${version}\n`);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test("the release package.json depends only on node-datachannel, pinned", () => {
  const cli = {
    version: "1.2.3",
    license: "MIT",
    dependencies: { "@fidant/transfer": "workspace:*", "node-datachannel": "0.33.6" },
  };
  const release = releasePackage(cli, 26);
  assert.equal(release.version, "1.2.3");
  assert.equal(release.license, "MIT");
  assert.deepEqual(release.bin, { fidant: "dist/fidant.mjs" });
  assert.deepEqual(release.dependencies, { "node-datachannel": "0.33.6" });
  assert.deepEqual(release.engines, { node: ">=26" });
  assert.throws(() =>
    releasePackage({ ...cli, dependencies: { "node-datachannel": "^0.33.6" } }, 26),
  );
});
