import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext, Script } from "node:vm";
import { edgeAnswer } from "./edge.ts";

const script = fileURLToPath(
  new URL("../../../docs/runbooks/malicious-release.sh", import.meta.url),
);
const bin = mkdtempSync(join(tmpdir(), "malicious-release-"));
after(() => rmSync(bin, { recursive: true, force: true }));
const log = join(bin, "aws.log");
const sha = "a".repeat(40);
const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
stub(
  "aws",
  `echo "$*" >>'${log}'
case "$*" in
*StackStatus*) echo UPDATE_COMPLETE ;;
*SiteDistributionId*) echo EABCDEFGHIJKLM ;;
*get-caller-identity*) printf '123456789012\tarn:aws:sts::123456789012:assumed-role/AWSReservedSSO_X_1/me\n' ;;
*list-objects-v2*) if grep -q put-object '${log}'; then cat '${join(bin, "after.json")}'; else cat '${join(bin, "before.json")}'; fi ;;
*get-object*) while [ $# -gt 0 ]; do [ "$1" = --key=pages/index.html ] && echo x >"$2"; shift; done ;;
*"delete-object "*) ;;
*delete-objects*) for a; do case $a in file://*) cat "\${a#file://}" >>'${log}'; echo >>'${log}' ;; esac; done; echo 0 ;;
*create-invalidation*) echo I1 ;;
esac`,
);
stub(
  "gh",
  `case "$*" in
*"run download"*) while [ $# -gt 0 ]; do [ "$1" = --dir ] && d=$2; shift; done
  mkdir -p "$d/pages" "$d/assets"; echo x >"$d/pages/index.html"; echo y >"$d/assets/a.js" ;;
*) echo "2 ${sha} completed success" ;;
esac`,
);
stub(
  "git",
  `case " $* " in
*" rev-parse "*) echo ${sha} ;;
*" merge-base "*) exit "\${MERGE_BASE:-0}" ;;
esac`,
);
stub("curl", 'echo "$CURL_OUT"');

const run = (...args: string[]) => {
  rmSync(log, { force: true });
  const result = spawnSync("bash", [script, ...args], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: bin, ...env },
    encoding: "utf8",
  });
  env = {};
  return result;
};
let env: Record<string, string> = {};

type Fields = Record<string, { value: string }>;
type Response = { statusCode: number; headers: Fields; body: { data: string } };

const code = run("down-code").stdout;
// CloudFront Functions' runtime is limited, so the down code avoids regex methods; this override makes the test's own exec throw if one runs.
const handler = runInNewContext(
  `"use strict";\nRegExp.prototype.exec = () => { throw new Error("the down code ran a regular expression"); };\n${code}\n;handler`,
  Object.create(null),
) as (event: unknown) => unknown;

function answer(uri: string, headers: Fields = {}): Response {
  const request = {
    method: "GET",
    uri,
    querystring: {},
    headers: { host: { value: "fidant.se" }, ...headers },
    cookies: {},
  };
  const event = { version: "1.0", context: { eventType: "viewer-request" }, request };
  return JSON.parse(JSON.stringify(handler(event)));
}

test("the script parses", () => {
  assert.equal(spawnSync("bash", ["-n", script]).status, 0);
});

test("the down code answers every page, and /signals.json, with a 503 that no cache keeps", () => {
  for (const uri of ["/", "/signals.json", "/r/x", "/assets/x.js"]) {
    const { statusCode, headers } = answer(uri);
    assert.equal(statusCode, 503, uri);
    assert.equal(headers["x-fidant-down"]?.value, "1", uri);
    assert.equal(headers["cache-control"]?.value, "no-store", uri);
    assert.equal(
      headers["strict-transport-security"]?.value,
      "max-age=31536000; includeSubDomains",
      uri,
    );
  }
});

test("the down code answers a worker's update check with a worker that unregisters itself", () => {
  const { statusCode, headers, body } = answer("/sw.js", { "service-worker": { value: "script" } });
  assert.equal(statusCode, 200);
  assert.match(headers["content-type"]?.value ?? "", /^text\/javascript/);
  assert.equal(headers["cache-control"]?.value, "no-store");
  new Script(body.data);
  assert.match(body.data, /self\.skipWaiting\(\)/);
  assert.match(body.data, /self\.registration\.unregister\(\)/);
});

test("fidant.se's own function answers a worker's update check with the down code's worker", async () => {
  const down = answer("/sw.js", { "service-worker": { value: "script" } });
  const site = await edgeAnswer(bin, {
    method: "GET",
    host: "fidant.se",
    target: "/sw.js",
    headers: { "service-worker": "script" },
  });
  assert.equal(site.status, 200);
  assert.equal(site.body.toString(), down.body.data);
  const { "x-fidant-down": _, ...downHeaders } = Object.fromEntries(
    Object.entries(down.headers).map(([name, field]) => [name, field.value]),
  );
  const { "content-security-policy": csp, ...siteHeaders } = site.headers;
  assert.deepEqual(siteHeaders, downHeaders);
  assert.match(csp ?? "", /^default-src 'self'; /);
});

test("check without a run, and clean of a run that is not the newest release, stop before any aws call", () => {
  const check = run("check");
  assert.equal(check.status, 1);
  assert.match(check.stderr, /^usage: /);
  const clean = run("clean", "1", sha);
  assert.equal(clean.status, 1);
  assert.equal(clean.stderr, "release run: 1 is not the newest release run on production\n");
  assert.equal(existsSync(log), false);
  assert.match(run("clean", "2").stderr, /^usage: /);
});

