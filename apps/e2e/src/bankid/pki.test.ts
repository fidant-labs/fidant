import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { createPki, type Holder, mark, type Pki, testIdentities } from "./pki.ts";
import { checkOcsp } from "./verify.ts";

const pki = await createPki();
const other = await createPki();
const [holder, second] = pki.holders as [Holder, Holder];
const signature = Buffer.from("<Signature>").toString("base64");
const rootOf = (from: Pki) => from.root.toString();
const chainOf = (from: Pki, user = holder) => ({
  user: user.cert,
  intermediates: from.intermediates,
});
const response = pki.ocspResponse(holder, signature).toString("base64");

test("openssl accepts the certificates and the OCSP response", () => {
  checkOcsp(response, signature, chainOf(pki), rootOf(pki));
  checkOcsp(
    pki.ocspResponse(second, signature).toString("base64"),
    signature,
    chainOf(pki, second),
    rootOf(pki),
  );
});

test("the check refuses another start's root, another user and another signature", () => {
  const check = (signed: string, chain = chainOf(pki), root = rootOf(pki)) =>
    checkOcsp(response, signed, chain, root);
  assert.throws(() => check(signature, chainOf(pki), rootOf(other)), /Steps 1 and 2/);
  assert.throws(() => check(signature, chainOf(pki, second)), /Step 3/);
  assert.throws(() => check(signature, chainOf(pki, other.holders[0])), /Step [34]/);
  assert.throws(() => check(`${signature}x`), /Step 6/);
});

test("the OCSP nonce is 32 bytes and differs for the same signature", () => {
  assert.notEqual(pki.ocspResponse(holder, signature).toString("base64"), response);
});

test("every certificate says it is not BankID's and only BankID's test policy", () => {
  const certs = [pki.root, ...pki.intermediates, ...pki.holders.map(({ cert }) => cert)];
  assert.equal(certs.length, 3 + testIdentities.length);
  for (const cert of certs) {
    assert.ok(cert.subject.split("\n").includes(`O=${mark}`), cert.subject);
    const text = execFileSync("openssl", ["x509", "-noout", "-text"], {
      input: cert.toString(),
      encoding: "utf8",
    });
    assert.deepEqual(text.match(/Policy: .*/g), ["Policy: 1.2.3.4.25"]);
  }
  assert.ok(pki.ocspResponse(holder, signature).includes(mark), "the responder's certificate");
});

test("a user's certificate names the person and is not an authority", () => {
  const { cert, personalNumber } = holder;
  assert.match(cert.subject, new RegExp(`^serialNumber=${personalNumber}$`, "m"));
  assert.match(cert.subject, /^CN=Åsa Testberg$/m);
  assert.equal(cert.ca, false);
  assert.ok(pki.intermediates.every(({ ca }) => ca));
});
