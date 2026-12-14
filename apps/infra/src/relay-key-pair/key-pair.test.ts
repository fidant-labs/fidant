import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { handle, type KeyPairDeps, type KeyPairEvent, sshRsa } from "./key-pair.mts";

const name = "fidant-relay-sto-key";

function notFound(): Error {
  return Object.assign(new Error("not found"), { name: "NotFoundException" });
}

function fakeLightsail(held: Record<string, string> = {}) {
  const keys = new Map(Object.entries(held));
  const calls: string[] = [];
  const imported: string[] = [];
  const responses: Record<string, unknown>[] = [];
  const deps: KeyPairDeps = {
    async getKeyPair(keyPairName) {
      calls.push(`get ${keyPairName}`);
      const fingerprint = keys.get(keyPairName);
      if (fingerprint === undefined) {
        throw notFound();
      }
      return { keyPair: { name: keyPairName, fingerprint } };
    },
    async importKeyPair(keyPairName, publicKeyBase64) {
      calls.push(`import ${keyPairName}`);
      imported.push(publicKeyBase64);
      keys.set(keyPairName, `fp-${imported.length}`);
      return {};
    },
    async deleteKeyPair(keyPairName) {
      calls.push(`delete ${keyPairName}`);
      if (!keys.delete(keyPairName)) {
        throw notFound();
      }
      return {};
    },
    async respond(url, body) {
      assert.equal(url, "https://response.example/put");
      responses.push(JSON.parse(body));
    },
  };
  return { deps, keys, calls, imported, responses };
}

const ids = {
  ResponseURL: "https://response.example/put",
  StackId: "stack",
  RequestId: "request",
  LogicalResourceId: "KeyPair",
};

function event(
  RequestType: KeyPairEvent["RequestType"],
  keyPairName: string,
  PhysicalResourceId?: string,
): KeyPairEvent {
  return {
    ...ids,
    RequestType,
    ResourceProperties: { KeyPairName: keyPairName },
    ...(PhysicalResourceId === undefined ? {} : { PhysicalResourceId }),
  };
}

function quiet(t: TestContext) {
  return (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) =>
    t.mock.method(console, method),
  );
}

