import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import {
  type Files,
  type Gh,
  type Lookup,
  published,
  quoted,
  runGh,
  stored,
  verify,
} from "./signed-list.ts";

const SITE = "https://fidant.se";
const REPO = "https://github.com/fidant-labs/fidant";
const RUNS = "https://api.github.com/repos/fidant-labs/fidant/actions/workflows";
const WAIT_MS = 30 * 60_000;

const LINK_ID = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

/** A built file that a page, script or style names: any under assets/, or one beside it by the hash Vite puts in its name. */
const ASSET = /(?:\bassets\/|\.\/(?=[\w.-]*-[\w-]{8}\.))([\w.-]+\.\w+)/g;
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const encoded = (file: string) => file.split("/").map(encodeURIComponent).join("/");

type Fields = Record<string, { value: string }>;
type Answer = { uri?: string; statusCode?: number; headers: Fields };

const code = readFileSync(new URL("../../apps/infra/edge/site.js", import.meta.url), "utf8");
const site = runInNewContext(
  `"use strict";\n${code}\n;({ handler, HEADERS, PAGES })`,
  Object.create(null),
) as { handler: (event: unknown) => Answer; HEADERS: Record<string, string>; PAGES: string[] };
export const pages = [...site.PAGES];
const PUBLIC = fileURLToPath(new URL("../../apps/web/public", import.meta.url));
export const publicFiles = readdirSync(PUBLIC, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== ".DS_Store")
  .map((entry) => relative(PUBLIC, join(entry.parentPath, entry.name)).split(sep).join("/"));
const checkedHeaders = [...Object.keys(site.HEADERS), "content-type"];

/** The bucket key the edge function asks for at `path`, and the status and checked headers it gives a 200 from the bucket. */
export function edge(
  path: string,
  language: string,
): { key?: string; status: number | undefined; headers: Record<string, string> } {
  const request = {
    method: "GET",
    uri: path,
    querystring: {},
    headers: { host: { value: "fidant.se" }, "accept-language": { value: language } },
    cookies: {},
    rawQueryString: () => undefined,
  };
  const forwarded = site.handler({
    version: "1.0",
    context: { eventType: "viewer-request" },
    request,
  });
  const picked = (headers: Fields) =>
    Object.fromEntries(checkedHeaders.map((name) => [name, headers[name]?.value ?? ""]));
  if (forwarded.uri === undefined) {
    return { status: forwarded.statusCode, headers: picked(forwarded.headers) };
  }
  const response = site.handler({
    version: "1.0",
    context: { eventType: "viewer-response" },
    request: forwarded,
    response: { statusCode: 200, statusDescription: "OK", headers: {} },
  });
  return {
    key: forwarded.uri.slice(1),
    status: response.statusCode,
    headers: picked(response.headers),
  };
}

type Served = { path: string; status: number; language: "en" | "sv" } | { skip: string };

/** Where apps/infra/edge/site.js serves a file of apps/web/dist, given its path in dist. */
export function servedAt(file: string): Served {
  if (file === "index.html") {
    return { skip: "the shell the pages are built from; site.js sends no path to it" };
  }
  // A receive link's page under /r/, a request link's under /s/.
  const link = file.match(/^index\.(receive|submit)\.(en|sv)\.html$/);
  if (link) {
    return {
      path: `/${link[1] === "receive" ? "r" : "s"}/${LINK_ID}`,
      status: 200,
      language: link[2] as "en" | "sv",
    };
  }
  if (file === "pages/404.html" || file === "pages/sv/404.html") {
    return { path: file.slice("pages".length), status: 404, language: "en" };
  }
  const page = file.match(/^pages\/(?:(.+)\/)?index\.html$/);
  if (page) {
    return { path: `/${page[1] ?? ""}`, status: 200, language: "en" };
  }
  const name = file.slice(file.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || name.slice(dot).toLowerCase() === ".html") {
    return {
      skip: "site.js sends no path to a file that ends in .html or has no extension, apart from the pages, the link pages and the 404 pages",
    };
  }
  return {
    path: `/${encoded(file)}`,
    status: 200,
    language: "en",
  };
}

/** The release's web job sets only SIGNALS_FILE, so the variables Vite and the app's Vite config read besides it are dropped. */
export function buildEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("VITE_")),
  );
  return {
    ...kept,
    SIGNALS_FILE: "signals.json",
    RELAYS_FILE: undefined,
    FIDANT_E2E_SLACK_KEY: undefined,
    NODE_ENV: undefined,
  };
}

