// Plans ci.yml's cli-compat job, which runs every published fidant release at or above the
// version floor through the CLI's e2e specs against a pull request's stack
// (docs/decisions/0076-run-released-commands-against-pull-requests.md, read with 0055, 0068, 0092,
// 0160 and 0180).
// It reads the releases of fidant-labs/homebrew-tap and the history of its Formula/fidant.rb
// through GitHub's REST API, the floor from MINIMUM_CLI through cliFile, exactly what the
// pages publish at /cli.json, and the pull request's own version from apps/cli/package.json.
// The tap's name lives here and not in a workflow, because the workflow test of FID-530 lets no
// workflow but cli-release.yml name it.
//
// Every published release (not a draft) must be no prerelease, have a tag vX.Y.Z and exactly one
// asset, fidant-X.Y.Z.tgz, with a digest sha256:<64 hex>; anything else fails, naming the release,
// because an odd tap is what this job exists to catch. Then:
//   1. no published release: a notice, and nothing runs;
//   2. the floor is neither a published release nor the own version: an error;
//   3. else every published release at or above the floor runs, and when none is, a notice.
// On a run, each such release's sha256 must also be the one in the newest formula commit on the
// tap's main whose url names its file, which is what `brew install` accepts (0076's check (b)).
// A release that no formula commit names yet and whose published_at is less than FORMULA_WAIT_MS
// from now is left out with a notice instead, since cli-release.yml commits the formula only
// after it publishes the release and GitHub serves its file (0160).
// The formula's history is read only then, newest first, and only until every such release is
// found, to keep API calls low.
//
//   node apps/cli/scripts/cli-compat.ts plan <dir> <part>/<parts> [--output <file>]
//     Plans one of the job's <parts> legs, counted from 1, which share the releases that run (0180).
//     Appends `run=true|false` and `floor=<X.Y.Z>` to <file> (the workflow passes "$GITHUB_OUTPUT"),
//     or prints them on stdout without --output. On a run it writes <dir>/releases.json,
//     [{"version": "X.Y.Z", "sha256": "<64 hex>"}] oldest first. Annotations (`::notice::`,
//     `::error::`) go to stdout, where the runner reads workflow commands, with %, CR and LF
//     escaped. Exits 0 with a notice when nothing runs, 1 with an error on a bad floor or any other
//     failure, 2 on wrong usage.
//
//   node apps/cli/scripts/cli-compat.ts install <dir>
//     Reads <dir>/releases.json and, for each release in order, downloads its file without a
//     sign-in to <dir>/<V>/fidant-<V>.tgz and runs 0076's checks: (a) and (b), its sha256 is the
//     one in releases.json, which the plan matched to the release's digest and the formula;
//     (d) `gh attestation verify` from cli-release.yml on main, with every result's
//     certificate and subject checked exactly (checkAttestation); (c) `gh release verify-asset`
//     on the tap. Then it unpacks the file into <dir>/<V>/install, runs `npm ci --omit=dev
//     --ignore-scripts` there (0056) and checks that `node <dir>/<V>/install/dist/fidant.mjs
//     --version` prints exactly V. It rewrites <dir>/installed.tsv with one line per installed
//     release, `V<TAB><absolute path to fidant.mjs>`, oldest first. The first failure prints
//     `::error::cli-compat: fidant <V>: <check>: <detail>` on stdout and exits 1; wrong usage
//     exits 2. gh reads GH_TOKEN from the environment, which needs `attestations: read`.
//
// GH_TOKEN, when set, is sent as a bearer token on the plan's GETs, which go to
// https://api.github.com only and refuse a redirect, and handed to gh through its environment; it
// is never printed. The release file's download sends no token, and `npm ci` and the release's
// `--version` run without GH_TOKEN and GITHUB_TOKEN in their environment. As the same user as this
// process, they could still read it from here; check (d) is what keeps out code CI didn't build.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  cliFile,
  compareVersions,
  isVersion,
  MINIMUM_CLI,
  parseCliFile,
} from "@fidant/transfer/cli-floor";
import { formulaSha256, formulaVersion, releaseUrl } from "./formula.ts";
import { npmCi, unpack } from "./install-check.ts";

