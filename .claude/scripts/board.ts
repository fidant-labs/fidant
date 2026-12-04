// The local board of next-issue sessions (FID-679). Each session reports its stage here, and the
// page that `pnpm board` serves on 127.0.0.1 shows every session as a card. A session that needs
// a decision posts a question; the maintainer answers on the page and the session reads it.
//
// State is files in ~/.claude/fidant-board/jobs/ (FIDANT_BOARD_DIR overrides it), outside every
// worktree so that all sessions share it. Nothing leaves the machine except `gh pr view`, which
// reads the pull request's checks from GitHub with the maintainer's own sign-in.
//
//   node .claude/scripts/board.ts update <key> [--stage s] [--status text] [--branch b] [--pr n]
//                                              [--title-file path]
//   node .claude/scripts/board.ts ask <key> <question-file>
//   node .claude/scripts/board.ts wait <key> [--timeout seconds]
//   node .claude/scripts/board.ts clear <key>
//   node .claude/scripts/board.ts remove <key>
//   node .claude/scripts/board.ts serve [--port n]

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const STAGES = [
  "picked",
  "planning",
  "implementing",
  "reviewing",
  "pr",
  "merging",
  "done",
] as const;
type Stage = (typeof STAGES)[number];

type Job = {
  key: string;
  title?: string;
  stage: Stage;
  status?: string;
  branch?: string;
  pr?: number;
  session?: string;
  started: string;
  updated: string;
};

type Option = { label: string; description?: string };
type Question = { id: string; question: string; options: Option[]; asked: string };
type Answer = { id: string; answer: string; answered: string };

const KEY = /^FID-\d{1,6}$/;
const BRANCH = /^[a-z0-9][a-z0-9._/-]{0,99}$/;
const MAX_TEXT = 2000;
const REPO = "fidant-labs/fidant";

const dir = () => join(process.env.FIDANT_BOARD_DIR || join(homedir(), ".claude", "fidant-board"));
const jobsDir = () => join(dir(), "jobs");
const path = (key: string, kind: "job" | "question" | "answer") =>
  join(jobsDir(), kind === "job" ? `${key}.json` : `${key}.${kind}.json`);

function fail(message: string): never {
  process.stderr.write(`board: ${message}\n`);
  process.exit(1);
}

function checkKey(key: string | undefined): string {
  if (!key || !KEY.test(key)) {
    fail(`expected an issue key like FID-21, got ${JSON.stringify(key ?? "")}`);
  }
  return key;
}

function text(value: unknown, name: string, max = MAX_TEXT): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`${name} must be 1 to ${max} characters`);
  }
  return value.trim();
}

function read<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

// Write to a temp file and rename, so the server never reads half a file.
function write(file: string, value: unknown) {
  mkdirSync(jobsDir(), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

function flags(args: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i];
    const value = args[i + 1];
    if (!name?.startsWith("--") || value === undefined) {
      fail(`expected --flag value pairs, got ${JSON.stringify(args.slice(i).join(" "))}`);
    }
    out[name.slice(2)] = value;
  }
  return out;
}

export function update(key: string, f: Record<string, string>): Job {
  const now = new Date().toISOString();
  const job: Job = read<Job>(path(key, "job")) ?? {
    key,
    stage: "picked",
    started: now,
    updated: now,
  };
  for (const name of Object.keys(f)) {
    if (!["stage", "status", "branch", "pr", "title-file"].includes(name)) {
      throw new Error(`unknown flag --${name}`);
    }
  }
  if (f.stage !== undefined) {
    if (!(STAGES as readonly string[]).includes(f.stage)) {
      throw new Error(`stage must be one of ${STAGES.join(", ")}`);
    }
    job.stage = f.stage as Stage;
  }
  if (f.status !== undefined) {
    job.status = text(f.status, "status", 300);
  }
  if (f.branch !== undefined) {
    if (!BRANCH.test(f.branch)) {
      throw new Error("branch has characters a branch name here never has");
    }
    job.branch = f.branch;
  }
  if (f.pr !== undefined) {
    if (!/^[1-9]\d{0,6}$/.test(f.pr)) {
      throw new Error("pr must be a pull request number");
    }
    job.pr = Number(f.pr);
  }
  // The title comes from Linear, which anyone who can edit the issue writes, so it never goes on
  // a command line: the skill writes it to a file with the Write tool and passes the path.
  if (f["title-file"] !== undefined) {
    job.title = text(readFileSync(f["title-file"], "utf8"), "title", 300);
  }
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  if (session && /^[A-Za-z0-9-]{1,100}$/.test(session)) {
    job.session = session;
  }
  job.updated = now;
  write(path(key, "job"), job);
  return job;
}

