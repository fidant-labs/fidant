import type { RefuseReason } from "@fidant/protocol";
import { isBundle, maxGroupBundleBytes } from "@fidant/transfer/bundle";
import { type Field, isChoiceAnswer } from "@fidant/transfer/form";
import { PeerError } from "@fidant/transfer/peer";
import { decodeText } from "@fidant/transfer/text-secret";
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
 * Whether every choice field's answer is one its field allows (0115), with `blobs` the answers in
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
 * Whether a request's page takes an offer without a click, on a group link (decision 0108 point 2)
 * and on a one-person link (decision 0121 point 1): a bundle no larger than maxGroupBundleBytes,
 * its texts plus at most 32 MiB of files, since it arrives in memory unasked (decision 0116 point
 * 2). readBundle checks it against the form before RECEIPT (decision 0114 point 5).
 */
export function takesOffer(
  fields: readonly Field[],
  offer: { name: string; type: string; size: number },
): boolean {
  return isBundle(offer) && offer.size <= maxGroupBundleBytes(fields);
}

/**
 * Whether a problem ends a group request's collecting (decision 0108 point 3): only one that every
 * later pairing would meet too, a server from before 0074, a browser that can't connect or a page
 * that needs a reload. Any other parks the page again after BUSY_RETRY_MS.
 */
export function endsGroup(problem: keyof Messages["receive"]["problems"]): boolean {
  return problem === "oldServer" || problem === "browser" || problem === "outdated";
}
