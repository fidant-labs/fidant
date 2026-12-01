import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPrivateKey, sign } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newTargetKey } from "./slack-target-key.ts";

test("the target key is Ed25519 in PKCS8, and its public half verifies with WebCrypto's raw import", async () => {
  const { privateKey, publicKey } = newTargetKey();
  const key = createPrivateKey({
    key: Buffer.from(privateKey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  assert.equal(key.asymmetricKeyType, "ed25519");
  assert.match(publicKey, /^[\w-]{43}$/);
  const data = Buffer.from("1.payload");
  const imported = await crypto.subtle.importKey(
    "raw",
    Buffer.from(publicKey, "base64url"),
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  assert.ok(await crypto.subtle.verify({ name: "Ed25519" }, imported, sign(null, data, key), data));
  assert.notEqual(newTargetKey().publicKey, publicKey);
});

test("the script refuses without the secret's ARN and prints no key", () => {
  const script = fileURLToPath(new URL("./slack-target-key.ts", import.meta.url));
  for (const args of [[], ["SlackTargetKey"]]) {
    const run = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, "Name the ARN of FidantSignal's SlackTargetKey secret.\n");
  }
});
