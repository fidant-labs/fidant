// werift's crypto, dependencies and size, next to node-datachannel's.
//
//   node src/supply.ts [--out results/x.json] [--skip-npm] [--skip-chromium] [--skip-turn]
//
// - trace: a forked child registers a module load hook (module.registerHooks),
//   imports the wrapper (src/rtc.ts, or apps/cli/src/rtc.ts for ndc) and opens
//   a data channel between two connections in the same process. It reports
//   every file that loaded, by package, with its size, after the import and
//   after the channel opened.
// - bundle: esbuild bundles src/rtc.ts for Node, plain and minified, and its
//   metafile says which packages ended up in it.
// - crypto: which werift files import node:crypto, and which of its
//   functions they call. The reading of the DTLS code is in AUDIT below, each
//   claim with the file that shows it, paths relative to werift's lib/.
// - dependencies: the installed packages each library pulls in, walked from
//   its package.json through pnpm's store, with their sizes on disk, and npm's
//   maintainers, license and publish dates for the top package (`npm view`,
//   which needs the registry; --skip-npm leaves it out).
// - dtls: the DTLS version and cipher Chromium's getStats reports for a short
//   transfer from werift (DTLS 1.2 only, its default), from werift offering
//   DTLS 1.3 and 1.2, and from node-datachannel.
// - turn: werift with two TURN servers where the first is dead (a local
//   coturn on 127.0.0.1; the dead one a free port with nothing on it).
//
// Results never hold addresses or credentials: only candidate types, address
// families and package paths inside node_modules.
//
// Only node: built-ins are imported statically, so the trace child loads
// nothing of this spike's but this file before its hook is registered.

import { execFile, fork } from "node:child_process";
import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { gzipSync } from "node:zlib";

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const MiB = 1024 * 1024;

type Impl = "werift" | "ndc";
const wrapper: Record<Impl, string> = {
  werift: join(here, "rtc.ts"),
  ndc: join(here, "../../../apps/cli/src/rtc.ts"),
};

/** The package a file belongs to (its last node_modules segment), or "workspace". */
function packageOf(path: string): string {
  const parts = path.split("/node_modules/");
  if (parts.length < 2) {
    return "workspace";
  }
  const rest = (parts.at(-1) ?? "").split("/");
  return rest[0]?.startsWith("@") ? `${rest[0]}/${rest[1]}` : (rest[0] ?? "");
}

type Loaded = {
  files: number;
  bytes: number;
  packages: Record<string, { files: number; bytes: number }>;
};

function summarize(paths: string[]): Loaded {
  const packages: Loaded["packages"] = {};
  let bytes = 0;
  for (const path of paths) {
    const size = statSync(path).size;
    const name = packageOf(path);
    packages[name] ??= { files: 0, bytes: 0 };
    const entry = packages[name];
    entry.files++;
    entry.bytes += size;
    bytes += size;
  }
  return { files: paths.length, bytes, packages };
}

/** In the forked child: load the wrapper and open a channel, recording every file that loads. */
async function traceChild(impl: Impl): Promise<void> {
  const loaded = new Set<string>();
  registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith("file:")) {
        loaded.add(fileURLToPath(url));
      }
      return nextLoad(url, context);
    },
  });
  const self = fileURLToPath(import.meta.url);
  const take = () => {
    const paths = [...loaded].filter((path) => path !== self);
    loaded.clear();
    return paths;
  };
  const module = (await import(wrapper[impl])) as Record<string, typeof RTCPeerConnection>;
  const RTC = (impl === "werift" ? module.WeriftRTC : module.NodeRTC) as typeof RTCPeerConnection;
  const onImport = take();

  const a = new RTC({ iceServers: [] });
  const b = new RTC({ iceServers: [] });
  // Candidates wait until both descriptions are set, as addIceCandidate needs the remote one.
  const pending: [RTCPeerConnection, RTCIceCandidate][] = [];
  a.onicecandidate = ({ candidate }) => candidate && pending.push([b, candidate]);
  b.onicecandidate = ({ candidate }) => candidate && pending.push([a, candidate]);
  const channel = a.createDataChannel("fidant", { ordered: true });
  const open = new Promise<void>((resolve) => channel.addEventListener("open", () => resolve()));
  await a.setLocalDescription();
  await b.setRemoteDescription(a.localDescription as RTCSessionDescriptionInit);
  // Named, as receiver.ts names it: node-datachannel's polyfill reads "stable" after a remote offer.
  await b.setLocalDescription({ type: "answer" });
  await a.setRemoteDescription({ type: "answer", sdp: b.localDescription?.sdp ?? "" });
  const flush = setInterval(() => {
    for (const [pc, candidate] of pending.splice(0)) {
      // node-datachannel refuses some ("without ICE transport"); the channel opening is what counts.
      Promise.resolve()
        .then(() => pc.addIceCandidate(candidate))
        .catch(() => {});
    }
  }, 10);
  await Promise.race([
    open,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("no channel in 30 s")), 30_000).unref(),
    ),
  ]);
  clearInterval(flush);
  const onChannel = take();
  a.close();
  b.close();
  // A native addon loads through dlopen, which the load hook doesn't see; the report lists it.
  const report = process.report.getReport() as { sharedObjects?: string[] };
  const addons = (report.sharedObjects ?? []).filter((path) => path.endsWith(".node"));
  process.send?.({ onImport, onChannel, addons });
}

