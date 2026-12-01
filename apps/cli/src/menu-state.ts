// The menu's state and keys, with no terminal: keys go in, a new state and the
// commands for the sender come out (menu.ts runs them).
//
// Setup:   the relay choice, the recipients, "+ Add recipient", "Start sending".
// Sending: one row per recipient, then "+ Add recipient". The selected row's
//          link can be copied (c) or shown (s); d removes the recipient, after
//          asking once while their transfer is in progress.
// Only q and ctrl-c quit. Esc cancels the line being typed, a shown link, an
// ask to quit or remove, and the notice.

export type Key =
  | "up"
  | "down"
  | "enter"
  | "space"
  | "backspace"
  | "escape"
  | "ctrl-c"
  | { char: string };

/** Longest name a recipient may get here, which is only shown to the sender. */
export const MAX_NAME = 40;

export type MenuState = {
  readonly phase: "setup" | "sending";
  readonly relay: boolean;
  /** Recipients named before sending starts. */
  readonly names: readonly string[];
  /** The selected row. */
  readonly cursor: number;
  /** The name being typed for a new recipient, while the line is open. */
  readonly editing?: string;
  /** The link ID whose link is shown on screen, while it is. */
  readonly shown?: string;
  /** Asked "quit while sending?"; a second q or ctrl-c quits. */
  readonly quitting?: true;
  /** The link ID of an active recipient whose removal was asked; a second d removes them. */
  readonly removing?: string;
  readonly notice?: string;
};

export type MenuCommand =
  | { type: "start"; relay: boolean; names: readonly string[] }
  | { type: "add"; name: string }
  | { type: "remove"; linkId: string }
  | { type: "copy"; linkId: string }
  | { type: "quit" };

/** What the menu needs to know about the sender while sending. */
export type SendingView = {
  readonly linkIds: readonly string[];
  /** Each recipient's name, in the order of `linkIds`. */
  readonly names: readonly string[];
  /** The link IDs of the recipients that are connected or being sent to. */
  readonly active: readonly string[];
};

export type MenuUpdate = { state: MenuState; commands: MenuCommand[] };

export function initialMenu(names: readonly string[] = [], relay = false): MenuState {
  return { phase: "setup", relay, names, cursor: 0 };
}

/** Rows in setup: relay, each name, add, start. */
export function setupRows(state: MenuState): number {
  return state.names.length + 3;
}

const isChar = (key: Key, char: string) => typeof key === "object" && key.char === char;

function clean(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

function typing(state: MenuState, key: Key): MenuUpdate {
  const editing = state.editing ?? "";
  if (key === "escape" || key === "ctrl-c") {
    const { editing: _, ...rest } = state;
    return { state: rest, commands: [] };
  }
  if (key === "backspace") {
    return { state: { ...state, editing: [...editing].slice(0, -1).join("") }, commands: [] };
  }
  if (key === "enter") {
    const name = clean(editing);
    const { editing: _, ...rest } = state;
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
  const char = key === "space" ? " " : typeof key === "object" ? key.char : "";
  // Printable characters only; control characters never reach a name.
  if (!/^[^\p{Cc}\p{Cf}]$/u.test(char) || [...editing].length >= MAX_NAME) {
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
  const onName = state.cursor > 0 && state.cursor < add;
  if (onName && (key === "backspace" || isChar(key, "d"))) {
    const names = state.names.filter((_, i) => i !== state.cursor - 1);
    return { state: { ...state, names, cursor: state.cursor - 1 }, commands: [] };
  }
  if (state.cursor === 0 && (key === "enter" || key === "space")) {
    return { state: { ...state, relay: !state.relay }, commands: [] };
  }
  if (isChar(key, "a") || (state.cursor === add && (key === "enter" || key === "space"))) {
    return { state: { ...state, cursor: add, editing: "" }, commands: [] };
  }
  if (state.cursor === start && key === "enter") {
    if (state.names.length === 0) {
      return { state: { ...state, notice: "Add a recipient first." }, commands: [] };
    }
    return {
      state: { phase: "sending", relay: state.relay, names: [], cursor: 0 },
      commands: [{ type: "start", relay: state.relay, names: state.names }],
    };
  }
  return { state, commands: [] };
}

/**
 * Back to setup after the sender failed to start, with the recipients and the
 * relay choice of the start command, and "Start sending" selected to try again.
 */
export function startFailed(
  command: Extract<MenuCommand, { type: "start" }>,
  reason: string,
): MenuState {
  return {
    phase: "setup",
    relay: command.relay,
    names: command.names,
    cursor: command.names.length + 2,
    notice: `Could not start: ${reason}`,
  };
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
  if (isChar(key, "a") || (state.cursor === add && (key === "enter" || key === "space"))) {
    const { shown: ____, ...rest } = calm;
    return { state: { ...rest, cursor: add, editing: "" }, commands: [] };
  }
  if (!selected) {
    return { state: calm, commands: [] };
  }
  if (isChar(key, "c")) {
    return { state: calm, commands: [{ type: "copy", linkId: selected }] };
  }
  if (isChar(key, "s")) {
    const { shown, ...rest } = calm;
    return { state: shown === selected ? rest : { ...rest, shown: selected }, commands: [] };
  }
  if (isChar(key, "d") || key === "backspace") {
    if (view.active.includes(selected) && state.removing !== selected) {
      const name = view.names[state.cursor] || "This recipient";
      return {
        state: {
          ...calm,
          removing: selected,
          notice: `${name}'s transfer is in progress. Press d again to stop it and remove them.`,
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
