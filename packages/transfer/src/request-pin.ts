import { FINGERPRINT_LENGTH, normalizeFingerprint } from "./request.ts";
import type { LastCheck } from "./sender-state.ts";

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
// from grinding keys (0063), so a prefix of it, however long, is never a match.
//
// The safety number (decision 0120): on a Safety-number link the requester compares the
// connection's number with the sender and says whether it matches. The verdict belongs to the
// sender key, since every later connection with that key is with the same sender. That a number
// differed, or that its connection ended before an answer, is kept (`lastCheck`) for the next sender
// too, until a number matches (decision 0242).
//
// While `holdsFile` is true (a typed fingerprint that is no match or incomplete, or one still being
// worked out, or, on a Safety-number link, no "It matches" for the current key unless the typed
// fingerprint matches in full, or a number that differed and none that matched since, whatever the
// fingerprint says), the page takes no answer, not even one under the cap (decision 0121), and holds
// Download and Show of one it already took. An empty field holds nothing back.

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
 * Whether the page holds back the answer: no take, unasked or on Receive (decision 0121), and no
 * Download or Show of one it already took. A typed fingerprint that isn't the whole right one is no match, so an incomplete one holds the file
 * back too; an empty field compares nothing and holds back nothing. On a Safety-number link, `asked`
 * is its check and the current sender key. Until the requester says "It matches" for that key, the
 * number holds too, unless the typed fingerprint matches (decision 0120 point 6). A number the
 * requester said differs (`lastCheck`) holds it until one matches, also then (decision 0245).
 */
export function holdsFile(
  result: FingerprintResult,
  asked?: { check: NumberCheck | undefined; key: string | undefined },
): boolean {
  return (
    result === "no-match" ||
    result === "incomplete" ||
    asked?.check?.lastCheck === "differed" ||
    (asked !== undefined && !numberMatched(asked.check, asked.key) && result !== "match")
  );
}

/**
 * A Safety-number link's check: the sender key its verdict belongs to, the number of that key's
 * current connection (undefined between connections), the requester's verdict (undefined until
 * answered), and whether the requester put the question off with "Not now".
 */
export type NumberCheck = {
  key: string;
  number: string | undefined;
  said: boolean | undefined;
  later: boolean;
  /** Why a number on this link wasn't confirmed, until one is. */
  lastCheck?: LastCheck;
};

/**
 * The check once the connection with sender key `key` reports its number, or undefined when that
 * connection ended. Another key asks again from scratch; the same key keeps its verdict, and a new
 * number asks again if it was put off. The end of a connection whose key the check no longer
 * follows changes nothing.
 */
export function numberCheck(
  check: NumberCheck | undefined,
  key: string,
  number: string | undefined,
): NumberCheck | undefined {
  const unanswered = check?.number !== undefined && check.said === undefined;
  const lastCheck = check?.lastCheck ?? (unanswered ? "cut" : undefined);
  if (check?.key !== key) {
    return number === undefined
      ? check
      : {
          key,
          number,
          said: undefined,
          later: false,
          ...(lastCheck && { lastCheck }),
        };
  }
  return { ...check, number, later: false, ...(lastCheck && { lastCheck }) };
}

/**
 * The check once the requester answered about `number`, the number the dialog showed. When the
 * check now holds another number, since the sender changed while they compared, only that it
 * differed is noted: with decision 0121, a match takes that sender's answer without a click.
 */
export function answerCheck(
  check: NumberCheck | undefined,
  number: string,
  same: boolean,
): NumberCheck | undefined {
  if (check?.number !== number) {
    return check && !same ? { ...check, lastCheck: "differed" } : check;
  }
  const { lastCheck: _lastCheck, ...rest } = check;
  return { ...rest, said: same, later: false, ...(!same && { lastCheck: "differed" }) };
}

/** The check once "Wait for a new sender" cleared the pin: a sender that differed is asked about again if it comes back, held until a number matches (decision 0247). */
export function askAnew(check: NumberCheck | undefined): NumberCheck | undefined {
  return check?.said === false ? { ...check, said: undefined, later: false } : check;
}

/** Whether the requester said "It matches" for the sender key `key`. */
export function numberMatched(check: NumberCheck | undefined, key: string | undefined): boolean {
  return check !== undefined && check.key === key && check.said === true;
}
