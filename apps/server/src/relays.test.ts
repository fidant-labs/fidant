import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from "node:crypto";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import { relaySecret } from "./relay-secret.ts";
import {
  isRelayKey,
  loadRelays,
  nextState,
  parseRelays,
  type Relay,
  type RelayState,
  readOrCreateMaster,
  relayConfig,
  startRelays,
} from "./relays.ts";
import type { Logger } from "./signaling.ts";
import { turnCredentials } from "./turn.ts";
import type { RelayCert } from "./turn-check.ts";

const dir = mkdtempSync(join(tmpdir(), "fidant-relays-"));
const spki = (key: KeyObject) => key.export({ type: "spki", format: "pem" }).toString();
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = spki(rsa.publicKey);
const urls = [
  "stun:relay.test:3478",
  "turn:relay.test:3478?transport=udp",
  "turns:relay.test:443?transport=tcp",
];
const relay = (fields: Record<string, unknown> = {}) => ({
  id: "loc",
  urls,
  ...fields,
});
const list = (...relays: unknown[]) => JSON.stringify(relays);
const withUrls = (...relayUrls: string[]) => list(relay({ urls: relayUrls }));
/** An RSA public key with a `bits`-bit modulus and exponent `e` (base64url), in SPKI PEM. */
const rsaOf = (bits: number, e = "AQAB") => {
  const n = Buffer.alloc(Math.ceil(bits / 8), 0xff);
  n[0] = 0xff >> (n.length * 8 - bits);
  return spki(
    createPublicKey({ key: { kty: "RSA", n: n.toString("base64url"), e }, format: "jwk" }),
  );
};

test("parses relays, each checked at its first turn: UDP URL and its first turns: URL", () => {
  const second = [
    "turn:net2.test:3479?transport=udp",
    "turn:relay.test:3478?transport=udp",
    "turns:net2.test:5349?transport=tcp",
    "turns:relay.test:443?transport=tcp",
  ];
  assert.deepEqual(parseRelays(list(relay(), relay({ id: "net2", urls: second }))), [
    { id: "loc", urls, host: "relay.test", port: 3478, tlsPort: 443 },
    { id: "net2", urls: second, host: "net2.test", port: 3479, tlsPort: 5349 },
  ]);
});

test("a relay key may be RSA of 2048 to 4096 bits, with exponent 65537 only", () => {
  assert.equal(isRelayKey(pem), true);
  assert.equal(isRelayKey(rsaOf(4096)), true);
  assert.equal(isRelayKey(rsaOf(4097)), false);
  assert.equal(isRelayKey(rsaOf(2048, "Aw")), false);
  assert.equal(isRelayKey(rsaOf(2048, "AQAAAQ")), false);
});

test("an empty list parses to no relays", () => {
  assert.deepEqual(parseRelays("[]"), []);
});

test("the committed list names only the Stockholm relay, with no publicKey", () => {
  const relays = parseRelays(readFileSync(new URL("../relays.json", import.meta.url), "utf8"));
  assert.deepEqual(relays, [
    {
      id: "sto",
      urls: [
        "stun:sto.relay.fidant.se:3478",
        "turn:sto.relay.fidant.se:3478?transport=udp",
        "turns:sto.relay.fidant.se:443?transport=tcp",
      ],
      host: "sto.relay.fidant.se",
      port: 3478,
      tlsPort: 443,
    },
  ]);
});

