import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { repoRoot } from "../paths.ts";
import { qrCode } from "./orders.ts";
import { testIdentities } from "./pki.ts";
import { startSimulator } from "./server.ts";
import { verifyCompletion } from "./verify.ts";

const simulator = await startSimulator();
after(() => simulator.stop());

const endUserIp = "192.0.2.1";
const base64 = (text: string) => Buffer.from(text).toString("base64");

/** A relying party's call, with nothing of the simulator but its address. */
async function call(method: string, body: object) {
  const res = await fetch(`${simulator.apiUrl}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(res.headers.get("content-type"), "application/json");
  return { status: res.status, body: (await res.json()) as Record<string, string> };
}

const page = async () => (await fetch(simulator.url)).text();
const press = (action: string, form: Record<string, string>) =>
  fetch(`${simulator.url}/${action}`, { method: "POST", body: new URLSearchParams(form) });

test("login and signing work end to end, approved on the page", async () => {
  const visible = base64("Hej <b>& hå</b>");
  const hidden = base64('{"sha256":"00"}');
  for (const [method, funcId] of [
    ["auth", "Identification"],
    ["sign", "Signing"],
  ] as const) {
    const order = await call(method, {
      endUserIp,
      userVisibleData: visible,
      userNonVisibleData: hidden,
      userVisibleDataFormat: "simpleMarkdownV1",
    });
    // Taken after the answer, as BankID says to, so a slow call can't make a code from the future.
    const started = Date.now();
    assert.equal(order.status, 200);
    const { orderRef = "", qrStartToken, qrStartSecret = "", ...rest } = order.body;
    assert.deepEqual(Object.keys(rest), ["autoStartToken"]);

    const waiting = await call("collect", { orderRef });
    const pending = { orderRef, status: "pending" };
    assert.deepEqual(waiting.body, { ...pending, hintCode: "outstandingTransaction" });

    const time = String(Math.floor((Date.now() - started) / 1000));
    const scanned = await press("scan", {
      qr: `bankid.${qrStartToken}.${time}.${qrCode(qrStartSecret, time)}`,
    });
    assert.equal(scanned.status, 200);
    assert.match(await scanned.text(), /Hej &#60;b&#62;&#38; hå&#60;\/b&#62;/);
    const opened = await call("collect", { orderRef });
    assert.deepEqual(opened.body, { ...pending, hintCode: "userSign" });

    const { personalNumber = "" } = testIdentities[1] ?? {};
    assert.equal((await press("approve", { orderRef, personalNumber })).status, 200);
    const { body } = await call("collect", { orderRef });
    assert.equal(body.status, "complete");
    const completion = body.completionData as unknown as {
      user: { personalNumber: string };
      signature: string;
      ocspResponse: string;
    };
    assert.equal(completion.user.personalNumber, personalNumber);
    const xml = verifyCompletion(completion, simulator.rootPem);
    for (const signed of [
      `<usrVisibleData charset="UTF-8" format="simpleMarkdownV1" visible="wysiwys">${visible}</usrVisibleData>`,
      `<usrNonVisibleData>${hidden}</usrNonVisibleData>`,
      `<funcId>${funcId}</funcId>`,
    ]) {
      assert.ok(xml.includes(signed), signed);
    }

    const again = await call("collect", { orderRef });
    assert.equal(again.status, 400);
    assert.deepEqual(again.body, { errorCode: "invalidParameters", details: "No such order" });
  }
});

test("both cancels, on the page and over the API", async () => {
  const byUser = await call("auth", { endUserIp });
  const byParty = await call("auth", { endUserIp });
  const { orderRef = "" } = byUser.body;
  assert.equal((await press("cancel", { orderRef })).status, 200);
  const refused = await press("cancel", { orderRef });
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /<title>Request refused: .*<h1>Request refused<\/h1>/s);
  assert.deepEqual((await call("cancel", { orderRef: byParty.body.orderRef })).body, {});
  assert.equal((await call("collect", { orderRef })).body.hintCode, "userCancel");
  const cancelled = await call("collect", { orderRef: byParty.body.orderRef });
  assert.equal(cancelled.body.hintCode, "cancelled");
});

test("the page has a link to look for new orders, with and without one pending", async () => {
  const link = /<a href="\/">Look for new orders<\/a>/;
  const empty = await page();
  assert.match(empty, link);
  assert.doesNotMatch(empty, /<form/);
  const { body } = await call("auth", { endUserIp });
  const listed = await page();
  assert.match(listed, link);
  assert.match(listed, /<form/);
  assert.match(listed, /<title>Pending orders: BankID simulator, not BankID</);
  await press("cancel", { orderRef: body.orderRef ?? "" });
});

test("requests that never reach an order", async () => {
  const send = async (path: string, init: RequestInit) => {
    const res = await fetch(simulator.apiUrl + path, init);
    return [res.status, ((await res.json()) as { errorCode: string }).errorCode];
  };
  const post = (body: string, type = "application/json") => ({
    method: "POST",
    headers: { "content-type": type },
    body,
  });
  const valid = JSON.stringify({ endUserIp });
  assert.deepEqual(await send("/auth", {}), [405, "methodNotAllowed"]);
  assert.deepEqual(await send("/payment", post(valid)), [404, "notFound"]);
  assert.deepEqual(await send("/constructor", post(valid)), [404, "notFound"]);
  for (const type of ["application/json; charset=utf-8", "text/plain"]) {
    assert.deepEqual(await send("/auth", post(valid, type)), [415, "unsupportedMediaType"]);
  }
  for (const body of ["{", "[]", "null", valid + " ".repeat(300_000)]) {
    assert.deepEqual(await send("/auth", post(body)), [400, "invalidParameters"]);
  }
});

test("only this computer reaches it", async () => {
  const { port } = new URL(simulator.url);
  const others = Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal);
  for (const { address } of others) {
    await assert.rejects(fetch(`http://${address}:${port}/`), address);
  }
});

test("nothing we ship or deploy holds the simulator", () => {
  const image = readFileSync(join(repoRoot, "apps/server/Dockerfile.dockerignore"), "utf8");
  const admitted = image.split("\n").filter((line) => line.startsWith("!"));
  assert.equal(image.split("\n")[0], "*");
  assert.ok(
    admitted.every((line) => /^!(apps\/server\/|packages\/protocol\/|p\w+[-.])/.test(line)),
  );

  // A quoted path or package name, so any form of import and a dependency, but no comment.
  const e2e = `["'\`]([^"'\` ]*\\.\\./([^"'\` ]*/)?|@fidant/)e2e["'\`/]`;
  const search = spawnSync(
    "git",
    [...["grep", "-nE", "--untracked", e2e], ...["--", "apps", "packages", ":!apps/e2e", ":!*.md"]],
    { cwd: repoRoot, encoding: "utf8" },
  );
  // git grep's exit code for no match.
  assert.equal(search.status, 1, search.stdout + search.stderr);
});
