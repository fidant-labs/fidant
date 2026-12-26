import {
  createHash,
  generateKeyPair,
  type KeyObject,
  randomBytes,
  sign,
  X509Certificate,
} from "node:crypto";
import { promisify } from "node:util";

/** In every certificate and under every signature the simulator makes. */
export const mark = "Fidant BankID simulator (NOT BankID)";

/** BankID's policy for a test Mobile BankID. Production policies start with 1.2.752.78.1. */
const testPolicy = "1.2.3.4.25";
const dayMs = 24 * 60 * 60 * 1000;

export interface Identity {
  personalNumber: string;
  givenName: string;
  surname: string;
}

/**
 * Invented names on numbers from the list Skatteverket publishes for testing
 * (https://skatteverket.entryscape.net/rowstore/dataset/b4de7df7-63c0-4e7e-bb59-1f156a591763).
 */
export const testIdentities: readonly Identity[] = [
  { personalNumber: "200001012384", givenName: "Åsa", surname: "Testberg" },
  { personalNumber: "197901202395", givenName: "Björn", surname: "Testlund" },
  { personalNumber: "198501202389", givenName: "Cecilia", surname: "Testdal" },
];

/** An identity with a BankID: its key, its certificate and the device it is on. */
export interface Holder extends Identity {
  key: KeyObject;
  cert: X509Certificate;
  uhi: string;
}

export interface Pki {
  root: X509Certificate;
  /** The certificates between a user's and the root, the user's issuer first. */
  intermediates: X509Certificate[];
  holders: Holder[];
  /** The OCSP response BankID returns with a signature, its nonce made from it. */
  ocspResponse(holder: Holder, signature: string): Buffer;
}

/** Makes new keys and certificates, kept only in memory. */
export async function createPki(identities = testIdentities): Promise<Pki> {
  const newKeys = () => promisify(generateKeyPair)("rsa", { modulusLength: 2048 });
  const [rootKeys, bankKeys, issuerKeys, responderKeys, ...userKeys] = await Promise.all([
    newKeys(),
    newKeys(),
    newKeys(),
    newKeys(),
    ...identities.map(newKeys),
  ]);
  const now = Date.now();
  const authority = (cn: string): Name => [
    ["C", "SE"],
    ["O", mark],
    ["CN", cn],
  ];
  const rootName = authority("Simulated root CA");
  const bankName = authority("Simulated bank CA");
  const issuerName = authority("Simulated bank customer CA");
  const ca = { usage: "keyCertSign", days: 3650, now } as const;
  const root = certificate({
    ...ca,
    subject: rootName,
    subjectKey: rootKeys.publicKey,
    issuer: rootName,
    issuerKeys: rootKeys,
  });
  const bank = certificate({
    ...ca,
    subject: bankName,
    subjectKey: bankKeys.publicKey,
    issuer: rootName,
    issuerKeys: rootKeys,
  });
  const issuer = certificate({
    ...ca,
    subject: issuerName,
    subjectKey: issuerKeys.publicKey,
    issuer: bankName,
    issuerKeys: bankKeys,
  });
  const responder = certificate({
    usage: "ocspSigning",
    days: 30,
    now,
    subject: authority("Simulated OCSP responder"),
    subjectKey: responderKeys.publicKey,
    issuer: issuerName,
    issuerKeys,
  });
  const holders = identities.map((identity, i): Holder => {
    const { publicKey, privateKey } = userKeys[i] as KeyPair;
    const fullName = `${identity.givenName} ${identity.surname}`;
    const cert = certificate({
      usage: "digitalSignature",
      days: 730,
      now,
      subject: [
        ["C", "SE"],
        ["O", mark],
        ["SN", identity.surname],
        ["GN", identity.givenName],
        ["serialNumber", identity.personalNumber],
        ["name", `${fullName} - ${mark}`],
        ["CN", fullName],
      ],
      subjectKey: publicKey,
      issuer: issuerName,
      issuerKeys,
    });
    return { ...identity, key: privateKey, cert, uhi: randomBytes(20).toString("base64") };
  });

  return {
    root,
    intermediates: [issuer, bank],
    holders,
    ocspResponse: (holder, signature) => {
      const at = generalizedTime(Date.now());
      const nonce = Buffer.concat([sha1(signature), randomBytes(12)]);
      const data = seq(
        tlv(0xa2, tlv(0x04, sha1(keyBits(responderKeys.publicKey)))),
        at,
        seq(
          seq(
            seq(
              seq(oid("1.3.14.3.2.26"), asn1Null),
              tlv(0x04, sha1(nameDer(issuerName))),
              tlv(0x04, sha1(keyBits(issuerKeys.publicKey))),
              tlv(0x02, Buffer.from(holder.cert.serialNumber, "hex")),
            ),
            tlv(0x80),
            at,
          ),
        ),
        tlv(0xa1, seq(seq(oid("1.3.6.1.5.5.7.48.1.2"), tlv(0x04, tlv(0x04, nonce))))),
      );
      const basic = seq(
        data,
        rsaSha256,
        bits(sign("sha256", data, responderKeys.privateKey)),
        tlv(0xa0, seq(responder.raw)),
      );
      return seq(
        tlv(0x0a, Buffer.from([0])),
        tlv(0xa0, seq(oid("1.3.6.1.5.5.7.48.1.1"), tlv(0x04, basic))),
      );
    },
  };
}

