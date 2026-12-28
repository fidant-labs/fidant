// The receive page's view, which its page component and its steps share.

import type { CodeResult } from "@fidant/protocol";
import type { BundleItem } from "@fidant/transfer/bundle";
import type { FileOffer } from "@fidant/transfer/receive-file";
import type { NumberCheck } from "@fidant/transfer/request-pin";
import type { Messages } from "../../i18n/site-en.ts";
import type { TransferText } from "../../i18n/site-transfer-en.ts";
import { share } from "../../lib/format.ts";
import { keepOpen } from "../../lib/keep-open.ts";
import type { TraceLog } from "../../lib/trace-log.ts";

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
      /** The connection was lost before RECEIPT went out, so the sender wasn't told (decision 0223). */
      untold?: true;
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

/** A lone secret that arrived but that the browser can't read. Once RECEIPT went out its link is spent, so there is no Try again. */
export const unreadableView = (untold: true | undefined): View => ({
  s: untold ? "failed" : "refused",
  problem: "save",
  text: true,
});

/** How many secrets arrived, or 0 when a file did too: nothing was downloaded then. */
export const secretsAlone = ({ offer, items }: Extract<View, { s: "done" }>): number =>
  offer.text ? 1 : items?.every((item) => item.kind === "text") ? items.length : 0;

/** What the page says once all is in: the heading's hidden status, the bar and the notification. */
export function doneTitle(
  t: TransferText,
  view: Extract<View, { s: "done" }>,
  held = false,
): string {
  if (holdsBack({ view, held })) {
    return t.request.bar.held;
  }
  if (holdsUnsaved(view)) {
    return t.receive.unsavedTitle;
  }
  const secrets = secretsAlone(view);
  if (secrets > 0 && view.items?.some((item) => item.label)) {
    return t.receive.bundle.answersTitle;
  }
  return secrets > 0 ? t.secret.doneTitle(secrets) : t.receive.doneTitle;
}

/** How many files that arrived are only in this page's memory, and were never downloaded. */
export const unsavedFiles = (view: View): number =>
  view.s === "done"
    ? (view.items ?? []).filter((item) => item.kind === "file" && item.blob && !item.saved).length
    : 0;

/** Whether the page holds back a reply: an offer, a save, a text, or a file that may not be saved. `held` is `holdFile`. */
export const holdsBack = ({ view, held }: Pick<LinkPage, "view" | "held">): boolean =>
  held &&
  (view.s === "offer" ||
    view.s === "save" ||
    (view.s === "done" &&
      (view.blob !== undefined || view.items?.some(({ blob, saved }) => blob && !saved) === true)));

/** Whether a file of what arrived may be on the disk: in the place the person chose, or downloaded. */
export const savedFile = (view: View): boolean =>
  view.s === "done" &&
  (view.items
    ? view.items.some((item) => item.kind === "file" && (!item.blob || item.saved))
    : !view.offer.text);

export const holdsUnsaved = (view: View): boolean => unsavedFiles(view) > 0;

/** Whether a file that arrived is still to save. Once it is in, no number can release what one that differed holds (`check`), while a wrong fingerprint can still be corrected. */
export const canStillSave = (view: View, check: NumberCheck | undefined): boolean =>
  check?.lastCheck !== "differed" && holdsUnsaved(view);

/**
 * Whether closing the tab now would lose something. A request page (`request`) waits for its
 * sender too, and its link stops working once the tab goes (decisions 0121 point 6 and 0243).
 */
export const losesOnLeave = (view: View, request: boolean, check?: NumberCheck): boolean =>
  view.s === "receiving" ||
  view.s === "save" ||
  canStillSave(view, check) ||
  (request && (view.s === "connecting" || view.s === "check" || view.s === "offer"));

/** What the bottom bar says of a view. `waiting`: the recipient waits for the sender or for the file, so Notify me is worth offering. `held`: Receive and Download are off (`holdFile`). */
export function barOf(t: TransferText, view: View, held = false) {
  const { bar } = t.receive;
  const secret = "offer" in view ? view.offer.text : "text" in view ? view.text === true : false;
  const words = secret ? t.secret : t.receive;
  const stayOpen = keepOpen(t);
  const holds = holdsBack({ view, held });
  const done = view.s === "done" && !holds && !holdsUnsaved(view);
  const waiting =
    view.s === "connecting" || view.s === "receiving" || (view.s === "check" && view.said === true);
  const [main, sub] = ((): [string, string | undefined] => {
    if (holds) {
      return [t.request.bar.held, undefined];
    }
    switch (view.s) {
      case "connecting":
        return [view.waiting ? bar.waiting : bar.connecting, stayOpen];
      case "verify":
        return [bar.verify, stayOpen];
      case "check":
        return [view.said ? bar.checkWaiting : bar.check, stayOpen];
      case "offer":
        return [bar.offer, undefined];
      case "save":
        return [bar.save, stayOpen];
      case "receiving":
        return [words.receivingTitle, stayOpen];
      case "done":
        return [
          doneTitle(t, view),
          holdsUnsaved(view) ? bar.unsaved(unsavedFiles(view)) : bar.checked,
        ];
      case "declined":
        return [t.receive.sent.declinedTitle, undefined];
      case "refused":
      case "failed":
        return [bar.stopped, undefined];
    }
  })();
  const progress = holds
    ? 0
    : view.s === "done"
      ? 1
      : view.s === "receiving"
        ? share(view.bytes, view.offer.size)
        : 0;
  return { main, sub, done, waiting, progress };
}

/** What a receive page on the request page tells its bottom bar. `held`: a reply it has or gets is held back (`holdFile`). */
export type LinkPage = { view: View; traces: TraceLog; held: boolean };

/** The level of a step's heading: h1, or h2 on a request, under the Request a file page's h1. */
export type HeadingTag = "h1" | "h2";
