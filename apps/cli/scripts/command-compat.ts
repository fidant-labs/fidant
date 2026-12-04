// Plans ci.yml's command-compat job, which runs every published fidant release at or above the
// version floor through the command's e2e specs against a pull request's stack
// (docs/decisions/0074-run-released-commands-against-pull-requests.md, read with 0055 and 0068).
// It reads the releases of fidant-labs/homebrew-tap and the history of its Formula/fidant.rb
// through GitHub's REST API, the floor from MINIMUM_COMMAND through commandFile, exactly what the
// pages publish at /command.json, and the pull request's own version from apps/cli/package.json.
// The tap's name lives here and not in a workflow, because the workflow test of FID-530 lets no
// workflow but command-release.yml name it.
//
// Every published release (not a draft) must be no prerelease, have a tag vX.Y.Z and exactly one
// asset, fidant-X.Y.Z.tgz, with a digest sha256:<64 hex>; anything else fails, naming the release,
// because an odd tap is what this job exists to catch. Then:
//   1. no published release: a notice, and nothing runs;
//   2. the floor is neither a published release nor the own version: an error;
//   3. else every published release at or above the floor runs, and when none is, a notice.
// On a run, each such release's sha256 must also be the one in the newest formula commit on the
// tap's main whose url names its file, which is what `brew install` accepts (0074's check (b)).
// The formula's history is read only then, newest first, and only until every such release is
// found, to keep API calls low.
//
//   node apps/cli/scripts/command-compat.ts plan <dir> [--output <file>]
//     Appends `run=true|false` and `floor=<X.Y.Z>` to <file> (the workflow passes "$GITHUB_OUTPUT"),
//     or prints them on stdout without --output. On a run it writes <dir>/releases.json,
//     [{"version": "X.Y.Z", "sha256": "<64 hex>"}] oldest first. Annotations (`::notice::`,
//     `::error::`) go to stdout, where the runner reads workflow commands, with %, CR and LF
//     escaped. Exits 0 with a notice when nothing runs, 1 with an error on a bad floor or any other
//     failure, 2 on wrong usage.
//
// GH_TOKEN, when set, is sent as a bearer token to https://api.github.com only; it is never printed.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  commandFile,
  compareVersions,
  isVersion,
  MINIMUM_COMMAND,
  parseCommandFile,
} from "@fidant/transfer/command-floor";
import { formulaSha256, formulaVersion, releaseUrl } from "./formula.ts";

export const TAP = "fidant-labs/homebrew-tap";
export const API = "https://api.github.com";
const FORMULA_PATH = "Formula/fidant.rb";
const SHA256 = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:([0-9a-f]{64})$/;
const COMMIT = /^[0-9a-f]{40}$/;
/** More pages than this is a loop or a tap no release process made. */
const MAX_PAGES = 50;

export type Release = { version: string; sha256: string };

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
 * left out; any other release that isn't exactly what the command release publishes throws.
 */
export function publishedReleases(json: unknown): Release[] {
  if (!Array.isArray(json)) {
    throw new Error("the tap's release list is not a list");
  }
  const releases: Release[] = [];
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
    releases.push({ version, sha256 });
  }
  return releases.sort((a, b) => compareVersions(a.version, b.version));
}

/** The version and sha256 that one formula text offers, its url checked against the tap's URL. */
export function formulaEntry(text: string): Release {
  const version = formulaVersion(text);
  const url = /^ {2}url "(.*)"$/m.exec(text)?.[1];
  if (url !== releaseUrl(version)) {
    throw new Error(`the formula's url ${quote(url)} is not ${releaseUrl(version)}`);
  }
  const sha256 = formulaSha256(text);
  if (!SHA256.test(sha256)) {
    throw new Error(`the formula's sha256 for ${version} is ${quote(sha256)}, not 64 hex`);
  }
  return { version, sha256 };
}

