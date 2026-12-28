// Draws the menu as lines of text, with no terminal: menu.ts writes them out. For a secret
// text it shows neither the text nor its length: no size in the header, and no speed, also
// when the secret goes with files. Several items are a "transfer": the header lists each file,
// then each secret, numbered when there are several. A link that
// asks to allow our relay reads "no direct route" and, on its row only, says that r allows it.
// A link with its safety number open shows the number on its row only, with y and n until the
// sender answers; the summary after the menu (recipientStatus) never shows it.

import { MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import {
  arrivalNote,
  CHECK_EXPIRED,
  CHECK_LIMIT,
  CHECKSUM_MISMATCH,
  checkNote,
  FILE_LOST,
  INTERRUPTED,
  RECIPIENT_OUTDATED,
  type Recipient,
  SENDER_OUTDATED,
  type SenderState,
  TOO_SMALL_FOR_TEXT,
  wentStraight,
} from "@fidant/transfer/sender-state";
import { FROM_ROW, MAX_NAME, type MenuState, setupRows } from "./menu-state.ts";
import { printable } from "./printable.ts";
import {
  formatBytes,
  RECIPIENT_OUTDATED_WORDS,
  secretNames,
  senderOutdatedWords,
} from "./send-words.ts";

export type Style = {
  bold(text: string): string;
  dim(text: string): string;
  green(text: string): string;
  red(text: string): string;
  inverse(text: string): string;
};

const ESC = "\x1b[";
export const ansi: Style = {
  bold: (t) => `${ESC}1m${t}${ESC}22m`,
  dim: (t) => `${ESC}2m${t}${ESC}22m`,
  green: (t) => `${ESC}32m${t}${ESC}39m`,
  red: (t) => `${ESC}31m${t}${ESC}39m`,
  inverse: (t) => `${ESC}7m${t}${ESC}27m`,
};
export const plain: Style = {
  bold: (t) => t,
  dim: (t) => t,
  green: (t) => t,
  red: (t) => t,
  inverse: (t) => t,
};

function bar(fraction: number, width = 20): string {
  const full = Math.round(Math.min(1, Math.max(0, fraction)) * width);
  return `${"█".repeat(full)}${"░".repeat(width - full)}`;
}

function pad(text: string, width: number): string {
  const length = [...text].length;
  return length >= width ? text : text + " ".repeat(width - length);
}

const PATHS: Record<string, string> = { direct: "direct", stun: "direct", relay: "relayed" };

/** What is sent: a file, a secret text, or several items. */
export type What = "file" | "secret" | "transfer";

// The reducer words its errors for the send page; this is the CLI's wording. `upgrade`
// is install.ts's upgradeHow for how this copy was installed.
const errors = (what: What, upgrade: string): Record<string, string> => ({
  [INTERRUPTED]: `the connection ended while the ${what} was on its way`,
  [CHECKSUM_MISMATCH]: "their checksum did not match",
  [TOO_SMALL_FOR_TEXT]:
    "the secret wasn't sent this time: its length would have shown on this connection",
  [CHECK_LIMIT]: "the check failed too many times, so this link no longer works",
  [CHECK_EXPIRED]: "the safety number wasn't confirmed in time",
  [SENDER_OUTDATED]: senderOutdatedWords(upgrade),
  [RECIPIENT_OUTDATED]: RECIPIENT_OUTDATED_WORDS,
  [FILE_LOST]: "a file can't be read any more, so this link no longer works",
});
/** Under a recipient whose safety number differed, until one matches (decision 0242). */
const MISMATCHED = [
  "The safety number was marked as different.",
  "A digit may have been misheard, or someone may have been in between.",
];
/** The same once a check's connection ended first: an ordinary drop looks alike, so no warning. */
const CUT_OFF = "An earlier connection ended before the safety number was confirmed.";

/** What outlasts a recipient's later tries, under their row and in the summary: a warning, then one plain line. */
export function noteLines(recipient: Recipient, style: Style): string[] {
  const check = checkNote(recipient);
  const arrival = arrivalNote(recipient);
  return [
    ...(check === "differed" ? MISMATCHED.map(style.red) : check === "cut" ? [CUT_OFF] : []),
    ...(arrival
      ? [
          `${arrival === "now" ? "What you sent" : "An earlier try"} may have arrived. Ask ${printable(recipient.name)} before you send it again.`,
        ]
      : []),
  ];
}

/**
 * One recipient's state in words, with a bar while the file is on its way. `upgrade` says how
 * to upgrade this CLI (install.ts's upgradeHow).
 */
export function recipientStatus(
  recipient: Recipient,
  size: number,
  speed: number | undefined,
  style: Style,
  relay: boolean,
  what: What,
  upgrade: string,
  // A secret in the send, alone or with files: any bar, percentage or speed would show its length.
  hasSecret = what === "secret",
): string {
  const words = errors(what, upgrade);
  const path = recipient.path ? `, ${PATHS[recipient.path] ?? recipient.path}` : "";
  switch (recipient.status) {
    case "waiting":
      // The sender is asked to allow our relay for this link (decision 0036); render() adds the key.
      if (recipient.ask !== undefined) {
        return style.red("no direct route");
      }
      // It may have arrived, which the line under the row says, so nothing may be wrong: not in red.
      if (recipient.error === INTERRUPTED && arrivalNote(recipient)) {
        const atEnd = arrivalNote(recipient) === "now" ? " at the end" : "";
        return style.dim(`interrupted${atEnd}; the link still works`);
      }
      // A drop or a failed check puts the recipient back to waiting with the
      // reason in `error`; the link still works, so say both.
      if (recipient.error && words[recipient.error]) {
        return style.red(`${words[recipient.error]}; waiting for them to try again`);
      }
      if (recipient.noRelay || recipient.stalled) {
        return style.red(
          relay
            ? "couldn't connect; waiting for them to try again"
            : "no direct route, and our relay isn't available",
        );
      }
      if (recipient.badLink) {
        return style.red("part of the link they used is wrong; send it again");
      }
      if (recipient.noConnect) {
        return style.red("couldn't connect; waiting for them to try again");
      }
      // A stall granted the relay, or the sender allowed it when asked: their page joins again.
      if (recipient.relay) {
        return style.dim("no direct route; waiting for them to connect through the relay");
      }
      return style.dim(
        `waiting for them to open the link${checkNote(recipient) || arrivalNote(recipient) ? " again" : ""}`,
      );
    case "connecting":
      // An attempt with the relay's servers exists only after a stall granted it.
      if (recipient.turn) {
        return "connecting through the relay…";
      }
      return recipient.stalled
        ? style.red(
            relay
              ? "no direct route, and the relay is down"
              : "no direct route, and our relay isn't available",
          )
        : "connecting…";
    case "checking":
      return "checking…";
    case "offered":
      return `connected${path}, waiting for them to accept`;
    case "receiving": {
      if (hasSecret) {
        return `sending…${style.dim(path ? `  (${path.slice(2)})` : "")}`;
      }
      // The bundle (header + item) is sent, so bytesSent can pass the item's size.
      const fraction = size === 0 ? 1 : Math.min(1, recipient.bytesSent / size);
      const rate = speed ? `  ${formatBytes(speed)}/s` : "";
      return `${bar(fraction)} ${Math.floor(fraction * 100)}%${rate}${style.dim(path ? `  (${path.slice(2)})` : "")}`;
    }
    case "delivered":
      return style.green(
        wentStraight(recipient)
          ? "delivered ✓ straight to their device, not through our relay"
          : `delivered ✓${path ? ` (${path.slice(2)})` : ""}`,
      );
    case "declined":
      return style.red("declined");
    case "failed":
      return style.red(recipient.error ? (words[recipient.error] ?? "failed") : "failed");
  }
}

export type ViewInput = {
  menu: MenuState;
  /**
   * What is sent, `size` its total, with `secrets` secret texts in it, whose names and sizes are
   * never shown. `files` lists each file of a send of several items.
   */
  file: {
    name: string;
    size: number;
    secrets?: number;
    files?: readonly { name: string; size: number }[];
  };
  /** The sender's recipients, once sending started. */
  sender?: SenderState;
  /** Bytes per second per link ID, while sending. */
  speeds?: ReadonlyMap<string, number>;
  /** The latest status lines from the sender. */
  messages?: readonly string[];
  style: Style;
  /** How to upgrade this CLI, from install.ts's upgradeHow. */
  upgrade: string;
  /** Whether s opens the share menu (share-menu.ts), which the footer then names. */
  share?: boolean;
  /** Whether every link has the safety number on, which the header then says. */
  check?: boolean;
  /**
   * The safety number per link ID while its check is open, and whether the sender said it
   * matches. Shown only on a row that is "checking".
   */
  checks?: ReadonlyMap<string, { number: string; said: boolean }>;
};

function cursorLine(selected: boolean, text: string, style: Style): string {
  return selected ? style.bold(`› ${text}`) : `  ${text}`;
}

export function render(input: ViewInput): string[] {
  const { menu, file, style } = input;
  const secrets = file.secrets ?? 0;
  const what: What = file.files ? "transfer" : secrets > 0 ? "secret" : "file";
  const shownFile = (f: { name: string; size: number }) =>
    `  ${style.bold(printable(f.name))}  ${style.dim(formatBytes(f.size))}`;
  const lines = [
    `  ${style.bold("fidant")}`,
    ...(file.files ?? (secrets > 0 ? [] : [file])).map(shownFile),
    ...secretNames(secrets).map((name) => `  ${style.bold(name)}`),
    "",
  ];
  const editLine = () =>
    `  ${style.bold("Name:")} ${menu.editing ?? ""}${style.inverse(" ")}  ${style.dim(`(Enter adds, Esc cancels, up to ${MAX_NAME} characters)`)}`;
  // The sender's own name as each recipient will see it, unverified.
  const from = menu.from ? printable(menu.from) : style.dim("none");

  if (menu.phase === "setup") {
    const rows = setupRows(menu);
    const relay = menu.relay
      ? "(•) Use our relay if needed"
      : "( ) Ask when a link can't connect directly";
    lines.push(cursorLine(menu.cursor === 0, `Relay       ${relay}`, style));
    lines.push(
      menu.field === "from" && menu.editing !== undefined
        ? `  ${style.bold("From:")} ${printable(menu.editing)}${style.inverse(" ")}  ${style.dim(`(Enter saves, Esc cancels, up to ${MAX_FROM_LENGTH} characters)`)}`
        : cursorLine(menu.cursor === FROM_ROW, `From        ${from}`, style),
    );
    lines.push("");
    lines.push(`  ${style.dim("Recipients")}`);
    if (menu.names.length === 0) {
      lines.push(`    ${style.dim("none yet")}`);
    }
    menu.names.forEach((name, i) => {
      lines.push(cursorLine(menu.cursor === i + FROM_ROW + 1, `  ${printable(name)}`, style));
    });
    lines.push(
      menu.editing === undefined || menu.field === "from"
        ? cursorLine(menu.cursor === rows - 2, "  + Add recipient", style)
        : editLine(),
    );
    lines.push("");
    lines.push(cursorLine(menu.cursor === rows - 1, style.inverse(" Start sending "), style));
    lines.push("");
    lines.push(`  ${style.dim("↑↓ move · Enter choose · a/+ add · d remove · q quit")}`);
  } else {
    const recipients = input.sender?.recipients ?? [];
    const width =
      Math.min(MAX_NAME, Math.max(10, ...recipients.map((r) => [...r.name].length))) + 2;
    lines.push(
      `  ${style.dim(menu.relay ? "Relay allowed if needed" : "Our relay: asked per link")}`,
    );
    if (input.check) {
      lines.push(`  ${style.dim("Safety number on every link")}`);
    }
    lines.push(`  ${style.dim("From")}  ${from}`);
    lines.push("");
    // A number shows only while its row is checking, so a stale one never does.
    const checkOf = (r: Recipient) =>
      r.status === "checking" ? input.checks?.get(r.linkId) : undefined;
    recipients.forEach((recipient, i) => {
      const check = checkOf(recipient);
      const status = check
        ? check.said
          ? "waiting for them to confirm"
          : `safety number ${style.bold(check.number)}${style.dim(" · y matches · n differs")}`
        : recipientStatus(
            recipient,
            file.size,
            secrets > 0 ? undefined : input.speeds?.get(recipient.linkId),
            style,
            menu.relay,
            what,
            input.upgrade,
            secrets > 0,
          );
      const ask = recipient.ask !== undefined ? style.dim(" · r allows our relay") : "";
      lines.push(
        cursorLine(
          menu.cursor === i,
          `${pad(printable(recipient.name), width)}${status}${ask}`,
          style,
        ),
      );
      lines.push(...noteLines(recipient, style).map((line) => `      ${line}`));
      if (menu.shown === recipient.linkId) {
        lines.push(`      ${recipient.url}`);
        lines.push(`      ${style.dim(`This link holds the key to the ${what}. v hides it.`)}`);
      }
    });
    lines.push(
      menu.editing === undefined
        ? cursorLine(menu.cursor === recipients.length, "+ Add recipient", style)
        : editLine(),
    );
    const done = recipients.filter((r) => r.status === "delivered").length;
    lines.push("");
    const maybe = recipients.filter(arrivalNote).length;
    lines.push(
      `  ${done} of ${recipients.length} delivered${maybe ? `, ${maybe} may have arrived` : ""}`,
    );
    lines.push("");
    const allow = recipients.some((r) => r.ask !== undefined) ? " · r allow relay" : "";
    const share = input.share ? " · s share" : "";
    const confirm = recipients.some((r) => checkOf(r)?.said === false)
      ? " · y/n safety number"
      : "";
    lines.push(
      `  ${style.dim(`↑↓ move · c copy link · v view link${share}${allow}${confirm} · a/+ add · d remove · q quit`)}`,
    );
  }
  if (menu.notice) {
    lines.push("", `  ${printable(menu.notice)}`);
  }
  for (const message of input.messages ?? []) {
    lines.push(`  ${style.dim(printable(message))}`);
  }
  return lines;
}
