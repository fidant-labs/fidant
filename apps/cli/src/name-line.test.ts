import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_NAME, parseKeys } from "./menu-state.ts";
import {
  CLOSED,
  drawLine,
  ERASE_LINE,
  type NameLine,
  type NameLineEffect,
  pressLine,
} from "./name-line.ts";

/** Feeds raw terminal input through parseKeys and pressLine, as add-keys.ts will. */
function typeIn(input: string, state: NameLine = CLOSED) {
  const effects: NameLineEffect[] = [];
  let current = state;
  for (const key of parseKeys(input)) {
    const next = pressLine(current, key);
    current = next.state;
    effects.push(next.effect);
  }
  return { state: current, effects };
}

const types = (effects: NameLineEffect[]) => effects.map((effect) => effect.type);

test("+ opens the line, typed characters are drawn and Enter submits the name", () => {
  const { state, effects } = typeIn("+Bo\r");
  assert.deepEqual(state, CLOSED);
  assert.deepEqual(types(effects), ["open", "draw", "draw", "submit"]);
  assert.deepEqual(effects.at(-1), { type: "submit", name: "Bo", text: "Bo" });
});

test("a pasted name with a line break submits it", () => {
  assert.deepEqual(typeIn("+Bo\n").effects.at(-1), { type: "submit", name: "Bo", text: "Bo" });
});

test("Enter trims the name, and a blank one closes the line without adding", () => {
  assert.deepEqual(typeIn("+  Build box \r").effects.at(-1), {
    type: "submit",
    name: "Build box",
    text: "  Build box ",
  });
  for (const input of ["+\r", "+   \r"]) {
    const { state, effects } = typeIn(input);
    assert.deepEqual(state, CLOSED, JSON.stringify(input));
    assert.deepEqual(effects.at(-1), { type: "cancel" }, JSON.stringify(input));
  }
});

test("while the line is open, + and space are part of the name", () => {
  const { state } = typeIn("+A + B");
  assert.deepEqual(state, { text: "A + B" });
});

test("closed, only + and Ctrl-C do anything", () => {
  for (const input of ["a", " ", "\r", "\x1b", "\x7f", "\x1b[A", "\t"]) {
    const { state, effects } = typeIn(input);
    assert.deepEqual(state, CLOSED, JSON.stringify(input));
    assert.deepEqual(types(effects), ["none"], JSON.stringify(input));
  }
});

test("Esc cancels the line and drops what was typed", () => {
  const { state, effects } = typeIn("+Bo\x1b");
  assert.deepEqual(state, CLOSED);
  assert.deepEqual(effects.at(-1), { type: "cancel" });
  assert.deepEqual(typeIn("x", state).state, CLOSED, "the next key starts nothing");
});

test("Backspace removes one code point, and nothing on an empty line", () => {
  assert.deepEqual(typeIn("+Å🔑\x7f").state, { text: "Å" });
  assert.deepEqual(typeIn("+Å🔑\b\b").state, { text: "" });
  const { state, effects } = typeIn("+\x7f");
  assert.deepEqual(state, { text: "" });
  assert.deepEqual(effects.at(-1), { type: "none" });
});

test("Ctrl-C quits, with the line open or closed", () => {
  for (const input of ["\x03", "+\x03", "+Bo\x03"]) {
    const { state, effects } = typeIn(input);
    assert.deepEqual(state, CLOSED, JSON.stringify(input));
    assert.deepEqual(effects.at(-1), { type: "quit" }, JSON.stringify(input));
  }
});

test("Tab, arrows and other control and format characters never enter the name", () => {
  const { state, effects } = typeIn("+B\t\x1b[C\x1b[D\x00\x07​‮\x1bOPo");
  assert.deepEqual(state, { text: "Bo" });
  assert.equal(effects.filter((effect) => effect.type === "draw").length, 2);
});

test("the name stops at MAX_NAME code points", () => {
  const full = "🔑".repeat(MAX_NAME);
  const { state, effects } = typeIn(`+${full}x`);
  assert.deepEqual(state, { text: full });
  assert.deepEqual(effects.at(-1), { type: "none" });
  assert.deepEqual(typeIn("\x7fy", state).state, { text: `${"🔑".repeat(MAX_NAME - 1)}y` });
});

test("a refused name opens the line again with what was typed", () => {
  const first = typeIn("+Anna\r");
  const effect = first.effects.at(-1);
  assert.equal(effect?.type, "submit");
  const reopened: NameLine = { text: effect?.type === "submit" ? effect.text : "" };
  assert.deepEqual(typeIn("2\r", reopened).effects.at(-1), {
    type: "submit",
    name: "Anna2",
    text: "Anna2",
  });
});

test("the line is drawn over the cursor's line and erased the same way", () => {
  assert.equal(ERASE_LINE, "\r\x1b[K");
  assert.equal(drawLine(""), "\r\x1b[KName: ");
  assert.equal(drawLine("Bo"), "\r\x1b[KName: Bo");
});
