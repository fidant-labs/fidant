import { createHash, createPublicKey, type KeyObject, randomBytes, verify } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  linkSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { type IceServer, parseIceServers } from "@fidant/protocol";
import { relaySecret, sealRelaySecret } from "./relay-secret.ts";
import type { Logger } from "./signaling.ts";
import { iceServersFor } from "./turn.ts";
import { type RelayCert, readCertKey, turnAllocates } from "./turn-check.ts";

export type Relay = {
  id: string;
  urls: string[];
  /** The relay's name, which its certificate must hold: the host of its first turn: UDP URL. */
  host: string;
  port: number;
  /** The port of its first turns: URL, where the check reads its certificate. */
  tlsPort: number;
};
export type RelayState = { up: boolean; failures: number };

const spkiPem = /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/;

/** Whether `pem` is an RSA key of 2048 to 4096 bits with public exponent 65537, in SPKI PEM. */
export function isRelayKey(pem: string): boolean {
  if (!spkiPem.test(pem)) {
    return false;
  }
  try {
    const key = createPublicKey(pem);
    const { modulusLength = 0, publicExponent } = key.asymmetricKeyDetails ?? {};
    return (
      key.asymmetricKeyType === "rsa" &&
      modulusLength >= 2048 &&
      modulusLength <= 4096 &&
      publicExponent === 65537n
    );
  } catch {
    return false;
  }
}

// Messages name a relay by its position only, so nothing read from the file reaches stderr.
function parseRelay(value: unknown, position: number): Relay {
  const relay = `Relay ${position} in the relay list`;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${relay} must be an object.`);
  }
  if (Object.keys(value).sort().join() !== "id,urls") {
    throw new Error(`${relay} must have id and urls and nothing else.`);
  }
  const { id, urls } = value as Record<string, unknown>;
  if (typeof id !== "string" || !/^[a-z][a-z0-9]{1,15}$/.test(id)) {
    throw new Error(
      `${relay} needs an id of 2 to 16 lowercase letters and digits, first a letter.`,
    );
  }
  if (!parseIceServers([{ urls, username: "", credential: "" }])) {
    throw new Error(`${relay} must have 1 to 4 turn:, turns: or stun: URLs.`);
  }
  const target = (urls as string[]).find(
    (url) => url.startsWith("turn:") && url.endsWith("?transport=udp"),
  );
  if (target === undefined) {
    throw new Error(`${relay} needs a turn:<host>:<port>?transport=udp URL to be checked.`);
  }
  if (target.startsWith("turn:[")) {
    throw new Error(`${relay} is checked over IPv4, so its first turn: UDP URL can't be IPv6.`);
  }
  const [, host = "", port = "0"] =
    /^turn:([a-z0-9.-]+):(\d{1,5})\?transport=udp$/i.exec(target) ?? [];
  if (!host || Number(port) < 1 || Number(port) > 65535) {
    throw new Error(`${relay} needs a host and a port in its first turn: UDP URL.`);
  }
  // A last label that starts with a letter: getaddrinfo reads 127.1 or 1.0x1 as an address.
  if (!/(^|\.)[a-z][a-z0-9-]*$/i.test(host)) {
    throw new Error(`${relay} needs a DNS name, not an address, in its first turn: UDP URL.`);
  }
  const tls = (urls as string[]).find((url) => url.startsWith("turns:")) ?? "";
  const [, tlsHost, tlsPort = "0"] =
    /^turns:([a-z0-9.-]+):(\d{1,5})\?transport=tcp$/i.exec(tls) ?? [];
  if (tlsHost !== host || Number(tlsPort) < 1 || Number(tlsPort) > 65535) {
    throw new Error(
      `${relay} needs its first turns: URL to be turns:<name>:<port>?transport=tcp, on the name of its first turn: UDP URL.`,
    );
  }
  return {
    id,
    urls: urls as string[],
    host,
    port: Number(port),
    tlsPort: Number(tlsPort),
  };
}

