// What the line under a request card's fingerprint field says of the sender it was compared with.

import type { FingerprintResult } from "@fidant/transfer/request-pin";
import type { RequestReport } from "../../lib/request-activity.ts";

/** Whether the page is connected to the sender whose key it compares, once its receive page reports `report`. */
export const connectedAfter = (report: RequestReport, was: boolean): boolean =>
  report.type === "paired" || (was && report.type !== "over" && report.type !== "waiting");

/** Which text to show: a verdict on a sender who is gone is in the past. */
export const fingerprintLine = (result: FingerprintResult, connected: boolean) =>
  connected || (result !== "match" && result !== "no-match")
    ? result
    : result === "match"
      ? "matched"
      : "didnt-match";
