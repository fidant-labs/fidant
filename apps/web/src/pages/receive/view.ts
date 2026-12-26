// The receive page's view, which its page component and its steps share.

import type { CodeResult } from "@fidant/protocol";
import type { BundleItem } from "@fidant/transfer/bundle";
import type { FileOffer } from "@fidant/transfer/receive-file";
import type { Messages } from "../../i18n/site-en.ts";
import type { TransferText } from "../../i18n/site-transfer-en.ts";

/** Which problem to show. Text comes from the dictionary at render time, so a language switch re-renders it. */
export type ProblemKey = keyof Messages["receive"]["problems"];

/** `bundle`: a file or a secret sent as a bundle, offered before its list of items arrives (decision 0111). */
export type Offer = FileOffer & { text: boolean; bundle?: true };

export type View =
  | { s: "connecting"; asking?: true; waiting?: true }
  | { s: "verify"; to: string; asked: boolean; sending: boolean; result: CodeResult | undefined }
  | { s: "check"; number: string | undefined; said?: boolean }
  | { s: "refused"; problem: ProblemKey; text?: boolean; bundle?: true }
  | { s: "offer"; offer: Offer }
  | { s: "receiving"; offer: Offer; bytes: number; left?: number | undefined }
  /**
   * After Receive, a sent bundle's file waits for the save dialog, or its files for the folder
   * picker (`folder`): its activation lapsed, or the recipient closed it. `file`: the one file's
   * name, when it came with a secret and the offer is still the bundle's.
   */
  | { s: "save"; offer: Offer; folder?: true; file?: string }
  | {
      s: "done";
      offer: Offer;
      blob: Blob | undefined;
      sha256: string;
      /** A bundle's items, each under its field's label (decision 0109), or a sent bundle's, unlabelled. */
      items?: DoneItem[];
      /** A lone file's name on disk, when it isn't the sender's. */
      savedAs?: string | undefined;
      /** A sent bundle's files without a blob went into the folder the recipient picked. */
      folder?: true;
    }
  | { s: "declined" }
  | { s: "failed"; problem: ProblemKey; text?: boolean; bundle?: true };

/**
 * A received bundle's item; a sent bundle's file saved by the browser has no blob. `saved`: its
 * Download was pressed. `savedAs`: its name on disk, when it isn't the sender's.
 */
export type DoneItem = Omit<BundleItem, "blob"> & {
  blob?: Blob;
  saved?: true;
  savedAs?: string | undefined;
};

/** How many secrets arrived, or 0 when a file did too: nothing was downloaded then. */
export const secretsAlone = ({ offer, items }: Extract<View, { s: "done" }>): number =>
  offer.text ? 1 : items?.every((item) => item.kind === "text") ? items.length : 0;

/** What the page says once all is in: the heading's hidden status, the bar and the notification. */
export function doneTitle(t: TransferText, view: Extract<View, { s: "done" }>): string {
  const secrets = secretsAlone(view);
  if (secrets > 0 && view.items?.some((item) => item.label)) {
    return t.receive.bundle.answersTitle;
  }
  return secrets > 0 ? t.secret.doneTitle(secrets) : t.receive.doneTitle;
}

/** The level of a step's heading: h1, or h2 on a request, under the Request a file page's h1. */
export type HeadingTag = "h1" | "h2";