type KeyPair = { publicKey: KeyObject; privateKey: KeyObject };
type Name = [keyof typeof nameOids, string][];

const nameOids = {
  CN: "2.5.4.3",
  SN: "2.5.4.4",
  serialNumber: "2.5.4.5",
  C: "2.5.4.6",
  O: "2.5.4.10",
  name: "2.5.4.41",
  GN: "2.5.4.42",
};

function certificate(options: {
  subject: Name;
  subjectKey: KeyObject;
  issuer: Name;
  issuerKeys: KeyPair;
  usage: "keyCertSign" | "digitalSignature" | "ocspSigning";
  days: number;
  now: number;
}): X509Certificate {
  const { usage, issuerKeys, now } = options;
  const serial = randomBytes(8);
  // DER: positive, and no leading zero byte that a shorter form could drop.
  serial.writeUInt8(((serial[0] as number) & 0x3f) | 0x40);
  const isCa = usage === "keyCertSign";
  const extensions = seq(
    ...(isCa ? [extension("2.5.29.19", seq(tlv(0x01, Buffer.from([0xff]))), true)] : []),
    // keyUsage: keyCertSign and cRLSign (bits 5 and 6), else digitalSignature (bit 0).
    extension("2.5.29.15", tlv(0x03, Buffer.from(isCa ? [1, 0x06] : [7, 0x80])), true),
    ...(usage === "ocspSigning"
      ? [
          extension("2.5.29.37", seq(oid("1.3.6.1.5.5.7.3.9"))),
          extension("1.3.6.1.5.5.7.48.1.5", asn1Null),
        ]
      : [extension("2.5.29.32", seq(seq(oid(testPolicy))))]),
    extension("2.5.29.14", tlv(0x04, sha1(keyBits(options.subjectKey)))),
    extension("2.5.29.35", seq(tlv(0x80, sha1(keyBits(issuerKeys.publicKey))))),
  );
  const body = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, serial),
    rsaSha256,
    nameDer(options.issuer),
    seq(utcTime(now - dayMs), utcTime(now + options.days * dayMs)),
    nameDer(options.subject),
    options.subjectKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, extensions),
  );
  return new X509Certificate(
    seq(body, rsaSha256, bits(sign("sha256", body, issuerKeys.privateKey))),
  );
}

function tlv(tag: number, ...content: Buffer[]): Buffer {
  const body = Buffer.concat(content);
  const hex = body.length.toString(16);
  const length = Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex");
  const head = body.length < 0x80 ? [tag] : [tag, 0x80 | length.length];
  return Buffer.concat([Buffer.from(head), length, body]);
}

function oid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split(".").map(Number);
  const bytes = [first * 40 + second, ...rest].flatMap((part) => {
    const groups = [part & 0x7f];
    for (let left = part >> 7; left > 0; left >>= 7) {
      groups.unshift((left & 0x7f) | 0x80);
    }
    return groups;
  });
  return tlv(0x06, Buffer.from(bytes));
}

const seq = (...content: Buffer[]) => tlv(0x30, ...content);
const bits = (content: Buffer) => tlv(0x03, Buffer.from([0]), content);
const asn1Null = tlv(0x05);
const rsaSha256 = seq(oid("1.2.840.113549.1.1.11"), asn1Null);
const sha1 = (data: Buffer | string) => createHash("sha1").update(data).digest();
/** An RSA key as the BIT STRING of its SubjectPublicKeyInfo holds it. */
const keyBits = (key: KeyObject) => key.export({ type: "pkcs1", format: "der" });

const extension = (id: string, value: Buffer, critical = false) =>
  seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value));

const nameDer = (name: Name) =>
  seq(
    ...name.map(([type, value]) => {
      const printable = type === "C" || type === "serialNumber";
      return tlv(0x31, seq(oid(nameOids[type]), tlv(printable ? 0x13 : 0x0c, Buffer.from(value))));
    }),
  );

const digits = (ms: number) => `${new Date(ms).toISOString().slice(0, 19).replace(/\D/g, "")}Z`;
const utcTime = (ms: number) => tlv(0x17, Buffer.from(digits(ms).slice(2)));
const generalizedTime = (ms: number) => tlv(0x18, Buffer.from(digits(ms)));
