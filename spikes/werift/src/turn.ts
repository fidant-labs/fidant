// werift through a local coturn: TURN over UDP, over TCP and over TLS.
//
//   node src/turn.ts [--mib 100] [--runs 3] [--out results/x.json]
//
// Starts turnserver on 127.0.0.1 with the e2e stack's config (production's
// relay config, apps/e2e/src/stack/coturn.ts) and a self-signed certificate
// made per run for TLS, on port 443 when this user may bind it, else a free
// port. Credentials come from apps/server/src/turn.ts, as the server mints
// them, from a secret made per run that only this process and coturn hold.
// coturn's verbose log goes to .runs/ (not committed).
//
// Each case sends `--mib` MiB as bench.ts does, from werift to werift (a
// forked Node receiver) or to headless Chromium, both sides with
// iceTransportPolicy "relay" and the one TURN URL of the case. Chromium trusts
// the certificate by its public key (--ignore-certificate-errors-spki-list, as
// apps/e2e/playwright.config.ts does); werift gets it as `turnTlsOptions.ca`,
// which werift hands to tls.connect.
//
// Then two more:
// - certificate: werift to Chromium over TLS with no trust given to werift.
//   A channel that opens means werift took a certificate it can't verify.
// - fallback: werift and Chromium connect on host candidates, then werift
//   calls setConfiguration with the TURN server and iceTransportPolicy
//   "relay", restartIce and makes a new offer; then it sends `--mib` MiB on
//   the same channel. The page has the TURN server from the start with policy
//   "all", as a recipient handed it by the server would: coturn denies
//   private peers (production's denied-peer-ip), so werift's relay can reach
//   Chromium only through Chromium's own relay on loopback.
//
// Results record candidate types, address families and relay protocols,
// never addresses. os.loadavg() is recorded around each run.

import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { chromium } from "@playwright/test";
import { coturnConfig, waitForListening, waitForStun } from "../../../apps/e2e/src/stack/coturn.ts";
import { freePort, terminate } from "../../../apps/e2e/src/stack/server.ts";
import { iceServersFor } from "../../../apps/server/src/turn.ts";
import { nodeRemote, type Opened, sendOnce } from "./bench.ts";
import { chromiumRemote, type Remote, selectedPair } from "./chromium.ts";

const run = promisify(execFile);
const host = "127.0.0.1";
const MiB = 1024 * 1024;
const runsDir = new URL("../.runs/", import.meta.url).pathname;
const round = (value: number) => Math.round(value * 10) / 10;
const now = () => performance.now();

/** Whether this user may listen on `port` on loopback (443 needs root on most systems). */
const bindable = (port: number) =>
  new Promise<boolean>((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });

