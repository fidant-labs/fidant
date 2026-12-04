// Reads and rewrites the Homebrew formula for the fidant command in fidant-labs/homebrew-tap, for
// the command release workflow (FID-530, docs/decisions/0068-command-releases-in-the-tap.md). A
// version counts as released when the tap has a published release v<version>, the formula's url
// names that release's file and the formula's sha256 equals the digest of that file. `plan` decides
// from the version, the tap's formula and the digest of the published release's file, if any;
// `point` moves the formula's url and sha256 to a new file and keeps every other
// line. Both refuse a formula whose shape the release doesn't know: one url and one sha256, both at
// the top level of the class, `depends_on "node"` and the `npm ci` line that follows the tarball's
// npm-shrinkwrap.json (docs/decisions/0056-install-the-command-with-npm-ci.md).
//
//   node apps/cli/scripts/formula.ts plan <version> <fidant.rb> <none|sha256>
//     The last argument is `none` when the tap has no published release v<version>, else the
//     sha256 (64 lowercase hex digits) of that release's one file. Prints `version=<version>`,
//     `release=<true|false>` (whether to build and publish) and `published=<true|false>` (the
//     release exists, so the publish must find its file equal to the new build, and a dry run
//     must not let Homebrew download that file) as lines for "$GITHUB_OUTPUT", and why on stderr.
//     Exits 1 on a downgrade.
//   node apps/cli/scripts/formula.ts point <fidant.rb> <version> <sha256> [<out.rb>]
//     Writes the formula with url and sha256 pointing at fidant-<version>.tgz in release
//     v<version>, to <out.rb> or stdout.
//
// Every refusal prints `formula: <reason>` on stderr and exits 1; wrong usage exits 2.

import { readFileSync, writeFileSync } from "node:fs";

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const sha256Pattern = /^[0-9a-f]{64}$/;
const tapReleases = "https://github.com/fidant-labs/homebrew-tap/releases/download";
const npmCiLine = 'system "npm", "ci", "--omit=dev", *std_npm_args(prefix: false)';

export const releaseTag = (version: string) => `v${checkVersion(version)}`;

export const releaseUrl = (version: string) =>
  `${tapReleases}/${releaseTag(version)}/fidant-${version}.tgz`;

function checkVersion(version: string) {
  if (!versionPattern.test(version)) {
    throw new Error(`version ${JSON.stringify(version)} is not X.Y.Z`);
  }
  return version;
}

/** Negative when a is older than b, 0 when equal, positive when newer. */
export function compareVersions(a: string, b: string) {
  const left = checkVersion(a).split(".").map(Number);
  const right = checkVersion(b).split(".").map(Number);
  for (const [i, part] of left.entries()) {
    const other = right[i] ?? 0;
    if (part !== other) {
      return part - other;
    }
  }
  return 0;
}

/** The index of the one line that sets `key`, which must sit at the class's top level. */
function topLevelLine(lines: string[], key: string) {
  const pattern = new RegExp(`^\\s*${key}\\s`);
  const found = lines.flatMap((line, index) => (pattern.test(line) ? [{ line, index }] : []));
  const [only] = found;
  if (!only || found.length !== 1) {
    throw new Error(`the formula sets ${key} ${found.length} times, not once`);
  }
  if (!new RegExp(`^  ${key} "[^"]*"$`).test(only.line)) {
    throw new Error(`the formula's ${key} is not a top-level ${key} "<value>" line`);
  }
  return only;
}

/** Checks the formula's shape and returns its lines and where its url and sha256 are. */
function parseFormula(text: string) {
  const lines = text.split("\n");
  const url = topLevelLine(lines, "url").index;
  const sha256 = topLevelLine(lines, "sha256").index;
  if (!lines.includes('  depends_on "node"')) {
    throw new Error('the formula has no top-level depends_on "node"');
  }
  if (!lines.some((line) => line.trim() === npmCiLine)) {
    throw new Error(`the formula has no line ${npmCiLine}`);
  }
  return { lines, url, sha256 };
}

