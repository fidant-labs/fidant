import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { handoffUrl, MAX_REFUSALS, newToken, startHandoff } from "./handoff.ts";

const ORIGIN = "https://fidant.test";
const CONTENT = "hello from the terminal\n";
let dir = "";
let path = "";

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  path = join(dir, "notes.txt");
  await writeFile(path, CONTENT);
});

after(() => rm(dir, { recursive: true, force: true }));

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function send(
  port: number,
  options: { method?: string; path?: string; headers?: Record<string, string> },
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "GET",
        path: options.path ?? "/file",
        headers: { host: `127.0.0.1:${port}`, origin: ORIGIN, ...options.headers },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const start = () =>
  startHandoff({ path, name: "notes ä.txt", size: Buffer.byteLength(CONTENT), origin: ORIGIN });

test("a token is 43 base64url characters", () => {
  assert.match(newToken(), /^[A-Za-z0-9_-]{43}$/);
});

test("the address puts the port and token in the fragment only", () => {
  assert.equal(
    handoffUrl("https://fidant.se", 4321, "t"),
    "https://fidant.se/send/file#local=4321.t",
  );
});

test("hands the file to the page with its name, once", async () => {
  const handoff = await start();
  try {
    const auth = { authorization: `Bearer ${handoff.token}` };
    const preflight = await send(handoff.port, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(preflight.headers["access-control-allow-headers"], "authorization");

    const reply = await send(handoff.port, { headers: auth });
    assert.equal(reply.status, 200);
    assert.equal(reply.body, CONTENT);
    assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(decodeURIComponent(String(reply.headers["x-fidant-name"])), "notes ä.txt");
    assert.equal(await handoff.done, "handed");

    const again = await send(handoff.port, { headers: auth });
    assert.equal(again.status, 403);
    assert.equal(again.body, "");
  } finally {
    await handoff.close();
  }
});

test("refuses a wrong token, origin, host or path without the file", async () => {
  const handoff = await start();
  try {
    const auth = { authorization: `Bearer ${handoff.token}` };
    const wrong = [
      { headers: { authorization: `Bearer ${newToken()}` } },
      { headers: {} },
      { headers: { ...auth, origin: "https://evil.test" } },
      { headers: { ...auth, host: `rebound.test:${handoff.port}` } },
      { headers: auth, path: "/file?x" },
    ];
    for (const options of wrong) {
      const reply = await send(handoff.port, options);
      assert.notEqual(reply.status, 200, JSON.stringify(options));
      assert.equal(reply.body, "");
    }
    assert.equal(wrong.length, MAX_REFUSALS);
    assert.equal(await handoff.done, "refused");
  } finally {
    await handoff.close();
  }
});