export const TAP = "fidant-labs/homebrew-tap";
export const API = "https://api.github.com";
const FORMULA_PATH = "Formula/fidant.rb";
const SHA256 = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:([0-9a-f]{64})$/;
const COMMIT = /^[0-9a-f]{40}$/;
/** More pages than this is a loop or a tap no release process made. */
const MAX_PAGES = 50;
/** Longer than cli-release.yml's publish job may run between publishing a release and its formula commit. */
export const FORMULA_WAIT_MS = 30 * 60_000;

export type Release = { version: string; sha256: string };
/** A published release and its published_at in ms, NaN when the tap gave none that parses. */
type Published = Release & { publishedAt: number };

/** What a GET answered: its status, its Link header and its parsed JSON body. */
export type Answer = { status: number; link: string | null; body: unknown };
export type Get = (url: string) => Promise<Answer>;

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined;

/** A tap value quoted for a message, so it can't look like part of the sentence. */
const quote = (value: unknown) => JSON.stringify(value) ?? String(value);

/**
 * The published releases in a list-releases answer (all pages joined), oldest first. Drafts are
 * left out; any other release that isn't exactly what the CLI release publishes throws.
 */
export function publishedReleases(json: unknown): Published[] {
  if (!Array.isArray(json)) {
    throw new Error("the tap's release list is not a list");
  }
  const releases: Published[] = [];
  for (const release of json as unknown[]) {
    const tag = field(release, "tag_name");
    const name = `release ${typeof tag === "string" ? quote(tag) : `with id ${quote(field(release, "id"))}`}`;
    const draft = field(release, "draft");
    if (draft === true) {
      continue;
    }
    if (draft !== false) {
      throw new Error(`${name} has no draft flag`);
    }
    if (field(release, "prerelease") !== false) {
      throw new Error(`${name} is a prerelease or has no prerelease flag`);
    }
    const version = typeof tag === "string" && tag.startsWith("v") ? tag.slice(1) : "";
    if (!isVersion(version)) {
      throw new Error(`${name} has no tag vX.Y.Z`);
    }
    const assets = field(release, "assets");
    if (!Array.isArray(assets) || assets.length !== 1) {
      throw new Error(
        `${name} holds ${Array.isArray(assets) ? assets.length : "no list of"} files, not exactly one`,
      );
    }
    const [asset] = assets as unknown[];
    const file = field(asset, "name");
    if (file !== `fidant-${version}.tgz`) {
      throw new Error(`${name} holds ${quote(file)}, not fidant-${version}.tgz`);
    }
    const digest = field(asset, "digest");
    const sha256 = typeof digest === "string" ? DIGEST.exec(digest)?.[1] : undefined;
    if (!sha256) {
      throw new Error(`${name}'s file has digest ${quote(digest)}, not sha256:<64 hex>`);
    }
    if (releases.some((known) => known.version === version)) {
      throw new Error(`${name} is listed twice`);
    }
    const published = field(release, "published_at");
    releases.push({
      version,
      sha256,
      publishedAt: typeof published === "string" ? Date.parse(published) : Number.NaN,
    });
  }
  return releases.sort((a, b) => compareVersions(a.version, b.version));
}

/** The version and sha256 that one formula text offers. */
function formulaEntry(text: string): Release {
  const version = formulaVersion(text);
  const sha256 = formulaSha256(text);
  if (!SHA256.test(sha256)) {
    throw new Error(`the formula's sha256 for ${version} is ${quote(sha256)}, not 64 hex`);
  }
  return { version, sha256 };
}

/**
 * Each version's sha256 in the newest formula commit that names it, from the formula's texts
 * newest first. Any commit, by hand or by the release's App, counts (0076).
 */
export function formulaShas(history: { commit: string; text: string }[]): Map<string, string> {
  const shas = new Map<string, string>();
  for (const { commit, text } of history) {
    let entry: Release;
    try {
      entry = formulaEntry(text);
    } catch (error) {
      throw new Error(`formula commit ${commit}: ${message(error)}`, { cause: error });
    }
    if (!shas.has(entry.version)) {
      shas.set(entry.version, entry.sha256);
    }
  }
  return shas;
}