function fields(blob: Buffer): Buffer[] {
  const out: Buffer[] = [];
  for (let at = 0; at < blob.length; ) {
    const length = blob.readUInt32BE(at);
    out.push(blob.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return out;
}

test("the public half encodes as ssh-keygen writes it, with a zero byte before a modulus whose top bit is set", () => {
  const jwk = {
    n: "4IwHX45IAU13F-HiXfifYcAFoqb_Y9rW-Jdp9lYJfy6ftcimtclUlw8AvHg0c7dlTSQP2MCe3bDIW7iNaCRyN1lpFszKNQg6mEZU4rp8vLAAsj5KdFs6hdXlex-AItY9_axibeyCJP0idtEUNRUTwJIbW4_sOA5CPZ2ISe1qep0",
    e: "AQAB",
  };
  assert.equal(
    sshRsa(jwk, "fidant-relay-x-key"),
    "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAgQDgjAdfjkgBTXcX4eJd+J9hwAWipv9j2tb4l2n2Vgl/Lp+1yKa1yVSXDwC8eDRzt2VNJA/YwJ7dsMhbuI1oJHI3WWkWzMo1CDqYRlTiuny8sACyPkp0WzqF1eV7H4Ai1j39rGJt7IIk/SJ20RQ1FRPAkhtbj+w4DkI9nYhJ7Wp6nQ== fidant-relay-x-key",
  );
});

test("a create imports a new 3072-bit RSA public half under the name and answers only the name and fingerprint", async (t) => {
  const loggers = quiet(t);
  const lightsail = fakeLightsail();
  assert.equal(await handle(event("Create", name), lightsail.deps), undefined);
  assert.deepEqual(lightsail.calls, [`get ${name}`, `import ${name}`, `get ${name}`]);
  const [key] = lightsail.imported;
  const [type, blob, comment, ...rest] = (key ?? "").split(" ");
  assert.deepEqual([type, comment, rest], ["ssh-rsa", name, []]);
  const [kind, e, n, ...more] = fields(Buffer.from(blob ?? "", "base64"));
  assert.equal(kind?.toString(), "ssh-rsa");
  assert.deepEqual(e, Buffer.from([1, 0, 1]));
  assert.equal(n?.length, 385);
  assert.equal(n?.[0], 0);
  assert.deepEqual(more, []);
  assert.deepEqual(lightsail.responses, [
    {
      Status: "SUCCESS",
      Reason: "",
      PhysicalResourceId: name,
      StackId: "stack",
      RequestId: "request",
      LogicalResourceId: "KeyPair",
      Data: { Fingerprint: "fp-1" },
    },
  ]);
  for (const logger of loggers) {
    assert.equal(logger.mock.callCount(), 0);
  }
});

test("each import is a new key", async () => {
  const lightsail = fakeLightsail();
  await handle(event("Create", name), lightsail.deps);
  await handle(event("Create", "fidant-relay-hel-key"), lightsail.deps);
  const [first, second] = lightsail.imported.map((key) => key.split(" ")[1]);
  assert.notEqual(first, second);
});

test("a create refuses a name Lightsail already holds, and the rollback's delete deletes nothing", async () => {
  const lightsail = fakeLightsail({ [name]: "theirs" });
  await handle(event("Create", name), lightsail.deps);
  assert.deepEqual(lightsail.imported, []);
  const [response] = lightsail.responses;
  assert.equal(response?.Status, "FAILED");
  assert.match(String(response?.Reason), /already holds a key pair named fidant-relay-sto-key/);
  assert.equal(response?.Data, undefined);
  const failedId = String(response?.PhysicalResourceId);
  assert.notEqual(failedId, name);
  await handle(event("Delete", name, failedId), lightsail.deps);
  assert.equal(lightsail.responses[1]?.Status, "SUCCESS");
  assert.equal(lightsail.responses[1]?.PhysicalResourceId, failedId);
  assert.deepEqual(lightsail.calls, [`get ${name}`]);
  assert.equal(lightsail.keys.get(name), "theirs");
});

test("a create whose import fails answers a physical ID that names no key pair", async () => {
  const lightsail = fakeLightsail();
  lightsail.deps.importKeyPair = async () => {
    throw new Error("import refused");
  };
  await handle(event("Create", name), lightsail.deps);
  const [response] = lightsail.responses;
  assert.equal(response?.Status, "FAILED");
  assert.equal(response?.Reason, "import refused");
  assert.notEqual(response?.PhysicalResourceId, name);
});

test("an update with the same name imports nothing and keeps the physical ID", async () => {
  const lightsail = fakeLightsail({ [name]: "fp-0" });
  await handle(event("Update", name, name), lightsail.deps);
  assert.deepEqual(lightsail.calls, [`get ${name}`]);
  assert.equal(lightsail.responses[0]?.Status, "SUCCESS");
  assert.equal(lightsail.responses[0]?.PhysicalResourceId, name);
  assert.deepEqual(lightsail.responses[0]?.Data, { Fingerprint: "fp-0" });
});

test("a new name gets a new key pair and physical ID, and the cleanup deletes the old one", async () => {
  const old = "fidant-relay-sto";
  const lightsail = fakeLightsail({ [old]: "fp-0" });
  await handle(event("Update", name, old), lightsail.deps);
  assert.deepEqual(lightsail.calls, [`get ${name}`, `import ${name}`, `get ${name}`]);
  assert.equal(lightsail.responses[0]?.Status, "SUCCESS");
  assert.equal(lightsail.responses[0]?.PhysicalResourceId, name);
  assert.deepEqual(lightsail.responses[0]?.Data, { Fingerprint: "fp-1" });
  await handle(event("Delete", old, old), lightsail.deps);
  assert.equal(lightsail.responses[1]?.Status, "SUCCESS");
  assert.deepEqual([...lightsail.keys.keys()], [name]);
});

test("a new name that Lightsail already holds is refused and keeps the old physical ID", async () => {
  const old = "fidant-relay-sto";
  const lightsail = fakeLightsail({ [old]: "fp-0", [name]: "theirs" });
  await handle(event("Update", name, old), lightsail.deps);
  assert.deepEqual(lightsail.imported, []);
  assert.equal(lightsail.responses[0]?.Status, "FAILED");
  assert.equal(lightsail.responses[0]?.PhysicalResourceId, old);
});

test("a delete deletes the key pair its physical ID names, and succeeds when it is already gone", async () => {
  const lightsail = fakeLightsail({ [name]: "fp-0" });
  await handle(event("Delete", name, name), lightsail.deps);
  await handle(event("Delete", name, name), lightsail.deps);
  assert.deepEqual(lightsail.calls, [`delete ${name}`, `delete ${name}`]);
  assert.deepEqual(
    lightsail.responses.map((response) => [response.Status, response.PhysicalResourceId]),
    [
      ["SUCCESS", name],
      ["SUCCESS", name],
    ],
  );
  assert.equal(lightsail.keys.size, 0);
});

test("a delete whose physical ID isn't the name deletes nothing", async () => {
  const lightsail = fakeLightsail({ [name]: "fp-0", other: "fp-9" });
  await handle(event("Delete", name, "other"), lightsail.deps);
  assert.deepEqual(lightsail.calls, []);
  assert.equal(lightsail.responses[0]?.Status, "SUCCESS");
  assert.equal(lightsail.keys.size, 2);
});

test("an import whose fingerprint can't be read fails with the name as physical ID, so the rollback deletes what it imported", async () => {
  const lightsail = fakeLightsail();
  const get = lightsail.deps.getKeyPair;
  lightsail.deps.getKeyPair = async (keyPairName) => {
    if (lightsail.imported.length > 0) {
      throw new Error("throttled");
    }
    return get(keyPairName);
  };
  await handle(event("Create", name), lightsail.deps);
  assert.equal(lightsail.responses[0]?.Status, "FAILED");
  assert.equal(lightsail.responses[0]?.PhysicalResourceId, name);
  await handle(event("Delete", name, name), lightsail.deps);
  assert.equal(lightsail.keys.size, 0);
});
