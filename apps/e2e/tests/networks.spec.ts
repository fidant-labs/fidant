import {
  constants,
  createHash,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import type { Page } from "@playwright/test";
// ponytail: relative imports, not a workspace dependency on the server, for two small functions and a limit.
import { relaySecret } from "../../server/src/relay-secret.ts";
import { LIMITS } from "../../server/src/signaling.ts";
import { turnCredentials } from "../../server/src/turn.ts";
import {
  type Actor,
  allowRelay,
  canaryFile,
  canaryKey,
  chooseFile,
  continueToLinks,
  delivered as deliveredRow,
  expect,
  type Leaks,
  makeName,
  type Observed,
  openTraces,
  submitted,
  test,
} from "../src/fixtures.ts";
import {
  readIceProgress,
  readPeerConnections,
  recordPeerConnections,
  selectedPair,
} from "../src/ice.ts";
import { type Signal, tamperSignal } from "../src/interpose.ts";
import { base32Token } from "../src/leaks/canary.ts";
import { cliOutputCaptures, menuScreenCaptures } from "../src/leaks/captures.ts";
import { checkServerLog, serverLogAllowlist } from "../src/leaks/server-log.ts";
import { coturnLog, serverStdoutLog, signalLog } from "../src/paths.ts";
import { allocations, peerList, reportedPaths, since, watchPeers } from "../src/relay.ts";
import {
  albIp,
  applyRelaySecret,
  captureEdge,
  clientAddresses,
  cutRoute,
  inRelay,
  inSignal,
  pagesIp,
  pagesOrigin,
  pauseRelay,
  type RouterMode,
  relayHost,
  relayIp,
  remoteBrowsers,
  renumberSiteB,
  resetRelayTls,
  restoreRoute,
  restoreSiteB,
  resumeRelay,
  routerAIp,
  routerBNewIp,
  routerMode,
  sendToRelay,
  serverIp,
  signalClients,
  signalHost,
  signalLogs,
  startCli,
  startMenu,
  startReceive,
  startRequest,
  stopLoss,
  turnIp,
  winningJournald,
} from "../src/stack/networks.ts";
import { maskError, type Terminal, withoutKey } from "../src/terminal.ts";
import { showButton, takeButton } from "../src/transfer.ts";
import { withUndo } from "../src/undo.ts";

// Transfers between browsers in Docker networks behind NAT routers (networks/compose.yaml).
// Run with `pnpm e2e:networks`. Sites: a1 and a2 share site A, b1 is alone in site B.

type Site = keyof typeof remoteBrowsers;

interface Scenario {
  title: string;
  sender: Site;
  recipient: Site;
  /** The mode of router-b. router-a stays a cone NAT. */
  routerB: RouterMode;
  /**
   * The selected candidate pair as `local/remote` for the sender, then the recipient, such as
   * `srflx/srflx srflx/srflx`. A remote candidate is prflx when the peer's check arrives before
   * its candidate does over signaling, so rows accept prflx wherever the remote side is direct.
   * A local relay candidate carries its transport to the TURN server, such as `relay+tls`.
   * Both pages gather a relay candidate where the path has one and never elsewhere, as peer.ts
   * adds TURN only as a fallback.
   * `none`: the row pauses coturn, so the browsers cannot connect at all.
   */
  path: RegExp | "none";
  /** Send a larger file and check that both sides report progress honestly along the way. */
  progress?: true;
  /** Share a secret from /send#secret instead of a file. Not with `progress`. */
  secret?: true;
  /** Leave the relay unticked: the pages ask, the sender allows, and the recipient joins again alone. */
  ask?: true;
  /**
   * Both pages run on Chrome's "Slow 4G", with the relay unticked: ICE is still checking when the
   * 3 s are over, and the file must arrive without the ask (decision 0176).
   */
  slow?: true;
  /** Both browsers are in site A: check that only signaling and STUN crossed its edge. */
  staysInSite?: true;
  /** Tag the row `@recovery`, which CI runs in its own job. */
  recovery?: true;
}

const scenarios: Scenario[] = [
  {
    title: "same network",
    sender: "a1",
    recipient: "a2",
    routerB: "cone",
    path: /^host\/(host|prflx) host\/(host|prflx)$/,
    staysInSite: true,
  },
  {
    title: "home routers (cone)",
    sender: "a1",
    recipient: "b1",
    routerB: "cone",
    path: /^srflx\/(srflx|prflx) srflx\/(srflx|prflx)$/,
  },
  {
    title: "home routers (cone) on Slow 4G, relay off",
    sender: "a1",
    recipient: "b1",
    routerB: "cone",
    path: /^srflx\/(srflx|prflx) srflx\/(srflx|prflx)$/,
    slow: true,
  },
  {
    title: "symmetric NAT",
    sender: "a1",
    recipient: "b1",
    routerB: "symmetric",
    path: /relay/,
  },
  {
    title: "symmetric NAT, relay off until the sender allows it",
    sender: "a1",
    recipient: "b1",
    routerB: "symmetric",
    path: /relay/,
    ask: true,
  },
  {
    title: "UDP blocked",
    sender: "a1",
    recipient: "b1",
    routerB: "udp-blocked",
    path: / relay\+tls\/\S+$/,
  },
  {
    title: "only TCP 443",
    sender: "a1",
    recipient: "b1",
    routerB: "tcp-443",
    path: / relay\+tls\/\S+$/,
  },
  {
    title: "a secret through the relay (only TCP 443)",
    sender: "a1",
    recipient: "b1",
    routerB: "tcp-443",
    path: / relay\+tls\/\S+$/,
    secret: true,
  },
  {
    title: "relay down",
    sender: "a1",
    recipient: "b1",
    routerB: "symmetric",
    path: "none",
    recovery: true,
  },
  {
    title: "slow lossy link",
    sender: "a1",
    recipient: "b1",
    routerB: "lossy",
    path: /^srflx\/(srflx|prflx) srflx\/(srflx|prflx)$/,
    progress: true,
    recovery: true,
  },
];

/** Chrome's "Slow 4G", which slows WebRTC too: each packet waits 562.5 ms on its way out and in. */
async function slow4g(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 562.5,
    downloadThroughput: 180_000,
    uploadThroughput: 84_375,
  });
}

/** Stops the page's clock a little ahead of now, so its timers fire only when the test moves it. */
async function holdClock(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2_000);
}

/**
 * Moves a held page past RELAY_FALLBACK_MS once the other side's first check has arrived and
 * before ICE connects, as on a slow route, however fast this machine is. Then its clock runs on.
 */
async function passFallbackWhileChecking(page: Page, who: string): Promise<void> {
  await expect
    .poll(async () => (await readIceProgress(page)).checks, {
      message: `${who} received a check`,
      timeout: 30_000,
      intervals: [50],
    })
    .toBeGreaterThan(0);
  await page.clock.fastForward(RELAY_FALLBACK_MS);
  expect((await readIceProgress(page)).ice, `${who}'s ICE once the 3 s passed`).toBe("checking");
  await page.clock.resume();
}

const sha256Hex = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The selected pair of the page's last peer connection, as `local/remote` candidate types. */
async function pathOf(page: Page): Promise<string> {
  const pairs = (await readPeerConnections(page)).map((pc) => selectedPair(pc.stats));
  const pair = pairs.findLast((p) => p?.local && p.remote);
  if (!pair) {
    return "none";
  }
  const transport = pair.relayProtocol ? `+${pair.relayProtocol}` : "";
  return `${pair.local}${transport}/${pair.remote}`;
}

/** Watches the ICE password of every peer connection the page made. */
async function watchIcePasswords(leaks: Leaks, name: string, page: Page): Promise<void> {
  for (const pc of await readPeerConnections(page)) {
    // Recorded only once the connection is up.
    if (pc.pwd) {
      leaks.watchKey(`${name} ICE pwd`, pc.pwd);
    }
  }
}

/**
 * The page made one peer connection, which ends connected with a new ICE password: an ICE restart,
 * not a new attempt and not a route that came back by itself. The passwords go to the leak scan and
 * never into a failure's message.
 */
async function expectIceRestart(leaks: Leaks, who: string, page: Page): Promise<void> {
  const connections = await readPeerConnections(page);
  expect(connections.length, `${who} peer connections`).toBe(1);
  const events = connections[0]?.events ?? [];
  for (const pwd of new Set(events.map((event) => event.pwd))) {
    if (pwd) {
      leaks.watchKey(`${who} ICE pwd`, pwd);
    }
  }
  const before = events.find((event) => event.state === "connected")?.pwd;
  const after = events.at(-1);
  expect(after?.state, `${who} ends connected`).toBe("connected");
  expect(Boolean(before && after?.pwd), `${who} has an ICE password before and after`).toBe(true);
  expect(after?.pwd !== before, `${who} got a new ICE password`).toBe(true);
}

/** The recorder saw each browser's traffic, so the leak scan had something to scan. */
async function expectSignaling(observed: (name: string) => Observed, baseURL: string | undefined) {
  for (const name of ["sender", "recipient"]) {
    const records = await observed(name).records();
    const types = new Set(records.map((record) => record.type));
    expect(
      records.some((r) => r.type === "request" && r.url.startsWith(`${baseURL}/`)),
      `${name} page request`,
    ).toBe(true);
    expect(
      records.some((r) => r.type === "websocket-open" && new URL(r.url).pathname === "/signal"),
      `${name} websocket-open on /signal`,
    ).toBe(true);
    expect(types.has("frame-sent"), `${name} frame-sent`).toBe(true);
    expect(types.has("frame-received"), `${name} frame-received`).toBe(true);
  }
}

const verifiedText = "this is exactly the file that was sent";

/**
 * Samples both pages until the recipient shows the verified text, and checks that progress was
 * honest: the recipient's bar never went back or past the file, showed at least three values in
 * between, and the sender said delivered only once the recipient had verified the file.
 */
async function expectHonestProgress(
  sender: Page,
  recipient: Page,
  size: number,
  name: string,
): Promise<void> {
  const bar = recipient.getByLabel("Download progress", { exact: true });
  const delivered = deliveredRow(sender, name);
  const verified = recipient.getByText(verifiedText);
  const values: number[] = [];
  const deadline = Date.now() + 60_000;
  for (;;) {
    // Sender first: the recipient's verified text never goes away, so a delivered sender
    // followed by an unverified recipient means the sender was early.
    const senderDelivered = (await delivered.count()) > 0;
    const recipientVerified = await verified.isVisible();
    expect(
      senderDelivered && !recipientVerified,
      "sender delivered before recipient verified",
    ).toBe(false);
    if (recipientVerified) {
      break;
    }
    const value = (
      await bar.evaluateAll((els) => els.map((el) => (el as HTMLProgressElement).value))
    )[0];
    if (value !== undefined) {
      expect(value, "progress went back").toBeGreaterThanOrEqual(values.at(-1) ?? 0);
      expect(value, "progress past the file").toBeLessThanOrEqual(size);
      values.push(value);
    }
    expect(Date.now(), "recipient verified in time").toBeLessThan(deadline);
    await sleep(150);
  }
  const between = new Set(values.filter((v) => v > 0 && v < size));
  expect(
    between.size,
    `distinct values between 0 and size: ${values.join(",")}`,
  ).toBeGreaterThanOrEqual(3);
  await expect(delivered).toBeAttached();
}

/** SETUP_TIMEOUT_MS in packages/transfer/src/sender-state.ts: the sender ends an attempt whose connection hasn't opened by then. */
const SETUP_TIMEOUT_MS = 20_000;

/** RELAY_FALLBACK_MS in packages/transfer/src/peer.ts: when a peer with no relay stalls, or gets SLOW_DIRECT_MS (see onSetupStalled there). */
const RELAY_FALLBACK_MS = 3_000;

const sizeOf = async (file: string) => (await readFile(file).catch(() => Buffer.alloc(0))).length;

/** Whether the server counts any relay as up. It checks them every 5 s here (RELAY_CHECK_MS), and a check of a relay that doesn't answer takes 5 s more. */
const someRelayUp = async () =>
  (
    JSON.parse(
      await inRelay("curl", "-sk", "--max-time", "10", `https://${serverIp}/relay-status`),
    ) as { id: string; up: boolean }[]
  ).some((relay) => relay.up);

/** Resumes coturn and waits until the server offers a relay again, so the next test finds one. */
const relayBack = async () => {
  await resumeRelay();
  await expect.poll(someRelayUp, { timeout: 30_000, intervals: [1_000] }).toBe(true);
};

test.describe.configure({ timeout: 90_000 });

test("the leak scan sees what reaches coturn", async ({ leaks, canary }) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 4_001 }));
  const key = canaryKey(canary.fork("key"));
  leaks.watchKey("planted key", key.text);
  await sendToRelay(Buffer.concat([file.bytes.subarray(1000, 1200), Buffer.from(key.text)]));

  const found = (await leaks.scan())
    .filter((finding) => finding.point === "observations/run/coturn.pcap")
    .map((finding) => finding.label);
  expect(found).toEqual(expect.arrayContaining(["file#1", "planted key text"]));
  leaks.expectLeaks();
});