async function trace(impl: Impl) {
  const child = fork(fileURLToPath(import.meta.url), ["--trace-child", impl]);
  const report = await new Promise<{ onImport: string[]; onChannel: string[]; addons: string[] }>(
    (resolve, reject) => {
      child.once("message", (message) => resolve(message as never));
      child.once("exit", (code) => reject(new Error(`trace child exited ${code}`)));
    },
  );
  child.kill();
  const all = summarize([...report.onImport, ...report.onChannel]);
  return {
    impl,
    onImport: summarize(report.onImport),
    afterChannel: summarize(report.onChannel),
    total: all,
    mediabunnyLoaded: "mediabunny" in all.packages,
    multicastDnsLoaded: "multicast-dns" in all.packages,
    nativeAddons: report.addons.map((path) => ({
      file: `${packageOf(path)}/${path.split("/").at(-1)}`,
      bytes: statSync(path).size,
    })),
  };
}

async function bundle() {
  const { build } = await import("esbuild");
  const result: Record<string, unknown> = {};
  for (const minify of [false, true]) {
    const out = await build({
      entryPoints: [wrapper.werift],
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node26",
      write: false,
      metafile: true,
      minify,
      logLevel: "silent",
    });
    const file = out.outputFiles[0];
    const output = Object.values(out.metafile.outputs)[0];
    const byPackage: Record<string, number> = {};
    for (const [path, { bytesInOutput }] of Object.entries(output?.inputs ?? {})) {
      byPackage[packageOf(path)] = (byPackage[packageOf(path)] ?? 0) + bytesInOutput;
    }
    result[minify ? "minified" : "plain"] = {
      bytes: file?.contents.byteLength,
      gzipBytes: file ? gzipSync(file.contents).byteLength : undefined,
      bytesByPackage: Object.fromEntries(Object.entries(byPackage).sort((x, y) => y[1] - x[1])),
      includesMediabunny: "mediabunny" in byPackage,
    };
  }
  return result;
}

const nodeModules = join(here, "../node_modules");

/** Bytes of every file under `dir`, leaving out nested node_modules (pnpm's links). */
function sizeOf(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile() && !relative(dir, path).split("/").includes("node_modules")) {
      files++;
      bytes += statSync(path).size;
    }
  }
  return { files, bytes };
}

/** Every installed package `name` pulls in (dependencies and installed optional ones), itself included. */
function tree(name: string) {
  const seen = new Map<
    string,
    { version: string; license: string | undefined; files: number; bytes: number }
  >();
  const walk = (dir: string) => {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      name: string;
      version: string;
      license?: string;
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) {
      return;
    }
    seen.set(key, { version: pkg.version, license: pkg.license, ...sizeOf(dir) });
    // pnpm puts a package's dependencies next to it, in its own node_modules.
    const root = dir.slice(0, dir.lastIndexOf("/node_modules/") + "/node_modules/".length);
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      try {
        walk(realpathSync(join(root, dep)));
      } catch {
        // An optional dependency for another platform: not installed.
      }
    }
  };
  walk(realpathSync(join(nodeModules, name)));
  const packages = Object.fromEntries(seen);
  const bytes = [...seen.values()].reduce((sum, p) => sum + p.bytes, 0);
  return { packages: seen.size, bytes, list: packages };
}

