import { constants, createHash, generateKeyPairSync, privateDecrypt, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LINK_ID_PATTERN } from "@fidant/protocol";
import type { Page } from "@playwright/test";
// ponytail: relative imports, not a workspace dependency on the server, for two small functions.
import { relaySecret } from "../../server/src/relay-secret.ts";
import { turnCredentials } from "../../server/src/turn.ts";
import {
  type Actor,
  allowRelay,
  breakableSender,
  canaryFile,
  canaryKey,
  chooseFile,
  clearFinished,
  continueToLinks,
  expect,
  type Leaks,
  type Observed,
  openTraces,
  test,
} from "../src/fixtures.ts";
import { holdSignal, type Signal, signalsOf, tamperSignal } from "../src/interpose.ts";
import { base32Token, type CanaryFile, type SeededRandom } from "../src/leaks/canary.ts";
import { coturnLog, serverStderrLog, serverStdoutLog } from "../src/paths.ts";
import {
  allocations,
  logged,
  peerList,
  relayOnly,
  relayUp,
  since,
  sizeOf,
  watchPeers,
} from "../src/relay.ts";
import { download, takeButton } from "../src/transfer.ts";

// Recipients may use only relay candidates, once over UDP and once over TCP; the leak check scans coturn's log.

test.skip(!process.env.FIDANT_E2E_RELAYS_FILE, "coturn not found; brew install coturn");

// The server checks each relay at startup, and again after every restart, so `loc` is up soon.
test.beforeAll(({ playwright }) => relayUp(playwright));

const sha256Hex = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The signaling messages of type `t` that an actor sent or received so far. */
const signals = async (seen: Observed, type: "frame-sent" | "frame-received", t: string) =>
  (await seen.records()).flatMap((record) => {
    if (record.type !== type) {
      return [];
    }
    const message = JSON.parse(record.payload) as Record<string, unknown>;
    return message.t === t ? [message] : [];
  });

const locUrls = async () => {
  const list = JSON.parse(await readFile(process.env.FIDANT_E2E_RELAYS_FILE ?? "", "utf8"));
  return (list as { id: string; urls: string[] }[]).find(({ id }) => id === "loc")?.urls;
};

type Alerts = {
  beeps: number[];
  notes: { title: string; body?: string; requireInteraction?: boolean; closed: boolean }[];
};
/** Records the page's beeps (oscillator starts per gain node) and notifications; the page is "unfocused" and may notify. */
function recordAlerts() {
  const alerts: Alerts = { beeps: [], notes: [] };
  Object.assign(window, { alerts });
  document.hasFocus = () => false;
  class FakeAudio {
    state = "running";
    currentTime = 0;
    destination = {};
    resume = async () => {};
    createGain = () => {
      alerts.beeps.push(0);
      return { gain: { value: 0 }, connect() {} };
    };
    createOscillator = () => ({
      frequency: { value: 0 },
      connect() {},
      start: () => {
        alerts.beeps.push((alerts.beeps.pop() ?? 0) + 1);
      },
      stop() {},
    });
  }
  class FakeNotification {
    static permission = "granted";
    onclick: unknown;
    note: Alerts["notes"][number];
    constructor(title: string, options: { body?: string; requireInteraction?: boolean } = {}) {
      this.note = { title, ...options, closed: false };
      alerts.notes.push(this.note);
    }
    close() {
      this.note.closed = true;
    }
  }
  Object.assign(window, { AudioContext: FakeAudio, Notification: FakeNotification });
}
const alertsOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { alerts: Alerts }).alerts);