export function ask(key: string, file: string): Question {
  const raw = JSON.parse(readFileSync(file, "utf8")) as { question?: unknown; options?: unknown };
  if (!Array.isArray(raw.options) || raw.options.length < 1 || raw.options.length > 6) {
    throw new Error("options must be a list of 1 to 6 options");
  }
  const question: Question = {
    id: randomBytes(8).toString("hex"),
    question: text(raw.question, "question"),
    options: raw.options.map((o: { label?: unknown; description?: unknown }, i) => ({
      label: text(o?.label, `options[${i}].label`, 100),
      ...(o?.description === undefined
        ? {}
        : { description: text(o.description, `options[${i}].description`, 500) }),
    })),
    asked: new Date().toISOString(),
  };
  rmSync(path(key, "answer"), { force: true });
  write(path(key, "question"), question);
  return question;
}

export function answer(key: string, id: unknown, value: unknown): Answer {
  const question = read<Question>(path(key, "question"));
  if (!question || question.id !== id) {
    throw new Error("that question is no longer open");
  }
  const a: Answer = {
    id: question.id,
    answer: text(value, "answer"),
    answered: new Date().toISOString(),
  };
  write(path(key, "answer"), a);
  return a;
}

export function clear(key: string) {
  rmSync(path(key, "question"), { force: true });
  rmSync(path(key, "answer"), { force: true });
}

async function wait(key: string, seconds: number) {
  const question = read<Question>(path(key, "question"));
  if (!question) {
    fail(`${key} has no open question`);
  }
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const a = read<Answer>(path(key, "answer"));
    if (a && a.id === question.id) {
      clear(key);
      process.stdout.write(`${a.answer}\n`);
      return;
    }
    if (read<Question>(path(key, "question"))?.id !== question.id) {
      fail(`${key}'s question was cleared or replaced`);
    }
    await sleep(1000);
  }
  process.stdout.write(`no answer yet for ${key}\n`);
  process.exit(3);
}

// ---- server ----

type PrInfo = {
  state?: string;
  draft?: boolean;
  review?: string;
  mergeable?: string;
  checks?: { passed: number; failed: number; pending: number };
  error?: string;
};

const prCache = new Map<number, { at: number; info: PrInfo }>();

function prInfo(pr: number): PrInfo | undefined {
  if (process.env.FIDANT_BOARD_GH === "0") {
    return undefined;
  }
  const hit = prCache.get(pr);
  if (hit && Date.now() - hit.at < 60_000) {
    return hit.info;
  }
  // Refresh in the background and answer with what we have, so a slow gh never holds the page.
  prCache.set(pr, { at: Date.now(), info: hit?.info ?? {} });
  execFile(
    "gh",
    [
      "pr",
      "view",
      String(pr),
      "--repo",
      REPO,
      "--json",
      "state,isDraft,reviewDecision,mergeable,statusCheckRollup",
    ],
    { timeout: 30_000 },
    (err, stdout) => {
      let info: PrInfo;
      try {
        if (err) {
          throw err;
        }
        const r = JSON.parse(stdout) as {
          state: string;
          isDraft: boolean;
          reviewDecision: string;
          mergeable: string;
          statusCheckRollup: { conclusion?: string; state?: string; status?: string }[];
        };
        const checks = { passed: 0, failed: 0, pending: 0 };
        for (const c of r.statusCheckRollup ?? []) {
          const result = (c.conclusion || c.state || "").toUpperCase();
          if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(result)) {
            checks.passed++;
          } else if (
            ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED"].includes(result)
          ) {
            checks.failed++;
          } else {
            checks.pending++;
          }
        }
        info = {
          state: r.state,
          draft: r.isDraft,
          review: r.reviewDecision || undefined,
          mergeable: r.mergeable,
          checks,
        };
      } catch {
        info = { error: "gh could not read the pull request" };
      }
      prCache.set(pr, { at: Date.now(), info });
    },
  );
  return hit?.info;
}

