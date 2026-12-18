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
    { char: "\u2028" },
    { char: "\u2029" },
    ...type("x".repeat(MAX_NAME + 5)),
    "enter",
  ]);
  assert.equal(state.names[0]?.length, MAX_NAME - 1);
  assert.ok(state.names[0]?.startsWith("Ax"));
});

const file = { name: "dump.sql", type: "application/sql", size: 5 };

test("the sender's name is typed on the From row, trimmed, and goes with start", () => {
  const { state, commands } = keys(initialMenu([], false, { files: [file] }), [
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
  const start = initialMenu([], false, { from: "Anna", files: [file] });
  const kept = keys(start, ["down", "enter", "backspace", { char: "x" }, "escape"]);
  assert.equal(kept.state.from, "Anna");
  assert.equal(kept.state.editing, undefined);
  const edited = keys(start, ["down", "enter", "backspace", ...type("e"), "enter"]);
  assert.equal(edited.state.from, "Anne");
  const cleared = keys(start, ["down", "enter", ...Array(4).fill("backspace"), "enter"]);
  assert.equal(cleared.state.from, undefined);
});

test("a name the page would refuse keeps the old one and says why", () => {
  const start = initialMenu([], false, { from: "Anna", files: [file] });
  const spaces = keys(start, ["down", "enter", ...type("   x"), "enter"]);
  assert.equal(spaces.state.from, "Anna");
  assert.equal(spaces.state.editing, undefined);
  assert.match(spaces.state.notice ?? "", /characters that can't be sent/);
  const filler = keys(start, ["down", "enter", { char: "\u3164" }, "enter"]);
  assert.equal(filler.state.from, "Anna");
  assert.match(filler.state.notice ?? "", /characters that can't be sent/);
  const crowded = { ...file, name: `${"n".repeat(900)}.sql` };
  // Every file is checked, the crowded one second.
  const long = keys(initialMenu([], false, { files: [file, crowded] }), [
    "down",
    "enter",
    ...type("x".repeat(MAX_FROM_LENGTH)),
    "enter",
  ]);
  assert.equal(long.state.from, undefined);
  assert.match(long.state.notice ?? "", /too long together/);
});

test("typing the sender's name drops control characters and stops at the page's limit", () => {
  const { state } = keys(initialMenu([], false, { files: [file] }), [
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

test("while sending: copy, view, remove and add act on the selected recipient", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: [] };
  assert.deepEqual(keys(sending, ["down", { char: "c" }], view).commands, [
    { type: "copy", linkId: "l2" },
  ]);
  assert.equal(keys(sending, [{ char: "v" }], view).state.shown, "l1");
  assert.equal(keys(sending, [{ char: "v" }, { char: "v" }], view).state.shown, undefined);
  assert.equal(keys(sending, [{ char: "v" }, { char: "a" }], view).state.shown, undefined);
  assert.deepEqual(keys(sending, [{ char: "d" }], view).commands, [
    { type: "remove", linkId: "l1" },
  ]);
  assert.deepEqual(keys(sending, [{ char: "a" }, ...type("Erik"), "enter"], view).commands, [
    { type: "add", name: "Erik" },
  ]);
});

test("+ does what a does, in setup and while sending", () => {
  const plus: Key = { char: "+" };
  const setupStates = [
    initialMenu(),
    initialMenu(["Anna"], true, { from: "Bo", files: [file] }),
    { ...initialMenu(["Anna", "Erik"]), cursor: 2 },
  ];
  for (const start of setupStates) {
    assert.deepEqual(press(start, plus), press(start, { char: "a" }));
    const added = (key: Key) => keys(start, [key, ...type("Zed"), "enter", "down", "enter"]);
    assert.deepEqual(added(plus), added({ char: "a" }));
  }
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: ["l1"] };
  for (const before of [[], [{ char: "v" }], [{ char: "q" }], [{ char: "d" }]] as Key[][]) {
    const viaA = keys(sending, [...before, { char: "a" }, ...type("Zed"), "enter"], view);
    const viaPlus = keys(sending, [...before, plus, ...type("Zed"), "enter"], view);
    assert.deepEqual(viaPlus, viaA);
  }
  assert.deepEqual(keys(sending, [plus, ...type("Zed"), "enter"], view).commands, [
    { type: "add", name: "Zed" },
  ]);
});

test("+ in a name being typed is part of the name", () => {
  const setup = keys(initialMenu(), [{ char: "+" }, ...type("C++ box"), "enter"]);
  assert.deepEqual(setup.state.names, ["C++ box"]);
  const from = keys(initialMenu([], false, { files: [file] }), [
    "down",
    "enter",
    ...type("A+B"),
    "enter",
  ]);
  assert.equal(from.state.from, "A+B");
  assert.equal(from.state.editing, undefined);
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1"], names: ["Anna"], active: [] };
  assert.deepEqual(keys(sending, [{ char: "a" }, ...type("+1"), "enter"], view).commands, [
    { type: "add", name: "+1" },
  ]);
});

test("while sending the From name can't change", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0, from: "Anna" };
  const view = { linkIds: ["l1"], names: [""], active: [] };
  const after = keys(sending, ["up", "enter", "down", "enter"], view);
  assert.equal(after.state.from, "Anna");
  assert.equal(after.state.field, "recipient");
});

test("quitting while a transfer runs asks once more", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const busy = { linkIds: ["l1"], names: ["Anna"], active: ["l1"] };
  assert.deepEqual(keys(sending, [{ char: "q" }], busy).commands, []);
  assert.deepEqual(keys(sending, [{ char: "q" }, { char: "q" }], busy).commands, [
    { type: "quit" },
  ]);
  assert.deepEqual(
    keys(sending, ["ctrl-c"], { linkIds: ["l1"], names: ["Anna"], active: [] }).commands,
    [{ type: "quit" }],
  );
});

test("removing a recipient whose transfer is in progress asks first, naming them", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: ["l1"] };
  const asked = keys(sending, [{ char: "d" }], view);
  assert.deepEqual(asked.commands, []);
  assert.equal(asked.state.removing, "l1");
  assert.equal(
    asked.state.notice,
    "Anna's transfer is in progress. Press d or Backspace again to stop it and remove them.",
  );
  // A second d, or Backspace, on the same row removes them.
  assert.deepEqual(keys(sending, [{ char: "d" }, { char: "d" }], view).commands, [
    { type: "remove", linkId: "l1" },
  ]);
  assert.deepEqual(keys(sending, [{ char: "d" }, "backspace"], view).commands, [
    { type: "remove", linkId: "l1" },
  ]);
});

