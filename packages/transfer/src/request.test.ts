import assert from "node:assert/strict";
import { createECDH, createHash, hkdfSync } from "node:crypto";
import { test } from "node:test";
import { isLinkId, parseClientMessage, parseServerMessage } from "@fidant/protocol";
import { decodeBase64url, encodeBase64url } from "./base64url.ts";
import { deriveSignalKey, openSignal, sealSignal } from "./keys.ts";
import { createLinkId, isSecret } from "./link.ts";
import {
  createRequest,
  createRequestKeyPair,
  deriveRequestSecret,
  encodePublicKey,
  FINGERPRINT_LENGTH,
  joinRequest,
  keyFingerprint,
  normalizeFingerprint,
  PUBLIC_KEY_BYTES,
  parseJobKey,
  parseRequestLink,
  parseRequestLocation,
  REQUEST_INFO,
  sendJobKey,
} from "./request.ts";

const ORIGIN = "https://fidant.se";
const ATTEMPT = "A".repeat(22);
// The prime that P-256's coordinates are taken modulo.
const P256_PRIME = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n;

function bigintBytes(value: bigint): Uint8Array {
  return Uint8Array.from(Buffer.from(value.toString(16).padStart(64, "0"), "hex"));
}

/** The point (x, p - y): the negation of a raw uncompressed public key. */
function negate(publicKey: string): string {
  const bytes = decodeBase64url(publicKey) as Uint8Array;
  const y = BigInt(`0x${Buffer.from(bytes.subarray(33)).toString("hex")}`);
  const out = Uint8Array.from(bytes);
  out.set(bigintBytes(P256_PRIME - y), 33);
  return encodeBase64url(out);
}

/** A key pair from a fixed private key, imported non-extractable as the page and job make theirs. */
async function fixedPair(privateHex: string): Promise<{ pair: CryptoKeyPair; raw: Buffer }> {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(privateHex, "hex"));
  const raw = ecdh.getPublicKey();
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: raw.subarray(1, 33).toString("base64url"),
    y: raw.subarray(33).toString("base64url"),
  };
  const algorithm = { name: "ECDH", namedCurve: "P-256" };
  const privateKey = await crypto.subtle.importKey(
    "jwk",
    { ...jwk, d: Buffer.from(privateHex, "hex").toString("base64url") },
    algorithm,
    false,
    ["deriveBits"],
  );
  const publicKey = await crypto.subtle.importKey("jwk", jwk, algorithm, true, []);
  return { pair: { privateKey, publicKey }, raw };
}

test("createRequest makes a link ID, a non-extractable key pair and the request link", async () => {
  const request = await createRequest(ORIGIN);
  assert.ok(isLinkId(request.linkId));
  assert.equal(request.publicKey.length, 87);
  const raw = decodeBase64url(request.publicKey);
  assert.equal(raw?.length, PUBLIC_KEY_BYTES);
  assert.equal(raw?.[0], 0x04);
  assert.equal(request.publicKey, await encodePublicKey(request.keys));
  assert.equal(request.url, `${ORIGIN}/s/${request.linkId}#${request.publicKey}`);

  const { privateKey } = request.keys;
  assert.equal(privateKey.extractable, false);
  assert.deepEqual([...privateKey.usages], ["deriveBits"]);
  assert.deepEqual(privateKey.algorithm, { name: "ECDH", namedCurve: "P-256" });
  await assert.rejects(crypto.subtle.exportKey("pkcs8", privateKey));
  await assert.rejects(crypto.subtle.exportKey("jwk", privateKey));

  const other = await createRequest(ORIGIN);
  assert.notEqual(other.linkId, request.linkId);
  assert.notEqual(other.publicKey, request.publicKey);
});

test("parseRequestLocation reads back a created request link", async () => {
  const request = await createRequest(ORIGIN);
  const url = new URL(request.url);
  const expected = { linkId: request.linkId, publicKey: request.publicKey };
  assert.deepEqual(parseRequestLocation(url), expected);
  assert.deepEqual(
    parseRequestLocation({ pathname: `/s/${request.linkId}/`, hash: url.hash }),
    expected,
  );
});

