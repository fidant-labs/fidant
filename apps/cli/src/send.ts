// `fidant <file>` without the menu (--print-links, 0061): one plain link, sent to the first browser that
// opens it, with the file or a secret text. A view of the sender in sender.ts.

import {
  CHECKSUM_MISMATCH,
  findRecipient,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  TOO_SMALL_FOR_TEXT,
} from "@fidant/transfer/sender-state";
import { type IdleTimer, idleTimer } from "./idle-timer.ts";
import { createSender, type SenderInput, type SenderSeams } from "./sender.ts";

/**
 * `unsendable`: the connection couldn't carry a secret text in one chunk, so nothing was sent.
 * `outdated`: this command speaks an older frame version than the recipient's page;
 * `peer-outdated`: the recipient's page speaks an older one than this command.
 */
export type SendOutcome =
  | "delivered"
  | "declined"
  | "mismatch"
  | "unsendable"
  | "outdated"
  | "peer-outdated"
  | "failed"
  | "timeout";

/** The file at `path`, or a secret `text` (checked by secretProblem), and how to send it. */
export type SendOptions = SenderInput & {
  /** Like https://fidant.se. The link is built on it. */
  origin: string;
  /** The signaling server to host the link on. */
  signalingUrl: string;
  relay?: boolean;
  /** The sender's own name, shown to the recipient. */
  from?: string;
  /** Called once with the recipient's link, which carries its secret. */
  onLink(url: string): void;
  /** Status lines for a person; never file content or keys. */
  log(line: string): void;
  /** File bytes the recipient has taken so far, out of `size`. A secret text's size is its length: never show it. */
  onProgress?(sent: number, size: number): void;
  /**
   * Milliseconds to wait while nobody is on the link or the recipient has yet to press
   * Download, starting over once the file is offered; a download under way is never cut off.
   */
  waitMs?: number;
  signal?: AbortSignal;
  /** For tests: the sender's seams (sender.ts). */
  sender?: SenderSeams;
};

/** How a recipient's transfer ended, or undefined while it can still change. */
export function outcomeOf(recipient: Recipient): SendOutcome | undefined {
  switch (recipient.status) {
    case "delivered":
      return "delivered";
    case "declined":
      return "declined";
    case "failed":
      switch (recipient.error) {
        case CHECKSUM_MISMATCH:
          return "mismatch";
        case TOO_SMALL_FOR_TEXT:
          return "unsendable";
        case SENDER_OUTDATED:
          return "outdated";
        case RECIPIENT_OUTDATED:
          return "peer-outdated";
        default:
          return "failed";
      }
    default:
      return undefined;
  }
}

/** Sends the file at `path`, or the secret `text`, to the first browser that opens the link. */
export async function send(options: SendOptions): Promise<SendOutcome> {
  let finish: (outcome: SendOutcome) => void = () => {};
  const finished = new Promise<SendOutcome>((resolve) => {
    finish = resolve;
  });
  let linkId = "";
  let status = "";
  let sent = -1;
  let timer: IdleTimer | undefined;
  const input: SenderInput =
    options.text !== undefined ? { text: options.text } : { path: options.path };
  const sender = await createSender({
    ...options.sender,
    ...input,
    origin: options.origin,
    signalingUrl: options.signalingUrl,
    relay: options.relay ?? false,
    ...(options.from && { from: options.from }),
    log: options.log,
    onChange(state) {
      const recipient = findRecipient(state, linkId);
      if (!recipient) {
        return;
      }
      if (recipient.status !== status) {
        status = recipient.status;
        // Idle while nobody is on the link or the recipient has yet to press Download. Every
        // change of status stops the window first, so an idle status gets a full new one,
        // also right after another idle status (offered back to waiting).
        timer?.update(false);
        timer?.update(status === "waiting" || status === "offered");
        if (status === "connecting") {
          options.log("The recipient opened the link. Connecting…");
        } else if (status === "receiving") {
          options.log(`Connected${recipient.path ? ` (${recipient.path})` : ""}. Sending…`);
        }
      }
      // Only forward: a drop puts bytesSent back to 0, and the new attempt continues from the
      // offset the recipient kept, which can be behind what this run already reported.
      if (recipient.bytesSent > sent) {
        sent = recipient.bytesSent;
        options.onProgress?.(sent, sender.file.size);
      }
      const outcome = outcomeOf(recipient);
      if (outcome) {
        finish(outcome);
      }
    },
  });
  linkId = sender.add("") ?? "";
  const recipient = findRecipient(sender.state(), linkId);
  if (options.waitMs !== undefined) {
    timer = idleTimer(options.waitMs, () => finish("timeout"));
  }
  const onAbort = () => finish("failed");
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) {
    // Aborted while the sender started: no listener fires for an abort that came before it.
    finish("failed");
  } else if (recipient) {
    options.onLink(recipient.url);
  } else {
    finish("failed");
  }
  try {
    return await finished;
  } finally {
    timer?.stop();
    options.signal?.removeEventListener("abort", onAbort);
    // Returns only once the socket's close frame is out, or the cap ran out, so a caller that
    // exits after it doesn't leave the server a 1006.
    await sender.close();
  }
}
