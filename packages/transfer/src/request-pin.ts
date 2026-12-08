import { FINGERPRINT_LENGTH, normalizeFingerprint } from "./request.ts";

// The request page's two checks on its sender's public key (decisions 0063 and 0074).
//
// The pin (decision 0107, amending 0084): the sender key of the pairing whose answer the page first
// accepts, unasked under the cap (decision 0121) or on Receive, is the only one the page pairs
// with for that request, across rejoins (0031) and takeovers (0033), so a key swapped at a later
// pairing, by a racing sender or a hostile server, gets no answer. Before that every pairing's key is taken, so a submit
// page opened and closed by mistake pins nothing. The page keeps the pin in memory only, and clears
// it only when the recipient asks to wait for a new sender, for example after a CI re-run.
//
// The fingerprint: the recipient may paste the fingerprint the job printed, which the page
// compares with the fingerprint of the current sender's key, which is the pinned one once there is
// a pin. Only the full fingerprint matches: it is long because nothing else stops a hostile server
// from grinding keys (0063), so a prefix of it, however long, is never a match. Until it matches,
// the page takes no answer, not even one under the cap (decision 0121).

/** Whether the page pairs with a sender's public key: any before the pin, only the pinned one after. */
export function takesSender(pinned: string | undefined, offered: string): boolean {
  return pinned === undefined || offered === pinned;
}

/**
 * The outcome of comparing a typed fingerprint with the sender key's: `empty` while the field is
 * empty, `no-sender` before any sender key, `incomplete` while the typed text is a shorter prefix
 * of the right fingerprint (still being typed or cut off when copied), `match` only for the whole
 * fingerprint, and `no-match` for anything else.
 */
export type FingerprintResult = "empty" | "no-sender" | "incomplete" | "match" | "no-match";

/** `actual` is `keyFingerprint` of the current sender's key, or undefined before any sender paired. */
export function fingerprintResult(typed: string, actual: string | undefined): FingerprintResult {
  const normalized = normalizeFingerprint(typed);
  if (normalized === "") {
    return "empty";
  }
  if (actual === undefined) {
    return "no-sender";
  }
  if (actual.length !== FINGERPRINT_LENGTH) {
    throw new Error("not a key fingerprint");
  }
  if (normalized === actual) {
    return "match";
  }
  return normalized.length < actual.length && actual.startsWith(normalized)
    ? "incomplete"
    : "no-match";
}

/**
 * Whether the page holds back the answer (no take, Receive off) for a fingerprint result. A typed
 * fingerprint that isn't the whole right one is no match, so an incomplete one holds the file back
 * too; an empty field compares nothing and holds back nothing.
 */
export function holdsFile(result: FingerprintResult): boolean {
  return result === "no-match" || result === "incomplete";
}
