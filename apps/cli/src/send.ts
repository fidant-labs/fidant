// `fidant send` without the menu: one plain link, sent to the first browser that
// opens it. A view of the sender in sender.ts.

import { CHECKSUM_MISMATCH, findRecipient } from "@fidant/transfer/sender-state";
import { type IdleTimer, idleTimer } from "./idle-timer.ts";
import { createSender, settled } from "./sender.ts";

export type SendOutcome = "delivered" | "declined" | "mismatch" | "failed" | "timeout";

export type SendOptions = {
  path: string;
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
  /** File bytes the recipient has taken so far, out of `size`. */
  onProgress?(sent: number, size: number): void;
  /** Milliseconds to wait while no recipient is on the link; a transfer is never cut off. */
  waitMs?: number;
  signal?: AbortSignal;
};

/** Sends the file at `path` to the first browser that opens the link. */
export async function send(options: SendOptions): Promise<SendOutcome> {
  let finish: (outcome: SendOutcome) => void = () => {};
  const finished = new Promise<SendOutcome>((resolve) => {
    finish = resolve;
  });
  let linkId = "";
  let status = "";
  let sent = -1;
  let timer: IdleTimer | undefined;
  const sender = await createSender({
    path: options.path,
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
        timer?.update(status === "waiting");
        if (status === "connecting") {
          options.log("The recipient opened the link. Connecting…");
        } else if (status === "receiving") {
          options.log(`Connected${recipient.path ? ` (${recipient.path})` : ""}. Sending…`);
        }
      }
      if (recipient.bytesSent !== sent) {
        sent = recipient.bytesSent;
        options.onProgress?.(sent, sender.file.size);
      }
      if (settled(state)) {
        finish(
          recipient.status === "delivered"
            ? "delivered"
            : recipient.status === "declined"
              ? "declined"
              : recipient.error === CHECKSUM_MISMATCH
                ? "mismatch"
                : "failed",
        );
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
  if (recipient) {
    options.onLink(recipient.url);
  } else {
    finish("failed");
  }
  try {
    return await finished;
  } finally {
    timer?.stop();
    options.signal?.removeEventListener("abort", onAbort);
    sender.close();
  }
}
