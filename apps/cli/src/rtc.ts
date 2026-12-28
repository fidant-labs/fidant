// The browser's RTCPeerConnection for Node, from node-datachannel's polyfill
// (libdatachannel), with the few gaps peer.ts runs into filled in.
//
// - generateCertificate: the polyfill has none. Made here, in memory, and handed
//   to libdatachannel as PEM text (it takes text as well as a path, so the key
//   is never on disk), because a recipient commits to its certificate's
//   fingerprint before the sender's offer. Asking libdatachannel for its own
//   takes a local offer, which makes its ICE agent controlling for good; the
//   sender, who makes the real offer, is controlling too, and Firefox takes
//   1 s or more to settle that conflict.
// - setLocalDescription() with no argument: the polyfill ignores it. Here it
//   makes the offer or the answer the signaling state calls for, as browsers
//   do, so localDescription is set when the promise resolves.
// - remoteDescription: the polyfill hands back an empty one where browsers say
//   null, so peer.ts would add a trickled candidate that arrives before the
//   description (libdatachannel trickles them during setLocalDescription)
//   instead of queueing it. Here it is null until one is set.
// - restartIce: not supported by the polyfill; it still throws. sender.ts
//   never asks for one: it falls back to the relay, and recovers a dropped
//   transfer, with a new attempt that the recipient's page joins instead.
//   Nor can a recipient here take a restart-offer: libdatachannel refuses a
//   remote offer with new ICE credentials ("Invalid ICE settings from remote
//   SDP"; checked against Chromium's restartIce).
// - ICE credentials: the library builds `turn:<user>:<password>@<host>` from them and reads that
//   again, so an "@" in one, which the signaling server picks, would name another host. Here both
//   are percent-encoded, which the library undoes after it has split the URL.
// - A relay over TCP or TLS: the library takes TURN over UDP alone, so it gets such a relay as a
//   UDP one on loopback (relay-bridge.ts). It takes two TURN servers, in random order: the first
//   UDP one and that one.
// - close() releases the connection's relay addresses, which the library leaves open (relay-release.ts).
// - Candidates of an offer: libdatachannel 0.24.6 can lose a connection whose recipient reaches it
//   while it applies the answer (FID-973). So the offer names no address here, and the candidates
//   come out as events once the answer is applied: until then the recipient has nowhere to send to.
//   They are held from the start, because createDataChannel() already gathers them.
// - The port: macOS gives the library's socket, on IPv6 and IPv4 at once, a port without looking at
//   the IPv4 sockets on it. One that another program has open there then gets every IPv4 packet, the
//   relay's answers included (FID-990). So on macOS a free port is found here first, with the
//   certificate because that is made asynchronously. Another program can still take it before the
//   library does, which is rarer than the fault.
// - The fingerprint check stays on: libdatachannel refuses a DTLS certificate
//   that differs from the remote SDP's fingerprint.

import { generateKeyPairSync, randomInt, sign, X509Certificate } from "node:crypto";
import { createSocket, type SocketOptions } from "node:dgram";
import { once } from "node:events";
import { candidateAt } from "@fidant/transfer/peer";
import { RTCPeerConnection as Polyfill } from "node-datachannel/polyfill";
import { bridgeRelay, type RelayBridge } from "./relay-bridge.ts";
import { releaseRelay } from "./relay-release.ts";

const HOUR_MS = 60 * 60 * 1000;

/** Each certificate as libdatachannel's options take it: the names say file, the values are PEM text. */
const pems = new WeakMap<RTCCertificate, { certificatePemFile: string; keyPemFile: string }>();

/** The port each certificate's first connection uses. A second one gets its own, as the first may still have it. */
const ports = new WeakMap<RTCCertificate, number>();

async function bindUdp(options: SocketOptions, port = 0) {
  const socket = createSocket(options).unref();
  try {
    socket.bind(port);
    await once(socket, "listening");
    return socket;
  } catch {
    socket.close();
    return undefined;
  }
}

/** A UDP port that is free on IPv4 and IPv6; undefined when it finds none, as without IPv6. */
async function freePort(): Promise<number | undefined> {
  for (let i = 0; i < 10; i++) {
    const v4 = await bindUdp({ type: "udp4" });
    const port = v4?.address().port;
    const v6 = port && (await bindUdp({ type: "udp6", ipv6Only: true }, port));
    v4?.close();
    if (v6) {
      v6.close();
      return port;
    }
  }
  return undefined;
}

/** The servers as the library can use them, and the bridge that one of them is, if any. */
function forLibrary(iceServers: RTCIceServer[]) {
  const all = iceServers.flatMap(({ urls, username = "", credential = "" }) =>
    [urls].flat().map((url) => ({
      urls: url,
      username: encodeURIComponent(username),
      credential: encodeURIComponent(credential),
    })),
  );
  const isTcp = ({ urls }: { urls: string }) => /^turns:|\?transport=tcp$/.test(urls);
  const tcp = all.find(isTcp);
  const bridge = tcp && bridgeRelay(tcp.urls);
  if (!tcp || !bridge) {
    return { servers: all, bridge: undefined };
  }
  const udp = all.find((server) => server.urls.startsWith("turn:") && !isTcp(server));
  const stun = all.filter(({ urls }) => urls.startsWith("stun:"));
  return { servers: [...stun, ...(udp ? [udp] : []), { ...tcp, urls: bridge.url }], bridge };
}

class NodeRTCPeerConnection extends Polyfill {
  /** The servers it may hold a relay address on, until it is closed. */
  #servers: RTCIceServer[] | undefined;

  #bridge: RelayBridge | undefined;

