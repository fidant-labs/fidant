import type { RefuseReason } from "@fidant/protocol";
import { BUNDLE_NAME, BUNDLE_TYPE, maxTextBundleBytes } from "@fidant/transfer/bundle";
import { type Field, isChoiceAnswer, singleField } from "@fidant/transfer/form";
import { PeerError } from "@fidant/transfer/peer";
import { decodeText, isTextOffer } from "@fidant/transfer/text-secret";
import type { Messages } from "../i18n/site-en.ts";

/**
 * What the recipient shows when the peer dropped, the sender gave up on the attempt or the channel
 * never opened in time. A data channel that never opened means the browsers never reached each
 * other (for example, no direct path and no relay), so that is a failed connection, not a lost
 * one, and when the sender refused our relay and the attempt stalled (nothing had connected
 * RELAY_FALLBACK_MS after the answer) that refusal is the likely reason. An attempt that
 * resumes a kept part still holds it before the file arrives again, so Try again can continue it.
 * Once the recipient said the numbers differ, that is what ended the attempt.
 */
export function peerLostProblem(attempt: {
  channelOpen: boolean;
  receiving: boolean;
  resuming?: boolean | undefined;
  saidDiffers?: boolean | undefined;
  relayRefused: boolean;
  stalled?: boolean | undefined;
}): "connect" | "noRelay" | "lost" | "lostReceiving" | "differed" {
  if (attempt.saidDiffers) {
    return "differed";
  }
  if (!attempt.channelOpen) {
    return attempt.relayRefused && attempt.stalled ? "noRelay" : "connect";
  }
  return attempt.receiving || attempt.resuming ? "lostReceiving" : "lost";
}

/** Whether a stalled attempt waits for the sender to allow our relay (decision 0036): only when the server said one is up and the channel hasn't opened. */
export function waitsForRelay(attempt: {
  relayUp?: boolean | undefined;
  channelOpen: boolean;
}): boolean {
  return attempt.relayUp === true && !attempt.channelOpen;
}

/** Whether a dead peer is kept while the sender is asked: only before the channel opens, since a late ICE connect leaves `asking` set (decision 0036). */
export function keepsDeadPeer(attempt: {
  asking?: boolean | undefined;
  channelOpen: boolean;
}): boolean {
  return attempt.asking === true && !attempt.channelOpen;
}

/**
 * What `refused` with `turn` does. Before the channel opens it means the sender allowed our relay:
 * a new attempt. Once it is open it means the sender can't restart ICE after a drop (the
 * CLI) and asks for a new join: the page ends the attempt, keeping its part, and joins again
 * as a new attempt that continues the file. With the safety number on it changes nothing once the
 * channel is open, since a new connection needs a new number, which only the recipient starts;
 * nor does a second one while the page is already joining again. Either kind counts towards `max`,
 * after which the attempt ends on the failed view. Our server forwards the message and so can
 * forge it, which is why the page stops restarting by itself.
 */
export function turnRefused(
  attempt: { channelOpen: boolean; check?: boolean | undefined; rejoining?: boolean | undefined },
  restarts: number,
  max: number,
): "ignore" | "restart" | "rejoin" | "fail" {
  if (!attempt.channelOpen) {
    return restarts < max ? "restart" : "fail";
  }
  if (attempt.check || attempt.rejoining) {
    return "ignore";
  }
  return restarts < max ? "rejoin" : "fail";
}

/**
 * Whether the recipient's peer starts with the relay's TURN servers (FID-564): only when `joined`
 * gave them and the sender granted our relay, on this attempt (one started by a `turn`) or earlier
 * on this page. A sender that allowed the relay up front also gives them on a first `joined`, and
 * that stays STUN first, so a direct route wins (decision 0019). The CLI can't add the relay
 * after a grant, so the recipient must reserve its own at once.
 */
export function relayFromStart(attempt: {
  turn: boolean;
  turnRestarts: number;
  granted: boolean;
}): boolean {
  return attempt.turn && (attempt.turnRestarts > 0 || attempt.granted);
}

/** A busy refusal while a part is kept means the sender's page still holds the last connection, so Try again can continue it. */
export function refusedProblem(
  reason: Exclude<RefuseReason, "drop" | "turn">,
  keeping: boolean,
):
  | { s: "failed"; problem: "senderBusy" }
  | { s: "refused"; problem: Exclude<RefuseReason, "drop" | "turn"> } {
  return reason === "busy" && keeping
    ? { s: "failed", problem: "senderBusy" }
    : { s: "refused", problem: reason };
}

/**
 * Whether an attempt may hold a kept part: until it ends, then only on a failure whose Try again
 * continues it, never once the recipient said the numbers differ, and never for a text, which a
 * bundle's manifest can show only after its META (decision 0111 point 1).
 */
export function keepsPart(attempt: {
  ended: boolean;
  text?: boolean | undefined;
  saidDiffers?: boolean | undefined;
  ending?: { s: string; problem?: keyof Messages["receive"]["problems"] } | undefined;
}): boolean {
  const { ended, saidDiffers, ending } = attempt;
  return (
    !saidDiffers &&
    !attempt.text &&
    (!ended ||
      (ending?.s === "failed" && ending.problem !== "browser" && ending.problem !== "differed"))
  );
}

/**
 * What the recipient shows when its certificate couldn't be made before it joins. A browser that
 * can't build a connection gets "browser", with no Try again, since a retry fails the same way;
 * any other failure is the browser's own, and Try again may get past it.
 */
export function certificateProblem(error: unknown): "browser" | "connect" {
  return error instanceof PeerError && error.reason === "unsupported" ? "browser" : "connect";
}

/**
 * Whether a request's sender offered what its form asks for: for one field, a file for a file
 * field and a text for a text field (decision 0107); for several, a bundle (decision 0109), which
 * the page checks against the form once it has arrived.
 */
export function answersForm(
  fields: readonly Field[],
  offer: { name: string; type: string; size: number },
): boolean {
  const bundle = offer.name === BUNDLE_NAME && offer.type === BUNDLE_TYPE;
  if (fields.length > 1) {
    return bundle;
  }
  const field = singleField(fields);
  return (
    field !== undefined &&
    offer.type !== BUNDLE_TYPE &&
    (field.kind !== "file") === isTextOffer(offer)
  );
}

/**
 * Whether every choice field's answer is one its field allows (0114), with `blobs` the answers in
 * the form's order: checked before RECEIPT, so a bad pick takes the mismatch refusal.
 */
export async function answersChoices(
  fields: readonly Field[],
  blobs: readonly Blob[],
): Promise<boolean> {
  for (const [i, field] of fields.entries()) {
    const blob = blobs[i];
    if (field.kind === "choice" && !(blob && isChoiceAnswer(field, await decodeText(blob)))) {
      return false;
    }
  }
  return true;
}

/**
 * Whether a group request's page takes an offer without a click (decision 0108 point 2): one that
 * answers its form of text fields, and no larger than that many texts can be, since it arrives in
 * memory unasked.
 */
export function takesGroupOffer(
  fields: readonly Field[],
  offer: { name: string; type: string; size: number },
): boolean {
  return answersForm(fields, offer) && offer.size <= maxTextBundleBytes(fields.length);
}

/**
 * Whether a problem ends a group request's collecting (decision 0108 point 3): only one that every
 * later pairing would meet too, a server from before 0074, a browser that can't connect or a page
 * that needs a reload. Any other parks the page again after BUSY_RETRY_MS.
 */
export function endsGroup(problem: keyof Messages["receive"]["problems"]): boolean {
  return problem === "oldServer" || problem === "browser" || problem === "outdated";
}
