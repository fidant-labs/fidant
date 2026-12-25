import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { after, test } from "node:test";
import { qrCode } from "./orders.ts";
import { testIdentities } from "./pki.ts";
import { startSimulator } from "./server.ts";
import { verifyCompletion } from "./verify.ts";

const simulator = await startSimulator();
const automatic = await startSimulator({ auto: true });
after(async () => {
  await simulator.stop();
  await automatic.stop();
});

const endUserIp = "192.0.2.1";
const base64 = (text: string) => Buffer.from(text).toString("base64");

/** A relying party's call, with nothing of the simulator but its address. */
async function call(method: string, body: object, { apiUrl } = simulator) {
  const res = await fetch(`${apiUrl}/${method}`, {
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
  for (const [method, funcId] of [
    ["auth", "Identification"],
    ["sign", "Signing"],
  ] as const) {
    const started = Date.now();
    const order = await call(method, { endUserIp, userVisibleData: base64("Hej <b>& hå</b>") });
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
    assert.ok(xml.includes(`<funcId>${funcId}</funcId>`));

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
  assert.equal((await press("cancel", { orderRef })).status, 400);
  assert.deepEqual((await call("cancel", { orderRef: byParty.body.orderRef })).body, {});
  assert.equal((await call("collect", { orderRef })).body.hintCode, "userCancel");
  const cancelled = await call("collect", { orderRef: byParty.body.orderRef });
  assert.equal(cancelled.body.hintCode, "cancelled");
});

test("a second order for the same person is refused", async () => {
  const requirement = { personalNumber: testIdentities[0]?.personalNumber };
  const first = await call("auth", { endUserIp, requirement });
  const second = await call("auth", { endUserIp, requirement });
  assert.equal(second.status, 400);
  assert.equal(second.body.errorCode, "alreadyInProgress");
  const { body } = await call("collect", { orderRef: first.body.orderRef });
  assert.equal(body.hintCode, "cancelled");
});

test("auto mode needs no page", async () => {
  const { body } = await call("auth", { endUserIp }, automatic);
  const collected = await call("collect", { orderRef: body.orderRef }, automatic);
  assert.equal(collected.body.status, "complete");
});

test("the page looks for orders by itself only while it has none", async () => {
  assert.equal((await fetch(simulator.url)).headers.get("refresh"), "2");
  const { body } = await call("auth", { endUserIp });
  const res = await fetch(simulator.url);
  assert.equal(res.headers.get("refresh"), null);
  assert.match(await res.text(), /not BankID/);
  await press("cancel", { orderRef: body.orderRef ?? "" });
  assert.doesNotMatch(await page(), /<form/);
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
  const root = new URL("../../../..", import.meta.url);
  const image = readFileSync(new URL("apps/server/Dockerfile.dockerignore", root), "utf8");
  const admitted = image.split("\n").filter((line) => line.startsWith("!"));
  assert.equal(image.split("\n")[0], "*");
  assert.ok(
    admitted.every((line) => /^!(apps\/server\/|packages\/protocol\/|p\w+[-.])/.test(line)),
  );

  const search = spawnSync(
    "git",
    [
      ...["grep", "-nE", "--untracked", 'e2e/src/bankid|"@fidant/e2e"'],
      ...["--", "apps", "packages", ":!apps/e2e", ":!*.md"],
    ],
    { cwd: root, encoding: "utf8" },
  );
  // git grep's exit code for no match.
  assert.equal(search.status, 1, search.stdout + search.stderr);
});
