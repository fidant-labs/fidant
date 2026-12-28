import { arrivalNote, type Recipient } from "@fidant/transfer/sender-state";
import type { Messages } from "../../i18n/site-en.ts";

/** The bar's count of the links that delivered, and of those that may have though no receipt came (decision 0244). */
export function countText({ send }: Messages, recipients: readonly Recipient[]): string {
  const delivered = recipients.filter((r) => r.status === "delivered").length;
  const maybe = recipients.filter(arrivalNote).length;
  return `${send.sendingBar(delivered, recipients.length)}${maybe > 0 ? send.maybeArrived(maybe) : ""}`;
}
