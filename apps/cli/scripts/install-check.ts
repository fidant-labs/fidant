// Installs the release tarball the documented way and checks that npm placed exactly what its
// npm-shrinkwrap.json pins (FID-595). npm follows the shrinkwrap only as the root project's lockfile,
// so only `npm ci --omit=dev --ignore-scripts` in the unpacked tarball installs from it; `npm install
// -g` of the tarball ignores it and resolves node-datachannel's ranges against the registry (see
// tarball.ts). This check is what shows that the documented install still follows the shrinkwrap:
// every installed package at the version, tarball URL and integrity hash it pins, every package it
// requires present, each platform package installed exactly when it fits this machine, and npm
// refusing a tarball whose hash differs. The nightly workflow runs it on a fresh build, and FID-530's
// release can run it on the file it uploads. It needs the registry, so `pnpm check` never runs it.
//
//   node apps/cli/scripts/install-check.ts apps/cli/dist/fidant-<version>.tgz

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

type ShrinkwrapEntry = {
  name?: string;
  version?: string;
  resolved?: string;
  integrity?: string;
  optional?: boolean;
  os?: string[];
  cpu?: string[];
  libc?: string[];
};
export type Shrinkwrap = { packages: Record<string, ShrinkwrapEntry> };

/** A node of `npm ls --json --all --long`; an optional dependency npm left out is `{}`. */
export type LsNode = {
  name?: string;
  version?: string;
  resolved?: string;
  integrity?: string;
  path?: string;
  dependencies?: Record<string, LsNode>;
};

/** The machine npm installs on; libc is undefined off Linux, and null where npm finds no family. */
export type Host = { platform: string; arch: string; libc?: string | null };

/** npm-install-checks' checkList: no `!`-negated value may match, and a plain one must if any. */
function matchesList(value: string | null | undefined, list: string[]) {
  if (list.length === 1 && list[0] === "any") {
    return true;
  }
  let negated = 0;
  let match = false;
  for (const entry of list) {
    if (entry.startsWith("!")) {
      negated++;
      if (value === entry.slice(1)) {
        return false;
      }
    } else {
      match ||= value === entry;
    }
  }
  return match || negated === list.length;
}

/** npm-install-checks' checkPlatform: a missing field allows any value, and a libc field needs a libc. */
export function fitsHost(entry: ShrinkwrapEntry, host: Host) {
  return (
    (!entry.os || matchesList(host.platform, entry.os)) &&
    (!entry.cpu || matchesList(host.arch, entry.cpu)) &&
    (!entry.libc || (Boolean(host.libc) && matchesList(host.libc, entry.libc)))
  );
}

/** This machine as npm 11 sees it (npm-install-checks' current-env): /usr/bin/ldd first, then Node's report. */
export function currentHost(): Host {
  const host = { platform: process.platform, arch: process.arch };
  if (process.platform !== "linux") {
    return host;
  }
  try {
    const ldd = readFileSync("/usr/bin/ldd", "utf8");
    return {
      ...host,
      libc: ldd.includes("musl") ? "musl" : ldd.includes("GNU C Library") ? "glibc" : null,
    };
  } catch {
    const report = process.report.getReport() as {
      header?: { glibcVersionRuntime?: string };
      sharedObjects?: string[];
    };
    const musl = report.sharedObjects?.some(
      (file) => file.includes("libc.musl-") || file.includes("ld-musl-"),
    );
    return { ...host, libc: report.header?.glibcVersionRuntime ? "glibc" : musl ? "musl" : null };
  }
}

/**
 * Installed packages by their path under the root, such as `node_modules/detect-libc`. npm ls walks
 * breadth-first and prints a path's later sightings as a stub without `dependencies` (with --long it
 * keeps version, resolved and integrity), so a depth-first walk can meet the stub first: the first
 * sighting is recorded, and the walk always descends, so the full node's subtree is still visited.
 */
export function installedPackages(tree: LsNode) {
  const installed = new Map<string, LsNode>();
  const root = tree.path ?? "";
  const visit = (node: LsNode) => {
    for (const child of Object.values(node.dependencies ?? {})) {
      // `{}` is an optional dependency npm left out, and a missing one has no path either.
      if (child.path === undefined) {
        continue;
      }
      const key = relative(root, child.path).split(sep).join("/");
      if (!installed.has(key)) {
        installed.set(key, child);
      }
      visit(child);
    }
  };
  visit(tree);
  return installed;
}

/** What differs between the shrinkwrap and the installed tree, one line each; empty when they agree. */
export function installDifferences(shrinkwrap: Shrinkwrap, tree: LsNode, host: Host) {
  const differences: string[] = [];
  const root = shrinkwrap.packages[""] ?? {};
  if (tree.name !== root.name || tree.version !== root.version) {
    differences.push(
      `the root is ${tree.name}@${tree.version}, not ${root.name}@${root.version} as the shrinkwrap names`,
    );
  }
  const installed = installedPackages(tree);
  for (const [path, node] of installed) {
    const pinned = shrinkwrap.packages[path];
    if (!pinned) {
      differences.push(`${path}@${node.version} is installed but not in the shrinkwrap`);
      continue;
    }
    for (const field of ["version", "resolved", "integrity"] as const) {
      if (node[field] !== pinned[field]) {
        differences.push(
          `${path} has ${field} ${node[field]}, not ${pinned[field]} as the shrinkwrap pins`,
        );
      }
    }
    if (pinned.optional && !fitsHost(pinned, host)) {
      differences.push(`${path} is installed, though it is for another platform`);
    }
  }
  for (const [path, pinned] of Object.entries(shrinkwrap.packages)) {
    if (path === "" || installed.has(path)) {
      continue;
    }
    if (!pinned.optional) {
      differences.push(`${path} is required by the shrinkwrap but not installed`);
    } else if (fitsHost(pinned, host)) {
      differences.push(`${path} fits this platform but is not installed`);
    }
  }
  return differences;
}

