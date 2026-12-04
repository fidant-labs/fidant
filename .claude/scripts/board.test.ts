import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";

const script = join(import.meta.dirname, "board.ts");
const dir = mkdtempSync(join(tmpdir(), "fidant-board-"));
const env = {
  ...process.env,
  FIDANT_BOARD_DIR: dir,
  FIDANT_BOARD_GH: "0",
  CLAUDE_CODE_SESSION_ID: "test-session",
};

function board(...args: string[]) {
  const r = spawnSync(process.execPath, [script, ...args], { env, timeout: 10_000 });
  return { code: r.status, out: r.stdout.toString(), err: r.stderr.toString() };
}

const job = (key: string) => JSON.parse(readFileSync(join(dir, "jobs", `${key}.json`), "utf8"));

let server: ChildProcess;
let port: number;

function call(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method, path, headers: { Host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        let data = "";
        res.on("data", (c) => {
          data += c;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const origin = () => ({ Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/json" });

before(async () => {
  server = spawn(process.execPath, [script, "serve", "--port", "0"], { env });
  port = await new Promise<number>((resolve, reject) => {
    server.stdout?.on("data", (d: Buffer) => {
      const m = d.toString().match(/127\.0\.0\.1:(\d+)/);
      if (m) {
        resolve(Number(m[1]));
      }
    });
    server.on("exit", () => reject(new Error("server exited")));
  });
});

after(() => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});

describe("board command", () => {
  test("creates a job, then updates only the fields given", () => {
    const title = join(dir, "title.txt");
    writeFileSync(title, "Show `$(rm -rf ~)` as text\n");
    assert.equal(
      board("update", "FID-1", "--branch", "fid-1-thing", "--title-file", title).code,
      0,
    );
    assert.equal(
      board("update", "FID-1", "--stage", "implementing", "--status", "commit 2 of 3").code,
      0,
    );
    const j = job("FID-1");
    assert.equal(j.stage, "implementing");
    assert.equal(j.branch, "fid-1-thing");
    assert.equal(j.title, "Show `$(rm -rf ~)` as text");
    assert.equal(j.status, "commit 2 of 3");
    assert.equal(j.session, "test-session");
  });

  test("refuses keys, stages, branches and flags it does not know", () => {
    assert.equal(board("update", "../x", "--stage", "pr").code, 1);
    assert.equal(board("update", "FID-1", "--stage", "shipped").code, 1);
    assert.equal(board("update", "FID-1", "--branch", "a;b").code, 1);
    assert.equal(board("update", "FID-1", "--pr", "12x").code, 1);
    assert.equal(board("update", "FID-1", "--colour", "red").code, 1);
    assert.equal(job("FID-1").stage, "implementing");
  });

  test("wait gives up with exit 3 when nobody answers", () => {
    const q = join(dir, "q0.json");
    writeFileSync(q, JSON.stringify({ question: "Which?", options: [{ label: "A" }] }));
    assert.equal(board("ask", "FID-1", q).code, 0);
    const r = board("wait", "FID-1", "--timeout", "1");
    assert.equal(r.code, 3);
    assert.match(r.out, /no answer yet/);
    board("clear", "FID-1");
  });
});

describe("board server", () => {
  test("lists jobs with their links", async () => {
    board("update", "FID-2", "--stage", "pr", "--pr", "381", "--branch", "fid-2-x");
    const r = await call("GET", "/api/jobs");
    assert.equal(r.status, 200);
    const { jobs, stages } = JSON.parse(r.body);
    assert.ok(stages.includes("merging"));
    const j = jobs.find((x: { key: string }) => x.key === "FID-2");
    assert.equal(j.links.pr, "https://github.com/fidant-labs/fidant/pull/381");
    assert.equal(j.links.branch, "https://github.com/fidant-labs/fidant/tree/fid-2-x");
    assert.equal(j.links.linear, "https://linear.app/fidant/issue/FID-2");
  });

  test("survives a request target that is not a valid URL", async () => {
    const reply = await new Promise<string>((resolve, reject) => {
      const s = connect(port, "127.0.0.1", () => {
        s.write(`GET // HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
      });
      let out = "";
      s.on("data", (d) => {
        out += d;
      });
      s.on("close", () => resolve(out));
      s.on("error", reject);
    });
    assert.match(reply, /^HTTP\/1\.1 (400|404) /);
    assert.equal((await call("GET", "/api/jobs")).status, 200);
  });

  test("serves the page only to its own loopback host name", async () => {
    assert.equal((await call("GET", "/")).status, 200);
    assert.equal((await call("GET", "/", { Host: "evil.example" })).status, 403);
  });

  test("takes an answer from its own page, and wait prints it", async () => {
    const q = join(dir, "q1.json");
    writeFileSync(
      q,
      JSON.stringify({
        question: "Split the PR?",
        options: [{ label: "Yes", description: "two PRs" }, { label: "No" }],
      }),
    );
    assert.equal(board("ask", "FID-2", q).code, 0);
    const listed = JSON.parse((await call("GET", "/api/jobs")).body).jobs.find(
      (x: { key: string }) => x.key === "FID-2",
    );
    assert.equal(listed.question.question, "Split the PR?");
    const id = listed.question.id;

    const path = "/api/jobs/FID-2/answer";
    const payload = JSON.stringify({ id, answer: "Yes" });
    assert.equal(
      (await call("POST", path, { "Content-Type": "application/json" }, payload)).status,
      403,
    );
    assert.equal(
      (await call("POST", path, { ...origin(), Origin: "http://evil.example" }, payload)).status,
      403,
    );
    assert.equal(
      (await call("POST", path, { ...origin(), "Content-Type": "text/plain" }, payload)).status,
      415,
    );
    assert.equal(
      (await call("POST", path, origin(), JSON.stringify({ id: "stale", answer: "Yes" }))).status,
      400,
    );
    assert.equal((await call("POST", path, origin(), payload)).status, 200);

    const r = board("wait", "FID-2", "--timeout", "5");
    assert.equal(r.code, 0);
    assert.equal(r.out, "Yes\n");
    assert.equal(existsSync(join(dir, "jobs", "FID-2.question.json")), false);
  });

  test("removes a job only from its own page", async () => {
    board("update", "FID-3", "--stage", "done");
    assert.equal((await call("POST", "/api/jobs/FID-3/remove", {}, "{}")).status, 403);
    assert.equal((await call("POST", "/api/jobs/FID-3/remove", origin(), "{}")).status, 200);
    assert.equal(existsSync(join(dir, "jobs", "FID-3.json")), false);
  });
});