async function npmView(name: string) {
  const { stdout } = await run("npm", ["view", name, "maintainers", "license", "time", "--json"], {
    timeout: 60_000,
  });
  const view = JSON.parse(stdout) as {
    maintainers: unknown[];
    license: string;
    time: Record<string, string>;
  };
  const dates = Object.entries(view.time)
    .filter(([version]) => version !== "created" && version !== "modified")
    .map(([, date]) => Date.parse(date))
    .sort((x, y) => x - y);
  const yearAgo = Date.now() - 365 * 24 * 3600 * 1000;
  const lastYear = dates.filter((date) => date >= yearAgo);
  const gaps = lastYear.slice(1).map((date, index) => (date - (lastYear[index] ?? date)) / 86400e3);
  gaps.sort((x, y) => x - y);
  return {
    // Counted, not named: the results are committed and these are people.
    maintainers: view.maintainers.length,
    license: view.license,
    versions: dates.length,
    first: new Date(dates[0] ?? 0).toISOString().slice(0, 10),
    last: new Date(dates.at(-1) ?? 0).toISOString().slice(0, 10),
    versionsLastYear: lastYear.length,
    medianDaysBetweenLastYear: gaps.length ? gaps[Math.floor(gaps.length / 2)] : undefined,
  };
}

/** Which werift files import node:crypto, and which of its functions each calls. */
function cryptoImports() {
  const lib = join(nodeModules, "werift/lib");
  const files: Record<string, string[]> = {};
  for (const entry of readdirSync(lib, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".js")) {
      continue;
    }
    const path = join(entry.parentPath, entry.name);
    const source = readFileSync(path, "utf8");
    const binding = source.match(/const (\w+) = require\("(?:node:)?crypto"\)/)?.[1];
    if (binding) {
      const used = new Set(
        [...source.matchAll(new RegExp(`${binding}\\.(\\w+)`, "g"))].map((m) => m[1] ?? ""),
      );
      files[relative(lib, path)] = [...used].sort();
    }
  }
  // Names of JS crypto libraries anywhere in werift's installed tree.
  const vendored =
    /@noble|elliptic|aes-js|node-forge|@peculiar|asn1js|pkijs|tweetnacl|@fidm|bn\.js|jsrsasign/;
  const hits = Object.keys(tree("werift").list).filter((key) => vendored.test(key));
  return { filesImportingNodeCrypto: files, vendoredCryptoPackages: hits };
}