/** The environment npm runs in: base, without settings that pnpm or a user's shell set for npm. */
function npmEnv(base: NodeJS.ProcessEnv = process.env) {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (!key.toLowerCase().startsWith("npm_config_")) {
      env[key] = value;
    }
  }
  env.npm_config_update_notifier = "false";
  return env;
}

/** Unpacks a release tarball into dir, without its top `package/` directory. */
export function unpack(tarball: string, dir: string) {
  execFileSync("tar", ["-xzf", tarball, "-C", dir, "--strip-components=1"], { stdio: "inherit" });
}

/** The documented install, run in an unpacked tarball with its own npm cache, in base's environment; never throws. */
export function npmCi(dir: string, cache: string, base: NodeJS.ProcessEnv = process.env) {
  return spawnSync(
    "npm",
    ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--cache", cache],
    { cwd: dir, env: npmEnv(base), encoding: "utf8" },
  );
}

/** What failed, one line each, empty when the install follows the shrinkwrap, and how many packages it placed. */
async function check(tarball: string): Promise<{ differences: string[]; count: number }> {
  const work = await mkdtemp(join(tmpdir(), "fidant-install-check-"));
  try {
    const good = join(work, "good");
    const bad = join(work, "bad");
    await Promise.all([mkdir(good), mkdir(bad)]);
    unpack(tarball, good);
    unpack(tarball, bad);
    const shrinkwrapText = await readFile(join(good, "npm-shrinkwrap.json"), "utf8");
    const shrinkwrap = JSON.parse(shrinkwrapText) as Shrinkwrap;
    const { version } = JSON.parse(await readFile(join(good, "package.json"), "utf8")) as {
      version: string;
    };

    const ci = npmCi(good, join(work, "cache-good"));
    process.stderr.write(ci.stderr);
    if (ci.status !== 0) {
      return { differences: [`npm ci exited with ${ci.status}`], count: 0 };
    }
    const ls = spawnSync("npm", ["ls", "--json", "--all", "--long"], {
      cwd: good,
      env: npmEnv(),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    if (ls.status !== 0) {
      process.stderr.write(ls.stderr);
      return { differences: [`npm ls exited with ${ls.status}`], count: 0 };
    }
    const tree = JSON.parse(ls.stdout) as LsNode;
    const differences = installDifferences(shrinkwrap, tree, currentHost());

    // Loads the bundle and node-datachannel's native binding from the install.
    const run = spawnSync(process.execPath, [join(good, "dist", "fidant.mjs"), "--version"], {
      encoding: "utf8",
      timeout: 30_000,
    });
    if (run.stdout !== `${version}\n`) {
      differences.push(
        `dist/fidant.mjs --version printed ${JSON.stringify(run.stdout)}, not ${version} (exit ${run.status}): ${run.stderr}`,
      );
    }

    // The control: npm ci must refuse a required package whose hash differs from the shrinkwrap's.
    const target = Object.entries(shrinkwrap.packages).find(
      ([path, entry]) => path !== "" && !entry.optional && entry.integrity,
    );
    if (!target) {
      differences.push("the shrinkwrap pins no required package to alter for the control");
    } else {
      const [path, entry] = target;
      const altered = structuredClone(shrinkwrap);
      altered.packages[path] = {
        ...entry,
        // A well-formed sha512 hash, of the empty string, which no package tarball has.
        integrity: `sha512-${createHash("sha512").update("").digest("base64")}`,
      };
      await writeFile(join(bad, "npm-shrinkwrap.json"), `${JSON.stringify(altered, null, 2)}\n`);
      const refused = npmCi(bad, join(work, "cache-bad"));
      const output = `${refused.stdout}${refused.stderr}`;
      if (refused.status === 0 || !output.includes("EINTEGRITY")) {
        differences.push(
          `npm ci with a wrong hash for ${path} exited with ${refused.status} and no EINTEGRITY`,
        );
      }
    }
    return { differences, count: installedPackages(tree).size };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const tarball = process.argv[2];
  if (!tarball) {
    console.error("usage: node apps/cli/scripts/install-check.ts <fidant-<version>.tgz>");
    process.exit(2);
  }
  const npmVersion = execFileSync("npm", ["--version"], { env: npmEnv(), encoding: "utf8" });
  console.log(`npm ${npmVersion.trim()}`);
  const { differences, count } = await check(tarball);
  if (differences.length > 0) {
    for (const difference of differences) {
      console.error(difference);
    }
    process.exit(1);
  }
  console.log(
    `the install follows npm-shrinkwrap.json: ${count} packages, EINTEGRITY on a wrong hash`,
  );
}
