import assert from "node:assert/strict";
import { test } from "node:test";
import { cliFile, parseCliFile } from "@fidant/transfer/cli-floor";
import { connectSignaling } from "@fidant/transfer/signaling-client";
import { fallbackSignaling, findSignaling, MAX_SIGNALS_BYTES, relaysOf } from "./signaling.ts";

const ORIGIN = "https://fidant.test";
const LIST = JSON.stringify([{ id: "sto", url: "wss://sto.signal.fidant.test/signal" }]);

type Call = { url: string; init: RequestInit | undefined };

/** A fetch that answers every request with `answer()` and records what it was asked. */
function fake(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const problemOf = (result: Awaited<ReturnType<typeof findSignaling>>) =>
  "problem" in result ? result.problem : "";

test("a published list gives its first entry, from one GET of /signals.json that follows no redirect", async () => {
  const two = JSON.stringify([
    { id: "sto", url: "wss://sto.signal.fidant.test/signal" },
    { id: "fra", url: "wss://fra.signal.fidant.test/signal" },
  ]);
  const { fetcher, calls } = fake(() => new Response(two));
  assert.deepEqual(await findSignaling(ORIGIN, fetcher), {
    url: "wss://sto.signal.fidant.test/signal",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "https://fidant.test/signals.json");
  assert.equal(calls[0]?.init?.method ?? "GET", "GET");
  assert.equal(calls[0]?.init?.redirect, "manual");
  assert.ok(calls[0]?.init?.signal, "a timeout signal");
  assert.equal(calls[0]?.init?.body, undefined);
});

test("no list (404) means the origin's own /signal, except fidant.se's committed list", async () => {
  const { fetcher } = fake(() => new Response("<html>not found</html>", { status: 404 }));
  assert.deepEqual(await findSignaling("https://localhost:8443", fetcher), {
    url: "wss://localhost:8443/signal",
  });
  assert.deepEqual(await findSignaling("https://fidant.se", fetcher), {
    url: "wss://sto.signal.fidant.se/signal",
  });
  assert.equal(fallbackSignaling("https://fidant.eu"), "wss://fidant.eu/signal");
});

test("any other status stops and suggests --signaling", async () => {
  for (const status of [500, 403, 204]) {
    const { fetcher } = fake(() => new Response(null, { status }));
    const problem = problemOf(await findSignaling(ORIGIN, fetcher));
    assert.match(problem, new RegExp(`answered ${status}`), String(status));
    assert.match(problem, /--signaling/, String(status));
  }
});

test("a redirect stops, whether the fetch shows it or hides it", async () => {
  const shown = fake(
    () => new Response(null, { status: 301, headers: { location: "https://elsewhere.test/" } }),
  );
  assert.match(problemOf(await findSignaling(ORIGIN, shown.fetcher)), /redirects.*--signaling/);
  const opaque = fake(() => {
    const response = new Response(null, { status: 200 });
    Object.defineProperty(response, "type", { value: "opaqueredirect" });
    Object.defineProperty(response, "status", { value: 0 });
    return response;
  });
  assert.match(problemOf(await findSignaling(ORIGIN, opaque.fetcher)), /redirects/);
});

test("a list the pages could not use stops and suggests --signaling", async () => {
  for (const [body, reason] of [
    ["not json", /not valid JSON/],
    ["[]", /non-empty array/],
    [JSON.stringify([{ id: "sto", url: "ws://sto.signal.fidant.test/signal" }]), /plain wss/],
    [
      JSON.stringify([{ id: "sto", url: "wss://sto.signal.fidant.test/signal", extra: 1 }]),
      /exactly an id and a url/,
    ],
    [LIST.slice(0, -1), /not valid JSON/],
  ] as const) {
    const { fetcher } = fake(() => new Response(body));
    const problem = problemOf(await findSignaling(ORIGIN, fetcher));
    assert.match(problem, reason, body);
    assert.match(problem, /^https:\/\/fidant\.test\/signals\.json: /, body);
    assert.match(problem, /--signaling/, body);
  }
});

test("bytes that aren't UTF-8 are refused", async () => {
  const { fetcher } = fake(() => new Response(new Uint8Array([0x5b, 0xff, 0x5d])));
  assert.match(problemOf(await findSignaling(ORIGIN, fetcher)), /not UTF-8/);
});

test("an answer over 64 KiB is refused, whether its length is declared or not", async () => {
  const big = `${" ".repeat(MAX_SIGNALS_BYTES)}${LIST}`;
  const declared = fake(() => new Response(big, { headers: { "content-length": "70000" } }));
  assert.match(problemOf(await findSignaling(ORIGIN, declared.fetcher)), /larger than 64 KiB/);
  let pulled = 0;
  const streamed = fake(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled += 1;
            controller.enqueue(new Uint8Array(16 * 1024).fill(0x20));
          },
        }),
      ),
  );
  assert.match(problemOf(await findSignaling(ORIGIN, streamed.fetcher)), /larger than 64 KiB/);
  assert.ok(pulled <= 6, `stopped reading after ${pulled} pieces`);
  // Exactly at the cap is still read.
  const padded = `${LIST}${" ".repeat(MAX_SIGNALS_BYTES - LIST.length)}`;
  const atCap = fake(() => new Response(padded));
  assert.deepEqual(await findSignaling(ORIGIN, atCap.fetcher), {
    url: "wss://sto.signal.fidant.test/signal",
  });
});

test("a network error gives reachProblem's words, as the floor check does", async () => {
  const refused = fake(() => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  });
  assert.equal(
    problemOf(await findSignaling("https://localhost:8443", refused.fetcher)),
    "Nothing answers at https://localhost:8443. Is the local server running (pnpm start)?",
  );
  const timeout = fake(() => {
    throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  });
  assert.equal(
    problemOf(await findSignaling(ORIGIN, timeout.fetcher)),
    "Can't reach https://fidant.test (timeout).",
  );
});

test("the relays the pages name hold for their own signaling server, not for one named with --signaling", () => {
  const relays = ["turn:relay.test:3478"];
  assert.deepEqual(relaysOf({ relays }, undefined), relays);
  assert.deepEqual(relaysOf({ relays: [] }, undefined), [], "no relay: none is taken");
  assert.equal(relaysOf({ relays }, "wss://other.test/signal"), undefined);
  assert.equal(relaysOf({}, undefined), undefined);
});

test("the CLI drops a STUN server that /cli.json doesn't name and keeps the named one", (t) => {
  const socket = new EventTarget();
  t.mock.method(globalThis, "WebSocket", function WebSocket() {
    return socket;
  });
  const named = { urls: ["stun:relay.test:3478"] };
  const relays = [...named.urls, "turn:relay.test:3478?transport=udp"];
  const floor = parseCliFile(cliFile("0.2.0", "0.1.0", relays)) ?? {};
  const taken: unknown[] = [];
  connectSignaling({
    url: "wss://fidant.test/signal",
    relayUrls: relaysOf(floor, undefined),
  }).subscribe((message) => {
    taken.push(message.t === "joined" && message.iceServers);
  });
  const iceServers = [{ urls: ["stun:evil.test:3478"] }, named];
  const id = "A".repeat(22);
  const data = JSON.stringify({ t: "joined", link: id, attempt: id, iceServers, turn: false });
  socket.dispatchEvent(Object.assign(new Event("message"), { data }));
  assert.deepEqual(taken, [[named]]);
});