const rejections: [string, string, RegExp][] = [
  ["text that is not JSON", "[", /not valid JSON/],
  ["an object instead of an array", "{}", /must be a JSON array/],
  ["an entry that is not an object", list(relay(), "loc"), /Relay 2 .* must be an object/],
  ["an extra field", list(relay({ name: "Stockholm" })), /id and urls and nothing else/],
  ["a publicKey", list(relay({ publicKey: pem })), /id and urls and nothing else/],
  ["no urls", list({ id: "loc" }), /id and urls and nothing else/],
  ["an uppercase id", list(relay({ id: "Loc" })), /Relay 1 .* id/],
  ["a one-character id", list(relay({ id: "l" })), /Relay 1 .* id/],
  ["a 17-character id", list(relay({ id: `l${"o".repeat(16)}` })), /Relay 1 .* id/],
  ["an id that starts with a digit", list(relay({ id: "1oc" })), /Relay 1 .* id/],
  ["a repeated id", list(relay(), relay({ id: "two" }), relay()), /Relay 3 .* repeats/],
  ["no URLs", withUrls(), /1 to 4 turn:, turns: or stun: URLs/],
  ["five URLs", withUrls(...urls, ...urls.slice(0, 2)), /1 to 4/],
  ["an https: URL", withUrls("https://relay.test", urls[1] ?? ""), /1 to 4/],
  ["no turn: UDP URL", withUrls(urls[0] ?? "", urls[2] ?? ""), /needs a turn:<host>/],
  [
    "an IPv4 address in the first turn: UDP URL",
    withUrls("turn:198.51.100.10:3478?transport=udp", "turns:198.51.100.10:443?transport=tcp"),
    /a DNS name, not an address/,
  ],
  [
    "a short IPv4 address in the first turn: UDP URL",
    withUrls("turn:127.1:3478?transport=udp", "turns:127.1:443?transport=tcp"),
    /a DNS name, not an address/,
  ],
  [
    "a hex IPv4 address in the first turn: UDP URL",
    withUrls("turn:1.0x1:3478?transport=udp", "turns:1.0x1:443?transport=tcp"),
    /a DNS name, not an address/,
  ],
  ["no turns: URL", withUrls(urls[0] ?? "", urls[1] ?? ""), /first turns: URL/],
  [
    "a first turns: URL on another name",
    withUrls(urls[1] ?? "", "turns:other.test:443?transport=tcp", urls[2] ?? ""),
    /first turns: URL/,
  ],
  [
    "a turns: URL with UDP transport",
    withUrls(urls[1] ?? "", "turns:relay.test:443?transport=udp"),
    /first turns: URL/,
  ],
  [
    "a turns: URL with no port",
    withUrls(urls[1] ?? "", "turns:relay.test?transport=tcp"),
    /first turns: URL/,
  ],
  [
    "a turns: URL on port 0",
    withUrls(urls[1] ?? "", "turns:relay.test:0?transport=tcp"),
    /first turns: URL/,
  ],
  [
    "an IPv6 address in the first turn: UDP URL",
    withUrls("turn:[2001:db8::1]:3478?transport=udp", urls[1] ?? ""),
    /can't be IPv6/,
  ],
  ["no port", withUrls("turn:relay.test?transport=udp"), /a host and a port/],
  ["port 0", withUrls("turn:relay.test:0?transport=udp"), /a host and a port/],
  ["port 65536", withUrls("turn:relay.test:65536?transport=udp"), /a host and a port/],
];

for (const [what, text, message] of rejections) {
  test(`refuses a relay list with ${what}`, () => {
    assert.throws(() => parseRelays(text), { message });
  });
}

test("RELAYS_FILE names the list, with the master in RELAY_MASTER_FILE", () => {
  const env = { RELAYS_FILE: "/run/relays.json", RELAY_MASTER_FILE: "/run/master" };
  assert.deepEqual(relayConfig(env), { file: "/run/relays.json", masterFile: "/run/master" });
});

test("RELAYS_FILE without RELAY_MASTER_FILE stops the start, as no default master exists", () => {
  for (const env of [
    { RELAYS_FILE: "/run/relays.json" },
    { RELAYS_FILE: "/run/relays.json", RELAY_MASTER_FILE: "" },
  ]) {
    assert.throws(() => relayConfig(env), { message: "Set RELAY_MASTER_FILE with RELAYS_FILE." });
    assert.throws(() => loadRelays(env), { message: "Set RELAY_MASTER_FILE with RELAYS_FILE." });
  }
});