  /** Our own candidates, until a remote description is applied. */
  #held: Event[] | undefined = [];

  constructor(config: RTCConfiguration = {}) {
    const { certificates, iceServers, ...rest } = config;
    const certificate = certificates?.[0];
    const pem = certificate && pems.get(certificate);
    const port = certificate && ports.get(certificate);
    const { servers, bridge } = forLibrary(iceServers ?? []);
    super({
      ...rest,
      iceServers: servers,
      ...pem,
      ...(port && { portRangeBegin: port, portRangeEnd: port }),
      disableFingerprintVerification: false,
    } as RTCConfiguration);
    this.#servers = iceServers;
    this.#bridge = bridge;
    if (certificate) {
      ports.delete(certificate);
    }
  }

  /** libdatachannel writes candidates as SDP lines, "a=candidate:…"; browsers expect "candidate:…". */
  override dispatchEvent(event: Event): boolean {
    const candidate = (event as RTCPeerConnectionIceEvent).candidate;
    if (candidate) {
      const [at, type] = candidateAt(candidate.candidate);
      if (type === "relay") {
        this.#bridge?.skip();
      } else if (type === "srflx" && this.#bridge?.isOwn(at)) {
        return true;
      }
    }
    if (this.#held && event.type === "icecandidate") {
      this.#held.push(event);
      return true;
    }
    if (event.type === "icecandidate" && candidate?.candidate.startsWith("a=")) {
      const fixed = {
        candidate: candidate.candidate.slice(2),
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
        usernameFragment: candidate.usernameFragment,
      };
      const copy = new Event("icecandidate") as Event & { candidate: typeof fixed };
      copy.candidate = fixed;
      return super.dispatchEvent(copy);
    }
    return super.dispatchEvent(event);
  }

  override close(): void {
    super.close();
    const own = this.ext_localCandidates.map(({ candidate }) => candidate);
    const port = / (\d+) typ host/.exec(own.join("\n"))?.[1];
    // Our relays relay from the address they answer on, so a relay address names its relay's.
    const relays = own
      .map(candidateAt)
      .flatMap(([at, type]) => (type === "relay" ? (at.split(" ")[0] ?? []) : []));
    if (this.#servers && (this.#bridge || relays.length > 0)) {
      releaseRelay(Number(port ?? 0), relays, this.#servers, this.#bridge);
    }
    this.#servers = undefined;
    this.#bridge = undefined;
  }

  override get localDescription(): RTCSessionDescription {
    const description = super.localDescription;
    if (!this.#held) {
      return description;
    }
    const sdp = description.sdp.replace(/^a=(?:candidate:.*|end-of-candidates)\r?\n/gm, "");
    return { type: description.type, sdp } as RTCSessionDescription;
  }

  override get remoteDescription(): RTCSessionDescription {
    const description = super.remoteDescription;
    return (description.sdp ? description : null) as RTCSessionDescription;
  }

  override async setLocalDescription(description?: RTCLocalSessionDescriptionInit): Promise<void> {
    // libdatachannel makes the answer by itself when the remote offer is set,
    // so the state is "stable" again by now: the remote offer says it's an answer.
    const type =
      description?.type ?? (this.remoteDescription?.type === "offer" ? "answer" : "offer");
    if (type === "offer") {
      await super.setLocalDescription({ type });
    }
  }

  override async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    await super.setRemoteDescription(description);
    const held = this.#held ?? [];
    this.#held = undefined;
    for (const event of held) {
      this.dispatchEvent(event);
    }
  }
}

/** One DER value. */
function der(tag: number, ...parts: (Uint8Array | string)[]): Buffer {
  const body = Buffer.concat(parts.map((part) => Buffer.from(part as string)));
  const n = body.length;
  const length = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

const ECDSA_SHA256 = der(0x30, der(0x06, Buffer.from("2a8648ce3d040302", "hex")));
// Exactly the name and form libdatachannel's own certificates have, so the network sees no difference.
const NAME = der(
  0x30,
  der(0x31, der(0x30, der(0x06, Buffer.from("550403", "hex")), der(0x0c, "libdatachannel"))),
);

/** A UTCTime, right until 2049. */
const utcTime = (ms: number) =>
  der(0x17, `${new Date(ms).toISOString().slice(2, 19).replace(/[-:T]/g, "")}Z`);

/** A self-signed P-256 certificate, fresh for every connection, as browsers make. */
async function generateCertificate(): Promise<RTCCertificate> {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const now = Date.now();
  const expires = now + 365 * 24 * HOUR_MS;
  const tbs = der(
    0x30,
    der(0x02, Buffer.from([0, randomInt(128, 256), randomInt(256)])),
    ECDSA_SHA256,
    NAME,
    der(0x30, utcTime(now - HOUR_MS), utcTime(expires)),
    NAME,
    publicKey.export({ type: "spki", format: "der" }),
  );
  const signature = der(0x03, "\0", sign("sha256", tbs, privateKey));
  const x509 = new X509Certificate(der(0x30, tbs, ECDSA_SHA256, signature));
  const cert: RTCCertificate = {
    expires,
    getFingerprints: () => [{ algorithm: "sha-256", value: x509.fingerprint256 }],
  };
  pems.set(cert, {
    certificatePemFile: x509.toString(),
    keyPemFile: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
  });
  const port = process.platform === "darwin" ? await freePort() : undefined;
  if (port) {
    ports.set(cert, port);
  }
  return cert;
}

export const NodeRTC = Object.assign(NodeRTCPeerConnection, {
  generateCertificate,
}) as unknown as typeof RTCPeerConnection;