function list() {
  const names = existsSync(jobsDir()) ? readdirSync(jobsDir()) : [];
  return names
    .filter((n) => /^FID-\d{1,6}\.json$/.test(n))
    .map((n) => read<Job>(join(jobsDir(), n)))
    .filter((j): j is Job => j !== undefined && KEY.test(j.key))
    .map((job) => {
      const question = read<Question>(path(job.key, "question"));
      const a = read<Answer>(path(job.key, "answer"));
      return {
        ...job,
        question: question && a?.id !== question.id ? question : undefined,
        answered: question && a?.id === question.id ? a : undefined,
        prInfo: job.pr ? prInfo(job.pr) : undefined,
        links: {
          linear: `https://linear.app/fidant/issue/${job.key}`,
          branch: job.branch ? `https://github.com/${REPO}/tree/${job.branch}` : undefined,
          pr: job.pr ? `https://github.com/${REPO}/pull/${job.pr}` : undefined,
        },
      };
    })
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

function send(res: ServerResponse, code: number, body: unknown, type = "application/json") {
  res.writeHead(code, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'",
  });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 16_384) {
      throw new Error("body too large");
    }
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function serve(port: number) {
  const page = readFileSync(join(import.meta.dirname, "board.html"), "utf8");
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const actual = (server.address() as { port: number }).port;
    const hosts = [`127.0.0.1:${actual}`, `localhost:${actual}`];
    // A page on another site could reach this port through DNS rebinding or a plain form post,
    // so only requests addressed to this server by its loopback name, and writes from its own
    // page, are served.
    if (!hosts.includes(req.headers.host ?? "")) {
      return send(res, 403, { error: "wrong host" });
    }
    let url: URL;
    try {
      url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    } catch {
      return send(res, 400, { error: "bad request target" });
    }
    if (req.method === "GET" && url.pathname === "/") {
      return send(res, 200, page, "text/html; charset=utf-8");
    }
    if (req.method === "GET" && url.pathname === "/api/jobs") {
      return send(res, 200, { stages: STAGES, jobs: list() });
    }
    const m = url.pathname.match(/^\/api\/jobs\/(FID-\d{1,6})\/(answer|remove)$/);
    if (req.method === "POST" && m) {
      const origin = req.headers.origin ?? "";
      if (!hosts.map((h) => `http://${h}`).includes(origin)) {
        return send(res, 403, { error: "wrong origin" });
      }
      if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
        return send(res, 415, { error: "send JSON" });
      }
      try {
        const key = m[1] as string;
        const b = (await body(req)) as { id?: unknown; answer?: unknown };
        if (m[2] === "answer") {
          return send(res, 200, answer(key, b.id, b.answer));
        }
        for (const kind of ["job", "question", "answer"] as const) {
          rmSync(path(key, kind), { force: true });
        }
        return send(res, 200, { removed: key });
      } catch (e) {
        return send(res, 400, { error: (e as Error).message });
      }
    }
    return send(res, 404, { error: "not found" });
  };
  // No throw in a handler may take the server down.
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) {
        send(res, 500, { error: "internal error" });
      } else {
        res.destroy();
      }
    });
  });
  server.listen(port, "127.0.0.1", () => {
    const actual = (server.address() as { port: number }).port;
    process.stdout.write(`board: http://127.0.0.1:${actual}/ (state in ${jobsDir()})\n`);
  });
  return server;
}

// ---- command line ----

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  try {
    switch (command) {
      case "update": {
        const job = update(checkKey(args[0]), flags(args.slice(1)));
        process.stdout.write(`${job.key}: ${job.stage}\n`);
        break;
      }
      case "ask": {
        if (!args[1]) {
          fail("usage: ask <key> <question-file>");
        }
        ask(checkKey(args[0]), args[1]);
        process.stdout.write(`${args[0]}: question posted\n`);
        break;
      }
      case "wait": {
        const f = flags(args.slice(1));
        const seconds = f.timeout === undefined ? 540 : Number(f.timeout);
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
          fail("--timeout must be 1 to 3600 seconds");
        }
        await wait(checkKey(args[0]), seconds);
        break;
      }
      case "clear":
        clear(checkKey(args[0]));
        break;
      case "remove":
        for (const kind of ["job", "question", "answer"] as const) {
          rmSync(path(checkKey(args[0]), kind), { force: true });
        }
        break;
      case "serve": {
        const f = flags(args);
        const port = f.port === undefined ? Number(process.env.BOARD_PORT || 7420) : Number(f.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          fail("--port must be a port number");
        }
        serve(port);
        break;
      }
      default:
        fail("commands: update, ask, wait, clear, remove, serve (see the top of board.ts)");
    }
  } catch (e) {
    fail((e as Error).message);
  }
}
