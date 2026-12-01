import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

const script = fileURLToPath(new URL("./slack-target-key.ts", import.meta.url));

test("the script hands aws the private key on stdin only, and prints the public key only once aws succeeds", () => {
  const dir = mkdtempSync(join(tmpdir(), "fidant-slack-key-"));
  writeFileSync(
    join(dir, "aws"),
    '#!/bin/sh\nprintf \'%s\\n\' "$@" >"$FAKE_DIR/argv"\ncat >"$FAKE_DIR/stdin"\nexit "$FAKE_EXIT"\n',
    { mode: 0o755 },
  );
  const arn = "arn:aws:secretsmanager:eu-north-1:000000000000:secret:SlackTargetKey-abc";
  const run = (exit: string) =>
    spawnSync(process.execPath, [script, arn], {
      env: { PATH: `${dir}:${process.env.PATH}`, FAKE_DIR: dir, FAKE_EXIT: exit },
      encoding: "utf8",
    });

  const stored = run("0");
  assert.equal(stored.status, 0);
  const printed = /^Public key: ([\w-]{43})\n$/.exec(stored.stdout)?.[1];
  assert.ok(printed, stored.stdout);
  const privateKey = readFileSync(join(dir, "stdin"), "utf8");
  const key = createPrivateKey({
    key: Buffer.from(privateKey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  assert.equal(createPublicKey(key).export({ format: "jwk" }).x, printed);
  const argv = readFileSync(join(dir, "argv"), "utf8");
  assert.ok(!argv.includes(privateKey));
  assert.deepEqual(argv.trim().split("\n"), [
    ...["secretsmanager", "put-secret-value", "--secret-id", arn],
    ...["--secret-string", "file:///dev/stdin"],
    ...["--region", "eu-north-1", "--profile", "fidant-poc"],
  ]);

  const refused = run("1");
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.equal(refused.stderr, "aws stored no key, so there is no public key to commit.\n");
});

test("the script refuses without the secret's ARN and prints no key", () => {
  const other = "arn:aws:secretsmanager:eu-north-1:000000000000:secret:";
  for (const args of [
    [],
    ["SlackTargetKey"],
    [`${other}RelayMaster-abc`],
    [`${other}SlackSigningSecret-abc`],
  ]) {
    const run = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, "Name the ARN of FidantSignal's SlackTargetKey secret.\n");
  }
});