export function verdict(
  expected: { status: number; headers: Record<string, string> },
  got: Got,
  digest: string,
): string {
  const same = sha256(got.body) === digest;
  const headers = Object.keys(expected.headers).filter(
    (name) => got.headers.get(name) !== expected.headers[name],
  );
  if (same && got.status === expected.status && headers.length === 0) {
    return "same";
  }
  const status =
    got.status === expected.status
      ? `status ${got.status}`
      : `status ${got.status}, expected ${expected.status}`;
  return [
    `different: ${status}`,
    same ? "same body" : "body differs",
    ...headers.map((name) => `header ${name} differs`),
  ].join(", ");
}

type Found = { different: number; unanswered: number };
const whole = ({ different, unanswered }: Found) => different === 0 && unanswered === 0;
type Waits = {
  releasing: () => Promise<boolean>;
  sleep: (ms: number) => Promise<unknown>;
  now: () => number;
};

/** Compares, and when a release is in progress or the result is not `clean`, once more: when no release was seen in progress for a whole minute, or after 30 minutes. */
export async function settle<Result extends Found>(
  deps: Waits & { compare: () => Promise<Result> },
  clean: (result: Result) => boolean = whole,
): Promise<Result> {
  const deadline = deps.now() + WAIT_MS;
  let busy = await deps.releasing();
  const first = await deps.compare();
  if (!busy && clean(first)) {
    return first;
  }
  while (deps.now() < deadline) {
    await deps.sleep(60_000);
    const wasBusy = busy;
    busy = await deps.releasing();
    if (!busy && !wasBusy) {
      break;
    }
  }
  return deps.compare();
}

/** Whether a run that can change what fidant.se answers has not ended. An answer GitHub doesn't give counts as yes. */
export async function releasing(token = process.env.GITHUB_TOKEN): Promise<boolean> {
  try {
    const lists = await Promise.all(
      ["release.yml/runs?branch=production", "deploy-infra.yml/runs?branch=main"].map(
        async (path) => {
          const response = await fetch(`${RUNS}/${path}&per_page=20`, {
            headers: token ? { authorization: `Bearer ${token}` } : {},
            signal: AbortSignal.timeout(30_000),
          });
          if (!response.ok) {
            throw new Error(`GitHub answered ${response.status} for ${path}`);
          }
          return ((await response.json()) as { workflow_runs: { status: string }[] }).workflow_runs;
        },
      ),
    );
    const busy = lists.flat().some((run) => run.status !== "completed");
    console.log(busy ? "a release or an infra deploy is in progress" : "no release in progress");
    return busy;
  } catch (error) {
    console.log(
      `could not read the runs on GitHub: ${error instanceof Error ? error.message : error}`,
    );
    return true;
  }
}

function run(command: string, args: string[], cwd?: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8" }).trim();
}

class Failed extends Error {}

function fail(message: string): never {
  throw new Failed(message);
}

function productionTip(): string {
  let listed = "";
  try {
    listed = run("git", ["ls-remote", REPO, "refs/heads/production"]);
  } catch (error) {
    fail(`could not reach ${REPO}: ${error instanceof Error ? error.message : error}`);
  }
  const tip = listed
    .split("\n")
    .find((line) => line.endsWith("\trefs/heads/production"))
    ?.split("\t")[0];
  return tip ?? fail(`could not read the production branch's commit from ${REPO}`);
}

function build(): { dist: string; commit: string } {
  const root = run("git", ["rev-parse", "--show-toplevel"]);
  const released = productionTip();
  const head = run("git", ["rev-parse", "HEAD"]);
  if (head !== released) {
    fail(
      `fidant.se runs the production branch, at ${released}, and this checkout is at ${head}. Run git checkout ${released}, then this again.`,
    );
  }
  if (run("git", ["status", "--porcelain", "--untracked-files=no"]) !== "") {
    fail("tracked files have changes, so the build would not be the commit's. Undo them first.");
  }

  const envFiles = readdirSync(join(root, "apps/web")).filter((name) => name.startsWith(".env"));
  if (envFiles.length > 0) {
    fail(
      `apps/web holds ${envFiles.join(", ")}, which Vite would read, so the build would not be the release's. Move it away first.`,
    );
  }

  execFileSync("pnpm", ["install", "--frozen-lockfile"], { cwd: root, stdio: "inherit" });
  execFileSync("pnpm", ["--filter", "@fidant/web", "build"], {
    cwd: root,
    stdio: "inherit",
    env: buildEnv(process.env),
  });
  console.log(
    `\nbuilt ${released} with Node ${process.version} and pnpm ${run("pnpm", ["--version"], root)}`,
  );
  return { dist: join(root, "apps/web/dist"), commit: released };
}

