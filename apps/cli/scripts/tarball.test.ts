import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { builtinModules } from "node:module";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import { buildTarball, releasePackage, releaseShrinkwrap } from "./tarball.ts";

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
    const { tarball, stage, external } = await buildTarball(outDir);
    assert.equal(basename(tarball), `fidant-${version}.tgz`);
    const listed = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).trim().split("\n");
    assert.deepEqual(listed.sort(), [
      "package/LICENSE",
      "package/dist/fidant.mjs",
      "package/npm-shrinkwrap.json",
      "package/package.json",
    ]);

    // The shrinkwrap pins node-datachannel's whole tree to what pnpm-lock.yaml resolves.
    const shrinkwrap = JSON.parse(await readFile(join(stage, "npm-shrinkwrap.json"), "utf8")) as {
      packages: Record<string, { version?: string; integrity?: string; optional?: boolean }>;
    };
    const lock = load(await readFile(join(cliDir, "..", "..", "pnpm-lock.yaml"), "utf8")) as {
      packages: Record<string, { resolution: { integrity: string } }>;
      snapshots: Record<string, { dependencies?: Record<string, string> }>;
    };
    const pinned = (await readFile(join(stage, "package.json"), "utf8")).match(
      /"node-datachannel": "([^"]+)"/,
    )?.[1];
    assert.equal(shrinkwrap.packages["node_modules/node-datachannel"]?.version, pinned);
    // Every dependency node-datachannel declares outright is in it, and not optional.
    for (const [name, version] of Object.entries(
      lock.snapshots[`node-datachannel@${pinned}`]?.dependencies ?? {},
    )) {
      assert.equal(shrinkwrap.packages[`node_modules/${name}`]?.version, version);
      assert.equal(shrinkwrap.packages[`node_modules/${name}`]?.optional, undefined);
    }
    for (const [path, entry] of Object.entries(shrinkwrap.packages)) {
      if (path === "") {
        continue;
      }
      const name = path.slice("node_modules/".length);
      assert.equal(
        entry.integrity,
        lock.packages[`${name}@${entry.version}`]?.resolution.integrity,
        `${path} carries pnpm-lock.yaml's integrity hash`,
      );
    }

    const bundlePath = join(stage, "dist", "fidant.mjs");
    const bundle = await readFile(bundlePath, "utf8");
    assert.ok(bundle.startsWith("#!/usr/bin/env node\n"), "the bundle starts with its shebang");
    assert.equal((await stat(bundlePath)).mode & 0o111, 0o111, "the bundle is executable");
    // Everything but Node's own modules and node-datachannel is inside the bundle.
    assert.ok(external.includes("node-datachannel/polyfill"));
    for (const specifier of external) {
      assert.ok(
        specifier.startsWith("node:") ||
          builtinModules.includes(specifier) ||
          specifier === "node-datachannel" ||
          specifier.startsWith("node-datachannel/"),
        `the bundle imports ${specifier} from outside it`,
      );
    }

    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(process.execPath, [bundlePath, "--version"], { timeout: 30_000 }, (error, out) =>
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

const lockfile = (body: string) => `lockfileVersion: '9.0'

importers:

  apps/cli:
    dependencies:
      root:
        specifier: 1.0.0
        version: 1.0.0

${body}`;

const fixture = lockfile(`packages:

  root@1.0.0:
    resolution: {integrity: sha512-root}
    engines: {node: '>=18'}

  '@scope/plat@1.0.0':
    resolution: {integrity: sha512-plat}
    cpu: [arm64]
    os: [linux]
    libc: [musl]

  shared@2.0.0:
    resolution: {integrity: sha512-shared}

  only-optional@3.0.0:
    resolution: {integrity: sha512-only}

snapshots:

  root@1.0.0:
    dependencies:
      shared: 2.0.0
    optionalDependencies:
      '@scope/plat': 1.0.0

  '@scope/plat@1.0.0':
    dependencies:
      shared: 2.0.0
      only-optional: 3.0.0

  shared@2.0.0: {}

  only-optional@3.0.0: {}
`);

const fixtureRelease = {
  ...releasePackage(
    { version: "1.2.3", license: "MIT", dependencies: { "node-datachannel": "0.33.6" } },
    26,
  ),
  dependencies: { root: "1.0.0" },
};

test("the shrinkwrap places the locked tree flat, with hashes, platforms and optional flags", () => {
  const { packages, lockfileVersion } = releaseShrinkwrap(fixtureRelease, fixture);
  assert.equal(lockfileVersion, 3);
  assert.deepEqual(Object.keys(packages), [
    "",
    "node_modules/@scope/plat",
    "node_modules/only-optional",
    "node_modules/root",
    "node_modules/shared",
  ]);
  assert.deepEqual(packages[""], {
    name: "fidant",
    version: "1.2.3",
    license: "MIT",
    dependencies: { root: "1.0.0" },
    bin: { fidant: "dist/fidant.mjs" },
    engines: { node: ">=26" },
  });
  assert.deepEqual(packages["node_modules/root"], {
    version: "1.0.0",
    resolved: "https://registry.npmjs.org/root/-/root-1.0.0.tgz",
    integrity: "sha512-root",
    dependencies: { shared: "2.0.0" },
    optionalDependencies: { "@scope/plat": "1.0.0" },
    engines: { node: ">=18" },
  });
  assert.deepEqual(packages["node_modules/@scope/plat"], {
    version: "1.0.0",
    resolved: "https://registry.npmjs.org/@scope/plat/-/plat-1.0.0.tgz",
    integrity: "sha512-plat",
    optional: true,
    dependencies: { shared: "2.0.0", "only-optional": "3.0.0" },
    cpu: ["arm64"],
    os: ["linux"],
    libc: ["musl"],
  });
  // Reached through dependencies too, so required; reached only through an optional package, so optional.
  assert.equal((packages["node_modules/shared"] as { optional?: boolean }).optional, undefined);
  assert.equal((packages["node_modules/only-optional"] as { optional?: boolean }).optional, true);
});

test("the shrinkwrap refuses a tree it can't pin to registry versions and hashes", () => {
  const build =
    (text: string, release = fixtureRelease) =>
    () =>
      releaseShrinkwrap(release, text);
  // The lockfile resolves another version than the release pins.
  assert.throws(
    build(fixture, { ...fixtureRelease, dependencies: { root: "1.0.1" } }),
    /resolves root/,
  );
  assert.throws(
    build(fixture.replace("lockfileVersion: '9.0'", "lockfileVersion: '6.0'")),
    /lockfileVersion/,
  );
  // No integrity hash, or a tarball outside the registry.
  assert.throws(
    build(fixture.replace("{integrity: sha512-shared}", "{tarball: https://example.test/s.tgz}")),
    /integrity/,
  );
  assert.throws(
    build(
      fixture.replace(
        "{integrity: sha512-shared}",
        "{integrity: sha512-shared, tarball: https://example.test/s.tgz}",
      ),
    ),
    /integrity/,
  );
  // Two versions of one name, a version with peer suffixes, a package with a bin.
  assert.throws(
    build(
      fixture.replace(
        "      shared: 2.0.0\n      only-optional",
        "      shared: 2.0.1\n      only-optional",
      ),
    ),
    /places one version/,
  );
  assert.throws(
    build(
      fixture.replace(
        "      shared: 2.0.0\n    optional",
        "      shared: 2.0.0(peer@1.0.0)\n    optional",
      ),
    ),
    /plain registry version/,
  );
  assert.throws(
    build(
      fixture.replace("{integrity: sha512-only}", "{integrity: sha512-only}\n    hasBin: true"),
    ),
    /bin/,
  );
  // A package with no snapshot entry: the lockfile is malformed, not dependency-free.
  assert.throws(
    build(fixture.replace("  only-optional@3.0.0: {}\n", "")),
    /no snapshot for only-optional@3\.0\.0/,
  );
});
