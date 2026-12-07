import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { signalName, signals, siteNames } from "./config.ts";
import { compactEdge, edgeFunctionCode } from "./edge-code.ts";

// The tests run the code CloudFront gets, not the file as written.
const code = edgeFunctionCode;
// CloudFront runs functions in strict mode; every regex method calls exec, so any regex the function runs throws.
const site = runInNewContext(
  `"use strict";\nRegExp.prototype.exec = () => { throw new Error("site.js ran a regular expression"); };\n${code}\n;({ handler, PAGES, MOVED })`,
  Object.create(null),
);
const handler = site.handler as (event: unknown) => unknown;
const pages = [...(site.PAGES as string[])];
const moved = { ...(site.MOVED as Record<string, string>) };

type Fields = Record<string, { value: string; multiValue?: { value: string }[] }>;
type Request = { method: string; uri: string; headers: Fields; querystring: Fields };
type Response = { statusCode: number; statusDescription?: string; headers: Fields };

function fields(values: Record<string, string | undefined>): Fields {
  return Object.fromEntries(
    Object.entries(values).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, { value }]],
    ),
  );
}

function viewer(target: string, headers: Record<string, string | undefined> = {}) {
  const cut = target.indexOf("?");
  const raw = cut < 0 ? undefined : target.slice(cut + 1);
  return {
    method: "GET",
    uri: cut < 0 ? target : target.slice(0, cut),
    querystring: {},
    headers: fields({ host: "fidant.se", ...headers }),
    cookies: {},
    rawQueryString: () => raw,
  };
}

/** The function's answer to the request event, through JSON, which drops the other realm's prototypes. */
function onRequest(
  target: string,
  headers: Record<string, string | undefined> = {},
): Request & Response {
  const event = {
    version: "1.0",
    context: { eventType: "viewer-request" },
    request: viewer(target, headers),
  };
  return JSON.parse(JSON.stringify(handler(event)));
}

function onResponse(request: unknown, statusCode = 200, headers: Fields = {}): Response {
  const event = {
    version: "1.0",
    context: { eventType: "viewer-response" },
    request,
    response: { statusCode, statusDescription: "OK", headers },
  };
  return JSON.parse(JSON.stringify(handler(event)));
}

const values = (headers: Fields) =>
  Object.fromEntries(Object.entries(headers).map(([name, field]) => [name, field.value]));

