import assert from "node:assert/strict";
import {
  appendFile,
  type FileHandle,
  mkdtemp,
  open,
  rm,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { type IncomingMessage, request, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_TOKEN_PATTERN,
} from "@fidant/protocol";
import { MAX_REFUSALS, newToken, startHandoff } from "./handoff.ts";
import { errorReason } from "./printable.ts";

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

/** Opens and measures the file, as the command does, and starts a handoff of it. */
async function startFor(filePath: string, name: string) {
  const file = await open(filePath);
  const { size, mtimeMs } = await file.stat();
  return startHandoff({ file, name, size, mtimeMs, origin: ORIGIN });
}

const start = () => startFor(path, "notes ä.txt");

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
    for (const path of [HANDOFF_SESSION, HANDOFF_FILE, HANDOFF_DROP]) {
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
    assert.equal(stray.length, 28);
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
      for (const path of [HANDOFF_SESSION, HANDOFF_FILE, HANDOFF_DROP]) {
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
      for (const method of ["POST", "PUT", "DELETE"]) {
        for (const path of [HANDOFF_SESSION, HANDOFF_FILE, HANDOFF_DROP]) {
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
    for (const method of ["POST", "PUT", "DELETE"]) {
      for (const path of [HANDOFF_FILE, HANDOFF_DROP]) {
        const reply = await send(handoff.port, { method, path, headers: auth });
        assert.equal(reply.status, 405, `${method} ${path}`);
        assert.equal(reply.headers.allow, "GET");
        assert.equal(reply.body, "");
      }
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
  const handoff = await startFor(bigPath, "big.bin");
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

interface Download {
  status: number;
  contentLength: number;
  body: Buffer;
  /** Whether the whole body came, as Content-Length announced it. */
  complete: boolean;
}

/** GET /file with the session token, keeping whatever body comes, even a cut one. */
function download(port: number, session: string): Promise<Download> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: HANDOFF_FILE,
        headers: {
          host: `127.0.0.1:${port}`,
          origin: ORIGIN,
          authorization: `Bearer ${session}`,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        // A cut body emits "aborted" errors; what came is in the chunks.
        res.on("error", () => {});
        res.on("close", () =>
          resolve({
            status: res.statusCode ?? 0,
            contentLength: Number(res.headers["content-length"]),
            body: Buffer.concat(chunks),
            complete: res.complete,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Writes a file with a fixed modification time, so a later change shows whatever the clock's grain. */
async function fileWith(name: string, content: string | Buffer): Promise<string> {
  const filePath = join(dir, name);
  await writeFile(filePath, content);
  await utimes(filePath, 1_000_000, 1_000_000);
  return filePath;
}

test("an unchanged file is handed over with every byte", async () => {
  const content = Buffer.alloc(300_000, 3);
  const handoff = await startFor(await fileWith("same.bin", content), "same.bin");
  try {
    const session = await trade(handoff.port, handoff.token);
    const reply = await download(handoff.port, session);
    assert.equal(reply.status, 200);
    assert.equal(reply.contentLength, content.length);
    assert.ok(reply.complete);
    assert.deepEqual(reply.body, content);
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("an empty file is handed over with no bytes", async () => {
  const handoff = await startFor(await fileWith("empty.txt", ""), "empty.txt");
  try {
    const session = await trade(handoff.port, handoff.token);
    const reply = await download(handoff.port, session);
    assert.equal(reply.status, 200);
    assert.equal(reply.contentLength, 0);
    assert.ok(reply.complete);
    assert.equal(reply.body.length, 0);
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

const changes: [string, (filePath: string) => Promise<void>][] = [
  ["shrinks", (filePath) => truncate(filePath, 10)],
  ["grows", (filePath) => appendFile(filePath, "more")],
  [
    "is rewritten with the same size",
    async (filePath) => {
      await writeFile(filePath, "x".repeat(CONTENT.length));
      await utimes(filePath, 2_000_000, 2_000_000);
    },
  ],
];

for (const [what, change] of changes) {
  test(`a file that ${what} after the start is cut off and never handed`, async () => {
    const filePath = await fileWith("changing.txt", CONTENT);
    const handoff = await startFor(filePath, "changing.txt");
    try {
      await change(filePath);
      const session = await trade(handoff.port, handoff.token);
      const reply = await download(handoff.port, session);
      assert.equal(reply.status, 200);
      assert.equal(reply.contentLength, CONTENT.length);
      assert.equal(reply.complete, false);
      assert.equal(await handoff.done, "changed");
    } finally {
      await handoff.close();
    }
  });
}

test("after a download breaks off, the session token gets the whole file again", {
  timeout: 10_000,
}, async () => {
  const content = Buffer.alloc(12 * 1024 * 1024);
  for (let i = 0; i < content.length; i += 4096) {
    content[i] = i % 251;
  }
  const handoff = await startFor(await fileWith("retry.bin", content), "retry.bin");
  try {
    const session = await trade(handoff.port, handoff.token);
    // The first download drops its connection on the first chunk.
    await new Promise<void>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: handoff.port,
          path: HANDOFF_FILE,
          headers: {
            host: `127.0.0.1:${handoff.port}`,
            origin: ORIGIN,
            authorization: `Bearer ${session}`,
          },
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          res.once("data", () => {
            req.destroy();
            resolve();
          });
        },
      );
      req.on("error", () => {});
      req.end();
      setTimeout(() => reject(new Error("no first chunk")), 5000).unref();
    });
    assert.equal(await state(handoff.done), "pending");
    // The command may not have seen the drop yet; until it has, it answers 403, which never counts.
    let reply = await download(handoff.port, session);
    while (reply.status === 403) {
      await delay(20);
      reply = await download(handoff.port, session);
    }
    assert.equal(reply.status, 200);
    assert.ok(reply.complete);
    assert.equal(reply.body.length, content.length);
    assert.ok(reply.body.equals(content));
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a read error while handing the file over ends the handoff as failed", async () => {
  const real = await open(path);
  const { size, mtimeMs } = await real.stat();
  await real.close();
  // A file that measures fine but whose read fails, as a disk error would.
  const file = {
    read: () => Promise.reject(Object.assign(new Error("i/o error"), { code: "EIO" })),
    stat: () => Promise.resolve({ size, mtimeMs }),
    close: () => Promise.resolve(),
  } as unknown as FileHandle;
  const handoff = await startHandoff({ file, name: "notes.txt", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const reply = await download(handoff.port, session);
    assert.equal(reply.status, 200);
    assert.equal(reply.complete, false);
    assert.equal(await handoff.done, "failed");
    assert.deepEqual(handoff.failure, { during: "read", reason: "EIO" });
  } finally {
    await handoff.close();
  }
});

test("a read that fails while the answer waits to drain ends the handoff as failed", async () => {
  const piece = 64 * 1024;
  const content = Buffer.alloc(3 * piece + 100, 7);
  const size = content.length;
  const mtimeMs = 1_000_000;
  const eio = () => Object.assign(new Error("i/o error"), { code: "EIO" });
  // The first read succeeds; the one for the next piece, started while the first piece waits to
  // drain, fails at once, before any drain event can arrive.
  let reads = 0;
  const file = {
    read: (buffer: Buffer, offset: number, length: number, position: number) => {
      reads += 1;
      if (reads > 1) {
        return Promise.reject(eio());
      }
      const bytesRead = content.copy(buffer, offset, position, position + length);
      return Promise.resolve({ bytesRead, buffer });
    },
    stat: () => Promise.resolve({ size, mtimeMs }),
    close: () => Promise.resolve(),
  } as unknown as FileHandle;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  // The answer holds its bytes back for a while, as a page that stops reading would make it, so
  // the write reports a full buffer and the drain comes late, however much the system takes.
  const write = ServerResponse.prototype.write;
  ServerResponse.prototype.write = function (this: ServerResponse, ...args: unknown[]) {
    this.cork();
    setTimeout(() => this.uncork(), 200).unref();
    return (write as (...all: unknown[]) => boolean).apply(this, args);
  } as typeof write;
  const handoff = await startHandoff({ file, name: "drain.bin", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    // The page takes the headers and then stops reading the body, so the answer fills up.
    const req = request({
      host: "127.0.0.1",
      port: handoff.port,
      path: HANDOFF_FILE,
      headers: {
        host: `127.0.0.1:${handoff.port}`,
        origin: ORIGIN,
        authorization: `Bearer ${session}`,
      },
    });
    req.on("response", (res) => res.pause());
    req.on("error", () => {});
    req.end();
    try {
      assert.equal(await handoff.done, "failed");
      await delay(50);
      assert.deepEqual(unhandled, []);
      assert.deepEqual(handoff.failure, { during: "read", reason: errorReason(eio()) });
    } finally {
      req.destroy();
    }
  } finally {
    ServerResponse.prototype.write = write;
    process.off("unhandledRejection", onUnhandled);
    await handoff.close();
  }
});

test("the read of each next piece starts before the piece before it is written", async () => {
  const piece = 64 * 1024;
  const content = Buffer.alloc(3 * piece + 100);
  for (let i = 0; i < content.length; i += 1) {
    content[i] = i % 253;
  }
  const real = await open(await fileWith("overlap.bin", content));
  const { size, mtimeMs } = await real.stat();
  // The real file, counting the reads asked of it.
  let reads = 0;
  const file = {
    read: (...args: Parameters<FileHandle["read"]>) => {
      reads += 1;
      return real.read(...args);
    },
    stat: () => real.stat(),
    close: () => real.close(),
  } as unknown as FileHandle;
  // How many reads had been asked for when each piece was written.
  const asked: number[] = [];
  const write = ServerResponse.prototype.write;
  ServerResponse.prototype.write = function (this: ServerResponse, ...args: unknown[]) {
    asked.push(reads);
    return (write as (...all: unknown[]) => boolean).apply(this, args);
  } as typeof write;
  const handoff = await startHandoff({ file, name: "overlap.bin", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const reply = await download(handoff.port, session);
    assert.ok(reply.complete);
    assert.ok(reply.body.equals(content));
    assert.equal(await handoff.done, "handed");
    // Pieces 1 to 3 go out with write, each once the next read was asked for; the last with end.
    assert.deepEqual(asked, [2, 3, 4]);
  } finally {
    ServerResponse.prototype.write = write;
    await handoff.close();
  }
});

test("only the bytes each read reports are sent, from where the last read stopped", async () => {
  const content = Buffer.alloc(150_000);
  for (let i = 0; i < content.length; i += 1) {
    content[i] = (i * 7) % 251;
  }
  const size = content.length;
  const mtimeMs = 1_000_000;
  // A file whose reads fill at most 1000 bytes of the piece asked for and the rest with 0xff, a
  // byte the content never has.
  const positions: number[] = [];
  const file = {
    read: (buffer: Buffer, offset: number, length: number, position: number) => {
      positions.push(position);
      buffer.fill(0xff, offset, offset + length);
      const bytesRead = content.copy(buffer, offset, position, position + Math.min(length, 1000));
      return Promise.resolve({ bytesRead, buffer });
    },
    stat: () => Promise.resolve({ size, mtimeMs }),
    close: () => Promise.resolve(),
  } as unknown as FileHandle;
  const handoff = await startHandoff({ file, name: "short.bin", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const reply = await download(handoff.port, session);
    assert.ok(reply.complete);
    assert.equal(reply.body.length, size);
    assert.ok(reply.body.equals(content));
    assert.equal(reply.body.includes(0xff), false);
    assert.deepEqual(
      positions,
      Array.from({ length: Math.ceil(size / 1000) }, (_, i) => i * 1000),
    );
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a download that breaks off while its read is pending never sends that read", {
  timeout: 10_000,
}, async () => {
  const real = await open(path);
  const { size, mtimeMs } = await real.stat();
  await real.close();
  // A file whose reads wait until the test settles them, and which counts its stat calls.
  const reads: { settle: (bytes: Buffer) => void }[] = [];
  let stats = 0;
  const file = {
    read: (buffer: Buffer, offset: number, length: number) =>
      new Promise((resolve) => {
        reads.push({
          settle: (bytes) => {
            const bytesRead = bytes.copy(buffer, offset, 0, length);
            resolve({ bytesRead, buffer });
          },
        });
      }),
    stat: () => {
      stats += 1;
      return Promise.resolve({ size, mtimeMs });
    },
    close: () => Promise.resolve(),
  } as unknown as FileHandle;
  const until = async (done: () => boolean) => {
    while (!done()) {
      await delay(5);
    }
  };
  const handoff = await startHandoff({ file, name: "notes.txt", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    // The first download gets its headers, then breaks off while its read is still pending.
    const first = request({
      host: "127.0.0.1",
      port: handoff.port,
      path: HANDOFF_FILE,
      headers: {
        host: `127.0.0.1:${handoff.port}`,
        origin: ORIGIN,
        authorization: `Bearer ${session}`,
      },
    });
    first.on("error", () => {});
    const headers = new Promise<IncomingMessage>((resolve) => first.on("response", resolve));
    first.end();
    assert.equal((await headers).statusCode, 200);
    await until(() => reads.length === 1);
    first.destroy();

    // Until the command has seen the break-off it answers 403, which never counts. Then the
    // second download starts its own read, and waits on it.
    let second: Promise<Download> | undefined;
    while (!second) {
      const attempt = download(handoff.port, session);
      let refused: Download | undefined;
      void attempt.then((reply) => {
        refused = reply;
      });
      await until(() => refused !== undefined || reads.length > 1);
      if (refused) {
        assert.equal(refused.status, 403);
        await delay(20);
      } else {
        second = attempt;
      }
    }

    // The first read ends only now, with bytes that must go nowhere.
    const marker = Buffer.alloc(size, "!");
    reads[0]?.settle(marker);
    await delay(50);
    assert.equal(stats, 0, "the broken-off answer went on after its read");
    reads[1]?.settle(Buffer.from(CONTENT));

    const reply = await second;
    assert.equal(reply.status, 200);
    assert.ok(reply.complete);
    assert.equal(reply.body.toString(), CONTENT);
    assert.equal(reply.body.includes(marker), false);
    assert.equal(await handoff.done, "handed");
    assert.equal(stats, 1);
  } finally {
    await handoff.close();
  }
});

test("the preflight for /drop answers as the one for /file", async () => {
  const handoff = await start();
  try {
    const file = await send(handoff.port, { method: "OPTIONS", path: HANDOFF_FILE });
    const drop = await send(handoff.port, { method: "OPTIONS", path: HANDOFF_DROP });
    assert.equal(drop.status, 204);
    assert.equal(drop.body, "");
    for (const header of [
      "access-control-allow-origin",
      "access-control-allow-methods",
      "access-control-allow-headers",
      "access-control-allow-private-network",
      "access-control-max-age",
      "cache-control",
      "vary",
    ]) {
      assert.equal(drop.headers[header], file.headers[header], header);
    }
    assert.equal(drop.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(drop.headers["access-control-allow-methods"], "GET");
    assert.equal(drop.headers["access-control-allow-headers"], "authorization");
    assert.equal(drop.headers["access-control-allow-private-network"], "true");
    assert.equal(drop.headers["access-control-max-age"], "60");
    assert.equal(await state(handoff.done), "pending");
  } finally {
    await handoff.close();
  }
});

test("a drop with the session token ends the handoff as dropped", async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
    const reply = await send(handoff.port, { path: HANDOFF_DROP, headers: auth });
    assert.equal(reply.status, 204);
    assert.equal(reply.body, "");
    assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(reply.headers.vary, "origin");
    assert.equal(reply.headers["cache-control"], "no-store");
    assert.equal(await handoff.done, "dropped");
    // No GET /file came, so the command has nothing to warn of (decision 0077).
    assert.equal(handoff.fileStarted, false);
    // Ended: neither the file nor a second drop gets anything now.
    for (const path of [HANDOFF_FILE, HANDOFF_DROP]) {
      const late = await send(handoff.port, { path, headers: auth });
      assert.equal(late.status, 403, path);
      assert.equal(late.body, "", path);
    }
  } finally {
    await handoff.close();
  }
});

test("a drop while the file is on its way cuts it and never ends as handed", {
  timeout: 10_000,
}, async () => {
  // Larger than the loopback socket buffers, so the download stays under way while unread.
  const big = Buffer.alloc(32 * 1024 * 1024, 5);
  const bigPath = join(dir, "dropped.bin");
  await writeFile(bigPath, big);
  const handoff = await startFor(bigPath, "dropped.bin");
  try {
    const session = await trade(handoff.port, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
    let markDropped: () => void = () => {};
    const dropped = new Promise<void>((resolve) => {
      markDropped = resolve;
    });
    let received = 0;
    const cut = new Promise<{ complete: boolean }>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: handoff.port,
          path: HANDOFF_FILE,
          headers: { host: `127.0.0.1:${handoff.port}`, origin: ORIGIN, ...auth },
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          // Unread until the drop has been answered, so the command waits on back-pressure.
          res.pause();
          res.on("error", () => {});
          res.on("data", (chunk: Buffer) => {
            received += chunk.length;
          });
          res.on("close", () => resolve({ complete: res.complete }));
          dropped.then(() => res.resume(), reject);
        },
      );
      req.on("error", () => {});
      req.end();
    });
    // Let the answer's headers arrive and the command fill the socket.
    await delay(100);
    assert.equal(await state(handoff.done), "pending");
    assert.equal(handoff.fileStarted, true);
    const reply = await send(handoff.port, { path: HANDOFF_DROP, headers: auth });
    assert.equal(reply.status, 204);
    assert.equal(reply.body, "");
    markDropped();
    assert.equal(await handoff.done, "dropped");
    // The answer had begun, so the command warns of a theft (decision 0077).
    assert.equal(handoff.fileStarted, true);
    const download = await cut;
    assert.equal(download.complete, false);
    assert.ok(received < big.length, `${received} of ${big.length}`);
  } finally {
    await handoff.close();
    await rm(bigPath, { force: true });
  }
});

test("a drop without the session token is refused and counts", async () => {
  const handoff = await start();
  try {
    // Before any trade: no token, and the address token, are both wrong tokens for /drop.
    const before = [{}, { authorization: `Bearer ${handoff.token}` }];
    for (const headers of before) {
      const reply = await send(handoff.port, { path: HANDOFF_DROP, headers });
      assert.equal(reply.status, 403);
      assert.equal(reply.body, "");
      assert.equal(reply.headers["access-control-allow-origin"], undefined);
    }
    assert.equal(await state(handoff.done), "pending");
    await trade(handoff.port, handoff.token);
    const after = [
      { authorization: `Bearer ${handoff.token}` },
      { authorization: `Bearer ${newToken()}` },
    ];
    assert.equal(before.length + after.length + 1, MAX_REFUSALS);
    for (const headers of after) {
      const reply = await send(handoff.port, { path: HANDOFF_DROP, headers });
      assert.equal(reply.status, 403);
      assert.equal(reply.body, "");
    }
    assert.equal(await state(handoff.done), "pending");
    // The fifth wrong token, on /file, ends it: both paths count toward one limit.
    const last = await send(handoff.port, { headers: {} });
    assert.equal(last.status, 403);
    assert.equal(await handoff.done, "refused");
  } finally {
    await handoff.close();
  }
});

test("a drop after the file was handed changes nothing and doesn't count", async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    const reply = await send(handoff.port, { headers: { authorization: `Bearer ${session}` } });
    assert.equal(reply.status, 200);
    assert.equal(await handoff.done, "handed");
    for (let i = 0; i < MAX_REFUSALS + 1; i++) {
      const late = await send(handoff.port, {
        path: HANDOFF_DROP,
        headers: { authorization: `Bearer ${i % 2 ? session : newToken()}` },
      });
      assert.equal(late.status, 403);
      assert.equal(late.body, "");
    }
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("refused after the file started to go out still says it started", {
  timeout: 10_000,
}, async () => {
  // Larger than the loopback socket buffers, so the download stays under way while unread.
  const big = Buffer.alloc(32 * 1024 * 1024, 9);
  const bigPath = join(dir, "refused.bin");
  await writeFile(bigPath, big);
  const handoff = await startFor(bigPath, "refused.bin");
  try {
    assert.equal(handoff.fileStarted, false);
    const session = await trade(handoff.port, handoff.token);
    const download = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: handoff.port,
          path: HANDOFF_FILE,
          headers: {
            host: `127.0.0.1:${handoff.port}`,
            origin: ORIGIN,
            authorization: `Bearer ${session}`,
          },
        },
        resolve,
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(download.statusCode, 200);
    download.pause();
    download.on("error", () => {});
    assert.equal(handoff.fileStarted, true);
    // Someone else, or the same holder, then sends wrong tokens until the handoff gives up.
    for (let i = 0; i < MAX_REFUSALS; i++) {
      const reply = await send(handoff.port, {
        headers: { authorization: `Bearer ${newToken()}` },
      });
      assert.equal(reply.status, 403);
    }
    assert.equal(await handoff.done, "refused");
    assert.equal(handoff.fileStarted, true);
    download.destroy();
  } finally {
    await handoff.close();
    await rm(bigPath, { force: true });
  }
});

test("a handoff refused before any GET /file says the file never started", async () => {
  const handoff = await start();
  try {
    await trade(handoff.port, handoff.token);
    for (let i = 0; i < MAX_REFUSALS; i++) {
      await send(handoff.port, { headers: {} });
    }
    assert.equal(await handoff.done, "refused");
    assert.equal(handoff.fileStarted, false);
  } finally {
    await handoff.close();
  }
});