for (const row of scenarios) {
  test.describe(row.title, { tag: row.recovery ? "@recovery" : [] }, () => {
    test.use({
      remoteBrowsers: {
        sender: remoteBrowsers[row.sender],
        recipient: remoteBrowsers[row.recipient],
      },
    });

    const path = row.path;
    if (path === "none") {
      // Paused, not stopped: coturn keeps its address, so packets to it go unanswered.
      test.afterEach(relayBack);

      test("says it couldn't connect, and nothing goes another way", async ({
        actor,
        observed,
        leaks,
        canary,
        baseURL,
      }) => {
        await routerMode("router-b", row.routerB);
        const stdoutStart = await sizeOf(serverStdoutLog);
        const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
        const name = makeName(leaks, canary, "Anna");

        const sender = await actor("sender");
        await recordPeerConnections(sender.context);
        await sender.page.goto("/send");
        await chooseFile(sender.page, {
          name: file.name,
          mimeType: file.mime,
          buffer: file.bytes,
        });
        await continueToLinks(sender.page);
        await allowRelay(sender.page);
        await sender.page.getByLabel("Who is it for?").fill(name);
        await sender.page.getByRole("button", { name: "Add recipient", exact: true }).click();
        const link =
          (await sender.page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
        leaks.watchKey("link secret", new URL(link).hash.slice(1));

        const recipient = await actor("recipient");
        await recordPeerConnections(recipient.context);
        let downloads = 0;
        recipient.page.on("download", () => downloads++);
        // Paused only now: the server still counts the relay as up when the recipient joins, so
        // `joined` offers a relay that doesn't answer. Two failed checks, 10 s or more, take it down.
        await pauseRelay();
        const pausedAt = Date.now();
        await recipient.page.goto(link);
        // The sender's page makes its connection on `joined`.
        await expect
          .poll(async () => (await readPeerConnections(sender.page)).length, { timeout: 5_000 })
          .toBeGreaterThan(0);
        // The row needs a `joined` that offered the paused relay. That is a race this test can lose
        // if the page loads slowly (FID-357), so a loss says how long the pause had lasted.
        const joined = (await observed("recipient").records()).flatMap((record) => {
          if (record.type !== "frame-received") {
            return [];
          }
          const message = JSON.parse(record.payload) as {
            t?: string;
            iceServers?: { urls: string[] }[];
          };
          return message.t === "joined" ? [{ at: Date.parse(record.time), message }] : [];
        })[0];
        expect(joined, "the recipient got no `joined`").toBeDefined();
        const relayUrls = (joined?.message.iceServers ?? [])
          .flatMap((server) => server.urls)
          .filter((url) => /^turns?:/.test(url));
        expect(
          relayUrls.length,
          `\`joined\` came ${(((joined?.at ?? pausedAt) - pausedAt) / 1000).toFixed(1)} s after coturn was paused and offered no relay: the server had already counted it down (two failed checks, 10 s or more), so the page loaded too slowly for this row.`,
        ).toBeGreaterThan(0);
        // Exact: the problem's title alone, not a longer text that contains it.
        await expect(
          recipient.page.getByText("Couldn't connect to the sender's device", { exact: true }),
        ).toBeVisible({ timeout: 45_000 });
        await expect(takeButton(recipient.page)).toHaveCount(0);
        expect(downloads).toBe(0);
        expect(await pathOf(sender.page)).toBe("none");
        expect(await pathOf(recipient.page)).toBe("none");
        // The sender learns someone tried, and the link stays on offer.
        await expect(
          sender.page
            .getByRole("list", { name: "Recipients" })
            .getByText(`${name}'s link was opened but couldn't connect to your device.`),
        ).toBeVisible({ timeout: 30_000 });
        await expect(sender.page.getByLabel(`Link for ${name}`, { exact: true })).toBeVisible();

        // The sender reported the failed path; no fallback carried the file.
        await expect
          .poll(async () =>
            (await readFile(serverStdoutLog))
              .subarray(stdoutStart)
              .toString()
              .split("\n")
              .includes('{"event":"path","path":"failed"}'),
          )
          .toBe(true);
        await expectSignaling(observed, baseURL);
      });
      return;
    }

    const what = row.secret ? "shares the secret" : "transfers the file";
    test(`${what} on the expected path`, async ({ actor, observed, leaks, canary, baseURL }) => {
      await routerMode("router-b", row.routerB);
      if (row.secret && row.progress) {
        throw new Error(`${row.title}: a secret has no progress`);
      }
      // ponytail: 512 KiB: SCTP over this link moves about 50 KB/s, and it still shows 10 steps.
      const size = row.progress ? 512 * 1024 + 1 : row.slow ? 4_001 : 300_001;
      const name = makeName(leaks, canary, "Anna");
      const edge = row.staysInSite ? await captureEdge("router-a") : undefined;

      await withUndo([() => edge?.stop()], async () => {
        const sender = await actor("sender");
        if (row.slow) {
          await sender.page.clock.install();
        }
        await recordPeerConnections(sender.context);
        // The secret's text, or the file's SHA-256.
        let sent: string;
        if (row.secret) {
          sent = base32Token(canary.fork("text"), 64);
          leaks.watchContent("text", sent);
          await sender.page.goto("/send#secret");
          await sender.page.getByLabel("Your secret").fill(sent);
        } else {
          const file = leaks.watch(canaryFile(canary.fork("file"), { size }));
          sent = sha256Hex(file.bytes);
          await sender.page.goto("/send");
          await chooseFile(sender.page, {
            name: file.name,
            mimeType: file.mime,
            buffer: file.bytes,
          });
        }
        await continueToLinks(sender.page);
        if (row.slow) {
          await slow4g(sender.page);
        } else if (!row.ask) {
          await allowRelay(sender.page);
        }
        await sender.page.getByLabel("Who is it for?").fill(name);
        await sender.page.getByRole("button", { name: "Add recipient", exact: true }).click();
        const link =
          (await sender.page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
        leaks.watchKey("link secret", new URL(link).hash.slice(1));

        const recipient = await actor("recipient");
        await recordPeerConnections(recipient.context);
        const relayWait = recipient.page.getByText(
          "Couldn't connect directly. Waiting for the sender to allow our relay.",
        );
        let waited = false;
        if (row.slow) {
          await slow4g(recipient.page);
          await recipient.page.clock.install();
          await holdClock(sender.page);
        }
        await recipient.page.goto(link);
        if (row.slow) {
          relayWait.waitFor({ timeout: 0 }).then(
            () => {
              waited = true;
            },
            () => {},
          );
          await expect
            .poll(async () => (await readPeerConnections(recipient.page)).length, {
              timeout: 30_000,
              intervals: [50],
            })
            .toBe(1);
          await holdClock(recipient.page);
          await Promise.all([
            passFallbackWhileChecking(sender.page, "sender"),
            passFallbackWhileChecking(recipient.page, "recipient"),
          ]);
        }
        if (row.ask) {
          // Real timers: both pages give up on a direct path 3 s after the answer.
          await expect(relayWait).toBeVisible({ timeout: 30_000 });
          await expect(recipient.page.getByRole("button", { name: "Try again" })).toHaveCount(0);
          await sender.page
            .getByRole("button", { name: `Allow our relay for ${name}`, exact: true })
            .click({ timeout: 30_000 });
          // From here the recipient presses nothing before Download.
        }
        if (row.secret) {
          const show = showButton(recipient.page);
          await expect(show).toBeVisible({ timeout: 45_000 });
          await show.click();
          await expect(
            recipient.page.getByRole("region", { name: "The secret", exact: true }),
          ).toHaveJSProperty("textContent", sent, { timeout: 60_000 });
          await expect(deliveredRow(sender.page, name)).toBeAttached();
        } else {
          const downloading = recipient.page.waitForEvent("download", { timeout: 60_000 });
          const downloadButton = takeButton(recipient.page);
          await expect(downloadButton).toBeVisible({ timeout: 45_000 });
          await downloadButton.click();
          if (row.progress) {
            await expectHonestProgress(sender.page, recipient.page, size, name);
          }
          await expect(recipient.page.getByText(verifiedText)).toBeVisible({ timeout: 60_000 });
          // path() is not available from a remote browser.
          const download = await downloading;
          expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(sent);
        }

        expect(waited, "the recipient said it waits for the relay").toBe(false);
        await expect
          .poll(async () => `${await pathOf(sender.page)} ${await pathOf(recipient.page)}`)
          .toMatch(path);
        for (const [name, page] of [
          ["sender", sender.page],
          ["recipient", recipient.page],
        ] as const) {
          const gathered = (await readPeerConnections(page)).flatMap((pc) => pc.gathered);
          // After a grant the recipient reserves its relay address from the start (decision 0097),
          // so the route can be up before the sender's fallback 3 s after the answer adds its own.
          if (row.ask && name === "sender") {
            continue;
          }
          expect(gathered.includes("relay"), `${name} gathered ${gathered}`).toBe(
            path.source.includes("relay"),
          );
        }
        await watchIcePasswords(leaks, "sender", sender.page);
        await watchIcePasswords(leaks, "recipient", recipient.page);

        if (edge) {
          await edge.stop();
          // TLS to the server, and STUN Binding to coturn: a UDP payload with STUN's magic cookie at
          // byte 4 and the Binding method in its type, whatever the class. DTLS never has the cookie,
          // and TURN messages, whose Send and Data indications carry peer data, have other methods.
          const signaling = `tcp and host ${serverIp} and port 443`;
          const stun = `udp and host ${turnIp} and port 3478 and udp[12:4] = 0x2112a442 and udp[8:2] & 0x3eef = 0x0001`;
          expect(await edge.read(signaling), "signaling crossed the edge").not.toEqual([]);
          expect(await edge.read(stun), "STUN crossed the edge").not.toEqual([]);
          // ARP and link-scope IPv6 multicast (ff02::/16, such as router
          // solicitations on CI's runners) stay on the link and carry no peer traffic.
          const link = "arp or (ip6 and dst net ff02::/16)";
          expect(await edge.read(`not (${link}) and not (${signaling}) and not (${stun})`)).toEqual(
            [],
          );
        }
      });

      await expectSignaling(observed, baseURL);
    });
  });
}

// No relay up: the server stops offering one only after its checks fail twice in a row, so this
// waits for that and then for the checks to find coturn again.
test.describe("no relay up", { tag: "@recovery" }, () => {
  test.use({
    remoteBrowsers: { sender: remoteBrowsers.a1, recipient: remoteBrowsers.b1 },
  });

  test("shows no ask, and both pages say the relay wasn't used", async ({
    actor,
    leaks,
    canary,
  }) => {
    test.setTimeout(150_000);
    await withUndo([relayBack], async () => {
      await routerMode("router-b", "symmetric");
      await pauseRelay();
      await expect.poll(someRelayUp, { timeout: 40_000, intervals: [1_000] }).toBe(false);
      const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
      const name = makeName(leaks, canary, "Anna");

      const sender = await actor("sender");
      // The setup timeout is the sender page's timer, so the test moves that page's clock to it.
      await sender.page.clock.install();
      await recordPeerConnections(sender.context);
      await sender.page.goto("/send");
      await chooseFile(sender.page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
      await continueToLinks(sender.page);
      await sender.page.getByLabel("Who is it for?").fill(name);
      await sender.page.getByRole("button", { name: "Add recipient", exact: true }).click();
      const link =
        (await sender.page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
      leaks.watchKey("link secret", new URL(link).hash.slice(1));
      const noConnect = sender.page
        .getByRole("list", { name: "Recipients" })
        .getByText(
          `${name}'s link was opened but couldn't connect directly, and our relay isn't available right now.`,
        );
      const ask = sender.page.getByRole("button", {
        name: `Allow our relay for ${name}`,
        exact: true,
      });

      const now = () => sender.page.evaluate(() => performance.now());
      // The sender sees the join after this, so its deadline is at least SETUP_TIMEOUT_MS later.
      const beforeJoin = await now();
      const recipient = await actor("recipient");
      // The recipient says the relay wasn't used only when its own peer stalled before the sender
      // gave up, so its clock is moved past that too.
      await recipient.page.clock.install();
      await recipient.page.goto(link);
      // Each peer starts its relay fallback (RELAY_FALLBACK_MS) once it has the answer: the
      // recipient as it sends it, the sender as it sets it. The jumps below fire both before the
      // deadline, as the real clock does, so a relay offered by mistake would ask then, and the
      // attempt would end in the ask, not the timeout.
      await expect
        .poll(
          async () =>
            (await readPeerConnections(sender.page))[0]?.events.some(
              (event) => event.signalingState === "stable",
            ) ?? false,
          { timeout: 30_000 },
        )
        .toBe(true);
      // ... and at most SETUP_TIMEOUT_MS after this.
      const answered = await now();
      await recipient.page.clock.fastForward(RELAY_FALLBACK_MS);
      // Two seconds short of the earliest deadline, the clock runs on for half a second with
      // neither the timeout nor an ask.
      await sender.page.clock.fastForward(
        Math.max(0, beforeJoin + SETUP_TIMEOUT_MS - 2_000 - (await now())),
      );
      await sender.page.clock.runFor(500);
      await expect(noConnect, "the sender 2 s before the deadline").toHaveCount(0);
      await expect(ask, "the sender 2 s before the deadline").toHaveCount(0);
      // The sender's setup timeout ends the attempt.
      await sender.page.clock.fastForward(Math.max(0, answered + SETUP_TIMEOUT_MS - (await now())));
      await expect(noConnect).toBeVisible({ timeout: 10_000 });
      await expect(
        recipient.page.getByText("Couldn't connect directly to the sender", { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(ask).toHaveCount(0);
      await expect(
        recipient.page.getByText("Waiting for the sender to allow our relay."),
      ).toHaveCount(0);
    });
  });
});

// Decision 0031: a route that drops mid-transfer and comes back is recovered by an ICE restart on
// the same connection. The sender refuses the relay, so only the restored route can carry the file.
test.describe("a route cut mid-transfer", { tag: "@recovery" }, () => {
  test.use({ remoteBrowsers: { sender: remoteBrowsers.a1, recipient: remoteBrowsers.b1 } });

  test("is recovered by an ICE restart, and the file arrives without starting over", async ({
    actor,
    observed,
    leaks,
    canary,
    baseURL,
  }) => {
    await routerMode("router-b", "lossy");
    const size = 1024 * 1024 + 1;
    const file = leaks.watch(canaryFile(canary.fork("file"), { size }));
    const name = makeName(leaks, canary, "Anna");

    const sender = await actor("sender");
    await recordPeerConnections(sender.context);
    await sender.page.goto("/send");
    await chooseFile(sender.page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
    await continueToLinks(sender.page);
    await sender.page.getByLabel("Who is it for?").fill(name);
    await sender.page.getByRole("button", { name: "Add recipient", exact: true }).click();
    const link =
      (await sender.page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
    leaks.watchKey("link secret", new URL(link).hash.slice(1));

    const recipient = await actor("recipient");
    await recordPeerConnections(recipient.context);
    await recipient.page.goto(link);
    const downloading = recipient.page.waitForEvent("download", { timeout: 60_000 });
    const downloadButton = takeButton(recipient.page);
    await expect(downloadButton).toBeVisible({ timeout: 45_000 });
    await downloadButton.click();

    const joins = async () =>
      (await observed("recipient").records()).flatMap((record) =>
        record.type === "frame-sent" && JSON.parse(record.payload).t === "join"
          ? [record.payload]
          : [],
      );
    const received = async () =>
      (
        await recipient.page
          .getByLabel("Download progress", { exact: true })
          .evaluateAll((els) => els.map((el) => (el as HTMLProgressElement).value))
      )[0] ?? 0;
    const verified = recipient.page.getByText(verifiedText);

    // Samples until the recipient verified the file: its progress must never go back.
    const progress = expectHonestProgress(sender.page, recipient.page, size, name);
    // Awaited below, after the route is back.
    progress.catch(() => {});
    await expect.poll(received, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await joins()).toHaveLength(1);
    // The containers are shared across the run, so the route comes back whatever happens here.
    let stalled = 0;
    await withUndo([restoreRoute], async () => {
      await cutRoute();
      await stopLoss();
      // The recipient's browser reports the drop and its page joins again. Restored at once: the
      // sender's page must get that `joined` before its own browser reports `failed`.
      await expect
        .poll(async () => (await joins()).length, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(2);
      // The route is cut, so nothing more arrives: the level to beat once it is back.
      stalled = await received();
    });

    // Connected again on the same connection.
    await expect
      .poll(
        async () => {
          const events = (await readPeerConnections(recipient.page))[0]?.events ?? [];
          const dropped = events.findIndex((event) => event.state === "disconnected");
          return dropped !== -1 && events.at(-1)?.state === "connected";
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    // The rest of the file arrives over the restored route, on top of what came before the cut.
    // Not "still unfinished": that would race the transfer's own speed.
    await expect.poll(received, { timeout: 30_000 }).toBeGreaterThan(stalled);

    await progress;
    await expect(verified).toBeVisible();
    const download = await downloading;
    expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(sha256Hex(file.bytes));
    await expect(
      sender.page.getByText(`The transfer through ${name}'s link was interrupted`),
    ).toHaveCount(0);

    // One attempt: the same `join` again, never a new one.
    const sentJoins = await joins();
    expect(sentJoins.length).toBeGreaterThanOrEqual(2);
    expect(new Set(sentJoins).size, "every join is the first one again").toBe(1);

    for (const [who, page] of [
      ["sender", sender.page],
      ["recipient", recipient.page],
    ] as const) {
      await expectIceRestart(leaks, who, page);
      const gathered = (await readPeerConnections(page)).flatMap((pc) => pc.gathered);
      expect(gathered, `${who} gathered`).not.toContain("relay");
    }
    await expect
      .poll(async () => `${await pathOf(sender.page)} ${await pathOf(recipient.page)}`)
      .toMatch(/^srflx\/(srflx|prflx) srflx\/(srflx|prflx)$/);
    await expectSignaling(observed, baseURL);
  });
});

// Decisions 0039 and 0170: when the recipient's connection to the relay is reset and ICE has no
// other candidate pair left, the browser goes from `connected` straight to `failed`. The recipient's
// page asks as on `disconnected`, and an ICE restart recovers the transfer over the relay.
test.describe("the recipient's relay connection reset mid-transfer", { tag: "@recovery" }, () => {
  test.use({ remoteBrowsers: { sender: remoteBrowsers.a1, recipient: remoteBrowsers.b1 } });

  test("goes straight to failed, and an ICE restart recovers the transfer", async ({
    actor,
    observed,
    leaks,
    canary,
    baseURL,
  }) => {
    await withUndo([() => routerMode("router-b", "cone")], async () => {
      await routerMode("router-b", "slow-tcp-443");
      const size = 1024 * 1024 + 1;
      const file = leaks.watch(canaryFile(canary.fork("file"), { size }));
      const name = makeName(leaks, canary, "Anna");

      const sender = await actor("sender");
      await recordPeerConnections(sender.context);
      await sender.page.goto("/send");
      await chooseFile(sender.page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
      await continueToLinks(sender.page);
      await allowRelay(sender.page);
      await sender.page.getByLabel("Who is it for?").fill(name);
      await sender.page.getByRole("button", { name: "Add recipient", exact: true }).click();
      const link =
        (await sender.page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
      leaks.watchKey("link secret", new URL(link).hash.slice(1));

      const recipient = await actor("recipient");
      await recordPeerConnections(recipient.context);
      await recipient.page.goto(link);
      const downloadButton = takeButton(recipient.page);
      await expect(downloadButton).toBeVisible({ timeout: 45_000 });

      // Real wait: libwebrtc's 15 s timeout of the direct pairs; a reset before it gives `disconnected`.
      await expect
        .poll(
          async () => {
            const stats = (await readPeerConnections(recipient.page))[0]?.stats ?? [];
            const locals = stats
              .filter((entry) => entry.type === "candidate-pair")
              .map((pair) => stats.find((entry) => entry.id === pair.localCandidateId));
            return [...new Set(locals.map((local) => local?.candidateType))];
          },
          { timeout: 40_000 },
        )
        .toEqual(["relay"]);

      const downloading = recipient.page.waitForEvent("download", { timeout: 60_000 });
      await downloadButton.click();
      const joins = async () =>
        (await observed("recipient").records()).flatMap((record) =>
          record.type === "frame-sent" && JSON.parse(record.payload).t === "join"
            ? [record.payload]
            : [],
        );
      // Samples until the recipient verified the file: its progress must never go back.
      const progress = expectHonestProgress(sender.page, recipient.page, size, name);
      // Awaited below, after the reset.
      progress.catch(() => {});
      await expect
        .poll(
          async () =>
            (
              await recipient.page
                .getByLabel("Download progress", { exact: true })
                .evaluateAll((els) => els.map((el) => (el as HTMLProgressElement).value))
            )[0] ?? 0,
          { timeout: 30_000 },
        )
        .toBeGreaterThan(0);
      expect((await joins()).length, "joins before the reset").toBe(1);
      await resetRelayTls();

      // The page asks only while the transfer runs, so a second join also shows it was cut short.
      await expect
        .poll(async () => (await joins()).length, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(2);
      await progress;
      const download = await downloading;
      expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(
        sha256Hex(file.bytes),
      );
      await expect(
        sender.page.getByText(`The transfer through ${name}'s link was interrupted`),
      ).toHaveCount(0);
      expect(new Set(await joins()).size, "every join is the first one again").toBe(1);

      const states = ((await readPeerConnections(recipient.page))[0]?.events ?? []).map(
        (event) => event.state,
      );
      const left = states.slice(states.indexOf("connected")).find((state) => state !== "connected");
      expect(left, `the first state after connected, in ${states.join(" ")}`).toBe("failed");
      await expectIceRestart(leaks, "recipient", recipient.page);
      await expectIceRestart(leaks, "sender", sender.page);
      await expect.poll(() => pathOf(recipient.page)).toMatch(/^relay\+tls\//);
    });
    await expectSignaling(observed, baseURL);
  });
});

// The CLI (apps/cli, decision 0041) as the sender, in cli-a1 at a1's address, and a
// recipient's browser in site B; in the last tests that browser submits or sends, and the CLI
// receives. The CLI is a Node process, not a browser, so the harness records neither its sockets
// nor its connection: the leak checks see what reaches the server, its logs and coturn, and the
// page's recorded traffic, with the file and a send link's key watched.
test.describe("the CLI", () => {
  /** coturn closed the CLI's allocation, which would last 10 minutes. A session that only sent STUN closes with an empty user. */
  const expectCliReleased = (start: number, port: 3478 | 443 = 3478) =>
    expect
      .poll(async () => (await since(coturnLog, start)).toString())
      .toMatch(
        new RegExp(
          `closed \\(2nd stage\\), user <[^>]+> .* local [\\d.]+:${port}, remote 198\\.51\\.100\\.2:`,
        ),
      );

  test.use({ remoteBrowsers: { recipient: remoteBrowsers.b1, sender: remoteBrowsers.b1 } });

  test("sends across home routers", async ({ actor, observed, leaks, canary, baseURL }) => {
    await routerMode("router-b", "cone");
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
    const origin = new URL(baseURL ?? "").origin;
    const cli = await startCli("a1", { origin, file });
    await withUndo([() => cli.stop()], async () => {
      const printed = await cli.link;
      const link = new URL(printed);
      expect(link.origin).toBe(origin);
      const secret = link.hash.slice(1);
      expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
      leaks.watchKey("link secret from the CLI", secret);

      const recipient = await actor("recipient");
      await recordPeerConnections(recipient.context);
      await recipient.page.goto(printed);
      const downloading = recipient.page.waitForEvent("download", { timeout: 60_000 });
      const downloadButton = takeButton(recipient.page);
      await expect(downloadButton).toBeVisible({ timeout: 45_000 });
      await downloadButton.click();
      await expect(recipient.page.getByText(verifiedText)).toBeVisible({ timeout: 60_000 });
      // path() is not available from a remote browser.
      const download = await downloading;
      expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(
        sha256Hex(file.bytes),
      );

      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr).toContain("Delivered");
      // The link goes to stdout once, and nowhere else the CLI writes.
      // Compared as booleans, so a failure message never prints the key.
      expect(ended.stdout.trim() === printed, "stdout is the printed link alone").toBe(true);
      expect(ended.stderr.includes(secret), "the secret on stderr").toBe(false);

      // Through both routers' public addresses, with no relay: both sides add TURN only as a
      // fallback (peer.ts), and the CLI without --relay offers none.
      await expect.poll(() => pathOf(recipient.page)).toMatch(/^srflx\/(srflx|prflx)$/);
      const gathered = (await readPeerConnections(recipient.page)).flatMap((pc) => pc.gathered);
      expect(gathered, "recipient gathered").not.toContain("relay");
      await watchIcePasswords(leaks, "recipient", recipient.page);

      const records = await observed("recipient").records();
      expect(
        records.some((r) => r.type === "websocket-open" && new URL(r.url).pathname === "/signal"),
        "recipient websocket-open on /signal",
      ).toBe(true);
      expect(records.some((r) => r.type === "frame-sent")).toBe(true);
      expect(records.some((r) => r.type === "frame-received")).toBe(true);
    });
  });

  // The CLI's relay route, which `pnpm e2e`'s loopback stack can't pin (FID-591). With
  // router-b letting out only TCP to port 443, b1 has no route but the relay over TLS: its first
  // attempt starts STUN only, so it gathers nothing that reaches a1, and stalls. The CLI grants
  // the link its relay, and the page joins again with every server the grant gave it (decision
  // 0097), so b1 reserves its own relay address over TLS on 443 and the file goes through it.
  test("sends through its relay to a recipient that can use only TCP 443", async ({
    actor,
    observed,
    leaks,
    canary,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    // A relay left down by an earlier test fails here, not as a stall that never gets one.
    await expect.poll(someRelayUp, { timeout: 30_000, intervals: [1_000] }).toBe(true);
    const stdoutStart = await sizeOf(serverStdoutLog);
    const coturnStart = await sizeOf(coturnLog);
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
    const origin = new URL(baseURL ?? "").origin;
    let cli: Awaited<ReturnType<typeof startCli>> | undefined;
    let secret = "";
    const stopCli = async (failure: unknown) => {
      const ended = await cli?.stop();
      if (failure && ended) {
        // stdout is the link with its key, and stderr may hold the key too (the check below): print
        // both with the fragment and the key masked.
        console.error(withoutKey(`The CLI's output:\n${ended.stdout}${ended.stderr}`, secret));
      }
    };
    // The routers are shared across the run, so router-b goes back to its compose default.
    await withUndo([stopCli, () => routerMode("router-b", "cone")], async () => {
      await routerMode("router-b", "tcp-443");
      cli = await startCli("a1", { origin, file, args: ["--relay"] });
      const printed = await cli.link;
      secret = new URL(printed).hash.slice(1);
      leaks.watchKey("link secret from the CLI", secret);

      const recipient = await actor("recipient");
      await recordPeerConnections(recipient.context);
      await recipient.page.goto(printed);
      const downloading = recipient.page.waitForEvent("download", { timeout: 90_000 });
      const downloadButton = takeButton(recipient.page);
      await expect(downloadButton).toBeVisible({ timeout: 60_000 });
      await downloadButton.click();
      await expect(recipient.page.getByText(verifiedText)).toBeVisible({ timeout: 60_000 });
      // path() is not available from a remote browser.
      const download = await downloading;
      expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(
        sha256Hex(file.bytes),
      );

      const ended = await cli.exited;
      // Compared as booleans, so a failure message never prints the key, and first, so the checks
      // below that print stderr only run once stderr is known to hold no key.
      expect(ended.stderr.includes(secret), "the secret on stderr").toBe(false);
      expect(ended.stdout.trim() === printed, "stdout is the printed link alone").toBe(true);
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr).toContain("Connected (relay)");
      expect(ended.stderr).not.toMatch(/Connected \((direct|stun)\)/);
      expect(ended.stderr).toContain("Delivered");

      // The CLI reported the stalled attempt, then the one through its relay.
      const paths = async () =>
        (await readFile(serverStdoutLog))
          .subarray(stdoutStart)
          .toString()
          .split("\n")
          .filter((line) => line.startsWith('{"event":"path"'));
      await expect.poll(async () => (await paths()).length).toBe(2);
      expect(await paths()).toEqual([
        '{"event":"path","path":"failed"}',
        '{"event":"path","path":"relay"}',
      ]);
      // coturn allocated the CLI's relay address: evidence apart from the CLI's own stats.
      expect((await allocations(coturnStart)).length, "coturn allocations").toBeGreaterThan(0);
      await expectCliReleased(coturnStart);

      // A connection per attempt, and the granted one reserved the page's own relay address and
      // runs over it, through TLS on 443.
      const connections = await readPeerConnections(recipient.page);
      expect(connections.length, "recipient peer connections").toBe(2);
      expect(connections.at(-1)?.gathered, "recipient gathered").toContain("relay");
      await expect.poll(() => pathOf(recipient.page)).toMatch(/^relay\+tls\/\S+$/);
      // Both attempts' passwords, the stalled one's too, which never connected.
      for (const pc of connections) {
        for (const pwd of new Set(pc.events.map((event) => event.pwd))) {
          if (pwd) {
            leaks.watchKey("recipient ICE pwd", pwd);
          }
        }
      }

      const records = await observed("recipient").records();
      expect(
        records.some((r) => r.type === "websocket-open" && new URL(r.url).pathname === "/signal"),
        "recipient websocket-open on /signal",
      ).toBe(true);
      expect(records.some((r) => r.type === "frame-sent")).toBe(true);
      expect(records.some((r) => r.type === "frame-received")).toBe(true);
    });
  });

  // Decision 0240: with router-a letting out only TCP to port 443, the CLI has no route but the
  // relay over TLS, which it reaches through its own bridge.
  test("sends through its relay over TLS from a network that lets out only TCP 443", async ({
    actor,
    leaks,
    canary,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    await expect.poll(someRelayUp, { timeout: 30_000, intervals: [1_000] }).toBe(true);
    const stdoutStart = await sizeOf(serverStdoutLog);
    const coturnStart = await sizeOf(coturnLog);
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
    const origin = new URL(baseURL ?? "").origin;
    let cli: Awaited<ReturnType<typeof startCli>> | undefined;
    let secret = "";
    const stopCli = async (failure: unknown) => {
      const ended = await cli?.stop();
      if (failure && ended) {
        console.error(withoutKey(`The CLI's output:\n${ended.stdout}${ended.stderr}`, secret));
      }
    };
    // The routers are shared across the run, so router-a goes back to its compose default.
    await withUndo([stopCli, () => routerMode("router-a", "cone")], async () => {
      await routerMode("router-a", "tcp-443");
      cli = await startCli("a1", { origin, file, args: ["--relay"] });
      const printed = await cli.link;
      secret = new URL(printed).hash.slice(1);
      leaks.watchKey("link secret from the CLI", secret);

      const recipient = await actor("recipient");
      await recordPeerConnections(recipient.context);
      await recipient.page.goto(printed);
      const downloading = recipient.page.waitForEvent("download", { timeout: 90_000 });
      const downloadButton = takeButton(recipient.page);
      await expect(downloadButton).toBeVisible({ timeout: 60_000 });
      await downloadButton.click();
      await expect(recipient.page.getByText(verifiedText)).toBeVisible({ timeout: 60_000 });
      const download = await downloading;
      expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(
        sha256Hex(file.bytes),
      );

      const ended = await cli.exited;
      expect(ended.stderr.includes(secret), "the secret on stderr").toBe(false);
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr).toContain("Connected (relay)");
      expect(ended.stderr).toContain("Delivered");
      await expect
        .poll(() => reportedPaths(stdoutStart))
        .toEqual(['{"event":"path","path":"failed"}', '{"event":"path","path":"relay"}']);
      await expectCliReleased(coturnStart, 443);
      for (const pc of await readPeerConnections(recipient.page)) {
        for (const pwd of new Set(pc.events.map((event) => event.pwd))) {
          if (pwd) {
            leaks.watchKey("recipient ICE pwd", pwd);
          }
        }
      }
    });
  });

  // The CLI's relay from its menu (decision 0041), run in a pseudo-terminal in cli-a1 with the
  // relay left at its default, asked per link, and router-b symmetric, so b1 gets a new public port
  // for every address it sends to and the CLI has no direct route to it. The stalled link asks
  // once, with a bell, and r allows the relay for it, which `pnpm e2e`'s loopback stack can't reach
  // (FID-591); the page's granted attempt reserves its own relay address too (decision 0097).
  test("asks before its relay in the menu, and r sends through it", async ({
    actor,
    observed,
    leaks,
    canary,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    await expect.poll(someRelayUp, { timeout: 30_000, intervals: [1_000] }).toBe(true);
    const stdoutStart = await sizeOf(serverStdoutLog);
    const coturnStart = await sizeOf(coturnLog);
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
    const origin = new URL(baseURL ?? "").origin;
    const paths = () => reportedPaths(stdoutStart);
    let menu: Terminal | undefined;
    let shown = "";
    let secret = "";
    const stopMenu = async (failure: unknown) => {
      // The screen shows the link with its key and the file's name in its header: print it, its
      // stderr and any error that quotes it (a failed expect may), with the key, every fragment
      // and the name masked, as menuScreenCaptures masks the name only on the screen.
      maskError(failure, secret, [file.name]);
      const ended = await menu?.kill();
      if (!ended) {
        return;
      }
      if (failure) {
        const masked = (text: string) => withoutKey(text, secret, [file.name]);
        console.error(`The menu's screen:\n${masked(stripVTControlCharacters(ended.transcript))}`);
        console.error(`The CLI's stderr:\n${masked(ended.stderr)}`);
      }
      // In memory only, never written to observations/.
      leaks.capture(
        menuScreenCaptures("menu", ended.transcript, {
          links: shown ? [shown] : [],
          names: [file.name],
        }),
      );
      // The CLI's stderr, never masked (decision 0049).
      leaks.capture(cliOutputCaptures("menu", { stdout: "", stderr: ended.stderr }));
    };
    // The routers are shared across the run, so router-b goes back to its compose default.
    await withUndo([stopMenu, () => routerMode("router-b", "cone")], async () => {
      await routerMode("router-b", "symmetric");
      menu = await startMenu("a1", { origin, file, to: ["bob"] });

      // Setup, drawn after raw mode: the relay row, From, bob, Add recipient and Start sending.
      await menu.waitFor(/\( \) Ask when a link can't connect directly/);
      await menu.press(`${"\x1b[B".repeat(4)}\r`);
      await menu.waitFor(/Our relay: asked per link/);
      // Drawn only once the sender has started and added bob, so v has a link to show.
      await menu.waitFor(/Select a recipient and press c to copy/);
      await menu.press("v");
      // The link, drawn whole on one line; the whitespace after it shows it was drawn to its end.
      shown = (await menu.waitFor(/(https:\/\/\S+\/r\/\S+#\S+)\s/))[1] ?? "";
      const link = new URL(shown);
      expect(link.origin).toBe(origin);
      secret = link.hash.slice(1);
      leaks.watchKey("link secret from the CLI", secret);

      const recipient = await actor("recipient");
      await recordPeerConnections(recipient.context);
      await recipient.page.goto(shown);

      // The first attempt stalls with no relay, and the menu asks on bob's row.
      await menu.waitFor(/no direct route · r allows our relay/, 60_000);
      await menu.waitFor(
        /bob's link couldn't connect directly\. Select it and press r to allow our relay\./,
      );
      await expect.poll(paths).toEqual(['{"event":"path","path":"failed"}']);

      // The cursor is still on bob.
      await menu.press("r");
      const downloading = recipient.page.waitForEvent("download", { timeout: 90_000 });
      const downloadButton = takeButton(recipient.page);
      await expect(downloadButton).toBeVisible({ timeout: 60_000 });
      await downloadButton.click();
      await expect(recipient.page.getByText(verifiedText)).toBeVisible({ timeout: 60_000 });
      // path() is not available from a remote browser.
      const download = await downloading;
      expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(
        sha256Hex(file.bytes),
      );
      await menu.waitFor(/delivered ✓/);

      // Every recipient has the file, so q quits at once.
      await menu.press("q");
      const ended = await menu.exited;
      // What the menu leaves in the scrollback, after it leaves the alternate screen. Compared as
      // a boolean first, so a failure message never prints the key.
      const scrollback = stripVTControlCharacters(
        ended.transcript.slice(ended.transcript.lastIndexOf("\x1b[?1049l")),
      );
      expect(scrollback.includes(secret), "the summary holds the link's secret").toBe(false);
      expect(ended.code, `${scrollback}\n${withoutKey(ended.stderr, secret, [file.name])}`).toBe(0);
      expect(scrollback).toMatch(/^bob: delivered ✓ \(relayed\)/m);
      expect(ended.transcript.split("\x07").length - 1, "bells").toBe(1);

      // The stalled attempt, then the one through the relay the menu allowed.
      await expect.poll(async () => (await paths()).length).toBe(2);
      expect(await paths()).toEqual([
        '{"event":"path","path":"failed"}',
        '{"event":"path","path":"relay"}',
      ]);
      expect((await allocations(coturnStart)).length, "coturn allocations").toBeGreaterThan(0);

      // A connection per attempt, and the granted one reserved the page's own relay address
      // (decision 0097) and runs over a relay.
      const connections = await readPeerConnections(recipient.page);
      expect(connections.length, "recipient peer connections").toBe(2);
      expect(connections.at(-1)?.gathered, "recipient gathered").toContain("relay");
      await expect.poll(() => pathOf(recipient.page)).toMatch(/relay/);
      for (const pc of connections) {
        for (const pwd of new Set(pc.events.map((event) => event.pwd))) {
          if (pwd) {
            leaks.watchKey("recipient ICE pwd", pwd);
          }
        }
      }

      const records = await observed("recipient").records();
      expect(
        records.some((r) => r.type === "websocket-open" && new URL(r.url).pathname === "/signal"),
        "recipient websocket-open on /signal",
      ).toBe(true);
      expect(records.some((r) => r.type === "frame-sent")).toBe(true);
      expect(records.some((r) => r.type === "frame-received")).toBe(true);
    });
  });

  // The CLI can't restart ICE (node-datachannel has no restartIce), so a drop ends its attempt
  // and the recipient's page joins again as a new one, which resumes from what it has (FID-533).
  // A recovery test, left untagged so CI's recovery job stays near 4 minutes.
  test("recovers from a route cut on a new attempt, without starting over", async ({
    actor,
    observed,
    leaks,
    canary,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    await routerMode("router-b", "lossy");
    const size = 1024 * 1024 + 1;
    const file = leaks.watch(canaryFile(canary.fork("file"), { size }));
    const origin = new URL(baseURL ?? "").origin;
    // No --relay: the CLI refuses the relay, so only the direct route can carry the file.
    const cli = await startCli("a1", { origin, file });
    const stopCli = async (failure: unknown) => {
      const ended = await cli.stop();
      if (failure) {
        // stdout is the link with its key: print it with the fragment masked.
        console.error(withoutKey(`The CLI's output:\n${ended.stdout}${ended.stderr}`, ""));
      }
    };
    await withUndo([stopCli], async () => {
      const printed = await cli.link;
      leaks.watchKey("link secret from the CLI", new URL(printed).hash.slice(1));

      const recipient = await actor("recipient");
      await recordPeerConnections(recipient.context);
      await recipient.page.goto(printed);
      const downloading = recipient.page.waitForEvent("download", { timeout: 90_000 });
      const downloadButton = takeButton(recipient.page);
      await expect(downloadButton).toBeVisible({ timeout: 45_000 });
      await downloadButton.click();

      const joins = async () =>
        (await observed("recipient").records()).flatMap((record) => {
          if (record.type !== "frame-sent") {
            return [];
          }
          const message = JSON.parse(record.payload) as { t?: string; attempt?: string };
          return message.t === "join" ? [message.attempt ?? ""] : [];
        });
      const received = async () =>
        (
          await recipient.page
            .getByLabel("Download progress", { exact: true })
            .evaluateAll((els) => els.map((el) => (el as HTMLProgressElement).value))
        )[0];
      const verified = recipient.page.getByText(verifiedText);
      const tryAgain = recipient.page.getByRole("button", { name: "Try again" });

      // Samples until the recipient verified the file. The bar is gone while the new attempt
      // connects ("Connecting…"), but whenever it shows, it never goes back or past the file, and
      // "Try again" never shows.
      const values: number[] = [];
      const progress = (async () => {
        const deadline = Date.now() + 120_000;
        while (!(await verified.isVisible())) {
          expect(await tryAgain.count(), "Try again shown").toBe(0);
          const value = await received();
          if (value !== undefined) {
            expect(value, "progress went back").toBeGreaterThanOrEqual(values.at(-1) ?? 0);
            expect(value, "progress past the file").toBeLessThanOrEqual(size);
            values.push(value);
          }
          expect(Date.now(), "recipient verified in time").toBeLessThan(deadline);
          await sleep(150);
        }
      })();
      // Awaited below, after the route is back.
      progress.catch(() => {});
      await expect
        .poll(async () => (await received()) ?? 0, { timeout: 30_000 })
        .toBeGreaterThan(0);
      expect(await joins()).toHaveLength(1);
      // The containers are shared across the run, so the route comes back whatever happens here.
      let stalled = 0;
      await withUndo([restoreRoute], async () => {
        await cutRoute();
        // The recipient's browser reports the drop and its page joins again; the CLI refuses
        // that join with `turn`, and the page joins once more as a new attempt.
        await expect
          .poll(async () => (await joins()).length, { timeout: 45_000 })
          .toBeGreaterThanOrEqual(2);
        stalled = values.at(-1) ?? 0;
      });

      await progress;
      await expect(verified).toBeVisible();
      expect(values.at(-1) ?? 0, "more arrived after the cut").toBeGreaterThan(stalled);
      const download = await downloading;
      expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(
        sha256Hex(file.bytes),
      );
      // Nothing here presses it: the page recovered by itself.
      await expect(tryAgain).toHaveCount(0);

      const ended = await cli.exited;
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr).toContain("Delivered");

      // The first attempt, its repeated join when the page saw the drop first, then one new
      // attempt. When the CLI sees the drop first it refuses `turn` before the page joins
      // again, so the repeated join is missing; both orders are the recovery working.
      const sentJoins = await joins();
      expect(sentJoins.length, "join attempts").toBeGreaterThanOrEqual(2);
      expect(sentJoins.length, "join attempts").toBeLessThanOrEqual(3);
      expect(sentJoins.slice(0, -1), "the first attempt").toEqual(
        sentJoins.slice(0, -1).map(() => sentJoins[0]),
      );
      expect(sentJoins.at(-1), "the new attempt").not.toBe(sentJoins[0]);

      // A connection per attempt, both direct.
      const connections = await readPeerConnections(recipient.page);
      expect(connections.length, "recipient peer connections").toBe(2);
      const gathered = connections.flatMap((pc) => pc.gathered);
      expect(gathered, "recipient gathered").not.toContain("relay");
      for (const pc of connections) {
        for (const pwd of new Set(pc.events.map((event) => event.pwd))) {
          if (pwd) {
            leaks.watchKey("recipient ICE pwd", pwd);
          }
        }
      }
      await expect.poll(() => pathOf(recipient.page)).toMatch(/^srflx\/(srflx|prflx)$/);
    });
  });

  // The CLI as the requester (decision 0133): a drop ends its attempt too, and it joins again as a
  // new one once its own connection closed or the submitter's page refused the old attempt.
  // Chromium gives a dead route up after about 15 s, and the page's refusal came first in every
  // measured run, so no `busy` is expected here. Untagged like the test above.
  test("continues a requested file on a new attempt after a route cut", async ({
    actor,
    leaks,
    canary,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    await routerMode("router-b", "lossy");
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 1024 * 1024 + 1 }));
    const from = makeName(leaks, canary, "Anna");
    const origin = new URL(baseURL ?? "").origin;
    const cli = await startRequest("a1", { origin });
    const said = (line: string) =>
      expect.poll(() => cli.stderr().includes(line), {
        message: `the CLI said "${line}"`,
        timeout: 60_000,
        intervals: [100],
      });
    const stopCli = async (failure: unknown) => {
      maskError(failure, "", [file.name, from]);
      const ended = await cli.stop();
      if (failure) {
        // stdout holds the link and its key, and the saved file's path.
        console.error(
          withoutKey(`The CLI's output:\n${ended.stdout}${ended.stderr}`, "", [file.name, from]),
        );
      }
    };
    await withUndo([stopCli], async () => {
      const { page } = await actor("sender");
      await recordPeerConnections(page.context());
      await page.goto(await cli.link);
      // The form comes over the connection, which can take longer than an action's 5 s over `lossy`.
      const input = page.getByLabel("Choose a file");
      await expect(input).toBeVisible({ timeout: 45_000 });
      await input.setInputFiles({ name: file.name, mimeType: file.mime, buffer: file.bytes });
      await page.getByLabel("Your name").fill(from);
      await page.getByRole("button", { name: "Submit", exact: true }).click();
      await said("Received ").toBe(true);

      // The containers are shared across the run, so the route comes back whatever happens here.
      await withUndo([restoreRoute], async () => {
        await cutRoute();
        await said("The connection to the sender dropped. Trying to continue the file").toBe(true);
      });

      const ended = await cli.exited;
      expect(ended.stderr).toContain("Connected to the sender again. The file continues.");
      expect(ended.code, ended.stderr).toBe(0);
      const path = join(cli.folder, file.name);
      expect(sha256Hex(await readFile(path))).toBe(sha256Hex(file.bytes));
      expect(await readdir(cli.folder), "no partial or other file").toEqual([file.name]);
      await expect(submitted(page)).toBeVisible();

      // A connection per attempt, the second one direct again.
      expect(await readPeerConnections(page), "sender peer connections").toHaveLength(2);
      await expect.poll(() => pathOf(page)).toMatch(/^srflx\/(srflx|prflx)$/);
      await watchIcePasswords(leaks, "sender", page);
    });
  });

  // The CLI as the recipient of a page's link (decision 0146 point 11). router-b is symmetric, so
  // the two have no direct route, which the stalled attempt of the second row shows. In the third,
  // the CLI's own network lets out only TCP 443 (decision 0240).
  for (const { title, ask, router = "router-b", mode = "symmetric", port = 3478 } of [
    { title: "receives through the relay that the sender allowed up front", ask: false },
    { title: "receives through the relay once the sender is asked and allows it", ask: true },
    {
      title: "receives through the relay over TLS on a network that lets out only TCP 443",
      ask: false,
      router: "router-a",
      mode: "tcp-443",
      port: 443,
    },
  ] as const) {
    test(title, async ({ actor, leaks, canary }) => {
      test.setTimeout(120_000);
      await expect.poll(someRelayUp, { timeout: 30_000, intervals: [1_000] }).toBe(true);
      const stdoutStart = await sizeOf(serverStdoutLog);
      const coturnStart = await sizeOf(coturnLog);
      const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
      const name = makeName(leaks, canary, "Anna");
      let cli: Awaited<ReturnType<typeof startReceive>> | undefined;
      let secret = "";
      const stopCli = async (failure: unknown) => {
        maskError(failure, secret, [file.name]);
        const ended = await cli?.stop();
        if (!ended) {
          return;
        }
        if (failure) {
          console.error(
            `The CLI's output:\n${withoutKey(`${ended.stdout}${ended.stderr}`, secret, [file.name])}`,
          );
        }
        // The CLI shows its user the file's name; the link's key belongs in neither stream.
        leaks.capture(cliOutputCaptures("cli", ended, [], [file.name]));
      };
      // The routers are shared across the run, so the router goes back to its compose default.
      await withUndo([stopCli, () => routerMode(router, "cone")], async () => {
        await routerMode(router, mode);
        const { context, page } = await actor("sender");
        await recordPeerConnections(context);
        await page.goto("/send");
        await chooseFile(page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
        await continueToLinks(page);
        if (!ask) {
          await allowRelay(page);
        }
        await page.getByLabel("Who is it for?").fill(name);
        await page.getByRole("button", { name: "Add recipient", exact: true }).click();
        const link =
          (await page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
        secret = new URL(link).hash.slice(1);
        leaks.watchKey("link secret", secret);

        cli = await startReceive("a1", link);
        if (ask) {
          await page
            .getByRole("button", { name: `Allow our relay for ${name}`, exact: true })
            .click({ timeout: 45_000 });
        }
        const ended = await cli.exited;
        expect(ended.code, withoutKey(ended.stderr, secret, [file.name])).toBe(0);
        expect(ended.stderr.includes("Waiting for the sender to allow our relay…")).toBe(ask);
        expect(sha256Hex(await readFile(join(cli.folder, file.name)))).toBe(sha256Hex(file.bytes));
        await expect(deliveredRow(page, name)).toBeAttached();

        // Every attempt's path, as the sender's page reported it: none was direct.
        await expect
          .poll(() => reportedPaths(stdoutStart))
          .toEqual([
            ...(ask ? ['{"event":"path","path":"failed"}'] : []),
            '{"event":"path","path":"relay"}',
          ]);
        expect((await allocations(coturnStart)).length, "coturn allocations").toBeGreaterThan(0);
        await expectCliReleased(coturnStart, port);
        await expect.poll(() => pathOf(page)).toMatch(/relay/);
        await watchIcePasswords(leaks, "sender", page);
      });
    });
  }
});

// Decision 0033: site B's public address changes mid-transfer, so b1's signaling socket and its
// peer-to-peer flow both die at once. Its page takes its attempt back on a new socket, and the
// sender's ICE restart (0031) finds the new address. On the pages of the edge function, so b1's
// socket goes through alb, the stand-in for the load balancer, as it will on fidant.se.
test.describe("a public address that changes mid-transfer", { tag: "@recovery" }, () => {
  test.use({
    baseURL: pagesOrigin,
    remoteBrowsers: { sender: remoteBrowsers.a1, recipient: remoteBrowsers.b1 },
  });

  test("is recovered by a socket takeover and an ICE restart, without starting over", async ({
    actor,
    observed,
    leaks,
    canary,
    baseURL,
  }) => {
    await routerMode("router-b", "lossy");
    // As in the route cut: about 20 s over `lossy`, so the change lands mid-transfer, and the
    // outage still fits the 60 s download wait and expectHonestProgress's deadline.
    const size = 1024 * 1024 + 1;
    const file = leaks.watch(canaryFile(canary.fork("file"), { size }));
    const name = makeName(leaks, canary, "Anna");

    const sender = await actor("sender");
    await recordPeerConnections(sender.context);
    await sender.page.goto("/send");
    await chooseFile(sender.page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
    await continueToLinks(sender.page);
    // Only the new address can carry the rest of the file: the relay is off by default.
    await sender.page.getByLabel("Who is it for?").fill(name);
    await sender.page.getByRole("button", { name: "Add recipient", exact: true }).click();
    const link =
      (await sender.page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
    leaks.watchKey("link secret", new URL(link).hash.slice(1));

    const recipient = await actor("recipient");
    await recordPeerConnections(recipient.context);
    await recipient.page.goto(link);
    const downloading = recipient.page.waitForEvent("download", { timeout: 60_000 });
    const downloadButton = takeButton(recipient.page);
    await expect(downloadButton).toBeVisible({ timeout: 45_000 });
    await downloadButton.click();

    const frames = async (who: string, direction: "frame-sent" | "frame-received") =>
      (await observed(who).records()).flatMap((record) =>
        record.type === direction && !record.base64
          ? [JSON.parse(record.payload) as Record<string, unknown> & { t: string }]
          : [],
      );
    const sockets = async (who: string) =>
      (await observed(who).records()).filter((record) => record.type === "websocket-open");
    const received = async () =>
      (
        await recipient.page
          .getByLabel("Download progress", { exact: true })
          .evaluateAll((els) => els.map((el) => (el as HTMLProgressElement).value))
      )[0] ?? 0;

    const progress = expectHonestProgress(sender.page, recipient.page, size, name);
    // Awaited below, once the file is in.
    progress.catch(() => {});
    await expect.poll(received, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await sockets("recipient")).toHaveLength(1);

    // The routers are shared across the run, so site B gets its address back whatever happens.
    const edge = await captureEdge("router-b");
    let stalled = 0;
    await withUndo([() => edge.stop(), restoreSiteB], async () => {
      await renumberSiteB();
      await stopLoss();
      // A new socket from the new address, which took the attempt back.
      await expect
        .poll(async () => (await sockets("recipient")).length, { timeout: 45_000 })
        .toBe(2);
      stalled = await received();
      await expect
        .poll(
          async () =>
            (await frames("recipient", "frame-sent")).filter((m) => m.t === "resume").length,
          {
            timeout: 15_000,
          },
        )
        .toBe(1);
      // The rest of the file arrives over the new address, on top of what came before.
      await expect.poll(received, { timeout: 45_000 }).toBeGreaterThan(stalled);
      await progress;
      await edge.stop();

      // 0033's assumption: the old TCP connection's next segment, now from the new address,
      // matched nothing at alb and got a reset (RFC 9293, section 3.10.7.1).
      expect(
        await edge.read(
          `tcp and src host ${albIp} and src port 443 and dst host ${routerBNewIp} and tcp[tcpflags] & tcp-rst != 0`,
        ),
        "a reset from alb to the new address",
      ).not.toEqual([]);
      // The new socket and the peer-to-peer flow left from the new address.
      expect(
        await edge.read(`tcp and src host ${routerBNewIp} and dst host ${albIp} and dst port 443`),
        "signaling from the new address",
      ).not.toEqual([]);
      expect(
        await edge.read(`udp and src host ${routerBNewIp} and dst host ${routerAIp}`),
        "peer-to-peer from the new address",
      ).not.toEqual([]);

      // Checked before site B gets its address back: the recipient's page keeps its connection
      // open for a few seconds after the file, and the restore would break its route again.
      await expect(recipient.page.getByText(verifiedText)).toBeVisible();
      const download = await downloading;
      expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(
        sha256Hex(file.bytes),
      );
      await expect(recipient.page.getByRole("button", { name: "Try again" })).toHaveCount(0);
      await expect(
        sender.page.getByText(`The transfer through ${name}'s link was interrupted`),
      ).toHaveCount(0);
      for (const who of ["sender", "recipient"]) {
        const hosts = new Set((await sockets(who)).map((record) => new URL(record.url).host));
        expect([...hosts], `${who} socket hosts`).toEqual([signalHost]);
      }
      expect(await sockets("sender"), "sender sockets").toHaveLength(1);

      // One attempt: every join is the first one again, and every message names one attempt.
      const sentByRecipient = await frames("recipient", "frame-sent");
      const joins = sentByRecipient.filter((m) => m.t === "join").map((m) => JSON.stringify(m));
      expect(new Set(joins).size, "every join is the first one again").toBe(1);
      const got = {
        sender: await frames("sender", "frame-received"),
        recipient: await frames("recipient", "frame-received"),
      };
      expect(
        got.recipient.filter((m) => m.t === "host-gone"),
        "host-gone",
      ).toHaveLength(0);
      const attempts = new Set(
        [...got.sender, ...got.recipient, ...sentByRecipient]
          .filter((m) => ["join", "joined", "resume"].includes(m.t))
          .map((m) => m.attempt),
      );
      expect([...attempts], "attempt IDs").toHaveLength(1);

      for (const [who, page] of [
        ["sender", sender.page],
        ["recipient", recipient.page],
      ] as const) {
        await expectIceRestart(leaks, who, page);
        expect(
          (await readPeerConnections(page)).flatMap((pc) => pc.gathered),
          `${who} gathered`,
        ).not.toContain("relay");
      }
      await expect
        .poll(async () => `${await pathOf(sender.page)} ${await pathOf(recipient.page)}`)
        .toMatch(/^srflx\/(srflx|prflx) srflx\/(srflx|prflx)$/);
    });

    // Each resume token may appear only in the `resume` frames about its link, and the signaling
    // container logs a `resumed` line but never a token.
    const tokens = [
      ...(await frames("sender", "frame-received")),
      ...(await frames("recipient", "frame-received")),
    ].flatMap((m) =>
      m.t === "resume" && typeof m.token === "string"
        ? [{ token: m.token, link: String(m.link) }]
        : [],
    );
    expect(tokens, "resume tokens handed out").toHaveLength(3);
    let lines: string[] = [];
    await expect
      .poll(async () => {
        const logs = await signalLogs();
        await writeFile(signalLog, logs);
        lines = logs.split("\n").filter(Boolean);
        return lines.some((line) => line.startsWith('{"event":"resumed"'));
      })
      .toBe(true);
    expect(checkServerLog(lines, serverLogAllowlist)).toEqual([]);
    for (const [index, { token, link: id }] of tokens.entries()) {
      leaks.watchKey(`resume token ${index}`, token, "K", {
        link: id,
        frames: ["received resume", "sent resume"],
      });
      expect(
        lines.some((line) => line.includes(token)),
        `resume token ${index} in the log`,
      ).toBe(false);
    }
    await expectSignaling(observed, baseURL);
  });
});

/** Matches the address on its own, so 198.51.100.2 does not match 198.51.100.20. */
const addressPattern = (ip: string) => new RegExp(`(?<![\\d.])${ip.replaceAll(".", "\\.")}(?!\\d)`);

/** The types of the candidates a page gathers with `server`, and the codes of its candidate errors. */
function gather(page: Page, server: RTCIceServer): Promise<{ types: string[]; errors: number[] }> {
  return page.evaluate(async (iceServer) => {
    // A certificate of our own, and the wait for it: see relayedChannel.
    const certificates = [
      await RTCPeerConnection.generateCertificate({
        name: "ECDSA",
        namedCurve: "P-256",
      } as EcKeyGenParams),
    ];
    const pc = new RTCPeerConnection({ iceServers: [iceServer], certificates });
    await pc.getStats();
    const types: string[] = [];
    const errors: number[] = [];
    pc.addEventListener("icecandidate", ({ candidate }) => {
      if (candidate?.type) {
        types.push(candidate.type);
      }
    });
    pc.addEventListener("icecandidateerror", (event) => errors.push(event.errorCode));
    const complete = new Promise<void>((resolve) => {
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") {
          resolve();
        }
      });
    });
    pc.createDataChannel("probe");
    await pc.setLocalDescription();
    await complete;
    pc.close();
    return { types, errors };
  }, server);
}

type RelayGlobals = typeof globalThis & {
  relay?: { pc: RTCPeerConnection; channel?: RTCDataChannel; received?: Promise<string> };
};

/** Opens both peers on the app's origin, a secure context, recording their peer connections. */
async function relayPeers(actor: (name: string) => Promise<Actor>): Promise<[Page, Page]> {
  const open = async (name: string) => {
    const { context, page } = await actor(name);
    await recordPeerConnections(context);
    await page.goto("/");
    return page;
  };
  return [await open("sender"), await open("recipient")];
}

/** Connects the two pages over a relay-only data channel and sends 64 KiB through it. */
async function relayedChannel(
  sender: Page,
  recipient: Page,
  ice: RTCIceServer,
): Promise<{ path: string; echoed: boolean }> {
  const config: RTCConfiguration = { iceServers: [ice], iceTransportPolicy: "relay" };
  // Each callback runs in a page, so it repeats the helpers it needs.
  // Each connection gets a certificate made beforehand and waits for a getStats round trip before
  // its first description. Chromium hands even a supplied certificate to the transport
  // asynchronously, and an offer set before it arrives fails with "Fingerprint provided but no
  // identity available" (FID-274, FID-194).
  const offer = await sender.evaluate(async (config) => {
    const certificates = [
      await RTCPeerConnection.generateCertificate({
        name: "ECDSA",
        namedCurve: "P-256",
      } as EcKeyGenParams),
    ];
    const pc = new RTCPeerConnection({ ...config, certificates });
    await pc.getStats();
    (globalThis as RelayGlobals).relay = { pc, channel: pc.createDataChannel("relay") };
    await pc.setLocalDescription();
    while (pc.iceGatheringState !== "complete") {
      await new Promise((done) => pc.addEventListener("icegatheringstatechange", done));
    }
    return { type: "offer" as const, sdp: pc.localDescription?.sdp ?? "" };
  }, config);
  const answer = await recipient.evaluate(
    async ({ config, offer }) => {
      const certificates = [
        await RTCPeerConnection.generateCertificate({
          name: "ECDSA",
          namedCurve: "P-256",
        } as EcKeyGenParams),
      ];
      const pc = new RTCPeerConnection({ ...config, certificates });
      await pc.getStats();
      const received = new Promise<string>((resolve) => {
        pc.addEventListener("datachannel", ({ channel }) => {
          channel.binaryType = "arraybuffer";
          channel.addEventListener("message", async ({ data }) => {
            const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
            resolve(Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join(""));
          });
        });
      });
      (globalThis as RelayGlobals).relay = { pc, received };
      await pc.setRemoteDescription(offer);
      await pc.setLocalDescription();
      while (pc.iceGatheringState !== "complete") {
        await new Promise((done) => pc.addEventListener("icegatheringstatechange", done));
      }
      return { type: "answer" as const, sdp: pc.localDescription?.sdp ?? "" };
    },
    { config, offer },
  );
  const sent = await sender.evaluate(async (answer) => {
    const relay = (globalThis as RelayGlobals).relay;
    const channel = relay?.channel;
    if (!relay || !channel) {
      throw new Error("no channel");
    }
    await relay.pc.setRemoteDescription(answer);
    await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error(`not open: ${relay.pc.connectionState}`)), 20_000);
      channel.addEventListener("open", resolve);
    });
    const bytes = crypto.getRandomValues(new Uint8Array(64 * 1024));
    channel.send(bytes);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  }, answer);
  const received = await recipient.evaluate(() =>
    Promise.race([
      (globalThis as RelayGlobals).relay?.received,
      new Promise<string>((resolve) => setTimeout(() => resolve("nothing"), 20_000)),
    ]),
  );
  await expect.poll(() => pathOf(sender)).not.toBe("none");
  const path = await pathOf(sender);
  for (const page of [sender, recipient]) {
    await page.evaluate(() => (globalThis as RelayGlobals).relay?.pc.close());
  }
  return { path, echoed: sent === received };
}

/** TURN on the relay box, with credentials for `secret`. */
const relayIce = (transport: "udp" | "tls", secret: string): RTCIceServer => ({
  urls:
    transport === "tls"
      ? `turns:${relayHost}:443?transport=tcp`
      : // By address: Chrome resolves names through --host-resolver-rules for TCP only.
        `turn:${relayIp}:3478?transport=udp`,
  ...turnCredentials(secret, Date.now()),
});

/** The process ID of the relay box's coturn, which changes when coturn restarts. */
const coturnPid = () => inRelay("systemctl", "show", "-p", "MainPID", "--value", "coturn");

// The standalone relay (networks/relay), set up by apps/infra/relay/install.sh as on a new server.
test.describe("the relay box", () => {
  test.use({ remoteBrowsers: { sender: remoteBrowsers.a1, recipient: remoteBrowsers.b1 } });
  test.beforeAll(() => routerMode("router-b", "cone"));

  test("comes up from install.sh with its key and firewall", async () => {
    expect(await inRelay("systemctl", "is-active", "coturn")).toBe("active\n");
    expect(
      await inRelay(
        "stat",
        "-c",
        "%a %U:%G",
        "/etc/fidant-relay/relay.key",
        "/etc/turnserver.conf",
      ),
    ).toBe("600 root:root\n640 root:turnserver\n");
    expect(
      await inRelay(
        ..."openssl pkey -pubin -in /etc/fidant-relay/relay.pub -noout -text".split(" "),
      ),
    ).toMatch(/Public-Key: \(3072 bit\)/);
    const ufw = await inRelay("ufw", "status");
    expect(ufw).toMatch(/^Status: active/);
    const rules = ["22/tcp", "80/tcp", "443/tcp", "3478/udp", "49152:65535/udp"];
    // After the status line, a blank line and two header lines, one line per rule and address family.
    const allowed = ufw
      .split("\n")
      .slice(4)
      .filter(Boolean)
      .map((line) => line.split(/\s+ALLOW\s/)[0]);
    expect(allowed).toEqual([...rules, ...rules.map((rule) => `${rule} (v6)`)]);
    expect(await inRelay("ss", "-lnu")).toMatch(/:3478\b/);
    expect(await inRelay("stat", "-c", "%a %U:%G", "/run/fidant-relay-conf.lock")).toBe(
      "600 root:root\n",
    );
    const pins = "Restart,RestartUSec,StartLimitIntervalUSec";
    // Sorted: the order of the lines is systemd's.
    expect(
      (await inRelay("systemctl", "show", "-p", pins, "coturn")).trim().split("\n").sort(),
    ).toEqual(["Restart=on-failure", "RestartUSec=5s", "StartLimitIntervalUSec=0"]);
  });

  // Until it is handed a secret, the relay answers STUN and refuses every allocation.
  test("refuses relaying before it has a secret", async ({ actor }) => {
    const server = {
      // By address: Chrome resolves names through --host-resolver-rules for TCP only.
      urls: [`stun:${relayIp}:3478`, `turn:${relayIp}:3478?transport=udp`],
      ...turnCredentials(randomBytes(32).toString("hex"), Date.now()),
    };
    for (const name of ["sender", "recipient"]) {
      const { page } = await actor(name);
      const { types, errors } = await gather(page, server);
      expect(types, name).toContain("srflx");
      expect(types, name).not.toContain("relay");
      expect(errors, name).toContain(401);
    }
    expect(await inRelay("systemctl", "show", "-p", "NRestarts", "--value", "coturn")).toBe("0\n");
  });

  test("keeps its journal for 29 days and forwards none of it to syslog", async () => {
    const { files, settings } = winningJournald(
      await inRelay("systemd-analyze", "cat-config", "systemd/journald.conf"),
    );
    expect(files).toEqual(
      expect.arrayContaining([
        "/usr/lib/systemd/journald.conf.d/syslog.conf",
        "/etc/systemd/journald.conf.d/zz-retention.conf",
      ]),
    );
    expect(Object.fromEntries(settings)).toMatchObject({
      ForwardToSyslog: "no",
      MaxRetentionSec: "29day",
      MaxFileSec: "1day",
    });

    // A later file that undoes one of its values stops install.sh right after journald's restart.
    // reset-failed clears systemd's start limit, which four restarts in a few seconds reach.
    const override = "/etc/systemd/journald.conf.d/zzz-fidant-e2e.conf";
    const removeOverride = () =>
      inRelay(
        "sh",
        "-c",
        `rm -f ${override} /tmp/install.log && systemctl reset-failed systemd-journald \
          && systemctl restart systemd-journald`,
      );
    await withUndo([removeOverride], async () => {
      for (const setting of ["ForwardToSyslog=yes", "MaxRetentionSec=1week", "MaxFileSec=1week"]) {
        await inRelay("sh", "-c", `printf '[Journal]\\n%s\\n' ${setting} >${override}`);
        expect(
          await inRelay(
            "sh",
            "-c",
            `systemctl reset-failed systemd-journald; set -a; . /relay-config/env; \
              sh /relay/install.sh >/tmp/install.log 2>&1; \
              echo "exit $?"; grep '^fidant-relay:' /tmp/install.log`,
          ),
          setting,
        ).toBe(
          "exit 1\nfidant-relay: journald's last ForwardToSyslog, MaxRetentionSec and MaxFileSec must be no, 29day and 1day\n",
        );
      }
    });
  });

  test("keeps certbot's log for 29 days like the journal", async () => {
    const dir = "/var/log/letsencrypt";
    await inRelay(
      "sh",
      "-c",
      `install -d -m 700 ${dir} && touch -d '40 days ago' ${dir}/fidant-old && touch ${dir}/fidant-new`,
    );
    await inRelay("systemd-tmpfiles", "--clean");
    const left = (await inRelay("ls", dir)).split("\n");
    expect(left).toContain("fidant-new");
    expect(left).not.toContain("fidant-old");
    expect(await inRelay("systemctl", "is-enabled", "logrotate.timer")).toBe("enabled\n");
  });

  test.describe("with a secret", () => {
    let secret = "";
    const rotated = randomBytes(32).toString("hex");
    test.beforeAll(async () => {
      secret = randomBytes(32).toString("hex");
      await applyRelaySecret(secret);
    });

    test("relays over UDP", async ({ actor }) => {
      const [sender, recipient] = await relayPeers(actor);
      const { path, echoed } = await relayedChannel(sender, recipient, relayIce("udp", secret));
      expect(echoed).toBe(true);
      expect(path).toMatch(/^relay\+udp\/(relay|prflx)$/);
    });

    test("accepts the new and the previous secret after a rotation, then drops the old one after 24 hours", async ({
      actor,
    }) => {
      const [sender, recipient] = await relayPeers(actor);
      // Re-applying the same secret writes nothing: each write blocks new allocations.
      const written = () => inRelay("stat", "-c", "%y", "/var/lib/fidant-relay/turndb");
      const before = await written();
      await applyRelaySecret(secret);
      expect(await written()).toBe(before);
      await withUndo([() => applyRelaySecret(secret)], async () => {
        await applyRelaySecret(rotated);
        const state = ["current", "previous", "previous-since"].map(
          (f) => `/var/lib/fidant-relay/${f}`,
        );
        expect(await inRelay("stat", "-c", "%a %U:%G", ...state)).toBe("600 root:root\n".repeat(3));
        for (const credentials of [secret, rotated]) {
          const { echoed } = await relayedChannel(sender, recipient, relayIce("udp", credentials));
          expect(echoed).toBe(true);
        }
        await inRelay("sh", "-c", "echo 0 >/var/lib/fidant-relay/previous-since");
        await applyRelaySecret(rotated);
        const { types, errors } = await gather(sender, relayIce("udp", secret));
        expect(types).not.toContain("relay");
        expect(errors).toContain(401);
      });
    });

    test("applies a hand-out when previous-since is empty, missing, garbage, zero-led, in the future or oversized", async () => {
      const dir = "/var/lib/fidant-relay";
      const stored = () =>
        inRelay("sqlite3", `${dir}/turndb`, "SELECT value FROM turn_secret ORDER BY value");
      await withUndo([() => applyRelaySecret(secret)], async () => {
        const future = "echo $(( $(date +%s) + 100000 )) >";
        // Oversized: 11 digits, and 20, which is past what the shell's arithmetic can read.
        const oversized = ["echo 99999999999 >", "echo 99999999999999999999 >"];
        for (const lose of [": >", "rm", "echo x >", "echo 08 >", future, ...oversized]) {
          // A crash in a rotation to `rotated`, after current moved to previous.
          await inRelay(
            "sh",
            "-c",
            `mv ${dir}/current ${dir}/previous && ${lose} ${dir}/previous-since`,
          );
          await applyRelaySecret(rotated);
          expect(await stored(), lose).toBe(`${[secret, rotated].sort().join("\n")}\n`);
          // The relay's own clock, read after the script wrote the file, so no allowance.
          const times = await inRelay("sh", "-c", `cat ${dir}/previous-since; date +%s`);
          expect(times, lose).toMatch(/^\d{10}\n\d{10}\n$/);
          const [since, now] = times.split("\n").map(Number);
          expect(since, lose).toBeLessThanOrEqual(now ?? 0);
          await applyRelaySecret(secret);
        }
      });
    });

    test("keeps its current secret when the hand-out can't be opened", async ({ actor }) => {
      const seal = (key: string, plaintext: string) =>
        publicEncrypt(
          { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
          Buffer.from(plaintext),
        ).toString("base64");
      const otherKey = generateKeyPairSync("rsa", { modulusLength: 3072 }).publicKey;
      const foreign = `${seal(otherKey.export({ type: "spki", format: "pem" }).toString(), secret)}\n`;
      const notHex = `${seal(await inRelay("cat", "/etc/fidant-relay/relay.pub"), "x".repeat(64))}\n`;
      /** What `script` prints on stdout and stderr when fed `body`, then its exit code. */
      const feed = (script: string, body: string) =>
        inRelay("sh", "-c", `printf '%s' '${body}' | ${script} 2>&1; echo "exit $?"`);
      const cannotOpen = "fidant-relay: cannot open the secret\nexit 1\n";

      expect(await feed("fidant-relay-apply-secret", "not base64\n")).toBe(cannotOpen);
      expect(await feed("fidant-relay-apply-secret", foreign)).toBe(cannotOpen);
      expect(await feed("fidant-relay-apply-secret", notHex)).toBe(
        "fidant-relay: not a secret\nexit 1\n",
      );
      // What fidant.se answers for the hand-out's path until it serves hand-outs: its page.
      const page = '<!doctype html>\n<html lang="en"><title>Fidant</title></html>\n';
      expect(await feed("fidant-relay-secret -", page)).toBe("exit 0\n");
      // A hand-out's shape, 512 characters and a newline, gets past the fetch's check.
      expect(foreign).toHaveLength(513);
      expect(await feed("fidant-relay-secret -", foreign)).toBe(cannotOpen);
      expect(await inRelay("cat", "/var/lib/fidant-relay/current")).toBe(`${secret}\n`);

      const [sender, recipient] = await relayPeers(actor);
      const { echoed } = await relayedChannel(sender, recipient, relayIce("udp", secret));
      expect(echoed).toBe(true);
    });

    test("keeps its key and secret when install.sh runs again", async ({ actor }) => {
      const state = () =>
        inRelay(
          "sh",
          "-c",
          "sha256sum /etc/fidant-relay/relay.pub; cat /var/lib/fidant-relay/current",
        );
      const before = await state();
      expect(before).toContain(secret);
      await inRelay("sh", "-c", "set -a; . /relay-config/env; sh /relay/install.sh");
      expect(await state()).toBe(before);

      const [sender, recipient] = await relayPeers(actor);
      const { echoed } = await relayedChannel(sender, recipient, relayIce("udp", secret));
      expect(echoed).toBe(true);
    });

    test("relays over TLS on 443", async ({ actor }) => {
      await routerMode("router-b", "tcp-443");
      await withUndo([() => routerMode("router-b", "cone")], async () => {
        const [sender, recipient] = await relayPeers(actor);
        const { path, echoed } = await relayedChannel(sender, recipient, relayIce("tls", secret));
        expect(echoed).toBe(true);
        expect(path).toMatch(/^relay\+tls\//);
      });
    });

    test("reloads a renewed certificate without dropping coturn", async ({ actor }) => {
      const tls = "/etc/fidant-relay/tls";
      // As certbot does, live/ links into archive/. The run's pair keeps the SPKI pin and TLS read.
      await inRelay(
        "sh",
        "-c",
        `mkdir -p /tmp/archive /tmp/lineage /tmp/mismatch && cp ${tls}/turn.key /tmp/archive/privkey1.pem \
          && openssl req -x509 -key /tmp/archive/privkey1.pem -days 1 -subj /CN=${relayHost} \
            -CA ${tls}/turn.crt -CAkey ${tls}/turn.key -addext subjectAltName=DNS:${relayHost} -out /tmp/archive/fullchain1.pem \
          && ln -sf /tmp/archive/privkey1.pem /tmp/lineage/privkey.pem \
          && ln -sf /tmp/archive/fullchain1.pem /tmp/lineage/fullchain.pem \
          && ln -sf /tmp/archive/fullchain1.pem /tmp/mismatch/fullchain.pem \
          && openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 -out /tmp/mismatch/privkey.pem`,
      );
      const installed = (lineage: string) =>
        inRelay(
          "sh",
          "-c",
          `RENEWED_LINEAGE=${lineage} fidant-relay-cert-installed 2>&1; echo "exit $?"`,
        );
      const files = () => inRelay("sh", "-c", `ls ${tls}; sha256sum ${tls}/*`);
      const fingerprint = "openssl x509 -noout -fingerprint -sha256";
      const served = () =>
        inRelay(
          "sh",
          "-c",
          `openssl s_client -connect 127.0.0.1:443 </dev/null 2>/dev/null | ${fingerprint}`,
        );

      const before = await files();
      expect(await installed("/tmp/mismatch")).toBe(
        "fidant-relay: the certificate and key in /tmp/mismatch don't match\nexit 1\n",
      );
      expect(await files()).toBe(before);

      const running = await coturnPid();
      const listed = await inRelay("ls", tls);
      expect(await installed("/tmp/lineage")).toBe("exit 0\n");
      expect(await inRelay("ls", tls)).toBe(listed);
      expect(await coturnPid()).toBe(running);
      await inRelay("cmp", "/tmp/lineage/fullchain.pem", `${tls}/turn.crt`);
      expect(await inRelay("stat", "-c", "%a %U:%G", `${tls}/turn.key`)).toBe(
        "640 root:turnserver\n",
      );
      const renewed = await inRelay("sh", "-c", `${fingerprint} -in /tmp/lineage/fullchain.pem`);
      await expect.poll(served).toBe(renewed);

      const [sender, recipient] = await relayPeers(actor);
      const { path, echoed } = await relayedChannel(sender, recipient, relayIce("tls", secret));
      expect(echoed).toBe(true);
      expect(path).toMatch(/^relay\+tls\//);
    });

    test("installs a first certificate whose deploy hook didn't finish", async ({ actor }) => {
      const tls = "/etc/fidant-relay/tls";
      const saved = "/tmp/first-cert";
      const lineage = `/etc/letsencrypt/live/${relayHost}`;
      const fingerprint = "openssl x509 -noout -fingerprint -sha256";
      const served = () =>
        inRelay(
          "sh",
          "-c",
          `timeout 5 openssl s_client -connect 127.0.0.1:443 </dev/null 2>/dev/null | ${fingerprint} 2>/dev/null || true`,
        );
      const restoreCertificate = () =>
        inRelay(
          "sh",
          "-c",
          `for f in turn.crt turn.key; do [ -e ${saved}/$f ] && mv ${saved}/$f ${tls}/; done; \
            rm -rf /etc/letsencrypt/live /tmp/stub ${saved}; systemctl restart coturn`,
        );
      await withUndo([restoreCertificate], async () => {
        await inRelay(
          "sh",
          "-c",
          `mkdir ${saved} && mv ${tls}/turn.crt ${tls}/turn.key ${saved}/ && systemctl restart coturn`,
        );
        await expect.poll(() => inRelay("ss", "-lnu")).toMatch(/:3478\b/);
        expect(await served()).toBe("");
        const held = "sha256sum /var/lib/fidant-relay/current 2>&1";
        const before = await inRelay("sh", "-c", held);
        expect(
          await inRelay(
            "sh",
            "-c",
            `mkdir /tmp/stub && printf '#!/bin/sh\\ntouch /tmp/stub/called\\n' >/tmp/stub/curl \
              && chmod +x /tmp/stub/curl && PATH=/tmp/stub:$PATH /usr/local/bin/fidant-relay-secret; \
              echo "exit $?"; [ -e /tmp/stub/called ] && echo posted || echo silent`,
          ),
        ).toBe("exit 0\nsilent\n");
        expect(await inRelay("sh", "-c", held)).toBe(before);
        const running = await coturnPid();
        // As certbot leaves it when the hook never ran: live/ links to the files.
        await inRelay(
          "sh",
          "-c",
          `mkdir -p ${lineage} && ln -s ${saved}/turn.crt ${lineage}/fullchain.pem \
            && ln -s ${saved}/turn.key ${lineage}/privkey.pem`,
        );
        expect(await inRelay("sh", "-c", 'fidant-relay-cert 2>&1; echo "exit $?"')).toBe(
          "exit 0\n",
        );
        expect(await coturnPid()).not.toBe(running);
        await inRelay("cmp", `${saved}/turn.crt`, `${tls}/turn.crt`);
        const certificate = await inRelay("sh", "-c", `${fingerprint} -in ${saved}/turn.crt`);
        await expect.poll(served).toBe(certificate);

        const [sender, recipient] = await relayPeers(actor);
        const { path, echoed } = await relayedChannel(sender, recipient, relayIce("tls", secret));
        expect(echoed).toBe(true);
        expect(path).toMatch(/^relay\+tls\//);
      });
    });

    test("maps its DNS name to external-ip only when the name points elsewhere", async ({
      actor,
    }) => {
      const line = () => inRelay("sh", "-c", "grep '^external-ip=' /etc/turnserver.conf || true");
      // /etc/hosts is a bind mount, so it is rewritten in place. No ip: the name doesn't resolve.
      const resolveTo = (ip?: string) =>
        inRelay(
          "sh",
          "-c",
          `{ cat /tmp/hosts; ${ip ? `echo '${ip} ${relayHost}'` : ":"}; } >/etc/hosts \
            && fidant-relay-address`,
        );
      const elsewhere = `external-ip=198.51.100.99/${relayIp}\n`;
      expect(await inRelay("systemctl", "is-active", "fidant-relay-address.timer")).toBe(
        "active\n",
      );
      await inRelay("cp", "/etc/hosts", "/tmp/hosts");
      // Restoring /etc/hosts alone would leave a line behind: the name then doesn't resolve.
      await withUndo([() => resolveTo(relayIp), () => resolveTo()], async () => {
        let running = await coturnPid();
        const inode = () => inRelay("stat", "-c", "%i", "/etc/turnserver.conf");
        const before = await inode();
        await resolveTo("198.51.100.99");
        expect(await line()).toBe(elsewhere);
        expect(await coturnPid()).not.toBe(running);
        // Replaced, never truncated in place: a crash mid-write would leave coturn with no auth.
        expect(await inode()).not.toBe(before);
        expect(await inRelay("stat", "-c", "%a %U:%G", "/etc/turnserver.conf")).toBe(
          "640 root:turnserver\n",
        );
        expect(await inRelay("sh", "-c", "ls /etc/turnserver.conf*")).toBe(
          "/etc/turnserver.conf\n",
        );
        await inRelay("sh", "-c", "set -a; . /relay-config/env; sh /relay/install.sh");
        expect(await line()).toBe(elsewhere);

        running = await coturnPid();
        await resolveTo("198.51.100.99");
        expect(await coturnPid()).toBe(running);
        await resolveTo();
        expect(await line()).toBe(elsewhere);
        expect(await coturnPid()).toBe(running);
        // A loopback answer, as from an installer's `127.0.1.1 <hostname>` line, counts as none.
        await resolveTo("127.0.1.1");
        expect(await line()).toBe(elsewhere);
        expect(await coturnPid()).toBe(running);

        await resolveTo(relayIp);
        expect(await line()).toBe("");
        expect(await coturnPid()).not.toBe(running);
      });
      expect(await line()).toBe("");

      const [sender, recipient] = await relayPeers(actor);
      const { echoed } = await relayedChannel(sender, recipient, relayIce("udp", secret));
      expect(echoed).toBe(true);
    });

    test("leaves no temp file of its config behind when a writer stops early, and waits for the lock", async () => {
      // Fails only the install that sets a writer's temp file's mode, right after its mktemp.
      const shim = 'case "$*" in *turnserver.conf.*) exit 1 ;; esac; exec /usr/bin/install "$@"';
      const config = () =>
        inRelay(
          "sh",
          "-c",
          "ls /etc/turnserver.conf* /etc/fidant-relay/tls; sha256sum /etc/turnserver.conf",
        );
      const before = await config();
      const running = await coturnPid();
      await inRelay("cp", "/etc/hosts", "/tmp/hosts");
      const restoreWriters = () =>
        inRelay(
          "sh",
          "-c",
          "cat /tmp/hosts >/etc/hosts; rm -rf /tmp/hosts /tmp/shim /tmp/shim-sleep /tmp/install.out; systemctl start fidant-relay-address.timer",
        );
      await withUndo([restoreWriters], async () => {
        // Its timer would write the config without the shim.
        await inRelay("systemctl", "stop", "fidant-relay-address.timer");
        await inRelay(
          "sh",
          "-c",
          `mkdir /tmp/shim && printf '#!/bin/sh\\n%s\\n' '${shim}' >/tmp/shim/install \
            && chmod +x /tmp/shim/install && echo '198.51.100.99 ${relayHost}' >>/etc/hosts`,
        );
        for (const writer of ["fidant-relay-address", "sh /relay/install.sh"]) {
          const run = `set -a; . /relay-config/env; PATH=/tmp/shim:$PATH; ${writer} >/dev/null 2>&1`;
          expect(await inRelay("sh", "-c", `${run}; echo "exit $?"`), writer).toBe("exit 1\n");
          expect(await config(), writer).toBe(before);
        }
        // A signal that stops a writer, or the deploy hook, removes its temp file too, though dash runs no EXIT trap on one by default.
        await inRelay(
          "sh",
          "-c",
          `mkdir /tmp/shim-sleep && printf '#!/bin/sh\\ncase "$*" in *turnserver.conf.*|*/new.*) sleep 60 ;; esac; exec /usr/bin/install "$@"\\n' >/tmp/shim-sleep/install \
            && chmod +x /tmp/shim-sleep/install`,
        );
        const hook = "env RENEWED_LINEAGE=/nonexistent fidant-relay-cert-installed";
        for (const writer of ["fidant-relay-address", "sh /relay/install.sh", hook]) {
          const run = `set -a; . /relay-config/env; PATH=/tmp/shim-sleep:$PATH; timeout 10 ${writer} >/dev/null 2>&1`;
          expect(await inRelay("sh", "-c", `${run}; echo "exit $?"`), writer).toBe("exit 124\n");
          expect(await config(), writer).toBe(before);
        }
        // Each writer waits while the other holds the lock. Only the install traces the wait.
        const locked = "set -a; . /relay-config/env; flock /run/fidant-relay-conf.lock timeout";
        expect(await inRelay("sh", "-c", `${locked} 1 fidant-relay-address; echo "exit $?"`)).toBe(
          "exit 124\n",
        );
        expect(
          await inRelay(
            "sh",
            "-c",
            `${locked} 15 sh /relay/install.sh >/tmp/install.out 2>&1; echo "exit $?"; tail -n 1 /tmp/install.out`,
          ),
        ).toBe("exit 124\n+ flock -w 60 9\n");
        expect(await config()).toBe(before);
        expect(await coturnPid()).toBe(running);
      });
    });

    test("makes the config lock 0600 whichever writer creates it", async () => {
      const lock = "/run/fidant-relay-conf.lock";
      const mode = () => inRelay("stat", "-c", "%a %U:%G", lock);
      const before = await inRelay("sh", "-c", "sha256sum /etc/turnserver.conf");
      const running = await coturnPid();
      const restoreLock = () =>
        inRelay(
          "sh",
          "-c",
          "rm -rf /tmp/shim-lock; chmod 600 /run/fidant-relay-conf.lock; systemctl start fidant-relay-address.timer",
        );
      await withUndo([restoreLock], async () => {
        await inRelay("systemctl", "stop", "fidant-relay-address.timer");
        await inRelay("rm", "-f", lock);
        await inRelay("fidant-relay-address");
        expect(await mode()).toBe("600 root:root\n");
        // The install fails at its temp file's mode, after it took the lock, so it changes nothing.
        await inRelay(
          "sh",
          "-c",
          `mkdir /tmp/shim-lock && printf '#!/bin/sh\ncase "$*" in *turnserver.conf.*) exit 1 ;; esac; exec /usr/bin/install "$@"\n' >/tmp/shim-lock/install \
            && chmod +x /tmp/shim-lock/install && rm -f ${lock}`,
        );
        await inRelay(
          "sh",
          "-c",
          "set -a; . /relay-config/env; PATH=/tmp/shim-lock:$PATH; sh /relay/install.sh >/dev/null 2>&1; true",
        );
        expect(await mode()).toBe("600 root:root\n");
        expect(await inRelay("sh", "-c", "sha256sum /etc/turnserver.conf")).toBe(before);
        expect(await coturnPid()).toBe(running);
      });
    });

    test("asks Let's Encrypt for a certificate only once its name resolves", async () => {
      const marker = "/tmp/certbot-ran";
      await inRelay(
        "sh",
        "-c",
        `printf '#!/bin/sh\\ntouch ${marker}\\n' >/tmp/certbot && chmod +x /tmp/certbot && cp /etc/hosts /tmp/hosts-cert`,
      );
      const run = () =>
        inRelay(
          "sh",
          "-c",
          `rm -f ${marker}; PATH=/tmp:$PATH fidant-relay-cert; echo "exit $?"; ls ${marker} 2>&1; true`,
        );
      const restoreHosts = () =>
        inRelay("sh", "-c", `cat /tmp/hosts-cert >/etc/hosts; rm -f /tmp/certbot ${marker}`);
      await withUndo([restoreHosts], async () => {
        expect(await run()).toMatch(/^exit 0\n.*No such file/);
        await inRelay("sh", "-c", `echo '${relayIp} ${relayHost}' >>/etc/hosts`);
        expect(await run()).toBe(`exit 0\n${marker}\n`);
        await inRelay("fidant-relay-address");
        expect(await inRelay("sh", "-c", "grep '^external-ip=' /etc/turnserver.conf || true")).toBe(
          "",
        );
      });
    });

    test("logs its traffic only while fidant-relay-log runs, and deletes the log by itself", async ({
      actor,
    }) => {
      const dir = "/run/fidant-relay-log";
      const override = "/run/systemd/system/fidant-relay-log.service.d";
      const command = () =>
        inRelay(
          "sh",
          "-c",
          `tr '\\0' ' ' </proc/$(systemctl show -p MainPID --value coturn)/cmdline`,
        );
      const unit = (property: string) =>
        inRelay("systemctl", "show", "-p", property, "--value", "fidant-relay-log");
      const size = async () => Number(await inRelay("sh", "-c", `wc -c <${dir}/turn.log`));
      const start = () => inRelay("systemctl", "start", "fidant-relay-log");
      const strayLogs = () => inRelay("find", "/tmp", "/var/tmp", "/var/log", "-name", "turn*log");
      const openFiles = () =>
        inRelay("sh", "-c", "ls -l /proc/$(systemctl show -p MainPID --value coturn)/fd");
      const off = "/usr/bin/turnserver -c /etc/turnserver.conf --pidfile= --log-file=/dev/null ";
      const on = `/usr/bin/turnserver -c /etc/turnserver.conf --pidfile= --verbose --new-log-timestamp --log-file=${dir}/turn.log `;
      const expectOff = async () => {
        expect(await command()).toBe(off);
        expect(await inRelay("sh", "-c", `grep -c ${dir} /proc/mounts; ls -A ${dir}`)).toBe("0\n");
        expect(await strayLogs()).toBe("");
        expect(await inRelay("systemctl", "is-active", "coturn")).toBe("active\n");
      };
      const turnOff = () =>
        inRelay(
          "sh",
          "-c",
          `rm -rf ${override}; systemctl daemon-reload; systemctl stop fidant-relay-log`,
        );
      expect(await command()).toBe(off);
      await withUndo([turnOff], async () => {
        await start();
        expect(await command()).toBe(on);
        // In memory, so a reboot deletes it.
        expect(await inRelay("findmnt", "-no", "FSTYPE,SIZE", dir)).toMatch(/^tmpfs\s+64M\n$/);
        expect(await inRelay("stat", "-c", "%a %U:%G", dir)).toBe("750 root:turnserver\n");
        const [sender, recipient] = await relayPeers(actor);
        const { echoed } = await relayedChannel(sender, recipient, relayIce("udp", secret));
        expect(echoed).toBe(true);
        // coturn writes a client's address when its session closes.
        const addresses = (await clientAddresses()).map(addressPattern);
        await expect
          .poll(
            async () => {
              const log = await inRelay("cat", `${dir}/turn.log`);
              return addresses.some((address) => address.test(log));
            },
            { timeout: 20_000 },
          )
          .toBe(true);

        // A second start keeps the first one's end, and coturn's restart keeps the log going.
        const sleeper = await unit("MainPID");
        await start();
        expect(await unit("MainPID")).toBe(sleeper);
        const before = await size();
        await inRelay("systemctl", "restart", "coturn");
        expect(await command()).toBe(on);
        expect(await size()).toBeGreaterThan(before);

        // A full log takes no more lines, and coturn then writes them nowhere else and goes on relaying.
        await inRelay(
          "sh",
          "-c",
          `dd if=/dev/zero of=${dir}/turn.log oflag=append conv=notrunc bs=1M 2>/dev/null || true`,
        );
        for (const restart of [false, true]) {
          if (restart) {
            await inRelay("systemctl", "restart", "coturn");
          }
          expect(
            (await relayedChannel(sender, recipient, relayIce("udp", secret))).echoed,
            `restart: ${restart}`,
          ).toBe(true);
          expect(await strayLogs()).toBe("");
          // coturn closes the log when a write to it fails, so it did have lines to write.
          expect(await openFiles()).not.toContain("turn.log");
        }
        await inRelay("journalctl", "--sync");
        const journal = (await inRelay("journalctl", "-b", "-o", "export", "--no-pager")).split(
          "\n",
        );
        expect(journal).toContain("UNIT=fidant-relay-log.service");
        expect(journal.filter((line) => line === "_COMM=turnserver")).toEqual([]);

        // A restart, such as one a package upgrade makes, turns it off instead of starting over.
        await inRelay("sh", "-c", "systemctl restart fidant-relay-log 2>/dev/null || true");
        await expectOff();
        expect(await unit("ActiveState")).toBe("inactive\n");

        await inRelay(
          "sh",
          "-c",
          `mkdir -p ${override} && printf '[Service]\\nExecStart=\\nExecStart=/usr/bin/sleep 5\\n' \
            >${override}/short.conf && systemctl daemon-reload`,
        );
        // In one call, so that a slow machine doesn't look after the 5 s have passed.
        expect(
          await inRelay("sh", "-c", `systemctl start fidant-relay-log && cat ${dir}/on`),
        ).toContain("--verbose");
        await expect.poll(() => unit("ActiveState"), { timeout: 20_000 }).toBe("inactive\n");
        await expectOff();
      });
    });

    test("keeps secrets and client addresses out of its journal", async () => {
      // A hand-out of the current secret, sealed on the relay, so argv holds only file names.
      await inRelay(
        "sh",
        "-c",
        `tr -d '\\n' </var/lib/fidant-relay/current | openssl pkeyutl -encrypt -pubin \
          -inkey /etc/fidant-relay/relay.pub -pkeyopt rsa_padding_mode:oaep \
          -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 | base64 -w0 >/tmp/hand-out \
          && echo 'not a hand-out' >/tmp/garbage`,
      );
      // Through a unit, so what apply prints lands in the journal.
      const apply = (body: string) =>
        inRelay(
          "sh",
          "-c",
          `systemd-run --wait --collect --quiet sh -c 'fidant-relay-apply-secret <${body}'; echo "exit $?"`,
        );
      expect(await apply("/tmp/hand-out")).toBe("exit 0\n");
      expect(await apply("/tmp/garbage")).toBe("exit 1\n");
      let lines: string[] = [];
      // The timer's fetch (10 s after install) got no hand-out from the server and exited cleanly.
      await expect
        .poll(
          async () => {
            lines = (await inRelay("journalctl", "-o", "export", "--no-pager")).split("\n");
            return [
              "MESSAGE=Finished fidant-relay-secret.service",
              "MESSAGE=fidant-relay: cannot open the secret",
            ].every((start) => lines.some((line) => line.startsWith(start)));
          },
          { timeout: 20_000 },
        )
        .toBe(true);
      for (const value of [secret, rotated]) {
        expect(lines.filter((line) => line.includes(value))).toEqual([]);
      }
      const addresses = await clientAddresses();
      expect(addresses.length).toBeGreaterThan(0);
      for (const ip of addresses) {
        expect(
          lines.filter((line) => addressPattern(ip).test(line)),
          ip,
        ).toEqual([]);
      }
    });

    // The relay's timer can't verify the server's self-signed certificate, so pin it.
    const pinServerCertificate = () =>
      inRelay(
        "sh",
        "-c",
        `timeout 5 openssl s_client -connect ${serverIp}:443 </dev/null 2>/dev/null \
          | openssl x509 >/tmp/app.pem`,
      );

    // A check whose read fails, as while coturn restarts, drops the certificate key the server
    // kept, so wait until the relay's own body gets 200 again. Needs pinServerCertificate.
    const serverHoldsCertificateKey = () =>
      expect
        .poll(
          () =>
            inRelay(
              "sh",
              "-c",
              `{ { printf 'fidant-relay-key v1\\nsto\\n'; cat /etc/fidant-relay/relay.pub; } \
                | openssl dgst -sha256 -sign /etc/fidant-relay/tls/turn.key | openssl base64 -A; \
                echo; cat /etc/fidant-relay/relay.pub; } \
                | curl -s -o /dev/null -w '%{http_code}' --max-time 10 --cacert /tmp/app.pem \
                  --data-binary @- https://${serverIp}/relay-secret/sto`,
            ),
          { timeout: 30_000, intervals: [1_000] },
        )
        .toBe("200");

    test("posts its key signed with its certificate's key for its secret, and the server then finds it up", async () => {
      test.setTimeout(240_000);
      const master = await readFile(
        join(process.env.FIDANT_E2E_COTURN_DIR ?? "", "relay-master"),
        "utf8",
      );
      const derived = relaySecret(master.trim(), "sto");
      const status = async () =>
        JSON.parse(
          await inRelay(
            ..."curl -fsS --max-time 10 --cacert /tmp/app.pem".split(" "),
            `https://${serverIp}/relay-status`,
          ),
        ) as { id: string; up: boolean }[];
      const marker = randomBytes(8).toString("hex");
      await withUndo([() => applyRelaySecret(secret)], async () => {
        await pinServerCertificate();
        await serverHoldsCertificateKey();
        expect(await inRelay("cat", "/var/lib/fidant-relay/current")).toBe(`${secret}\n`);
        expect(await status()).toContainEqual({ id: "sto", up: false });
        // The list gives sto no publicKey, so only the POST hands it out.
        expect(
          await inRelay(
            ..."curl -s -o /dev/null -w %{http_code} --cacert /tmp/app.pem".split(" "),
            `https://${serverIp}/relay-secret/sto`,
          ),
        ).toBe("405");

        // As the timer runs it, plus a line from the same unit that shows its output is journaled.
        await inRelay(
          "sh",
          "-c",
          `systemd-run --wait --collect --quiet --setenv=CURL_CA_BUNDLE=/tmp/app.pem \
            sh -c 'fidant-relay-secret; echo "fidant-e2e ${marker} exit $?"'`,
        );
        const hash = createHash("sha256").update(`${derived}\n`).digest("hex");
        expect(await inRelay("sha256sum", "/var/lib/fidant-relay/current")).toBe(
          `${hash}  /var/lib/fidant-relay/current\n`,
        );
        // The server checks each relay every 5 s here (RELAY_CHECK_MS).
        await expect
          .poll(status, { timeout: 30_000, intervals: [1_000] })
          .toContainEqual({ id: "sto", up: true });

        let lines: string[] = [];
        await expect
          .poll(
            async () => {
              lines = (await inRelay("journalctl", "-o", "export", "--no-pager")).split("\n");
              return lines.includes(`MESSAGE=fidant-e2e ${marker} exit 0`);
            },
            { timeout: 20_000 },
          )
          .toBe(true);
        for (const value of [master.trim(), derived, secret]) {
          expect(lines.filter((line) => line.includes(value))).toEqual([]);
        }
      });
    });

    // After the hand-out test, which expects the relay down at its start.
    test("ends a leaked secret only through record 0038's gate", async () => {
      test.setTimeout(150_000);
      const { save, gate, check } = await runbook();
      const master = await readFile(
        join(process.env.FIDANT_E2E_COTURN_DIR ?? "", "relay-master"),
        "utf8",
      );
      const derived = relaySecret(master.trim(), "sto");
      const derivedHash = sha256Hex(Buffer.from(`${derived}\n`));
      const dir = "/var/lib/fidant-relay";
      const dropIn = "/run/systemd/system/fidant-relay-secret.service.d";
      // With `trust`, a plain start of the service fetches the server's secret, as the runbook's
      // does. `limit`: the test starts it more often than systemd's default limit, 5 in 10 s.
      const trust = ["ca.conf", "[Service]\\nEnvironment=CURL_CA_BUNDLE=/tmp/app.pem\\n"] as const;
      const limit = ["limit.conf", "[Unit]\\nStartLimitIntervalSec=0\\n"] as const;
      const dropIns = (...files: (readonly [string, string])[]) =>
        inRelay(
          "sh",
          "-c",
          [
            `rm -rf ${dropIn}`,
            `mkdir -p ${dropIn}`,
            ...files.map(([name, body]) => `printf '${body}' >${dropIn}/${name}`),
            "systemctl daemon-reload",
          ].join(" && "),
        );
      const fetch = "systemctl start fidant-relay-secret.service";
      // A new random secret sealed on the relay, as a hand-out of it, so no value is in argv.
      const handOutNew = `openssl rand -hex 32 | tr -d '\\n' | openssl pkeyutl -encrypt -pubin \
        -inkey /etc/fidant-relay/relay.pub -pkeyopt rsa_padding_mode:oaep \
        -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 | base64 -w0 | fidant-relay-apply-secret`;
      const leak = () => applyRelaySecret(randomBytes(32).toString("hex"));
      const stored = async () =>
        sha256Hex(
          Buffer.from(await inRelay("sqlite3", `${dir}/turndb`, "SELECT value FROM turn_secret")),
        );
      const current = async () => sha256Hex(Buffer.from(await inRelay("cat", `${dir}/current`)));
      const undo = [
        () => dropIns(),
        () => inRelay("rmdir", dropIn),
        () => inRelay("systemctl", "reset-failed", "fidant-relay-secret.service"),
        // As the hand-out test left it: the group's secret current and the server's previous.
        () => inRelay("rm", "-f", `${dir}/previous`, `${dir}/previous-since`),
        () => applyRelaySecret(derived),
        () => applyRelaySecret(secret),
        () => inRelay("systemctl", "start", "fidant-relay-secret.timer"),
      ];
      await withUndo(undo, async () => {
        await pinServerCertificate();
        await inRelay("systemctl", "stop", "fidant-relay-secret.timer");
        // A timer run that started before the stop goes on: let it end before the drop-in.
        await expect
          .poll(() =>
            inRelay(
              "systemctl",
              "show",
              "-p",
              "ActiveState",
              "--value",
              "fidant-relay-secret.service",
            ),
          )
          .not.toBe("activating\n");
        await dropIns(limit, trust);

        // The runbook in one shell, under dash and bash: the new secret arrives between the steps.
        for (const shell of ["sh", "bash"]) {
          await leak();
          await serverHoldsCertificateKey();
          const pid = await coturnPid();
          expect(await inRelay(shell, "-c", [save, fetch, gate].join("\n")), shell).toBe(
            "saved\nrestarted\n",
          );
          expect(await coturnPid(), shell).not.toBe(pid);
          expect(await stored(), shell).toBe(derivedHash);
          expect(await current(), shell).toBe(derivedHash);
          expect(await inRelay(shell, "-c", check), shell).toBe("clean\n");
        }

        // Step 1 after the new secret arrived saves the new one, which the gate refuses.
        await leak();
        await serverHoldsCertificateKey();
        const pid = await coturnPid();
        expect(await inRelay("sh", "-c", [fetch, save, gate].join("\n"))).toBe(
          "saved\ncurrent unchanged\n",
        );
        expect(await coturnPid()).toBe(pid);

        // The server's secret leaked, and a hand-out of it comes after the new one: here the
        // gate's own fetch brings it back as current, beside the new one in the database.
        await inRelay("sh", "-c", fetch);
        expect(await inRelay("sh", "-c", [save, handOutNew, gate, gate].join("\n"))).toBe(
          "saved\ndatabase differs from current\ncurrent unchanged\n",
        );
        expect(await current()).toBe(derivedHash);
        expect(await coturnPid()).toBe(pid);

        // A hand-out of the leaked secret that lands inside the gate's own service run, after the
        // gate read `current`: the run ends with the leaked secret as the database's only row
        // and as `current`, which only the gate's hash of what it read refuses.
        await inRelay("sh", "-c", fetch);
        const racePid = await coturnPid();
        await dropIns(limit, trust, [
          "race.conf",
          `[Service]\nExecStartPost=/bin/sh -c "rm -f ${dir}/previous ${dir}/previous-since; /usr/local/bin/fidant-relay-secret"\n`,
        ]);
        expect(await inRelay("sh", "-c", [save, handOutNew, gate].join("\n"))).toBe(
          "saved\ndatabase differs from current\n",
        );
        expect(await stored()).toBe(derivedHash);
        expect(await current()).toBe(derivedHash);
        expect(await coturnPid()).toBe(racePid);
        await dropIns(limit, trust);

        // A hand-out whose database write failed during the gate leaves the database as the gate
        // expects and the files changed: first a `previous`, then a different `current`.
        for (const [name, change] of [
          ["previous", `cp -p ${dir}/current ${dir}/previous`],
          ["current", `openssl rand -hex 32 >${dir}/current`],
        ] as const) {
          await leak();
          const failPid = await coturnPid();
          // The drop-in goes in after the plain fetch, so only the gate's own run has the fault.
          const fault = [
            `printf '[Service]\\nExecStartPost=/bin/sh -c "${change}"\\n' >${dropIn}/fail.conf`,
            "systemctl daemon-reload",
          ];
          expect(await inRelay("sh", "-c", [save, fetch, ...fault, gate].join("\n")), name).toBe(
            "saved\ndatabase differs from current\n",
          );
          expect(await stored(), name).toBe(derivedHash);
          expect(await coturnPid(), name).toBe(failPid);
          await dropIns(limit, trust);
        }

        // Step 3 in another shell than step 1 holds no hash.
        await leak();
        expect(await inRelay("sh", "-c", save)).toBe("saved\n");
        expect(await inRelay("sh", "-c", gate)).toBe("nothing saved\n");
        // And as another user than root.
        expect(
          await inRelay(
            ..."setpriv --reuid=65534 --regid=65534 --clear-groups sh -c".split(" "),
            gate,
          ),
        ).toBe("not root\n");

        // A fetch that fails leaves the leaked secret current.
        await dropIns(limit);
        expect(await inRelay("sh", "-c", [save, fetch, gate].join("\n"))).toBe(
          "saved\ncurrent unchanged\n",
        );
        expect(await coturnPid()).toBe(pid);
      });
    });
  });
});

/** The three commands of record 0038's runbook, read from the record so the two can't drift. */
async function runbook(): Promise<{ save: string; gate: string; check: string }> {
  const record = await readFile(
    new URL("../../../docs/decisions/0038-leaked-relay-secret.md", import.meta.url),
    "utf8",
  );
  const blocks = [...record.matchAll(/^```sh\n([\s\S]*?)^```$/gm)].map(([, body]) => body ?? "");
  expect(blocks).toHaveLength(3);
  const find = (marker: string) => {
    const found = blocks.filter((block) => block.includes(marker));
    expect(found, marker).toHaveLength(1);
    return found[0] ?? "";
  };
  return { save: find("echo saved"), gate: find("echo restarted"), check: find("echo clean") };
}

// The signaling image (apps/server/Dockerfile) behind the load balancer stand-in (networks/alb).
test.describe("the signaling image", () => {
  test.beforeAll(() => routerMode("router-b", "cone"));
  const origin = "https://fidant.se";
  const agent = `fidant-e2e-${randomBytes(8).toString("hex")}`;

  test("runs read-only as node with the master only in its file", async ({ leaks }) => {
    const master = (
      await readFile(join(process.env.FIDANT_E2E_COTURN_DIR ?? "", "relay-master"), "utf8")
    ).trim();
    leaks.watchKey("relay master", master);
    const file = "/run/fidant/relay-master";
    expect(await inSignal("stat", "-c", "%a %U", file)).toBe("600 node\n");
    const hash = createHash("sha256").update(`${master}\n`).digest("hex");
    expect(await inSignal("sha256sum", file)).toBe(`${hash}  ${file}\n`);
    expect(await inSignal("stat", "-c", "%U", "/proc/1")).toBe("node\n");
    expect((await inSignal("cat", "/proc/1/cmdline")).split("\0")).toEqual([
      "node",
      "apps/server/src/main.ts",
      "",
    ]);
    // Booleans only, so a failure doesn't print the master.
    const environ = (await inSignal("cat", "/proc/1/environ")).split("\0");
    expect(environ.some((entry) => entry.startsWith("RELAY_MASTER="))).toBe(false);
    expect(environ.some((entry) => entry.includes(master))).toBe(false);
    expect(environ.some((entry) => entry.startsWith("RELAY_MASTER_FILE="))).toBe(true);
    // The entrypoint passes the master to both, so neither may show it in a process's arguments.
    expect(await inSignal("sh", "-c", "type printf [")).toBe(
      "printf is a shell builtin\n[ is a shell builtin\n",
    );
    expect(
      await inSignal("sh", "-c", "touch /app/x 2>/dev/null && echo writable || echo read-only"),
    ).toBe("read-only\n");
    expect(await inSignal("ls", "/app/apps")).toBe("server\n");
    expect(await inSignal("ls", "/app/packages")).toBe("protocol\n");
  });

  test("answers /relay-status with JSON and 404 elsewhere", async () => {
    const get = (path: string, ...flags: string[]) =>
      inRelay("curl", "-sk", "--max-time", "5", ...flags, `https://${albIp}${path}`);
    expect(JSON.parse(await get("/relay-status"))).toEqual([
      { id: "net", up: expect.any(Boolean) },
    ]);
    for (const path of ["/", "/send", "/r/x"]) {
      expect(await get(path, "-o", "/dev/null", "-w", "%{http_code}"), path).toBe("404");
    }
  });

  // From b1, so a1's count is still empty when the next test fills it.
  test("accepts PUBLIC_ORIGIN and refuses another origin", async () => {
    for (const [from, code] of [
      [origin, 101],
      ["https://elsewhere.test", 403],
    ] as const) {
      const clients = await signalClients("b1", 1, { origin: from, agent });
      await clients.release();
      expect(clients.codes, from).toEqual([code]);
    }
  });

  test("counts each client by its own address, not a forged entry, and logs neither", async () => {
    const forged = Array.from(
      { length: LIMITS.socketsPerAddress + 1 },
      (_, index) => `203.0.113.${index}`,
    );
    const a = await signalClients("a1", LIMITS.socketsPerAddress + 1, {
      origin,
      agent,
      forwardedFor: (index) => forged[index] ?? "",
    });
    await withUndo([() => a.release()], async () => {
      expect(a.codes).toEqual([...Array<number>(LIMITS.socketsPerAddress).fill(101), 429]);
      // router-a's address, which is full, before alb appends router-b's.
      const b = await signalClients("b1", 1, { origin, agent, forwardedFor: () => "198.51.100.2" });
      await b.release();
      expect(b.codes).toEqual([101]);
    });

    let lines: string[] = [];
    await expect
      .poll(async () => {
        const logs = await signalLogs();
        await writeFile(signalLog, logs);
        lines = logs.split("\n").filter(Boolean);
        return (
          lines.some((line) => line.startsWith('{"event":"listening"')) &&
          lines.includes('{"event":"upgrade-rejected","reason":"address"}')
        );
      })
      .toBe(true);
    expect(checkServerLog(lines, serverLogAllowlist)).toEqual([]);
    const addresses = await clientAddresses();
    expect(addresses.length).toBeGreaterThan(0);
    for (const ip of [...addresses, ...forged, albIp, "10.89.3.2"]) {
      expect(
        lines.filter((line) => addressPattern(ip).test(line)),
        ip,
      ).toEqual([]);
    }
    for (const text of [agent, "Mozilla/"]) {
      expect(
        lines.filter((line) => line.includes(text)),
        text,
      ).toEqual([]);
    }
  });
});

// The pages CDN stand-in (networks/pages): the edge function over the web build the release uploads.
test.describe("pages from the edge function", () => {
  test.use({
    baseURL: pagesOrigin,
    remoteBrowsers: { sender: remoteBrowsers.a1, recipient: remoteBrowsers.b1 },
  });

  test("open signaling on the image's name, take no relay or STUN server but those they name, and a direct transfer completes", async ({
    actor,
    observed,
    leaks,
    canary,
    baseURL,
  }) => {
    await routerMode("router-b", "cone");
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
    const name = makeName(leaks, canary, "Anna");

    // A hostile server grants the relay and offers servers that the pages don't name (0167, 0185).
    const foreign = ["turn:relay.evil.example:3478?transport=udp", "stun:relay.evil.example:3478"];
    const offerForeign = async ({ context, page }: Actor) => {
      await context.addInitScript(watchPeers, null);
      let joins = 0;
      await tamperSignal(
        page,
        (message, sent, toPage) => {
          if (sent && message.t === "join" && ++joins === 1) {
            toPage({ t: "refused", reason: "turn" } as Signal);
            return undefined;
          }
          if (message.t !== "joined" || sent) {
            return message;
          }
          const { iceServers } = message as Signal & { iceServers: object[] };
          const evil = { urls: foreign, username: "u", credential: "c" };
          return { ...message, turn: true, iceServers: [...iceServers, evil] } as Signal;
        },
        `wss://${signalHost}/signal`,
      );
    };

    const sender = await actor("sender");
    await recordPeerConnections(sender.context);
    await offerForeign(sender);
    const page = await sender.page.goto("/send");
    expect(page?.headers()["content-security-policy"]).toContain(
      `connect-src 'self' wss://${signalHost}`,
    );
    // The CLI reads the relays that these pages take from the same build.
    const relays = JSON.parse(await readFile(process.env.FIDANT_E2E_RELAYS_FILE ?? "", "utf8")) as {
      urls: string[];
    }[];
    const cliJson = await sender.page.evaluate(() => fetch("/cli.json").then((r) => r.json()));
    expect(cliJson.relays).toEqual(relays.flatMap(({ urls }) => urls));
    await chooseFile(sender.page, { name: file.name, mimeType: file.mime, buffer: file.bytes });
    await continueToLinks(sender.page);
    await allowRelay(sender.page);
    await sender.page.getByLabel("Who is it for?").fill(name);
    await sender.page.getByRole("button", { name: "Add recipient", exact: true }).click();
    const link =
      (await sender.page.getByLabel(`Link for ${name}`, { exact: true }).textContent()) ?? "";
    leaks.watchKey("link secret", new URL(link).hash.slice(1));
    expect(new URL(link).origin).toBe(pagesOrigin);

    const recipient = await actor("recipient");
    await recordPeerConnections(recipient.context);
    await offerForeign(recipient);
    await recipient.page.goto(link);
    const downloading = recipient.page.waitForEvent("download", { timeout: 60_000 });
    const downloadButton = takeButton(recipient.page);
    await expect(downloadButton).toBeVisible({ timeout: 45_000 });
    await downloadButton.click();
    await expect(recipient.page.getByText(verifiedText)).toBeVisible({ timeout: 60_000 });
    const download = await downloading;
    expect(sha256Hex(await buffer(await download.createReadStream()))).toBe(sha256Hex(file.bytes));
    await expect
      .poll(async () => `${await pathOf(sender.page)} ${await pathOf(recipient.page)}`)
      .toMatch(/^srflx\/(srflx|prflx) srflx\/(srflx|prflx)$/);
    await watchIcePasswords(leaks, "sender", sender.page);
    await watchIcePasswords(leaks, "recipient", recipient.page);
    await expectSignaling(observed, baseURL);
    for (const who of ["sender", "recipient"]) {
      const sockets = (await observed(who).records()).filter((r) => r.type === "websocket-open");
      expect([...new Set(sockets.map((r) => new URL(r.url).host))], who).toEqual([signalHost]);
    }

    for (const { page } of [sender, recipient]) {
      const urls = await peerList(page, "iceUrls");
      expect(urls?.some((url) => url.startsWith("stun:"))).toBe(true);
      expect(urls?.filter((url) => foreign.includes(url))).toEqual([]);
      // A sender's page hands its connection a relay only 3 s later, but lists the credentials of
      // any it took at once.
      const log = await openTraces(page);
      await expect(log).toContainText(/Connection, [^:]*: Route: /);
      await expect(log).not.toContainText("Relay credentials from our server.");
    }

    expect(await sender.page.evaluate(() => fetch("/signal").then((r) => r.status))).toBe(404);
    const status = (path: string, ...curl: string[]) =>
      inRelay(
        "curl",
        "-sk",
        ...curl,
        "--max-time",
        "5",
        "--resolve",
        `${new URL(pagesOrigin).host}:443:${pagesIp}`,
        "-o",
        "/dev/null",
        "-w",
        "%{http_code}",
        `${pagesOrigin}${path}`,
      );
    expect(await status("/relay-secret/net")).toBe("404");
    expect(await status("/relay-secret/net", "-X", "POST")).toBe("403");

    let lines: string[] = [];
    await expect
      .poll(async () => {
        const logs = await signalLogs();
        await writeFile(signalLog, logs);
        lines = logs.split("\n").filter(Boolean);
        return lines.some((line) => line.startsWith('{"event":"path"'));
      })
      .toBe(true);
    expect(checkServerLog(lines, serverLogAllowlist)).toEqual([]);
    expect(lines.some((line) => line.startsWith('{"event":"joined"'))).toBe(true);
  });
});
