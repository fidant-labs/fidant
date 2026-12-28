// Request links: `${origin}/s/${linkId}#${public key}` (docs/decisions/0063-send-from-ci.md).
//
// The recipient's page makes a non-extractable ECDH P-256 key pair and a link
// ID, and shows the request link. Its fragment holds only the page's public
// key, so the link holds no secret. The job (the CLI) makes its
// own throwaway pair, sends its public key to the page, and both derive the
// link secret:
//
// Shared bits  = ECDH(own private key, other public key), 256 bits (the x coordinate)
// Link secret  = HKDF-SHA256(shared bits, salt = linkId bytes,
//                            info "fidant/v1/request" || recipient's key || job's key)
// Fingerprint  = first 16 bytes of SHA-256(job's key), base64url (22 characters)
//
// Each public key is its raw uncompressed SEC1 point (65 bytes, first byte
// 0x04), base64url without padding (87 characters). The link secret is 32
// bytes as 43 base64url characters, like a recipient link's, so keys.ts, the
// frames and peer.ts run unchanged from there.
//
// Both public keys are bound into the info, recipient's first, whichever side
// derives. The shared bits are only the x coordinate, so a P-256 point and its
// negation give the same bits. With both keys in the info, a swapped key or a
// negated point makes the two sides derive different secrets, so the exchange
// fails closed and not only in the fingerprint comparison.
//
// The fingerprint is computed from a public key only, so it is not secret. It
// is long on purpose: the exchange has no commitment step, so only its length
// stops a hostile server from grinding key pairs until one matches. Never
// shorten it.
//
// The job's public key on the wire: on each new pairing (a `joined` with an attempt ID the page
// hasn't seen), the job's first `relay` is its raw public key, 87 base64url characters, unsealed,
// before any sealed signal. The page reads it with `parseJobKey`. It is told apart by its
// position, never by its length, so a sealed signal can't be read as a key or a key as a signal.
// It fits a relay's data, which takes base64url up to `MAX_RELAY_DATA` characters.

import { isLinkId } from "@fidant/protocol";
import { decodeBase64url, encodeBase64url } from "./base64url.ts";
import { createLinkId, type Link } from "./link.ts";
import { Sha256 } from "./sha256.ts";
import type { SignalingClient } from "./signaling-client.ts";

export const REQUEST_INFO = "fidant/v1/request";
export const PUBLIC_KEY_BYTES = 65;
const FINGERPRINT_BYTES = 16;
/** A key fingerprint's length in base64url characters: 16 bytes, unpadded. */
export const FINGERPRINT_LENGTH = 22;
/** What fidant submit and fidant request print before the fingerprint. /llms.txt has agents look for both (0229). */
export const OWN_FINGERPRINT_LABEL = "Key fingerprint:";
export const SENDER_FINGERPRINT_LABEL = "Sender's key fingerprint:";
const PUBLIC_KEY_PATTERN = /^[A-Za-z0-9_-]{87}$/;
const SHARED_BITS = 256;
const SECRET_BITS = 256;
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const encoder = new TextEncoder();

/** Which side of a request derives: the recipient's page or the sending job. */
export type RequestRole = "recipient" | "job";

export type Request = { linkId: string; keys: CryptoKeyPair; publicKey: string; url: string };

/** Makes a fresh ECDH P-256 key pair whose private key can't be exported. Both sides use it. */
export function createRequestKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(ECDH, false, ["deriveBits"]);
}

/** The pair's public key as a raw uncompressed point in base64url (87 characters). */
export async function encodePublicKey(pair: CryptoKeyPair): Promise<string> {
  return encodeBase64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
}

/** Makes a fresh request: a link ID, a key pair and the request link. `origin` is like `https://fidant.se`. */
export async function createRequest(origin: string): Promise<Request> {
  const linkId = createLinkId();
  const keys = await createRequestKeyPair();
  const publicKey = await encodePublicKey(keys);
  return { linkId, keys, publicKey, url: `${origin}/s/${linkId}#${publicKey}` };
}

/** A request link as the job reads it: its origin, the request's link ID and the page's public key. */
export type RequestLink = { origin: string; linkId: string; publicKey: string; url: string };

/**
 * Reads a request link (`<origin>/s/<linkId>#<public key>`), trimmed. Returns
 * undefined unless it is exactly that, with no user, password or query. The caller compares
 * `origin` with its own, so a link for another origin can get its own message.
 */
export function parseRequestLink(text: string): RequestLink | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return undefined;
  }
  if (url.username || url.password || url.search) {
    return undefined;
  }
  const request = parseRequestLocation(url);
  return request && { origin: url.origin, ...request, url: url.href };
}

/** The job's side of one request: the link it sends on, its public key and that key's fingerprint. */
export type RequestTarget = { link: Link; jobKey: string; fingerprint: string };

/**
 * Makes the job's key pair for one request and derives the link secret from it. Call it once per
 * job: the page pins the first key it gets, so every attempt sends this same `jobKey`. The private
 * key is dropped here; nothing needs it after the secret is derived.
 */
export async function joinRequest(request: RequestLink): Promise<RequestTarget> {
  const keys = await createRequestKeyPair();
  const jobKey = await encodePublicKey(keys);
  const secret = await deriveRequestSecret(keys, "job", request.linkId, request.publicKey);
  return {
    link: { linkId: request.linkId, secret, url: request.url },
    jobKey,
    fingerprint: await keyFingerprint(jobKey),
  };
}