test("parseRequestLocation refuses anything that is not a request link", async () => {
  const { linkId, publicKey } = await createRequest(ORIGIN);
  const raw = decodeBase64url(publicKey) as Uint8Array;
  const notUncompressed = Uint8Array.from(raw);
  notUncompressed[0] = 0x05;
  const compressed = Uint8Array.from([0x02 | ((raw[64] as number) & 1), ...raw.subarray(1, 33)]);
  const hash = `#${publicKey}`;
  for (const [pathname, fragment] of [
    [`/r/${linkId}`, hash],
    // The old request path, before FID-677.
    [`/a/${linkId}`, hash],
    [`/s/${linkId}A`, hash],
    [`/s/${"B".repeat(22)}`, hash],
    [`/s/${linkId}/x`, hash],
    [`/s/`, hash],
    [`/s/${linkId}`, ""],
    [`/s/${linkId}`, "#"],
    [`/s/${linkId}`, publicKey],
    [`/s/${linkId}`, `#${publicKey.slice(1)}`],
    [`/s/${linkId}`, `#${publicKey}A`],
    [`/s/${linkId}`, `#${publicKey}=`],
    [`/s/${linkId}`, `#${encodeBase64url(compressed)}`],
    [`/s/${linkId}`, `#${encodeBase64url(notUncompressed)}`],
    [`/s/${linkId}`, `#${publicKey.slice(0, 40)}+${publicKey.slice(41)}`],
    [`/s/${linkId}`, `#${publicKey.slice(0, 40)}/${publicKey.slice(41)}`],
  ] as const) {
    assert.equal(
      parseRequestLocation({ pathname, hash: fragment }),
      undefined,
      pathname + fragment,
    );
  }
});

test("both sides derive the same link secret and can seal signals to each other", async () => {
  const request = await createRequest(ORIGIN);
  const job = await createRequestKeyPair();
  const jobKey = await encodePublicKey(job);
  const page = await deriveRequestSecret(request.keys, "recipient", request.linkId, jobKey);
  const sender = await deriveRequestSecret(job, "job", request.linkId, request.publicKey);
  assert.equal(page, sender);
  assert.ok(isSecret(page));

  const pageKey = await deriveSignalKey(page, request.linkId);
  const senderKey = await deriveSignalKey(sender, request.linkId);
  const offer = { kind: "offer", sdp: "fake" };
  const fromJob = await sealSignal(senderKey, request.linkId, ATTEMPT, "s", offer);
  assert.deepEqual(await openSignal(pageKey, request.linkId, ATTEMPT, "s", fromJob), offer);
  const answer = { kind: "answer", sdp: "fake" };
  const fromPage = await sealSignal(pageKey, request.linkId, ATTEMPT, "r", answer);
  assert.deepEqual(await openSignal(senderKey, request.linkId, ATTEMPT, "r", fromPage), answer);
});

test("the secret is bound to the link ID, both keys and their roles", async () => {
  const request = await createRequest(ORIGIN);
  const job = await createRequestKeyPair();
  const jobKey = await encodePublicKey(job);
  const secret = await deriveRequestSecret(job, "job", request.linkId, request.publicKey);

  assert.notEqual(await deriveRequestSecret(job, "job", createLinkId(), request.publicKey), secret);
  const third = await encodePublicKey(await createRequestKeyPair());
  assert.notEqual(
    await deriveRequestSecret(request.keys, "recipient", request.linkId, third),
    secret,
  );
  assert.notEqual(
    await deriveRequestSecret(job, "recipient", request.linkId, request.publicKey),
    secret,
  );
  assert.notEqual(await deriveRequestSecret(request.keys, "job", request.linkId, jobKey), secret);

  // A negated point gives the same ECDH bits but, bound into the info, a different secret.
  const negated = negate(jobKey);
  const otherPublic = async (key: string) =>
    crypto.subtle.importKey(
      "raw",
      decodeBase64url(key) as Uint8Array<ArrayBuffer>,
      { name: "ECDH", namedCurve: "P-256" },
      true,
      [],
    );
  const bits = async (key: string) =>
    Buffer.from(
      await crypto.subtle.deriveBits(
        { name: "ECDH", public: await otherPublic(key) },
        request.keys.privateKey,
        256,
      ),
    );
  assert.deepEqual(await bits(negated), await bits(jobKey));
  assert.notEqual(
    await deriveRequestSecret(request.keys, "recipient", request.linkId, negated),
    secret,
  );
});