const securityHeaders = {
  "content-security-policy": `default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; connect-src 'self' wss://${signalName(signals[0]?.id ?? "")}`,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

test("every other host goes to https://fidant.se with the same path and query, and HSTS", () => {
  for (const host of [...siteNames.filter((name) => name !== "fidant.se"), "d1.cloudfront.net"]) {
    for (const [target, location] of [
      ["/", "https://fidant.se/"],
      ["/how?x=a%2Fb&y", "https://fidant.se/how?x=a%2Fb&y"],
      ["/r/abc", "https://fidant.se/r/abc"],
      ["/x?", "https://fidant.se/x?"],
      ["/%E0", "https://fidant.se/%E0"],
    ]) {
      const answer = onRequest(target as string, { host });
      assert.equal(answer.statusCode, 301, `${host}${target}`);
      assert.deepEqual(
        values(answer.headers),
        { ...securityHeaders, location },
        `${host}${target}`,
      );
    }
  }
  const noHost = onRequest("/send", { host: undefined });
  assert.equal(noHost.headers.location?.value, "https://fidant.se/send");
  assert.equal(onRequest("/send", { host: "FIDANT.SE" }).uri, "/pages/send/index.html");
});

test("a page's path gets its file under pages/, and the Swedish ones are under pages/sv/", () => {
  for (const [target, uri] of [
    ["/", "/pages/index.html"],
    ["/send", "/pages/send/index.html"],
    ["/how/traces?x=1", "/pages/how/traces/index.html"],
    ["/sv", "/pages/sv/index.html"],
    ["/sv/hur/spar", "/pages/sv/hur/spar/index.html"],
    ["/se%6Ed", "/pages/send/index.html"],
    ["/request", "/pages/request/index.html"],
    ["/sv/be-om", "/pages/sv/be-om/index.html"],
  ] as const) {
    const answer = onRequest(target);
    assert.equal(answer.uri, uri, target);
    assert.equal(answer.headers["x-fidant-page"]?.value, "page", target);
  }
});

test("a moved path or a page's path with a slash is redirected, with its query", () => {
  for (const [target, location] of [
    ["/technical", "/how"],
    ["/technical/?a=1&b=x%2Fy", "/how?a=1&b=x%2Fy"],
    ["/send/", "/send"],
    ["/send/?", "/send"],
    ["/sv/", "/sv"],
    ["/send/.", "/send"],
    ["/secret", "/send/secret"],
    ["/secret/?a=1", "/send/secret?a=1"],
    ["/sv/hemlighet", "/sv/skicka/hemlighet"],
    ["/sv/hemlighet/", "/sv/skicka/hemlighet"],
    ["/cli", "/apps/cli"],
    ["/cli/?a=1", "/apps/cli?a=1"],
    ["/sv/cli", "/sv/appar/cli"],
    ["/sv/cli/", "/sv/appar/cli"],
    ["/apps/cli/", "/apps/cli"],
    ["/slack", "/apps/slack"],
    ["/slack/?a=1", "/apps/slack?a=1"],
    ["/slack/installed", "/apps/slack/installed"],
    ["/slack/not-installed/", "/apps/slack/not-installed"],
    ["/sv/slack", "/sv/appar/slack"],
    ["/sv/slack/installerad", "/sv/appar/slack/installerad"],
    ["/sv/slack/inte-installerad?a=1", "/sv/appar/slack/inte-installerad?a=1"],
    ["/apps/slack/", "/apps/slack"],
    ["/request/", "/request"],
    ["/sv/be-om/?a=1", "/sv/be-om?a=1"],
  ] as const) {
    const answer = onRequest(target);
    assert.equal(answer.statusCode, 301, target);
    assert.deepEqual(values(answer.headers), { ...securityHeaders, location }, target);
  }
});

test("a path under /r/ gets the receive copy in the browser's language", () => {
  for (const [target, lang, uri] of [
    ["/r/abc", "sv-SE,sv;q=0.9", "/index.receive.sv.html"],
    ["/r/abc", "SV", "/index.receive.sv.html"],
    ["/r/abc", "en-US,sv;q=0.9", "/index.receive.en.html"],
    ["/r/abc", "svx", "/index.receive.en.html"],
    ["/r/a.b", "", "/index.receive.en.html"],
    ["/r/", undefined, "/index.receive.en.html"],
  ] as const) {
    const answer = onRequest(target, lang === undefined ? {} : { "accept-language": lang });
    assert.equal(answer.uri, uri, `${target} ${lang}`);
    assert.equal(answer.headers["x-fidant-page"]?.value, "receive", target);
  }
});

test("a path under /s/ gets the submit copy in the browser's language", () => {
  for (const [target, lang, uri] of [
    ["/s/abc", "sv-SE,sv;q=0.9", "/index.submit.sv.html"],
    ["/s/abc", "en-US,sv;q=0.9", "/index.submit.en.html"],
    ["/s/a.b", "", "/index.submit.en.html"],
    ["/s/", undefined, "/index.submit.en.html"],
  ] as const) {
    const answer = onRequest(target, lang === undefined ? {} : { "accept-language": lang });
    assert.equal(answer.uri, uri, `${target} ${lang}`);
    assert.equal(answer.headers["x-fidant-page"]?.value, "submit", target);
  }
  const answer = onResponse(onRequest("/s/x"), 200, fields({ vary: "accept-encoding" }));
  assert.equal(answer.headers["x-robots-tag"]?.value, "noindex");
  assert.equal(answer.headers.vary?.value, "accept-encoding, accept-language");
  assert.equal(
    answer.headers["content-security-policy"]?.value,
    securityHeaders["content-security-policy"],
  );
});

test("a file with an extension other than .html passes by its resolved path", () => {
  for (const [target, uri] of [
    ["/assets/app.js", "/assets/app.js"],
    ["/assets//app.js", "/assets/app.js"],
    ["/a/..%2ffavicon.svg", "/favicon.svg"],
    ["/favicon.svg/", "/favicon.svg"],
    ["/a%20b.txt", "/a%20b.txt"],
    ["/%2e%2e/secret.txt", "/secret.txt"],
    ["/a/../robots.txt", "/robots.txt"],
    ["/a\\..\\llms.txt", "/llms.txt"],
    ["/x.", "/x."],
  ] as const) {
    const answer = onRequest(target);
    assert.equal(answer.uri, uri, target);
    assert.equal(answer.headers["x-fidant-page"]?.value, "file", target);
  }
});

test("every other path gets the 404 page, the Swedish one under /sv", () => {
  for (const [target, uri] of [
    ["/nope", "/pages/404.html"],
    ["/Send", "/pages/404.html"],
    ["/index.html", "/pages/404.html"],
    ["/SEND.HTML", "/pages/404.html"],
    ["/pages/about/index.html", "/pages/404.html"],
    ["/index.receive.en.html", "/pages/404.html"],
    ["/relay-status", "/pages/404.html"],
    ["/signal", "/pages/404.html"],
    ["//about/", "/pages/404.html"],
    ["/x/..%2fabout", "/pages/404.html"],
    ["/assets/..%2findex.html", "/pages/404.html"],
    ["/.env", "/pages/404.html"],
    ["/sv/nope", "/pages/sv/404.html"],
    ["/sv//om/", "/pages/sv/404.html"],
    ["/svx", "/pages/404.html"],
    ["/A", "/pages/404.html"],
    ["/a", "/pages/404.html"],
    ["/sv/a", "/pages/sv/404.html"],
    ["/a/abc", "/pages/404.html"],
    ["/sv/a/abc", "/pages/sv/404.html"],
  ] as const) {
    const answer = onRequest(target);
    assert.equal(answer.uri, uri, target);
    assert.equal(answer.headers["x-fidant-page"]?.value, "404", target);
  }
});

test("a path past 128 characters gets 414 with the headers on every host, before any other rule", () => {
  const escapes = (count: number) => `/${"%41".repeat(count)}`;
  assert.equal(onRequest(`${escapes(42)}A`).uri, "/pages/404.html");
  for (const [target, host] of [
    [`${escapes(42)}AB`, "fidant.se"],
    [escapes(2730), "fidant.se"],
    [escapes(2730), "www.fidant.se"],
    [`/relay-secret/sto${"/".repeat(112)}`, "fidant.se"],
  ] as const) {
    const answer = onRequest(target, { host });
    assert.equal(answer.statusCode, 414, `${target.length} ${host}`);
    assert.deepEqual(values(answer.headers), securityHeaders, `${target.length} ${host}`);
  }
  const response = onResponse(viewer(escapes(2730)), 414, {});
  assert.equal(response.statusCode, 414);
  assert.deepEqual(response.headers, {});
  const atCap = onResponse(viewer(`${escapes(42)}A`), 200, {});
  assert.equal(atCap.statusCode, 404);
  assert.deepEqual(values(atCap.headers), {
    ...securityHeaders,
    "content-type": "text/html; charset=utf-8",
  });
  const pastCap = onResponse(viewer(`${escapes(42)}AB`), 200, {});
  assert.equal(pastCap.statusCode, 200);
  assert.deepEqual(pastCap.headers, {});
});

test("the function names no regex method, and every test runs it with a RegExp whose exec throws", () => {
  assert.doesNotMatch(
    code,
    /\.(?:test|exec|match|matchAll|replace|replaceAll|search)\(|RegExp|split\(\//,
  );
});

test("every page and moved path has serveStatic's page shape, which the function no longer checks", () => {
  assert.ok(Object.keys(moved).length > 0);
  for (const path of [...pages, ...Object.keys(moved), ...Object.values(moved)]) {
    assert.match(path, /^(?:\/[a-z]+(?:-[a-z]+)*)*\/?$/, path);
  }
});

test("a malformed path gets 400 and one above the root 404, both with the headers", () => {
  for (const [target, status] of [
    ["/%E0%A4%A", 400],
    ["/%", 400],
    ["/..%2fsecret.txt", 404],
    ["/assets/..%2f..%2fsecret.txt", 404],
  ] as const) {
    const answer = onRequest(target);
    assert.equal(answer.statusCode, status, target);
    assert.deepEqual(values(answer.headers), securityHeaders, target);
  }
});

const targets = [
  ...pages,
  ...pages.map((page) => `${page}/`),
  "/r/",
  "/r/x/",
  "/assets/",
  "/assets/x.js/",
  "/.",
  "/a/..",
  "/%2e/",
  "//",
  "/x/..%2f",
];

test("never hands the origin / or a path ending in /, which would list the bucket", () => {
  for (const target of targets) {
    const answer = onRequest(target);
    if (answer.uri !== undefined) {
      assert.match(answer.uri, /^\/.*[^/]$/, target);
    }
  }
});

test("the forwarded request carries only the function's own x-fidant-page", () => {
  const answer = onRequest("/nope", { "x-fidant-page": "page" });
  assert.deepEqual(answer.headers["x-fidant-page"], { value: "404" });
});

test("the answer gets the headers, a 404 status and a type, whichever request the event carries", () => {
  for (const [target, status, type, extra] of [
    ["/", 200, "text/html; charset=utf-8", {}],
    ["/nope", 404, "text/html; charset=utf-8", {}],
    ["/sv/nope", 404, "text/html; charset=utf-8", {}],
    ["/assets/app.js", 200, "text/javascript; charset=utf-8", {}],
    ["/favicon.svg", 200, "image/svg+xml", {}],
    ["/FAVICON.SVG", 200, "application/octet-stream", {}],
    ["/x.bin", 200, "application/octet-stream", {}],
    [
      "/r/abc",
      200,
      "text/html; charset=utf-8",
      { vary: "accept-language", "x-robots-tag": "noindex" },
    ],
  ] as const) {
    for (const request of [onRequest(target), viewer(target)]) {
      const answer = onResponse(request, 200, fields({ "cache-control": "no-cache" }));
      assert.equal(answer.statusCode, status, target);
      assert.deepEqual(
        values(answer.headers),
        { "cache-control": "no-cache", ...securityHeaders, "content-type": type, ...extra },
        target,
      );
    }
  }
});

test("only the send page's addresses may also connect to https://hooks.slack.com, whichever request the event carries", () => {
  const csp = `${securityHeaders["content-security-policy"]} https://hooks.slack.com`;
  for (const target of [
    "/send",
    "/send/file",
    "/send/secret",
    "/sv/skicka",
    "/sv/skicka/fil",
    "/sv/skicka/hemlighet",
    "/se%6Ed",
  ]) {
    for (const request of [onRequest(target), viewer(target)]) {
      const answer = onResponse(request, 200, {});
      const handoff = target === "/send/file" || target === "/sv/skicka/fil";
      const expected = handoff ? `${csp} http://127.0.0.1:*` : csp;
      assert.equal(answer.headers["content-security-policy"]?.value, expected, target);
    }
  }
  for (const target of ["/", "/how", "/sv/om", "/r/abc", "/nope", "/assets/app.js", "/send.js"]) {
    for (const request of [onRequest(target), viewer(target)]) {
      const answer = onResponse(request, 200, {});
      assert.equal(
        answer.headers["content-security-policy"]?.value,
        securityHeaders["content-security-policy"],
        target,
      );
    }
  }
  for (const target of ["/send/", "/secret", "/sv/hemlighet"]) {
    assert.equal(
      onRequest(target).headers["content-security-policy"]?.value,
      securityHeaders["content-security-policy"],
      target,
    );
  }
});

const loopback = `${securityHeaders["content-security-policy"]} https://hooks.slack.com http://127.0.0.1:*`;

test("a visitor's x-fidant-page cannot give another page the send page's connect-src", () => {
  const slack = `${securityHeaders["content-security-policy"]} https://hooks.slack.com`;
  for (const sent of ["page", "receive", "file", "404", "send"]) {
    for (const target of [
      "/how",
      "/nope",
      "/r/abc",
      "/pages/how/index.html",
      "/relay-secret/sto",
      "/pages/send/index.html",
    ]) {
      const answer = onResponse(viewer(target, { "x-fidant-page": sent }), 200, {});
      // Only a visitor who sends the header itself, for the send page's own file path, widens its own 404.
      const own = target === "/pages/send/index.html" && (sent === "page" || sent === "send");
      assert.equal(
        answer.headers["content-security-policy"]?.value,
        own ? slack : securityHeaders["content-security-policy"],
        `${sent} ${target}`,
      );
    }
  }
  // Only the two send-a-file pages' own files can widen their own 404 to 127.0.0.1.
  for (const target of ["/pages/send/file/index.html", "/pages/sv/skicka/fil/index.html"]) {
    const page = onResponse(viewer(target, { "x-fidant-page": "page" }), 200, {});
    assert.equal(page.headers["content-security-policy"]?.value, slack, target);
    const send = onResponse(viewer(target, { "x-fidant-page": "send" }), 200, {});
    assert.equal(send.headers["content-security-policy"]?.value, loopback, target);
  }
});

test("a visitor's x-fidant-page cannot change what a file is served as", () => {
  for (const sent of ["404", "receive", "page", "send"]) {
    const answer = onResponse(
      viewer("/assets/app-abc.js", { "x-fidant-page": sent }),
      200,
      fields({ "cache-control": "no-cache" }),
    );
    assert.equal(answer.statusCode, 200, sent);
    assert.deepEqual(
      values(answer.headers),
      {
        "cache-control": "no-cache",
        ...securityHeaders,
        "content-type": "text/javascript; charset=utf-8",
      },
      sent,
    );
  }
});

test("a visitor's x-fidant-page cannot turn a path that decides 404 into a file", () => {
  for (const sent of ["file", "404"]) {
    const answer = onResponse(viewer("/nope", { "x-fidant-page": sent }), 200, {});
    assert.equal(answer.statusCode, 404, sent);
  }
});

test("a visitor's x-fidant-page cannot change the answer for a page or a receive path", () => {
  for (const target of ["/send", "/r/x", "/send/file"]) {
    const plain = onResponse(viewer(target), 200, fields({ vary: "accept-encoding" }));
    for (const sent of ["file", "404", "receive", "page", "send"]) {
      const answer = onResponse(
        viewer(target, { "x-fidant-page": sent }),
        200,
        fields({ vary: "accept-encoding" }),
      );
      assert.deepEqual(answer, plain, `${target} ${sent}`);
    }
  }
  assert.equal(onResponse(viewer("/send"), 200).statusCode, 200);
  assert.equal(onResponse(viewer("/r/x"), 200).headers["x-robots-tag"]?.value, "noindex");
});

test("/relay-secret/ passes only a relay id, unchanged, and anything else is a 404 with the headers", () => {
  const passed = onRequest("/relay-secret/sto");
  assert.equal(passed.uri, "/relay-secret/sto");
  assert.equal(passed.headers["x-fidant-page"], undefined);
  assert.equal(onRequest("/relay-secret/abcdefghijklmnop").uri, "/relay-secret/abcdefghijklmnop");
  for (const target of [
    "/relay-secret/%2e%2e/signal",
    "/relay-secret/..\\signal",
    "/relay-secret/STO",
    "/relay-secret/sto/x",
    "/relay-secret/",
    "/relay-secret/a",
    "/relay-secret/abcdefghijklmnopq",
    "/relay-secret/1sto",
    "/relay-secret/-sto",
    "/relay-secret/sTo",
    "/relay-secret/s-o",
    "/relay-secret%5csto",
    "/relay-secret%5Csto",
    "//relay-secret/sto",
    "/./relay-secret/sto",
    "/a/../relay-secret/sto",
    "/a/../relay-secret/x.js",
    "/%72elay-secret/sto",
    "/%72elay-secret/sto/x",
    "/./relay-secret//..",
    "/%72elay-secret//../sto",
    "/./relay-secret/%2e%2e",
    "/./relay-secret/.%2e/x.js",
    "//relay-secret//../x/sto",
    "/%2e%2e/relay-secret/sto",
    "/relay-secret%2fsto",
    "/relay-secret%2Fsto",
    "/relay-secret\\sto",
    "\\relay-secret/sto",
    "/x/%2e%2e%2frelay-secret/sto",
    "/how/relay-secret/x",
  ]) {
    const answer = onRequest(target);
    assert.equal(answer.statusCode, 404, target);
    assert.deepEqual(values(answer.headers), securityHeaders, target);
  }
  const www = onRequest("/relay-secret/sto", { host: "www.fidant.se" });
  assert.equal(www.statusCode, 301);
  assert.equal(www.headers.location?.value, "https://fidant.se/relay-secret/sto");
});

test("a cache-control with s-maxage leaves as exactly no-cache, and any other as it came", () => {
  const edge = "max-age=0, s-maxage=86400";
  const asset = "public, max-age=31536000, immutable";
  const long = `/${"a".repeat(200)}`;
  const requests = [
    ...["/", "/send", "/sv/om", "/nope", "/sv/nope", "/r/abc", "/favicon.svg"].flatMap((target) => [
      onRequest(target),
      viewer(target),
    ]),
    viewer(long),
  ];
  for (const request of requests) {
    for (const [status, sent, left] of [
      [200, edge, "no-cache"],
      [304, edge, "no-cache"],
      [200, asset, asset],
      [200, "no-cache", "no-cache"],
    ] as const) {
      const what = `${request.uri} ${status} ${sent}`;
      const answer = onResponse(request, status, fields({ "cache-control": sent }));
      if (status === 304) {
        assert.equal(answer.statusCode, 304, what);
      }
      assert.deepEqual(answer.headers["cache-control"], { value: left }, what);
    }
    const multi = { "cache-control": { value: edge, multiValue: [{ value: edge }] } };
    assert.deepEqual(onResponse(request, 200, multi).headers["cache-control"], {
      value: "no-cache",
    });
    assert.ok(!("cache-control" in onResponse(request, 200, {}).headers), request.uri);
  }
});

test("only the two send-a-file pages' answers may reach 127.0.0.1, whichever request the event carries", () => {
  for (const target of [
    "/send/file",
    "/send/fil%65",
    "/se%6Ed/file",
    "/send/./file",
    "/sv/skicka/fil",
  ]) {
    const forwarded = onRequest(target);
    const page = target === "/sv/skicka/fil" ? target : "/send/file";
    assert.equal(forwarded.uri, `/pages${page}/index.html`, target);
    assert.equal(forwarded.headers["x-fidant-page"]?.value, "send", target);
    for (const request of [forwarded, viewer(target)]) {
      const answer = onResponse(request, 200, fields({ "cache-control": "no-cache" }));
      assert.equal(answer.statusCode, 200, target);
      assert.deepEqual(
        values(answer.headers),
        {
          "cache-control": "no-cache",
          ...securityHeaders,
          "content-security-policy": loopback,
          "content-type": "text/html; charset=utf-8",
        },
        target,
      );
    }
  }
  for (const target of [
    "/send",
    "/sv/skicka/hemlighet",
    "/send/secret",
    "/r/x",
    "/assets/app.js",
    "/nope",
    "/send/file/x",
  ]) {
    for (const request of [onRequest(target), viewer(target)]) {
      const answer = onResponse(request, 200, {});
      assert.ok(!answer.headers["content-security-policy"]?.value.includes("127.0.0.1"), target);
    }
  }
  for (const [target, host, status] of [
    ["/send/file/", "fidant.se", 301],
    ["/send/fil%E0", "fidant.se", 400],
    ["/send/file", "www.fidant.se", 301],
    [`/send/file${"x".repeat(128)}`, "fidant.se", 414],
  ] as const) {
    const answer = onRequest(target, { host });
    assert.equal(answer.statusCode, status, target);
    assert.equal(
      answer.headers["content-security-policy"]?.value,
      securityHeaders["content-security-policy"],
      target,
    );
  }
});

test("a 304 stays 304, and a receive copy keeps the origin's own vary", () => {
  assert.equal(onResponse(onRequest("/nope"), 304).statusCode, 304);
  const answer = onResponse(onRequest("/r/x"), 200, fields({ vary: "accept-encoding" }));
  assert.equal(answer.headers.vary?.value, "accept-encoding, accept-language");
});

const shorthand = /(?:^|[^$])\{\s*[A-Za-z_]\w*\s*[,}]|,\s*[A-Za-z_]\w*\s*\}/;

test("the shorthand pattern catches object shorthand and lets a regex quantifier pass", () => {
  for (const shorthandCode of ["f({ a, b })", "f({ a })", "f({ a: 1, b })", "f({ b, a: 1 })"]) {
    assert.match(shorthandCode, shorthand, shorthandCode);
  }
  assert.doesNotMatch("/^[a-z]{1,15}$/.test(x) && /a{2}/", shorthand);
});

test("the code CloudFront gets fits its 10 KB and keeps to what cloudfront-js-2.0 runs", () => {
  assert.ok(Buffer.byteLength(code) < 10 * 1024, `${Buffer.byteLength(code)} bytes`);
  const source = code.replace(/\/\/.*$/gm, "");
  for (const [what, pattern] of [
    ["??", /\?\?/],
    ["?.", /\?\.(?!\d)/],
    ["spread or rest", /\.\.\./],
    ["for...of", /\bfor\s*\([^)]*\bof\b/],
    ["destructuring", /\b(?:const|let|var)\s*[{[]/],
    ["default parameters", /function\s*\w*\([^)]*=/],
    ["shorthand properties", shorthand],
    ["optional catch binding", /catch\s*\{/],
    ["classes", /\bclass\s/],
    ["Set or Map", /\b(?:Set|Map)\b/],
    ["modules", /\b(?:require|import|export)\b/],
    ["logs", /\bconsole\b/],
  ] as const) {
    assert.doesNotMatch(source, pattern, what);
  }
});

test("compacting drops indentation, blank lines and whole-line comments and keeps the rest", () => {
  assert.equal(
    compactEdge('// note\nconst a = "x // y";\n\n  if (a) {\n    // why\n    f(`a`);\n  }\n'),
    'const a = "x // y";\nif (a) {\nf(`a`);\n}',
  );
});

test("compacting refuses a string or template literal that runs onto the next line", () => {
  assert.throws(() => compactEdge("const a = `x\n  y`;"), /line 1/);
  assert.throws(() => compactEdge('const a = "x\\\n  y";'), /line 1/);
  assert.throws(() => compactEdge('const a = "x\\\r\n  y";'), /carriage return/);
});
