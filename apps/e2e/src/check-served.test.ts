import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  buildEnv,
  compare,
  edge,
  main,
  pages,
  publicFiles,
  readBuild,
  releasing,
  servedAt,
  settle,
  verdict,
} from "../../../.github/scripts/check-served.ts";
import { type Gh, stored } from "../../../.github/scripts/signed-list.ts";

const sha256 = (body: string | Buffer) => createHash("sha256").update(body).digest("hex");

function assertServes(file: string) {
  const served = servedAt(file);
  assert.ok(!("skip" in served), `${file} is skipped`);
  const { key, status } = edge(served.path, served.language);
  assert.deepEqual({ key, status }, { key: file, status: served.status });
}

test("every page in site.js's list is served from its file in pages/", () => {
  assert.ok(pages.length > 20);
  for (const page of pages) {
    const file = page === "/" ? "pages/index.html" : `pages${page}/index.html`;
    assert.equal((servedAt(file) as { path: string }).path, page);
    assertServes(file);
  }
});

test("the two 404 pages are the bodies of 404 answers, under / and /sv", () => {
  assert.deepEqual(servedAt("pages/404.html"), { path: "/404.html", status: 404, language: "en" });
  assert.deepEqual(servedAt("pages/sv/404.html"), {
    path: "/sv/404.html",
    status: 404,
    language: "en",
  });
  assertServes("pages/404.html");
  assertServes("pages/sv/404.html");
});

test("the two receive pages are served under a link-shaped /r/ path by Accept-Language", () => {
  const en = servedAt("index.receive.en.html") as { path: string };
  assert.match(en.path, /^\/r\/[\w-]{22}$/);
  assert.deepEqual(servedAt("index.receive.en.html"), {
    path: en.path,
    status: 200,
    language: "en",
  });
  assert.deepEqual(servedAt("index.receive.sv.html"), {
    path: en.path,
    status: 200,
    language: "sv",
  });
  assertServes("index.receive.en.html");
  assertServes("index.receive.sv.html");
});

test("the two submit pages are served under a link-shaped /s/ path by Accept-Language", () => {
  const en = servedAt("index.submit.en.html") as { path: string };
  assert.match(en.path, /^\/s\/[\w-]{22}$/);
  assert.deepEqual(servedAt("index.submit.sv.html"), {
    path: en.path,
    status: 200,
    language: "sv",
  });
  assertServes("index.submit.en.html");
  assertServes("index.submit.sv.html");
});

test("other files are served at their own path", () => {
  for (const file of [
    "assets/index-BxHZfjwY.js",
    "assets/geist-latin-wght-normal-x.woff2",
    "favicon.ico",
    "robots.txt",
    "signals.json",
    "sitemap.xml",
    "llms.txt",
    "request-template.txt",
    "request-template.schema.json",
    ".well-known/security.txt",
  ]) {
    assert.deepEqual(servedAt(file), {
      path: `/${file}`,
      status: 200,
      language: "en",
    });
    assertServes(file);
  }
});

test("the root index.html, and any other .html or extensionless file, is skipped", () => {
  for (const file of ["index.html", "other.html", "assets/x.HTML", "pages/404", "_headers"]) {
    assert.ok("skip" in servedAt(file), file);
  }
  assert.equal(edge("/index.html", "en").key, "pages/404.html");
});

test("the checked headers are the edge function's security headers and the content type, per page", () => {
  const { headers } = edge("/", "en");
  assert.deepEqual(Object.keys(headers).sort(), [
    "content-security-policy",
    "content-type",
    "referrer-policy",
    "strict-transport-security",
    "x-content-type-options",
  ]);
  assert.ok(Object.values(headers).every((value) => value !== ""));
  assert.doesNotMatch(headers["content-security-policy"] ?? "", /hooks\.slack\.com/);
  assert.match(edge("/send", "en").headers["content-security-policy"] ?? "", /hooks\.slack\.com/);
  assert.equal(
    edge("/assets/x.js", "en").headers["content-type"],
    "text/javascript; charset=utf-8",
  );
});

