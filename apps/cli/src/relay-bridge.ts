// The relay over TCP or TLS, for a network that lets no UDP out. libjuice (node-datachannel 0.33.7)
// speaks TURN over UDP alone, so it gets a UDP port here, on loopback, as a second TURN server, and
// what it sends there goes to the relay over one TCP or TLS connection. The messages are the same on
// both sides, signed by libjuice and the relay, and only their framing differs (RFC 8656, section
// 12.5). Node checks the relay's certificate and name, as for any TLS connection.

import { createSocket } from "node:dgram";
import { once } from "node:events";
import { connect as connectTcp, isIP } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { connect as connectTls } from "node:tls";
import { attributeOf } from "./relay-release.ts";

const LOOPBACK = "127.0.0.1";
const ALLOCATED = 0x0103;
const XOR_MAPPED_ADDRESS = 0x0020;
const COOKIE = Buffer.from("2112a442", "hex");
/** What may wait for a slow connection. More is dropped, as a full UDP queue does, and SCTP slows down. */
const MAX_QUEUED = 1024 * 1024;

/** The length of the STUN message or ChannelData that `bytes` starts with; undefined until it is known. */
function messageLength(bytes: Buffer): number | undefined {
  return bytes.length < 4
    ? undefined
    : bytes.readUInt16BE(2) + (bytes.readUInt8(0) & 0x40 ? 4 : 20);
}

export type RelayBridge = {
  /** The TURN URL for libjuice, without credentials. */
  url: string;
  /** Keeps the bridge from connecting, unless it already has: the relay answered over UDP. */
  skip(): void;
  /** Whether `at` ("address port") is the connection's own public address, where nothing listens for UDP. */
  isOwn(at: string): boolean;
  /** Ends the connection by `deadline`, which releases its relay address. libjuice must have closed its socket. */
  close(deadline: number): Promise<void>;
};

/** A bridge to the relay at `url`; undefined when that isn't a TURN URL over TCP or TLS. */
export function bridgeRelay(url: string): RelayBridge | undefined {
  const [, scheme, host = "", port] =
    /^(turns?):([^:?[\]]+)(?::(\d+))?\?transport=tcp$/.exec(url) ?? [];
  if (!scheme) {
    return undefined;
  }
  let client: number | undefined;
  let skipped = false;
  let own: string | undefined;
  let relay: ReturnType<typeof connectTcp> | undefined;

  // With a lookup that answers at once, bind() is done when it returns.
  const local = createSocket({ type: "udp4", lookup: (at, _, done) => done(null, at, 4) });
  local.on("error", () => {});
  local.bind(0, LOOPBACK);
  local.unref();

  const open = () => {
    const to = { host, port: Number(port ?? (scheme === "turns" ? 5349 : 3478)) };
    const socket =
      scheme === "turns"
        ? connectTls({ ...to, ...(!isIP(host) && { servername: host }) })
        : connectTcp(to);
    socket.setNoDelay(true);
    socket.on("error", () => {});
    let bytes = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      bytes = Buffer.concat([bytes, chunk]);
      for (let length = messageLength(bytes); length !== undefined; length = messageLength(bytes)) {
        const padded = length + (-length & 3);
        if (bytes.length < padded) {
          return;
        }
        const message = bytes.subarray(0, length);
        bytes = bytes.subarray(padded);
        const mapped =
          message.readUInt16BE(0) === ALLOCATED && attributeOf(message, XOR_MAPPED_ADDRESS);
        if (mapped && mapped.length === 8) {
          const address = COOKIE.map((byte, i) => byte ^ mapped.readUInt8(4 + i)).join(".");
          own = `${address} ${mapped.readUInt16BE(2) ^ COOKIE.readUInt16BE(0)}`;
        }
        local.send(message, client, LOOPBACK, () => {});
      }
    });
    return socket;
  };

  local.on("message", (message, from) => {
    if (client === undefined) {
      // libjuice repeats an unanswered request after 500 ms. Until then the relay may answer over UDP.
      client = from.port;
      return;
    }
    if (from.port !== client || (skipped && !relay)) {
      return;
    }
    relay ??= open();
    if (relay.writable && relay.writableLength < MAX_QUEUED) {
      relay.write(Buffer.concat([message, Buffer.alloc(-message.length & 3)]));
    }
  });

  return {
    url: `turn:${LOOPBACK}:${local.address().port}?transport=udp`,
    skip: () => {
      skipped = true;
    },
    isOwn: (at) => at === own,
    async close(deadline) {
      if (relay && !relay.connecting && !relay.destroyed) {
        relay.end();
        await Promise.race([once(relay, "close"), sleep(deadline - performance.now())]).catch(
          () => {},
        );
      }
      relay?.destroy();
      local.close();
    },
  };
}