test("without RELAYS_FILE there is no relay list, whatever the machine", () => {
  assert.equal(relayConfig({}), undefined);
  assert.equal(relayConfig({ RELAY_MASTER_FILE: "/run/master" }), undefined);
});

test("RELAYS_FILE set empty turns the relay list off", () => {
  assert.equal(relayConfig({ RELAYS_FILE: "" }), undefined);
  assert.equal(relayConfig({ RELAYS_FILE: "", RELAY_MASTER_FILE: "/run/master" }), undefined);
});

test("creates the relay master once, 0600, as 64 hex characters and a newline", () => {
  const file = join(dir, "created");
  const master = readOrCreateMaster(file);
  assert.match(master, /^[0-9a-f]{64}$/);
  assert.equal(readFileSync(file, "utf8"), `${master}\n`);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readOrCreateMaster(file), master);
  assert.equal(readFileSync(file, "utf8"), `${master}\n`);
});

test("reuses a relay master already on disk", () => {
  const file = join(dir, "seeded");
  writeFileSync(file, `${"ab".repeat(32)}\n`);
  assert.equal(readOrCreateMaster(file), "ab".repeat(32));
  assert.equal(readFileSync(file, "utf8"), `${"ab".repeat(32)}\n`);
});

test("refuses a malformed relay master without showing its content", () => {
  const file = join(dir, "malformed");
  const contents = ["AB".repeat(32), `${"cd".repeat(31)}c`, "ef".repeat(33), `${"12".repeat(32)} `];
  for (const content of contents) {
    writeFileSync(file, `${content}\n`);
    let error: unknown;
    try {
      readOrCreateMaster(file);
    } catch (caught) {
      error = caught;
    }
    assert.ok(error instanceof Error);
    assert.match(error.message, /relay master file must hold 64 lowercase hex characters/);
    assert.equal(inspect(error).includes(content.trim()), false);
    assert.equal(readFileSync(file, "utf8"), `${content}\n`);
  }
});

test("names the failure, not the file, when the relay master can't be created", () => {
  assert.throws(() => readOrCreateMaster(join(dir, "missing", "master")), {
    message: "Could not create the relay master file (ENOENT).",
  });
});

test("a failed write leaves no master and no temp file, and the next start creates one", () => {
  const sub = mkdtempSync(join(dir, "failed-"));
  const file = join(sub, "master");
  const failing = (): never => {
    throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
  };
  assert.throws(() => readOrCreateMaster(file, failing), {
    message: "Could not create the relay master file (ENOSPC).",
  });
  assert.deepEqual(readdirSync(sub), []);
  assert.match(readOrCreateMaster(file), /^[0-9a-f]{64}$/);
  assert.deepEqual(readdirSync(sub), ["master"]);
});

test("reads an existing master in a directory that isn't writable", (t) => {
  const sub = mkdtempSync(join(dir, "readonly-"));
  const file = join(sub, "master");
  writeFileSync(file, `${"ab".repeat(32)}\n`);
  chmodSync(sub, 0o500);
  t.after(() => chmodSync(sub, 0o700));
  assert.equal(readOrCreateMaster(file), "ab".repeat(32));
  assert.deepEqual(readdirSync(sub), ["master"]);
});

test("a master published meanwhile is read, not replaced, and no temp file stays", () => {
  const sub = mkdtempSync(join(dir, "raced-"));
  const file = join(sub, "master");
  const racing = ((fd: number, data: string) => {
    writeFileSync(file, `${"cd".repeat(32)}\n`);
    return writeFileSync(fd, data);
  }) as typeof writeFileSync;
  assert.equal(readOrCreateMaster(file, racing), "cd".repeat(32));
  assert.deepEqual(readdirSync(sub), ["master"]);
});

test("derives a relay's secret as HMAC-SHA256 of its id under the master's bytes", () => {
  // printf sto | openssl dgst -sha256 -mac HMAC -macopt hexkey:<"ab" 32 times>
  const fromOpenssl = "38fb160d081afcfaa3a6efa2f1a824855f5fb42818849688ebd9b4048db5e913";
  assert.equal(relaySecret("ab".repeat(32), "sto"), fromOpenssl);
});