test("deriveRequestSecret refuses a bad link ID, a bad key and the side's own key", async () => {
  const request = await createRequest(ORIGIN);
  const job = await createRequestKeyPair();
  const { linkId, publicKey } = request;
  await assert.rejects(deriveRequestSecret(job, "job", `${linkId}A`, publicKey), /link ID/);
  await assert.rejects(deriveRequestSecret(job, "job", "B".repeat(22), publicKey), /link ID/);
  await assert.rejects(deriveRequestSecret(job, "job", linkId, publicKey.slice(1)), /public key/);
  await assert.rejects(deriveRequestSecret(job, "job", linkId, `${publicKey}=`), /public key/);
  const offCurve = new Uint8Array(PUBLIC_KEY_BYTES);
  offCurve[0] = 0x04;
  offCurve[32] = 1;
  offCurve[64] = 1;
  await assert.rejects(
    deriveRequestSecret(job, "job", linkId, encodeBase64url(offCurve)),
    /public key/,
  );
  await assert.rejects(deriveRequestSecret(request.keys, "recipient", linkId, publicKey), /own/);
});

test("deriveRequestSecret matches an independent computation and a pinned vector", async () => {
  const recipient = await fixedPair("11".repeat(32));
  const job = await fixedPair("22".repeat(32));
  const linkId = encodeBase64url(Uint8Array.from({ length: 16 }, (_, i) => i));
  const recipientKey = recipient.raw.toString("base64url");
  const jobKey = job.raw.toString("base64url");

  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from("11".repeat(32), "hex"));
  const shared = ecdh.computeSecret(job.raw);
  const info = Buffer.concat([Buffer.from(REQUEST_INFO, "utf8"), recipient.raw, job.raw]);
  assert.equal(info.length, 147);
  const expected = Buffer.from(
    hkdfSync("sha256", shared, decodeBase64url(linkId) as Uint8Array, info, 32),
  ).toString("base64url");

  const page = await deriveRequestSecret(recipient.pair, "recipient", linkId, jobKey);
  const sender = await deriveRequestSecret(job.pair, "job", linkId, recipientKey);
  assert.equal(page, expected);
  assert.equal(sender, expected);
  assert.equal(page, "JNCFPs66mZaMC_7oyAuVRvEbRxmbjuOo9RupXhzORNQ");
});

test("keyFingerprint is the first 16 bytes of SHA-256 over the raw key", async () => {
  const a = await encodePublicKey(await createRequestKeyPair());
  const b = await encodePublicKey(await createRequestKeyPair());
  const fingerprint = await keyFingerprint(a);
  assert.equal(fingerprint.length, FINGERPRINT_LENGTH);
  assert.equal(
    fingerprint,
    createHash("sha256")
      .update(decodeBase64url(a) as Uint8Array)
      .digest()
      .subarray(0, 16)
      .toString("base64url"),
  );
  assert.notEqual(await keyFingerprint(b), fingerprint);
  await assert.rejects(keyFingerprint(a.slice(1)), /public key/);
  await assert.rejects(keyFingerprint(`${a}=`), /public key/);
});

test("parseJobKey reads a job's public key from a relay's data and refuses anything else", async () => {
  const job = await createRequestKeyPair();
  const jobKey = await encodePublicKey(job);
  assert.equal(parseJobKey(jobKey), jobKey);
  const relay = { t: "relay", link: createLinkId(), data: jobKey };
  assert.deepEqual(parseClientMessage(JSON.stringify(relay)), relay);
  assert.deepEqual(parseServerMessage(JSON.stringify(relay)), relay);

  const raw = decodeBase64url(jobKey) as Uint8Array;
  const notUncompressed = Uint8Array.from(raw);
  notUncompressed[0] = 0x05;
  const compressed = Uint8Array.from([0x02 | ((raw[64] as number) & 1), ...raw.subarray(1, 33)]);
  for (const data of [
    undefined,
    null,
    42,
    "",
    jobKey.slice(1),
    `${jobKey}A`,
    `${jobKey}=`,
    ` ${jobKey}`,
    encodeBase64url(compressed),
    encodeBase64url(notUncompressed),
    `${jobKey.slice(0, 40)}+${jobKey.slice(41)}`,
    "A".repeat(200),
  ]) {
    assert.equal(parseJobKey(data), undefined, String(data));
  }

  // A key that parses but isn't on the curve is refused when the page derives from it.
  const offCurve = Uint8Array.from(raw);
  offCurve[64] = (offCurve[64] as number) ^ 1;
  const request = await createRequest(ORIGIN);
  const parsed = parseJobKey(encodeBase64url(offCurve));
  assert.ok(parsed);
  await assert.rejects(
    deriveRequestSecret(request.keys, "recipient", request.linkId, parsed),
    /public key/,
  );
});