test("a file is the same only with the expected status, headers and the built bytes", () => {
  const built = sha256("page");
  const headers = {
    "content-security-policy": "default-src 'self'",
    "referrer-policy": "no-referrer",
  };
  const answer = (status: number, body = "page", sent: Record<string, string> = headers) => ({
    status,
    body: Buffer.from(body),
    headers: new Headers({ ...sent, "x-cache": "Hit from cloudfront" }),
  });
  assert.equal(verdict({ status: 200, headers }, answer(200), built), "same");
  assert.equal(verdict({ status: 404, headers }, answer(404), built), "same");
  assert.equal(
    verdict({ status: 200, headers }, answer(301), built),
    "different: status 301, expected 200, same body",
  );
  assert.equal(
    verdict({ status: 200, headers }, answer(200, "pagf"), built),
    "different: status 200, body differs",
  );
  assert.equal(
    verdict(
      { status: 200, headers },
      answer(200, "page", { "content-security-policy": "default-src *" }),
      built,
    ),
    "different: status 200, same body, header content-security-policy differs, header referrer-policy differs",
  );
});

/** Runs settle on a clock of its own: how many files each compare finds different, and whether a release runs at each look, the last answer repeating. */
async function settled(found: number[], busy: boolean[], kind = "different") {
  let time = 0;
  let looked = 0;
  const comparedAt: number[] = [];
  const last = await settle({
    compare: async () => {
      const count = found[Math.min(comparedAt.length, found.length - 1)] ?? 0;
      comparedAt.push(time / 60_000);
      return { different: 0, unanswered: 0, [kind]: count };
    },
    releasing: async () => busy[Math.min(looked++, busy.length - 1)] ?? false,
    sleep: async (ms) => {
      time += ms;
    },
    now: () => time,
  });
  return { left: last.different + last.unanswered, comparedAt };
}

test("no difference passes at once when no release is in progress, and a difference or a missing answer is looked at again after a minute", async () => {
  assert.deepEqual(await settled([0], [false]), { left: 0, comparedAt: [0] });
  for (const kind of ["different", "unanswered"]) {
    assert.deepEqual(await settled([2, 0], [false], kind), { left: 0, comparedAt: [0, 1] });
    assert.deepEqual(await settled([2, 1], [false], kind), { left: 1, comparedAt: [0, 1] });
  }
});

test("a difference waits for a release in progress, and a full minute after it was last seen", async () => {
  assert.deepEqual(await settled([2, 0], [true, true, true, false]), {
    left: 0,
    comparedAt: [0, 4],
  });
  assert.deepEqual(await settled([2], [false, true, false]), { left: 2, comparedAt: [0, 3] });
});

test("a build that already matches is compared again once the release in progress has ended", async () => {
  assert.deepEqual(await settled([0, 1], [true, true, false]), { left: 1, comparedAt: [0, 3] });
  assert.deepEqual(await settled([0, 0], [true]), { left: 0, comparedAt: [0, 30] });
});

test("a release that never ends holds a difference back for 30 minutes at most", async () => {
  assert.deepEqual(await settled([2], [true]), { left: 2, comparedAt: [0, 30] });
});

const SCRIPT = "index-AbCd_-12.js";
const WORKER = "hash-worker-B6Yfnp-n.js";

/** Writes a whole small build into `dir`: every page names the script, and only the script names the worker. */
function writeBuild(dir: string): void {
  const page = `<script type="module" src="/assets/${SCRIPT}"></script>`;
  const files: Record<string, string | Buffer> = {
    "index.html": page,
    "pages/404.html": page,
    "pages/sv/404.html": page,
    "llms.txt": "",
    "sitemap.xml": "",
    "request-template.txt": "",
    "request-template.schema.json": "{}",
    "cli.json": "{}",
    "signals.json": "[]",
    [`assets/${SCRIPT}`]: `new Worker(new URL("./${WORKER}", import.meta.url))`,
    [`assets/${WORKER}`]: "postMessage(1)",
  };
  for (const file of publicFiles) {
    files[file] = readFileSync(new URL(`../../web/public/${file}`, import.meta.url));
  }
  for (const kind of ["receive", "submit"]) {
    files[`index.${kind}.en.html`] = `${page}${kind} en`;
    files[`index.${kind}.sv.html`] = `${page}${kind} sv`;
  }
  for (const path of pages) {
    files[`pages${path === "/" ? "" : path}/index.html`] = `${page}${path}`;
  }
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
}