/** What makes a key's answer the same as another of its answers: its checksum and the sender's name (decision 0235). */
export const answerOf = (sha256: Uint8Array, name: string): string =>
  `${encodeBase64url(sha256)} ${name}`;

/** Names an answer in the closed marker in 43 characters, whatever its name's length and also without one (decision 0236). */
export const answerMark = (answer = ""): string =>
  encodeBase64url(new Sha256().update(encoder.encode(answer)).digest());

/**
 * Sends the job's public key as the wire rule above says: call it on each new attempt, before any
 * sealed signal for that attempt, and never on a repeated `joined` for an attempt already seen.
 */
export function sendJobKey(
  signaling: Pick<SignalingClient, "send">,
  linkId: string,
  jobKey: string,
): boolean {
  return signaling.send({ t: "relay", link: linkId, data: jobKey });
}

/** Decodes a public key's 65 raw bytes, or undefined unless it is 87 characters of an uncompressed point. */
function decodePublicKey(publicKey: unknown): Uint8Array<ArrayBuffer> | undefined {
  if (typeof publicKey !== "string" || !PUBLIC_KEY_PATTERN.test(publicKey)) {
    return undefined;
  }
  const bytes = decodeBase64url(publicKey);
  return bytes?.length === PUBLIC_KEY_BYTES && bytes[0] === 0x04 ? bytes : undefined;
}

/**
 * Reads the job's public key from the data of the job's first `relay` on a new pairing. Returns it
 * as sent, or undefined unless it is 87 characters of an uncompressed point. Whether it is on the
 * curve is checked when a secret is derived from it.
 */
export function parseJobKey(data: unknown): string | undefined {
  return decodePublicKey(data) ? (data as string) : undefined;
}

/** Decodes a link ID's 16 bytes, or undefined unless it is canonical base64url. */
function decodeLinkId(linkId: unknown): Uint8Array<ArrayBuffer> | undefined {
  return isLinkId(linkId) ? decodeBase64url(linkId) : undefined;
}

/**
 * Reads the link ID and public key from a request link's location (`/s/<linkId>` plus
 * `#<public key>`). Returns undefined if either is malformed. Whether the key is a point on the
 * curve is checked when a secret is derived from it.
 */
export function parseRequestLocation(location: {
  pathname: string;
  hash: string;
}): { linkId: string; publicKey: string } | undefined {
  const match = /^\/s\/([^/]+)\/?$/.exec(location.pathname);
  const linkId = match?.[1];
  if (!linkId || !decodeLinkId(linkId)) {
    return undefined;
  }
  const publicKey = location.hash.startsWith("#") ? location.hash.slice(1) : "";
  return decodePublicKey(publicKey) ? { linkId, publicKey } : undefined;
}

/**
 * Derives a request's link secret (43 base64url characters) from this side's key pair and the
 * other side's public key. `role` is this side's. Rejects a malformed link ID, a malformed key or
 * one not on the curve, and another key equal to this side's own.
 */
export async function deriveRequestSecret(
  own: CryptoKeyPair,
  role: RequestRole,
  linkId: string,
  otherPublicKey: string,
): Promise<string> {
  const salt = decodeLinkId(linkId);
  if (!salt) {
    throw new Error("invalid link ID");
  }
  const other = decodePublicKey(otherPublicKey);
  if (!other) {
    throw new Error("invalid public key");
  }
  const ownBytes = new Uint8Array(await crypto.subtle.exportKey("raw", own.publicKey));
  if (ownBytes.length === other.length && ownBytes.every((byte, i) => byte === other[i])) {
    throw new Error("the other public key is this side's own");
  }
  let otherKey: CryptoKey;
  try {
    otherKey = await crypto.subtle.importKey("raw", other, ECDH, true, []);
  } catch {
    throw new Error("invalid public key");
  }
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: otherKey },
    own.privateKey,
    SHARED_BITS,
  );
  const [recipientKey, jobKey] = role === "recipient" ? [ownBytes, other] : [other, ownBytes];
  const label = encoder.encode(REQUEST_INFO);
  const info = new Uint8Array(label.length + 2 * PUBLIC_KEY_BYTES);
  info.set(label);
  info.set(recipientKey, label.length);
  info.set(jobKey, label.length + PUBLIC_KEY_BYTES);
  const base = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const secret = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    base,
    SECRET_BITS,
  );
  return encodeBase64url(new Uint8Array(secret));
}

/** The key fingerprint of a public key: SHA-256 of its 65 raw bytes, first 16 bytes, base64url. */
export async function keyFingerprint(publicKey: string): Promise<string> {
  const bytes = decodePublicKey(publicKey);
  if (!bytes) {
    throw new Error("invalid public key");
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return encodeBase64url(digest.subarray(0, FINGERPRINT_BYTES));
}

/**
 * A typed or pasted key fingerprint, ready to compare with `keyFingerprint`'s output. It removes
 * all whitespace, at the ends and inside: base64url has no whitespace character, so nothing a
 * fingerprint contains is lost, and a copy from a job log can pick up a trailing newline, or a
 * line break where a narrow terminal wrapped it. It changes nothing else: case matters in
 * base64url, and any other character makes the comparison fail.
 */
export function normalizeFingerprint(typed: string): string {
  return typed.replace(/\s+/g, "");
}
