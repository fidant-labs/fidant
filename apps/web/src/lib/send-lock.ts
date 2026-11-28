// One send at a time. While a file or a secret is on its way, the send page stays on that mode:
// both send addresses and the header's Send lead to it, and the page's File/Secret toggle is off.
// App computes the lock once from both pages' statuses and hands it to the header and the pages,
// so the rule lives here and nowhere else.

import type { TransferStatus } from "./favicon.ts";

/** The send page's two modes, named as their routes. */
export type SendMode = "send" | "secret";

/**
 * The modes whose page holds a send on its way, or undefined when neither does. "both" is reached
 * only from the dev panel: live, the lock keeps the other mode from opening while one is on its way.
 */
export type SendLock = SendMode | "both" | undefined;

export function sendLock(status: Readonly<Record<SendMode, TransferStatus>>): SendLock {
  const send = status.send === "active";
  const secret = status.secret === "active";
  return send && secret ? "both" : send ? "send" : secret ? "secret" : undefined;
}

/**
 * The mode an address of mode `mode` shows: under a lock to one mode, the other mode's address
 * leads to it. `pinned` is the mode the dev panel picked, which shows whatever the other holds.
 */
export function sendRoute(mode: SendMode, lock: SendLock, pinned?: SendMode): SendMode {
  return lock === undefined || lock === "both" || mode === pinned ? mode : lock;
}