/** Chooses `file` on the send page, with the relay allowed or not, and returns Anna's link. */
async function hostFor(sender: Page, file: CanaryFile, leaks: Leaks, relay = false) {
  await sender.goto("/send");
  await chooseFile(sender, {
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await continueToLinks(sender);
  if (relay) {
    await allowRelay(sender);
  }
  await sender.getByLabel("Who is it for?").fill("Anna");
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
  leaks.watchKey("link secret", new URL(link).hash.slice(1));
  return link;
}

/**
 * Opens a recipient that starts with the relay: its first join is answered with a forged grant, and
 * the `joined` of the next one goes through `edit`.
 */
async function grantedRecipient(
  actor: (name: string) => Promise<Actor>,
  edit: (joined: Signal) => Signal,
): Promise<Page> {
  const { context, page } = await actor("recipient");
  await context.addInitScript(watchPeers, null);
  let joins = 0;
  await tamperSignal(page, (message, sent, toPage) => {
    if (sent && message.t === "join" && ++joins === 1) {
      toPage({ t: "refused", reason: "turn" } as Signal);
      return undefined;
    }
    return message.t === "joined" && !sent ? edit(message) : message;
  });
  return page;
}

for (const transport of ["udp", "tcp"] as const) {
  test(`a transfer forced through the TURN relay over ${transport}`, async ({
    actor,
    leaks,
    canary,
    browserName,
  }) => {
    test.skip(
      browserName === "firefox",
      "Firefox's DTLS sometimes fails when the recipient's side of the relayed route is up first, and the recipient then has to press Try again (0209)",
    );
    const stdoutStart = await sizeOf(serverStdoutLog);
    const coturnStart = await sizeOf(coturnLog);
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));

    const sender = await relayOnly(actor, "sender", transport);
    await sender.context().addInitScript(recordAlerts);
    await sender.goto("/send");
    await chooseFile(sender, {
      name: file.name,
      mimeType: file.mime,
      buffer: file.bytes,
    });
    await continueToLinks(sender);
    await allowRelay(sender);
    await sender.getByLabel("Who is it for?").fill("Anna");
    await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
    const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
    leaks.watchKey("link secret", new URL(link).hash.slice(1));

    const recipient = await relayOnly(actor, "recipient", transport);
    await recipient.goto(link);
    const downloading = recipient.waitForEvent("download", { timeout: 60_000 });
    const downloadButton = takeButton(recipient);
    await expect(downloadButton).toBeVisible({ timeout: 45_000 });
    await downloadButton.click();
    await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible({
      timeout: 30_000,
    });
    const download = await downloading;
    expect(sha256Hex(await readFile(await download.path()))).toBe(sha256Hex(file.bytes));

    for (const page of [sender, recipient]) {
      const log = await openTraces(page);
      await expect(log).toContainText(/Connection, [^:]*: Route: through our relay\./);
      await expect(log).toContainText(
        "Relay, Memory, not kept: Carries the encrypted data between the two browsers.",
      );
      await expect(log).not.toContainText("Route: direct");
      // The log and the connection line also say "through our relay".
      await expect(page.getByText("Through our relay", { exact: true })).toBeVisible();
      if (page === sender) {
        await expect(
          page.getByText("Delivered through Anna's link", { exact: true }),
        ).toBeVisible();
      }
      // The receive page also explains the relay, with nothing to open.
      if (page === recipient) {
        await expect(
          page.getByText("So some or all of it goes through our relay in Stockholm."),
        ).toBeVisible();
      }
      await expect(page.getByRole("link", { name: /More about how it works/ })).toHaveAttribute(
        "href",
        "/how/relay",
      );
      // The only ICE servers the page was given are loc's, on the local coturn.
      const urls = await peerList(page, "iceUrls");
      expect(urls?.length).toBeGreaterThan(0);
      expect(new Set(urls)).toEqual(new Set(await locUrls()));
      // WebKit's stats name no protocol; watchPeers offers only this transport's TURN URLs.
      const path = browserName === "webkit" ? "relay/" : `relay/${transport}`;
      await expect.poll(() => peerList(page, "relayPaths")).toEqual([path]);
    }

    // The sender reports the path, so the server logs it, about a second after the channel opens.
    await expect.poll(() => logged(stdoutStart, '{"event":"path","path":"relay"}')).toBe(true);
    // coturn allocated relay addresses for the browsers.
    expect((await allocations(coturnStart)).length).toBeGreaterThan(0);
    // The sender ticked the box, so its page never asked: no beep, and no ask among the
    // notifications (the delivered one is fine).
    const alerts = await alertsOf(sender);
    expect(alerts.beeps).toEqual([]);
    expect(alerts.notes.filter((note) => note.title === "A link is waiting for you")).toEqual([]);
  });
}

