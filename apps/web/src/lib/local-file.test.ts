import assert from "node:assert/strict";
import { test } from "node:test";
import { blocksLoopback, fetchLocalFile, parseLocalHandoff, takesHandoff } from "./local-file.ts";

const TOKEN = `${"a".repeat(42)}_`;

test("reads the port and token from the fragment", () => {
  assert.deepEqual(parseLocalHandoff(`#local=4321.${TOKEN}`), { port: 4321, token: TOKEN });
});

test("ignores any other fragment", () => {
  for (const hash of [
    "",
    "#",
    `#local=0.${TOKEN}`,
    `#local=65536.${TOKEN}`,
    `#local=4321.${TOKEN}x`,
    `#local=4321.${TOKEN.slice(1)}`,
    `#local=4321.${TOKEN}&x=1`,
    `#other=4321.${TOKEN}`,
  ]) {
    assert.equal(parseLocalHandoff(hash), undefined, hash);
  }
});

const SESSION = `${"b".repeat(42)}-`;

interface Asked {
  url: string;
  init: RequestInit | undefined;
}

/** A command that trades the token for SESSION and answers the file to SESSION only. */
function command(asked: Asked[], file: () => Response = () => named("data")): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    if (url.endsWith("/session")) {
      return auth === `Bearer ${TOKEN}`
        ? new Response(SESSION)
        : new Response(null, { status: 403 });
    }
    return auth === `Bearer ${SESSION}` ? file() : new Response(null, { status: 403 });
  }) as typeof fetch;
}

const named = (body: string) =>
  new Response(body, { headers: { "x-fidant-name": encodeURIComponent("ä b.txt") } });

test("trades the token for a session token, then fetches the file with it", async () => {
  const asked: Asked[] = [];
  const file = await fetchLocalFile({ port: 4321, token: TOKEN }, undefined, command(asked));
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
  await assert.rejects(fetchLocalFile({ port: 1, token: TOKEN }, undefined, refused));
  const badSession = (async () => new Response("not a token")) as typeof fetch;
  await assert.rejects(fetchLocalFile({ port: 1, token: TOKEN }, undefined, badSession));
  const nameless = command([], () => new Response("data"));
  await assert.rejects(fetchLocalFile({ port: 1, token: TOKEN }, undefined, nameless));
  const fileRefused = command([], () => new Response(null, { status: 403 }));
  await assert.rejects(fetchLocalFile({ port: 1, token: TOKEN }, undefined, fileRefused));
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