async function withBuild(use: (dist: string, out: string) => Promise<void> | void): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "served-"));
  try {
    writeBuild(join(dir, "dist"));
    await use(join(dir, "dist"), join(dir, "output"));
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const drop = (dist: string, file: string) => renameSync(join(dist, file), join(dist, "..", "gone"));

test("a build is compared only when it holds every file the site needs and nothing else", async () => {
  await withBuild((dist) => assert.deepEqual(readBuild(dist).faults, []));
  for (const file of [
    "pages/index.html",
    "pages/security/index.html",
    "pages/sv/sakerhet/index.html",
    "pages/404.html",
    "pages/sv/404.html",
    "index.receive.en.html",
    "index.receive.sv.html",
    "index.submit.en.html",
    "index.submit.sv.html",
    "cli.json",
    "signals.json",
    "robots.txt",
    ".well-known/security.txt",
    "sitemap.xml",
    "llms.txt",
    "request-template.txt",
    "request-template.schema.json",
    `assets/${SCRIPT}`,
    `assets/${WORKER}`,
  ]) {
    await withBuild((dist) => {
      drop(dist, file);
      const { faults } = readBuild(dist);
      assert.ok(faults.includes(`${file} is missing`), file);
    });
  }
  await withBuild((dist) => {
    drop(dist, "robots.txt");
    symlinkSync("../gone", join(dist, "robots.txt"));
    assert.deepEqual(readBuild(dist).faults, [
      "robots.txt is neither a file nor a directory",
      "robots.txt is missing",
    ]);
  });
  await withBuild((dist) => {
    mkdirSync(join(dist, "pages/unlisted"));
    writeFileSync(join(dist, "pages/unlisted/index.html"), "");
    assert.deepEqual(readBuild(dist).faults, [
      "site.js in this checkout doesn't serve pages/unlisted/index.html",
    ]);
  });
});

const noGh: Gh = () => {
  throw new Error("gh was called");
};

type Fetch = (path: string, init: RequestInit) => Response | Promise<Response> | undefined;

/** Stands in for a fidant.se that serves `dist`, apart from the answers `answer` gives. Returns what was asked. */
function serve(t: TestContext, dist: string, answer: Fetch = () => undefined) {
  t.mock.method(console, "log", () => {});
  const asked: { path: string; init: RequestInit }[] = [];
  const mock = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(url.startsWith("https://fidant.se/"), url);
    const path = url.slice("https://fidant.se".length);
    asked.push({ path, init });
    const { key, status, headers } = edge(
      path,
      new Headers(init.headers).get("accept-language") ?? "",
    );
    return (
      (await answer(path, init)) ??
      new Response(readFileSync(join(dist, key ?? "")), { status: status ?? 0, headers })
    );
  });
  return { asked, restore: () => mock.mock.restore() };
}

const cut = () =>
  new Response(
    new ReadableStream({
      start: (stream) => stream.error(new Error("reset")),
    }),
  );

test("compare asks for every served file without following a redirect, and counts a difference apart from no answer", async (t) => {
  await withBuild(async (dist) => {
    const { files } = readBuild(dist);
    const counts = async () => {
      const { different, unanswered } = await compare(files);
      return { different, unanswered };
    };
    const { asked } = serve(t, dist);
    assert.deepEqual(await counts(), { different: 0, unanswered: 0 });
    assert.equal(asked.length, files.size - 1, "all but the root index.html");
    assert.ok(asked.every(({ init }) => init.redirect === "manual"));

    serve(t, dist, (path) => {
      if (path === "/security") {
        return new Response(null, { status: 301, headers: { location: "https://example.com/" } });
      }
      if (path === "/robots.txt") {
        throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND") });
      }
      return path === "/cli.json" ? cut() : undefined;
    });
    assert.deepEqual(await counts(), { different: 1, unanswered: 2 });
  });
});

