import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ACTION_CAPABILITY,
  ALL_CAPABILITIES,
  type Capability,
  MESSAGE_CAPABILITY,
} from "@fidant/transfer/sender-controller";
import { GAPS, OTHER_GAPS } from "./parity.ts";
import { COMMAND_CAPABILITIES } from "./sender.ts";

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

const sends = (source: string) =>
  [...quoted(source, /send\(\{\s*t: "([a-z-]+)"/g)].filter((m) => MESSAGES.has(m));

// The send page isn't on the controller yet (FID-664), so its source is read: every sender
// action named in it, and every message it sends.
const pageSource = read("apps/web/src/send/SendPage.tsx");
const pageActions = [...quoted(pageSource, /type: "([a-z-]+)"/g)].filter((a) => ACTIONS.has(a));
const pageMessages = sends(pageSource);
/** What the page does that no action or message shows. */
const PAGE_SIGNS: readonly [RegExp, Capability][] = [
  // The reducer's `restart` effect restarts ICE on the open connection.
  [/\.rejoined\(/, "restarts"],
  // The joiner of an attempt on another frame version is refused at its join deadline.
  [/joinedAt \+ SETUP_TIMEOUT_MS/, "outdated-refusal"],
];

const actionCapability = ACTION_CAPABILITY as Readonly<Record<string, Capability | null>>;
const messageCapability = MESSAGE_CAPABILITY as Readonly<Record<string, Capability | null>>;

/** The capabilities the page's sending needs. */
const pageNeeds = new Set<Capability>([
  ...pageActions.flatMap((a) => actionCapability[a] ?? []),
  ...pageMessages.flatMap((m) => messageCapability[m] ?? []),
  ...PAGE_SIGNS.filter(([sign]) => sign.test(pageSource)).map(([, capability]) => capability),
]);

// What the controller dispatches and sends for every sender.
const controllerSource = read("packages/transfer/src/sender-controller.ts");
const controllerActions = quoted(controllerSource, /dispatch\([^;]*?\{\s*type: "([a-z-]+)"/g);
const controllerMessages = new Set(sends(controllerSource));

const command = new Set<Capability>(COMMAND_CAPABILITIES);
const gapCapability = (key: string) => key.replace(/^capability:/, "");

test("the reading finds what both senders do", () => {
  assert.ok(ACTIONS.size > 20 && MESSAGES.size > 5);
  for (const shared of ["joined", "receipt", "dropped", "stalled"]) {
    assert.ok(pageActions.includes(shared), `the page dispatches ${shared}`);
    assert.ok(controllerActions.has(shared), `the controller dispatches ${shared}`);
  }
  for (const shared of ["host", "refuse", "path", "resume"]) {
    assert.ok(pageMessages.includes(shared), `the page sends ${shared}`);
    assert.ok(controllerMessages.has(shared), `the controller sends ${shared}`);
  }
  assert.ok(pageNeeds.size >= 3, "the page needs capabilities the command lists as gaps");
});

test("the command sends through the controller with COMMAND_CAPABILITIES", () => {
  // The checks below take the command's behaviour from the controller and COMMAND_CAPABILITIES,
  // which holds only while sender.ts makes the controller with them and does nothing beside it.
  const commandSource = read("apps/cli/src/sender.ts");
  assert.ok(
    between(commandSource, "createSenderController({", "});").includes(
      "capabilities: COMMAND_CAPABILITIES,",
    ),
    "apps/cli/src/sender.ts makes its controller with capabilities: COMMAND_CAPABILITIES.",
  );
  assert.doesNotMatch(
    commandSource,
    /\.send\(|\.subscribe\(/,
    "apps/cli/src/sender.ts sends no message and reads no server message itself.",
  );
  for (const [sign, capability] of PAGE_SIGNS) {
    assert.doesNotMatch(
      commandSource,
      sign,
      `apps/cli/src/sender.ts does itself what the capability "${capability}" stands for.`,
    );
  }
  assert.doesNotMatch(
    commandSource,
    /\bupdate\(|dispatch\(/,
    "apps/cli/src/sender.ts runs no reducer action itself.",
  );
});

test("every action and message the send page uses has its capability", () => {
  const unmapped = [
    ...pageActions.filter((a) => !(a in actionCapability)).map((a) => `action:${a}`),
    ...pageMessages.filter((m) => !(m in messageCapability)).map((m) => `message:${m}`),
  ];
  assert.deepEqual(
    unmapped,
    [],
    "Classify it in ACTION_CAPABILITY or MESSAGE_CAPABILITY in packages/transfer/src/sender-controller.ts.",
  );
});

test("what every sender does, the controller does", () => {
  const unshared = [
    ...pageActions
      .filter((a) => actionCapability[a] === null && !controllerActions.has(a))
      .map((a) => `action:${a}`),
    ...pageMessages
      .filter((m) => messageCapability[m] === null && !controllerMessages.has(m))
      .map((m) => `message:${m}`),
  ];
  assert.deepEqual(
    unshared,
    [],
    "The send page does this, and its capability is null, so the controller must do it for every sender: add it to packages/transfer/src/sender-controller.ts, or give it a capability.",
  );
});

test("everything the send page does, the command does too or lists as a gap", () => {
  const missing = [...pageNeeds].filter(
    (capability) => !command.has(capability) && !(`capability:${capability}` in GAPS),
  );
  assert.deepEqual(
    missing,
    [],
    "The send page does this and the command doesn't. Add it to COMMAND_CAPABILITIES in apps/cli/src/sender.ts, or add a gap with its Linear issue to apps/cli/src/parity.ts.",
  );
});

test("a gap the command has closed leaves the list", () => {
  const keys = Object.keys(GAPS);
  const unknown = keys.filter(
    (key) =>
      !key.startsWith("capability:") ||
      !(ALL_CAPABILITIES as readonly string[]).includes(gapCapability(key)),
  );
  assert.deepEqual(unknown, [], "A gap is keyed capability:<Capability>.");
  const closed = keys.filter((key) => command.has(gapCapability(key) as Capability));
  assert.deepEqual(closed, [], "The command does this now: remove it from GAPS.");
  const gone = keys.filter((key) => !pageNeeds.has(gapCapability(key) as Capability));
  assert.deepEqual(gone, [], "The send page no longer does this: remove it from GAPS.");
});

test("every gap names its issue or why the command never needs it", () => {
  for (const gap of [...Object.values(GAPS), ...OTHER_GAPS]) {
    assert.ok(gap.issue === null || /^FID-\d+$/.test(gap.issue));
    assert.ok(gap.why.length > 10);
  }
});
