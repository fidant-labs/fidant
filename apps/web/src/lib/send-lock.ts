// The send page's status, as App reads it. The page is the only writer of its status: it reports
// it tagged with the new send it had cleared up to, and a report from before the latest new send
// reads as idle, so starting a new send clears the status without App writing any itself.

import type { TransferStatus } from "./favicon.ts";

/** What a send page last reported: its status, and the new send it had cleared up to. */
export type SendReport = { status: TransferStatus; newSend: number };

/** A report from before the latest new send reads as idle: that send was cleared. */
export function heldStatus(report: SendReport, newSends: number): TransferStatus {
  return report.newSend === newSends ? report.status : "idle";
}