test("a recipient whose transfer ended after the ask is removed at the second d, without asking again", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const names = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"] };
  const asked = press(sending, { char: "d" }, { ...names, active: ["l1"] });
  assert.equal(asked.state.removing, "l1");
  const removed = press(asked.state, { char: "d" }, { ...names, active: [] });
  assert.deepEqual(removed.commands, [{ type: "remove", linkId: "l1" }]);
  assert.equal(removed.state.removing, undefined);
  assert.doesNotMatch(removed.state.notice ?? "", /in progress/);
});

test("any other key drops the ask to remove an active recipient", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: ["l1", "l2"] };
  for (const other of [{ char: "v" }, { char: "c" }, "escape", "down", { char: "x" }] as Key[]) {
    const { state } = keys(sending, [{ char: "d" }, other], view);
    assert.equal(state.removing, undefined);
    assert.doesNotMatch(state.notice ?? "", /in progress/);
  }
  // Moving to the other active row and pressing d asks about them, not removes.
  const moved = keys(sending, [{ char: "d" }, "down", { char: "d" }], view);
  assert.deepEqual(moved.commands, []);
  assert.equal(moved.state.removing, "l2");
  assert.match(moved.state.notice ?? "", /^Erik's/);
  // q asks about quitting instead.
  const quit = keys(sending, [{ char: "d" }, { char: "q" }], view);
  assert.equal(quit.state.removing, undefined);
  assert.equal(quit.state.quitting, true);
});

test("a recipient with no transfer in progress is removed at once", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 1 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: ["l1"] };
  const { state, commands } = keys(sending, ["backspace"], view);
  assert.deepEqual(commands, [{ type: "remove", linkId: "l2" }]);
  assert.equal(state.removing, undefined);
  assert.equal(state.cursor, 0);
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

test("Esc in setup cancels and never quits", () => {
  const { state, commands } = keys(initialMenu(["Anna", "Erik"]), ["down", "escape"]);
  assert.deepEqual(commands, []);
  assert.deepEqual(state.names, ["Anna", "Erik"]);
  assert.equal(state.phase, "setup");
  assert.equal(state.cursor, 1);
  // It clears a notice, as every key does.
  const noticed = keys(initialMenu(), ["down", "down", "enter", "escape"]);
  assert.equal(noticed.state.notice, undefined);
  assert.deepEqual(noticed.commands, []);
});

test("Esc while sending cancels a pending quit, a pending remove and a shown link", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const busy = { linkIds: ["l1"], names: ["Anna"], active: ["l1"] };
  const afterQ = keys(sending, [{ char: "q" }, "escape"], busy);
  assert.equal(afterQ.state.quitting, undefined);
  assert.equal(afterQ.state.notice, undefined);
  assert.deepEqual(afterQ.commands, []);
  // A q after the Esc asks again instead of quitting.
  assert.deepEqual(keys(sending, [{ char: "q" }, "escape", { char: "q" }], busy).commands, []);
  const afterD = keys(sending, [{ char: "d" }, "escape", { char: "d" }], busy);
  assert.deepEqual(afterD.commands, []);
  assert.equal(afterD.state.removing, "l1");
  assert.equal(keys(sending, [{ char: "v" }, "escape"], busy).state.shown, undefined);
  assert.deepEqual(keys(sending, ["escape", "escape"], busy).commands, []);
});

