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
  `#!/bin/sh
case "$*" in
"find-generic-password -s fidant-agent -a private-key") [ -f "$HOME/.config/fidant-agent/private-key.pem" ] ;;
"find-generic-password -s fidant-agent -a private-key -w") [ -f "$HOME/.config/fidant-agent/private-key.pem" ] && printf '%s\\n' '${Buffer.from(pem).toString("base64")}' ;;
*) exit 44 ;;
esac
`,
  { mode: 0o755 },
);
symlinkSync(process.execPath, join(tools, "node"));
const which = (name: string) =>
  spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();
symlinkSync(which("dirname"), join(tools, "dirname"));
const shell = tmp();
for (const name of ["git", "bash"]) {
  symlinkSync(which(name), join(shell, name));
}
const stubs = tmp();
writeFileSync(
  join(stubs, "gh"),
  `#!/bin/sh
[ "$1" = fail ] && exit 3
[ "$*" = "config get user -h github.com" ] && { [ -n "$STUB_LOGIN" ] && echo "$STUB_LOGIN"; exit; }
echo "$GH_TOKEN $*"
`,
  { mode: 0o755 },
);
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

test("the gh wrapper keeps working when a second checkout's wrapper is on PATH", () => {
  const home = makeHome("test-token-kept");
  const other = join(tmp(), ".claude", "scripts");
  mkdirSync(join(other, "bin"), { recursive: true });
  symlinkSync(script, join(other, "fidant-agent.ts"));
  symlinkSync(wrapper, join(other, "bin", "gh"));
  const path = [join(other, "bin"), dirname(wrapper), stubs, tools].join(delimiter);
  const view = run(wrapper, ["pr", "view", "1"], home, "", path);
  assert.deepEqual([view.status, view.stdout, view.stderr], [0, "test-token-kept pr view 1\n", ""]);
});