test("the result is different only when an answer differed, superseded when production moved on, and nothing when not everything was compared", async (t) => {
  const commit = "a".repeat(40);
  const judge = async ({
    answer,
    tip = () => commit,
    change,
  }: {
    answer?: Fetch;
    tip?: () => string;
    change?: (dist: string) => void;
  }) => {
    let said = "";
    let requests = 0;
    let result = "";
    await withBuild(async (dist, out) => {
      change?.(dist);
      writeFileSync(out, "");
      const before = process.env.GITHUB_OUTPUT;
      process.env.GITHUB_OUTPUT = out;
      const { asked, restore } = serve(t, dist, answer);
      try {
        await main([dist, commit], {
          releasing: async () => false,
          sleep: async () => {},
          now: () => 0,
          tip,
          gh: noGh,
        });
        said = "passed";
      } catch (error) {
        said = String(error);
      } finally {
        restore();
        if (before === undefined) {
          delete process.env.GITHUB_OUTPUT;
        } else {
          process.env.GITHUB_OUTPUT = before;
        }
      }
      requests = asked.length;
      result = readFileSync(out, "utf8");
    });
    return { said, requests, result };
  };
  const silent: Fetch = () => {
    throw new TypeError("fetch failed");
  };
  const other: Fetch = (path) => (path === "/send" ? new Response("other") : undefined);
  const moved = () => "b".repeat(40);
  const offline = () => {
    throw new Error("could not reach GitHub");
  };
  const incomplete = (dist: string) => drop(dist, "pages/security/index.html");

  const passed = await judge({ tip: moved });
  assert.deepEqual([passed.said, passed.result], ["passed", ""]);

  const differs = await judge({ answer: other });
  assert.match(differs.said, /fidant\.se differs from a build of/);
  assert.equal(differs.result, "result=different\n");
  const both = await judge({ answer: (path, init) => other(path, init) ?? silent(path, init) });
  assert.equal(both.result, "result=different\n");

  const unanswered = await judge({ answer: silent });
  assert.match(unanswered.said, /gave no answer at \d+ addresses/);
  assert.equal(unanswered.result, "");
  const one = await judge({
    answer: (path, init) => (path === "/send" ? silent(path, init) : undefined),
  });
  assert.match(one.said, /gave no answer at 1 addresses/);
  assert.equal(one.result, "");

  const partial = await judge({ change: incomplete });
  assert.match(partial.said, /nothing was compared/);
  assert.deepEqual([partial.requests, partial.result], [0, ""]);

  for (const late of [{ answer: other }, { answer: silent }, { change: incomplete }]) {
    const { said, result } = await judge({ ...late, tip: moved });
    assert.match(said, /production moved from a{40} to b{40}/);
    assert.equal(result, "result=superseded\n");
  }
  const unread = await judge({ answer: other, tip: offline });
  assert.deepEqual([unread.said, unread.result], ["Error: could not reach GitHub", ""]);
});

test("a release counts as in progress until its run and every infra deploy completed, or when GitHub doesn't answer", async (t) => {
  t.mock.method(console, "log", () => {});
  const asked: [string, unknown][] = [];
  const looks = async (release: string[], deploy: string[], ok = true) => {
    const mock = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      asked.push([url, init.headers]);
      const runs = url.includes("/release.yml/") ? release : deploy;
      return Response.json(
        { workflow_runs: runs.map((status) => ({ status })) },
        { status: ok ? 200 : 403 },
      );
    });
    const busy = await releasing("t");
    mock.mock.restore();
    return busy;
  };
  assert.equal(await looks(["completed"], ["completed", "completed"]), false);
  assert.equal(await looks(["completed", "queued"], ["completed"]), true);
  assert.equal(await looks(["completed"], ["in_progress"]), true);
  assert.equal(await looks([], [], false), true);
  const api = "https://api.github.com/repos/fidant-labs/fidant/actions/workflows";
  assert.deepEqual(asked.slice(0, 2), [
    [`${api}/release.yml/runs?branch=production&per_page=20`, { authorization: "Bearer t" }],
    [`${api}/deploy-infra.yml/runs?branch=main&per_page=20`, { authorization: "Bearer t" }],
  ]);
});

const TIP = "a".repeat(40);
const COPY = `https://fidant.se/attestations/${TIP}.json`;
type List = [name: string, sha256: string][];
type Certificate = Record<string, unknown>;

const listOf = (dist: string): List => [...readBuild(dist).files];

/** A bundle as actions/attest makes one, with what gh would find in its certificate where its signature would be. */
const bundleOf = (
  list: List,
  {
    commit = TIP,
    says = TIP,
    ...certificate
  }: { commit?: string; says?: string } & Certificate = {},
) => ({
  signedBy: {
    subjectAlternativeName:
      "https://github.com/fidant-labs/fidant/.github/workflows/release-jobs.yml@refs/heads/main",
    issuer: "https://token.actions.githubusercontent.com",
    sourceRepositoryURI: "https://github.com/fidant-labs/fidant",
    sourceRepositoryRef: "refs/heads/production",
    sourceRepositoryDigest: commit,
    runnerEnvironment: "github-hosted",
    ...certificate,
  },
  dsseEnvelope: {
    payload: Buffer.from(
      JSON.stringify({
        subject: list.map(([name, digest]) => ({ name, digest: { sha256: digest } })),
        predicate: {
          // What a list says of itself: anyone who can run a workflow here can claim the newest commit.
          buildDefinition: { resolvedDependencies: [{ digest: { gitCommit: says } }] },
        },
      }),
    ).toString("base64"),
  },
});
type Bundle = ReturnType<typeof bundleOf>;