type Plan<T> =
  | { kind: "none-published" }
  | { kind: "bad-floor" }
  | { kind: "none-supported" }
  | { kind: "run"; releases: T[] };

/** Which releases run, by 0076's rules, from the published releases oldest first. */
export function compatPlan<T extends Release>(input: {
  releases: T[];
  floor: string;
  own: string;
}): Plan<T> {
  const { releases, floor, own } = input;
  if (releases.length === 0) {
    return { kind: "none-published" };
  }
  const published = releases.some((release) => release.version === floor);
  if (!isVersion(floor) || (!published && floor !== own)) {
    return { kind: "bad-floor" };
  }
  const supported = releases
    .filter((release) => compareVersions(release.version, floor) >= 0)
    .sort((a, b) => compareVersions(a.version, b.version));
  return supported.length === 0 ? { kind: "none-supported" } : { kind: "run", releases: supported };
}

/** Which of how many legs `text`, `<part>/<parts>`, names, counted from 1, or undefined when it names none. */
export function parsePart(text: string): { part: number; parts: number } | undefined {
  const [, part, parts] = (/^([1-9][0-9]?)\/([1-9][0-9]?)$/.exec(text) ?? []).map(Number);
  return part && parts && part <= parts ? { part, parts } : undefined;
}

/**
 * The releases one leg runs. The version alone picks the leg, by the sum of its numbers, because
 * each leg reads the tap itself and may see another list; consecutive versions take turns.
 */
export const partOf = <T extends Release>(
  releases: T[],
  { part, parts }: { part: number; parts: number },
) =>
  releases.filter(
    ({ version }) =>
      version.split(".").reduce((sum, number) => sum + Number(number), 0) % parts === part - 1,
  );

/** The next page's URL in a Link header, or null; a next page off api.github.com throws. */
export function nextPage(link: string | null): string | null {
  if (!link) {
    return null;
  }
  for (const part of link.split(",")) {
    const match = /^\s*<([^>]*)>\s*;\s*rel="next"\s*$/.exec(part);
    if (match) {
      const url = match[1] ?? "";
      if (!url.startsWith(`${API}/`)) {
        throw new Error(`a next page points off ${API}/`);
      }
      return url;
    }
  }
  return null;
}

async function getOk(get: Get, url: string) {
  const answer = await get(url);
  if (answer.status !== 200) {
    throw new Error(`GET ${url} answered ${answer.status}`);
  }
  return answer;
}

/** Every page of a list endpoint, following Link: rel="next". */
async function* pages(get: Get, url: string): AsyncGenerator<unknown[]> {
  let next: string | null = url;
  for (let page = 0; next !== null; page++) {
    if (page === MAX_PAGES) {
      throw new Error(`GET ${url} has more than ${MAX_PAGES} pages`);
    }
    const answer = await getOk(get, next);
    if (!Array.isArray(answer.body)) {
      throw new Error(`GET ${next} answered no list`);
    }
    yield answer.body as unknown[];
    next = nextPage(answer.link);
  }
}

/** The tap's published releases, oldest first. */
async function tapReleases(get: Get): Promise<Published[]> {
  const all: unknown[] = [];
  for await (const page of pages(get, `${API}/repos/${TAP}/releases?per_page=100`)) {
    all.push(...page);
  }
  return publishedReleases(all);
}

/** The formula's text at one commit, through the contents API. */
async function formulaAt(get: Get, commit: string): Promise<string> {
  if (!COMMIT.test(commit)) {
    throw new Error(`formula commit ${quote(commit)} is not 40 hex`);
  }
  const { body } = await getOk(get, `${API}/repos/${TAP}/contents/${FORMULA_PATH}?ref=${commit}`);
  const content = field(body, "content");
  if (field(body, "encoding") !== "base64" || typeof content !== "string") {
    throw new Error(`formula commit ${commit} answered no base64 content`);
  }
  return Buffer.from(content, "base64").toString("utf8");
}