test("normalizeFingerprint removes whitespace and nothing else", async () => {
  const fingerprint = await keyFingerprint(await encodePublicKey(await createRequestKeyPair()));
  assert.equal(normalizeFingerprint(fingerprint), fingerprint);
  assert.equal(normalizeFingerprint(`  ${fingerprint}\n`), fingerprint);
  assert.equal(normalizeFingerprint(`\t${fingerprint}\r\n`), fingerprint);
  const wrapped = `${fingerprint.slice(0, 10)}\n  ${fingerprint.slice(10)}`;
  assert.equal(normalizeFingerprint(wrapped), fingerprint);
  assert.equal(normalizeFingerprint(""), "");
  assert.equal(normalizeFingerprint(" \n "), "");
  // Case and other characters stay, so they make the comparison fail.
  assert.equal(normalizeFingerprint(fingerprint.toLowerCase()), fingerprint.toLowerCase());
  assert.equal(normalizeFingerprint(`${fingerprint}.`), `${fingerprint}.`);
  assert.equal(normalizeFingerprint(`"${fingerprint}"`), `"${fingerprint}"`);
});

test("parseRequestLink reads a request link with its origin and refuses anything else", async () => {
  const request = await createRequest(ORIGIN);
  const expected = { origin: ORIGIN, linkId: request.linkId, publicKey: request.publicKey };
  assert.deepEqual(parseRequestLink(request.url), { ...expected, url: request.url });
  assert.deepEqual(parseRequestLink(`  ${request.url}\n`), { ...expected, url: request.url });
  const local = await createRequest("https://127.0.0.1:8443");
  assert.equal(parseRequestLink(local.url)?.origin, "https://127.0.0.1:8443");

  const path = `/s/${request.linkId}#${request.publicKey}`;
  for (const text of [
    "",
    "not a link",
    path,
    `${ORIGIN}/r/${request.linkId}#${request.publicKey}`,
    `${ORIGIN}/a/${request.linkId}#${request.publicKey}`,
    `${ORIGIN}/s/${request.linkId}`,
    `${ORIGIN}/s/${request.linkId}#${request.publicKey.slice(1)}`,
    `${ORIGIN}/s/${request.linkId}?x=1#${request.publicKey}`,
    `https://user@fidant.se${path}`,
    `ftp://fidant.se${path}`,
    `${ORIGIN}/s/${request.linkId} #${request.publicKey}`,
  ]) {
    assert.equal(parseRequestLink(text), undefined, text);
  }
});

test("joinRequest derives the secret the page derives and fingerprints its own key", async () => {
  const request = await createRequest(ORIGIN);
  const parsed = parseRequestLink(request.url);
  assert.ok(parsed);
  const answer = await joinRequest(parsed);
  assert.equal(answer.link.linkId, request.linkId);
  assert.equal(answer.link.url, request.url);
  assert.ok(isSecret(answer.link.secret));
  assert.equal(parseJobKey(answer.jobKey), answer.jobKey);
  assert.equal(answer.fingerprint, await keyFingerprint(answer.jobKey));
  assert.equal(answer.fingerprint.length, FINGERPRINT_LENGTH);
  assert.equal(
    answer.link.secret,
    await deriveRequestSecret(request.keys, "recipient", request.linkId, answer.jobKey),
  );
  // A new answer is a new key pair.
  assert.notEqual((await joinRequest(parsed)).jobKey, answer.jobKey);
});

test("sendJobKey sends the raw job key, unsealed, as one relay for the link", async () => {
  const request = await createRequest(ORIGIN);
  const answer = await joinRequest({ ...request, origin: ORIGIN });
  const sent: unknown[] = [];
  const result = sendJobKey(
    { send: (message) => sent.push(message) > 0 },
    request.linkId,
    answer.jobKey,
  );
  assert.equal(result, true);
  assert.deepEqual(sent, [{ t: "relay", link: request.linkId, data: answer.jobKey }]);
  assert.deepEqual(parseClientMessage(JSON.stringify(sent[0])), sent[0]);
});