test("refuses a relay master that is not 64 lowercase hex characters", () => {
  for (const bad of [
    "",
    "AB".repeat(32),
    "ab".repeat(31),
    "zz".repeat(32),
    `${"ab".repeat(32)}\n`,
  ]) {
    assert.throws(() => relaySecret(bad, "sto"), {
      name: "TypeError",
      message: "A relay master is 64 lowercase hex characters.",
    });
  }
});

test("a relay starts down, comes up on a success and goes down after two failures in a row", () => {
  let state: RelayState = { up: false, failures: 0 };
  const ups: boolean[] = [];
  for (const ok of [false, true, false, true, false, false, false, true]) {
    state = nextState(state, ok);
    ups.push(state.up);
  }
  assert.deepEqual(ups, [false, true, true, true, true, false, false, true]);
});

test("a relay list in RELAYS_FILE that isn't empty is the relay list", () => {
  const file = join(dir, "one-relay.json");
  writeFileSync(file, list(relay()));
  assert.deepEqual(loadRelays({ RELAYS_FILE: file, RELAY_MASTER_FILE: "/run/master" }), {
    relays: parseRelays(list(relay())),
    masterFile: "/run/master",
  });
});

test("rolling back to an empty list, or having no list, leaves no relay list", () => {
  const file = join(dir, "no-relays.json");
  writeFileSync(file, "[]\n");
  assert.equal(loadRelays({ RELAYS_FILE: file, RELAY_MASTER_FILE: "/run/master" }), undefined);
  assert.equal(loadRelays({}), undefined);
});

test("a relay list that can't be read or parsed stops the start", () => {
  const withMaster = { RELAY_MASTER_FILE: "/run/master" };
  assert.throws(() => loadRelays({ RELAYS_FILE: join(dir, "missing.json"), ...withMaster }), {
    message: "Could not read the relay list (ENOENT).",
  });
  const file = join(dir, "bad-relays.json");
  writeFileSync(file, list(relay({ id: "Loc" })));
  assert.throws(() => loadRelays({ RELAYS_FILE: file, ...withMaster }), {
    message: /Relay 1 .* id/,
  });
});

const master = "ab".repeat(32);
const at = (id: string): Relay => ({
  id,
  urls: [`stun:${id}.test:3478`, `turn:${id}.test:3478?transport=udp`],
  host: `${id}.test`,
  port: 3478,
  tlsPort: 443,
});
const certKey = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey;
/** What a certificate read finds: `publicKey`, with `daysLeft` days before it expires. */
const cert = (publicKey: KeyObject, daysLeft = 60) => ({
  publicKey,
  validToDate: new Date(Date.now() + daysLeft * 86_400_000),
});
/** A certificate read that always finds the relay's key. */
const read = async () => cert(certKey);
const noLog = () => undefined;
/** Lets settled checks update the relays' states. */
const settle = () => new Promise((done) => setImmediate(done));

test("offers the first relay up in list order, with credentials from its own secret", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_700_000_000_000 });
  const relays = startRelays([at("aa"), at("bb"), at("cc")], master, noLog, {
    read,
    check: async ({ id }) => id !== "aa",
  });
  t.after(relays.stop);
  await settle();
  assert.deepEqual(relays.status(), [
    { id: "aa", up: false },
    { id: "bb", up: true },
    { id: "cc", up: true },
  ]);
  assert.deepEqual(relays.ice(true), [
    { urls: at("bb").urls, ...turnCredentials(relaySecret(master, "bb"), Date.now()) },
  ]);
  assert.deepEqual(relays.ice(false), [{ urls: ["stun:bb.test:3478"] }]);
  assert.equal(relays.up(), true);
});

