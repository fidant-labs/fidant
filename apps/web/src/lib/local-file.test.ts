import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchLocalFile, parseLocalHandoff, takesHandoff } from "./local-file.ts";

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

test("fetches the file from 127.0.0.1 with the token and its name", async () => {
  let asked: { url: string; init: RequestInit | undefined } | undefined;
  const fetcher = (async (url: string, init?: RequestInit) => {
    asked = { url, init };
    return new Response("data", { headers: { "x-fidant-name": encodeURIComponent("ä b.txt") } });
  }) as typeof fetch;
  const file = await fetchLocalFile({ port: 4321, token: TOKEN }, undefined, fetcher);
  assert.equal(asked?.url, "http://127.0.0.1:4321/file");
  assert.deepEqual(asked?.init?.headers, { authorization: `Bearer ${TOKEN}` });
  assert.equal(asked?.init?.credentials, "omit");
  assert.equal(file.name, "ä b.txt");
  assert.equal(await file.text(), "data");
});

test("rejects a refusal or a reply without a name", async () => {
  const refused = (async () => new Response(null, { status: 403 })) as typeof fetch;
  await assert.rejects(fetchLocalFile({ port: 1, token: TOKEN }, undefined, refused));
  const nameless = (async () => new Response("data")) as typeof fetch;
  await assert.rejects(fetchLocalFile({ port: 1, token: TOKEN }, undefined, nameless));
});

test("a handoff is taken only while the person has not acted", () => {
  assert.equal(takesHandoff({ aborted: false, hasRecipients: false, hasFile: false }), true);
  assert.equal(takesHandoff({ aborted: true, hasRecipients: false, hasFile: false }), false);
  assert.equal(takesHandoff({ aborted: false, hasRecipients: true, hasFile: false }), false);
  assert.equal(takesHandoff({ aborted: false, hasRecipients: false, hasFile: true }), false);
});
