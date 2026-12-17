// Where a send stopped on its way, for the step bar on the send and submit pages' cards. Apart from
// LinkSteps, so the receive and request pages' chunks don't take sender-state's code with it.

import {
  CHECKSUM_MISMATCH,
  INTERRUPTED,
  type Recipient,
  type RecipientStatus,
  TOO_SLOW,
} from "@fidant/transfer/sender-state";
import type { LinkStep } from "../components/LinkSteps.tsx";

/** A declined link stopped at opened; an interrupted, damaged or too slow one at receiving. */
export function stoppedAt(
  status: RecipientStatus,
  error: Recipient["error"],
): LinkStep | undefined {
  if (status === "declined") {
    return "opened";
  }
  return error === INTERRUPTED || error === CHECKSUM_MISMATCH || error === TOO_SLOW
    ? "receiving"
    : undefined;
}
