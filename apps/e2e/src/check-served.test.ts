import assert from "node:assert/strict";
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
  const built = Buffer.from("page");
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
  const files: Record<string, string> = {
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
    files[file] = "";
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
    const { asked } = serve(t, dist);
    assert.deepEqual(await compare(dist, files), { different: 0, unanswered: 0 });
    assert.equal(asked.length, files.length - 1, "all but the root index.html");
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
    assert.deepEqual(await compare(dist, files), { different: 1, unanswered: 2 });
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
