import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ALL_CAPABILITIES as ALL_RECIPIENT_CAPABILITIES,
  type ReceiverCapability,
} from "@fidant/transfer/receiver-controller";
import {
  ACTION_CAPABILITY,
  ALL_CAPABILITIES,
  type Capability,
  MESSAGE_CAPABILITY,
} from "@fidant/transfer/sender-controller";
import { GAPS, OTHER_GAPS, RECIPIENT_GAPS } from "./parity.ts";
import { CLI_CAPABILITIES as CLI_RECIPIENT_CAPABILITIES } from "./receiver.ts";
import { CLI_CAPABILITIES } from "./sender.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  assert.ok(
    from >= 0 && to > from,
    `Expected "${start}" followed by "${end}" in the file this test reads, and did not find them. Restore those markers there, or update the file path and markers where this test calls between().`,
  );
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

const actionCapability = ACTION_CAPABILITY as Readonly<Record<string, Capability | null>>;
const messageCapability = MESSAGE_CAPABILITY as Readonly<Record<string, Capability | null>>;

// The send page and the submit page send through the controller with every capability (checked
// below), so they need them all: ALL_CAPABILITIES is what they do.
const PAGES = ["apps/web/src/pages/send/SendPage.tsx", "apps/web/src/pages/submit/SubmitPage.tsx"];
// Runs the controller each page makes.
const PAGE_HOOK = "apps/web/src/lib/use-sender.ts";
const onlyController = (path: string) =>
  assert.doesNotMatch(
    read(path),
    /\bupdate\(|\.send\(|\.subscribe\(|createSenderPeer|\bsendFile\(|deriveSignalKey/,
    `${path} runs no reducer action, peer or transfer and sends no message itself: the controller does.`,
  );

// What the controller dispatches and sends for every sender, with the peer it starts, which sends `relay`.
const controllerSource = read("packages/transfer/src/sender-controller.ts");
const controllerActions = quoted(controllerSource, /dispatch\([^;]*?\{\s*type: "([a-z-]+)"/g);
const controllerMessages = new Set(sends(controllerSource + read("packages/transfer/src/peer.ts")));

const cli = new Set<Capability>(CLI_CAPABILITIES);
const gapCapability = (key: string) => key.replace(/^capability:/, "");

test("the reading finds what the controller does", () => {
  assert.ok(
    ACTIONS.size > 20 && MESSAGES.size > 5,
    `Read ${ACTIONS.size} sender actions (packages/transfer/src/sender-state.ts) and ${MESSAGES.size} signaling messages (packages/protocol/src/signaling.ts), too few: the type declarations changed shape, so update the ACTIONS and MESSAGES readers in this test.`,
  );
  for (const shared of ["joined", "receipt", "dropped", "stalled"]) {
    assert.ok(
      controllerActions.has(shared),
      `The reader of sender-controller.ts found no dispatch of ${shared}: either the controller stopped dispatching it (restore it) or its dispatch call changed shape (update the controllerActions regex in this test).`,
    );
  }
  for (const shared of ["host", "refuse", "path", "resume"]) {
    assert.ok(
      controllerMessages.has(shared),
      `The reader of sender-controller.ts and peer.ts found no send of ${shared}: either the controller stopped sending it (restore it) or its send call changed shape (update the sends regex in this test).`,
    );
  }
});

for (const page of PAGES) {
  test(`${page} sends through the controller with ALL_CAPABILITIES`, () => {
    // The page needing every capability holds only while it makes the controller with every
    // capability and does nothing beside it.
    const source = read(page);
    assert.ok(
      between(source, "createSenderController({", "});").includes(
        "capabilities: ALL_CAPABILITIES,",
      ),
      `${page} makes its controller with capabilities: ALL_CAPABILITIES.`,
    );
    assert.match(source, /\buseSender\(\{/, `${page} runs its controller through ${PAGE_HOOK}.`);
    onlyController(page);
  });
}

test(`${PAGE_HOOK} does nothing beside the controller`, () => onlyController(PAGE_HOOK));

test("the CLI sends through the controller with CLI_CAPABILITIES", () => {
  // The checks below take the CLI's behaviour from the controller and CLI_CAPABILITIES,
  // which holds only while sender.ts makes the controller with them and does nothing beside it.
  const cliSource = read("apps/cli/src/sender.ts");
  assert.ok(
    between(cliSource, "createSenderController({", "});").includes(
      "capabilities: CLI_CAPABILITIES,",
    ),
    "apps/cli/src/sender.ts makes its controller with capabilities: CLI_CAPABILITIES.",
  );
  assert.doesNotMatch(
    cliSource,
    /\.send\(|\.subscribe\(/,
    "apps/cli/src/sender.ts sends no message and reads no server message itself.",
  );
  assert.doesNotMatch(
    cliSource,
    /\bupdate\(|dispatch\(/,
    "apps/cli/src/sender.ts runs no reducer action itself.",
  );
});

test("what every sender does, the controller does", () => {
  const unshared = [
    ...[...ACTIONS]
      .filter((a) => actionCapability[a] === null && !controllerActions.has(a))
      .map((a) => `action:${a}`),
    ...[...MESSAGES]
      .filter((m) => messageCapability[m] === null && !controllerMessages.has(m))
      .map((m) => `message:${m}`),
  ];
  assert.deepEqual(
    unshared,
    [],
    "Its capability is null, so the controller must do it for every sender: add it to packages/transfer/src/sender-controller.ts, or give it a capability.",
  );
});

test("everything the send page does, the CLI does too or lists as a gap", () => {
  const missing = ALL_CAPABILITIES.filter(
    (capability) => !cli.has(capability) && !(`capability:${capability}` in GAPS),
  );
  assert.deepEqual(
    missing,
    [],
    "The send page does this and the CLI doesn't. Add it to CLI_CAPABILITIES in apps/cli/src/sender.ts, or add a gap with its Linear issue to apps/cli/src/parity.ts.",
  );
});

test("a gap the CLI has closed leaves the list", () => {
  const keys = Object.keys(GAPS);
  const unknown = keys.filter(
    (key) =>
      !key.startsWith("capability:") ||
      !(ALL_CAPABILITIES as readonly string[]).includes(gapCapability(key)),
  );
  assert.deepEqual(unknown, [], "A gap is keyed capability:<Capability>.");
  const closed = keys.filter((key) => cli.has(gapCapability(key) as Capability));
  assert.deepEqual(closed, [], "The CLI does this now: remove it from GAPS.");
});

test("every gap names its issue or why the CLI never needs it", () => {
  for (const gap of [...Object.values(GAPS), ...Object.values(RECIPIENT_GAPS), ...OTHER_GAPS]) {
    assert.ok(
      gap.issue === null || /^FID-\d+$/.test(gap.issue),
      `A gap's issue is its Linear key (FID-<n>), or null when the CLI never needs it: ${gap.issue}`,
    );
    assert.ok(gap.why.length > 10, `A gap says why in more than ten characters: ${gap.why}`);
  }
});

// The recipients: the receive page, which also runs the request page's receiving, and the CLI's
// receive and request, through the receiver controller.
const RECEIVE_PAGE = "apps/web/src/pages/receive/ReceivePage.tsx";
const CLI_RECEIVER = "apps/cli/src/receiver.ts";
const recipients = [
  { path: RECEIVE_PAGE, capabilities: "ALL_CAPABILITIES" },
  { path: CLI_RECEIVER, capabilities: "CLI_CAPABILITIES" },
];
const cliRecipient = new Set<ReceiverCapability>(CLI_RECIPIENT_CAPABILITIES);

for (const { path, capabilities } of recipients) {
  test(`${path} receives through the controller with ${capabilities}`, () => {
    const source = read(path);
    assert.ok(
      between(source, "createReceiverController({", "});").includes(
        `capabilities: ${capabilities},`,
      ),
      `${path} makes its controller with capabilities: ${capabilities}.`,
    );
    assert.doesNotMatch(
      source,
      /\.send\(|\.subscribe\(|createRecipientPeer|deriveSignalKey|deriveRequestSecret|connectSignaling|encodeBase64url|receiveFile\(|takesSender\(/,
      `${path} sends no message, reads no server message, makes no peer, derives no key, runs no receiveFile and holds no pin itself: the controller does.`,
    );
  });
}

test("everything the receive page does, the CLI does too or lists as a gap", () => {
  const missing = ALL_RECIPIENT_CAPABILITIES.filter(
    (capability) =>
      !cliRecipient.has(capability) && !(`capability:${capability}` in RECIPIENT_GAPS),
  );
  assert.deepEqual(
    missing,
    [],
    "The receive page does this and the CLI doesn't. Add it to CLI_CAPABILITIES in apps/cli/src/receiver.ts, or add a gap with its Linear issue to RECIPIENT_GAPS in apps/cli/src/parity.ts.",
  );
});

test("a recipient gap the CLI has closed leaves the list", () => {
  const keys = Object.keys(RECIPIENT_GAPS);
  const unknown = keys.filter(
    (key) =>
      !key.startsWith("capability:") ||
      !(ALL_RECIPIENT_CAPABILITIES as readonly string[]).includes(gapCapability(key)),
  );
  assert.deepEqual(unknown, [], "A recipient gap is keyed capability:<ReceiverCapability>.");
  const closed = keys.filter((key) => cliRecipient.has(gapCapability(key) as ReceiverCapability));
  assert.deepEqual(closed, [], "The CLI does this now: remove it from RECIPIENT_GAPS.");
});

test("only tests import the sender fakes", () => {
  const root = new URL("../../../", import.meta.url);
  const importers = globSync("{apps,packages}/*/src/**/*.{ts,tsx}", { cwd: root })
    .filter((path) => !/\.test\.tsx?$/.test(path) && !path.endsWith("/sender-fakes.ts"))
    .filter((path) =>
      /(?:from\s+|import\s*\(\s*)["'][^"']*sender-fakes/.test(
        readFileSync(new URL(path, root), "utf8"),
      ),
    );
  assert.deepEqual(importers, [], "Only *.test.ts files may import sender-fakes.");
});