test("the gh wrapper ignores a decoy GH_TOKEN in its environment", () => {
  const home = makeHome("test-token-kept");
  const path = [dirname(wrapper), stubs, tools].join(delimiter);
  const result = spawnSync(wrapper, ["pr"], {
    env: { ...env, HOME: home, PATH: path, GH_TOKEN: "decoy" },
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.equal(result.stdout, "test-token-kept pr\n");
});

test("the gh wrapper refuses to start itself again", () => {
  const home = makeHome("test-token-kept");
  const result = spawnSync(wrapper, [], {
    env: {
      ...env,
      HOME: home,
      PATH: [dirname(wrapper), stubs, tools].join(delimiter),
      FIDANT_AGENT_GH: "1",
    },
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.deepEqual(
    [result.status, result.stdout, result.stderr],
    [1, "", "fidant-agent: found no gh on PATH but its wrapper\n"],
  );
});

test("with no kept token and no key, the wrapper and get fail closed", () => {
  const home = makeHome();
  rmSync(join(home, ".config", "fidant-agent", "private-key.pem"));
  const marker = join(home, "gh-ran");
  const mine = tmp();
  writeFileSync(join(mine, "gh"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  const result = run(wrapper, ["pr"], home, "", [dirname(wrapper), mine, tools].join(delimiter));
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(
    result.stderr,
    /^fidant-agent: could not read the App's key \(docs\/runbooks\/agent-app\.md\): /,
  );
  assert.equal(existsSync(marker), false);
  const get = run(process.execPath, [script, "get"], home, "protocol=https\nhost=github.com\n\n");
  assert.equal(get.status, 1);
  assert.equal(get.stdout, "");
});

test("a mint that cannot reach GitHub says so", async (t) => {
  process.env.HOME = makeHome();
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(token(), { message: "could not reach GitHub: fetch failed" });
});

const prefilled = "export X=1";
const bot = "fidant-agent[bot] <366906199+fidant-agent[bot]@users.noreply.github.com>";
function laptop() {
  const home = makeHome("test-token-kept");
  const repo = tmp();
  const gitconfig = join(home, "gitconfig");
  writeFileSync(
    gitconfig,
    `[credential]
\thelper = "!echo username=maintainer; echo password=maintainer"
[credential "https://github.com"]
\thelper = "!echo username=m2; echo password=m2"
[core]
\taskPass = /bin/echo
[commit]
\tgpgSign = true
[author]
\tname = Maintainer
\temail = maint@example.com
[committer]
\tname = Maintainer
\temail = maint@example.com
`,
  );
  const envFile = join(home, "claude-env");
  writeFileSync(envFile, prefilled);
  const vars: NodeJS.ProcessEnv = {
    ...env,
    HOME: home,
    PATH: [stubs, tools, shell].join(delimiter),
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: "1",
    CLAUDE_ENV_FILE: envFile,
    CLAUDE_PROJECT_DIR: repo,
    STUB_LOGIN: "tester",
    GIT_AUTHOR_EMAIL: "maint@example.com",
  };
  const git = (...args: string[]) => {
    const result = spawnSync("git", ["-C", repo, ...args], { env: vars, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:fidant-labs/fidant.git");
  return { home, repo, envFile, vars, git };
}
const session = (vars: NodeJS.ProcessEnv) =>
  spawnSync(process.execPath, [script, "session"], {
    env: vars,
    encoding: "utf8",
    timeout: 10_000,
  });
const refused = (reason: string) =>
  `This session acts on GitHub as its maintainer, not as fidant-agent[bot]: ${reason}.\n`;

test("a session on a laptop with a key acts as the App in git and gh", () => {
  const { repo, vars } = laptop();
  const set = session(vars);
  assert.deepEqual(
    [set.status, set.stdout, set.stderr],
    [
      0,
      'This session acts on GitHub as fidant-agent[bot] (0088). Put the line "Session: tester" in the body of each pull request it opens.\n',
      "",
    ],
  );
  const sourced = (command: string) => {
    const { status, stdout, stderr } = spawnSync(
      "bash",
      ["-c", `. "$CLAUDE_ENV_FILE"; ${command}`],
      { cwd: repo, env: { ...vars, SSH_ASKPASS: "/bin/echo" }, encoding: "utf8", timeout: 10_000 },
    );
    return { status, stdout, stderr };
  };
  assert.equal(sourced('echo "$X"').stdout, "1\n");
  assert.equal(
    sourced(
      "git remote get-url --push origin; git ls-remote --get-url ssh://git@github.com/fidant-labs/fidant.git",
    ).stdout,
    "https://github.com/fidant-labs/fidant.git\n".repeat(2),
  );
  assert.equal(sourced("command -v gh").stdout, `${wrapper}\n`);
  assert.equal(
    sourced('echo "$GH_TOKEN $FIDANT_MAINTAINER"').stdout,
    "use-the-gh-wrapper-in-.claude/scripts/bin tester\n",
  );
  assert.deepEqual(
    sourced("git commit -q --allow-empty -m x && git log -1 --format='%an <%ae>|%cn <%ce>'"),
    {
      status: 0,
      stdout: `${bot}|${bot}\n`,
      stderr: "",
    },
  );
  assert.deepEqual(
    sourced("printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill"),
    {
      status: 0,
      stdout:
        "protocol=https\nhost=github.com\nusername=x-access-token\npassword=test-token-kept\n",
      stderr: "",
    },
  );
  const other = sourced("printf 'protocol=https\\nhost=example.com\\n\\n' | git credential fill");
  assert.deepEqual([other.status, other.stdout], [128, ""]);
  assert.match(other.stderr, /terminal prompts disabled/);
  for (const command of [
    "git ls-remote ssh://git@example.invalid/x",
    "git -c url.git@github.com:.pushInsteadOf=https://github.com/ push --no-verify --dry-run https://github.com/x/y HEAD:refs/heads/z",
  ]) {
    const result = sourced(command);
    assert.notEqual(result.status, 0, command);
    assert.match(result.stderr, /transport 'ssh' not allowed/, command);
  }
});

for (const [when, reason, change] of [
  [
    "Claude Code gives no CLAUDE_ENV_FILE",
    "Claude Code gave the hook no CLAUDE_ENV_FILE",
    ({ vars }) => delete vars.CLAUDE_ENV_FILE,
  ],
  [
    "the laptop holds no key",
    "this laptop holds no key of the App",
    ({ home }) => rmSync(join(home, ".config", "fidant-agent", "private-key.pem")),
  ],
  [
    "the home directory holds a .netrc",
    "the home directory holds a .netrc",
    ({ home }) => writeFileSync(join(home, ".netrc"), ""),
  ],
  ["NETRC is set, even empty", "NETRC is set", ({ vars }) => (vars.NETRC = "")],
  [
    "the git config sets an http.extraHeader",
    "the git config sets an http.extraHeader",
    ({ git }) => git("config", "http.extraHeader", "Authorization: x"),
  ],
  [
    "the git config sets an http.<url>.extraHeader",
    "the git config sets an http.extraHeader",
    ({ git }) => git("config", "http.https://github.com/.extraHeader", "Authorization: x"),
  ],
  [
    "a rewrite in the git config carries a login",
    "a URL in the git config carries a login",
    ({ git }) => git("config", "url.https://u:p@github.com/.insteadOf", "https://github.com/"),
  ],
  [
    "a remote in the git config carries a login",
    "a URL in the git config carries a login",
    ({ git }) => git("config", "remote.origin.pushurl", "https://u:p@github.com/x/y"),
  ],
  [
    "gh fails to name its login",
    "gh is signed in to no account on github.com",
    ({ vars }) => delete vars.STUB_LOGIN,
  ],
  [
    "gh names an empty login",
    "gh is signed in to no account on github.com",
    ({ vars }) => (vars.STUB_LOGIN = " "),
  ],
] as [string, string, (machine: ReturnType<typeof laptop>) => unknown][]) {
  test(`a session acts as its maintainer when ${when}`, () => {
    const machine = laptop();
    change(machine);
    const result = session(machine.vars);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, refused(reason), ""]);
    assert.equal(readFileSync(machine.envFile, "utf8"), prefilled);
  });
}

test("a session acts as its maintainer and says why when a check fails", () => {
  const machine = laptop();
  machine.vars.CLAUDE_PROJECT_DIR = join(machine.repo, "missing");
  const result = session(machine.vars);
  assert.equal(result.status, 0);
  assert.match(
    result.stdout,
    /^This session acts on GitHub as its maintainer, .*: Command failed: git -C /,
  );
  assert.equal(readFileSync(machine.envFile, "utf8"), prefilled);
});

test("registers the session set-up as a SessionStart hook with no matcher", () => {
  const settings = JSON.parse(
    readFileSync(fileURLToPath(new URL("../settings.json", import.meta.url)), "utf8"),
  );
  const entries = settings.hooks.SessionStart.filter(
    (entry: { matcher?: string; hooks: { command: string }[] }) =>
      entry.matcher === undefined &&
      entry.hooks.some(
        (hook) =>
          hook.command === 'node "$CLAUDE_PROJECT_DIR/.claude/scripts/fidant-agent.ts" session',
      ),
  );
  assert.equal(entries.length, 1);
});
