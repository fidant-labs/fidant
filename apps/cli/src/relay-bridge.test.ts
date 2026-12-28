import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { test } from "node:test";
import { bridgeRelay } from "./relay-bridge.ts";

test("only a TURN URL over TCP or TLS with a real port gets a bridge", async () => {
  for (const url of [
    "stun:relay.test:3478",
    "turn:relay.test:3478",
    "turn:relay.test:3478?transport=udp",
    "turns:u:p@relay.test:443?transport=tcp",
    "turns:relay.test:99999?transport=tcp",
    "turn:relay.test:65536?transport=tcp",
  ]) {
    assert.equal(bridgeRelay(url), undefined, url);
  }
  const bridge = bridgeRelay("turns:relay.test:443?transport=tcp");
  assert.match(bridge?.url ?? "", /^turn:127\.0\.0\.1:\d+\?transport=udp$/);
  await bridge?.close(performance.now());
});

test("messages are padded on the way to the relay and split into datagrams on the way back", {
  timeout: 10_000,
}, async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const connected = once(server, "connection") as Promise<[Socket]>;
  const bridge = bridgeRelay(
    `turn:127.0.0.1:${(server.address() as AddressInfo).port}?transport=tcp`,
  );
  assert.ok(bridge);
  const port = Number(bridge.url.split(/[:?]/)[2]);
  const [client, stranger] = [createSocket("udp4"), createSocket("udp4")];
  const got: Buffer[] = [];
  client.on("message", (message) => got.push(message));
  const send = (socket: typeof client, message: Buffer) =>
    new Promise((resolve) => socket.send(message, port, "127.0.0.1", resolve));
  try {
    const request = Buffer.concat([Buffer.from("000300002112a442", "hex"), Buffer.alloc(12, 1)]);
    // ChannelData of 5 bytes, and of 1.
    const data = Buffer.from("400000050102030405", "hex");
    const short = Buffer.from("4000000109", "hex");
    await send(client, request);
    await send(stranger, Buffer.from("4000000177", "hex"));
    await send(client, request);
    const [relay] = await connected;
    const sent: Buffer[] = [];
    relay.on("data", (bytes: Buffer) => sent.push(bytes));
    // Too late: the connection is in use.
    bridge.skip();
    await send(client, data);
    const expected = Buffer.concat([request, data, Buffer.alloc(3)]).toString("hex");
    while (Buffer.concat(sent).length < expected.length / 2) {
      await once(relay, "data");
    }
    assert.equal(Buffer.concat(sent).toString("hex"), expected);

    const back = Buffer.concat([data, Buffer.alloc(3), short, Buffer.alloc(3), request]);
    relay.setNoDelay(true);
    for (const byte of back) {
      await new Promise((resolve) => relay.write(Buffer.from([byte]), resolve));
    }
    while (got.length < 3) {
      await once(client, "message");
    }
    assert.deepEqual(
      got.map((message) => message.toString("hex")),
      [data, short, request].map((message) => message.toString("hex")),
    );
    const ended = once(relay, "end");
    await bridge.close(performance.now() + 1000);
    await ended;
  } finally {
    client.close();
    stranger.close();
    server.close();
  }
});
