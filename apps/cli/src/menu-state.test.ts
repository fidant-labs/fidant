import assert from "node:assert/strict";
import { test } from "node:test";
import {
  initialMenu,
  type Key,
  MAX_NAME,
  type MenuState,
  parseKeys,
  press,
  startFailed,
} from "./menu-state.ts";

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
  assert.deepEqual(commands, [{ type: "start", relay: true, names: ["Anna", "Build box"] }]);
});

test("won't start without a recipient", () => {
  const { state, commands } = keys(initialMenu(), ["down", "down", "enter"]);
  assert.equal(state.phase, "setup");
  assert.deepEqual(commands, []);
  assert.match(state.notice ?? "", /recipient/);
});

test("removes a named recipient and cancels typing with Escape", () => {
  const start = initialMenu(["Anna", "Erik"]);
  const removed = keys(start, ["down", { char: "d" }]);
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

test("a sender that fails to start goes back to setup with its names and relay choice", () => {
  const { state: sending, commands } = keys(initialMenu(["Anna", "Erik"], true), [
    "down",
    "down",
    "down",
    "down",
    "enter", // "Start sending"
  ]);
  const [start] = commands;
  assert.equal(start?.type, "start");
  if (start?.type !== "start") {
    return;
  }
  assert.equal(sending.phase, "sending");
  const failed = startFailed(start, "ENOENT: no such file");
  assert.equal(failed.phase, "setup");
  assert.deepEqual(failed.names, ["Anna", "Erik"]);
  assert.equal(failed.relay, true);
  assert.equal(failed.notice, "Could not start: ENOENT: no such file");
  // "Start sending" is selected, so Enter tries again.
  assert.deepEqual(press(failed, "enter").commands, [
    { type: "start", relay: true, names: ["Anna", "Erik"] },
  ]);
});