/** Stands in for gh with a signature that is always right, so that only what the script checks itself decides. */
const signing =
  (calls: string[][] = [], logged = true): Gh =>
  (args) => {
    if (args.includes("--help")) {
      return "--source-digest";
    }
    calls.push(args);
    const bundle = JSON.parse(readFileSync(args[4] ?? "", "utf8")) as Bundle;
    const statement = JSON.parse(
      Buffer.from(bundle.dsseEnvelope.payload, "base64").toString("utf8"),
    ) as { subject: { digest: { sha256: string } }[] };
    const file = sha256(readFileSync(args[2] ?? ""));
    assert.ok(statement.subject.some(({ digest }) => digest.sha256 === file));
    return JSON.stringify([
      {
        verificationResult: {
          signature: { certificate: bundle.signedBy },
          verifiedTimestamps: [{ type: logged ? "Tlog" : "TimestampAuthority" }],
          statement,
        },
      },
    ]);
  };

type World = {
  /** The bundles in GitHub's store, or the status it answers with. */
  store: Bundle[] | number;
  /** What fidant.se answers at the copy's address: a bundle, a text or a status. */
  copy: Bundle | string | number | (() => Bundle | number);
};

/** Runs the check against `world` and a fidant.se that serves a whole small build, apart from the answers `answer` gives. */
async function attest(
  t: TestContext,
  make: (list: List, dist: string) => Partial<World>,
  { answer, tips = [TIP], gh = signing() }: { answer?: Fetch; tips?: string[]; gh?: Gh } = {},
) {
  let said = "";
  let result = "";
  const lines: string[] = [];
  await withBuild(async (dist, out) => {
    writeFileSync(out, "");
    const list = listOf(dist);
    const world: World = { store: [bundleOf(list)], copy: bundleOf(list), ...make(list, dist) };
    const { restore } = serve(t, dist, answer);
    const site = globalThis.fetch;
    const log = t.mock.method(console, "log", (line: string) => lines.push(line));
    const mock = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      if (url === COPY) {
        const copy = typeof world.copy === "function" ? world.copy() : world.copy;
        if (typeof copy === "number") {
          return new Response(null, { status: copy });
        }
        return new Response(typeof copy === "string" ? copy : JSON.stringify(copy));
      }
      const digest = url.match(
        /^https:\/\/api\.github\.com\/repos\/fidant-labs\/fidant\/attestations\/sha256:([0-9a-f]{64})\?per_page=100$/,
      )?.[1];
      if (!digest) {
        return site(url, init);
      }
      if (typeof world.store === "number") {
        return new Response(null, { status: world.store });
      }
      const found = world.store.filter(({ dsseEnvelope }) =>
        Buffer.from(dsseEnvelope.payload, "base64").toString("utf8").includes(digest),
      );
      return found.length > 0
        ? Response.json({ attestations: found.map((bundle) => ({ bundle })) })
        : new Response(null, { status: 404 });
    });
    const before = process.env.GITHUB_OUTPUT;
    process.env.GITHUB_OUTPUT = out;
    let time = 0;
    let looked = 0;
    try {
      await main(["--attested"], {
        releasing: async () => false,
        sleep: async (ms) => {
          time += ms;
        },
        now: () => time,
        tip: () => tips[Math.min(looked++, tips.length - 1)] ?? "",
        gh,
      });
      said = "passed";
    } catch (error) {
      said = String(error);
    } finally {
      mock.mock.restore();
      log.mock.restore();
      restore();
      if (before === undefined) {
        delete process.env.GITHUB_OUTPUT;
      } else {
        process.env.GITHUB_OUTPUT = before;
      }
    }
    result = readFileSync(out, "utf8");
  });
  return { said, result, log: lines.join("\n") };
}

const only = (bundle: Bundle) => ({ store: [bundle], copy: bundle });

test("the signed list passes when it covers every file fidant.se serves and both places have it", async (t) => {
  const calls: string[][] = [];
  const passed = await attest(t, () => ({}), { gh: signing(calls) });
  assert.deepEqual([passed.said, passed.result], ["passed", ""], passed.log);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0]?.slice(5), [
    "--repo",
    "fidant-labs/fidant",
    "--cert-identity",
    "https://github.com/fidant-labs/fidant/.github/workflows/release-jobs.yml@refs/heads/main",
    "--source-ref",
    "refs/heads/production",
    "--source-digest",
    TIP,
    "--deny-self-hosted-runners",
    "--format",
    "json",
  ]);
});