test("the relay list: the wrong secret is down, each relay gets its own sealed secret", async ({
  page,
  request,
}) => {
  const status = await request.get("/relay-status");
  expect(status.headers()["content-type"]).toBe("application/json");
  expect(status.headers()["cache-control"]).toBe("no-store");
  expect(await status.json()).toEqual([
    { id: "bad", up: false },
    { id: "loc", up: true },
  ]);

  const master = (await readFile(process.env.FIDANT_E2E_RELAY_MASTER_FILE ?? "", "utf8")).trim();
  // Both relays are on the local coturn, so the server's certificate read keeps its key for each.
  const certKey = await readFile(
    join(dirname(process.env.FIDANT_E2E_RELAYS_FILE ?? ""), "turn.key"),
  );
  const relayKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = relayKey.publicKey.export({ type: "spki", format: "pem" }).toString();
  const secrets: Record<string, string> = { master };
  for (const id of ["bad", "loc"]) {
    const statement = Buffer.from(`fidant-relay-key v1\n${id}\n${pem}`);
    const response = await request.post(`/relay-secret/${id}`, {
      headers: { "content-type": "text/plain" },
      data: `${sign("sha256", statement, certKey).toString("base64")}\n${pem}`,
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
    expect(response.headers()["cache-control"]).toBe("no-store");
    const body = await response.text();
    expect(/^[A-Za-z0-9+/]+={0,2}\n$/.test(body), `${id}'s hand-out is base64 and LF`).toBe(true);
    const opened = privateDecrypt(
      { key: relayKey.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
      Buffer.from(body, "base64"),
    ).toString();
    secrets[id] = relaySecret(master, id);
    expect(opened === secrets[id], `${id}'s hand-out opens to ${id}'s secret`).toBe(true);
  }
  expect((await request.get("/relay-secret/loc")).status()).toBe(405);
  expect((await request.post("/relay-secret/nope")).status()).toBe(404);

  // Neither route logs, so an upgrade on a wrong path writes a line that proves the log is current.
  const stdoutStart = await sizeOf(serverStdoutLog);
  await page.goto("/");
  await page.evaluate(
    () =>
      new Promise((done) => {
        new WebSocket(`wss://${location.host}/not-signal`).onclose = done;
      }),
  );
  await expect
    .poll(() => logged(stdoutStart, '{"event":"upgrade-rejected","reason":"path"}'))
    .toBe(true);
  const logs = (
    await Promise.all([serverStdoutLog, serverStderrLog].map((log) => readFile(log, "utf8")))
  ).join("\n");
  for (const [name, secret] of Object.entries(secrets)) {
    expect(logs.includes(secret), `the ${name} secret in the server logs`).toBe(false);
  }
});

/**
 * Brings a sender (relay off, alerts recorded, clock faked) and a recipient that may use only
 * relay candidates to the ask: the recipient waits and the sender's Allow button shows.
 * `beforeLoad` runs on the sender's page before it loads, to register routes.
 */
async function asked(
  actor: (name: string) => Promise<Actor>,
  observed: (name: string) => Observed,
  leaks: Leaks,
  canary: SeededRandom,
  beforeLoad?: (sender: Page) => Promise<unknown>,
) {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 100_001 }));

  const { context, page: sender } = await actor("sender");
  await context.addInitScript(watchPeers, null);
  await context.addInitScript(recordAlerts);
  await sender.clock.install();
  await beforeLoad?.(sender);
  await sender.goto("/send");
  await chooseFile(sender, {
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await continueToLinks(sender);
  // The relay is off unless the sender allows it.
  await sender.getByLabel("Who is it for?").fill("Anna");
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
  leaks.watchKey("link secret", new URL(link).hash.slice(1));
  const hosts = () => signals(observed("sender"), "frame-sent", "host");
  await expect.poll(async () => (await hosts()).at(-1)?.turn).toBe(false);
  expect((await hosts()).every((host) => !("turnLinks" in host))).toBe(true);

  const recipient = await relayOnly(actor, "recipient", "udp");
  await recipient.clock.install();
  await recipient.goto(link);
  for (const page of [sender, recipient]) {
    await expect.poll(async () => (await peerList(page, "peerStates"))?.length).toBeGreaterThan(0);
  }
  // The recipient's page waits from 3 s after its answer, on its own faked clock.
  const waiting = recipient.getByText(
    "Couldn't connect directly. Waiting for the sender to allow our relay.",
  );
  await expect(async () => {
    await recipient.clock.fastForward(3000);
    await expect(waiting).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(recipient.getByRole("button", { name: "Try again" })).toHaveCount(0);
  // The sender's page asks 3 s after the answer; its clock is faked, so no real wait.
  const allow = sender.getByRole("button", { name: "Allow our relay for Anna", exact: true });
  await expect(async () => {
    await sender.clock.fastForward(3000);
    await expect(allow).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(
    sender.getByRole("list", { name: "Recipients" }).getByText("couldn't connect directly"),
  ).toBeVisible();
  await expect(allow).not.toBeFocused();
  // A question, not a failure: only a failure's line is red.
  await expect(sender.locator("[data-status]")).not.toHaveClass(/text-destructive/);
  // What the page said when the link was added is gone, or it would contradict the ask.
  await expect(
    sender.locator("p.sr-only[role=status]", { hasText: "Waiting for Anna's link" }),
  ).toHaveCount(0);
  const linkId = (await hosts()).at(-1)?.links;
  return { file, sender, recipient, allow, linkId, hosts };
}

/**
 * Init script: withholds the page's server-reflexive candidates, so its only address is a private
 * one, which the relay refuses. A recipient that can use only the relay then has no pair left.
 */
function onlyPrivateAddress() {
  const Native = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class extends Native {
    constructor(config?: RTCConfiguration) {
      super(config);
      this.addEventListener("icecandidate", (event) => {
        if (event.candidate?.candidate.includes(" typ srflx")) {
          event.stopImmediatePropagation();
        }
      });
    }
  };
}

test("a sender who is asked and allows the relay: no credentials before, the relay after", async ({
  actor,
  observed,
  leaks,
  canary,
  browserName,
}) => {
  const stdoutStart = await sizeOf(serverStdoutLog);
  const coturnStart = await sizeOf(coturnLog);
  const { file, sender, recipient, allow, linkId, hosts } = await asked(
    actor,
    observed,
    leaks,
    canary,
    (page) => page.addInitScript(onlyPrivateAddress),
  );

  // The alerts: one beep now, two a minute later, three five minutes after the ask, with fixed text.
  const fixed = {
    title: "A link is waiting for you",
    body: "It couldn't connect directly. Open Fidant to allow our relay.",
  };
  await expect.poll(async () => (await alertsOf(sender)).beeps).toEqual([1]);
  await sender.clock.fastForward(60_000);
  await expect.poll(async () => (await alertsOf(sender)).beeps).toEqual([1, 2]);
  await sender.clock.fastForward(240_000);
  await expect.poll(async () => (await alertsOf(sender)).beeps).toEqual([1, 2, 3]);
  const { notes } = await alertsOf(sender);
  expect(notes.map(({ title, body }) => ({ title, body }))).toEqual([fixed, fixed, fixed]);
  expect(notes.map((note) => note.requireInteraction)).toEqual([false, false, true]);
  expect(notes.map((note) => note.closed)).toEqual([true, true, false]);

  await expect(takeButton(recipient)).toHaveCount(0);
  for (const page of [sender, recipient]) {
    const states = await peerList(page, "peerStates");
    expect(states?.length, "peer connections made").toBeGreaterThan(0);
    expect(states).not.toContain("connected");
    // loc lists no stun: URL (apps/e2e/src/stack/coturn.ts), so the app gives the pages no ICE
    // server. `iceUrls` leaves out the one src/stun.ts adds in WebKit.
    expect(await peerList(page, "iceUrls")).toEqual([]);
  }

  // No relay credentials, before the grant below legitimately hands them out.
  for (const name of ["sender", "recipient"]) {
    const joined = await signals(observed(name), "frame-received", "joined");
    expect(joined.length, `joined frames for ${name}`).toBeGreaterThan(0);
    for (const message of joined) {
      expect(message.turn).toBe(false);
      expect(message.iceServers).toEqual([]);
      expect(JSON.stringify(message)).not.toMatch(/username|credential/);
    }
  }
  expect(await allocations(coturnStart)).toEqual([]);
  await expect.poll(() => logged(stdoutStart, '{"event":"path","path":"failed"}')).toBe(true);

  await allow.click();
  await expect(allow).toHaveCount(0);
  await expect(sender.locator("[data-status]")).toBeFocused();
  // Allowing ends the alerts: the open notification closes.
  await expect.poll(async () => (await alertsOf(sender)).notes[2]?.closed).toBe(true);
  // The grant goes out on `host` before the refusal that ends the waiting attempt.
  await expect.poll(async () => (await hosts()).at(-1)?.turnLinks).toEqual(linkId);
  const sent = (await observed("sender").records()).flatMap((record) =>
    record.type === "frame-sent" ? [JSON.parse(record.payload) as Record<string, unknown>] : [],
  );
  const refusal = sent.findIndex((message) => message.t === "refuse" && message.reason === "turn");
  expect(refusal).toBeGreaterThan(sent.findIndex((message) => "turnLinks" in message));
  // The recipient's page joins again by itself: nothing is pressed there before Download. Its ICE
  // fails at once, since the relay refuses the sender's only address, and the page waits for the
  // sender to add its relay, 3 s after the answer on its faked clock (FID-869). WebKit doesn't
  // report that failure.
  if (browserName !== "webkit") {
    await expect.poll(() => peerList(recipient, "peerStates")).toContain("failed");
  }
  await sender.clock.fastForward(3000);
  const download = takeButton(recipient);
  await expect(download).toBeVisible({ timeout: 30_000 });
  const downloading = recipient.waitForEvent("download", { timeout: 60_000 });
  await download.click();
  await expect(recipient.getByText("this is exactly the file that was sent")).toBeVisible({
    timeout: 30_000,
  });
  expect(sha256Hex(await readFile(await (await downloading).path()))).toBe(sha256Hex(file.bytes));
  await expect(recipient.getByText("Through our relay", { exact: true })).toBeVisible();
  const log = (await since(serverStdoutLog, stdoutStart)).toString();
  expect(log).toContain('{"event":"path","path":"failed"}');
  expect(log).not.toContain('"reason":"turn"');

  // The tab remembers the grant for a reload, until the finished transfer is cleared.
  expect(await recipient.evaluate(() => Object.keys(sessionStorage))).toEqual([
    `grant:${(linkId as string[])[0]}`,
  ]);
  await clearFinished(recipient, true);
  expect(await recipient.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
});

test("a sender whose browser may use only the relay is asked too, and sends through it", async ({
  actor,
  leaks,
  canary,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 100_001 }));
  const sender = await relayOnly(actor, "sender", "udp");
  const link = await hostFor(sender, file, leaks);
  const recipient = await relayOnly(actor, "recipient", "udp");
  await recipient.goto(link);
  await sender
    .getByRole("button", { name: "Allow our relay for Anna", exact: true })
    .click({ timeout: 15_000 });
  await expect(takeButton(recipient)).toBeVisible({ timeout: 30_000 });
  expect(sha256Hex(await download(recipient, file))).toBe(sha256Hex(file.bytes));
  await expect(sender.getByText("Through our relay", { exact: true })).toBeVisible();
});

test("a sender who allows the relay hears no more alerts, even ten minutes on", async ({
  actor,
  observed,
  leaks,
  canary,
}) => {
  // The refusal that ends the waiting attempt is held: the recipient would rejoin within
  // milliseconds of Allow, and the sender's new connection arms its 20 s setup timeout
  // (SETUP_TIMEOUT_MS) on the faked clock, which the ten-minute jump below would fire.
  let route: Awaited<ReturnType<typeof holdSignal>> | undefined;
  const { sender, recipient, allow, linkId, hosts } = await asked(
    actor,
    observed,
    leaks,
    canary,
    async (page) => {
      route = await holdSignal(
        page,
        (message, sent) => sent && message.t === "refuse" && message.reason === "turn",
      );
    },
  );
  await expect.poll(async () => (await alertsOf(sender)).beeps).toEqual([1]);

  await allow.click();
  await expect(allow).toHaveCount(0);
  await expect.poll(async () => (await hosts()).at(-1)?.turnLinks).toEqual(linkId);
  await expect.poll(() => route?.held(), "the held refusal").toBe(1);
  // The open notification closes. Preact stops the alerts after the next frame, on the faked
  // clock too, so the jump below waits for that: it fires due timers only once, and a stop
  // still pending would let the minute's alert go off first.
  await expect.poll(async () => (await alertsOf(sender)).notes[0]?.closed).toBe(true);
  // Past the second and third alerts, a minute and five minutes after the ask: neither goes off.
  await sender.clock.fastForward(600_000);
  const { beeps, notes } = await alertsOf(sender);
  expect(beeps).toEqual([1]);
  expect(notes.length, "notifications").toBe(1);

  route?.release();
  await expect(takeButton(recipient)).toBeVisible({
    timeout: 30_000,
  });
});

test("a sender whose grant a rolled-back server refuses hosts its links again without it", async ({
  actor,
  observed,
  leaks,
  canary,
}) => {
  // A server from before 0036, as after a rollback, answers a `host` with `turnLinks` with
  // `bad-message` and closes the socket. This route plays that part and passes the rest on. The
  // page puts the first refusal down to `owner`, which is newer (0215), and drops the grant next.
  const sockets: Record<string, unknown>[][] = [];
  let refusals = 0;
  const { sender, allow, linkId } = await asked(actor, observed, leaks, canary, (page) =>
    page.routeWebSocket("/signal", (ws) => {
      const server = ws.connectToServer();
      const hosts: Record<string, unknown>[] = [];
      sockets.push(hosts);
      let closed = false;
      ws.onMessage((text) => {
        // The page's `host` without the grants can still go out on the socket closed below.
        if (closed) {
          return;
        }
        const message = JSON.parse(text.toString()) as Record<string, unknown>;
        if (message.t === "host") {
          hosts.push(message);
          if ("turnLinks" in message) {
            refusals += 1;
            closed = true;
            ws.send(JSON.stringify({ t: "error", code: "bad-message" }));
            void ws.close({ code: 1008 });
            void server.close({ code: 1008 });
            return;
          }
        }
        server.send(text);
      });
      server.onMessage((text) => {
        if (!closed) {
          ws.send(text);
        }
      });
    }),
  );
  expect(sockets.length, "sockets before the grant").toBe(1);

  await allow.click();
  await expect.poll(() => refusals).toBe(1);
  // The page reconnects after its retry delay, on its faked clock, and hosts the same link
  // without `owner`, and then without the grant.
  await expect(async () => {
    await sender.clock.fastForward(1000);
    expect(sockets[2]?.length ?? 0).toBeGreaterThan(0);
  }).toPass();
  const host = { t: "host", links: linkId, turn: false };
  expect(sockets[1]?.[0]).toEqual({ ...host, turnLinks: linkId });
  expect(sockets[2]?.[0]).toEqual(host);
  // No loop: later sockets are never refused again.
  await sender.clock.fastForward(60_000);
  expect(refusals).toBe(2);
  expect(sockets.length, "sockets after the grant").toBe(3);
  await expect(sender.getByText("Lost the connection to the server", { exact: false })).toHaveCount(
    0,
  );
});

for (const end of ["leaves", "is removed"] as const) {
  test(`a sender whose asking recipient ${end} hears no more alerts`, async ({
    actor,
    observed,
    leaks,
    canary,
  }) => {
    const { sender, recipient, allow } = await asked(actor, observed, leaks, canary);
    await expect.poll(async () => (await alertsOf(sender)).beeps).toEqual([1]);

    if (end === "leaves") {
      await allow.focus();
      // Closing the tab closes its socket cleanly, so the server tells the sender `left` at once.
      await recipient.close();
    } else {
      await sender.getByRole("button", { name: "Remove Anna", exact: true }).click();
    }
    await expect(allow).toHaveCount(0);
    if (end === "leaves") {
      // The button went without a press, and the card's status line has the focus it held.
      await expect(sender.locator("[data-status]")).toBeFocused();
    }
    // The open notification closes, and the alerts a minute and five minutes on never go off.
    await expect.poll(async () => (await alertsOf(sender)).notes[0]?.closed).toBe(true);
    await sender.clock.fastForward(300_000);
    const { beeps, notes } = await alertsOf(sender);
    expect(beeps).toEqual([1]);
    expect(notes.length, "notifications").toBe(1);
  });
}

test("a sender who ticks the box after the recipient joined is never asked", async ({
  actor,
  observed,
  leaks,
  canary,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));

  const { context, page: sender } = await actor("sender");
  await context.addInitScript(watchPeers, null);
  await context.addInitScript(recordAlerts);
  await sender.clock.install();
  await sender.goto("/send");
  await chooseFile(sender, {
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await continueToLinks(sender);
  await sender.getByLabel("Who is it for?").fill("Anna");
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
  leaks.watchKey("link secret", new URL(link).hash.slice(1));
  const hosts = () => signals(observed("sender"), "frame-sent", "host");

  // The recipient joins with the relay off, and its commit waits, so neither page starts to stall.
  const recipient = await relayOnly(actor, "recipient", "udp");
  const route = await holdSignal(recipient, (message, sent) => sent && message.t === "relay");
  await recipient.goto(link);
  await expect
    .poll(async () => (await signals(observed("sender"), "frame-received", "joined")).length)
    .toBeGreaterThan(0);
  const [joined] = await signals(observed("sender"), "frame-received", "joined");
  expect(joined?.turn).toBe(false);

  // The sender allows the relay before the attempt stalls, then the attempt goes on and stalls.
  await expect.poll(() => route.held(), "the recipient's held signals").toBeGreaterThan(0);
  await allowRelay(sender);
  route.release();
  const refusals = async () =>
    (await signals(observed("sender"), "frame-sent", "refuse")).filter(
      (message) => message.reason === "turn",
    );
  await expect(async () => {
    await sender.clock.fastForward(3000);
    expect((await refusals()).length).toBeGreaterThan(0);
  }).toPass();

  // The stall ends the attempt with the relay instead of an ask: no button, no beep, no notification.
  await expect(sender.getByRole("button", { name: /Allow our relay/ })).toHaveCount(0);
  expect(await alertsOf(sender)).toEqual({ beeps: [], notes: [] });
  // The grant goes out on `host` before the refusal that ends the stalled attempt.
  const linkId = (await hosts()).at(-1)?.links;
  expect((await hosts()).at(-1)?.turnLinks).toEqual(linkId);
  const sent = (await observed("sender").records()).flatMap((record) =>
    record.type === "frame-sent" ? [JSON.parse(record.payload) as Record<string, unknown>] : [],
  );
  const refusal = sent.findIndex((message) => message.t === "refuse" && message.reason === "turn");
  expect(refusal).toBeGreaterThan(sent.findIndex((message) => "turnLinks" in message));
  // The recipient's page joins again with the relay, by itself.
  await expect(takeButton(recipient)).toBeVisible({
    timeout: 30_000,
  });
});

test("a recipient whose direct route connects while it waits for the relay leaves the wait", async ({
  actor,
  observed,
  leaks,
  canary,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 100_001 }));

  const { page: sender } = await actor("sender");
  await sender.addInitScript(breakableSender);
  // Without `turn-up` the sender's own stall keeps its connection instead of ending the attempt.
  // Its `refuse` after the cut is dropped too, so only the dead peer tells the recipient's page.
  await tamperSignal(sender, (message, sent) =>
    (sent ? message.t === "refuse" : message.t === "turn-up") ? undefined : message,
  );
  await sender.goto("/send");
  await chooseFile(sender, {
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await continueToLinks(sender);
  await sender.getByLabel("Who is it for?").fill("Anna");
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
  leaks.watchKey("link secret", new URL(link).hash.slice(1));

  const { context, page: recipient } = await actor("recipient");
  await context.addInitScript(watchPeers, null);
  await recipient.clock.install();
  // Both pages' candidates wait, so neither page can reach the other, and the recipient's page
  // stalls 3 s after its answer. The version markers, the commit, the offer and the answer pass.
  const opened = signalsOf(link);
  let attempt = "";
  const route = await holdSignal(recipient, async (message, sent) => {
    if (message.t === "join") {
      attempt ||= message.attempt ?? "";
    }
    if (message.t !== "relay") {
      return false;
    }
    const payload = await opened.open(attempt, sent ? "r" : "s", message.data);
    const candidate = payload.candidate as { candidate?: string } | null | undefined;
    return payload.kind === "ice" && candidate?.candidate !== "";
  });
  await recipient.goto(link);
  const waiting = recipient.getByText(
    "Couldn't connect directly. Waiting for the sender to allow our relay.",
  );
  await expect(async () => {
    await recipient.clock.fastForward(3000);
    await expect(waiting).toBeVisible({ timeout: 500 });
  }).toPass();

  // A minute into the wait the page says to contact the sender, and sends nothing about it.
  const contact = recipient.getByText("Contact the sender and ask them to check Fidant");
  const sent = async () =>
    (await observed("recipient").records()).filter((record) => record.type === "frame-sent").length;
  // Preact starts the minute after the next frame, which is on the faked clock too.
  await recipient.clock.runFor(100);
  await recipient.clock.fastForward(50_000);
  await expect(contact).toHaveCount(0);
  const before = await sent();
  await recipient.clock.fastForward(10_000);
  await expect(contact).toBeVisible();
  expect(await sent()).toBe(before);

  // The direct route connects late: the waiting text goes, and Download comes with no click.
  route.release();
  const download = takeButton(recipient);
  await expect(download).toBeVisible({ timeout: 30_000 });
  await expect(waiting).toHaveCount(0);
  await expect(contact).toHaveCount(0);

  // The page dropped the wait for the connection it got, so losing it says so. (The "connecting"
  // view that onOpen sets can't be pinned: the next view replaces it at once.) With lost() keeping
  // the dead peer on `attempt.asking` instead of keepsDeadPeer, this fails.
  await sender.evaluate(() => {
    (globalThis as { stalled?: boolean }).stalled = true;
  });
  await download.click();
  await expect(recipient.getByRole("heading", { name: "Downloading…" })).toBeVisible();
  await sender.evaluate(() => (globalThis as { cut?: () => void }).cut?.());
  await expect(recipient.getByText("The connection to the sender was lost")).toBeVisible();
  await expect(recipient.getByRole("button", { name: "Try again" })).toBeVisible();
});

// Our server forwards `refused`, so it can forge one with `turn` and make the recipient's page
// connect again without a click. Each new connection is another guess at the check number
// (0017-check-number.md), so 0036 bounds these restarts at 4 per click, counted apart from rejoins.
test("a recipient's page restarts at most 4 times on a forged relay refusal, then needs a click", async ({
  actor,
  leaks,
  canary,
  baseURL,
}) => {
  const secret = canaryKey(canary.fork("secret")).text;
  leaks.watchKey("link secret", secret);
  const linkId = canary.fork("link id").bytes(16).toString("base64url");
  const { page: recipient } = await actor("recipient");
  // No server behind the socket: every `join` gets a refusal of the relay at once.
  const joins: string[] = [];
  await recipient.routeWebSocket("/signal", (ws) => {
    ws.onMessage((text) => {
      const message = JSON.parse(text.toString()) as Signal;
      if (message.t === "join") {
        joins.push(message.attempt ?? "");
        ws.send(JSON.stringify({ t: "refused", reason: "turn" }));
      }
    });
  });
  await recipient.goto(`${baseURL}/r/${linkId}#${secret}`);
  const failed = recipient.getByText("Couldn't connect to the sender's device");
  await expect(failed).toBeVisible();
  // The first attempt and 4 restarts, each a new attempt.
  expect(joins.length, "joins before the click").toBe(5);
  expect(new Set(joins).size, "distinct attempts").toBe(5);

  // A click allows 4 more.
  await recipient.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => joins.length).toBe(10);
  await expect(failed).toBeVisible();
  expect(new Set(joins).size, "distinct attempts").toBe(10);
  expect(joins.length, "joins after the click").toBe(10);
});

const relayAdded = "Added to this connection, so it can see both browsers' IP addresses";

// Our server sends `refused` and `joined` in plain text, so it can forge a grant on any link and name
// a relay with working credentials. The sender's offer, sealed, says that it allowed none (0167).
test("a recipient given a relay the sender never allowed gets the file directly and reserves no address", async ({
  actor,
  leaks,
  canary,
}) => {
  const coturnStart = await sizeOf(coturnLog);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const { page: sender } = await actor("sender");
  const link = await hostFor(sender, file, leaks);

  const master = (await readFile(process.env.FIDANT_E2E_RELAY_MASTER_FILE ?? "", "utf8")).trim();
  const relay = {
    urls: await locUrls(),
    ...turnCredentials(relaySecret(master, "loc"), Date.now(), "forged"),
  };
  const recipient = await grantedRecipient(
    actor,
    (joined) => ({ ...joined, turn: true, iceServers: [relay] }) as Signal,
  );
  await recipient.goto(link);
  expect(sha256Hex(await download(recipient, file))).toBe(sha256Hex(file.bytes));
  expect(await peerList(recipient, "iceUrls"), "the page was given the relay").toContain(
    relay.urls?.[0],
  );
  const log = await openTraces(recipient);
  await expect(log).toContainText(/Connection, [^:]*: Route: /);
  await expect(log).not.toContainText("Route: through our relay");
  await expect(log).not.toContainText(relayAdded);
  // Only this test's: another worker's transfers may use the relay meanwhile.
  const forged = (await allocations(coturnStart)).filter((line) => line.includes(":forged>"));
  expect(forged).toEqual([]);
});

// The page's signaling client drops a relay it doesn't name (signaling-client.ts), as a page opened
// before that relay was added does. Its offer still says that the sender allows the relay (0167).
test("a sender whose page doesn't know the relay it allowed still sends to a recipient that starts with it", async ({
  actor,
  leaks,
  canary,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const { context, page: sender } = await actor("sender");
  await context.addInitScript(watchPeers, null);
  await tamperSignal(sender, (message, sent) =>
    message.t === "joined" && !sent
      ? ({ ...message, turn: false, iceServers: [] } as Signal)
      : message,
  );
  const link = await hostFor(sender, file, leaks, true);

  const recipient = await grantedRecipient(actor, (joined) => joined);
  await recipient.goto(link);
  expect(sha256Hex(await download(recipient, file))).toBe(sha256Hex(file.bytes));
  expect(await peerList(sender, "iceUrls"), "the sender has no relay").toEqual([]);
  expect(await peerList(recipient, "iceUrls")).toContain((await locUrls())?.[0]);
  await expect(await openTraces(recipient)).toContainText(relayAdded);
});

test("a sender whose setup fails with the relay off shows a failed connection", async ({
  actor,
  leaks,
  canary,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const { context, page: sender } = await actor("sender");
  await context.addInitScript(() => {
    RTCPeerConnection.prototype.setLocalDescription = () =>
      Promise.reject(new DOMException("injected", "OperationError"));
  });
  await sender.goto("/send");
  await chooseFile(sender, {
    name: file.name,
    mimeType: file.mime,
    buffer: file.bytes,
  });
  await continueToLinks(sender);
  await sender.getByLabel("Who is it for?").fill("Anna");
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
  leaks.watchKey("link secret", new URL(link).hash.slice(1));

  const recipient = await relayOnly(actor, "recipient", "udp");
  await recipient.goto(link);
  // The attempt ended before it could stall, so the relay isn't blamed and nothing is asked.
  const card = sender.getByRole("list", { name: "Recipients" });
  await expect(card.getByText("couldn't connect to your device")).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByText("couldn't connect directly")).toHaveCount(0);
  await expect(sender.getByRole("button", { name: /Allow our relay/ })).toHaveCount(0);
});

/** A request for one text, on a page that can use only the relay, and its link. */
async function textRequest(
  actor: (name: string) => Promise<Actor>,
  label: string,
  who: "Person" | "Group" = "Person",
) {
  const page = await relayOnly(actor, "recipient", "udp");
  await page.goto("/request");
  await page.getByRole("button", { name: "Add a text field" }).click();
  await page.getByLabel("Label", { exact: true }).fill(label);
  await page.getByRole("button", { name: "Continue" }).click();
  if (who === "Group") {
    await page.getByRole("radio", { name: "A group" }).check();
  }
  await page.getByRole("button", { name: "Add link" }).click();
  const shown = page.getByRole("status", { name: `Request link for ${who} 1` });
  await expect(shown).toHaveText(/\/s\//);
  return { page, link: (await shown.textContent()) ?? "" };
}

test("the submit page asks for the relay before the requester's form can arrive", async ({
  actor,
  leaks,
  canary,
}) => {
  const label = `Access code ${base32Token(canary.fork("label"), 8)}`;
  leaks.watchText("label", label);
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);

  const { page, link } = await textRequest(actor, label);
  const { pathname } = new URL(link);

  // Step 1 asks by itself: no form, no step 2 and nothing to submit yet (decision 0137).
  const { page: sender } = await actor("sender");
  await sender.goto(link);
  const allow = sender.getByRole("button", { name: "Allow our relay", exact: true });
  await expect(allow).toBeVisible({ timeout: 15_000 });
  const ask = sender.locator("p[aria-live]", {
    hasText:
      "Couldn't connect directly to the requester's page, so nothing has been delivered yet.",
  });
  await expect(ask).toBeVisible();
  await expect(ask).not.toHaveClass(/text-destructive/);
  await expect(sender.getByRole("button", { name: "Submit", exact: true })).toHaveCount(0);
  await expect(sender.getByText("Step 2 of 2", { exact: true })).toHaveCount(0);

  // Allowed, the form arrives over the relay, and what is filled in goes the same way.
  await allow.click();
  await expect(sender.getByRole("heading", { level: 1 })).toBeFocused();
  await sender.getByLabel(label).fill(text, { timeout: 30_000 });
  await expect(allow).toHaveCount(0);
  await sender.getByRole("button", { name: "Submit", exact: true }).click();
  const step2 = sender.getByRole("region", { name: "Your submission" });
  await expect(step2.getByText("Delivered to the requester's page")).toBeVisible({
    timeout: 30_000,
  });
  await expect(step2.getByText("Through our relay")).toBeVisible();

  // The requester's page remembers the grant for its link until the finished request is cleared.
  await expect(page.getByText(text)).toBeVisible();
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([
    `grant:${pathname.slice("/s/".length)}`,
  ]);
  await clearFinished(page, true);
  expect(await page.evaluate(() => Object.keys(sessionStorage))).toEqual([]);
});

test("a group's submit page asks for the relay once, for the form and the answer", async ({
  actor,
  leaks,
  canary,
}) => {
  const label = `Lunch order ${base32Token(canary.fork("label"), 8)}`;
  leaks.watchText("label", label);
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const { page, link } = await textRequest(actor, label, "Group");

  const { page: sender } = await actor("sender");
  await sender.goto(link);
  const allow = sender.getByRole("button", { name: "Allow our relay", exact: true });
  await allow.click({ timeout: 15_000 });
  await sender.getByLabel(label).fill(text, { timeout: 30_000 });
  await sender.getByRole("button", { name: "Submit", exact: true }).click();

  const step2 = sender.getByRole("region", { name: "Your submission" });
  const delivered = step2.getByText("Delivered to the requester's page");
  await expect(delivered.or(allow)).toBeVisible({ timeout: 30_000 });
  await expect(allow).toHaveCount(0);
  await expect(step2.getByText("Through our relay")).toBeVisible();
  await expect(page.getByText(text)).toBeVisible();
});

test("a yes to the relay on a group's submit page ends with Remove submission", async ({
  actor,
  observed,
  leaks,
  canary,
}) => {
  const label = `Lunch order ${base32Token(canary.fork("label"), 8)}`;
  leaks.watchText("label", label);
  const text = base32Token(canary.fork("text"), 40);
  leaks.watchContent("text", text);
  const { page, link } = await textRequest(actor, label, "Group");
  const linkId = new URL(link).pathname.slice("/s/".length);

  const { page: sender } = await actor("sender");
  await sender.goto(link);
  await sender
    .getByRole("button", { name: "Allow our relay", exact: true })
    .click({ timeout: 15_000 });
  await sender.getByLabel(label).fill(text, { timeout: 30_000 });
  // The requester is gone, so what is submitted waits.
  await page.close();

  const lastHost = async () => (await signals(observed("sender"), "frame-sent", "host")).at(-1);
  const owner = expect.stringMatching(LINK_ID_PATTERN);
  await expect.poll(lastHost).toEqual({ t: "host", links: [], turn: false, owner });
  const submit = sender.getByRole("button", { name: "Submit", exact: true });
  await submit.click();
  const granted = { t: "host", links: [linkId], turn: false, turnLinks: [linkId], owner };
  await expect.poll(lastHost).toEqual(granted);
  await sender.getByRole("button", { name: "Remove submission", exact: true }).click();
  await submit.click();
  await expect.poll(lastHost).toEqual({ t: "host", links: [linkId], turn: false, owner });
});