// What reading werift 0.29.3's lib/ (tsc's CommonJS output, the same sources
// the .mjs bundles Node loads were built from) shows. Paths are under lib/.
const AUDIT = {
  primitives:
    "Every primitive is node:crypto (OpenSSL): AES-128-GCM records (createCipheriv/createDecipheriv), " +
    "P-256 ECDH (createECDH prime256v1), X25519 (generateKeyPairSync/diffieHellman), ECDSA/RSA " +
    "signing and verifying (sign, createSign, createVerify), HMAC/SHA-256 (createHmac, createHash), " +
    "randomness (randomBytes), timingSafeEqual for Finished and cookies.",
  primitivesFiles: [
    "dtls/src/cipher/suites/aead.js",
    "dtls/src/cipher/ec.js",
    "dtls/src/cipher/namedCurve.js",
    "dtls/src/cipher/prf.js",
    "dtls/src/cipher/signature12.js",
    "dtls/src/cipher/tls13/hkdf.js",
    "dtls/src/handshake/random.js",
  ],
  handWritten: [
    "The TLS 1.2 PRF (P_SHA256 over createHmac) and extended master secret: dtls/src/cipher/prf.js",
    "HKDF-Extract and HKDF-Expand(-Label) for DTLS 1.3, composed by hand over createHmac (not hkdfSync), " +
      "and the key schedule: dtls/src/cipher/tls13/hkdf.js, keySchedule.js",
    "AEAD nonce (salt from the key block, then epoch and sequence number) and additional data for records: " +
      "dtls/src/cipher/suites/aead.js, cipher/tls13/aead.js; a nonce is unique only while the JS record layer " +
      "never reuses a sequence number in an epoch",
    "The whole DTLS state machine, record layer, replay window and handshake parsing: dtls/src/",
    "DER encoding of the self-signed certificate (parsing is node:crypto's X509Certificate): " +
      "dtls/src/context/certificate.js, common/src/asn1.js",
    "STUN MESSAGE-INTEGRITY (HMAC-SHA1, timingSafeEqual) and CRC32 FINGERPRINT: ice-server/src/stun/message.js, common/src/crc.js",
    "SCTP state cookie HMAC-SHA1 and CRC32c checksums: sctp/src/sctp.js, common/src/crc.js",
  ],
  mathRandom:
    "Only for timing jitter (ice/src/failover.js, ice/src/consent.js, media retries) and a test-only " +
    "loss simulation (webrtc/src/transport/dtls.js); ICE credentials use randomBytes (ice/src/helper.js).",
  dtlsVersions:
    "1.2 and 1.3 (dtls/src/version.js). The default, with no `dtls.protocolVersions` " +
    "(webrtc/src/api/peerConfig.js `dtls: {}`), is 1.2 only (normalizeProtocolVersions).",
  cipherSuites12:
    "TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256 (0xc02b) and TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256 " +
    "(0xc02f), nothing else (dtls/src/cipher/const.js CipherSuiteList).",
  cipherSuites13: "TLS_AES_128_GCM_SHA256 (0x1301) only (dtls/src/cipher/const.js).",
  curves: "x25519 and secp256r1 (dtls/src/cipher/const.js NamedCurveAlgorithm).",
  signatures:
    "Offers rsa_pkcs1_sha256 and ecdsa_secp256r1_sha256; verifies the RSA, RSA-PSS and ECDSA SHA-256/384/512 " +
    "schemes it offered (dtls/src/cipher/signature12.js verifiableSchemes12), peer RSA keys up to 8192 bits.",
  certificate:
    "A new ECDSA P-256 key per call (generateKeyPair 'ec' P-256), a v3 certificate with no extensions, " +
    "valid 10 years, subject C=AU/ST=Some-State/O=Internet Widgits Pty Ltd, random 8-byte serial, " +
    "signed ecdsa-with-SHA256 by node:crypto sign (dtls/src/context/cipher.js " +
    "createSelfSignedCertificateWithKey, dtls/src/context/certificate.js). The polyfill's standard " +
    "compatibility makes one per connection (webrtc/src/transport/dtls.js generateCertificate).",
  peerAuthentication:
    "The remote certificate must match an a=fingerprint of the strongest algorithm the remote SDP lists " +
    "(sha-512 down to sha-1; webrtc/src/transport/dtls-fingerprint.js), checked through the DTLS socket's " +
    "verifyRemoteCertificate (webrtc/src/transport/dtls.js dtlsSocketOptions; dtls/src/client.js, server.js). " +
    "The handshake signatures are verified with the certificate's key: ServerKeyExchange and CertificateVerify " +
    "(dtls/src/cipher/signature12.js), and Finished with timingSafeEqual. The certificate's own self-signature " +
    "is not checked, as in browsers: the fingerprint is what binds it.",
};

async function dtlsCase(
  browser: import("@playwright/test").Browser,
  label: string,
  impl: Impl,
  config: RTCConfiguration,
) {
  const { chromiumRemote, transportStats } = await import("./chromium.ts");
  const { sendOnce } = await import("./bench.ts");
  const remote = await chromiumRemote(browser);
  try {
    const result = await sendOnce(impl, remote, MiB, config, async ({ pc }) => ({
      chromium: await remote.transport?.(),
      sender: await transportStats(pc),
    }));
    return { label, ...result };
  } catch (error) {
    return { label, failed: String(error) };
  } finally {
    await remote.close();
  }
}

async function dtls() {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({
    args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
  });
  try {
    return {
      chromium: browser.version(),
      cases: [
        await dtlsCase(browser, "werift (default: DTLS 1.2)", "werift", { iceServers: [] }),
        await dtlsCase(browser, "werift offering DTLS 1.3 and 1.2", "werift", {
          iceServers: [],
          dtls: { protocolVersions: ["1.3", "1.2"] },
        } as RTCConfiguration),
        await dtlsCase(browser, "node-datachannel", "ndc", { iceServers: [] }),
      ],
    };
  } finally {
    await browser.close();
  }
}

/**
 * When one werift connection with `config` emits its first relay candidate, and when its
 * setLocalDescription() resolves: werift awaits the whole gathering there
 * (webrtc/src/peerConnection.js, `await this.gatherCandidates()` in setLocalDescription).
 */