test("the down page names no host and carries a CSP, nosniff and no-referrer", () => {
  const { headers, body } = answer("/");
  assert.equal(body.data.includes("fidant"), false);
  assert.match(
    body.data,
    /^This site is down while we fix a problem\. Try again later\.\nWebbplatsen är nere/,
  );
  assert.match(
    headers["content-security-policy"]?.value ?? "",
    /^default-src 'none'; .*frame-ancestors 'none'$/,
  );
  assert.equal(headers["x-content-type-options"]?.value, "nosniff");
  assert.equal(headers["referrer-policy"]?.value, "no-referrer");
});

test("the worker reloads each window without its fragment", async () => {
  const { body } = answer("/sw.js", { "service-worker": { value: "script" } });
  const listeners: Record<string, (e: { waitUntil: (p: Promise<void>) => void }) => void> = {};
  const navigated: string[] = [];
  const self = {
    addEventListener: (type: string, fn: (typeof listeners)[string]) => (listeners[type] = fn),
    registration: { unregister: async () => {} },
    clients: {
      matchAll: async () => [
        { url: "https://fidant.se/r/x#k=secret", navigate: (u: string) => navigated.push(u) },
      ],
    },
  };
  runInNewContext(body.data, { self, caches: { keys: async () => [], delete: async () => true } });
  const activate = listeners.activate;
  assert.ok(activate, "the worker adds no activate listener");
  await new Promise<void>((done) => activate({ waitUntil: (p) => void p.then(() => done()) }));
  assert.deepEqual(navigated, ["https://fidant.se/r/x"]);
});

test("the gate refuses a run that does not contain the revert", () => {
  env = { MERGE_BASE: "1" };
  const out = run("check", "2", sha);
  assert.equal(out.stderr, `release run: 2 does not contain ${sha}\n`);
  assert.equal(existsSync(log), false);
});

test("clean and lift refuse, before any aws call, while the stop is not up", () => {
  env = { CURL_OUT: "200 " };
  for (const mode of ["clean", "lift"]) {
    const out = run(mode, "2", sha);
    assert.equal(out.status, 1);
    assert.equal(out.stderr, "fidant.se: the stop is not up; run stop again first\n");
    assert.equal(existsSync(log), false);
  }
});

test("clean puts the worker at a leftover script with a dash key, keeps the signed lists and deletes the other extras", () => {
  const list = [`attestations/${"c".repeat(40)}.json`, '"e"'];
  const { body } = answer("/sw.js", { "service-worker": { value: "script" } });
  const etag = `"${createHash("md5").update(body.data).digest("hex")}"`;
  const build = [
    ["pages/index.html", '"e"'],
    ["assets/a.js", '"e"'],
  ];
  writeFileSync(
    join(bin, "before.json"),
    JSON.stringify([
      ...build,
      ["-x.js", '"e"'],
      ["evil.svg", '"e"'],
      ["x\u0001.svg", '"e"'],
      ["assets/old.js", '"e"'],
      list,
      ["attestations/evil.json", '"e"'],
      [`${list[0]}\n`, '"e"'],
    ]),
  );
  writeFileSync(join(bin, "after.json"), JSON.stringify([...build, ["-x.js", etag], list]));
  env = { CURL_OUT: "503 1" };
  const out = run("clean", "2", sha);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /extras: 0 workers: 1\n$/);
  const calls = readFileSync(log, "utf8");
  assert.match(calls, /put-object .* --key=-x\.js /);
  assert.equal(calls.includes("--key=evil.svg"), false);
  assert.match(
    calls,
    /\{"Objects":\[\{"Key":"evil\.svg"\},\{"Key":"assets\/old\.js"\},\{"Key":"attestations\/evil\.json"\},\{"Key":"attestations\/c{40}\.json\\n"\}\],"Quiet":true\}/,
  );
  assert.equal(calls.match(/delete-objects/g)?.length, 1);
  const single = calls
    .split("delete-object --bucket ")
    .filter((c) => c.includes("--key=x\u0001.svg "));
  assert.equal(single.length, 1);
  assert.equal(calls.includes('{"Key":"x\\u0001.svg"}'), false);
  assert.match(out.stdout, /deleted 5 keys, whose versions stay under delete markers\n/);
});

test("clean deletes 1,001 extras in batches of 1,000 and 1", () => {
  const build = [
    ["pages/index.html", '"e"'],
    ["assets/a.js", '"e"'],
  ];
  const extras = Array.from({ length: 1001 }, (_, i) => [`old/${i}.svg`, '"e"']);
  const etag = `"${createHash("md5")
    .update(answer("/sw.js", { "service-worker": { value: "script" } }).body.data)
    .digest("hex")}"`;
  writeFileSync(join(bin, "before.json"), JSON.stringify([...build, ["-x.js", '"e"'], ...extras]));
  writeFileSync(join(bin, "after.json"), JSON.stringify([...build, ["-x.js", etag]]));
  env = { CURL_OUT: "503 1" };
  const out = run("clean", "2", sha);
  assert.equal(out.status, 0, out.stderr);
  const batches = [
    ...readFileSync(log, "utf8").matchAll(/^\{"Objects":(\[.*\]),"Quiet":true\}$/gm),
  ];
  assert.deepEqual(
    batches.map((m) => (JSON.parse(String(m[1])) as unknown[]).length),
    [1000, 1],
  );
  assert.match(out.stdout, /deleted 1001 keys/);
});
