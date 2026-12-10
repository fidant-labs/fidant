// The Name: line that + opens while --print-links runs, to add a recipient without the menu
// (0061, 0080). Keys go in, a new state and one effect come out; add-keys.ts reads the
// terminal, draws the line on stderr and runs the effects.
//
// Closed: + opens the line, Ctrl-C quits, every other key does nothing.
// Open:   printable characters are typed, up to MAX_NAME code points, + and space included;
//         unprintable characters (printable.ts: Tab, an arrow's escape sequence, U+2028)
//         are dropped as typed. Backspace removes one code point. Esc cancels. Enter submits the trimmed
//         name, or cancels when it is blank. Ctrl-C quits, as when closed.

import { type Key, MAX_NAME, typedChar } from "./menu-state.ts";

/** The text typed so far while the line is open; no text while it is closed. */
export type NameLine = { readonly text?: string };

export const CLOSED: NameLine = {};

export type NameLineEffect =
  /** The line opened, empty: draw it. */
  | { type: "open" }
  /** The text changed: draw the line again. */
  | { type: "draw" }
  /**
   * Enter with a name that isn't blank. The line is closed; `text` is what was typed, to
   * open it again with `{ text }` when the name is refused (taken) and the line stays open.
   */
  | { type: "submit"; name: string; text: string }
  /** Esc, or Enter on a blank name: the line closed without adding; erase it. */
  | { type: "cancel" }
  /** Ctrl-C, line open or not: end the run as SIGINT does. Erase the line if it was open. */
  | { type: "quit" }
  | { type: "none" };

export type NameLineUpdate = { state: NameLine; effect: NameLineEffect };

const none = (state: NameLine): NameLineUpdate => ({ state, effect: { type: "none" } });

export function pressLine(state: NameLine, key: Key): NameLineUpdate {
  if (key === "ctrl-c") {
    return { state: CLOSED, effect: { type: "quit" } };
  }
  const text = state.text;
  if (text === undefined) {
    return typeof key === "object" && key.char === "+"
      ? { state: { text: "" }, effect: { type: "open" } }
      : none(state);
  }
  if (key === "escape") {
    return { state: CLOSED, effect: { type: "cancel" } };
  }
  if (key === "enter") {
    const name = text.trim();
    return name
      ? { state: CLOSED, effect: { type: "submit", name, text } }
      : { state: CLOSED, effect: { type: "cancel" } };
  }
  if (key === "backspace") {
    return text
      ? { state: { text: [...text].slice(0, -1).join("") }, effect: { type: "draw" } }
      : none(state);
  }
  const char = typedChar(key);
  if (!char || [...text].length >= MAX_NAME) {
    return none(state);
  }
  return { state: { text: text + char }, effect: { type: "draw" } };
}

/** Clears the terminal line the cursor is on. */
export const ERASE_LINE = "\r\x1b[K";

/** The open line, drawn over whatever the cursor's line held. The text holds no control characters. */
export function drawLine(text: string): string {
  return `${ERASE_LINE}Name: ${text}`;
}