for (const [what, certificate, field] of [
  ["an old release", { commit: "b".repeat(40) }, "sourceRepositoryDigest"],
  ["a build of another branch", { sourceRepositoryRef: "refs/heads/other" }, "sourceRepositoryRef"],
  ["another issuer", { issuer: "https://example.com" }, "issuer"],
  ["a self-hosted runner", { runnerEnvironment: "self-hosted" }, "runnerEnvironment"],
  [
    "another workflow",
    {
      subjectAlternativeName:
        "https://github.com/fidant-labs/fidant/.github/workflows/ci.yml@refs/heads/main",
    },
    "subjectAlternativeName",
  ],
  [
    "another branch's copy of the workflow",
    {
      subjectAlternativeName:
        "https://github.com/fidant-labs/fidant/.github/workflows/release-jobs.yml@refs/heads/other",
    },
    "subjectAlternativeName",
  ],
  [
    "another repository",
    { sourceRepositoryURI: "https://github.com/someone/fidant" },
    "sourceRepositoryURI",
  ],
] as [string, Certificate, string][]) {
  test(`a list signed for ${what} is refused, whatever it says of itself, and says nothing of fidant.se`, async (t) => {
    const { said, result, log } = await attest(t, (list) => only(bundleOf(list, certificate)));
    assert.match(said, /no signed list of a{40}'s files that passes every check was found/);
    assert.doesNotMatch(said, /differs/);
    assert.equal(result, "result=no-list\n");
    assert.match(log, new RegExp(`its certificate's ${field} is `));
  });
}

test("a list that Sigstore's public log doesn't hold, or that gh refuses, is refused", async (t) => {
  const unlogged = await attest(t, () => ({}), { gh: signing([], false) });
  assert.equal(unlogged.result, "result=no-list\n");
  assert.match(unlogged.log, /public log doesn't hold it/);
  const refused = await attest(t, () => ({}), {
    gh: (args) => {
      if (!args.includes("--help")) {
        throw new Error("bad\n::error::signature");
      }
      return "--source-digest";
    },
  });
  assert.equal(refused.result, "result=no-list\n");
  assert.doesNotMatch(refused.log, /^::/m, "no answer from outside starts a line of the log");
});

test("a list other than the one gh verified is refused", async (t) => {
  const sign = signing();
  const { result, log } = await attest(t, () => ({}), {
    gh: (args) =>
      args.includes("--help") ? sign(args) : sign(args).replace("pages/security/", "pages/other/"),
  });
  assert.equal(result, "result=no-list\n");
  assert.match(log, /gh verified another list than the one compared/);
});

test("a copy that a release publishes only after the first look passes at the second", async (t) => {
  let looks = 0;
  const { said, log } = await attest(t, (list) => ({
    copy: () => (looks++ === 0 ? 404 : bundleOf(list)),
  }));
  assert.equal(said, "passed", log);
  assert.equal(looks, 2);
});

test("a site that mixes files of several releases differs from the newest list, though other lists name each file", async (t) => {
  const old = "old security page";
  const { said, result, log } = await attest(
    t,
    (list) => ({
      store: [
        bundleOf(list),
        bundleOf(
          list.map(([name, digest]) =>
            name === "pages/security/index.html" ? [name, sha256(old)] : [name, digest],
          ),
          { commit: "b".repeat(40) },
        ),
      ],
    }),
    {
      answer: (path) =>
        path === "/security"
          ? new Response(old, { headers: edge("/security", "en").headers })
          : undefined,
    },
  );
  assert.match(said, /fidant\.se differs from the signed list of a{40}/);
  assert.equal(result, "result=different\n");
  assert.match(
    log,
    /^different \/security \(pages\/security\/index\.html\): status 200, body differs$/m,
  );
});

test("two lists of the newest commit that cover the site only together don't pass", async (t) => {
  const { said, result, log } = await attest(t, (list) => ({
    store: [
      bundleOf(list.filter(([name]) => name !== "llms.txt")),
      bundleOf(list.filter(([name]) => name !== "cli.json")),
    ],
    copy: 404,
  }));
  assert.match(said, /the signed list of a{40} is incomplete/);
  assert.equal(result, "");
  assert.match(log, /^llms\.txt is missing$/m);
});

test("a list without a file the site needs, a script that only another script names included, doesn't pass", async (t) => {
  for (const file of ["robots.txt", "pages/security/index.html", `assets/${WORKER}`]) {
    const { said, result, log } = await attest(t, (list) =>
      only(bundleOf(list.filter(([name]) => name !== file))),
    );
    assert.match(said, /the signed list of a{40} is incomplete/, file);
    assert.equal(result, "");
    assert.ok(log.split("\n").includes(`${file} is missing`), file);
  }
});

test("a list with other paths doesn't pass: a page the site has no address for, a file at another's path, a path twice or one outside the site", async (t) => {
  const page = await attest(t, (list) =>
    only(bundleOf([...list, ["pages/unlisted/index.html", sha256("x")]])),
  );
  assert.match(page.said, /incomplete or doesn't match site\.js/);
  assert.match(page.log, /site\.js in this checkout doesn't serve pages\/unlisted\/index\.html/);

  const swapped = await attest(t, (list) => {
    const digests = new Map(list);
    return only(
      bundleOf(
        list.map(([name, digest]) => [
          name,
          (name === "pages/index.html" && digests.get("pages/send/index.html")) ||
            (name === "pages/send/index.html" && digests.get("pages/index.html")) ||
            digest,
        ]),
      ),
    );
  });
  assert.equal(swapped.result, "result=different\n");
  assert.match(swapped.log, /^different \/ \(pages\/index\.html\)/m);

  for (const extra of [
    ["robots.txt", sha256("other")],
    ["../robots.txt", sha256("")],
    ["assets/../robots.txt", sha256("")],
    ["/robots.txt", sha256("")],
    ["a\n::error::b.js", sha256("")],
    ["a.js", "not a hash"],
  ] as List) {
    const { said, result, log } = await attest(t, (list) => only(bundleOf([...list, extra])));
    assert.match(said, /no signed list of a{40}'s files that passes/, extra[0]);
    assert.equal(result, "result=no-list\n");
    assert.doesNotMatch(log, /::error/);
  }
  const long: List = Array.from({ length: 1024 }, (_, i) => [`${i}.js`, sha256("")]);
  const flood = await attest(t, (list) => only(bundleOf([...list, ...long])));
  assert.equal(flood.result, "result=no-list\n");
  assert.doesNotMatch(flood.log, /1023\.js/);
});

const CANT_TELL =
  /no signed list of a{40}'s files that passes every check was found .*can't tell what fidant\.se serves.*a swapped site can look like this/;
const changed: Fetch = (path, init) =>
  new Response("bad", {
    headers: edge(path, new Headers(init.headers).get("accept-language") ?? "").headers,
  });
/** The front page, the send page and the receive pages. */
const three: Fetch = (path, init) =>
  /^\/(send|r\/.+)?$/.test(path) ? changed(path, init) : undefined;
/** The list of an older release, whose pages all differ. */
const older = (list: List): List =>
  list.map(([name, digest]) =>
    name.startsWith("pages/") ? [name, sha256("bad")] : [name, digest],
  );

test("a changed fidant.se is reported as different while either place has the list, whatever the site answers for the copy", async (t) => {
  const pagesOnly: Fetch = (path, init) => (pages.includes(path) ? changed(path, init) : undefined);
  for (const [what, answer, make] of [
    ["three pages, copy gone", three, () => ({ copy: 404 })],
    ["three pages, no answer for the copy", three, () => ({ copy: 503 })],
    ["every page, both lists there", changed, () => ({})],
    ["every page, copy gone", changed, () => ({ copy: 404 })],
    ["every page, GitHub's list gone", changed, () => ({ store: [] })],
    [
      "an older release with its own list",
      pagesOnly,
      (list) => {
        const old = bundleOf(older(list), { commit: "b".repeat(40), says: "b".repeat(40) });
        return { copy: old, store: [bundleOf(list), old] };
      },
    ],
  ] as [string, Fetch, (list: List) => Partial<World>][]) {
    const { said, result, log } = await attest(t, make, { answer });
    assert.match(
      said,
      /fidant\.se differs from the signed list of a{40}/,
      `${what}: ${said}\n${log}`,
    );
    assert.equal(result, "result=different\n", what);
    assert.match(log, /^different \/ \(pages\/index\.html\): status 200, body differs$/m, what);
  }
});

test("with no list in either place, a swapped fidant.se and an untouched one get the same words, which rule nothing out", async (t) => {
  const old = (list: List) =>
    bundleOf(older(list), { commit: "b".repeat(40), says: "b".repeat(40) });
  const answers = [undefined, three, changed];
  const saids = new Set<string>();
  for (const answer of answers) {
    for (const make of [
      () => ({ store: [], copy: 404 }),
      (list: List) => ({ store: [old(list)], copy: old(list) }),
    ]) {
      const { said, result } = await attest(t, make, answer && { answer });
      assert.match(said, CANT_TELL);
      assert.equal(result, "result=no-list\n");
      saids.add(said);
    }
  }
  assert.equal(saids.size, 1);
});

test("a list in only one place is reported with what the other place's list showed", async (t) => {
  for (const [make, place] of [
    [() => ({ store: [] }), "GitHub's attestation store"],
    [() => ({ copy: 404 }), COPY],
    [() => ({ copy: "<html>" }), COPY],
    [
      (list) => ({ copy: bundleOf(older(list), { commit: "b".repeat(40), says: "b".repeat(40) }) }),
      COPY,
    ],
  ] as [(list: List) => Partial<World>, string][]) {
    const { said, result } = await attest(t, make);
    assert.match(
      said,
      /fidant\.se answered with the files on the signed list from .* at every address checked, but/,
    );
    assert.ok(said.includes(`${place} has no list that passes`), said);
    assert.equal(result, "result=one-list\n");
  }
});

test("a place that gives no answer isn't taken for one without the list", async (t) => {
  for (const world of [{ store: 403 }, { copy: 503 }]) {
    const passed = await attest(t, () => world);
    assert.deepEqual([passed.said, passed.result], ["passed", ""], passed.log);
    assert.match(passed.log, /^no list from .*: it .*answered (403|503)/m);
  }
  const { said, result } = await attest(t, () => ({ store: 403, copy: 404 }));
  assert.match(said, /can't tell what fidant\.se serves.*a swapped site can look like this/);
  assert.equal(result, "");
});

test("an address without an answer, a production that moved on and a missing or old gh each say so in the attested check", async (t) => {
  const silent = await attest(t, () => ({}), {
    answer: (path) => {
      if (path === "/send") {
        throw new TypeError("fetch failed");
      }
      return undefined;
    },
  });
  assert.match(silent.said, /gave no answer at 1 addresses/);
  assert.equal(silent.result, "");
  const moved = await attest(t, () => ({ store: [], copy: 404 }), { tips: [TIP, "b".repeat(40)] });
  assert.match(moved.said, /production moved from a{40} to b{40}/);
  assert.equal(moved.result, "result=superseded\n");
  for (const gh of [noGh, () => "help without that flag"]) {
    const { said, result, log } = await attest(t, () => ({}), { gh });
    assert.match(said, /gh, is missing or too old/);
    assert.deepEqual([result, log], ["", ""], "nothing is asked, so no list is called missing");
  }
});

test("GitHub's store is read page by page, only at GitHub, until a list of the commit turns up", async (t) => {
  const digest = "c".repeat(64);
  const first = `https://api.github.com/repos/fidant-labs/fidant/attestations/sha256:${digest}?per_page=100`;
  const second = "https://api.github.com/repositories/1/attestations/x?after=1";
  const list: List = [["robots.txt", digest]];
  const read = async (link: string, token?: string) => {
    const asked: [string, unknown][] = [];
    const mock = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      asked.push([url, new Headers(init.headers).get("authorization")]);
      return url === first
        ? Response.json(
            { attestations: [{ bundle: { dsseEnvelope: { payload: "e30=" } } }] },
            { headers: { link: `<${link}>; rel="next"` } },
          )
        : Response.json({ attestations: [{ bundle: bundleOf(list) }] });
    });
    const { claims } = await stored(digest, TIP, token);
    mock.mock.restore();
    return { asked, found: claims.map(({ files }) => [...files]) };
  };
  assert.deepEqual(await read(second, "t"), {
    asked: [
      [first, "Bearer t"],
      [second, "Bearer t"],
    ],
    found: [list],
  });
  assert.deepEqual(await read("https://example.com/", ""), { asked: [[first, null]], found: [] });
});

test("GitHub's store counts as without a list of the commit after its newest 1,000 attestations of a file", async (t) => {
  let asked = 0;
  const mock = t.mock.method(globalThis, "fetch", async () => {
    asked++;
    return Response.json(
      { attestations: [{ bundle: { dsseEnvelope: { payload: "e30=" } } }] },
      { headers: { link: '<https://api.github.com/x>; rel="next"' } },
    );
  });
  const { claims, why, silent } = await stored("c".repeat(64), TIP, "");
  mock.mock.restore();
  assert.deepEqual([asked, claims.length, silent], [10, 0, false]);
  assert.match(why, /newest 1000 attestations/);
});

test("the build env drops what the release does not set and keeps the rest", () => {
  const env = buildEnv({
    PATH: "/bin",
    HOME: "/h",
    FIDANT_E2E_SLACK_KEY: "1",
    NODE_ENV: "development",
    VITE_X: "y",
    SIGNALS_FILE: "other.json",
    RELAYS_FILE: "other-relays.json",
  });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.HOME, "/h");
  assert.equal(env.SIGNALS_FILE, "signals.json");
  assert.equal(env.RELAYS_FILE, undefined);
  assert.equal(env.FIDANT_E2E_SLACK_KEY, undefined);
  assert.equal(env.NODE_ENV, undefined);
  assert.equal("VITE_X" in env, false);
});
