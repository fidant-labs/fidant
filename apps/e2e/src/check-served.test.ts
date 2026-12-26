import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildEnv,
  edge,
  pages,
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

/** Runs settle on a clock of its own: what each compare finds, and whether a release runs at each look, the last answer repeating. */
async function settled(found: number[], busy: boolean[]) {
  let time = 0;
  const calls = { compared: 0, looked: 0 };
  const same = await settle({
    compare: async () => found[Math.min(calls.compared++, found.length - 1)] ?? 0,
    releasing: async () => busy[Math.min(calls.looked++, busy.length - 1)] ?? false,
    sleep: async (ms) => {
      time += ms;
    },
    now: () => time,
  });
  return { same, ...calls, minutes: time / 60_000 };
}

test("no difference passes at once, and one that a minute mends passes too", async () => {
  assert.deepEqual(await settled([0], []), { same: true, compared: 1, looked: 0, minutes: 0 });
  assert.deepEqual(await settled([2, 0], [false]), {
    same: true,
    compared: 2,
    looked: 1,
    minutes: 1,
  });
});

test("a difference waits for a release in progress, then fails if it stays", async () => {
  const busy = [true, true, true, false];
  assert.deepEqual(await settled([2, 0], busy), { same: true, compared: 2, looked: 4, minutes: 4 });
  assert.deepEqual(await settled([2], busy), { same: false, compared: 2, looked: 4, minutes: 4 });
});

test("a release that never ends holds a difference back for 30 minutes at most", async () => {
  assert.deepEqual(await settled([2], [true]), {
    same: false,
    compared: 2,
    looked: 30,
    minutes: 30,
  });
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
