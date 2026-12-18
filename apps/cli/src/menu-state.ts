// The menu's state and keys, with no terminal: keys go in, a new state and the
// commands for the sender come out (menu.ts runs them).
//
// Setup:   the relay choice, the sender's own name ("From"), the recipients,
//          "+ Add recipient", "Start sending".
// Sending: one row per recipient, then "+ Add recipient". The selected row's
//          link can be copied (c), viewed (v) or, on macOS, shared through the
//          system's share menu (s, FID-538); d removes the recipient, after
//          asking once while their transfer is in progress; r allows our relay
//          for that one link while it asks, having found no direct route; y or n
//          says whether its safety number matches while it shows one unanswered. The
//          name is shown but fixed: one name for the run, as on the send page,
//          which fixes it at the first recipient.
// In both, a or + opens a new recipient's name (0061); while a name is typed, + is
// part of it. Of the keys, only q and ctrl-c quit, outside a name being typed. Esc cancels the line being typed, a shown link, an
// ask to quit or remove, and the notice.

import { MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import { hasUnprintable } from "./printable.ts";
import { fromProblem } from "./sender-name.ts";

export type Key =
  "up" | "down" | "enter" | "space" | "backspace" | "escape" | "ctrl-c" | { char: string };

/** Longest name a recipient may get here, which is only shown to the sender. */
export const MAX_NAME = 40;

/** An item's META fields, which the sender's name must fit beside. */
type FileMeta = { readonly name: string; readonly type: string; readonly size: number };

export type MenuState = {
  readonly phase: "setup" | "sending";
  readonly relay: boolean;
  /** The sender's own name, checked by fromProblem; "" or absent for none. */
  readonly from?: string;
  /** Every item sent, to check the sender's name against while it can change. */
  readonly files?: readonly FileMeta[];
  /** Recipients named before sending starts. */
  readonly names: readonly string[];
  /** The selected row. */
  readonly cursor: number;
  /** The text being typed, while the line is open. */
  readonly editing?: string;
  /** What `editing` becomes: a new recipient's name, or the sender's own. */
  readonly field?: "recipient" | "from";
  /** The link ID whose link is shown on screen, while it is. */
  readonly shown?: string;
  /** Asked "quit while sending?"; a second q or ctrl-c quits. */
  readonly quitting?: true;
  /** The link ID of an active recipient whose removal was asked; a second d removes them. */
  readonly removing?: string;
  readonly notice?: string;
};

export type MenuCommand =
  | { type: "start"; relay: boolean; names: readonly string[]; from: string }
  | { type: "add"; name: string }
  | { type: "remove"; linkId: string }
  | { type: "copy"; linkId: string }
  | { type: "share"; linkId: string }
  | { type: "allow"; linkId: string }
  | { type: "confirm"; linkId: string; matches: boolean; number: string }
  | { type: "quit" };

/** What the menu needs to know about the sender while sending. */
export type SendingView = {
  readonly linkIds: readonly string[];
  /** Each recipient's name, in the order of `linkIds`. */
  readonly names: readonly string[];
  /** The link IDs of the recipients that are connected or being sent to. */
  readonly active: readonly string[];
  /** The link IDs that ask to allow our relay, having found no direct route. */
  readonly asking?: readonly string[];
  /** The safety number each row shows that the sender hasn't answered yet, by link ID. */
  readonly checking?: ReadonlyMap<string, string>;
  /** Whether s opens the share menu: only where there is one (share-menu.ts). */
  readonly share?: boolean;
};

export type MenuUpdate = { state: MenuState; commands: MenuCommand[] };

export function initialMenu(
  names: readonly string[] = [],
  relay = false,
  sender: { from?: string; files?: readonly FileMeta[] } = {},
): MenuState {
  return {
    phase: "setup",
    relay,
    names,
    cursor: 0,
    ...(sender.from && { from: sender.from }),
    ...(sender.files && { files: sender.files }),
  };
}

/** Rows in setup: relay, from, each name, add, start. */
export function setupRows(state: MenuState): number {
  return state.names.length + 4;
}

/** The setup row of the sender's own name. */
export const FROM_ROW = 1;

const isChar = (key: Key, char: string) => typeof key === "object" && key.char === char;

/** a, or + as the "+ Add recipient" row shows (0061). */
const isAdd = (key: Key) => isChar(key, "a") || isChar(key, "+");

/**
 * The character a key types into a name, or "" for none: printable characters only
 * (printable.ts), so control and format characters, Tab, a line break, an escape, a bidi
 * override, and U+2028 and U+2029 never reach a name. Shared with the Name: line (name-line.ts).
 */
export function typedChar(key: Key): string {
  const char = key === "space" ? " " : typeof key === "object" ? key.char : "";
  return [...char].length === 1 && !hasUnprintable(char) ? char : "";
}

function clean(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

function typing(state: MenuState, key: Key): MenuUpdate {
  const editing = state.editing ?? "";
  const { editing: _, field: __, ...rest } = state;
  if (key === "escape" || key === "ctrl-c") {
    return { state: rest, commands: [] };
  }
  if (key === "backspace") {
    return { state: { ...state, editing: [...editing].slice(0, -1).join("") }, commands: [] };
  }
  if (key === "enter" && state.field === "from") {
    // Trimmed as on the send page, and refused, keeping the old name, where it refuses.
    const from = editing.trim();
    const problem = state.files?.map((file) => fromProblem(file, from)).find(Boolean);
    if (problem) {
      return { state: { ...rest, notice: problem }, commands: [] };
    }
    const { from: ___, ...without } = rest;
    return { state: from ? { ...without, from } : without, commands: [] };
  }
  if (key === "enter") {
    const name = clean(editing);
    if (!name) {
      return { state: rest, commands: [] };
    }
    if (state.phase === "sending") {
      return { state: rest, commands: [{ type: "add", name }] };
    }
    // The new name sits just above "+ Add recipient", which stays selected for the next one.
    return {
      state: { ...rest, names: [...state.names, name], cursor: state.cursor + 1 },
      commands: [],
    };
  }
  const char = typedChar(key);
  // The sender's name stops where the page's field does, in UTF-16 units.
  const full =
    state.field === "from"
      ? editing.length + char.length > MAX_FROM_LENGTH
      : [...editing].length >= MAX_NAME;
  if (!char || full) {
    return { state, commands: [] };
  }
  return { state: { ...state, editing: editing + char }, commands: [] };
}

function move(state: MenuState, rows: number, by: number): MenuState {
  const { shown: _, ...rest } = state;
  return { ...rest, cursor: Math.min(rows - 1, Math.max(0, state.cursor + by)) };
}

function setup(state: MenuState, key: Key): MenuUpdate {
  const rows = setupRows(state);
  const add = rows - 2;
  const start = rows - 1;
  if (key === "up" || key === "down") {
    return { state: move(state, rows, key === "up" ? -1 : 1), commands: [] };
  }
  // Esc never quits: here it only clears the notice, as every key does.
  if (key === "ctrl-c" || isChar(key, "q")) {
    return { state, commands: [{ type: "quit" }] };
  }
  const onName = state.cursor > FROM_ROW && state.cursor < add;
  if (onName && (key === "backspace" || isChar(key, "d"))) {
    const names = state.names.filter((_, i) => i !== state.cursor - FROM_ROW - 1);
    return { state: { ...state, names, cursor: state.cursor - 1 }, commands: [] };
  }
  if (state.cursor === 0 && (key === "enter" || key === "space")) {
    return { state: { ...state, relay: !state.relay }, commands: [] };
  }
  if (state.cursor === FROM_ROW && (key === "enter" || key === "space")) {
    return { state: { ...state, editing: state.from ?? "", field: "from" }, commands: [] };
  }
  if (isAdd(key) || (state.cursor === add && (key === "enter" || key === "space"))) {
    return { state: { ...state, cursor: add, editing: "", field: "recipient" }, commands: [] };
  }
  if (state.cursor === start && key === "enter") {
    if (state.names.length === 0) {
      return { state: { ...state, notice: "Add a recipient first." }, commands: [] };
    }
    const from = state.from ?? "";
    return {
      state: { phase: "sending", relay: state.relay, names: [], cursor: 0, ...(from && { from }) },
      commands: [{ type: "start", relay: state.relay, names: state.names, from }],
    };
  }
  return { state, commands: [] };
}

function sending(state: MenuState, key: Key, view: SendingView): MenuUpdate {
  const rows = view.linkIds.length + 1;
  const add = rows - 1;
  const selected = view.linkIds[state.cursor];
  if (key === "ctrl-c" || isChar(key, "q")) {
    if (view.active.length > 0 && !state.quitting) {
      const { removing: _, ...rest } = state;
      return {
        state: {
          ...rest,
          quitting: true,
          notice: "Still sending. Press q again to stop and quit.",
        },
        commands: [],
      };
    }
    return { state, commands: [{ type: "quit" }] };
  }
  const { quitting: _, notice: __, removing: _r, ...calm } = state;
  if (key === "up" || key === "down") {
    return { state: move(calm, rows, key === "up" ? -1 : 1), commands: [] };
  }
  // Esc cancels: a shown link, an ask to quit or remove, and the notice. It never quits.
  if (key === "escape") {
    const { shown: ___, ...rest } = calm;
    return { state: rest, commands: [] };
  }
  if (isAdd(key) || (state.cursor === add && (key === "enter" || key === "space"))) {
    const { shown: ____, ...rest } = calm;
    return { state: { ...rest, cursor: add, editing: "", field: "recipient" }, commands: [] };
  }
  if (!selected) {
    return { state: calm, commands: [] };
  }
  if (isChar(key, "c")) {
    return { state: calm, commands: [{ type: "copy", linkId: selected }] };
  }
  // Only where the share menu is offered; elsewhere s does nothing.
  if (isChar(key, "s")) {
    return { state: calm, commands: view.share ? [{ type: "share", linkId: selected }] : [] };
  }
  if (isChar(key, "v")) {
    const { shown, ...rest } = calm;
    return { state: shown === selected ? rest : { ...rest, shown: selected }, commands: [] };
  }
  // Only a row that asks takes r; elsewhere it does nothing.
  if (isChar(key, "r")) {
    const asks = view.asking?.includes(selected) ?? false;
    return { state: calm, commands: asks ? [{ type: "allow", linkId: selected }] : [] };
  }
  // Only a row with an unanswered safety number takes y or n; elsewhere they do nothing.
  if (isChar(key, "y") || isChar(key, "n")) {
    const number = view.checking?.get(selected);
    return {
      state: calm,
      commands:
        number === undefined
          ? []
          : [{ type: "confirm", linkId: selected, matches: isChar(key, "y"), number }],
    };
  }
  if (isChar(key, "d") || key === "backspace") {
    if (view.active.includes(selected) && state.removing !== selected) {
      const name = view.names[state.cursor] || "This recipient";
      return {
        state: {
          ...calm,
          removing: selected,
          notice: `${name}'s transfer is in progress. Press d or Backspace again to stop it and remove them.`,
        },
        commands: [],
      };
    }
    const { shown: ___, ...rest } = calm;
    const cursor = Math.max(0, Math.min(state.cursor, view.linkIds.length - 2));
    return { state: { ...rest, cursor }, commands: [{ type: "remove", linkId: selected }] };
  }
  return { state: calm, commands: [] };
}

export function press(state: MenuState, key: Key, view?: SendingView): MenuUpdate {
  if (state.editing !== undefined) {
    return typing(state, key);
  }
  if (state.phase === "setup") {
    const { notice: _, ...rest } = state;
    return setup(rest, key);
  }
  return sending(state, key, view ?? { linkIds: [], names: [], active: [] });
}

/** Turns raw terminal input into keys. */
export function parseKeys(input: string): Key[] {
  const keys: Key[] = [];
  const named: Record<string, Key> = {
    "\x1b[A": "up",
    "\x1bOA": "up",
    "\x1b[B": "down",
    "\x1bOB": "down",
    "\r": "enter",
    "\n": "enter",
    " ": "space",
    "\x7f": "backspace",
    "\b": "backspace",
    "\x03": "ctrl-c",
  };
  let rest = input;
  while (rest.length > 0) {
    const sequence = Object.keys(named).find((s) => rest.startsWith(s));
    if (sequence) {
      keys.push(named[sequence] as Key);
      rest = rest.slice(sequence.length);
    } else if (rest.startsWith("\x1b[") || rest.startsWith("\x1bO")) {
      // Another escape sequence (arrows left and right, function keys): skip it whole.
      const end = rest.slice(2).search(/[@-~]/);
      rest = end === -1 ? "" : rest.slice(end + 3);
    } else if (rest.startsWith("\x1b")) {
      keys.push("escape");
      rest = rest.slice(1);
    } else {
      const char = String.fromCodePoint(rest.codePointAt(0) as number);
      keys.push({ char });
      rest = rest.slice(char.length);
    }
  }
  return keys;
}
