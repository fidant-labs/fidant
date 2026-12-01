// Draws the menu as lines of text, with no terminal: menu.ts writes them out.

import type { Recipient, SenderState } from "../../web/src/lib/sender-state.ts";
import { MAX_NAME, type MenuState, setupRows } from "./menu-state.ts";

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

export function formatBytes(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return unit === 0 ? `${bytes} B` : `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

function bar(fraction: number, width = 20): string {
  const full = Math.round(Math.min(1, Math.max(0, fraction)) * width);
  return `${"█".repeat(full)}${"░".repeat(width - full)}`;
}

function pad(text: string, width: number): string {
  const length = [...text].length;
  return length >= width ? text : text + " ".repeat(width - length);
}

const PATHS: Record<string, string> = { direct: "direct", stun: "direct", relay: "relayed" };

/** One recipient's state in words, with a bar while the file is on its way. */
export function recipientStatus(
  recipient: Recipient,
  size: number,
  speed: number | undefined,
  style: Style,
  relay: boolean,
): string {
  const path = recipient.path ? `, ${PATHS[recipient.path] ?? recipient.path}` : "";
  switch (recipient.status) {
    case "waiting":
      if (recipient.noRelay || recipient.stalled) {
        return style.red(
          relay
            ? "couldn't connect; waiting for them to try again"
            : "no direct route, and the relay is off",
        );
      }
      return style.dim("waiting for them to open the link");
    case "connecting":
      return recipient.stalled
        ? relay
          ? "connecting through the relay…"
          : style.red("no direct route, and the relay is off")
        : "connecting…";
    case "checking":
      return "checking…";
    case "offered":
      return `connected${path}, waiting for them to accept`;
    case "receiving": {
      const fraction = size === 0 ? 1 : recipient.bytesSent / size;
      const rate = speed ? `  ${formatBytes(speed)}/s` : "";
      return `${bar(fraction)} ${Math.floor(fraction * 100)}%${rate}${style.dim(path ? `  (${path.slice(2)})` : "")}`;
    }
    case "delivered":
      return style.green(`delivered ✓${path ? ` (${path.slice(2)})` : ""}`);
    case "declined":
      return style.red("declined");
    case "failed":
      return style.red(recipient.error ?? "failed");
  }
}

export type ViewInput = {
  menu: MenuState;
  file: { name: string; size: number };
  /** The sender's recipients, once sending started. */
  sender?: SenderState;
  /** Bytes per second per link ID, while sending. */
  speeds?: ReadonlyMap<string, number>;
  /** The latest status lines from the sender. */
  messages?: readonly string[];
  style: Style;
};

function cursorLine(selected: boolean, text: string, style: Style): string {
  return selected ? style.bold(`› ${text}`) : `  ${text}`;
}

export function render(input: ViewInput): string[] {
  const { menu, file, style } = input;
  const lines = ["", `  ${style.bold(file.name)}  ${style.dim(formatBytes(file.size))}`, ""];
  const editLine = () =>
    `  ${style.bold("Name:")} ${menu.editing ?? ""}${style.inverse(" ")}  ${style.dim(`(Enter adds, Esc cancels, up to ${MAX_NAME} characters)`)}`;

  if (menu.phase === "setup") {
    const rows = setupRows(menu);
    const relay = menu.relay ? "(•) Use our relay if needed" : "( ) Direct only";
    lines.push(cursorLine(menu.cursor === 0, `Relay       ${relay}`, style));
    lines.push("");
    lines.push(`  ${style.dim("Recipients")}`);
    if (menu.names.length === 0) {
      lines.push(`    ${style.dim("none yet")}`);
    }
    menu.names.forEach((name, i) => {
      lines.push(cursorLine(menu.cursor === i + 1, `  ${name}`, style));
    });
    lines.push(
      menu.editing === undefined
        ? cursorLine(menu.cursor === rows - 2, "  + Add recipient", style)
        : editLine(),
    );
    lines.push("");
    lines.push(cursorLine(menu.cursor === rows - 1, style.inverse(" Start sending "), style));
    lines.push("");
    lines.push(`  ${style.dim("↑↓ move · Enter choose · a add · d remove · q quit")}`);
  } else {
    const recipients = input.sender?.recipients ?? [];
    const width =
      Math.min(MAX_NAME, Math.max(10, ...recipients.map((r) => [...r.name].length))) + 2;
    lines.push(`  ${style.dim(menu.relay ? "Relay allowed if needed" : "Direct only")}`);
    lines.push("");
    recipients.forEach((recipient, i) => {
      const status = recipientStatus(
        recipient,
        file.size,
        input.speeds?.get(recipient.linkId),
        style,
        menu.relay,
      );
      lines.push(cursorLine(menu.cursor === i, `${pad(recipient.name, width)}${status}`, style));
      if (menu.shown === recipient.linkId) {
        lines.push(`      ${recipient.url}`);
        lines.push(`      ${style.dim("This link holds the key to the file. s hides it.")}`);
      }
    });
    lines.push(
      menu.editing === undefined
        ? cursorLine(menu.cursor === recipients.length, "+ Add recipient", style)
        : editLine(),
    );
    const done = recipients.filter((r) => r.status === "delivered").length;
    lines.push("");
    lines.push(`  ${done} of ${recipients.length} delivered`);
    lines.push("");
    lines.push(`  ${style.dim("↑↓ move · c copy link · s show link · a add · d remove · q quit")}`);
  }
  if (menu.notice) {
    lines.push("", `  ${menu.notice}`);
  }
  for (const message of input.messages ?? []) {
    lines.push(`  ${style.dim(message)}`);
  }
  return lines;
}