/** Every reason why comparing `files` would not cover the whole site. `text` gives a page's, script's or style's content. */
function gaps(files: string[], text: (file: string) => string): string[] {
  const needed = new Set([
    ...pages.map((page) => (page === "/" ? "pages/index.html" : `pages${page}/index.html`)),
    "pages/404.html",
    "pages/sv/404.html",
    "index.receive.en.html",
    "index.receive.sv.html",
    "index.submit.en.html",
    "index.submit.sv.html",
    "cli.json",
    "signals.json",
    "llms.txt",
    "sitemap.xml",
    "request-template.txt",
    "request-template.schema.json",
    ...publicFiles,
  ]);
  for (const file of files.filter((name) => /\.(html|js|css)$/.test(name))) {
    for (const [, name] of text(file).matchAll(ASSET)) {
      needed.add(`assets/${name}`);
    }
  }
  const unserved = files.filter((file) => {
    const served = servedAt(file);
    if ("skip" in served) {
      return false;
    }
    const { key, status } = edge(served.path, served.language);
    return key !== encoded(file) || status !== served.status;
  });
  return [
    ...[...needed].filter((file) => !files.includes(file)).map((file) => `${file} is missing`),
    ...unserved.map((file) => `site.js in this checkout doesn't serve ${file}`),
  ];
}

/** The files in `dist`, and every reason why comparing them would not cover the whole site. */
export function readBuild(dist: string): { files: Files; faults: string[] } {
  const entries = readdirSync(dist, { recursive: true, withFileTypes: true }).map((entry) => ({
    entry,
    path: relative(dist, join(entry.parentPath, entry.name)).split(sep).join("/"),
  }));
  const files = entries
    .filter(({ entry }) => entry.isFile())
    .map(({ path }) => path)
    .sort();
  return {
    files: new Map(files.map((file) => [file, sha256(readFileSync(join(dist, file)))])),
    faults: [
      ...entries
        .filter(({ entry }) => !entry.isFile() && !entry.isDirectory())
        .map(({ path }) => `${path} is neither a file nor a directory`),
      ...gaps(files, (file) => readFileSync(join(dist, file), "utf8")),
    ],
  };
}

type Compared = Found & { lines: string[]; bodies: Map<string, Buffer> };
type Got = { status: number; headers: Headers; body: Buffer };

async function ask(path: string, language: string): Promise<Got> {
  const response = await fetch(`${SITE}${path}`, {
    redirect: "manual",
    headers: { "accept-language": language },
    signal: AbortSignal.timeout(60_000),
  });
  return {
    status: response.status,
    headers: response.headers,
    body: Buffer.from(await response.arrayBuffer()),
  };
}

/** Asks fidant.se for each of `files`, and gives both counts, a line for each that differs or gets no whole answer, and what each answer held. */
export async function compare(files: Files): Promise<Compared> {
  const bodies = new Map<string, Buffer>();
  const results = await Promise.all(
    [...files].map(async ([file, digest]) => {
      const served = servedAt(file);
      if ("skip" in served) {
        return `skipped ${file}: ${served.skip}`;
      }
      const where = `${served.path} (${file})`;
      let got: Got;
      try {
        got = await ask(served.path, served.language);
      } catch (error) {
        return `no answer ${where}: ${error instanceof Error ? (error.cause ?? error) : error}`;
      }
      bodies.set(file, got.body);
      const line = verdict(
        { status: served.status, headers: edge(served.path, served.language).headers },
        got,
        digest,
      );
      return line === "same" ? line : `different ${where}${line.slice("different".length)}`;
    }),
  );

  const count = (kind: string) => results.filter((line) => line.startsWith(kind)).length;
  const found = { different: count("different"), unanswered: count("no answer") };
  return {
    ...found,
    bodies,
    lines: [
      ...results.filter((line) => line !== "same"),
      `same ${count("same")}, different ${found.different}, no answer ${found.unanswered}, skipped ${count("skipped")}`,
    ],
  };
}

