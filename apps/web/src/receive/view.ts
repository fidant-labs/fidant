// The receive page's view, which its page component and its steps share, and the classes that more
// than one step uses.

import type { CodeResult } from "@fidant/protocol";
import type { BundleItem } from "@fidant/transfer/bundle";
import type { FileOffer } from "@fidant/transfer/receive-file";
import type { Messages } from "../i18n/site-en.ts";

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
      /** A sent bundle's files without a blob went into the folder the recipient picked. */
      folder?: true;
    }
  /** `bundle`: a sent bundle declined before its list of items said whether it was a file or a secret. */
  | { s: "declined"; bundle?: true }
  | { s: "failed"; problem: ProblemKey; text?: boolean; bundle?: true };

/**
 * A received bundle's item; a sent bundle's file saved by the browser has no blob. `saved`: its
 * Download was pressed.
 */
export type DoneItem = Omit<BundleItem, "blob"> & { blob?: Blob; saved?: true };

export const caption = "text-[0.9rem] text-muted-foreground";
/** The sender's name above the heading, styled as the send page's step label. */
export const fromLabel = "m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground wrap-anywhere";
/** The box the file sits in, as on the send page. */
export const fileBox = "my-6 rounded-2xl border-2 border-border bg-card p-4";
/**
 * The part of the file's box that changes from step to step: the buttons, the progress, the check.
 * Tall enough for each of them, so the box keeps its height and nothing below it moves.
 */
export const stage = "flex min-h-24 flex-col justify-center sm:min-h-20";

/** The level of a step's heading: h1, or h2 on a request, under the Request a file page's h1. */
export type HeadingTag = "h1" | "h2";
/** Each level's classes: an h2 is a line of the request's card (FID-775). */
export const headingClass: Record<HeadingTag, string> = {
  h1: "",
  h2: "mt-3 mb-0 text-[1.05rem] font-semibold wrap-anywhere",
};
