// Bundles the fidant command into one release tarball, dist/fidant-<version>.tgz (FID-527).
// The bundle holds main.ts and everything it imports (@fidant/protocol, @fidant/transfer), so the
// tarball installs with no checkout. node-datachannel stays outside it: it ships a native binary per
// platform, which npm picks when it installs the tarball.
//
// The tarball carries an npm-shrinkwrap.json with the versions and integrity hashes that
// pnpm-lock.yaml resolves for node-datachannel's tree (FID-573). npm follows it only as the root
// project's lockfile: `npm ci --omit=dev --ignore-scripts` in the unpacked tarball installs exactly
// those packages, and refuses one whose hash differs. `npm install -g` of the tarball ignores it
// (npm 11 strips `_hasShrinkwrap` from a local tarball's manifest, @npmcli/package-json's
// `_attributes` step), so it isn't a supported install (docs/decisions/0056). install-check.ts is
// the nightly check that the npm ci install follows the shrinkwrap.
//
//   pnpm --filter @fidant/cli tarball

import { execFileSync } from "node:child_process";
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { load } from "js-yaml";

const cliDir = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = join(cliDir, "..", "..");

type CliPackage = { version: string; license: string; dependencies: Record<string, string> };

/** The release package.json: the bundle as `fidant`, and node-datachannel as its only dependency. */
export function releasePackage(cli: CliPackage, nodeMajor: number) {
  const nodeDataChannel = cli.dependencies["node-datachannel"];
  if (!nodeDataChannel || !/^\d+\.\d+\.\d+$/.test(nodeDataChannel)) {
    throw new Error("apps/cli/package.json must pin node-datachannel to an exact version");
  }
  return {
    name: "fidant",
    version: cli.version,
    description:
      "Send a file end-to-end encrypted, straight from your computer to the recipient's browser",
    license: cli.license,
    homepage: "https://fidant.se",
    repository: {
      type: "git",
      url: "git+https://github.com/fidant-labs/fidant.git",
      directory: "apps/cli",
    },
    // Not on npm: the tarball is installed from a release, so it must never be published by mistake.
    private: true,
    type: "module",
    bin: { fidant: "dist/fidant.mjs" },
    // npm pack leaves out npm-shrinkwrap.json unless files names it.
    files: ["dist", "npm-shrinkwrap.json"],
    engines: { node: `>=${nodeMajor}` },
    dependencies: { "node-datachannel": nodeDataChannel },
  };
}

type LockPackage = {
  resolution: { integrity?: string; tarball?: string; type?: string };
  engines?: Record<string, string>;
  os?: string[];
  cpu?: string[];
  libc?: string[];
  hasBin?: boolean;
};
type LockSnapshot = {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};
type Lockfile = {
  lockfileVersion: string;
  importers: Record<string, { dependencies?: Record<string, { version: string }> }>;
  packages: Record<string, LockPackage>;
  snapshots: Record<string, LockSnapshot>;
};

/** pnpm leaves out the tarball URL of a package from the default registry; npm's lockfile names it. */
function registryTarball(name: string, version: string) {
  return `https://registry.npmjs.org/${name}/-/${name.split("/").pop()}-${version}.tgz`;
}

/**
 * The release's npm-shrinkwrap.json: every package in the release's dependency tree, at the version
 * and with the integrity hash that pnpm-lock.yaml resolves for apps/cli, placed flat in node_modules.
 * Throws on anything it can't pin that way rather than leaving it to npm to resolve.
 */
