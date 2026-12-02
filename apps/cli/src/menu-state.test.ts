import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import { initialMenu, type Key, MAX_NAME, type MenuState, parseKeys, press } from "./menu-state.ts";

function keys(state: MenuState, list: Key[], view?: Parameters<typeof press>[2]) {
  const commands = [];
  let current = state;
  for (const key of list) {
    const next = press(current, key, view);
    current = next.state;
    commands.push(...next.commands);
  }
  return { state: current, commands };
}

const type = (text: string): Key[] => [...text].map((char) => (char === " " ? "space" : { char }));

test("adds recipients by name and starts with them and the relay choice", () => {
  const { state, commands } = keys(initialMenu(), [
    "enter", // relay on
    { char: "a" },
    ...type("Anna"),
    "enter",
    { char: "a" },
    ...type("Build box"),
    "enter",
    "down",
    "enter", // start
  ]);
  assert.equal(state.phase, "sending");
  assert.deepEqual(commands, [
    { type: "start", relay: true, names: ["Anna", "Build box"], from: "" },
  ]);
});

test("won't start without a recipient", () => {
  const { state, commands } = keys(initialMenu(), ["down", "down", "down", "enter"]);
  assert.equal(state.phase, "setup");
  assert.deepEqual(commands, []);
  assert.match(state.notice ?? "", /recipient/);
});

test("removes a named recipient and cancels typing with Escape", () => {
  const start = initialMenu(["Anna", "Erik"]);
  const removed = keys(start, ["down", "down", { char: "d" }]);
  assert.deepEqual(removed.state.names, ["Erik"]);
  const cancelled = keys(start, [{ char: "a" }, ...type("Zed"), "escape"]);
  assert.deepEqual(cancelled.state.names, ["Anna", "Erik"]);
  assert.equal(cancelled.state.editing, undefined);
});

test("a name keeps printable characters only, trims spaces and stops at the limit", () => {
  const { state } = keys(initialMenu(), [
    { char: "a" },
    "space",
    ...type("A"),
    { char: "\u0007" },
    { char: "‮" },
    ...type("x".repeat(MAX_NAME + 5)),
    "enter",
  ]);
  assert.equal(state.names[0]?.length, MAX_NAME - 1);
  assert.ok(state.names[0]?.startsWith("Ax"));
});

const file = { name: "dump.sql", type: "application/sql", size: 5 };

test("the sender's name is typed on the From row, trimmed, and goes with start", () => {
  const { state, commands } = keys(initialMenu([], false, { file }), [
    "down", // From
    "enter",
    ...type("  Anna Berg "),
    "enter",
    { char: "a" },
    ...type("Erik"),
    "enter",
    "down",
    "enter", // start
  ]);
  assert.equal(state.phase, "sending");
  assert.equal(state.from, "Anna Berg");
  assert.deepEqual(commands, [{ type: "start", relay: false, names: ["Erik"], from: "Anna Berg" }]);
});

test("--from fills the From row; Escape keeps it and an empty name clears it", () => {
  const start = initialMenu([], false, { from: "Anna", file });
  const kept = keys(start, ["down", "enter", "backspace", { char: "x" }, "escape"]);
  assert.equal(kept.state.from, "Anna");
  assert.equal(kept.state.editing, undefined);
  const edited = keys(start, ["down", "enter", "backspace", ...type("e"), "enter"]);
  assert.equal(edited.state.from, "Anne");
  const cleared = keys(start, ["down", "enter", ...Array(4).fill("backspace"), "enter"]);
  assert.equal(cleared.state.from, undefined);
});

test("a name the page would refuse keeps the old one and says why", () => {
  const start = initialMenu([], false, { from: "Anna", file });
  const spaces = keys(start, ["down", "enter", ...type("   x"), "enter"]);
  assert.equal(spaces.state.from, "Anna");
  assert.equal(spaces.state.editing, undefined);
  assert.match(spaces.state.notice ?? "", /characters that can't be sent/);
  const filler = keys(start, ["down", "enter", { char: "\u3164" }, "enter"]);
  assert.equal(filler.state.from, "Anna");
  assert.match(filler.state.notice ?? "", /characters that can't be sent/);
  const crowded = { ...file, name: `${"n".repeat(900)}.sql` };
  const long = keys(initialMenu([], false, { file: crowded }), [
    "down",
    "enter",
    ...type("x".repeat(MAX_FROM_LENGTH)),
    "enter",
  ]);
  assert.equal(long.state.from, undefined);
  assert.match(long.state.notice ?? "", /too long together/);
});

test("typing the sender's name drops control characters and stops at the page's limit", () => {
  const { state } = keys(initialMenu([], false, { file }), [
    "down",
    "enter",
    { char: "\u0007" },
    { char: "\u202E" },
    ...type("x".repeat(MAX_FROM_LENGTH - 1)),
    { char: "😀" }, // two UTF-16 units: one too many
    { char: "y" },
    "enter",
  ]);
  assert.equal(state.from, `${"x".repeat(MAX_FROM_LENGTH - 1)}y`);
});

test("while sending: copy, show, remove and add act on the selected recipient", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], busy: false };
  assert.deepEqual(keys(sending, ["down", { char: "c" }], view).commands, [
    { type: "copy", linkId: "l2" },
  ]);
  assert.equal(keys(sending, [{ char: "s" }], view).state.shown, "l1");
  assert.equal(keys(sending, [{ char: "s" }, { char: "s" }], view).state.shown, undefined);
  assert.equal(keys(sending, [{ char: "s" }, { char: "a" }], view).state.shown, undefined);
  assert.deepEqual(keys(sending, [{ char: "d" }], view).commands, [
    { type: "remove", linkId: "l1" },
  ]);
  assert.deepEqual(keys(sending, [{ char: "a" }, ...type("Erik"), "enter"], view).commands, [
    { type: "add", name: "Erik" },
  ]);
});

test("while sending the From name can't change", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0, from: "Anna" };
  const view = { linkIds: ["l1"], busy: false };
  const after = keys(sending, ["up", "enter", "down", "enter"], view);
  assert.equal(after.state.from, "Anna");
  assert.equal(after.state.field, "recipient");
});

test("quitting while a transfer runs asks once more", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const busy = { linkIds: ["l1"], busy: true };
  assert.deepEqual(keys(sending, [{ char: "q" }], busy).commands, []);
  assert.deepEqual(keys(sending, [{ char: "q" }, { char: "q" }], busy).commands, [
    { type: "quit" },
  ]);
  assert.deepEqual(keys(sending, ["ctrl-c"], { linkIds: ["l1"], busy: false }).commands, [
    { type: "quit" },
  ]);
});

test("reads arrows, Enter, Backspace, Escape and characters from raw input", () => {
  assert.deepEqual(parseKeys("\x1b[A\x1b[B\r\x7fä\x1b\x03\x1b[C"), [
    "up",
    "down",
    "enter",
    "backspace",
    { char: "ä" },
    "escape",
    "ctrl-c",
  ]);
});