/**
 * Each wanted version's sha256 from the newest formula commit on the tap's main that names it.
 * Reads the history newest first and stops once every wanted version is found.
 */
async function formulaShasFor(get: Get, wanted: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const url = `${API}/repos/${TAP}/commits?path=${FORMULA_PATH}&sha=main&per_page=100`;
  for await (const page of pages(get, url)) {
    for (const item of page) {
      const commit = field(item, "sha");
      if (typeof commit !== "string") {
        throw new Error("a formula commit has no sha");
      }
      const text = await formulaAt(get, commit);
      for (const [version, sha256] of formulaShas([{ commit, text }])) {
        if (!found.has(version)) {
          found.set(version, sha256);
        }
      }
      if (wanted.every((version) => found.has(version))) {
        return found;
      }
    }
  }
  return found;
}

type Outcome =
  | { kind: "none-published" | "none-supported"; floor: string }
  | { kind: "run"; floor: string; releases: Release[]; waiting: string[] };

/**
 * The whole plan: reads the tap, applies compatPlan and, on a run, checks each release's digest
 * against the formula's history. A run lists in waiting the versions it leaves out for their
 * formula commit, and its releases may then be empty. Throws, naming the floor or the version, on
 * anything else.
 */
export async function planCompat(input: {
  get: Get;
  floor: string;
  own: string;
  now?: number;
}): Promise<Outcome> {
  const { get, floor, own, now = Date.now() } = input;
  const plan = compatPlan({ releases: await tapReleases(get), floor, own });
  if (plan.kind === "bad-floor") {
    throw new Error(
      `the floor ${floor} (MINIMUM_CLI) names neither a published release of ${TAP} nor apps/cli/package.json's version ${own}`,
    );
  }
  if (plan.kind !== "run") {
    return { kind: plan.kind, floor };
  }
  const shas = await formulaShasFor(
    get,
    plan.releases.map((release) => release.version),
  );
  const releases: Release[] = [];
  const waiting: string[] = [];
  for (const { version, sha256, publishedAt } of plan.releases) {
    const offered = shas.get(version);
    if (offered === undefined) {
      if (Math.abs(now - publishedAt) < FORMULA_WAIT_MS) {
        waiting.push(version);
        continue;
      }
      throw new Error(`no formula commit on ${TAP}'s main names fidant ${version}'s file`);
    }
    if (offered !== sha256) {
      throw new Error(
        `fidant ${version}: the newest formula commit naming it has sha256 ${offered}, the release's file ${sha256}`,
      );
    }
    releases.push({ version, sha256 });
  }
  return { kind: "run", floor, releases, waiting };
}

/**
 * A GET through fetch, with the run's token when GH_TOKEN is set. A redirect fails the GET, so
 * the token goes only to the URL checked here, whatever fetch would do with it on a redirect.
 */
const fetchGet: Get = async (url) => {
  if (!url.startsWith(`${API}/`)) {
    throw new Error(`refusing to GET ${url} off ${API}/`);
  }
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "fidant-cli-compat",
  };
  const token = process.env.GH_TOKEN;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  return { status: response.status, link: response.headers.get("link"), body };
};

/** The repository, workflow and branch whose build provenance each release file must carry (0076's (d)). */
const SOURCE_REPO = "fidant-labs/fidant";
export const SIGNER_WORKFLOW = `${SOURCE_REPO}/.github/workflows/cli-release.yml`;
const SOURCE_REF = "refs/heads/main";
/** What the signing certificate must say, compared exactly: --signer-workflow is a regex. */
const EXPECTED_CERTIFICATE = {
  buildSignerURI: `https://github.com/${SIGNER_WORKFLOW}@${SOURCE_REF}`,
  sourceRepositoryURI: `https://github.com/${SOURCE_REPO}`,
  sourceRepositoryRef: SOURCE_REF,
  runnerEnvironment: "github-hosted",
} as const;
/** A release file bigger than this is no build of the CLI. */
const MAX_FILE = 50 * 1024 * 1024;

/**
 * Checks what `gh attestation verify --format json` printed: at least one result, and every
 * result's certificate exactly EXPECTED_CERTIFICATE and its statement a subject with this sha256.
 * Throws naming the result and the field that failed.
 */