export function releaseShrinkwrap(
  release: Omit<ReturnType<typeof releasePackage>, "dependencies"> & {
    dependencies: Record<string, string>;
  },
  lockfileText: string,
  importer = "apps/cli",
) {
  const lock = load(lockfileText) as Lockfile;
  if (lock.lockfileVersion !== "9.0") {
    throw new Error(`pnpm-lock.yaml has lockfileVersion ${lock.lockfileVersion}, not 9.0`);
  }
  const locked = lock.importers[importer]?.dependencies ?? {};
  const roots = Object.entries(release.dependencies).map(([name, version]) => {
    if (locked[name]?.version !== version) {
      throw new Error(
        `pnpm-lock.yaml resolves ${name} for ${importer} to ${locked[name]?.version}, not ${version}`,
      );
    }
    return [name, version] as const;
  });

  // Placed packages by name, and those reached through dependencies alone, never optionalDependencies.
  const placed = new Map<string, string>();
  const required = new Set<string>();
  const snapshots = new Map<string, LockSnapshot>();
  const walk = (name: string, version: string, viaOptional: boolean) => {
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
      throw new Error(
        `${name}@${version} is not a plain registry version, which the shrinkwrap can't pin`,
      );
    }
    const seen = placed.get(name);
    if (seen !== undefined && seen !== version) {
      throw new Error(
        `the tree holds ${name}@${seen} and ${name}@${version}; the shrinkwrap places one version only`,
      );
    }
    const again = seen !== undefined && (viaOptional || required.has(name));
    placed.set(name, version);
    if (!viaOptional) {
      required.add(name);
    }
    if (again) {
      return;
    }
    const snapshot = lock.snapshots[`${name}@${version}`];
    if (!snapshot) {
      throw new Error(`pnpm-lock.yaml has no snapshot for ${name}@${version}`);
    }
    snapshots.set(name, snapshot);
    for (const [dep, v] of Object.entries(snapshot.dependencies ?? {})) {
      walk(dep, v, viaOptional);
    }
    for (const [dep, v] of Object.entries(snapshot.optionalDependencies ?? {})) {
      walk(dep, v, true);
    }
  };
  for (const [name, version] of roots) {
    walk(name, version, false);
  }

  const packages: Record<string, unknown> = {
    "": {
      name: release.name,
      version: release.version,
      license: release.license,
      dependencies: release.dependencies,
      bin: release.bin,
      engines: release.engines,
    },
  };
  for (const name of [...placed.keys()].sort()) {
    const version = placed.get(name) as string;
    const key = `${name}@${version}`;
    const pkg = lock.packages[key];
    const integrity = pkg?.resolution.integrity;
    if (!pkg || !integrity || pkg.resolution.tarball || pkg.resolution.type) {
      throw new Error(`pnpm-lock.yaml has no registry integrity hash for ${key}`);
    }
    if (pkg.hasBin) {
      throw new Error(`${key} has a bin, which the shrinkwrap doesn't record`);
    }
    const snapshot = snapshots.get(name) as LockSnapshot;
    packages[`node_modules/${name}`] = {
      version,
      resolved: registryTarball(name, version),
      integrity,
      ...(required.has(name) ? {} : { optional: true }),
      // Exact versions where npm's own lockfile has the declared ranges: pnpm-lock.yaml records only
      // what it resolved. They satisfy themselves, so npm ci and npm ls accept them.
      ...(snapshot.dependencies && { dependencies: snapshot.dependencies }),
      ...(snapshot.optionalDependencies && { optionalDependencies: snapshot.optionalDependencies }),
      ...(pkg.cpu && { cpu: pkg.cpu }),
      ...(pkg.os && { os: pkg.os }),
      ...(pkg.libc && { libc: pkg.libc }),
      ...(pkg.engines && { engines: pkg.engines }),
    };
  }
  return {
    name: release.name,
    version: release.version,
    lockfileVersion: 3,
    requires: true,
    packages,
  };
}

/** Builds dist/fidant-<version>.tgz under `outDir`; returns its path, the staged package and what the bundle imports from outside it. */
export async function buildTarball(outDir = join(cliDir, "dist")) {
  const cli = JSON.parse(await readFile(join(cliDir, "package.json"), "utf8")) as CliPackage;
  const nodeVersion = (await readFile(join(repoRoot, ".node-version"), "utf8")).trim();
  const nodeMajor = Number(/^(\d+)(?:\.|$)/.exec(nodeVersion)?.[1]);
  if (!Number.isInteger(nodeMajor)) {
    throw new Error(
      `.node-version must start with Node's major version, not ${JSON.stringify(nodeVersion)}`,
    );
  }
  const stage = join(outDir, "package");
  await rm(stage, { recursive: true, force: true });
  await mkdir(join(stage, "dist"), { recursive: true });

  const bundle = join(stage, "dist", "fidant.mjs");
  // main.ts starts with a shebang, which esbuild keeps, so the bundle needs no banner.
  const { metafile } = await build({
    entryPoints: [join(cliDir, "src", "main.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: `node${nodeMajor}`,
    // Also keeps its subpaths, such as node-datachannel/polyfill, outside the bundle.
    external: ["node-datachannel"],
    outfile: bundle,
    metafile: true,
    logLevel: "warning",
  });
  await chmod(bundle, 0o755);
  const release = releasePackage(cli, nodeMajor);
  await writeFile(join(stage, "package.json"), `${JSON.stringify(release, null, 2)}\n`);
  const lockfile = await readFile(join(repoRoot, "pnpm-lock.yaml"), "utf8");
  await writeFile(
    join(stage, "npm-shrinkwrap.json"),
    `${JSON.stringify(releaseShrinkwrap(release, lockfile), null, 2)}\n`,
  );
  await copyFile(join(repoRoot, "LICENSE"), join(stage, "LICENSE"));

  const name = execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--loglevel=warn", "--pack-destination", outDir],
    {
      cwd: stage,
      // No registry request: npm's update check would otherwise run here, also under `pnpm check`.
      env: { ...process.env, npm_config_update_notifier: "false" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    },
  ).trim();
  // What the bundle leaves to Node at run time: Node's own modules and node-datachannel.
  const external = Object.values(metafile.outputs).flatMap((output) =>
    output.imports.filter((entry) => entry.external).map((entry) => entry.path),
  );
  return { tarball: join(outDir, name), stage, external };
}

if (import.meta.main) {
  const { tarball } = await buildTarball();
  console.log(tarball);
}
