import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { servedAt } from "./check-served.ts";

type Fields = Record<string, { value: string }>;
type Answer = { uri?: string; statusCode?: number; headers: Fields };

const code = readFileSync(new URL("../../infra/edge/site.js", import.meta.url), "utf8");
const site = runInNewContext(`"use strict";\n${code}\n;({ handler, PAGES })`, Object.create(null));
const handler = site.handler as (event: unknown) => Answer;
const pages = [...(site.PAGES as string[])];

/** The bucket key the edge function asks for at `path`, and the status it gives a 200 from the bucket. */
function edge(
  path: string,
  language: string,
): { key: string | undefined; status: number | undefined } {
  const request = {
    method: "GET",
    uri: path,
    querystring: {},
    headers: { host: { value: "fidant.se" }, "accept-language": { value: language } },
    cookies: {},
    rawQueryString: () => undefined,
  };
  const forwarded = handler({ version: "1.0", context: { eventType: "viewer-request" }, request });
  if (forwarded.uri === undefined) {
    return { key: undefined, status: forwarded.statusCode };
  }
  const response = handler({
    version: "1.0",
    context: { eventType: "viewer-response" },
    request: forwarded,
    response: { statusCode: 200, statusDescription: "OK", headers: {} },
  });
  return { key: forwarded.uri.slice(1), status: response.statusCode };
}

function assertServes(file: string) {
  const served = servedAt(file);
  assert.ok(!("skip" in served), `${file} is skipped`);
  assert.deepEqual(edge(served.path, served.language), { key: file, status: served.status });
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

test("the two receive pages are served under /r/ by Accept-Language", () => {
  assert.deepEqual(servedAt("index.receive.en.html"), {
    path: "/r/x",
    status: 200,
    language: "en",
  });
  assert.deepEqual(servedAt("index.receive.sv.html"), {
    path: "/r/x",
    status: 200,
    language: "sv",
  });
  assertServes("index.receive.en.html");
  assertServes("index.receive.sv.html");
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