export function checkAttestation(json: unknown, sha256: string): void {
  if (!Array.isArray(json) || json.length === 0) {
    throw new Error("gh printed no verified attestation");
  }
  (json as unknown[]).forEach((result, index) => {
    const name = `attestation ${index + 1} of ${json.length}`;
    const verified = field(result, "verificationResult");
    const certificate = field(field(verified, "signature"), "certificate");
    for (const [key, want] of Object.entries(EXPECTED_CERTIFICATE)) {
      const have = field(certificate, key);
      if (have !== want) {
        throw new Error(`${name}'s ${key} is ${quote(have)}, not ${want}`);
      }
    }
    const subject = field(field(verified, "statement"), "subject");
    const names =
      Array.isArray(subject) &&
      (subject as unknown[]).some((item) => field(field(item, "digest"), "sha256") === sha256);
    if (!names) {
      throw new Error(`${name}'s subject names no sha256 ${sha256}`);
    }
  });
}

/** The releases the plan wrote to releases.json: a non-empty list, oldest first, nothing else. */
export function parseReleases(json: unknown): Release[] {
  if (!Array.isArray(json) || json.length === 0) {
    throw new Error("releases.json is not a non-empty list");
  }
  const releases: Release[] = [];
  for (const [index, item] of (json as unknown[]).entries()) {
    const name = `releases.json entry ${index + 1}`;
    const version = field(item, "version");
    const sha256 = field(item, "sha256");
    if (typeof item !== "object" || item === null || Object.keys(item).length !== 2) {
      throw new Error(`${name} is not exactly {version, sha256}`);
    }
    if (!isVersion(version)) {
      throw new Error(`${name}'s version ${quote(version)} is not X.Y.Z`);
    }
    if (typeof sha256 !== "string" || !SHA256.test(sha256)) {
      throw new Error(`${name}'s sha256 ${quote(sha256)} is not 64 hex`);
    }
    const previous = releases.at(-1);
    if (previous && compareVersions(previous.version, version) >= 0) {
      throw new Error(`${name}, ${version}, is not newer than ${previous.version}`);
    }
    releases.push({ version, sha256 });
  }
  return releases;
}

/** Where one release's file, install and CLI go under the compat directory. */
export function releasePaths(dir: string, version: string) {
  if (!isVersion(version)) {
    throw new Error(`version ${quote(version)} is not X.Y.Z`);
  }
  const root = resolve(dir, version);
  const install = join(root, "install");
  return {
    root,
    file: join(root, `fidant-${version}.tgz`),
    install,
    binary: join(install, "dist", "fidant.mjs"),
  };
}

/** One line of installed.tsv, which the workflow's loop reads. */
export function installedLine(version: string, binary: string) {
  if (!isVersion(version) || /[\t\r\n]/.test(binary)) {
    throw new Error(`can't write ${quote(version)} and ${quote(binary)} as one line`);
  }
  return `${version}\t${binary}\n`;
}

/** `gh attestation verify`'s arguments, with the identity cli-release.yml's verify job uses. */
export const attestationArgs = (file: string) => [
  "attestation",
  "verify",
  file,
  "--repo",
  SOURCE_REPO,
  "--signer-workflow",
  SIGNER_WORKFLOW,
  "--source-ref",
  SOURCE_REF,
  "--deny-self-hosted-runners",
  "--format",
  "json",
];

export const verifyAssetArgs = (version: string, file: string) => [
  "release",
  "verify-asset",
  `v${version}`,
  file,
  "--repo",
  TAP,
];

type Ran = {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error | undefined;
};
export type InstallDeps = {
  /** The bytes at a release file's URL, fetched without a sign-in. */
  download: (url: string) => Promise<Buffer>;
  /** A command run with an args array and no shell, in env, or this process's environment without it. */
  run: (command: string, args: string[], env?: NodeJS.ProcessEnv) => Ran;
  unpack: (file: string, dir: string) => void;
  npmCi: (
    dir: string,
    cache: string,
    env: NodeJS.ProcessEnv,
  ) => { status: number | null; stderr?: string | null };
};

