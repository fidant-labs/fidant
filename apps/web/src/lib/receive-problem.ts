import type { RefuseReason } from "@fidant/protocol";

/**
 * What the recipient shows when the peer dropped, the sender gave up on the attempt or the channel
 * never opened in time. A data channel that never opened means the browsers never reached each
 * other (for example, no direct path and no relay), so that is a failed connection, not a lost
 * one, and when the attempt had no relay (refused, down, or not named by this page) and stalled
 * (onSetupStalled in peer.ts) that is the likely reason. An attempt that resumes a kept part still
 * holds it before the file arrives again, so Try again can continue it.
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

/**
 * A busy refusal while a part is kept means the sender's page still holds the last connection, so
 * Try again can continue it. An unknown link may be a paused sender's, whose page hosts it again
 * once they are back.
 */
export function refusedProblem(
  reason: Exclude<RefuseReason, "drop" | "turn">,
  keeping: boolean,
): { s: "failed"; problem: "senderBusy" | "unknown" } | { s: "refused"; problem: "used" | "busy" } {
  if (reason === "unknown") {
    return { s: "failed", problem: reason };
  }
  return reason === "busy" && keeping
    ? { s: "failed", problem: "senderBusy" }
    : { s: "refused", problem: reason };
}

/** Which words an offline device gets in place of a problem that its own network can have caused. */
export function networkProblem(problem: string): "offline" | "receiving" | undefined {
  switch (problem) {
    case "connect":
    case "noRelay":
    case "server":
    case "lost":
    case "offline":
      return "offline";
    case "lostReceiving":
    case "offlineReceiving":
      return "receiving";
    default:
      return undefined;
  }
}
