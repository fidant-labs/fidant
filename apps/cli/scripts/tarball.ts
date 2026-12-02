// Bundles the fidant command into one release tarball, dist/fidant-<version>.tgz (FID-527).
// The bundle holds main.ts and everything it imports (@fidant/protocol, @fidant/transfer), so the
// tarball installs with `npm install -g` and no checkout. node-datachannel stays outside it: it
// ships a native binary per platform, which npm picks when it installs the tarball.
//
//   pnpm --filter @fidant/cli tarball

import { execFileSync } from "node:child_process";
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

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
    files: ["dist"],
    engines: { node: `>=${nodeMajor}` },
    dependencies: { "node-datachannel": nodeDataChannel },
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
  await writeFile(
    join(stage, "package.json"),
    `${JSON.stringify(releasePackage(cli, nodeMajor), null, 2)}\n`,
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