export function parseRelays(text: string): Relay[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("The relay list is not valid JSON.");
  }
  if (!Array.isArray(value)) {
    throw new Error("The relay list must be a JSON array.");
  }
  const relays = value.map((entry, index) => parseRelay(entry, index + 1));
  relays.forEach(({ id }, index) => {
    if (relays.findIndex((other) => other.id === id) !== index) {
      throw new Error(`Relay ${index + 1} in the relay list repeats an earlier id.`);
    }
  });
  return relays;
}

// RELAYS_FILE set but empty turns the list off.
export function relayConfig(
  env: Record<string, string | undefined>,
): { file: string; masterFile: string } | undefined {
  const file = env.RELAYS_FILE;
  if (!file) {
    return undefined;
  }
  if (!env.RELAY_MASTER_FILE) {
    throw new Error("Set RELAY_MASTER_FILE with RELAYS_FILE.");
  }
  return { file, masterFile: env.RELAY_MASTER_FILE };
}

function readMaster(file: string): string | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") {
      return undefined;
    }
    throw new Error(`Could not read the relay master file (${code}).`);
  }
  if (!/^[0-9a-f]{64}\n?$/.test(text)) {
    throw new Error("The relay master file must hold 64 lowercase hex characters.");
  }
  return text.slice(0, 64);
}

