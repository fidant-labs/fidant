import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ServerMessage } from "@fidant/protocol";
import type { Recipient, SenderState } from "@fidant/transfer/sender-state";
import { allDelivered, createSender, type Sender, signalingUrlFor } from "./sender.ts";
import { type Fakes, fakes, hasTurn, openInfo, silentChannel } from "./sender-fakes.ts";

type Harness = Fakes & { sender: Sender };

let dir = "";
let harness: Harness | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-sender-"));
  await writeFile(join(dir, "file.txt"), "hello");
});

afterEach(async () => {
  harness?.sender.close();
  harness = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function start(
  relay: boolean,
  setupTimeoutMs?: number,
  rehostAfterMs?: number,
): Promise<Harness> {
  const f = fakes();
  const sender = await createSender({
    ...f.seams,
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    relay,
    log() {},
    ...(setupTimeoutMs !== undefined && { setupTimeoutMs }),
    ...(rehostAfterMs !== undefined && { rehostAfterMs }),
  });
  harness = { ...f, sender };
  return harness;
}

test("fidant.se signals where its pages do, and any other origin on its own /signal", () => {
  assert.equal(signalingUrlFor("https://fidant.se"), "wss://sto.signal.fidant.se/signal");
  assert.equal(signalingUrlFor("https://localhost:8443"), "wss://localhost:8443/signal");
  assert.equal(signalingUrlFor("https://fidant.eu"), "wss://fidant.eu/signal");
});

test("hosts with turn false and no turnLinks without a grant", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const hosts = h.sent.filter((m) => m.t === "host");
  assert.deepEqual(hosts, [
    { t: "host", links: [], turn: false },
    { t: "host", links: [linkId], turn: false },
  ]);
});

test("the first attempt's connection has no TURN server, even with the relay allowed", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, "a1");
  assert.equal(hasTurn(peer.iceServers), false);
  assert.equal(h.configs.length, 1);
  assert.equal(hasTurn(h.configs[0]?.iceServers), false);
});

test("with the relay allowed, a stall grants the link and the next join connects with TURN", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  const before = h.sent.length;
  first.onSetupStalled?.();

  assert.equal(first.closed, true, "the stalled connection is closed");
  assert.deepEqual(h.sent.slice(before), [
    { t: "path", link: linkId, path: "failed" },
    { t: "host", links: [linkId], turn: false, turnLinks: [linkId] },
    { t: "refuse", link: linkId, attempt: "a1", reason: "turn" },
  ]);

  const second = await h.join(linkId, "a2");
  assert.equal(hasTurn(second.iceServers), true);
  assert.equal(h.configs.length, 2);
  assert.equal(hasTurn(h.configs[1]?.iceServers), true, "TURN from the start");
});

test("with the relay refused, a stall reports nothing and the deadline reports the path failed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  const before = h.sent.length;
  first.onSetupStalled?.();

  // No ask, which the command can't answer: the attempt runs on, marked stalled, and the
  // path stays unreported, because the direct route can still open before the deadline.
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(first.closed, false);
  const stalled = h.sender.state().recipients[0];
  assert.equal(stalled?.status, "connecting");
  assert.equal(stalled?.stalled, true);
  assert.equal(stalled?.ask, undefined);

  t.mock.timers.tick(49);
  assert.deepEqual(h.sent.slice(before), [], "nothing before the deadline");
  t.mock.timers.tick(1);
  assert.deepEqual(h.sent.slice(before), [
    { t: "path", link: linkId, path: "failed" },
    { t: "refuse", link: linkId, attempt: "a1", reason: "drop" },
  ]);
  assert.equal(first.closed, true);
  const ended = h.sender.state().recipients[0];
  assert.equal(ended?.status, "waiting");
  assert.equal(ended?.noRelay, true);
  assert.equal(
    h.sent.some((m) => m.t === "host" && m.turnLinks !== undefined),
    false,
  );
  assert.equal(hasTurn(h.configs[0]?.iceServers), false);
});