test("r on a row that asks allows our relay for that link only", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: [], asking: ["l2"] };
  assert.deepEqual(keys(sending, ["down", { char: "r" }], view).commands, [
    { type: "allow", linkId: "l2" },
  ]);
  // A row that doesn't ask, the add row, or no ask at all: r does nothing and says nothing.
  for (const before of [[], ["down", "down"]] as Key[][]) {
    const { state, commands } = keys(sending, [...before, { char: "r" }], view);
    assert.deepEqual(commands, []);
    assert.equal(state.notice, undefined);
  }
  const { asking: _, ...quiet } = view;
  assert.deepEqual(keys(sending, ["down", { char: "r" }], quiet).commands, []);
});

test("r drops a pending quit or remove, as other keys do", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: ["l1"], asking: ["l2"] };
  const quit = keys(sending, [{ char: "q" }, { char: "r" }], view);
  assert.equal(quit.state.quitting, undefined);
  assert.equal(quit.state.notice, undefined);
  assert.deepEqual(quit.commands, []);
  const remove = keys(sending, [{ char: "d" }, "down", { char: "r" }], view);
  assert.equal(remove.state.removing, undefined);
  assert.deepEqual(remove.commands, [{ type: "allow", linkId: "l2" }]);
});

test("y and n answer the selected row's safety number only while it shows one unanswered", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = {
    linkIds: ["l1", "l2"],
    names: ["Anna", "Erik"],
    active: [],
    checking: new Map([["l2", "482 913"]]),
  };
  assert.deepEqual(keys(sending, ["down", { char: "y" }], view).commands, [
    { type: "confirm", linkId: "l2", matches: true, number: "482 913" },
  ]);
  assert.deepEqual(keys(sending, ["down", { char: "n" }], view).commands, [
    { type: "confirm", linkId: "l2", matches: false, number: "482 913" },
  ]);
  // Another row, the add row, or no number at all: y and n do nothing and say nothing.
  for (const before of [[], ["down", "down"]] as Key[][]) {
    for (const char of ["y", "n"]) {
      const { state, commands } = keys(sending, [...before, { char }], view);
      assert.deepEqual(commands, []);
      assert.equal(state.notice, undefined);
    }
  }
  const { checking: _, ...quiet } = view;
  assert.deepEqual(keys(sending, ["down", { char: "y" }], quiet).commands, []);
  // While a name is typed, y and n are part of it.
  assert.deepEqual(keys(sending, [{ char: "a" }, ...type("ny"), "enter"], view).commands, [
    { type: "add", name: "ny" },
  ]);
});

test("r in a name being typed is part of the name", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1"], names: ["Anna"], active: [], asking: ["l1"] };
  assert.deepEqual(keys(sending, [{ char: "a" }, ...type("Rr r"), "enter"], view).commands, [
    { type: "add", name: "Rr r" },
  ]);
});

test("s shares the selected recipient's link only where the share menu is offered", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: [], share: true };
  assert.deepEqual(keys(sending, ["down", { char: "s" }], view).commands, [
    { type: "share", linkId: "l2" },
  ]);
  // It neither shows nor hides the link.
  assert.equal(keys(sending, [{ char: "v" }, { char: "s" }], view).state.shown, "l1");
  // The add row has no link to share.
  const onAdd = keys(sending, ["down", "down", { char: "s" }], view);
  assert.deepEqual(onAdd.commands, []);
  assert.equal(onAdd.state.notice, undefined);
  // Without a share menu, s does nothing and says nothing.
  for (const quiet of [
    { ...view, share: false },
    { linkIds: ["l1"], names: ["Anna"], active: [] },
  ]) {
    const { state, commands } = keys(sending, [{ char: "s" }], quiet);
    assert.deepEqual(commands, []);
    assert.equal(state.notice, undefined);
    assert.equal(state.shown, undefined);
  }
});

test("s drops a pending quit or remove, as other keys do", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1", "l2"], names: ["Anna", "Erik"], active: ["l1"], share: true };
  const quit = keys(sending, [{ char: "q" }, { char: "s" }], view);
  assert.equal(quit.state.quitting, undefined);
  assert.equal(quit.state.notice, undefined);
  assert.deepEqual(quit.commands, [{ type: "share", linkId: "l1" }]);
  const remove = keys(sending, [{ char: "d" }, { char: "s" }], view);
  assert.equal(remove.state.removing, undefined);
  assert.deepEqual(remove.commands, [{ type: "share", linkId: "l1" }]);
  // The second d after s asks again instead of removing.
  assert.deepEqual(keys(sending, [{ char: "d" }, { char: "s" }, { char: "d" }], view).commands, [
    { type: "share", linkId: "l1" },
  ]);
});

test("s and v in a name being typed are part of the name", () => {
  const sending: MenuState = { phase: "sending", relay: false, names: [], cursor: 0 };
  const view = { linkIds: ["l1"], names: ["Anna"], active: [], share: true };
  assert.deepEqual(keys(sending, [{ char: "a" }, ...type("Sven vs"), "enter"], view).commands, [
    { type: "add", name: "Sven vs" },
  ]);
});
