import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDOFF_DROP, HANDOFF_NAME_HEADER, HANDOFF_SESSION } from "@fidant/protocol";
import { blocksLoopback, startLocalHandoff, takesHandoff } from "./local-file.ts";

const TOKEN = `${"a".repeat(42)}_`;

const SESSION = `${"b".repeat(42)}-`;

const HANDOFF = { port: 4321, token: TOKEN };

interface Asked {
  url: string;
  init: RequestInit | undefined;
}

/** A command that trades the token for SESSION and answers the file to SESSION only. */
function command(asked: Asked[], file: () => Response = () => named("data")): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    if (url.endsWith(HANDOFF_SESSION)) {
      return auth === `Bearer ${TOKEN}`
        ? new Response(SESSION)
        : new Response(null, { status: 403 });
    }
    if (url.endsWith(HANDOFF_DROP)) {
      return new Response(null, { status: 204 });
    }
    return auth === `Bearer ${SESSION}` ? file() : new Response(null, { status: 403 });
  }) as typeof fetch;
}

const named = (body: string) =>
  new Response(body, { headers: { [HANDOFF_NAME_HEADER]: encodeURIComponent("ä b.txt") } });

/** A promise with its resolve outside. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * A command whose answers to the trade and the file wait until released. Each held fetch rejects
 * when its signal aborts, as a browser's does.
 */
function heldCommand(
  asked: Asked[],
  trade: Promise<Response>,
  dropFetch?: () => Promise<Response>,
) {
  const held = (init: RequestInit | undefined, answer: Promise<Response>) =>
    new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      answer.then(resolve, reject);
    });
  return (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    if (url.endsWith(HANDOFF_SESSION)) {
      return held(init, trade);
    }
    if (url.endsWith(HANDOFF_DROP)) {
      return dropFetch ? dropFetch() : new Response(null, { status: 204 });
    }
    return held(init, new Promise<Response>(() => {}));
  }) as typeof fetch;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const drops = (asked: Asked[]) => asked.filter(({ url }) => url.endsWith(HANDOFF_DROP));

const fileFetch = (asked: Asked[]) => asked.find(({ url }) => url.endsWith("/file"));

test("trades the token for a session token, then fetches the file with it", async () => {
  const asked: Asked[] = [];
  const file = await startLocalHandoff(HANDOFF, command(asked)).file;
  assert.deepEqual(
    asked.map(({ url, init }) => [url, init?.headers]),
    [
      ["http://127.0.0.1:4321/session", { authorization: `Bearer ${TOKEN}` }],
      ["http://127.0.0.1:4321/file", { authorization: `Bearer ${SESSION}` }],
    ],
  );
  for (const { init } of asked) {
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.equal(init?.cache, "no-store");
  }
  assert.equal(file.name, "ä b.txt");
  assert.equal(await file.text(), "data");
});

test("rejects a refused trade, a bad session token, a refusal or a reply without a name", async () => {
  const refused = (async () => new Response(null, { status: 403 })) as typeof fetch;
  await assert.rejects(startLocalHandoff(HANDOFF, refused).file);
  const badSession = (async () => new Response("not a token")) as typeof fetch;
  await assert.rejects(startLocalHandoff(HANDOFF, badSession).file);
  const nameless = command([], () => new Response("data"));
  await assert.rejects(startLocalHandoff(HANDOFF, nameless).file);
  const fileRefused = command([], () => new Response(null, { status: 403 }));
  await assert.rejects(startLocalHandoff(HANDOFF, fileRefused).file);
});

