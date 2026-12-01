import { constants, createHash, privateDecrypt } from "node:crypto";
import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";
// ponytail: relative import, not a workspace dependency on the server, for one small function.
import { relaySecret } from "../../server/src/relay-secret.ts";
import {
  type Actor,
  allowRelay,
  breakableSender,
  canaryFile,
  canaryKey,
  chooseFile,
  expect,
  type Leaks,
  type Observed,
  openTraces,
  test,
} from "../src/fixtures.ts";
import { holdSignal, type Signal, signalsOf, tamperSignal } from "../src/interpose.ts";
import type { SeededRandom } from "../src/leaks/canary.ts";
import { coturnLog, serverStderrLog, serverStdoutLog } from "../src/paths.ts";

// Recipients may use only relay candidates, once over UDP and once over TCP; the leak check scans coturn's log.

test.skip(!process.env.FIDANT_E2E_TURN_URLS, "coturn not found; brew install coturn");

// The server checks each relay at startup, and again after every restart, so `loc` is up soon.
test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const status = `${process.env.FIDANT_E2E_BASE_URL}/relay-status`;
  await expect
    .poll(async () => (await request.get(status)).json(), { timeout: 15_000 })
    .toContainEqual({ id: "loc", up: true });
  await request.dispose();
});

type Transport = "udp" | "tcp";

const loopbackRelay =
  "Firefox pairs the local coturn's 127.0.0.1 relay candidates with no LAN candidate and ends ICE at once, before the sender falls back to the relay";

const sha256Hex = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

/** What a run log has written since `start` bytes. */
const since = async (file: string, start: number) => (await readFile(file)).subarray(start);
const sizeOf = async (file: string) => (await readFile(file).catch(() => Buffer.alloc(0))).length;
/** Whether the server logged `line` since `start` bytes. */
const logged = async (start: number, line: string) =>
  (await since(serverStdoutLog, start)).toString().split("\n").includes(line);
/** coturn's successful allocations since `start` bytes, without the server's relay checks. */
const allocations = async (start: number) =>
  (await since(coturnLog, start))
    .toString()
    .split("\n")
    .filter((line) => line.includes("ALLOCATE processed, success"))
    .filter((line) => !/user <\d+:probe>/.test(line));

/** The signaling messages of type `t` that an actor sent or received so far. */
const signals = async (seen: Observed, type: "frame-sent" | "frame-received", t: string) =>
  (await seen.records()).flatMap((record) => {
    if (record.type !== type) {
      return [];
    }
    const message = JSON.parse(record.payload) as Record<string, unknown>;
    return message.t === t ? [message] : [];
  });

/** A list the page's peer connections kept (see `watchPeers`). */
const peerList = (page: Page, key: "iceUrls" | "peerStates" | "relayPaths") =>
  page.evaluate((k) => (globalThis as Record<string, unknown>)[k] as string[] | undefined, key);

/**
 * Init script: keeps every peer connection's ICE URLs and states, and, once it connects, the type
 * and relay protocol of its selected local candidate (`relay/udp`, `host/` and so on). With a
 * `relay` transport it allows only relay candidates, from the TURN URLs for that transport, also
 * when the app adds the relay later through setConfiguration.
 */