const ATTEMPT = "AAAAAAAAAAAAAAAAAAAAAA";

test("with the relay refused, a direct route that opens after the stall reports its real path", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = await start(false, 50);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, ATTEMPT);
  h.receive({ t: "turn-up", link: linkId, attempt: ATTEMPT });
  const before = h.sent.length;
  first.onSetupStalled?.();
  // An open channel that never answers: the transfer stays in flight past the deadline.
  first.onOpen?.(silentChannel(), openInfo("direct"));
  t.mock.timers.tick(100);
  // Lets the path promise report.
  await new Promise((resolve) => setImmediate(resolve));
  const after = h.sent.slice(before);
  assert.deepEqual(
    after.filter((m) => m.t === "path"),
    [{ t: "path", link: linkId, path: "direct" }],
  );
  assert.equal(
    after.some((m) => m.t === "refuse"),
    false,
  );
});

test("a stall without a relay up sends nothing and only marks the recipient", async () => {
  const h = await start(false);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  const before = h.sent.length;
  first.onSetupStalled?.();
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.sender.state().recipients[0]?.stalled, true);
});

test("a stall of a replaced connection is ignored", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "left", link: linkId });
  await h.join(linkId, "a2");
  h.receive({ t: "turn-up", link: linkId, attempt: "a2" });
  const before = h.sent.length;
  first.onSetupStalled?.();
  assert.deepEqual(h.sent.slice(before), []);
  assert.equal(h.sender.state().recipients[0]?.status, "connecting");
});

test("a bad-message after a host with turnLinks drops the grants", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const first = await h.join(linkId, "a1");
  h.receive({ t: "turn-up", link: linkId, attempt: "a1" });
  first.onSetupStalled?.();
  h.receive({ t: "error", code: "bad-message" } as ServerMessage);
  h.open();
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
});

test("removing an active recipient closes its connection once and drops its link", async () => {
  const h = await start(true);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const peer = await h.join(linkId, "a1");
  h.sender.remove(linkId);
  assert.equal(peer.closed, true);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [], turn: false });
  assert.equal(h.sender.state().recipients.length, 0);
});

test("allDelivered needs a recipient, and every one delivered", () => {
  const as = (...statuses: Recipient["status"][]): SenderState => ({
    recipients: statuses.map((status) => ({ status }) as Recipient),
  });
  assert.equal(allDelivered(as()), false);
  assert.equal(allDelivered(as("delivered", "failed")), false);
  assert.equal(allDelivered(as("delivered", "receiving")), false);
  assert.equal(allDelivered(as("delivered", "delivered")), true);
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("already-hosted hosts again after the delay, while the server keeps answering it", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  const linkId = h.sender.add("Anna");
  assert.ok(linkId);
  const hosts = () => h.sent.filter((m) => m.t === "host").length;
  const before = hosts();
  h.receive({ t: "error", code: "already-hosted" });
  assert.equal(hosts(), before, "nothing is sent at once");
  await wait(60);
  assert.equal(hosts(), before + 1);
  assert.deepEqual(h.sent.at(-1), { t: "host", links: [linkId], turn: false });
  h.receive({ t: "error", code: "already-hosted" });
  await wait(60);
  assert.equal(hosts(), before + 2);
  // Taken: no answer, so no further host.
  await wait(60);
  assert.equal(hosts(), before + 2);
});

test("close clears a pending re-host", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  h.sender.add("Anna");
  h.receive({ t: "error", code: "already-hosted" });
  const before = h.sent.length;
  h.sender.close();
  await wait(60);
  assert.equal(h.sent.length, before);
});

test("a new socket's host replaces a pending re-host", async () => {
  const h = await start(false, undefined, 20);
  h.open();
  h.sender.add("Anna");
  h.receive({ t: "error", code: "already-hosted" });
  h.open();
  const before = h.sent.length;
  await wait(60);
  assert.equal(h.sent.length, before);
});