// Messages never carry the file's content; a hard link of a synced temp file keeps its name whole or absent.
export function readOrCreateMaster(
  file: string,
  write: typeof writeFileSync = writeFileSync,
): string {
  const existing = readMaster(file);
  if (existing !== undefined) {
    return existing;
  }
  const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  let created = false;
  try {
    const fd = openSync(temp, "wx", 0o600);
    created = true;
    try {
      write(fd, `${randomBytes(32).toString("hex")}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    linkSync(temp, file);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "EEXIST") {
      throw new Error(`Could not create the relay master file (${code}).`);
    }
  } finally {
    if (created) {
      try {
        unlinkSync(temp);
      } catch {}
    }
  }
  const master = readMaster(file);
  if (master === undefined) {
    throw new Error("Could not read the relay master file (ENOENT).");
  }
  return master;
}

export function nextState(state: RelayState, ok: boolean): RelayState {
  if (ok) {
    return { up: true, failures: 0 };
  }
  const failures = state.failures + 1;
  return { up: state.up && failures < 2, failures };
}

/** The relay list in use, or undefined when there is none or it is empty. */
export function loadRelays(
  env: Record<string, string | undefined>,
): { relays: Relay[]; masterFile: string } | undefined {
  const config = relayConfig(env);
  if (!config) {
    return undefined;
  }
  let text: string;
  try {
    text = readFileSync(config.file, "utf8");
  } catch (error) {
    throw new Error(`Could not read the relay list (${(error as NodeJS.ErrnoException).code}).`);
  }
  const relays = parseRelays(text);
  return relays.length > 0 ? { relays, masterFile: config.masterFile } : undefined;
}

export type Relays = ReturnType<typeof startRelays>;

const spkiSha256 = (key: KeyObject) =>
  createHash("sha256")
    .update(key.export({ type: "spki", format: "der" }))
    .digest("hex");

/**
 * Checks each relay now and every `intervalMs`, and offers the first one up in list order. A check
 * reads the relay's certificate key and keeps it, then allocates; a failed read fails the check. A
 * kept key that differs from the last one kept is logged (docs/decisions/0163-certificate-transparency-for-relay-names.md),
 * and so are the certificate's whole days left when they change (docs/decisions/0182-warn-before-a-relay-certificate-expires.md).
 */
export function startRelays(
  relays: Relay[],
  master: string,
  log: Logger,
  {
    read = (relay: Relay) => readCertKey(relay.host, relay.tlsPort),
    check = (relay: Relay) => turnAllocates(relay.host, relay.port, relaySecret(master, relay.id)),
    intervalMs = 60_000,
  }: {
    read?: (relay: Relay) => Promise<RelayCert | undefined>;
    check?: (relay: Relay) => Promise<boolean>;
    intervalMs?: number;
  } = {},
) {
  const down: RelayState = { up: false, failures: 0 };
  const entries = relays.map((relay) => ({
    relay,
    ice: { urls: relay.urls, secret: relaySecret(master, relay.id) },
    certKey: undefined as KeyObject | undefined,
    /** The SHA-256 of each key kept since the start, the last one kept last. */
    keptKeys: [] as string[],
    daysLeft: undefined as number | undefined,
    state: down,
    checking: false,
  }));
  const logChange = (entry: (typeof entries)[number], key: KeyObject) => {
    const keySha256 = spkiSha256(key);
    if (keySha256 === entry.keptKeys.at(-1)) {
      return;
    }
    const earlier = entry.keptKeys.filter((kept) => kept !== keySha256);
    const returned = earlier.length < entry.keptKeys.length;
    entry.keptKeys = [...earlier, keySha256];
    log("relay-key", { relay: entry.relay.id, keySha256, ...(returned && { returned }) });
  };
  const logDaysLeft = (entry: (typeof entries)[number], validTo: Date) => {
    const daysLeft = Math.floor((validTo.getTime() - Date.now()) / 86_400_000);
    if (daysLeft !== entry.daysLeft) {
      entry.daysLeft = daysLeft;
      log("relay-cert", { relay: entry.relay.id, daysLeft });
    }
  };
  const checkAll = () => {
    for (const entry of entries) {
      if (entry.checking) {
        continue;
      }
      entry.checking = true;
      // The key stays kept when the allocation fails: a new box has a certificate before a secret.
      void Promise.resolve()
        .then(() => read(entry.relay))
        .catch(() => undefined)
        .then((cert) => {
          entry.certKey = cert?.publicKey;
          if (cert === undefined) {
            return false;
          }
          logChange(entry, cert.publicKey);
          logDaysLeft(entry, cert.validToDate);
          return check(entry.relay);
        })
        .catch(() => false)
        .then((ok) => {
          entry.state = nextState(entry.state, ok);
          entry.checking = false;
        });
    }
  };
  checkAll();
  const timer = setInterval(checkAll, intervalMs).unref();
  return {
    /** The first relay up, or STUN only from the first relay listed when none is. */
    ice(turn: boolean): IceServer[] {
      const up = entries.find((entry) => entry.state.up);
      return iceServersFor((up ?? entries[0])?.ice, Date.now(), turn && up !== undefined);
    },
    /** Whether some relay is up. Mints no credential. */
    up: () => entries.some((entry) => entry.state.up),
    status: () => entries.map(({ relay, state }) => ({ id: relay.id, up: state.up })),
    listed: (id: string) => entries.some((entry) => entry.relay.id === id),
    /**
     * The answer to a POST body for relay `id` (docs/decisions/0139-relay-proves-its-name.md): 400,
     * 403, or the relay's secret sealed to the posted key. Throws when verifying or sealing fails.
     */
    claim(id: string, body: Buffer): 400 | 403 | string {
      const [, signature = "", pem = ""] =
        /^([A-Za-z0-9+/]+={0,2})\n(.*)$/s.exec(body.toString("latin1")) ?? [];
      if (signature.length % 4 !== 0 || !isRelayKey(pem)) {
        return 400;
      }
      const entry = entries.find((candidate) => candidate.relay.id === id);
      if (entry?.certKey === undefined) {
        return 403;
      }
      const statement = Buffer.from(`fidant-relay-key v1\n${id}\n${pem}`);
      if (!verify("sha256", statement, entry.certKey, Buffer.from(signature, "base64"))) {
        return 403;
      }
      return sealRelaySecret(pem, entry.ice.secret);
    },
    stop: () => clearInterval(timer),
  };
}