const say = (lines: string[]) => {
  for (const line of lines) {
    console.log(line);
  }
};

const own = (file: string) => readFileSync(join(PUBLIC, file));

type Judged = Compared & { files: Files; faults: string[] };
/** `trouble` is why the lists alone can't make the check pass, whatever fidant.se answered. */
type Listed = Found & { trouble?: { result: "" | "one-list" | "no-list"; text: string } };

/** The first of a place's lists that passes every check, or else the first that a release of `commit` signed. Prints why each other was refused. */
async function judge(
  where: string,
  { claims }: Lookup,
  commit: string,
  against: (files: Files) => Promise<Compared>,
  gh: Gh,
): Promise<Judged | undefined> {
  const signed: Judged[] = [];
  for (const claim of claims) {
    const compared = await against(claim.files);
    // Files of this checkout too, so that a site that changed every file can't keep gh from checking the list.
    const file = [
      ...compared.bodies,
      ...publicFiles.map((name) => [name, own(name)] as const),
    ].find(([name, body]) => sha256(body) === claim.files.get(name))?.[1];
    try {
      if (!file) {
        throw new Error(
          "neither fidant.se nor this checkout has a file it names, so gh can't check it",
        );
      }
      verify(claim, commit, file, gh);
    } catch (error) {
      console.log(`refused a list from ${where}: ${quoted(error)}`);
      continue;
    }
    const names = [...claim.files.keys()];
    const text = (name: string) => compared.bodies.get(name)?.toString("utf8") ?? "";
    const faults = gaps(names, whole(compared) ? text : () => "");
    const judged = { ...compared, files: claim.files, faults };
    if (whole(judged) && faults.length === 0) {
      return judged;
    }
    signed.push(judged);
  }
  return signed[0];
}

/** Compares fidant.se with the signed list of `commit`'s files, which each release puts in two places. One list must cover everything, and both places must have one. */
export async function compareListed(commit: string, gh: Gh): Promise<Listed> {
  const answers = new Map<string, Promise<Compared>>();
  const against = (files: Files) => {
    const key = JSON.stringify([...files]);
    const answer = answers.get(key) ?? compare(files);
    answers.set(key, answer);
    return answer;
  };
  const url = `${SITE}/attestations/${commit}.json`;
  const store = "GitHub's attestation store";
  const copy = await published(url, commit);
  const copied = await judge(url, copy, commit, against, gh);
  // Never by what fidant.se answered, which a swapped site chooses. Few releases share a front page, and nearly all robots.txt.
  const digest = copied?.files.get("pages/index.html") ?? sha256(own("robots.txt"));
  const kept = await stored(digest, commit);
  const places = [
    { where: url, lookup: copy, judged: copied },
    { where: store, lookup: kept, judged: await judge(store, kept, commit, against, gh) },
  ];
  const signed = places.flatMap(({ where, judged }) => (judged ? { where, judged } : []));
  const best =
    signed.find(({ judged }) => whole(judged) && judged.faults.length === 0) ?? signed[0];
  const absent = places.filter(({ judged }) => !judged);
  for (const { where, lookup } of absent) {
    console.log(
      `no list from ${where}: ${lookup.claims.length > 0 ? "every one it gave was refused" : lookup.why}`,
    );
  }
  if (!best) {
    const silent = absent.some(({ lookup }) => lookup.silent);
    return {
      different: 0,
      unanswered: 0,
      trouble: silent
        ? {
            result: "",
            text: `no signed list of ${commit} was found, and a place that may hold one gave no usable answer (listed above), so this can't tell what fidant.se serves: a swapped site can look like this. Run it again.`,
          }
        : {
            result: "no-list",
            text: `no signed list of ${commit}'s files that passes every check was found (listed above), so this can't tell what fidant.se serves. Its release may have made none, but a swapped site can look like this too. This script without --attested compares fidant.se with a build.`,
          },
    };
  }
  const { where, judged } = best;
  const { different, unanswered, faults, lines } = judged;
  console.log(`compared with the signed list from ${where}`);
  say(lines);
  if (faults.length > 0) {
    say(faults);
    return {
      different: 0,
      unanswered: 0,
      trouble: {
        result: "",
        text: `the signed list of ${commit} is incomplete or doesn't match site.js in this checkout (listed above), so it can't tell whether fidant.se serves the published code.`,
      },
    };
  }
  const missing = absent.find(({ lookup }) => !lookup.silent);
  return {
    different,
    unanswered,
    ...(whole(judged) && missing
      ? {
          trouble: {
            result: "one-list" as const,
            text: `fidant.se answered with the files on the signed list from ${where} at every address checked, but ${missing.where} has no list that passes (listed above). A release puts its list in both places, so that one was never made, or was deleted or replaced.`,
          },
        }
      : {}),
  };
}

