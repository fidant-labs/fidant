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
import { type ClientRequest, type IncomingMessage, request, ServerResponse } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  formatHandoffRange,
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_HOLD,
  HANDOFF_MAX_RANGE,
  HANDOFF_NAME_HEADER,
  HANDOFF_SESSION,
  HANDOFF_SIZE_HEADER,
  HANDOFF_TOKEN_PATTERN,
} from "@fidant/protocol";
import { type HandoffOptions, MAX_REFUSALS, newToken, startHandoff } from "./handoff.ts";
import { errorReason } from "./printable.ts";

const ORIGIN = "https://fidant.test";
const CONTENT = "hello from the terminal\n";
const EXPOSED = "content-range, x-fidant-name, x-fidant-size";
const PATHS = [HANDOFF_SESSION, HANDOFF_HOLD, HANDOFF_FILE, HANDOFF_DROP];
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
async function startFor(filePath: string, name: string, extra: Partial<HandoffOptions> = {}) {
  const file = await open(filePath);
  const { size, mtimeMs } = await file.stat();
  return startHandoff({ file, name, size, mtimeMs, origin: ORIGIN, ...extra });
}

const start = () => startFor(path, "notes ä.txt");

/** A file that measures as given and reads as `read` does, for tests that steer the reads. */
function fakeFile(
  size: number,
  mtimeMs: number,
  read: (buffer: Buffer, offset: number, length: number, position: number) => Promise<unknown>,
  stat: () => Promise<{ size: number; mtimeMs: number }> = () => Promise.resolve({ size, mtimeMs }),
): FileHandle {
  return { read, stat, close: () => Promise.resolve() } as unknown as FileHandle;
}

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

/** "pending" while the handoff runs, else how it ended. */
async function state(done: Promise<string>): Promise<string> {
  return Promise.race([done, delay(50, "pending")]);
}

interface Hold {
  res: IncomingMessage;
  req: ClientRequest;
  /** Settles once the hold's connection closed. */
  closed: Promise<void>;
  /** The heartbeat bytes that came so far. */
  received(): string;
  /** Lets go of the file, as the page does by aborting the hold. */
  letGo(): void;
}

/** Opens the hold with the session token, as the page does, and resolves with its headers. */
function openHold(port: number, session: string): Promise<Hold> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1",
      port,
      path: HANDOFF_HOLD,
      headers: { host: `127.0.0.1:${port}`, origin: ORIGIN, authorization: `Bearer ${session}` },
    });
    const closed = new Promise<void>((done) => req.on("close", () => done()));
    req.on("error", () => {});
    req.on("response", (res) => {
      let received = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        received += chunk;
      });
      res.on("error", () => {});
      resolve({ res, req, closed, received: () => received, letGo: () => req.destroy() });
    });
    req.on("error", reject);
    req.end();
  });
}

interface Download {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  contentLength: number;
  body: Buffer;
  /** Whether the whole body came, as Content-Length announced it. */
  complete: boolean;
}