test("offers only the first listed relay's STUN URLs, with no credentials, when none is up", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const relays = startRelays([at("aa"), at("bb")], master, noLog, {
    read,
    check: async () => false,
  });
  t.after(relays.stop);
  const stun = [{ urls: ["stun:aa.test:3478"] }];
  assert.deepEqual(relays.ice(true), stun);
  assert.equal(relays.up(), false);
  await settle();
  assert.deepEqual(relays.ice(true), stun);
  assert.deepEqual(relays.ice(false), stun);
  assert.equal(relays.up(), false);
  const none = startRelays([], master, noLog);
  t.after(none.stop);
  assert.deepEqual(none.ice(true), []);
  assert.equal(none.up(), false);
});

test("checks every interval, and a relay goes down after two failed checks in a row", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const outcomes = [true, false, false, true];
  const relays = startRelays([at("aa"), at("bb")], master, noLog, {
    read,
    check: async ({ id }) => id === "bb" || (outcomes.shift() ?? false),
    intervalMs: 1_000,
  });
  t.after(relays.stop);
  const offered: string[] = [];
  for (let round = 0; round < 4; round += 1) {
    if (round > 0) {
      t.mock.timers.tick(1_000);
    }
    await settle();
    offered.push(relays.ice(true)[0]?.urls[0] ?? "");
  }
  assert.deepEqual(outcomes, []);
  assert.deepEqual(offered, [
    "stun:aa.test:3478",
    "stun:aa.test:3478",
    "stun:bb.test:3478",
    "stun:aa.test:3478",
  ]);
});

test("a failed certificate read fails the check without an allocation", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const reads: (() => Promise<RelayCert | undefined>)[] = [
    read,
    async () => undefined,
    () => Promise.reject(new Error("rejected")),
    () => {
      throw new Error("thrown");
    },
    read,
  ];
  let allocations = 0;
  const relays = startRelays([at("aa")], master, noLog, {
    read: () => (reads.shift() ?? read)(),
    check: async () => {
      allocations += 1;
      return true;
    },
    intervalMs: 1_000,
  });
  t.after(relays.stop);
  const ups: boolean[] = [];
  for (let round = 0; round < 5; round += 1) {
    if (round > 0) {
      t.mock.timers.tick(1_000);
    }
    await settle();
    ups.push(relays.status()[0]?.up ?? true);
  }
  assert.deepEqual(ups, [true, true, false, false, true]);
  assert.equal(allocations, 2);
});

test("a failed read drops the kept key and a failed allocation keeps it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const reads: (KeyObject | undefined)[] = [publicKey, publicKey, undefined];
  const checks = [true, false, true];
  const relays = startRelays([at("aa")], master, noLog, {
    read: async () => {
      const key = reads.shift();
      return key && cert(key);
    },
    check: async () => checks.shift() ?? true,
    intervalMs: 1_000,
  });
  t.after(relays.stop);
  const statement = Buffer.from(`fidant-relay-key v1\naa\n${pem}`);
  const body = Buffer.from(`${sign("sha256", statement, privateKey).toString("base64")}\n${pem}`);
  const claims: unknown[] = [];
  for (let round = 0; round < 3; round += 1) {
    if (round > 0) {
      t.mock.timers.tick(1_000);
    }
    await settle();
    const answer = relays.claim("aa", body);
    claims.push(typeof answer === "string" ? "secret" : answer);
  }
  assert.deepEqual(claims, ["secret", "secret", 403]);
});

