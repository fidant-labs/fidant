import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { type IncomingMessage, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  HANDOFF_FILE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_TOKEN_PATTERN,
} from "@fidant/protocol";
import { MAX_REFUSALS, newToken, startHandoff } from "./handoff.ts";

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
        path: options.path ?? HANDOFF_FILE,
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
  assert.match(newToken(), HANDOFF_TOKEN_PATTERN);
});

/** Trades the address token for a session token, as the page does. */
async function trade(port: number, token: string): Promise<string> {
  const reply = await send(port, {
    path: HANDOFF_SESSION,
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
  assert.match(reply.body, HANDOFF_TOKEN_PATTERN);
  return reply.body;
}

test("hands the file to the page with its name, once, for the session token", async () => {
  const handoff = await start();
  try {
    const preflight = await send(handoff.port, { method: "OPTIONS", path: HANDOFF_SESSION });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(preflight.headers["access-control-allow-headers"], "authorization");
    assert.equal(preflight.headers["access-control-allow-methods"], "GET");

    const session = await trade(handoff.port, handoff.token);
    // The page's second request needs its own preflight.
    const filePreflight = await send(handoff.port, { method: "OPTIONS", path: HANDOFF_FILE });
    assert.equal(filePreflight.status, 204);
    assert.equal(filePreflight.headers["access-control-allow-origin"], ORIGIN);
    assert.notEqual(session, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
    const reply = await send(handoff.port, { headers: auth });
    assert.equal(reply.status, 200);
    assert.equal(reply.body, CONTENT);
    assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(decodeURIComponent(String(reply.headers[HANDOFF_NAME_HEADER])), "notes ä.txt");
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
    const preflight = await send(handoff.port, { method: "OPTIONS", path: HANDOFF_SESSION });
    assert.equal(preflight.status, 204);
    const second = await send(handoff.port, {
      path: HANDOFF_SESSION,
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

/** "pending" while the handoff runs, else how it ended. */
async function state(done: Promise<string>): Promise<string> {
  return Promise.race([done, delay(50, "pending")]);
}

/** Trades the address token and fetches the file, as the page does. */
async function takeFile(port: number, token: string): Promise<void> {
  const session = await trade(port, token);
  const reply = await send(port, { headers: { authorization: `Bearer ${session}` } });
  assert.equal(reply.status, 200);
  assert.equal(reply.body, CONTENT);
}

test("stray requests without a token to guess never end the handoff", async () => {
  const handoff = await start();
  try {
    const right = { authorization: `Bearer ${handoff.token}` };
    const evil = "https://evil.test";
    const stray: { method?: string; path?: string; headers?: Record<string, string> }[] = [];
    for (const path of [HANDOFF_SESSION, HANDOFF_FILE]) {
      stray.push(
        { path, headers: { ...right, host: `rebound.test:${handoff.port}` } },
        { path, headers: { ...right, host: `localhost:${handoff.port}` } },
        { path, headers: { ...right, origin: evil } },
        { path, headers: { authorization: `Bearer ${newToken()}`, origin: evil } },
        { path, method: "POST", headers: { authorization: `Bearer ${newToken()}` } },
        { path, method: "DELETE", headers: {} },
        { path, method: "OPTIONS" },
        { path, method: "OPTIONS", headers: { origin: evil } },
      );
    }
    stray.push(
      { path: "/", headers: right },
      { path: `${HANDOFF_SESSION}?x`, headers: right },
      { path: "/file/", headers: { authorization: `Bearer ${newToken()}` } },
      { path: "/favicon.ico" },
    );
    assert.equal(stray.length, 20);
    for (const options of stray) {
      const reply = await send(handoff.port, options);
      assert.ok(reply.status === 204 || reply.status >= 400, JSON.stringify(options));
      assert.equal(reply.body, "", JSON.stringify(options));
      assert.equal(reply.headers["cache-control"], "no-store", JSON.stringify(options));
    }
    assert.equal(await state(handoff.done), "pending");
    await takeFile(handoff.port, handoff.token);
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("each answer to a stray request has the status for what was wrong", async () => {
  const handoff = await start();
  try {
    const right = { authorization: `Bearer ${handoff.token}` };
    const host = await send(handoff.port, {
      path: HANDOFF_SESSION,
      headers: { ...right, host: `rebound.test:${handoff.port}` },
    });
    assert.equal(host.status, 421);
    const path = await send(handoff.port, { path: "/", headers: right });
    assert.equal(path.status, 404);
    const origin = await send(handoff.port, {
      path: HANDOFF_SESSION,
      headers: { ...right, origin: "https://evil.test" },
    });
    assert.equal(origin.status, 403);
    assert.equal(origin.headers["access-control-allow-origin"], undefined);
  } finally {
    await handoff.close();
  }
});

test(`${MAX_REFUSALS} wrong or missing address tokens end the handoff`, async () => {
  const handoff = await start();
  try {
    const tokens = [newToken(), "", newToken().slice(1), `${handoff.token}x`, "Bearer"];
    assert.equal(tokens.length, MAX_REFUSALS);
    for (const [i, token] of tokens.entries()) {
      assert.equal(await state(handoff.done), "pending", `before wrong token ${i + 1}`);
      const reply = await send(handoff.port, {
        path: HANDOFF_SESSION,
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      assert.equal(reply.status, 403);
      assert.equal(reply.body, "");
    }
    assert.equal(await handoff.done, "refused");
    // Ended: the address token gets nothing now.
    const late = await send(handoff.port, {
      path: HANDOFF_SESSION,
      headers: { authorization: `Bearer ${handoff.token}` },
    });
    assert.equal(late.status, 403);
  } finally {
    await handoff.close();
  }
});

test(`${MAX_REFUSALS} wrong or missing session tokens end the handoff`, async () => {
  const handoff = await start();
  try {
    // No session yet: even the address token is a wrong token for the file.
    const early = await send(handoff.port, {
      headers: { authorization: `Bearer ${handoff.token}` },
    });
    assert.equal(early.status, 403);
    await trade(handoff.port, handoff.token);
    const wrong = [
      { authorization: `Bearer ${handoff.token}` },
      {},
      { authorization: `Bearer ${newToken()}` },
      { authorization: "Basic x" },
    ];
    assert.equal(wrong.length + 1, MAX_REFUSALS);
    for (const headers of wrong) {
      assert.equal(await state(handoff.done), "pending");
      const reply = await send(handoff.port, { headers });
      assert.equal(reply.status, 403);
      assert.equal(reply.body, "");
    }
    assert.equal(await handoff.done, "refused");
  } finally {
    await handoff.close();
  }
});

test("preflights never count, on either path", async () => {
  const handoff = await start();
  try {
    for (let i = 0; i < MAX_REFUSALS + 2; i++) {
      for (const path of [HANDOFF_SESSION, HANDOFF_FILE]) {
        const reply = await send(handoff.port, { method: "OPTIONS", path });
        assert.equal(reply.status, 204);
        assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
      }
    }
    assert.equal(await state(handoff.done), "pending");
    await takeFile(handoff.port, handoff.token);
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("another method gets 405 before any token is read, and uses up none", async () => {
  const handoff = await start();
  try {
    const right = { authorization: `Bearer ${handoff.token}` };
    for (let i = 0; i < MAX_REFUSALS; i++) {
      for (const method of ["POST", "PUT"]) {
        for (const path of [HANDOFF_SESSION, HANDOFF_FILE]) {
          const reply = await send(handoff.port, { method, path, headers: right });
          assert.equal(reply.status, 405, `${method} ${path}`);
          assert.equal(reply.headers.allow, "GET");
          assert.equal(reply.headers["cache-control"], "no-store");
          assert.equal(reply.body, "");
        }
      }
    }
    assert.equal(await state(handoff.done), "pending");
    const session = await trade(handoff.port, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
    for (const method of ["POST", "PUT"]) {
      const reply = await send(handoff.port, { method, headers: auth });
      assert.equal(reply.status, 405);
      assert.equal(reply.body, "");
    }
    const reply = await send(handoff.port, { headers: auth });
    assert.equal(reply.status, 200);
    assert.equal(reply.body, CONTENT);
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("asking again with the session token during the download doesn't count", {
  timeout: 10_000,
}, async () => {
  // Larger than the loopback socket buffers, so the download stays under way while unread.
  const big = Buffer.alloc(32 * 1024 * 1024, 7);
  const bigPath = join(dir, "big.bin");
  await writeFile(bigPath, big);
  const handoff = await startHandoff({
    path: bigPath,
    name: "big.bin",
    size: big.length,
    origin: ORIGIN,
  });
  try {
    const session = await trade(handoff.port, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
    const download = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: handoff.port,
          path: HANDOFF_FILE,
          headers: { host: `127.0.0.1:${handoff.port}`, origin: ORIGIN, ...auth },
        },
        resolve,
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(download.statusCode, 200);
    download.pause();
    for (let i = 0; i < MAX_REFUSALS + 1; i++) {
      const again = await send(handoff.port, { headers: auth });
      assert.equal(again.status, 403);
      assert.equal(again.body, "");
    }
    assert.equal(await state(handoff.done), "pending");
    let received = 0;
    download.on("data", (chunk: Buffer) => {
      received += chunk.length;
    });
    download.resume();
    await new Promise((resolve) => download.on("end", resolve));
    assert.equal(received, big.length);
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
    await rm(bigPath, { force: true });
  }
});