function watchPeers(relay: Transport | null) {
  delete (globalThis as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  const Native = globalThis.RTCPeerConnection;
  const urls: string[] = [];
  const states: string[] = [];
  const paths: string[] = [];
  Object.assign(globalThis, { iceUrls: urls, peerStates: states, relayPaths: paths });
  const watched = (config: RTCConfiguration): RTCConfiguration => {
    for (const server of config.iceServers ?? []) {
      urls.push(...[server.urls].flat());
    }
    const iceServers = (config.iceServers ?? [])
      .map((server) => ({
        ...server,
        urls: [server.urls].flat().filter((url) => url.endsWith(`?transport=${relay}`)),
      }))
      .filter((server) => server.urls.length > 0);
    return relay ? { ...config, iceServers, iceTransportPolicy: "relay" } : config;
  };
  globalThis.RTCPeerConnection = class extends Native {
    constructor(config: RTCConfiguration = {}) {
      super(watched(config));
      states.push(this.connectionState);
      this.addEventListener("connectionstatechange", async () => {
        states.push(this.connectionState);
        if (this.connectionState !== "connected") {
          return;
        }
        const reports = [...(await this.getStats()).values()];
        const pairId = reports.find((r) => r.type === "transport")?.selectedCandidatePairId;
        const pair = reports.find((r) => r.id === pairId);
        const local = reports.find((r) => r.id === pair?.localCandidateId);
        paths.push(`${local?.candidateType}/${local?.relayProtocol ?? ""}`);
      });
    }
    override setConfiguration(config: RTCConfiguration = {}) {
      super.setConfiguration(watched(config));
    }
  };
}

/**
 * Opens an actor whose peer connections may only use relay candidates reached over `transport`,
 * and keeps their ICE URLs.
 */
async function relayOnly(
  open: (name: string) => Promise<Actor>,
  name: string,
  transport: Transport,
): Promise<Page> {
  const { context, page } = await open(name);
  await context.addInitScript(watchPeers, transport);
  return page;
}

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

for (const transport of ["udp", "tcp"] as const) {
  test(`a transfer forced through the TURN relay over ${transport}`, async ({
    actor,
    leaks,
    canary,
    browserName,
  }) => {
    test.skip(browserName === "firefox", loopbackRelay);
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
    await allowRelay(sender);
    await sender.getByLabel("Who is it for?").fill("Anna");
    await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
    const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
    leaks.watchKey("link secret", new URL(link).hash.slice(1));

    const recipient = await relayOnly(actor, "recipient", transport);
    await recipient.goto(link);
    const downloading = recipient.waitForEvent("download", { timeout: 60_000 });
    const downloadButton = recipient.getByRole("button", { name: "Download" });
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
      // The receive page also explains the relay, with nothing to open.
      if (page === recipient) {
        await expect(
          page.getByText("So the file goes through our relay in Stockholm."),
        ).toBeVisible();
      }
      await expect(page.getByRole("link", { name: /More about how it works/ })).toHaveAttribute(
        "href",
        "/how#relay",
      );
      // The only ICE servers the page was given are the local coturn's.
      const urls = await peerList(page, "iceUrls");
      expect(urls?.length).toBeGreaterThan(0);
      expect(new Set(urls)).toEqual(new Set(process.env.FIDANT_E2E_TURN_URLS?.split(",")));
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
  const keys = dirname(process.env.FIDANT_E2E_RELAYS_FILE ?? "");
  const secrets: Record<string, string> = { master };
  for (const id of ["bad", "loc"]) {
    const response = await request.get(`/relay-secret/${id}`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/plain; charset=utf-8");
    expect(response.headers()["cache-control"]).toBe("no-store");
    const body = await response.text();
    expect(/^[A-Za-z0-9+/]+={0,2}\n$/.test(body), `${id}'s hand-out is base64 and LF`).toBe(true);
    const opened = privateDecrypt(
      {
        key: await readFile(join(keys, `${id}.key`)),
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from(body, "base64"),
    ).toString();
    secrets[id] = relaySecret(master, id);
    expect(opened === secrets[id], `${id}'s hand-out opens to ${id}'s secret`).toBe(true);
  }
  expect((await request.get("/relay-secret/nope")).status()).toBe(404);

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
  const linkId = (await hosts()).at(-1)?.links;
  return { file, sender, recipient, allow, linkId, hosts };
}

test("a sender who is asked and allows the relay: no credentials before, the relay after", async ({
  actor,
  observed,
  leaks,
  canary,
  browserName,
}) => {
  test.skip(browserName === "firefox", loopbackRelay);
  const stdoutStart = await sizeOf(serverStdoutLog);
  const coturnStart = await sizeOf(coturnLog);
  const { file, sender, recipient, allow, linkId, hosts } = await asked(
    actor,
    observed,
    leaks,
    canary,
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

  await expect(recipient.getByRole("button", { name: "Download" })).toHaveCount(0);
  for (const page of [sender, recipient]) {
    const states = await peerList(page, "peerStates");
    expect(states?.length, "peer connections made").toBeGreaterThan(0);
    expect(states).not.toContain("connected");
    const urls = await peerList(page, "iceUrls");
    expect(
      urls?.every((url) => url.startsWith("stun:")),
      `only stun: URLs, got ${urls}`,
    ).toBe(true);
  }

  // No relay credentials, before the grant below legitimately hands them out.
  for (const name of ["sender", "recipient"]) {
    const joined = await signals(observed(name), "frame-received", "joined");
    expect(joined.length, `joined frames for ${name}`).toBeGreaterThan(0);
    for (const message of joined) {
      expect(message.turn).toBe(false);
      const urls = (message.iceServers as RTCIceServer[]).flatMap((server) => [server.urls].flat());
      expect(urls.length, "the stun: URL").toBeGreaterThan(0);
      expect(
        urls.every((url) => url.startsWith("stun:")),
        `only stun: URLs, got ${urls}`,
      ).toBe(true);
      expect(JSON.stringify(message)).not.toMatch(/username|credential/);
    }
  }
  expect(await allocations(coturnStart)).toEqual([]);
  await expect.poll(() => logged(stdoutStart, '{"event":"path","path":"failed"}')).toBe(true);

  await allow.click();
  await expect(allow).toHaveCount(0);
  // Allowing ends the alerts: the open notification closes.
  await expect.poll(async () => (await alertsOf(sender)).notes[2]?.closed).toBe(true);
  // The grant goes out on `host` before the refusal that ends the waiting attempt.
  await expect.poll(async () => (await hosts()).at(-1)?.turnLinks).toEqual(linkId);
  const sent = (await observed("sender").records()).flatMap((record) =>
    record.type === "frame-sent" ? [JSON.parse(record.payload) as Record<string, unknown>] : [],
  );
  const refusal = sent.findIndex((message) => message.t === "refuse" && message.reason === "turn");
  expect(refusal).toBeGreaterThan(sent.findIndex((message) => "turnLinks" in message));
  // The recipient's page joins again by itself: nothing is pressed there before Download.
  const download = recipient.getByRole("button", { name: "Download" });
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
});

test("a sender who allows the relay hears no more alerts, even ten minutes on", async ({
  actor,
  observed,
  leaks,
  canary,
  browserName,
}) => {
  test.skip(browserName === "firefox", loopbackRelay);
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
  await expect(recipient.getByRole("button", { name: "Download" })).toBeVisible({
    timeout: 30_000,
  });
});

test("a sender whose grant a rolled-back server refuses hosts its links again without it", async ({
  actor,
  observed,
  leaks,
  canary,
  browserName,
}) => {
  test.skip(browserName === "firefox", loopbackRelay);
  // A server from before 0036, as after a rollback, answers a `host` with `turnLinks` with
  // `bad-message` and closes the socket. This route plays that part and passes the rest on.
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
  // without the grant.
  await expect(async () => {
    await sender.clock.fastForward(1000);
    expect(sockets[1]?.length ?? 0).toBeGreaterThan(0);
  }).toPass();
  expect(sockets[1]?.[0]).toEqual({ t: "host", links: linkId, turn: false });
  // No loop: later sockets are never refused again.
  await sender.clock.fastForward(60_000);
  expect(refusals).toBe(1);
  expect(sockets.length, "sockets after the grant").toBe(2);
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
    browserName,
  }) => {
    test.skip(browserName === "firefox", loopbackRelay);
    const { sender, recipient, allow } = await asked(actor, observed, leaks, canary);
    await expect.poll(async () => (await alertsOf(sender)).beeps).toEqual([1]);

    if (end === "leaves") {
      // Closing the tab closes its socket cleanly, so the server tells the sender `left` at once.
      await recipient.close();
    } else {
      await sender.getByRole("button", { name: "Remove Anna", exact: true }).click();
    }
    await expect(allow).toHaveCount(0);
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
  browserName,
}) => {
  test.skip(browserName === "firefox", loopbackRelay);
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
  await expect(recipient.getByRole("button", { name: "Download" })).toBeVisible({
    timeout: 30_000,
  });
});

/** The sender's frames since its socket opened, without `relay` frames or attempt IDs, with its link's ID read as `link`. */
async function sentFrames(seen: Observed, linkId: string) {
  const named = (ids: unknown) => (ids as string[]).map((id) => (id === linkId ? "link" : id));
  return (await seen.records()).flatMap((record): Record<string, unknown>[] => {
    if (record.type !== "frame-sent") {
      return [];
    }
    const { attempt: _attempt, ...m } = JSON.parse(record.payload) as Record<string, unknown>;
    if (m.t === "relay") {
      return [];
    }
    return [
      {
        ...m,
        ...("link" in m && { link: named([m.link])[0] }),
        ...("links" in m && { links: named(m.links) }),
        ...("turnLinks" in m && { turnLinks: named(m.turnLinks) }),
      },
    ];
  });
}

/** Opens /send and waits for the `host` its socket sends on open, so every step after it reaches the server. */
async function openSend(sender: Page, seen: Observed) {
  await sender.goto("/send");
  await expect
    .poll(async () => (await signals(seen, "frame-sent", "host")).length)
    .toBeGreaterThan(0);
}

/** Chooses another file in step 1, and waits for the frame that focuses the name field, so no later fill lands there. */
async function replaceFile(sender: Page, file: Parameters<Page["setInputFiles"]>[1]) {
  await sender.locator("#file").setInputFiles(file);
  await expect(sender.getByLabel("Your name").filter({ visible: true })).toBeFocused();
}

/** Clicks "Use our relay if needed" as a sender would, even while it is disabled, and folds its options again. */
async function tryToTick(sender: Page) {
  const options = sender.getByText("Connection options", { exact: true });
  await options.press("Enter");
  await sender.getByLabel("Use our relay if needed").click({ force: true });
  await options.press("Enter");
}

/** The sender's frames since its socket opened, through the stall and its alerts. */
async function stallFrames(
  actor: (name: string) => Promise<Actor>,
  observed: (name: string) => Observed,
  leaks: Leaks,
  name: string,
  pick: (sender: Page) => Promise<void>,
) {
  const { context, page: sender } = await actor(name);
  await context.addInitScript(watchPeers, null);
  await context.addInitScript(recordAlerts);
  await sender.clock.install();
  await openSend(sender, observed(name));
  await pick(sender);
  await sender.getByLabel("Who is it for?").fill("Anna");
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
  leaks.watchKey(`${name} link secret`, new URL(link).hash.slice(1));
  const linkId = new URL(link).pathname.split("/").at(-1) ?? "";

  const recipient = await relayOnly(actor, `${name}-recipient`, "udp");
  await recipient.clock.install();
  await recipient.goto(link);
  const waiting = recipient.getByText(
    "Couldn't connect directly. Waiting for the sender to allow our relay.",
  );
  await expect(async () => {
    await recipient.clock.fastForward(3000);
    await expect(waiting).toBeVisible({ timeout: 500 });
  }).toPass();
  const card = sender.getByRole("list", { name: "Recipients" });
  await expect(async () => {
    await sender.clock.fastForward(3000);
    await expect(card.getByText("couldn't connect directly")).toBeVisible({ timeout: 500 });
  }).toPass();
  // Past the alerts at 1 and 5 minutes: runFor fires every timer due on the way, in order.
  await sender.clock.runFor(300_000);
  await expect(waiting).toBeVisible();

  expect((await signals(observed(name), "frame-sent", "relay")).length).toBeGreaterThan(0);
  return { sender, card, frames: await sentFrames(observed(name), linkId) };
}

/** A sparse file one byte over the relay limit once padded (paddedLength(10_000_000_000) is 10,066,329,600), in a fresh directory, removed after `use`. */
async function withFileOver10Gb(use: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-over-10-gb-"));
  try {
    const big = join(dir, "over-10-gb.bin");
    await writeFile(big, "");
    await truncate(big, 10_066_329_601);
    await use(big);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a sender with a file over 10 GB sends what a sender who never touches the box sends", async ({
  actor,
  observed,
  leaks,
  canary,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium was checked to take a 10 GB file by path");
  test.setTimeout(120_000);
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 100_001 }));
  const small = { name: file.name, mimeType: file.mime, buffer: file.bytes };
  await withFileOver10Gb(async (big) => {
    const never = await stallFrames(actor, observed, leaks, "never", (sender) =>
      chooseFile(sender, small),
    );
    await expect(
      never.card.getByRole("button", { name: "Allow our relay for Anna" }),
    ).toBeVisible();
    expect(never.frames.some((m) => (m.t === "host" && m.turn !== false) || "turnLinks" in m)).toBe(
      false,
    );
    expect(never.frames.some((m) => m.reason === "turn")).toBe(false);

    // Ticked on a small file first, then the big one replaces it, which unticks the box.
    const tickedFirst = await stallFrames(
      actor,
      observed,
      leaks,
      "ticked-first",
      async (sender) => {
        await chooseFile(sender, small);
        await tryToTick(sender);
        await replaceFile(sender, big);
      },
    );
    const chosenFirst = await stallFrames(
      actor,
      observed,
      leaks,
      "chosen-first",
      async (sender) => {
        await chooseFile(sender, big);
        await tryToTick(sender);
      },
    );

    // The tick and the untick each send a host frame for the small file; nothing else differs.
    expect(tickedFirst.frames).toEqual([
      never.frames[0],
      { t: "host", links: [], turn: true },
      { t: "host", links: [], turn: false },
      ...never.frames.slice(1),
    ]);
    expect(chosenFirst.frames).toEqual(never.frames);
    for (const over of [tickedFirst, chosenFirst]) {
      const box = over.sender.getByLabel("Use our relay if needed");
      await expect(box).not.toBeChecked();
      await expect(box).toBeDisabled();
      await expect(over.card.getByRole("button", { name: /Allow our relay/ })).toHaveCount(0);
      await expect(over.card.getByText("Our relay carries files up to 10 GB")).toBeVisible();
      const href =
        (await over.card
          .getByRole("link", { name: "Ask us to lift the limit" })
          .getAttribute("href")) ?? "";
      expect(href).toMatch(/^mailto:limit@relay\.fidant\.se\?/);
      const hint = over.sender.locator("details a[href^='mailto:limit@relay.fidant.se']");
      for (const link of [
        over.card.getByRole("link", { name: "Ask us to lift the limit" }),
        hint,
      ]) {
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", /noopener/);
      }
      const body = new URLSearchParams(href.slice(href.indexOf("?") + 1)).get("body") ?? "";
      expect(body.split("\r\n")).toContainEqual(expect.stringMatching(/^Fidant network: \S+$/));
      expect(await alertsOf(over.sender)).toEqual({ beeps: [], notes: [] });
    }
    await expect.poll(async () => (await alertsOf(never.sender)).beeps).toEqual([1, 2, 3]);
  });
});

test("choosing another file unticks the box and sends the same, whatever its size", async ({
  actor,
  observed,
  leaks,
  canary,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium was checked to take a 10 GB file by path");
  const first = leaks.watch(canaryFile(canary.fork("first file"), { size: 1000 }));
  const second = leaks.watch(canaryFile(canary.fork("second file"), { size: 2000 }));
  const as = (f: typeof first) => ({ name: f.name, mimeType: f.mime, buffer: f.bytes });
  await withFileOver10Gb(async (big) => {
    const replaced = async (name: string, next: string | ReturnType<typeof as>) => {
      const { page: sender } = await actor(name);
      await openSend(sender, observed(name));
      await chooseFile(sender, as(first));
      await allowRelay(sender);
      await replaceFile(sender, next);
      await sender.getByLabel("Who is it for?").fill("Anna");
      await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
      const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
      leaks.watchKey(`${name} link secret`, new URL(link).hash.slice(1));
      const linkId = new URL(link).pathname.split("/").at(-1) ?? "";
      await expect
        .poll(async () => (await signals(observed(name), "frame-sent", "host")).at(-1)?.links)
        .toEqual([linkId]);
      return {
        box: sender.getByLabel("Use our relay if needed"),
        frames: await sentFrames(observed(name), linkId),
      };
    };
    const smaller = await replaced("smaller", as(second));
    const bigger = await replaced("bigger", big);
    expect(bigger.frames).toEqual(smaller.frames);
    expect(bigger.frames).toEqual([
      { t: "host", links: [], turn: false },
      { t: "host", links: [], turn: true },
      { t: "host", links: [], turn: false },
      { t: "host", links: ["link"], turn: false },
    ]);
    await expect(smaller.box).not.toBeChecked();
    await expect(bigger.box).not.toBeChecked();
    await expect(bigger.box).toBeDisabled();
  });
});

test("a recipient whose direct route connects while it waits for the relay leaves the wait", async ({
  actor,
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

  // The direct route connects late: the waiting text goes, and Download comes with no click.
  route.release();
  const download = recipient.getByRole("button", { name: "Download" });
  await expect(download).toBeVisible({ timeout: 30_000 });
  await expect(waiting).toHaveCount(0);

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
  const failed = recipient.getByText("Couldn't connect to the sender's computer");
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
  await sender.getByLabel("Who is it for?").fill("Anna");
  await sender.getByRole("button", { name: "Add recipient", exact: true }).click();
  const link = (await sender.getByLabel("Link for Anna", { exact: true }).textContent()) ?? "";
  leaks.watchKey("link secret", new URL(link).hash.slice(1));

  const recipient = await relayOnly(actor, "recipient", "udp");
  await recipient.goto(link);
  // The attempt ended before it could stall, so the relay isn't blamed and nothing is asked.
  const card = sender.getByRole("list", { name: "Recipients" });
  await expect(card.getByText("couldn't connect to your computer")).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByText("couldn't connect directly")).toHaveCount(0);
  await expect(sender.getByRole("button", { name: /Allow our relay/ })).toHaveCount(0);
});
