import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GAPS, OTHER_GAPS } from "./parity.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `found ${start} … ${end}`);
  return text.slice(from, to);
}

const quoted = (text: string, pattern: RegExp) =>
  new Set([...text.matchAll(pattern)].map((match) => match[1] as string));

/** The SenderAction types in packages/transfer/src/sender-state.ts. */
const ACTIONS = quoted(
  between(
    read("packages/transfer/src/sender-state.ts"),
    "export type SenderAction",
    "export type SenderEffect",
  ),
  /type: "([a-z-]+)"/g,
);

/** The messages a client sends, from packages/protocol/src/signaling.ts. */
const MESSAGES = quoted(
  between(
    read("packages/protocol/src/signaling.ts"),
    "export type HostMessage",
    "export type ClientMessage",
  ),
  /t: "([a-z-]+)"/g,
);

/** What a sender's source dispatches and sends. */
function uses(path: string): Set<string> {
  const source = read(path);
  const actions = [...quoted(source, /type: "([a-z-]+)"/g)].filter((a) => ACTIONS.has(a));
  const messages = [...quoted(source, /send\(\{\s*t: "([a-z-]+)"/g)].filter((m) => MESSAGES.has(m));
  return new Set([...actions.map((a) => `action:${a}`), ...messages.map((m) => `message:${m}`)]);
}

const page = uses("apps/web/src/send/SendPage.tsx");
const command = new Set([
  ...uses("apps/cli/src/sender.ts"),
  ...uses("packages/transfer/src/sender-controller.ts"),
]);

test("the reading finds what both senders do", () => {
  assert.ok(ACTIONS.size > 20 && MESSAGES.size > 5);
  for (const shared of ["action:joined", "action:receipt", "message:host", "message:refuse"]) {
    assert.ok(page.has(shared), `the page ${shared}`);
    assert.ok(command.has(shared), `the command ${shared}`);
  }
});

test("everything the send page does, the command does too or lists as a gap", () => {
  const missing = [...page].filter((use) => !command.has(use) && !(use in GAPS));
  assert.deepEqual(
    missing,
    [],
    "The send page does this and the command doesn't. Add it to apps/cli/src/sender.ts or packages/transfer/src/sender-controller.ts, or add a gap with its Linear issue to apps/cli/src/parity.ts.",
  );
});

test("a gap the command has closed leaves the list", () => {
  const closed = Object.keys(GAPS).filter((gap) => command.has(gap));
  assert.deepEqual(closed, [], "The command does this now: remove it from GAPS.");
  const gone = Object.keys(GAPS).filter((gap) => !page.has(gap));
  assert.deepEqual(gone, [], "The send page no longer does this: remove it from GAPS.");
});

test("every gap names its issue or why the command never needs it", () => {
  for (const gap of [...Object.values(GAPS), ...OTHER_GAPS]) {
    assert.ok(gap.issue === null || /^FID-\d+$/.test(gap.issue));
    assert.ok(gap.why.length > 10);
  }
});