/** GET /file with the session token and the given Range, keeping whatever body comes, even a cut one. */
function readRange(port: number, session: string, range: string | undefined): Promise<Download> {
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
          ...(range === undefined ? {} : { range }),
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
            headers: res.headers,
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

/** Reads bytes `start` to `end` inclusive, as one range. */
const read = (port: number, session: string, start: number, end: number) =>
  readRange(port, session, formatHandoffRange(start, end));

/** Trades the address token, opens the hold and reads the whole small file, as the page does. */
async function takeFile(port: number, token: string): Promise<{ session: string; hold: Hold }> {
  const session = await trade(port, token);
  const hold = await openHold(port, session);
  assert.equal(hold.res.statusCode, 200);
  const reply = await read(port, session, 0, CONTENT.length - 1);
  assert.equal(reply.status, 206);
  assert.equal(reply.body.toString(), CONTENT);
  return { session, hold };
}

/** Writes a file with a fixed modification time, so a later change shows whatever the clock's grain. */
async function fileWith(name: string, content: string | Buffer): Promise<string> {
  const filePath = join(dir, name);
  await writeFile(filePath, content);
  await utimes(filePath, 1_000_000, 1_000_000);
  return filePath;
}

/** Bytes that differ from their neighbours, so a range read from the wrong place shows. */
function patterned(length: number): Buffer {
  const content = Buffer.alloc(length);
  for (let i = 0; i < length; i += 1) {
    content[i] = (i * 7 + (i >> 8)) % 251;
  }
  return content;
}

test("the page takes the file with the hold, reads it in ranges and lets go of it", async () => {
  const handoff = await start();
  try {
    for (const path of PATHS) {
      const preflight = await send(handoff.port, { method: "OPTIONS", path });
      assert.equal(preflight.status, 204, path);
      assert.equal(preflight.headers["access-control-allow-origin"], ORIGIN, path);
      assert.equal(preflight.headers["access-control-allow-headers"], "authorization, range", path);
      assert.equal(preflight.headers["access-control-allow-methods"], "GET", path);
      assert.equal(preflight.headers["access-control-allow-private-network"], "true", path);
      assert.equal(preflight.headers["access-control-max-age"], "60", path);
    }

    const session = await trade(handoff.port, handoff.token);
    assert.notEqual(session, handoff.token);
    assert.equal(await Promise.race([handoff.taken.then(() => "taken"), delay(50, "no")]), "no");
    const hold = await openHold(handoff.port, session);
    assert.equal(hold.res.statusCode, 200);
    assert.equal(hold.res.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(hold.res.headers["access-control-expose-headers"], EXPOSED);
    assert.equal(hold.res.headers["cache-control"], "no-store");
    assert.equal(hold.res.headers["content-length"], undefined);
    assert.equal(decodeURIComponent(String(hold.res.headers[HANDOFF_NAME_HEADER])), "notes ä.txt");
    assert.equal(hold.res.headers[HANDOFF_SIZE_HEADER], String(CONTENT.length));
    await handoff.taken;

    const whole = await read(handoff.port, session, 0, CONTENT.length - 1);
    assert.equal(whole.status, 206);
    assert.ok(whole.complete);
    assert.equal(whole.body.toString(), CONTENT);
    assert.equal(whole.contentLength, CONTENT.length);
    assert.equal(whole.headers["content-range"], `bytes 0-${CONTENT.length - 1}/${CONTENT.length}`);
    assert.equal(whole.headers["access-control-allow-origin"], ORIGIN);
    assert.equal(whole.headers["access-control-expose-headers"], EXPOSED);
    assert.equal(whole.headers["cache-control"], "no-store");
    const part = await read(handoff.port, session, 6, 9);
    assert.equal(part.status, 206);
    assert.equal(part.body.toString(), CONTENT.slice(6, 10));
    assert.equal(part.headers["content-range"], `bytes 6-9/${CONTENT.length}`);
    // Reading the whole file changes nothing: the page holds it until it lets go.
    assert.equal(await state(handoff.done), "pending");

    hold.letGo();
    assert.equal(await handoff.done, "handed");
    for (const path of [HANDOFF_HOLD, HANDOFF_FILE]) {
      const late = await send(handoff.port, {
        path,
        headers: { authorization: `Bearer ${session}`, range: "bytes=0-1" },
      });
      assert.equal(late.status, 403, path);
      assert.equal(late.body, "", path);
    }
  } finally {
    await handoff.close();
  }
});

test("no answer is ever the whole file with 200", async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    const before = await readRange(handoff.port, session, undefined);
    assert.equal(before.status, 403);
    const hold = await openHold(handoff.port, session);
    for (const range of [undefined, "", "bytes=0-"]) {
      const reply = await readRange(handoff.port, session, range);
      assert.equal(reply.status, 416, String(range));
      assert.equal(reply.body.length, 0, String(range));
    }
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("the address token never gets the hold or the file", async () => {
  const handoff = await start();
  try {
    const auth = { authorization: `Bearer ${handoff.token}`, range: "bytes=0-1" };
    for (const path of [HANDOFF_HOLD, HANDOFF_FILE]) {
      const before = await send(handoff.port, { path, headers: auth });
      assert.equal(before.status, 403, path);
    }
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    try {
      for (const path of [HANDOFF_HOLD, HANDOFF_FILE]) {
        const after = await send(handoff.port, { path, headers: auth });
        assert.equal(after.status, 403, path);
        assert.equal(after.body, "", path);
      }
    } finally {
      hold.letGo();
    }
  } finally {
    await handoff.close();
  }
});

test("a second use of the address token stops the handoff and cuts the hold", {
  timeout: 5000,
}, async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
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
    // The first session's hold is cut, and it gets nothing more.
    await hold.closed;
    assert.equal(hold.res.complete, false);
    const reply = await read(handoff.port, session, 0, 1);
    assert.equal(reply.status, 403);
    assert.equal(reply.body.length, 0);
  } finally {
    await handoff.close();
  }
});

test("stray requests without a token to guess never end the handoff", async () => {
  const handoff = await start();
  try {
    const right = { authorization: `Bearer ${handoff.token}` };
    const evil = "https://evil.test";
    const stray: { method?: string; path?: string; headers?: Record<string, string> }[] = [];
    for (const path of PATHS) {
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
      { path: "/hold/", headers: { authorization: `Bearer ${newToken()}` } },
      { path: "/favicon.ico" },
    );
    assert.equal(stray.length, 37);
    for (const options of stray) {
      const reply = await send(handoff.port, options);
      assert.ok(reply.status === 204 || reply.status >= 400, JSON.stringify(options));
      assert.equal(reply.body, "", JSON.stringify(options));
      assert.equal(reply.headers["cache-control"], "no-store", JSON.stringify(options));
    }
    assert.equal(await state(handoff.done), "pending");
    const { hold } = await takeFile(handoff.port, handoff.token);
    hold.letGo();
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

test(`${MAX_REFUSALS} wrong or missing session tokens end the handoff and cut the hold`, async () => {
  const handoff = await start();
  try {
    // No session yet: even the address token is a wrong token for the hold.
    const early = await send(handoff.port, {
      path: HANDOFF_HOLD,
      headers: { authorization: `Bearer ${handoff.token}` },
    });
    assert.equal(early.status, 403);
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    const wrong = [
      {
        path: HANDOFF_FILE,
        headers: { authorization: `Bearer ${handoff.token}`, range: "bytes=0-1" },
      },
      { path: HANDOFF_HOLD, headers: {} },
      {
        path: HANDOFF_FILE,
        headers: { authorization: `Bearer ${newToken()}`, range: "bytes=0-1" },
      },
      { path: HANDOFF_HOLD, headers: { authorization: "Basic x" } },
    ];
    assert.equal(wrong.length + 1, MAX_REFUSALS);
    for (const options of wrong) {
      assert.equal(await state(handoff.done), "pending");
      const reply = await send(handoff.port, options);
      assert.equal(reply.status, 403);
      assert.equal(reply.body, "");
    }
    assert.equal(await handoff.done, "refused");
    await hold.closed;
    assert.equal(hold.res.complete, false);
  } finally {
    await handoff.close();
  }
});

test("preflights never count, on any path", async () => {
  const handoff = await start();
  try {
    for (let i = 0; i < MAX_REFUSALS + 2; i++) {
      for (const path of PATHS) {
        const reply = await send(handoff.port, { method: "OPTIONS", path });
        assert.equal(reply.status, 204);
        assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
      }
    }
    assert.equal(await state(handoff.done), "pending");
    const { hold } = await takeFile(handoff.port, handoff.token);
    hold.letGo();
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
        for (const path of PATHS) {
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
    const auth = { authorization: `Bearer ${session}`, range: "bytes=0-1" };
    for (const method of ["POST", "PUT", "DELETE"]) {
      for (const path of [HANDOFF_HOLD, HANDOFF_FILE, HANDOFF_DROP]) {
        const reply = await send(handoff.port, { method, path, headers: auth });
        assert.equal(reply.status, 405, `${method} ${path}`);
        assert.equal(reply.headers.allow, "GET");
        assert.equal(reply.body, "");
      }
    }
    const hold = await openHold(handoff.port, session);
    assert.equal(hold.res.statusCode, 200);
    const reply = await read(handoff.port, session, 0, CONTENT.length - 1);
    assert.equal(reply.status, 206);
    assert.equal(reply.body.toString(), CONTENT);
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a second hold gets 403 and doesn't count", async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    for (let i = 0; i < MAX_REFUSALS + 1; i++) {
      const again = await send(handoff.port, {
        path: HANDOFF_HOLD,
        headers: { authorization: `Bearer ${session}` },
      });
      assert.equal(again.status, 403);
      assert.equal(again.body, "");
    }
    assert.equal(await state(handoff.done), "pending");
    // The first hold still serves ranges.
    const reply = await read(handoff.port, session, 0, 4);
    assert.equal(reply.status, 206);
    assert.equal(reply.body.toString(), CONTENT.slice(0, 5));
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a range before the hold is open gets 403 and doesn't count", async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    for (let i = 0; i < MAX_REFUSALS + 1; i++) {
      const early = await read(handoff.port, session, 0, 1);
      assert.equal(early.status, 403);
      assert.equal(early.body.length, 0);
    }
    assert.equal(await state(handoff.done), "pending");
    const hold = await openHold(handoff.port, session);
    const reply = await read(handoff.port, session, 0, 1);
    assert.equal(reply.status, 206);
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a missing or wrong range gets an empty 416 and doesn't count", async () => {
  const size = HANDOFF_MAX_RANGE + 10;
  const content = patterned(size);
  const handoff = await startFor(await fileWith("ranges.bin", content), "ranges.bin");
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    const wrong = [
      undefined,
      "",
      "bytes=0-",
      "bytes=-5",
      "bytes=0-1,4-5",
      "bytes=5-2",
      "bytes=00-1",
      "bytes= 0-1",
      "items=0-1",
      `bytes=0-${size}`,
      `bytes=${size}-${size}`,
      // One byte over the cap.
      `bytes=0-${HANDOFF_MAX_RANGE}`,
    ];
    assert.ok(wrong.length > MAX_REFUSALS);
    for (const range of wrong) {
      const reply = await readRange(handoff.port, session, range);
      assert.equal(reply.status, 416, String(range));
      assert.equal(reply.body.length, 0, String(range));
      assert.equal(reply.headers["content-range"], undefined, String(range));
      assert.equal(reply.headers["cache-control"], "no-store", String(range));
    }
    assert.equal(await state(handoff.done), "pending");
    // Exactly the cap, and the last byte, are fine.
    const cap = await read(handoff.port, session, 0, HANDOFF_MAX_RANGE - 1);
    assert.equal(cap.status, 206);
    assert.ok(cap.body.equals(content.subarray(0, HANDOFF_MAX_RANGE)));
    const last = await read(handoff.port, session, size - 1, size - 1);
    assert.equal(last.status, 206);
    assert.ok(last.body.equals(content.subarray(size - 1)));
    assert.equal(last.headers["content-range"], `bytes ${size - 1}-${size - 1}/${size}`);
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("ranges read at the same time each get exactly their bytes", { timeout: 10_000 }, async () => {
  const size = 3 * 1024 * 1024 + 123;
  const content = patterned(size);
  const handoff = await startFor(await fileWith("together.bin", content), "together.bin");
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    const ranges: [number, number][] = [
      [0, size - 1],
      [0, 0],
      [1, 65_536],
      [65_535, 200_000],
      [1_000_000, 1_049_151],
      [size - 49_152, size - 1],
      [size - 1, size - 1],
      [2_000_000, 3_000_000],
    ];
    const replies = await Promise.all(ranges.map(([a, b]) => read(handoff.port, session, a, b)));
    for (const [i, [a, b]] of ranges.entries()) {
      const reply = replies[i];
      assert.ok(reply);
      assert.equal(reply.status, 206, `${a}-${b}`);
      assert.ok(reply.complete, `${a}-${b}`);
      assert.equal(reply.contentLength, b - a + 1, `${a}-${b}`);
      assert.equal(reply.headers["content-range"], `bytes ${a}-${b}/${size}`);
      assert.ok(reply.body.equals(content.subarray(a, b + 1)), `${a}-${b}`);
    }
    assert.equal(await state(handoff.done), "pending");
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("an empty file is held with size 0, and every range gets 416", async () => {
  const handoff = await startFor(await fileWith("empty.txt", ""), "empty.txt");
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    assert.equal(hold.res.statusCode, 200);
    assert.equal(hold.res.headers[HANDOFF_SIZE_HEADER], "0");
    const reply = await readRange(handoff.port, session, "bytes=0-0");
    assert.equal(reply.status, 416);
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("the hold gets a heartbeat byte now and then", async () => {
  const handoff = await startFor(path, "notes.txt", { heartbeatMs: 20 });
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    while (hold.received().length < 3) {
      await delay(10);
    }
    assert.match(hold.received(), /^ +$/);
    assert.equal(await state(handoff.done), "pending");
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("the hold's first byte comes with its headers, not at the first heartbeat", async () => {
  const handoff = await startFor(path, "notes.txt");
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    for (let i = 0; i < 100 && hold.received() === ""; i++) {
      await delay(10);
    }
    assert.equal(hold.received(), " ");
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a hold outlasts the server's request, header and keep-alive timeouts", {
  timeout: 10_000,
}, async () => {
  const handoff = await startFor(path, "notes.txt", {
    server: {
      requestTimeout: 100,
      headersTimeout: 50,
      keepAliveTimeout: 50,
      connectionsCheckingInterval: 20,
    },
  });
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    let closed = false;
    void hold.closed.then(() => {
      closed = true;
    });
    // The lowered timeouts are live: a request whose headers never finish is cut.
    const slow = connect(handoff.port, "127.0.0.1");
    slow.on("error", () => {});
    // Read, so the socket sees the server's end.
    slow.resume();
    slow.write(`GET ${HANDOFF_HOLD} HTTP/1.1\r\nhost: 127.0.0.1:${handoff.port}\r\n`);
    await new Promise((resolve) => slow.on("close", resolve));
    await delay(600);
    assert.equal(closed, false);
    assert.equal(await state(handoff.done), "pending");
    const reply = await read(handoff.port, session, 0, CONTENT.length - 1);
    assert.equal(reply.status, 206);
    assert.equal(reply.body.toString(), CONTENT);
    hold.letGo();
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
  test(`a file that ${what} after the start cuts the range and the hold`, async () => {
    const filePath = await fileWith("changing.txt", CONTENT);
    const handoff = await startFor(filePath, "changing.txt");
    try {
      const session = await trade(handoff.port, handoff.token);
      const hold = await openHold(handoff.port, session);
      await change(filePath);
      const reply = await read(handoff.port, session, 0, CONTENT.length - 1);
      assert.equal(reply.status, 206);
      assert.equal(reply.contentLength, CONTENT.length);
      assert.equal(reply.complete, false);
      assert.equal(await handoff.done, "changed");
      await hold.closed;
    } finally {
      await handoff.close();
    }
  });
}

test("a file that changes while a range is read cuts that range", { timeout: 10_000 }, async () => {
  const piece = 64 * 1024;
  const content = patterned(3 * piece);
  const size = content.length;
  // A file whose reads wait until the test lets them go, and whose modification time moves
  // between the first read and the last.
  const waiting: (() => void)[] = [];
  let mtimeMs = 1_000_000;
  const file = fakeFile(
    size,
    mtimeMs,
    (buffer, offset, length, position) =>
      new Promise((resolve) => {
        waiting.push(() => {
          const bytesRead = content.copy(buffer, offset, position, position + length);
          resolve({ bytesRead, buffer });
        });
      }),
    () => Promise.resolve({ size, mtimeMs }),
  );
  const handoff = await startHandoff({ file, name: "moving.bin", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    const reply = read(handoff.port, session, 0, size - 1);
    while (waiting.length < 1) {
      await delay(5);
    }
    waiting.shift()?.();
    mtimeMs = 2_000_000;
    for (let lets = 0; lets < 2; lets += 1) {
      while (waiting.length < 1) {
        await delay(5);
      }
      waiting.shift()?.();
    }
    const cut = await reply;
    assert.equal(cut.status, 206);
    assert.equal(cut.complete, false);
    assert.ok(cut.body.length < size);
    assert.equal(await handoff.done, "changed");
    await hold.closed;
  } finally {
    await handoff.close();
  }
});

test("a range that breaks off can be read again while the hold is open", {
  timeout: 10_000,
}, async () => {
  const content = patterned(HANDOFF_MAX_RANGE);
  const handoff = await startFor(await fileWith("retry.bin", content), "retry.bin");
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    // The first read drops its connection on the first chunk.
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
            range: formatHandoffRange(0, content.length - 1),
          },
        },
        (res) => {
          assert.equal(res.statusCode, 206);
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
    const reply = await read(handoff.port, session, 0, content.length - 1);
    assert.equal(reply.status, 206);
    assert.ok(reply.complete);
    assert.ok(reply.body.equals(content));
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a read error while serving a range ends the handoff as failed and cuts the hold", async () => {
  const size = CONTENT.length;
  const mtimeMs = 1_000_000;
  // A file that measures fine but whose read fails, as a disk error would.
  const file = fakeFile(size, mtimeMs, () =>
    Promise.reject(Object.assign(new Error("i/o error"), { code: "EIO" })),
  );
  const handoff = await startHandoff({ file, name: "notes.txt", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    const reply = await read(handoff.port, session, 0, size - 1);
    assert.equal(reply.status, 206);
    assert.equal(reply.complete, false);
    assert.equal(await handoff.done, "failed");
    assert.deepEqual(handoff.failure, { during: "read", reason: "EIO" });
    await hold.closed;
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
  const file = fakeFile(size, mtimeMs, (buffer, offset, length, position) => {
    reads += 1;
    if (reads > 1) {
      return Promise.reject(eio());
    }
    const bytesRead = content.copy(buffer, offset, position, position + length);
    return Promise.resolve({ bytesRead, buffer });
  });
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  const handoff = await startHandoff({ file, name: "drain.bin", size, mtimeMs, origin: ORIGIN });
  const session = await trade(handoff.port, handoff.token);
  const hold = await openHold(handoff.port, session);
  // The answer holds its bytes back for a while, as a page that stops reading would make it, so
  // the write reports a full buffer and the drain comes late, however much the system takes.
  const write = ServerResponse.prototype.write;
  ServerResponse.prototype.write = function (this: ServerResponse, ...args: unknown[]) {
    this.cork();
    setTimeout(() => this.uncork(), 200).unref();
    return (write as (...all: unknown[]) => boolean).apply(this, args);
  } as typeof write;
  try {
    // The page takes the headers and then stops reading the body, so the answer fills up.
    const req = request({
      host: "127.0.0.1",
      port: handoff.port,
      path: HANDOFF_FILE,
      headers: {
        host: `127.0.0.1:${handoff.port}`,
        origin: ORIGIN,
        authorization: `Bearer ${session}`,
        range: formatHandoffRange(0, size - 1),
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
    hold.letGo();
    await handoff.close();
  }
});

test("the read of each next piece starts before the piece before it is written", async () => {
  const piece = 64 * 1024;
  const content = patterned(3 * piece + 100);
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
  const handoff = await startHandoff({ file, name: "overlap.bin", size, mtimeMs, origin: ORIGIN });
  const session = await trade(handoff.port, handoff.token);
  const hold = await openHold(handoff.port, session);
  // How many reads had been asked for when each piece was written; the hold writes nothing here.
  const asked: number[] = [];
  const write = ServerResponse.prototype.write;
  ServerResponse.prototype.write = function (this: ServerResponse, ...args: unknown[]) {
    asked.push(reads);
    return (write as (...all: unknown[]) => boolean).apply(this, args);
  } as typeof write;
  try {
    const reply = await read(handoff.port, session, 0, size - 1);
    assert.ok(reply.complete);
    assert.ok(reply.body.equals(content));
    // Pieces 1 to 3 go out with write, each once the next read was asked for; the last with end.
    assert.deepEqual(asked, [2, 3, 4]);
  } finally {
    ServerResponse.prototype.write = write;
    hold.letGo();
    await handoff.close();
  }
});

test("only the bytes each read reports are sent, from where the last read stopped", async () => {
  const content = patterned(150_000);
  const size = content.length;
  const mtimeMs = 1_000_000;
  // A file whose reads fill at most 1000 bytes of the piece asked for and the rest with 0xff, a
  // byte the content never has.
  const positions: number[] = [];
  const file = fakeFile(size, mtimeMs, (buffer, offset, length, position) => {
    positions.push(position);
    buffer.fill(0xff, offset, offset + length);
    const bytesRead = content.copy(buffer, offset, position, position + Math.min(length, 1000));
    return Promise.resolve({ bytesRead, buffer });
  });
  const handoff = await startHandoff({ file, name: "short.bin", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    const from = 500;
    const reply = await read(handoff.port, session, from, size - 1);
    assert.ok(reply.complete);
    assert.equal(reply.body.length, size - from);
    assert.ok(reply.body.equals(content.subarray(from)));
    assert.equal(reply.body.includes(0xff), false);
    assert.deepEqual(
      positions,
      Array.from({ length: Math.ceil((size - from) / 1000) }, (_, i) => from + i * 1000),
    );
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("a range that breaks off while its read is pending never sends that read", {
  timeout: 10_000,
}, async () => {
  const size = CONTENT.length;
  const mtimeMs = 1_000_000;
  // A file whose reads wait until the test settles them, and which counts its stat calls.
  const reads: { settle: (bytes: Buffer) => void }[] = [];
  let stats = 0;
  const file = fakeFile(
    size,
    mtimeMs,
    (buffer, offset, length) =>
      new Promise((resolve) => {
        reads.push({
          settle: (bytes) => {
            const bytesRead = bytes.copy(buffer, offset, 0, length);
            resolve({ bytesRead, buffer });
          },
        });
      }),
    () => {
      stats += 1;
      return Promise.resolve({ size, mtimeMs });
    },
  );
  const until = async (done: () => boolean) => {
    while (!done()) {
      await delay(5);
    }
  };
  const handoff = await startHandoff({ file, name: "notes.txt", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const hold = await openHold(handoff.port, session);
    // The first range gets its headers, then breaks off while its read is still pending.
    const first = request({
      host: "127.0.0.1",
      port: handoff.port,
      path: HANDOFF_FILE,
      headers: {
        host: `127.0.0.1:${handoff.port}`,
        origin: ORIGIN,
        authorization: `Bearer ${session}`,
        range: formatHandoffRange(0, size - 1),
      },
    });
    first.on("error", () => {});
    const headers = new Promise<IncomingMessage>((resolve) => first.on("response", resolve));
    first.end();
    assert.equal((await headers).statusCode, 206);
    await until(() => reads.length === 1);
    first.destroy();
    // Let the command see the break-off.
    await delay(50);

    // The second range starts its own read.
    const second = read(handoff.port, session, 0, size - 1);
    await until(() => reads.length === 2);

    // The first read ends only now, with bytes that must go nowhere.
    const marker = Buffer.alloc(size, "!");
    reads[0]?.settle(marker);
    await delay(50);
    assert.equal(stats, 0, "the broken-off answer went on after its read");
    reads[1]?.settle(Buffer.from(CONTENT));

    const reply = await second;
    assert.equal(reply.status, 206);
    assert.ok(reply.complete);
    assert.equal(reply.body.toString(), CONTENT);
    assert.equal(reply.body.includes(marker), false);
    assert.equal(stats, 1);
    hold.letGo();
    assert.equal(await handoff.done, "handed");
  } finally {
    await handoff.close();
  }
});

test("the preflights for /hold and /drop answer as the one for /file", async () => {
  const handoff = await start();
  try {
    const file = await send(handoff.port, { method: "OPTIONS", path: HANDOFF_FILE });
    for (const path of [HANDOFF_HOLD, HANDOFF_DROP]) {
      const other = await send(handoff.port, { method: "OPTIONS", path });
      assert.equal(other.status, 204, path);
      assert.equal(other.body, "", path);
      for (const header of [
        "access-control-allow-origin",
        "access-control-allow-methods",
        "access-control-allow-headers",
        "access-control-allow-private-network",
        "access-control-max-age",
        "cache-control",
        "vary",
      ]) {
        assert.equal(other.headers[header], file.headers[header], `${path} ${header}`);
      }
    }
    assert.equal(file.headers["access-control-allow-headers"], "authorization, range");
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
    // No hold opened, so the command has nothing to warn of (decisions 0078 and 0083).
    assert.equal(handoff.fileStarted, false);
    // Ended: neither the hold, the file nor a second drop gets anything now.
    for (const path of [HANDOFF_HOLD, HANDOFF_FILE, HANDOFF_DROP]) {
      const late = await send(handoff.port, { path, headers: { ...auth, range: "bytes=0-1" } });
      assert.equal(late.status, 403, path);
      assert.equal(late.body, "", path);
    }
    assert.equal(
      await Promise.race([handoff.taken.then(() => "taken"), delay(50, "never")]),
      "never",
    );
  } finally {
    await handoff.close();
  }
});

test("a drop after the hold opened cuts it and a range on its way, and ends as dropped", {
  timeout: 10_000,
}, async () => {
  const size = 3 * 64 * 1024;
  const mtimeMs = 1_000_000;
  // Reads that never end, so the range stays on its way until the drop cuts it.
  let reads = 0;
  const file = fakeFile(size, mtimeMs, () => {
    reads += 1;
    return new Promise(() => {});
  });
  const handoff = await startHandoff({ file, name: "dropped.bin", size, mtimeMs, origin: ORIGIN });
  try {
    const session = await trade(handoff.port, handoff.token);
    const auth = { authorization: `Bearer ${session}` };
    assert.equal(handoff.fileStarted, false);
    const hold = await openHold(handoff.port, session);
    await handoff.taken;
    assert.equal(handoff.fileStarted, true);
    const range = read(handoff.port, session, 0, size - 1);
    while (reads < 1) {
      await delay(5);
    }
    const reply = await send(handoff.port, { path: HANDOFF_DROP, headers: auth });
    assert.equal(reply.status, 204);
    assert.equal(reply.body, "");
    // The hold closing on the drop doesn't make it "handed".
    assert.equal(await handoff.done, "dropped");
    // The hold had opened, so the command warns of a theft (decisions 0078 and 0083).
    assert.equal(handoff.fileStarted, true);
    await hold.closed;
    assert.equal(hold.res.complete, false);
    const cut = await range;
    assert.equal(cut.status, 206);
    assert.equal(cut.complete, false);
    assert.equal(cut.body.length, 0);
  } finally {
    await handoff.close();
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
    // The fifth wrong token, on /file, ends it: all paths count toward one limit.
    const last = await send(handoff.port, { headers: {} });
    assert.equal(last.status, 403);
    assert.equal(await handoff.done, "refused");
  } finally {
    await handoff.close();
  }
});

test("a drop after the page let go changes nothing and doesn't count", async () => {
  const handoff = await start();
  try {
    const { session, hold } = await takeFile(handoff.port, handoff.token);
    hold.letGo();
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

test("closing the handoff cuts the hold without ending it as handed", async () => {
  const handoff = await start();
  const { hold } = await takeFile(handoff.port, handoff.token);
  await handoff.close();
  await hold.closed;
  assert.equal(await state(handoff.done), "pending");
});

test("refused after the hold opened still says the file started to go out", async () => {
  const handoff = await start();
  try {
    assert.equal(handoff.fileStarted, false);
    const { hold } = await takeFile(handoff.port, handoff.token);
    assert.equal(handoff.fileStarted, true);
    // Someone else, or the same holder, then sends wrong tokens until the handoff gives up.
    for (let i = 0; i < MAX_REFUSALS; i++) {
      const reply = await send(handoff.port, {
        headers: { authorization: `Bearer ${newToken()}` },
      });
      assert.equal(reply.status, 403);
    }
    assert.equal(await handoff.done, "refused");
    await hold.closed;
    assert.equal(handoff.fileStarted, true);
  } finally {
    await handoff.close();
  }
});

test("a handoff refused before any hold says the file never started", async () => {
  const handoff = await start();
  try {
    const session = await trade(handoff.port, handoff.token);
    // A range with the session token but no hold is refused without counting, and starts nothing.
    const early = await read(handoff.port, session, 0, 1);
    assert.equal(early.status, 403);
    for (let i = 0; i < MAX_REFUSALS; i++) {
      await send(handoff.port, { headers: {} });
    }
    assert.equal(await handoff.done, "refused");
    assert.equal(handoff.fileStarted, false);
  } finally {
    await handoff.close();
  }
});
