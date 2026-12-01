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

/** Trades the address token for a session token, as the page does. */
async function trade(port: number, token: string): Promise<string> {
  const reply = await send(port, {
    path: "/session",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
  assert.match(reply.body, /^[A-Za-z0-9_-]{43}$/);
  return reply.body;
}

test("hands the file to the page with its name, once, for the session token", async () => {
  const handoff = await start();
  try {
    const preflight = await send(handoff.port, { method: "OPTIONS", path: "/session" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(preflight.headers["access-control-allow-headers"], "authorization");
    assert.equal(preflight.headers["access-control-allow-methods"], "GET");

    const session = await trade(handoff.port, handoff.token);
    // The page's second request needs its own preflight.
    const filePreflight = await send(handoff.port, { method: "OPTIONS", path: "/file" });
    assert.equal(filePreflight.status, 204);
    assert.equal(filePreflight.headers["access-control-allow-origin"], ORIGIN);
    assert.notEqual(session, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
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

test("the address token never gets the file", async () => {
  const handoff = await start();
  try {
    const before = await send(handoff.port, {
      headers: { authorization: `Bearer ${handoff.token}` },
    });
    assert.equal(before.status, 403);
    await trade(handoff.port, handoff.token);
    const after = await send(handoff.port, {
      headers: { authorization: `Bearer ${handoff.token}` },
    });
    assert.equal(after.status, 403);
    assert.equal(after.body, "");
  } finally {
    await handoff.close();
  }
});

test("a second use of the address token is refused and stops the handoff", {
  timeout: 5000,
}, async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    // The page's preflight still passes, so its browser sends the second trade.
    const preflight = await send(handoff.port, { method: "OPTIONS", path: "/session" });
    assert.equal(preflight.status, 204);
    const second = await send(handoff.port, {
      path: "/session",
      headers: { authorization: `Bearer ${handoff.token}` },
    });
    assert.equal(second.status, 403);
    assert.equal(second.body, "");
    assert.equal(await handoff.done, "reused");
    // The first session gets nothing more either.
    const reply = await send(handoff.port, { headers: { authorization: `Bearer ${session}` } });
    assert.equal(reply.status, 403);
    assert.equal(reply.body, "");
  } finally {
    await handoff.close();
  }
});

test("refuses a wrong token, origin, host or path without the file", async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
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

test("each wrong request is refused without the file", async () => {
  for (const options of [
    { method: "POST", path: "/file" },
    { method: "POST", path: "/session" },
    { method: "GET", path: "/session", origin: "https://evil.test" },
    { method: "GET", path: "/session", token: newToken() },
  ]) {
    const handoff = await start();
    try {
      const reply = await send(handoff.port, {
        method: options.method,
        path: options.path,
        headers: {
          authorization: `Bearer ${options.token ?? handoff.token}`,
          ...(options.origin ? { origin: options.origin } : {}),
        },
      });
      assert.equal(reply.status, 403, JSON.stringify(options));
      assert.equal(reply.body, "");
    } finally {
      await handoff.close();
    }
  }
});