test("logs each change of a relay's kept key, and marks a key it kept before as returned", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const newKey = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey;
  const [ours, theirs, renewed] = [newKey(), newKey(), newKey()];
  const other = newKey();
  const reads = [ours, ours, undefined, ours, theirs, undefined, ours, ours, renewed, ours, theirs];
  const lines: unknown[] = [];
  let round = 0;
  const log: Logger = (event, fields) => {
    if (event === "relay-key") {
      lines.push([round, [event, fields]]);
    }
  };
  const relays = startRelays([at("aa"), at("bb")], master, log, {
    read: async ({ id }) => {
      const key = id === "aa" ? reads[round] : other;
      return key && cert(key);
    },
    check: async () => false,
    intervalMs: 1_000,
  });
  t.after(relays.stop);
  await settle();
  for (round = 1; round < reads.length; round += 1) {
    t.mock.timers.tick(1_000);
    await settle();
  }
  const sha256 = (key: KeyObject) =>
    createHash("sha256")
      .update(key.export({ type: "spki", format: "der" }))
      .digest("hex");
  const line = (relay: string, key: KeyObject) => ({ relay, keySha256: sha256(key) });
  assert.deepEqual(lines, [
    [0, ["relay-key", line("aa", ours)]],
    [0, ["relay-key", line("bb", other)]],
    [4, ["relay-key", line("aa", theirs)]],
    [6, ["relay-key", { ...line("aa", ours), returned: true }]],
    [8, ["relay-key", line("aa", renewed)]],
    [9, ["relay-key", { ...line("aa", ours), returned: true }]],
    [10, ["relay-key", { ...line("aa", theirs), returned: true }]],
  ]);
});

test("logs a relay certificate's whole days left at the start and when they change, and nothing for a failed read", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const reads = [15.5, 15.2, undefined, 15.1, 14.5, 13.5, undefined, 13.4, 89.5];
  const lines: unknown[] = [];
  let round = 0;
  const log: Logger = (event, fields) => {
    if (event === "relay-cert") {
      lines.push([round, fields]);
    }
  };
  const relays = startRelays([at("aa")], master, log, {
    read: async () => {
      const daysLeft = reads[round];
      return daysLeft === undefined ? undefined : cert(certKey, daysLeft);
    },
    check: async () => false,
    intervalMs: 1_000,
  });
  t.after(relays.stop);
  await settle();
  for (round = 1; round < reads.length; round += 1) {
    t.mock.timers.tick(1_000);
    await settle();
  }
  assert.deepEqual(lines, [
    [0, { relay: "aa", daysLeft: 15 }],
    [4, { relay: "aa", daysLeft: 14 }],
    [5, { relay: "aa", daysLeft: 13 }],
    [8, { relay: "aa", daysLeft: 89 }],
  ]);
});

test("a check that throws or rejects counts as a failure", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const checks: (() => Promise<boolean>)[] = [
    async () => true,
    () => {
      throw new Error("thrown");
    },
    () => Promise.reject(new Error("rejected")),
  ];
  const relays = startRelays([at("aa")], master, noLog, {
    read,
    check: () => (checks.shift() ?? (async () => true))(),
    intervalMs: 1_000,
  });
  t.after(relays.stop);
  const ups: boolean[] = [];
  for (let round = 0; round < 3; round += 1) {
    if (round > 0) {
      t.mock.timers.tick(1_000);
    }
    await settle();
    ups.push(relays.status()[0]?.up ?? true);
  }
  assert.deepEqual(ups, [true, true, false]);
});

test("skips a relay whose last check hasn't finished, and stop ends the checks", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const calls: Record<string, number> = { aa: 0, bb: 0 };
  let finish = () => {};
  const relays = startRelays([at("aa"), at("bb")], master, noLog, {
    read,
    check: ({ id }) => {
      calls[id] = (calls[id] ?? 0) + 1;
      return id === "aa"
        ? new Promise((done) => (finish = () => done(true)))
        : Promise.resolve(true);
    },
    intervalMs: 1_000,
  });
  t.after(relays.stop);
  for (let round = 0; round < 3; round += 1) {
    await settle();
    t.mock.timers.tick(1_000);
  }
  await settle();
  assert.deepEqual(calls, { aa: 1, bb: 4 });
  finish();
  await settle();
  t.mock.timers.tick(1_000);
  await settle();
  assert.deepEqual(calls, { aa: 2, bb: 5 });
  relays.stop();
  t.mock.timers.tick(5_000);
  await settle();
  assert.deepEqual(calls, { aa: 2, bb: 5 });
});