/**
 * Each version's sha256 in the newest formula commit that names it, from the formula's texts
 * newest first. Any commit, by hand or by the release's App, counts (0074).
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

export type Plan =
  | { kind: "none-published" }
  | { kind: "bad-floor" }
  | { kind: "none-supported" }
  | { kind: "run"; releases: Release[] };

/** Which releases run, by 0074's rules, from the published releases oldest first. */
export function compatPlan(input: { releases: Release[]; floor: string; own: string }): Plan {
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
export async function* pages(get: Get, url: string): AsyncGenerator<unknown[]> {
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
export async function tapReleases(get: Get): Promise<Release[]> {
  const all: unknown[] = [];
  for await (const page of pages(get, `${API}/repos/${TAP}/releases?per_page=100`)) {
    all.push(...page);
  }
  return publishedReleases(all);
}

/** The formula's text at one commit, through the contents API. */
export async function formulaAt(get: Get, commit: string): Promise<string> {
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
export async function formulaShasFor(get: Get, wanted: string[]): Promise<Map<string, string>> {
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

export type Outcome =
  | { kind: "none-published" | "none-supported"; floor: string }
  | { kind: "run"; floor: string; releases: Release[] };

/**
 * The whole plan: reads the tap, applies compatPlan and, on a run, checks each release's digest
 * against the formula's history. Throws, naming the floor or the version, on anything else.
 */
export async function planCompat(input: {
  get: Get;
  floor: string;
  own: string;
}): Promise<Outcome> {
  const { get, floor, own } = input;
  const plan = compatPlan({ releases: await tapReleases(get), floor, own });
  if (plan.kind === "bad-floor") {
    throw new Error(
      `the floor ${floor} (MINIMUM_COMMAND) names neither a published release of ${TAP} nor apps/cli/package.json's version ${own}`,
    );
  }
  if (plan.kind !== "run") {
    return { kind: plan.kind, floor };
  }
  const shas = await formulaShasFor(
    get,
    plan.releases.map((release) => release.version),
  );
  for (const { version, sha256 } of plan.releases) {
    const offered = shas.get(version);
    if (offered === undefined) {
      throw new Error(`no formula commit on ${TAP}'s main names fidant ${version}'s file`);
    }
    if (offered !== sha256) {
      throw new Error(
        `fidant ${version}: the newest formula commit naming it has sha256 ${offered}, the release's file ${sha256}`,
      );
    }
  }
  return { kind: "run", floor, releases: plan.releases };
}

/** A GET through fetch, with the run's token when GH_TOKEN is set. */
export const fetchGet: Get = async (url) => {
  if (!url.startsWith(`${API}/`)) {
    throw new Error(`refusing to GET ${url} off ${API}/`);
  }
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "fidant-command-compat",
  };
  const token = process.env.GH_TOKEN;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  return { status: response.status, link: response.headers.get("link"), body };
};

/** A value made safe for a workflow command's message (GitHub escapes %, CR and LF). */
export const escapeData = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** The floor the pages publish for this checkout's command, and that command's version. */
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
    floor = parseCommandFile(commandFile(own))?.minimum;
  } catch {
    floor = undefined;
  }
  if (floor === undefined) {
    throw new Error(
      `the floor ${quote(MINIMUM_COMMAND)} (MINIMUM_COMMAND) is not a version at or below apps/cli/package.json's ${own}`,
    );
  }
  return { floor, own };
}

function usage(): never {
  console.error("usage: node apps/cli/scripts/command-compat.ts plan <dir> [--output <file>]");
  process.exit(2);
}

if (import.meta.main) {
  const [command, dir, flag, output, ...rest] = process.argv.slice(2);
  if (
    command !== "plan" ||
    !dir ||
    rest.length > 0 ||
    (flag !== undefined && (flag !== "--output" || !output))
  ) {
    usage();
  }
  const emit = (lines: string[]) => {
    const text = lines.map((line) => `${line}\n`).join("");
    if (output) {
      appendFileSync(output, text);
    } else {
      process.stdout.write(text);
    }
  };
  try {
    const { floor, own } = floorAndOwn();
    const outcome = await planCompat({ get: fetchGet, floor, own });
    if (outcome.kind === "run") {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "releases.json"), `${JSON.stringify(outcome.releases)}\n`);
      const versions = outcome.releases.map((release) => release.version).join(", ");
      console.log(`::notice::command-compat runs fidant ${versions} (floor ${floor})`);
    } else if (outcome.kind === "none-published") {
      console.log(`::notice::${escapeData(`${TAP} has no published release yet; nothing to run`)}`);
    } else {
      console.log(
        `::notice::${escapeData(`no published release of ${TAP} is at or above the floor ${floor}; nothing to run`)}`,
      );
    }
    emit([`run=${outcome.kind === "run"}`, `floor=${floor}`]);
  } catch (error) {
    console.log(`::error::${escapeData(`command-compat: ${message(error)}`)}`);
    process.exit(1);
  }
}