export async function startCoturn() {
  const dir = await mkdtemp(join(tmpdir(), "fidant-werift-turn-"));
  const cert = join(dir, "turn.crt");
  const pkey = join(dir, "turn.key");
  // The networks suite's recipe, for 127.0.0.1.
  await run("openssl", [
    ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
    ...["-days", "1", "-subj", "/CN=fidant-werift-turn", "-addext", `subjectAltName=IP:${host}`],
    ...["-keyout", pkey, "-out", cert],
  ]);
  const certPem = await readFile(cert, "utf8");
  const spki = createHash("sha256")
    .update(new X509Certificate(certPem).publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");
  const port = await freePort();
  const tlsOn443 = await bindable(443);
  const tlsPort = tlsOn443 ? 443 : await freePort();
  const secret = randomBytes(32).toString("hex");
  mkdirSync(runsDir, { recursive: true });
  const config = coturnConfig({
    ip: host,
    port,
    secret,
    stateDir: dir,
    tls: { port: tlsPort, cert, pkey },
  }).replace(/^log-file=.*$/m, `log-file=${join(runsDir, "coturn.log")}`);
  // In a file rather than flags, so the secret does not show in `ps`.
  const file = join(dir, "turnserver.conf");
  await writeFile(file, config, { mode: 0o600 });
  const child = spawn("turnserver", ["-c", file], { cwd: dir, stdio: "ignore" });
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  let failed = false;
  child.once("error", () => {
    failed = true;
  });
  const exited = () => failed || child.exitCode !== null || child.signalCode !== null;
  const stop = async () => {
    await terminate(child, closed);
    await rm(dir, { recursive: true, force: true });
  };
  try {
    await waitForListening(port, exited, "coturn");
    await waitForStun(port, exited, "coturn");
    await waitForListening(tlsPort, exited, "coturn TLS");
  } catch (error) {
    await stop();
    throw error;
  }
  const { stdout } = await run("turnserver", ["--version"]).catch(() => ({ stdout: "" }));
  return { port, tlsPort, tlsOn443, secret, certPem, spki, version: stdout.trim(), stop };
}

export type Coturn = Awaited<ReturnType<typeof startCoturn>>;
type Transport = "udp" | "tcp" | "tls";

export const urlFor = (turn: Coturn, transport: Transport) =>
  transport === "tls"
    ? `turns:${host}:${turn.tlsPort}`
    : `turn:${host}:${turn.port}?transport=${transport}`;

/** One TURN URL with fresh credentials, as the server hands them out, and the given policy. */
function configFor(
  turn: Coturn,
  transport: Transport,
  options: { policy?: RTCIceTransportPolicy; trustCa?: string } = {},
): RTCConfiguration {
  return {
    iceServers: iceServersFor(
      { urls: [urlFor(turn, transport)], secret: turn.secret },
      Date.now(),
      true,
    ),
    iceTransportPolicy: options.policy ?? "relay",
    // werift's own option, handed to tls.connect; a browser has none.
    ...(options.trustCa ? { turnTlsOptions: { ca: options.trustCa } } : {}),
  } as RTCConfiguration;
}

/** Records both sides' selected pairs as soon as the channel opens. */
const pairs =
  (remote: Remote) =>
  async ({ pc }: Opened) => ({
    senderPair: await selectedPair(pc),
    receiverPair: await remote.selected?.(),
  });

async function measured(
  make: () => Promise<Remote>,
  transfer: (remote: Remote) => Promise<object>,
) {
  const loadBefore = os.loadavg().map(round);
  let result: object;
  const remote = await make();
  try {
    result = await transfer(remote);
  } catch (error) {
    result = { failed: String(error) };
  } finally {
    await remote.close();
  }
  return { loadBefore, ...result, loadAfter: os.loadavg().map(round) };
}

/** The fallback: host first, then TURN and relay-only on a restart, then the transfer. */
async function fallback(turn: Coturn, remote: Remote, bytes: number) {
  const result = await sendOnce(
    "werift",
    remote,
    bytes,
    { iceServers: [] },
    async ({ pc, offer }) => {
      const before = await selectedPair(pc);
      const servers = configFor(turn, "udp");
      let policyError: string | undefined;
      try {
        pc.setConfiguration({ ...pc.getConfiguration(), ...servers });
      } catch (error) {
        // A browser refuses a changed policy in some versions; then TURN alone.
        policyError = String(error);
        pc.setConfiguration({ ...pc.getConfiguration(), iceServers: servers.iceServers ?? [] });
      }
      const policy = pc.getConfiguration().iceTransportPolicy;
      const started = now();
      pc.restartIce();
      await offer();
      const answerAppliedMs = round(now() - started);
      let after = await selectedPair(pc);
      while (after?.local.type !== "relay" && now() - started < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        after = await selectedPair(pc);
      }
      const relaySelectedMs = after?.local.type === "relay" ? round(now() - started) : null;
      while (pc.connectionState !== "connected" && now() - started < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return {
        fallback: {
          policyError,
          policyAfterSetConfiguration: policy,
          pairBefore: before,
          pairAfter: after,
          receiverPairAfter: await remote.selected?.(),
          answerAppliedMs,
          relaySelectedMs,
          connectedMs: pc.connectionState === "connected" ? round(now() - started) : null,
        },
      };
    },
  );
  // The page's pair once the transfer on the same channel is over.
  return { ...result, receiverPairAtEnd: await remote.selected?.() };
}

const version = (name: string) =>
  (
    JSON.parse(
      readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8"),
    ) as { version: string }
  ).version;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      mib: { type: "string", default: "100" },
      runs: { type: "string", default: "3" },
      out: { type: "string" },
    },
  });
  const sizeMiB = Number(values.mib);
  const bytes = sizeMiB * MiB;
  const turn = await startCoturn();
  const browser = await chromium.launch({
    args: [
      "--disable-features=WebRtcHideLocalIpsWithMdns",
      // TURN over TLS ignores ignoreHTTPSErrors, so trust the run's certificate by its public key.
      `--ignore-certificate-errors-spki-list=${turn.spki}`,
    ],
  });
  const cases: object[] = [];
  const log = (entry: object) => {
    cases.push(entry);
    console.log(JSON.stringify(entry));
  };
  try {
    for (const transport of ["udp", "tcp", "tls"] as const) {
      for (const peer of ["werift", "chromium"] as const) {
        for (let index = 1; index <= Number(values.runs); index++) {
          const sender = configFor(turn, transport, { trustCa: turn.certPem });
          const result = await measured(
            async () =>
              peer === "chromium"
                ? chromiumRemote(browser, configFor(turn, transport))
                : nodeRemote("werift", configFor(turn, transport, { trustCa: turn.certPem })),
            (remote) => sendOnce("werift", remote, bytes, sender, pairs(remote)),
          );
          log({ case: "relay", transport, peer, run: index, sizeMiB, ...result });
        }
      }
    }
    // No trust given to werift; Chromium trusts the certificate, so only werift can refuse it.
    log({
      case: "certificate",
      transport: "tls",
      peer: "chromium",
      werift: "no turnTlsOptions",
      ...(await measured(
        () => chromiumRemote(browser, configFor(turn, "tls")),
        (remote) => sendOnce("werift", remote, bytes, configFor(turn, "tls"), pairs(remote)),
      )),
    });
    for (let index = 1; index <= Number(values.runs); index++) {
      log({
        case: "fallback",
        transport: "udp",
        peer: "chromium",
        run: index,
        sizeMiB,
        ...(await measured(
          () => chromiumRemote(browser, configFor(turn, "udp", { policy: "all" })),
          (remote) => fallback(turn, remote, bytes),
        )),
      });
    }
  } finally {
    await browser.close();
    await turn.stop();
  }
  if (values.out) {
    const entry = {
      versions: {
        node: process.version,
        werift: version("werift"),
        chromium: browser.version(),
        coturn: turn.version,
      },
      machine: {
        os: `${os.type()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model,
        cores: os.cpus().length,
      },
      tlsPort: turn.tlsOn443 ? "443" : "a free port: this user may not bind 443",
      cases,
    };
    writeFileSync(values.out, `${JSON.stringify(entry, null, 2)}\n`);
  }
}

if (import.meta.main) {
  await main();
  // The forked receivers and Playwright keep handles; the runs are done.
  process.exit(0);
}
