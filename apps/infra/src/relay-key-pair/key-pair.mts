import { generateKeyPairSync } from "node:crypto";

export type KeyPairEvent = {
  RequestType: "Create" | "Update" | "Delete";
  ResponseURL: string;
  StackId: string;
  RequestId: string;
  LogicalResourceId: string;
  PhysicalResourceId?: string;
  ResourceProperties: { KeyPairName: string };
};

export type KeyPairDeps = {
  getKeyPair(keyPairName: string): Promise<{ keyPair?: { fingerprint?: string } }>;
  importKeyPair(keyPairName: string, publicKeyBase64: string): Promise<unknown>;
  deleteKeyPair(keyPairName: string): Promise<unknown>;
  respond(url: string, body: string): Promise<void>;
};

function field(bytes: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function mpint(base64url: string): Buffer {
  const bytes = Buffer.from(base64url, "base64url");
  return (bytes[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.of(0), bytes]) : bytes;
}

export function sshRsa(jwk: { n: string; e: string }, comment: string): string {
  const blob = Buffer.concat([Buffer.from("ssh-rsa"), mpint(jwk.e), mpint(jwk.n)].map(field));
  return `ssh-rsa ${blob.toString("base64")} ${comment}`;
}

function newPublicHalf(comment: string): string {
  const { n, e } = generateKeyPairSync("rsa", { modulusLength: 3072 }).publicKey.export({
    format: "jwk",
  });
  return sshRsa({ n: n ?? "", e: e ?? "" }, comment);
}

function isNotFound(error: unknown): boolean {
  return (error as { name?: unknown } | undefined)?.name === "NotFoundException";
}

async function fingerprintOf(deps: KeyPairDeps, name: string): Promise<string | undefined> {
  try {
    return (await deps.getKeyPair(name)).keyPair?.fingerprint ?? "";
  } catch (error) {
    if (isNotFound(error)) {
      return undefined;
    }
    throw error;
  }
}

export async function handle(event: KeyPairEvent, deps: KeyPairDeps): Promise<void> {
  const name = event.ResourceProperties.KeyPairName;
  let physicalId = event.PhysicalResourceId ?? `not-imported-${event.RequestId}`;
  let fingerprint: string | undefined;
  let reason: string | undefined;
  try {
    if (event.RequestType === "Delete") {
      if (physicalId === name) {
        await deps.deleteKeyPair(name).catch((error) => {
          if (!isNotFound(error)) {
            throw error;
          }
        });
      }
    } else {
      if (physicalId !== name) {
        if ((await fingerprintOf(deps, name)) !== undefined) {
          throw new Error(
            `Lightsail already holds a key pair named ${name}, which this function didn't import.`,
          );
        }
        await deps.importKeyPair(name, newPublicHalf(name));
        physicalId = name;
      }
      fingerprint = await fingerprintOf(deps, name);
      if (fingerprint === undefined) {
        throw new Error(`Lightsail holds no key pair named ${name}.`);
      }
    }
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  await deps.respond(
    event.ResponseURL,
    JSON.stringify({
      Status: reason === undefined ? "SUCCESS" : "FAILED",
      Reason: reason ?? "",
      PhysicalResourceId: physicalId,
      StackId: event.StackId,
      RequestId: event.RequestId,
      LogicalResourceId: event.LogicalResourceId,
      ...(fingerprint === undefined ? {} : { Data: { Fingerprint: fingerprint } }),
    }),
  );
}
