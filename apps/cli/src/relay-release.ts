// Releases the relay addresses of a closed connection. libjuice (node-datachannel 0.33.7) never does,
// so a relay kept both IP addresses for up to 10 minutes, and refused a later run that came from the
// same port with 437 (FID-962). A relay knows an allocation by the address and port it was made from,
// so this takes over the connection's port once the library has let go of it, and asks for a lifetime
// of 0 there, with the same credentials (RFC 8656, section 7). A relay reached over TCP or TLS
// (relay-bridge.ts) drops the allocation when that connection closes.

import { createHash, createHmac, randomBytes } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import type { RelayBridge } from "./relay-bridge.ts";

/** How long a release may take in all, from the close. An exit waits for it. */
const RELEASE_MS = 1000;
const RESEND_MS = 200;

const REFRESH = 0x0004;
const USERNAME = 0x0006;
const MESSAGE_INTEGRITY = 0x0008;
const LIFETIME = 0x000d;
const REALM = 0x0014;
const NONCE = 0x0015;

/** One STUN attribute, padded to four bytes. */
function attribute(type: number, value: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(value.length, 2);
  return Buffer.concat([head, value, Buffer.alloc(-value.length & 3)]);
}

export function attributeOf(message: Buffer, wanted: number): Buffer | undefined {
  for (let at = 20; at + 4 <= message.length; ) {
    const length = message.readUInt16BE(at + 2);
    if (message.readUInt16BE(at) === wanted) {
      return message.subarray(at + 4, at + 4 + length);
    }
    at += 4 + length + (-length & 3);
  }
  return undefined;
}

/** A Refresh with lifetime 0, signed when `key` is given. */
function refreshOf(attributes: Buffer[], key?: Buffer): Buffer {
  const body = Buffer.concat([attribute(LIFETIME, Buffer.alloc(4)), ...attributes]);
  const head = Buffer.concat([Buffer.alloc(4), Buffer.from("2112a442", "hex"), randomBytes(12)]);
  head.writeUInt16BE(REFRESH, 0);
  head.writeUInt16BE(body.length + (key ? 24 : 0), 2);
  const message = Buffer.concat([head, body]);
  return key
    ? Buffer.concat([
        message,
        attribute(MESSAGE_INTEGRITY, createHmac("sha1", key).update(message).digest()),
      ])
    : message;
}

/** The answer to `request`, or nothing by `deadline`. */
function ask(socket: Socket, request: Buffer, port: number, address: string, deadline: number) {
  return new Promise<Buffer | undefined>((resolve) => {
    const send = () => socket.send(request, port, address, () => {});
    send();
    const resend = setInterval(send, RESEND_MS);
    const end = (answer?: Buffer) => {
      clearInterval(resend);
      clearTimeout(late);
      socket.off("message", onMessage);
      resolve(answer);
    };
    const late = setTimeout(end, deadline - performance.now());
    const onMessage = (message: Buffer) => {
      if (message.subarray(8, 20).equals(request.subarray(8, 20))) {
        end(message);
      }
    };
    socket.on("message", onMessage);
  });
}

/** The connection's port, once the library's thread has closed its own socket on it. */
async function bound(port: number, deadline: number): Promise<Socket | undefined> {
  while (performance.now() < deadline) {
    const socket = createSocket("udp4");
    try {
      socket.bind(port);
      await once(socket, "listening");
      socket.on("error", () => {});
      return socket;
    } catch {
      socket.close();
      await sleep(10);
    }
  }
  return undefined;
}

async function release(
  port: number,
  relays: string[],
  servers: RTCIceServer[],
  bridge?: RelayBridge,
): Promise<void> {
  const deadline = performance.now() + RELEASE_MS;
  const socket = await bound(port, deadline);
  // Not before: what the library sends as it closes still goes through the bridge.
  await bridge?.close(deadline);
  if (!socket) {
    return;
  }
  const one = async (relay: string, url: string, username: string, credential: string) => {
    // The library takes only UDP, and our relays have no IPv6 address.
    const udp = /^turn:[^:?[]+(?::(\d+))?(?:\?transport=udp)?$/.exec(url);
    if (!udp) {
      return;
    }
    const at = Number(udp[1] ?? 3478);
    const refused = await ask(socket, refreshOf([]), at, relay, deadline);
    const realm = refused && attributeOf(refused, REALM);
    const nonce = refused && attributeOf(refused, NONCE);
    if (realm && nonce) {
      const key = createHash("md5").update(`${username}:${realm}:${credential}`).digest();
      const signed = refreshOf(
        [
          attribute(USERNAME, Buffer.from(username)),
          attribute(REALM, realm),
          attribute(NONCE, nonce),
        ],
        key,
      );
      await ask(socket, signed, at, relay, deadline);
    }
  };
  // Not all(): one that throws must not close the socket under the others, whose resend would then crash.
  await Promise.allSettled(
    relays.flatMap((relay) =>
      servers.flatMap(({ urls, username = "", credential = "" }) =>
        [urls].flat().map((url) => one(relay, url, username, credential)),
      ),
    ),
  );
  socket.close();
}

const releasing = new Set<Promise<void>>();

/**
 * Releases what the closed connection on the local `port` holds on the relays at the IP addresses
 * `relays`, and closes its `bridge`. Never by name: process.exit() waits for a lookup in flight, 5 s for a name nobody answers.
 */
export function releaseRelay(...connection: Parameters<typeof release>): void {
  const one = release(...connection)
    .catch(() => {})
    .finally(() => releasing.delete(one));
  releasing.add(one);
}

/** Resolves once every release so far is answered or out of time. Never rejects. */
export const relaysReleased = async (): Promise<void> => {
  await Promise.all(releasing);
};