/** An environment without the job's tokens, for the release's own code: npm ci and --version. */
const tokenless = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(([key]) => key !== "GH_TOKEN" && key !== "GITHUB_TOKEN"),
  );

class CheckFailed extends Error {
  constructor(version: string, check: string, detail: string) {
    super(`fidant ${version}: ${check}: ${detail}`);
  }
}

/** Why a command failed, in one line: its spawn error, or its exit and last line on stderr. */
function failure(ran: {
  status: number | null;
  stderr?: string | null;
  error?: Error | undefined;
}) {
  if (ran.error) {
    return ran.error.message;
  }
  const last = (ran.stderr ?? "").trim().split("\n").at(-1)?.trim();
  return `exited ${ran.status ?? "on a signal"}${last ? `: ${last}` : ""}`;
}

/**
 * Downloads, checks and installs one release under dir, in 0076's order, and returns the
 * absolute path of its fidant.mjs. Throws a message naming the version and the check.
 */
export async function installRelease(
  dir: string,
  release: Release,
  deps: InstallDeps,
): Promise<string> {
  const { version, sha256 } = release;
  const paths = releasePaths(dir, version);
  const fail = (check: string, detail: string) => new CheckFailed(version, check, detail);
  rmSync(paths.root, { recursive: true, force: true });
  mkdirSync(paths.install, { recursive: true });

  let bytes: Buffer;
  try {
    bytes = await deps.download(releaseUrl(version));
  } catch (error) {
    throw fail("download", message(error));
  }
  const have = createHash("sha256").update(bytes).digest("hex");
  if (have !== sha256) {
    throw fail(
      "sha256 (a, b)",
      `the file has ${have}, the release's digest and the formula ${sha256}`,
    );
  }
  writeFileSync(paths.file, bytes);

  const attested = deps.run("gh", attestationArgs(paths.file));
  if (attested.status !== 0 || attested.error) {
    throw fail(
      "build provenance (d)",
      `no build provenance from cli-release.yml on main (${failure(attested)})`,
    );
  }
  try {
    checkAttestation(JSON.parse(attested.stdout) as unknown, sha256);
  } catch (error) {
    throw fail("build provenance (d)", message(error));
  }

  const asset = deps.run("gh", verifyAssetArgs(version, paths.file));
  if (asset.status !== 0 || asset.error) {
    throw fail("release attestation (c)", failure(asset));
  }

  try {
    deps.unpack(paths.file, paths.install);
  } catch (error) {
    throw fail("unpack", message(error));
  }
  const env = tokenless(process.env);
  const installed = deps.npmCi(paths.install, resolve(dir, "npm-cache"), env);
  if (installed.status !== 0) {
    throw fail("npm ci", failure(installed));
  }
  const printed = deps.run(process.execPath, [paths.binary, "--version"], env);
  if (printed.status !== 0 || printed.error) {
    throw fail("--version", failure(printed));
  }
  if (printed.stdout.trim() !== version) {
    throw fail("--version", `printed ${quote(printed.stdout.trim())}`);
  }
  return paths.binary;
}

/** Installs every release in <dir>/releases.json, oldest first, and lists them in installed.tsv. */
export async function installAll(dir: string, deps: InstallDeps) {
  let releases: Release[];
  try {
    releases = parseReleases(JSON.parse(readFileSync(join(dir, "releases.json"), "utf8")));
  } catch (error) {
    throw new Error(`releases.json: ${message(error)}`, { cause: error });
  }
  const list = join(dir, "installed.tsv");
  writeFileSync(list, "");
  for (const release of releases) {
    appendFileSync(list, installedLine(release.version, await installRelease(dir, release, deps)));
  }
  return releases;
}