async function gatherTimes(config: RTCConfiguration) {
  const { WeriftRTC } = await import("./rtc.ts");
  const pc = new WeriftRTC(config);
  const started = performance.now();
  let firstRelayCandidateMs: number | undefined;
  pc.onicecandidate = ({ candidate }) => {
    if (candidate?.candidate.includes(" typ relay") && firstRelayCandidateMs === undefined) {
      firstRelayCandidateMs = Math.round(performance.now() - started);
    }
  };
  pc.createDataChannel("fidant");
  await pc.setLocalDescription();
  const setLocalDescriptionMs = Math.round(performance.now() - started);
  pc.close();
  return { firstRelayCandidateMs, setLocalDescriptionMs };
}

/** werift to werift, relay only, with a dead TURN server listed before a live one. */
async function turnOrder() {
  const { startCoturn, urlFor } = await import("./turn.ts");
  const { freePort } = await import("../../../apps/e2e/src/stack/server.ts");
  const { iceServersFor } = await import("../../../apps/server/src/turn.ts");
  const { nodeRemote, sendOnce } = await import("./bench.ts");
  const { selectedPair } = await import("./chromium.ts");
  const turn = await startCoturn();
  try {
    const dead = { ...turn, port: await freePort() };
    const servers = (urls: string[]) =>
      iceServersFor({ urls, secret: turn.secret }, Date.now(), true) as RTCIceServer[];
    const deadUrl = urlFor(dead, "udp");
    const liveUrl = urlFor(turn, "udp");
    const cases = [];
    for (const [label, iceServers] of [
      ["live only (the control)", servers([liveUrl])],
      ["dead then live, two RTCIceServer entries", [...servers([deadUrl]), ...servers([liveUrl])]],
      ["dead then live, two URLs in one entry", servers([deadUrl, liveUrl])],
    ] as [string, RTCIceServer[]][]) {
      const config: RTCConfiguration = { iceServers, iceTransportPolicy: "relay" };
      const gathering = await gatherTimes(config);
      const remote = nodeRemote("werift", config);
      const started = performance.now();
      try {
        const result = await sendOnce("werift", remote, MiB, config, async ({ pc }) => ({
          openAfterMs: Math.round(performance.now() - started),
          senderPair: await selectedPair(pc),
        }));
        cases.push({ label, ...gathering, ...result });
      } catch (error) {
        cases.push({ label, ...gathering, failed: String(error) });
      } finally {
        await remote.close();
      }
    }
    return { coturn: turn.version, cases };
  } finally {
    await turn.stop();
  }
}

const version = (name: string) =>
  (JSON.parse(readFileSync(join(nodeModules, name, "package.json"), "utf8")) as { version: string })
    .version;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      "skip-npm": { type: "boolean", default: false },
      "skip-chromium": { type: "boolean", default: false },
      "skip-turn": { type: "boolean", default: false },
    },
  });
  const ndcDir = realpathSync(join(nodeModules, "node-datachannel"));
  const addon = join(
    realpathSync(join(ndcDir, "..")),
    `@node-datachannel/${process.platform}-${process.arch}/node_datachannel.node`,
  );
  const result = {
    versions: {
      node: process.version,
      werift: version("werift"),
      nodeDatachannel: version("node-datachannel"),
      esbuild: version("esbuild"),
    },
    machine: { os: `${os.type()} ${os.release()} ${os.arch()}` },
    trace: [await trace("werift"), await trace("ndc")],
    bundle: {
      werift: await bundle(),
      nodeDatachannel: {
        nativeAddon: `@node-datachannel/${process.platform}-${process.arch}/node_datachannel.node`,
        nativeAddonBytes: statSync(addon).size,
        packageBytes: sizeOf(ndcDir).bytes,
      },
    },
    crypto: { ...cryptoImports(), audit: AUDIT },
    dependencies: {
      werift: tree("werift"),
      nodeDatachannel: tree("node-datachannel"),
      npm: values["skip-npm"]
        ? undefined
        : {
            werift: await npmView("werift"),
            mediabunny: await npmView("mediabunny"),
            nodeDatachannel: await npmView("node-datachannel"),
          },
    },
    dtls: values["skip-chromium"] ? undefined : await dtls(),
    turnOrder: values["skip-turn"] ? undefined : await turnOrder(),
  };
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (values.out) {
    writeFileSync(values.out, text);
  } else {
    process.stdout.write(text);
  }
}

if (process.argv[2] === "--trace-child") {
  await traceChild(process.argv[3] as Impl);
  process.exit(0);
} else if (import.meta.main) {
  await main();
  // The forked receivers and Playwright keep handles; the run is done.
  process.exit(0);
}
