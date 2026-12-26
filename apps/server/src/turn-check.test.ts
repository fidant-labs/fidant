import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac, X509Certificate } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer as createTcpServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  connect,
  createServer as createTlsServer,
  getCACertificates,
  setDefaultCACertificates,
} from "node:tls";
import { startRelays } from "./relays.ts";
import { readCertKey, stunMessage, turnAllocates } from "./turn-check.ts";

const rejections: unknown[] = [];
process.on("unhandledRejection", (reason) => rejections.push(reason));
after(async () => {
  await delay(500);
  assert.deepEqual(rejections, []);
});

test("stunMessage builds RFC 5769's sample request with long-term authentication", () => {
  // RFC 5769 section 2.4; its one erratum (4776) is about SOFTWARE in sections 2.1 to 2.3.
  const fromRfc = Buffer.from(
    "000100602112a44278ad3433c6ad72c029da412e00060012e3839ee38388e383aae38383e382afe382b900000015001c662f2f3439396b39353464364f4c33346f4c394653547679363473410014000b6578616d706c652e6f72670000080014f67024656dd64a3e02b8e0712e85c9a28ca89666",
    "hex",
  );
  const username = "マトリックス";
  const key = createHash("md5").update(`${username}:example.org:TheMatrIX`).digest();
  const message = stunMessage(
    0x0001,
    fromRfc.subarray(8, 20),
    [
      [0x0006, Buffer.from(username)],
      [0x0015, Buffer.from("f//499k954d6OL34oL9FSTvy64sA")],
      [0x0014, Buffer.from("example.org")],
    ],
    key,
  );
  assert.equal(message.toString("hex"), fromRfc.toString("hex"));
});

const realm = "fidant.se";
const nonce = "0123456789abcdef";

function attributes(message: Buffer): Map<number, Buffer> {
  const found = new Map<number, Buffer>();
  for (
    let at = 20;
    at < message.length;
    at += 4 + Math.ceil(message.readUInt16BE(at + 2) / 4) * 4
  ) {
    const length = message.readUInt16BE(at + 2);
    found.set(message.readUInt16BE(at), message.subarray(at + 4, at + 4 + length));
  }
  return found;
}

/** Checks MESSAGE-INTEGRITY, as the last attribute, the way coturn does with --use-auth-secret. */
function signedFor(secret: string, request: Buffer): boolean {
  const username = attributes(request).get(0x0006)?.toString() ?? "";
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  const key = createHash("md5").update(`${username}:${realm}:${credential}`).digest();
  const at = request.length - 24;
  return (
    at >= 20 &&
    request.readUInt16BE(at) === 0x0008 &&
    createHmac("sha1", key)
      .update(request.subarray(0, at))
      .digest()
      .equals(request.subarray(at + 4))
  );
}

function xorAddress(ip: string): Buffer {
  const value = Buffer.alloc(8);
  value.writeUInt8(1, 1);
  value.writeUInt16BE(50_000 ^ 0x2112, 2);
  value.writeUInt32BE(
    (Buffer.from(ip.split(".").map(Number)).readUInt32BE(0) ^ 0x2112a442) >>> 0,
    4,
  );
  return value;
}

/** A TURN server on loopback that allocates `relayedIp` to requests signed with `secret`. */
async function fakeRelay(
  secret: string,
  relayedIp: string,
  { silent = false, challenge = 401 } = {},
) {
  const server = createSocket("udp4");
  const requests: Buffer[] = [];
  server.on("message", (request, from) => {
    requests.push(request);
    const id = request.subarray(8, 20);
    const type = request.readUInt16BE(0);
    const reply = !signedFor(secret, request)
      ? stunMessage(0x0110 | type, id, [
          [0x0009, Buffer.from([0, 0, Math.floor(challenge / 100), challenge % 100])],
          [0x0014, Buffer.from(realm)],
          [0x0015, Buffer.from(nonce)],
        ])
      : type === 0x0003
        ? stunMessage(0x0103, id, [[0x0016, xorAddress(relayedIp)]])
        : stunMessage(0x0104, id, []);
    if (!silent) {
      server.send(reply, from.port, from.address);
    }
  });
  server.bind(0, "127.0.0.1");
  await once(server, "listening");
  return { port: server.address().port, requests, close: () => server.close() };
}

test("allocates on a relay with probe credentials and then releases the allocation", async (t) => {
  const relay = await fakeRelay("relay-secret", "127.0.0.1");
  t.after(relay.close);
  assert.equal(await turnAllocates("127.0.0.1", relay.port, "relay-secret"), true);

  const [challenge, allocate, release, ...rest] = relay.requests.map(attributes);
  assert.deepEqual(
    relay.requests.map((request) => request.readUInt16BE(0)),
    [0x0003, 0x0003, 0x0004],
  );
  assert.deepEqual(rest, []);
  assert.deepEqual([...(challenge?.keys() ?? [])], [0x0019]);
  assert.deepEqual(challenge?.get(0x0019), Buffer.from([17, 0, 0, 0]));

  assert.deepEqual(allocate?.get(0x0019), Buffer.from([17, 0, 0, 0]));
  const [, expiry] =
    allocate
      ?.get(0x0006)
      ?.toString()
      .match(/^(\d+):probe$/) ?? [];
  assert.ok(Math.abs(Number(expiry) - (Date.now() / 1000 + 300)) < 10, `expiry ${expiry}`);
  assert.equal(allocate?.get(0x0014)?.toString(), realm);
  assert.equal(allocate?.get(0x0015)?.toString(), nonce);
  assert.ok(signedFor("relay-secret", relay.requests[1] ?? Buffer.alloc(0)));

  assert.deepEqual(release?.get(0x000d), Buffer.alloc(4));
  assert.ok(signedFor("relay-secret", relay.requests[2] ?? Buffer.alloc(0)));
});