/** A release file through fetch: no token, GitHub's redirect followed, at most MAX_FILE bytes. */
async function fetchFile(url: string): Promise<Buffer> {
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "fidant-cli-compat" },
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`GET ${url} answered ${response.status}`);
  }
  if (!response.url.startsWith("https://")) {
    throw new Error(`GET ${url} was sent off https`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_FILE) {
      throw new Error(`GET ${url} is bigger than ${MAX_FILE} bytes`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The real dependencies: fetch, spawnSync with no shell, and install-check's unpack and npm ci. */
const realInstallDeps: InstallDeps = {
  download: fetchFile,
  run: (command, args, env) => {
    const ran = spawnSync(command, args, {
      env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 300_000,
    });
    return {
      status: ran.status,
      stdout: ran.stdout ?? "",
      stderr: ran.stderr ?? "",
      error: ran.error,
    };
  },
  unpack,
  npmCi,
};

/** A value made safe for a workflow command's message (GitHub escapes %, CR and LF). */
export const escapeData = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** The floor the pages publish for this checkout's CLI, and that CLI's version. */
function floorAndOwn() {
  const pkg: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const own = field(pkg, "version");
  if (!isVersion(own)) {
    throw new Error("apps/cli/package.json's version is not X.Y.Z");
  }
  let floor: string | undefined;
  try {
    floor = parseCliFile(cliFile(own))?.minimum;
  } catch {
    floor = undefined;
  }
  if (floor === undefined) {
    throw new Error(
      `the floor ${quote(MINIMUM_CLI)} (MINIMUM_CLI) is not a version at or below apps/cli/package.json's ${own}`,
    );
  }
  return { floor, own };
}

function usage(): never {
  console.error(
    "usage: node apps/cli/scripts/cli-compat.ts plan <dir> <part>/<parts> [--output <file>]\n" +
      "       node apps/cli/scripts/cli-compat.ts install <dir>",
  );
  process.exit(2);
}

export async function plan(
  dir: string,
  leg: { part: number; parts: number },
  output: string | undefined,
  get = fetchGet,
) {
  const emit = (lines: string[]) => {
    const text = lines.map((line) => `${line}\n`).join("");
    if (output) {
      appendFileSync(output, text);
    } else {
      process.stdout.write(text);
    }
  };
  const { floor, own } = floorAndOwn();
  const outcome = await planCompat({ get, floor, own });
  const releases = outcome.kind === "run" ? partOf(outcome.releases, leg) : [];
  for (const version of outcome.kind === "run" ? outcome.waiting : []) {
    console.log(
      `::notice::${escapeData(`fidant ${version} was published under ${FORMULA_WAIT_MS / 60_000} minutes ago and no formula commit on ${TAP}'s main names its file yet; it runs once one does`)}`,
    );
  }
  if (releases.length > 0) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "releases.json"), `${JSON.stringify(releases)}\n`);
    const versions = releases.map((release) => release.version).join(", ");
    console.log(`::notice::cli-compat runs fidant ${versions} (floor ${floor})`);
  } else if (outcome.kind === "none-published") {
    console.log(`::notice::${escapeData(`${TAP} has no published release yet; nothing to run`)}`);
  } else if (outcome.kind === "none-supported") {
    console.log(
      `::notice::${escapeData(`no published release of ${TAP} is at or above the floor ${floor}; nothing to run`)}`,
    );
  } else {
    console.log(`::notice::no release falls to cli-compat's leg ${leg.part} of ${leg.parts}`);
  }
  emit([`run=${releases.length > 0}`, `floor=${floor}`]);
}

if (import.meta.main) {
  const [command, dir, part, flag, output, ...rest] = process.argv.slice(2);
  const leg = parsePart(part ?? "");
  const planUsage =
    command === "plan" &&
    leg !== undefined &&
    rest.length === 0 &&
    (flag === undefined || (flag === "--output" && Boolean(output)));
  const installUsage = command === "install" && part === undefined;
  if (!dir || !(planUsage || installUsage)) {
    usage();
  }
  try {
    if (leg) {
      await plan(dir, leg, output);
    } else {
      const releases = await installAll(dir, realInstallDeps);
      const versions = releases.map((release) => release.version).join(", ");
      console.log(`::notice::cli-compat installed fidant ${versions}`);
    }
  } catch (error) {
    console.log(`::error::${escapeData(`cli-compat: ${message(error)}`)}`);
    process.exit(1);
  }
}
