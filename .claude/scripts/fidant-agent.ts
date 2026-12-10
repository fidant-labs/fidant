import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID, sign } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

const CLIENT_ID = "Iv23liDIvq7imIiooHW1";
const INSTALLATION_ID = "190811021";
const PERMISSIONS = {
  actions: "write",
  checks: "read",
  contents: "write",
  metadata: "read",
  pull_requests: "write",
  statuses: "read",
  workflows: "write",
};

const bin = join(import.meta.dirname, "bin");
const KEYCHAIN = ["find-generic-password", "-s", "fidant-agent", "-a", "private-key"];
const keyFile = () => join(homedir(), ".config", "fidant-agent", "private-key.pem");
const BOT_NAME = "fidant-agent[bot]";
const BOT_EMAIL = "366906199+fidant-agent[bot]@users.noreply.github.com";
const cache = () => join(homedir(), ".cache", "fidant-agent", "token.json");
const base64url = (text: string) => Buffer.from(text).toString("base64url");
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function jwt(pem: string, now: number): string {
  const s = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: s - 60, exp: s + 540, iss: CLIENT_ID }));
  const body = `${header}.${payload}`;
  return `${body}.${sign("sha256", Buffer.from(body), pem).toString("base64url")}`;
}

export function key(): string {
  if (process.platform === "darwin") {
    const stored = execFileSync("security", [...KEYCHAIN, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return Buffer.from(stored, "base64").toString("utf8");
  }
  return readFileSync(keyFile(), "utf8");
}

export async function token(now = Date.now()): Promise<string> {
  const file = cache();
  try {
    const kept = JSON.parse(readFileSync(file, "utf8"));
    if (typeof kept.token === "string" && Date.parse(kept.expires_at) - now >= 30 * 60_000) {
      return kept.token;
    }
  } catch {}
  let signed: string;
  try {
    signed = jwt(key(), now);
  } catch (error) {
    throw new Error(`could not read the App's key (docs/runbooks/agent-app.md): ${message(error)}`);
  }
  const response = await fetch(
    `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${signed}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "fidant-agent",
      },
      body: JSON.stringify({ repositories: ["fidant"], permissions: PERMISSIONS }),
    },
  ).catch((error) => {
    throw new Error(`could not reach GitHub: ${message(error)}`);
  });
  const answer = (await response.json().catch(() => ({}))) as {
    token?: unknown;
    expires_at?: unknown;
    message?: unknown;
  };
  if (!response.ok || typeof answer.token !== "string") {
    throw new Error(
      `GitHub gave no token (${response.status}: ${answer.message ?? response.statusText}). Check the App's key (docs/runbooks/agent-app.md), the clock, and that the installation isn't suspended.`,
    );
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const fresh = `${file}.${randomUUID()}`;
  writeFileSync(fresh, JSON.stringify({ token: answer.token, expires_at: answer.expires_at }), {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(fresh, file);
  return answer.token;
}

function session(env: NodeJS.ProcessEnv): string {
  const refuse = (reason: string) =>
    `This session acts on GitHub as its maintainer, not as fidant-agent[bot]: ${reason}.`;
  try {
    const file = env.CLAUDE_ENV_FILE;
    if (!file) {
      return refuse("Claude Code gave the hook no CLAUDE_ENV_FILE");
    }
    const keyed =
      process.platform === "darwin"
        ? spawnSync("security", KEYCHAIN, { stdio: "ignore" }).status === 0
        : existsSync(keyFile());
    if (!keyed) {
      return refuse("this laptop holds no key of the App");
    }
    if (existsSync(join(homedir(), ".netrc"))) {
      return refuse("the home directory holds a .netrc");
    }
    if (env.NETRC !== undefined) {
      return refuse("NETRC is set");
    }
    const config = execFileSync(
      "git",
      ["-C", env.CLAUDE_PROJECT_DIR ?? process.cwd(), "config", "--list", "-z"],
      { encoding: "utf8", stdio: "pipe" },
    );
    for (const entry of config.split("\0")) {
      if (/^http\.(.+\.)?extraheader(\n|$)/.test(entry)) {
        return refuse("the git config sets an http.extraHeader");
      }
      if (/https?:\/\/[^/@\s]*@/i.test(entry)) {
        return refuse("a URL in the git config carries a login");
      }
    }
    const gh = spawnSync("gh", ["config", "get", "user", "-h", "github.com"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const login = gh.status === 0 ? gh.stdout.trim() : "";
    if (!login) {
      return refuse("gh is signed in to no account on github.com");
    }
    const settings: [string, string][] = [
      ["credential.helper", ""],
      ["credential.helper", `!node ${quote(import.meta.filename)}`],
      ["url.https://github.com/.insteadOf", "git@github.com:"],
      ["url.https://github.com/.insteadOf", "ssh://git@github.com/"],
      ["user.name", BOT_NAME],
      ["user.email", BOT_EMAIL],
      ["commit.gpgSign", "false"],
    ];
    const exports = {
      GIT_CONFIG_COUNT: String(settings.length),
      ...Object.fromEntries(
        settings.flatMap(([name, value], n) => [
          [`GIT_CONFIG_KEY_${n}`, name],
          [`GIT_CONFIG_VALUE_${n}`, value],
        ]),
      ),
      GIT_AUTHOR_NAME: BOT_NAME,
      GIT_AUTHOR_EMAIL: BOT_EMAIL,
      GIT_COMMITTER_NAME: BOT_NAME,
      GIT_COMMITTER_EMAIL: BOT_EMAIL,
      GIT_ALLOW_PROTOCOL: "https:file",
      GIT_ASKPASS: "false",
      GIT_TERMINAL_PROMPT: "0",
      GH_TOKEN: "use-the-gh-wrapper-in-.claude/scripts/bin",
      FIDANT_MAINTAINER: login,
    };
    const lines = Object.entries(exports).map(
      ([name, value]) => `export ${name}=${quote(value)}\n`,
    );
    appendFileSync(file, `\n${lines.join("")}export PATH=${quote(bin)}:"$PATH"\n`);
    return `This session acts on GitHub as fidant-agent[bot] (0088). Put the line "Session: ${login}" in the body of each pull request it opens.`;
  } catch (error) {
    return refuse(message(error));
  }
}

if (import.meta.main) {
  const [mode, ...args] = process.argv.slice(2);
  try {
    if (mode === "get") {
      const asked = readFileSync(0, "utf8").split("\n");
      if (asked.includes("protocol=https") && asked.includes("host=github.com")) {
        process.stdout.write(`username=x-access-token\npassword=${await token()}\n`);
      }
    } else if (mode === "erase") {
      rmSync(cache(), { force: true });
    } else if (mode === "session") {
      console.log(session(process.env));
    } else if (mode === "gh") {
      if (process.env.FIDANT_AGENT_GH) {
        throw new Error("found no gh on PATH but its wrapper");
      }
      const PATH = (process.env.PATH ?? "")
        .split(delimiter)
        .filter((entry) => !resolve(entry).endsWith("/.claude/scripts/bin"))
        .join(delimiter);
      const env = { ...process.env, PATH, GH_TOKEN: await token(), FIDANT_AGENT_GH: "1" };
      const gh = spawnSync("gh", args, { stdio: "inherit", env });
      if ((gh.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        throw new Error("gh is not installed");
      }
      if (gh.error) {
        throw gh.error;
      }
      process.exit(gh.status ?? 1);
    }
  } catch (error) {
    console.error(`fidant-agent: ${message(error)}`);
    process.exit(1);
  }
}
