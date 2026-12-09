import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { jwt, key, token } from "./fidant-agent.ts";

const script = fileURLToPath(new URL("./fidant-agent.ts", import.meta.url));
const wrapper = fileURLToPath(new URL("./bin/gh", import.meta.url));
const { privateKey: pem, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});
const minute = 60_000;

const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(GIT_|GH_|FIDANT_)/.test(name) && name !== "NETRC" && name !== "CLAUDE_ENV_FILE",
  ),
);

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});
const tmp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fidant-agent-")));
  dirs.push(dir);
  return dir;
};

// Holds a stub `security`, node and dirname, so no test reaches the real Keychain.
const tools = tmp();
writeFileSync(
  join(tools, "security"),
  `#!/bin/sh\n[ "$*" = "find-generic-password -s fidant-agent -a private-key -w" ] || exit 44\nprintf '%s\\n' '${Buffer.from(pem).toString("base64")}'\n`,
  { mode: 0o755 },
);
symlinkSync(process.execPath, join(tools, "node"));
symlinkSync(
  spawnSync("sh", ["-c", "command -v dirname"], { encoding: "utf8" }).stdout.trim(),
  join(tools, "dirname"),
);
const stubs = tmp();
writeFileSync(join(stubs, "gh"), '#!/bin/sh\n[ "$1" = fail ] && exit 3\necho "$GH_TOKEN $*"\n', {
  mode: 0o755,
});
process.env.PATH = tools;

const cacheIn = (home: string) => join(home, ".cache", "fidant-agent", "token.json");
function makeHome(kept?: string) {
  const home = tmp();
  mkdirSync(join(home, ".config", "fidant-agent"), { recursive: true });
  writeFileSync(join(home, ".config", "fidant-agent", "private-key.pem"), pem, { mode: 0o600 });
  if (kept) {
    mkdirSync(dirname(cacheIn(home)), { recursive: true });
    const expires_at = new Date(Date.now() + 60 * minute).toISOString();
    writeFileSync(cacheIn(home), JSON.stringify({ token: kept, expires_at }));
  }
  return home;
}
const run = (file: string, args: string[], home: string, input = "", path = tools) =>
  spawnSync(file, args, {
    env: { ...env, HOME: home, PATH: path },
    input,
    encoding: "utf8",
    timeout: 10_000,
  });
const decode = (part: string | undefined) =>
  JSON.parse(Buffer.from(part ?? "", "base64url").toString());

test("signs a JWT for the App that its public key verifies", () => {
  const [header, payload, signature] = jwt(pem, 1_765_000_000_900).split(".");
  assert.deepEqual(decode(header), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(decode(payload), {
    iat: 1_764_999_940,
    exp: 1_765_000_540,
    iss: "Iv23liDIvq7imIiooHW1",
  });
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      publicKey,
      Buffer.from(signature ?? "", "base64url"),
    ),
  );
});

test("reads the key from the Keychain on macOS and from its file elsewhere", () => {
  process.env.HOME = makeHome();
  assert.equal(key(), pem);
});

test("mints a token and keeps it until it has less than 30 minutes left", async (t) => {
  const home = makeHome();
  process.env.HOME = home;
  const now = Date.parse("2026-12-09T10:00:00Z");
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const expires_at = new Date(now + 60 * minute).toISOString();
    return Response.json({ token: `test-token-${calls.length}`, expires_at }, { status: 201 });
  });

  assert.equal(await token(now), "test-token-1");
  assert.equal(calls.length, 1);
  const { url, init } = calls[0] ?? assert.fail();
  assert.equal(url, "https://api.github.com/app/installations/190811021/access_tokens");
  assert.equal(init?.method, "POST");
  assert.deepEqual(JSON.parse(String(init?.body)), {
    repositories: ["fidant"],
    permissions: {
      actions: "write",
      checks: "read",
      contents: "write",
      metadata: "read",
      pull_requests: "write",
      statuses: "read",
      workflows: "write",
    },
  });
  const headers = new Headers(init?.headers);
  assert.equal(headers.get("authorization"), `Bearer ${jwt(pem, now)}`);
  assert.equal(headers.get("accept"), "application/vnd.github+json");
  assert.equal(headers.get("user-agent"), "fidant-agent");

  const dir = dirname(cacheIn(home));
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(dir), ["token.json"]);
  assert.equal(statSync(cacheIn(home)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(cacheIn(home), "utf8")).token, "test-token-1");

  assert.equal(await token(now + 29 * minute), "test-token-1");
  assert.equal(calls.length, 1);
  assert.equal(await token(now + 31 * minute), "test-token-2");
  assert.equal(calls.length, 2);
});

test("a refused mint names GitHub's status and message and keeps nothing", async (t) => {
  const home = makeHome();
  process.env.HOME = home;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ message: "A JSON web token could not be decoded" }, { status: 401 }),
  );
  await assert.rejects(token(), {
    message: /^GitHub gave no token \(401: A JSON web token could not be decoded\)\. Check /,
  });
  assert.equal(existsSync(join(home, ".cache")), false);
});

test("answers git with the kept token only for https://github.com", () => {
  const home = makeHome("test-token-kept");
  const get = (input: string) => {
    const { status, stdout, stderr } = run(process.execPath, [script, "get"], home, input);
    return { status, stdout, stderr };
  };
  assert.deepEqual(
    get(
      'capability[]=authtype\nprotocol=https\nhost=github.com\nwwwauth[]=Basic realm="GitHub"\n\n',
    ),
    { status: 0, stdout: "username=x-access-token\npassword=test-token-kept\n", stderr: "" },
  );
  for (const input of [
    "protocol=https\nhost=gitlab.com\n\n",
    "protocol=http\nhost=github.com\n\n",
  ]) {
    assert.deepEqual(get(input), { status: 0, stdout: "", stderr: "" }, input);
  }
});

test("erase drops the kept token, and store does nothing", () => {
  const home = makeHome("test-token-kept");
  const helper = (mode: string) => {
    const { status, stdout, stderr } = run(
      process.execPath,
      [script, mode],
      home,
      "protocol=https\nhost=github.com\nusername=x-access-token\npassword=test-token-kept\n\n",
    );
    return { status, stdout, stderr };
  };
  assert.deepEqual(helper("store"), { status: 0, stdout: "", stderr: "" });
  assert.equal(existsSync(cacheIn(home)), true);
  assert.deepEqual(helper("erase"), { status: 0, stdout: "", stderr: "" });
  assert.equal(existsSync(cacheIn(home)), false);
});

test("the gh wrapper runs gh with the App's token and passes on its exit status", () => {
  const home = makeHome("test-token-kept");
  const path = [dirname(wrapper), stubs, tools].join(delimiter);
  const view = run(wrapper, ["pr", "view", "1"], home, "", path);
  assert.deepEqual([view.status, view.stdout, view.stderr], [0, "test-token-kept pr view 1\n", ""]);
  assert.equal(run(wrapper, ["fail"], home, "", path).status, 3);
});

test("the gh wrapper says so when gh is not installed", () => {
  const home = makeHome("test-token-kept");
  const result = run(
    wrapper,
    ["pr", "view", "1"],
    home,
    "",
    [dirname(wrapper), tools].join(delimiter),
  );
  assert.deepEqual(
    [result.status, result.stdout, result.stderr],
    [1, "", "fidant-agent: gh is not installed\n"],
  );
});