test("a drop after the trade cancels the file fetch and tells the command once", async () => {
  const asked: Asked[] = [];
  const handed = startLocalHandoff(
    HANDOFF,
    heldCommand(asked, Promise.resolve(new Response(SESSION))),
  );
  const rejected = assert.rejects(handed.file);
  await settle();
  assert.ok(fileFetch(asked), "the page asked for the file");
  handed.drop();
  handed.drop();
  await rejected;
  await settle();
  assert.equal(handed.dropped, true);
  assert.equal(fileFetch(asked)?.init?.signal?.aborted, true);
  const [drop, ...more] = drops(asked);
  assert.deepEqual(more, []);
  assert.equal(drop?.url, "http://127.0.0.1:4321/drop");
  assert.deepEqual(drop?.init, {
    headers: { authorization: `Bearer ${SESSION}` },
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
});

test("a drop during the trade waits for the session token, then tells the command", async () => {
  const asked: Asked[] = [];
  const trade = deferred<Response>();
  const handed = startLocalHandoff(HANDOFF, heldCommand(asked, trade.promise));
  const rejected = assert.rejects(handed.file);
  await settle();
  handed.drop();
  await settle();
  assert.deepEqual(drops(asked), [], "no session token yet");
  assert.equal(asked[0]?.init?.signal?.aborted, false, "the drop leaves the trade going");
  trade.resolve(new Response(SESSION));
  await rejected;
  await settle();
  assert.equal(fileFetch(asked), undefined, "no file fetch after the drop");
  assert.deepEqual(
    drops(asked).map(({ init }) => init?.headers),
    [{ authorization: `Bearer ${SESSION}` }],
  );
});

test("a drop during a trade that fails tells the command nothing", async () => {
  for (const answer of [new Response(null, { status: 403 }), new Response("not a token")]) {
    const asked: Asked[] = [];
    const trade = deferred<Response>();
    const handed = startLocalHandoff(HANDOFF, heldCommand(asked, trade.promise));
    const rejected = assert.rejects(handed.file);
    handed.drop();
    trade.resolve(answer);
    await rejected;
    await settle();
    assert.deepEqual(drops(asked), []);
  }
});

test("a drop after a failed fetch or after the file was taken tells the command nothing", async () => {
  const asked: Asked[] = [];
  const failed = startLocalHandoff(
    HANDOFF,
    command(asked, () => new Response(null, { status: 500 })),
  );
  await assert.rejects(failed.file);
  failed.drop();
  const taken = startLocalHandoff(HANDOFF, command(asked));
  await taken.file;
  taken.drop();
  await settle();
  assert.deepEqual(drops(asked), []);
  assert.equal(taken.dropped, false);
});

test("closing the page cancels the trade and tells the command nothing", async () => {
  const asked: Asked[] = [];
  const trade = deferred<Response>();
  const handed = startLocalHandoff(HANDOFF, heldCommand(asked, trade.promise));
  const rejected = assert.rejects(handed.file);
  await settle();
  handed.close();
  await rejected;
  assert.equal(asked[0]?.init?.signal?.aborted, true);
  handed.drop();
  await settle();
  assert.deepEqual(drops(asked), []);
  assert.equal(handed.dropped, false);
});

test("a drop request that fails is ignored", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    for (const dropFetch of [
      () => Promise.reject(new TypeError("Failed to fetch")),
      () => {
        throw new TypeError("thrown at once");
      },
    ]) {
      const asked: Asked[] = [];
      const handed = startLocalHandoff(
        HANDOFF,
        heldCommand(asked, Promise.resolve(new Response(SESSION)), dropFetch),
      );
      const rejected = assert.rejects(handed.file);
      await settle();
      handed.drop();
      await rejected;
      await settle();
      assert.equal(drops(asked).length, 1);
    }
    await settle();
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("a handoff is taken only while the person has not acted", () => {
  assert.equal(takesHandoff({ aborted: false, hasRecipients: false, hasFile: false }), true);
  assert.equal(takesHandoff({ aborted: true, hasRecipients: false, hasFile: false }), false);
  assert.equal(takesHandoff({ aborted: false, hasRecipients: true, hasFile: false }), false);
  assert.equal(takesHandoff({ aborted: false, hasRecipients: false, hasFile: true }), false);
});

test("only a WebKit browser counts as blocking loopback", () => {
  assert.equal(blocksLoopback("Apple Computer, Inc."), true);
  assert.equal(blocksLoopback("Google Inc."), false);
  assert.equal(blocksLoopback(""), false);
});