function output(result: string): void {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `result=${result}\n`);
  }
}

const WAITED =
  "and no release explains it: none was in progress, or one still was after 30 minutes";

function failMoved(commit: string, tip: string): void {
  if (tip !== commit) {
    output("superseded");
    fail(
      `production moved from ${commit} to ${tip} meanwhile, so this comparison can't tell. Run it again on ${tip}.`,
    );
  }
}

type Deps = Waits & { tip: () => string; gh: Gh };

/** Compares with the signed list of the newest release instead of a build: it runs no code of production's and needs no GitHub account. */
async function attested(deps: Deps): Promise<void> {
  let help = "";
  try {
    help = deps.gh(["attestation", "verify", "--help"]);
  } catch {}
  if (!help.includes("--source-digest")) {
    fail(
      "the GitHub CLI, gh, is missing or too old to check a signed list. Install or update it, then run this again. It needs no sign-in for this.",
    );
  }
  const commit = deps.tip();
  const { different, unanswered, trouble } = await settle(
    { ...deps, compare: () => compareListed(commit, deps.gh) },
    (listed) => whole(listed) && !listed.trouble,
  );
  if (different === 0 && unanswered === 0 && !trouble) {
    console.log(
      `fidant.se served the files on the signed list of ${commit} at every address checked`,
    );
    return;
  }
  failMoved(commit, deps.tip());
  if (trouble) {
    if (trouble.result) {
      output(trouble.result);
    }
    fail(trouble.text);
  }
  if (different === 0) {
    fail(
      `fidant.se gave no answer at ${unanswered} addresses (listed above), so not everything was compared. Every answer that came was the same as on the signed list of ${commit}. Run it again.`,
    );
  }
  output("different");
  fail(
    `fidant.se differs from the signed list of ${commit} (listed above), ${WAITED}. Rule out a release that failed. A difference that stays after that is real: report it privately as SECURITY.md in this checkout says, not through fidant.se.`,
  );
}

export async function main(
  args: string[],
  deps: Deps = { releasing, sleep, now: Date.now, tip: productionTip, gh: runGh },
): Promise<void> {
  if (args[0] === "--attested") {
    return attested(deps);
  }
  const [builtDist, builtCommit] = args;
  const { dist, commit } =
    builtDist && builtCommit ? { dist: builtDist, commit: builtCommit } : build();
  const { files, faults } = readBuild(dist);
  const found =
    faults.length === 0
      ? await settle({
          ...deps,
          compare: async () => {
            const compared = await compare(files);
            say(compared.lines);
            return compared;
          },
        })
      : undefined;
  if (found && whole(found)) {
    console.log(`fidant.se served this build of ${commit} at every address checked`);
    return;
  }
  say(faults);
  failMoved(commit, deps.tip());
  if (!found) {
    fail(
      `the build of ${commit} is incomplete or doesn't match site.js in this checkout (listed above), so nothing was compared. This says nothing about fidant.se.`,
    );
  }
  if (found.different === 0) {
    fail(
      `fidant.se gave no answer at ${found.unanswered} addresses (listed above), so not everything was compared. Every answer that came was the same as the build of ${commit}. Run it again.`,
    );
  }
  output("different");
  fail(
    `fidant.se differs from a build of ${commit} (listed above), ${WAITED}. Rule out a build with another Node or pnpm than the log of the newest release.yml run shows, and a release that failed. A difference that stays after both is real: report it privately as SECURITY.md in this checkout says, not through fidant.se.`,
  );
}

// Before Node 24.2 this is undefined, and a check that did nothing would exit 0.
if (import.meta.main !== false) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Failed ? error.message : error);
    process.exit(1);
  }
}