/** The version whose release file the formula's url names. */
export function formulaVersion(text: string) {
  const { lines, url } = parseFormula(text);
  const value = (lines[url] ?? "").slice('  url "'.length, -1);
  const match =
    /^https:\/\/github\.com\/fidant-labs\/homebrew-tap\/releases\/download\/v([^/]+)\/fidant-([^/]+)\.tgz$/.exec(
      value,
    );
  const version = match?.[1];
  if (!version || version !== match?.[2] || !versionPattern.test(version)) {
    throw new Error(`the formula's url ${value} names no release file of the tap`);
  }
  return version;
}

/** The digest the formula's sha256 line holds. */
export function formulaSha256(text: string) {
  const { lines, sha256 } = parseFormula(text);
  return (lines[sha256] ?? "").slice('  sha256 "'.length, -1);
}

export type Plan = { release: boolean; published: boolean; reason: string };

/**
 * Whether to release `version`, given the tap's formula and the sha256 of the file in the published
 * release v<version> (null when there is none). The version is done only when the formula points at
 * that very file: a release without the formula's checksum is what a run that failed before
 * writing the formula leaves, and `brew install` would fail on it.
 */
export function releasePlan(input: {
  version: string;
  formula: string;
  assetSha256: string | null;
}): Plan {
  const { version, formula, assetSha256 } = input;
  if (assetSha256 !== null && !sha256Pattern.test(assetSha256)) {
    throw new Error(`sha256 ${JSON.stringify(assetSha256)} is not 64 lowercase hex digits`);
  }
  const published = assetSha256 !== null;
  const current = formulaVersion(formula);
  const order = compareVersions(version, current);
  const matches = formulaSha256(formula) === assetSha256;
  if (order === 0 && published && matches) {
    return { release: false, published, reason: `fidant ${version} is already released` };
  }
  if (order < 0) {
    throw new Error(`version ${version} is below the formula's ${current}; bump the version`);
  }
  const reason = !published
    ? `release fidant ${version}`
    : order === 0
      ? `release ${releaseTag(version)} exists but the formula's sha256 is not its file's; point it at the file`
      : `release ${releaseTag(version)} exists but the formula names ${current}; point it at ${version}`;
  return { release: true, published, reason };
}

/** The formula with only its url and sha256 moved to fidant-<version>.tgz with that digest. */
export function pointFormula(text: string, version: string, sha256: string) {
  if (!sha256Pattern.test(sha256)) {
    throw new Error(`sha256 ${JSON.stringify(sha256)} is not 64 lowercase hex digits`);
  }
  const { lines, url, sha256: sha } = parseFormula(text);
  lines[url] = `  url "${releaseUrl(version)}"`;
  lines[sha] = `  sha256 "${sha256}"`;
  return lines.join("\n");
}

function usage(): never {
  console.error(
    [
      "usage: node apps/cli/scripts/formula.ts plan <version> <fidant.rb> <none|sha256>",
      "       node apps/cli/scripts/formula.ts point <fidant.rb> <version> <sha256> [<out.rb>]",
    ].join("\n"),
  );
  process.exit(2);
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "plan" && args.length === 3) {
      const [version = "", path = "", asset = ""] = args;
      if (asset !== "none" && !sha256Pattern.test(asset)) {
        usage();
      }
      const formula = readFileSync(path, "utf8");
      const plan = releasePlan({ version, formula, assetSha256: asset === "none" ? null : asset });
      console.error(plan.reason);
      console.log(`version=${version}\nrelease=${plan.release}\npublished=${plan.published}`);
    } else if (command === "point" && (args.length === 3 || args.length === 4)) {
      const [path = "", version = "", sha256 = "", out] = args;
      const formula = pointFormula(readFileSync(path, "utf8"), version, sha256);
      if (out) {
        writeFileSync(out, formula);
      } else {
        process.stdout.write(formula);
      }
    } else {
      usage();
    }
  } catch (error) {
    console.error(`formula: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