test("fails when the relay answers 401 twice", async (t) => {
  const relay = await fakeRelay("another-secret", "127.0.0.1");
  t.after(relay.close);
  assert.equal(await turnAllocates("127.0.0.1", relay.port, "relay-secret"), false);
  assert.equal(relay.requests.length, 2);
});

test("fails when the relay's first answer is not a 401", async (t) => {
  const relay = await fakeRelay("relay-secret", "127.0.0.1", { challenge: 400 });
  t.after(relay.close);
  assert.equal(await turnAllocates("127.0.0.1", relay.port, "relay-secret"), false);
  assert.equal(relay.requests.length, 1);
});

test("fails when the relayed address is not the relay's, and still releases it", async (t) => {
  const relay = await fakeRelay("relay-secret", "192.0.2.1");
  t.after(relay.close);
  assert.equal(await turnAllocates("127.0.0.1", relay.port, "relay-secret"), false);
  assert.equal(relay.requests.at(-1)?.readUInt16BE(0), 0x0004);
});

test("fails when the relay never answers", async (t) => {
  const relay = await fakeRelay("relay-secret", "127.0.0.1", { silent: true });
  t.after(relay.close);
  const started = Date.now();
  assert.equal(await turnAllocates("127.0.0.1", relay.port, "relay-secret", 1_000), false);
  assert.ok(Date.now() - started < 4_000);
  assert.equal(relay.requests.length, 1);
});

test("fails when the relay's name does not resolve", async () => {
  assert.equal(await turnAllocates("relay.invalid", 3478, "relay-secret", 300), false);
});

const certDir = mkdtempSync(join(tmpdir(), "fidant-turn-check-"));
type Pair = { key: Buffer; cert: Buffer };
/** A self-signed certificate for `name`, made by the openssl CLI with a new `newkey` key, valid 1 day unless `newkey` ends with other `-days`. */
// Each subject is its own, or OpenSSL may take another pair's certificate as the issuer.
function certificate(file: string, name: string, ...newkey: string[]): Pair {
  const [key, cert] = [join(certDir, `${file}.key`), join(certDir, `${file}.crt`)];
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-days", "1", "-newkey", ...newkey, "-nodes", "-subj", `/CN=${file}`],
      ...["-addext", `subjectAltName=DNS:${name}`, "-keyout", key, "-out", cert],
    ],
    { stdio: "ignore" },
  );
  return { key: readFileSync(key), cert: readFileSync(cert) };
}
const ec = (curve: string) => ["ec", "-pkeyopt", `ec_paramgen_curve:${curve}`];
/** A self-signed certificate for localhost that expired in 2020. */
// `openssl req` sets past dates only from 3.4, so this takes `openssl ca`.
function expiredCertificate(): Pair {
  const at = (file: string) => join(certDir, `expired.${file}`);
  writeFileSync(at("index"), "");
  writeFileSync(
    at("cnf"),
    `[ca]
default_ca = self
[self]
database = ${at("index")}
new_certs_dir = ${certDir}
rand_serial = yes
default_md = sha256
policy = policy
x509_extensions = extensions
[policy]
commonName = supplied
[extensions]
subjectAltName = DNS:localhost
basicConstraints = CA:TRUE
`,
  );
  const openssl = (...args: string[]) => execFileSync("openssl", args, { stdio: "ignore" });
  openssl(
    ...["req", "-new", "-newkey", ...ec("P-256"), "-nodes", "-subj", "/CN=expired"],
    ...["-keyout", at("key"), "-out", at("csr")],
  );
  openssl(
    ...["ca", "-batch", "-selfsign", "-notext", "-config", at("cnf"), "-keyfile", at("key")],
    ...["-startdate", "20200101000000Z", "-enddate", "20200201000000Z"],
    ...["-in", at("csr"), "-out", at("crt")],
  );
  return { key: readFileSync(at("key")), cert: readFileSync(at("crt")) };
}
const trusted = {
  p256: certificate("p256", "localhost", ...ec("P-256")),
  p384: certificate("p384", "localhost", ...ec("P-384")),
  p521: certificate("p521", "localhost", ...ec("P-521")),
  rsa: certificate("rsa", "localhost", "rsa:2048"),
  ed25519: certificate("ed25519", "localhost", "ed25519"),
  otherName: certificate("other", "other.test", ...ec("P-256")),
  days13: certificate("days13", "localhost", ...ec("P-256"), "-days", "13"),
  days15: certificate("days15", "localhost", ...ec("P-256"), "-days", "15"),
  expired: expiredCertificate(),
};
const untrusted = certificate("untrusted", "localhost", ...ec("P-256"));
// What NODE_EXTRA_CA_CERTS does in the e2e stacks: the read itself keeps Node's default checks.
setDefaultCACertificates([
  ...getCACertificates("default"),
  ...Object.values(trusted).map(({ cert }) => cert.toString()),
]);

