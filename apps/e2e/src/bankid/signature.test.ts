import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { sign } from "node:crypto";
import { test } from "node:test";
import { createPki, type Holder, mark } from "./pki.ts";
import { type Signed, signOrder } from "./signature.ts";
import { only, verifyCompletion } from "./verify.ts";

const pki = await createPki();
const [holder, second] = pki.holders as [Holder, Holder];
const root = pki.root.toString();
const base64 = (text: string) => Buffer.from(text).toString("base64");
const decode = (text: string) => Buffer.from(text, "base64").toString();
const visible = base64("Jag skriver under: kvitto för åäö & <b>");
const hidden = base64('{"sha256":"00"}');

function complete(order: Signed, by = holder) {
  const signature = signOrder(order, by, pki);
  return { signature, ocspResponse: pki.ocspResponse(by, signature).toString("base64") };
}

/** The completion with its XML changed and an honest OCSP nonce for the change. */
function forge(from: { signature: string }, change: (xml: string) => string) {
  const xml = decode(from.signature);
  const changed = change(xml);
  assert.notEqual(changed, xml);
  const signature = base64(changed);
  return { signature, ocspResponse: pki.ocspResponse(holder, signature).toString("base64") };
}

const signed = complete({ kind: "sign", visible, hidden });

test("a signature passes BankID's seven verification steps", () => {
  const xml = verifyCompletion(signed, root);
  assert.ok(xml.includes(`<usrVisibleData charset="UTF-8" visible="wysiwys">${visible}<`));
  assert.ok(xml.includes(`<usrNonVisibleData>${hidden}</usrNonVisibleData>`));
  assert.ok(xml.includes("<funcId>Signing</funcId>"));
});

test("an identification without text passes too, and markdown is marked", () => {
  const auth = verifyCompletion(complete({ kind: "auth" }), root);
  assert.ok(auth.includes("<funcId>Identification</funcId>"));
  assert.doesNotMatch(auth, /usrVisibleData|usrNonVisibleData/);
  assert.match(
    verifyCompletion(complete({ kind: "sign", visible, markdown: true }, second), root),
    /<usrVisibleData charset="UTF-8" format="simpleMarkdownV1" visible="wysiwys">/,
  );
});

test("a change to anything signed fails the check", async () => {
  const swap = (from: string, to: string) => forge(signed, (xml) => xml.replace(from, to));
  const digest = /Step 7, the digest of bidSignedData/;
  assert.throws(() => verifyCompletion(swap(visible, base64("Annat")), root), digest);
  assert.throws(() => verifyCompletion(swap(hidden, base64("Annat")), root), digest);
  assert.throws(() => verifyCompletion(swap("Signing", "Identification"), root), digest);

  const [bank, top] = pki.intermediates.map((cert) => cert.raw.toString("base64"));
  assert.throws(
    () => verifyCompletion(swap(`<X509Certificate>${top}</X509Certificate>`, ""), root),
    /Steps? \d/,
  );
  assert.throws(() => verifyCompletion(swap(bank as string, top as string), root), /Steps? \d/);
  const another = second.cert.raw.toString("base64");
  const swapped = swap(holder.cert.raw.toString("base64"), another);
  swapped.ocspResponse = pki.ocspResponse(second, swapped.signature).toString("base64");
  assert.throws(() => verifyCompletion(swapped, root), /Step 7, the signature/);

  const topped = swap(
    "</X509Data>",
    `<X509Certificate>${pki.root.raw.toString("base64")}</X509Certificate></X509Data>`,
  );
  assert.throws(() => verifyCompletion(topped, root), /Step 7, the digest of bidKeyInfo/);

  const { ocspResponse } = complete({ kind: "sign", visible, hidden });
  assert.throws(() => verifyCompletion({ ...signed, ocspResponse }, root), /Step 6/);
  const otherRoot = (await createPki([])).root.toString();
  assert.throws(() => verifyCompletion(signed, otherRoot), /Steps 1 and 2/);
});

test("an honest signature over another algorithm or type fails the check", () => {
  const signedInfo = only(decode(signed.signature), "SignedInfo");
  const named = [...signedInfo.matchAll(/(?:Algorithm|Type)="[^"]*(?=")/g)];
  assert.equal(named.length, 7);
  for (const { 0: attribute, index } of named) {
    const end = index + attribute.length;
    const changed = `${signedInfo.slice(0, end)}-other${signedInfo.slice(end)}`;
    const value = sign("sha256", Buffer.from(changed), holder.key).toString("base64");
    const forged = forge(signed, (xml) =>
      xml.replace(signedInfo, changed).replace(/(?<=<SignatureValue>)[^<]*/, value),
    );
    assert.throws(() => verifyCompletion(forged, root), /signature profile/, attribute);
  }
});

test("the signed data says it is not BankID's", () => {
  const xml = decode(signed.signature);
  for (const name of ["displayName", "version", "deviceInfo", "name"]) {
    assert.ok(decode(only(xml, name).replace(/<[^>]*>/g, "")).includes(mark), name);
  }
});

const xmllint = spawnSync("xmllint", ["--version"]).error ? "xmllint is not installed" : false;
test("each signed element is its own canonical form", { skip: xmllint }, () => {
  for (const name of ["SignedInfo", "KeyInfo", "bankIdSignedData"]) {
    const element = only(decode(signed.signature), name);
    const { stdout } = spawnSync("xmllint", ["--c14n", "-"], { input: element, encoding: "utf8" });
    assert.equal(stdout.trimEnd(), element);
  }
});
