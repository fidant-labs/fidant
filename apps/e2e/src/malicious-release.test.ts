import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext, Script } from "node:vm";

const script = fileURLToPath(
  new URL("../../../docs/runbooks/malicious-release.sh", import.meta.url),
);
const bin = mkdtempSync(join(tmpdir(), "malicious-release-"));
after(() => rmSync(bin, { recursive: true, force: true }));
const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
stub("aws", `touch '${join(bin, "aws-called")}'\nexit 99`);
stub("gh", "echo '2 0000000000000000000000000000000000000000 completed success'");

const run = (...args: string[]) =>
  spawnSync("bash", [script, ...args], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: "utf8",
  });

type Fields = Record<string, { value: string }>;
type Response = { statusCode: number; headers: Fields; body: { data: string } };

const code = run("down-code").stdout;
// CloudFront runs functions in strict mode; every regex method calls exec, so any regex the function runs throws.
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

test("check without a run, and clean of a run that is not the newest release, stop before any aws call", () => {
  const check = run("check");
  assert.equal(check.status, 1);
  assert.match(check.stderr, /^usage: /);
  const clean = run("clean", "1");
  assert.equal(clean.status, 1);
  assert.equal(clean.stderr, "release run: 1 is not the newest release run on production\n");
  assert.equal(existsSync(join(bin, "aws-called")), false);
});