async function listening(t: TestContext, server: Server): Promise<number> {
  server.listen(0);
  await once(server, "listening");
  t.after(() => server.close());
  return (server.address() as AddressInfo).port;
}
const serving = (t: TestContext, pair: Pair) => listening(t, createTlsServer(pair));

for (const [name, curve] of [
  ["p256", "prime256v1"],
  ["p384", "secp384r1"],
] as const) {
  test(`reads the key and the expiry of a trusted ${curve} certificate for the relay's name`, async (t) => {
    const read = await readCertKey("localhost", await serving(t, trusted[name]));
    const { publicKey, validToDate } = new X509Certificate(trusted[name].cert);
    assert.equal(read?.publicKey.asymmetricKeyDetails?.namedCurve, curve);
    assert.equal(read?.publicKey.equals(publicKey), true);
    assert.deepEqual(read?.validToDate, validToDate);
  });
}

test("an RSA, P-521 or Ed25519 certificate key is a failed read", async (t) => {
  for (const name of ["rsa", "p521", "ed25519"] as const) {
    assert.equal(await readCertKey("localhost", await serving(t, trusted[name])), undefined, name);
  }
});

test("a certificate from an unknown issuer, or for another name, is a failed read", async (t) => {
  assert.equal(await readCertKey("localhost", await serving(t, untrusted)), undefined);
  assert.equal(await readCertKey("localhost", await serving(t, trusted.otherName)), undefined);
});

test("an expired certificate is a failed read, for its dates alone", async (t) => {
  const port = await serving(t, trusted.expired);
  assert.equal(await readCertKey("localhost", port), undefined);
  const socket = connect({ host: "localhost", port, servername: "localhost" });
  const [error] = await once(socket, "error");
  assert.equal(error.code, "CERT_HAS_EXPIRED");
});

test("a relay's check logs the whole days left of a certificate with 13 and 15 days, and none of an expired one", async (t) => {
  const ports = {
    aa: await serving(t, trusted.days13),
    bb: await serving(t, trusted.days15),
    cc: await serving(t, trusted.expired),
  };
  const lines: unknown[] = [];
  const relays = startRelays(
    (["aa", "bb", "cc"] as const).map((id) => ({
      id,
      urls: [],
      host: "localhost",
      port: 3478,
      tlsPort: ports[id],
    })),
    "ab".repeat(32),
    (event, fields) => event === "relay-cert" && lines.push(fields),
    { check: async () => true },
  );
  t.after(relays.stop);
  const upCount = () => relays.status().filter(({ up }) => up).length;
  for (let tries = 0; tries < 50 && upCount() < 2; tries += 1) {
    await delay(50);
  }
  await delay(200);
  assert.deepEqual(
    lines.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    // A certificate made for 13 days a moment ago has 12 whole days left.
    [
      { relay: "aa", daysLeft: 12 },
      { relay: "bb", daysLeft: 14 },
    ],
  );
  assert.deepEqual(relays.status(), [
    { id: "aa", up: true },
    { id: "bb", up: true },
    { id: "cc", up: false },
  ]);
});

test("a relay that never finishes the handshake is a failed read at the deadline", async (t) => {
  const port = await listening(
    t,
    createTcpServer((socket) => socket.on("error", () => {})),
  );
  const started = Date.now();
  assert.equal(await readCertKey("localhost", port, 300), undefined);
  assert.ok(Date.now() - started < 3_000);
});

test("a closed port, or a name that does not resolve, is a failed read", async () => {
  const closed = createTcpServer().listen(0);
  await once(closed, "listening");
  const { port } = closed.address() as AddressInfo;
  closed.close();
  await once(closed, "close");
  assert.equal(await readCertKey("localhost", port, 1_000), undefined);
  assert.equal(await readCertKey("relay.invalid", 443, 1_000), undefined);
});

test("a relay's check reads its certificate at its name and turns: port before allocating", async (t) => {
  const ports = { aa: await serving(t, trusted.p256), bb: await serving(t, trusted.rsa) };
  const allocated: string[] = [];
  const relays = startRelays(
    (["aa", "bb"] as const).map((id) => ({
      id,
      urls: [],
      host: "localhost",
      port: 3478,
      tlsPort: ports[id],
    })),
    "ab".repeat(32),
    () => undefined,
    {
      check: async ({ id }) => {
        allocated.push(id);
        return true;
      },
    },
  );
  t.after(relays.stop);
  for (let tries = 0; tries < 50 && !relays.up(); tries += 1) {
    await delay(50);
  }
  await delay(200);
  assert.deepEqual(relays.status(), [
    { id: "aa", up: true },
    { id: "bb", up: false },
  ]);
  assert.deepEqual(allocated, ["aa"]);
});
