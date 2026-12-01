// One send at a time. While a page holds a file or a secret, on its way or delivered and not yet
// cleared, the send page stays on that mode: both send addresses and the header's Send lead to it,
// and the page's File/Secret toggle is off. Removing everyone, or starting a new send once every
// link has delivered, clears the page and ends the lock.
// App computes the lock once from both pages' statuses and hands it to the header and the pages,
// so the rule lives here and nowhere else. Each page is the only writer of its status: it reports
// it tagged with the new send it had cleared up to, and a report from before the latest new send
// reads as idle, so starting a new send ends the lock without App writing any status itself.

import type { TransferStatus } from "./favicon.ts";

/** The send page's two modes, named as their routes. */
export type SendMode = "send" | "secret";

/**
 * The modes whose page holds a send, on its way or delivered and not yet cleared, or undefined when
 * neither does. "both" is reached only from the dev panel: live, the lock keeps the other mode from
 * opening while one holds a send.
 */
export type SendLock = SendMode | "both" | undefined;

export function sendLock(status: Readonly<Record<SendMode, TransferStatus>>): SendLock {
  const send = status.send !== "idle";
  const secret = status.secret !== "idle";
  return send && secret ? "both" : send ? "send" : secret ? "secret" : undefined;
}

/** What a send page last reported: its status, and the new send it had cleared up to. */
export type SendReport = { status: TransferStatus; newSend: number };

/** A report from before the latest new send reads as idle: that send was cleared. */
export function heldStatus(report: SendReport, newSends: number): TransferStatus {
  return report.newSend === newSends ? report.status : "idle";
}

/**
 * The mode an address of mode `mode` shows: under a lock to one mode, the other mode's address
 * leads to it. `pinned` is the mode the dev panel picked, which shows whatever the other holds.
 */
export function sendRoute(mode: SendMode, lock: SendLock, pinned?: SendMode): SendMode {
  return lock === undefined || lock === "both" || mode === pinned ? mode : lock;
}
