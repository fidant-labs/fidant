import assert from "node:assert/strict";
import { test } from "node:test";
import { behindText, belowText, checkFloor, type Floor } from "./floor.ts";
import { upgradeHow } from "./install.ts";

const ORIGIN = "https://fidant.test";
const ESCAPE = "\x1b]0;pwned\x07";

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

const json = (minimum: unknown, current: unknown) => JSON.stringify({ minimum, current });

/** The floor for a CLI of `version` when the origin answers `body` with 200. */
async function floorFor(body: string, version = "0.2.0"): Promise<Floor> {
  return checkFloor(ORIGIN, version, fake(() => new Response(body)).fetcher);
}

/** Every text the CLI could print for this floor. */
function printed(floor: Floor, version = "0.2.0"): string {
  switch (floor.kind) {
    case "unreachable":
      return floor.problem;
    case "below":
      return belowText(version, ORIGIN, floor.minimum);
    case "behind":
      return behindText(version, floor.current);
    case "ok":
      return "";
  }
}

test("one GET of /cli.json, with no query, that follows no redirect and times out", async () => {
  const { fetcher, calls } = fake(() => new Response(json("0.1.0", "0.2.0")));
  await checkFloor(ORIGIN, "0.2.0", fetcher);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "https://fidant.test/cli.json");
  assert.doesNotMatch(calls[0]?.url ?? "", /\?/);
  const init = calls[0]?.init ?? {};
  assert.deepEqual(Object.keys(init).sort(), ["redirect", "signal"]);
  assert.equal(init.redirect, "manual");
  assert.ok(init.signal instanceof AbortSignal);
});

test("below the minimum stops; behind current notifies; equal or newer says nothing", async () => {
  assert.deepEqual(await floorFor(json("0.3.0", "0.4.0")), { kind: "below", minimum: "0.3.0" });
  assert.deepEqual(await floorFor(json("0.2.0", "0.10.0")), { kind: "behind", current: "0.10.0" });
  assert.deepEqual(await floorFor(json("0.1.0", "0.2.0")), { kind: "ok" });
  assert.deepEqual(await floorFor(json("0.2.0", "0.2.0")), { kind: "ok" });
  assert.deepEqual(await floorFor(json("0.1.0", "0.1.9")), { kind: "ok" });
  // Compared as numbers, not as text.
  assert.deepEqual(await floorFor(json("0.10.0", "0.10.0"), "0.9.0"), {
    kind: "below",
    minimum: "0.10.0",
  });
});

test("extra fields in the file are ignored", async () => {
  const body = JSON.stringify({ minimum: "0.1.0", current: "0.3.0", later: { x: 1 } });
  assert.deepEqual(await floorFor(body), { kind: "behind", current: "0.3.0" });
});

test("the relays the pages name come with every floor that lets the CLI go on", async () => {
  const relays = ["turns:sto.relay.fidant.se:443?transport=tcp"];
  const body = (minimum: string, current: string) => JSON.stringify({ minimum, current, relays });
  assert.deepEqual(await floorFor(body("0.1.0", "0.2.0")), { kind: "ok", relays });
  assert.deepEqual(await floorFor(body("0.1.0", "0.3.0")), {
    kind: "behind",
    current: "0.3.0",
    relays,
  });
});

test("a fetch that throws gives today's reach text", async () => {
  const failing = (code: string) =>
    (async () => {
      throw Object.assign(new TypeError(`fetch failed ${ESCAPE}`), { cause: { code } });
    }) as unknown as typeof fetch;
  const refused = await checkFloor("https://localhost:8450", "0.2.0", failing("ECONNREFUSED"));
  assert.deepEqual(refused, {
    kind: "unreachable",
    problem: "Nothing answers at https://localhost:8450. Is the local server running (pnpm start)?",
  });
  const cert = await checkFloor(
    "https://localhost:8450",
    "0.2.0",
    failing("DEPTH_ZERO_SELF_SIGNED_CERT"),
  );
  assert.match(printed(cert), /NODE_EXTRA_CA_CERTS=\.certs\/cert\.pem/);
  assert.doesNotMatch(printed(cert), /pwned|fetch failed/);
  const timeout = await checkFloor(ORIGIN, "0.2.0", (async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as unknown as typeof fetch);
  assert.deepEqual(timeout, { kind: "unreachable", problem: `Can't reach ${ORIGIN} (timeout).` });
});

test("any answer but a usable 200 fails open", async () => {
  const cases: [string, () => Response][] = [
    ["404", () => new Response(json("9.0.0", "9.0.0"), { status: 404 })],
    ["500", () => new Response(json("9.0.0", "9.0.0"), { status: 500 })],
    ["204", () => new Response(null, { status: 204 })],
    [
      "301",
      () => new Response(null, { status: 301, headers: { location: "https://elsewhere.test/" } }),
    ],
    [
      "opaqueredirect",
      () => {
        const response = new Response(null, { status: 200 });
        Object.defineProperty(response, "type", { value: "opaqueredirect" });
        Object.defineProperty(response, "status", { value: 0 });
        return response;
      },
    ],
    ["over 64 KiB", () => new Response(json("9.0.0", "9.0.0") + " ".repeat(64 * 1024))],
    [
      "declared over 64 KiB",
      () =>
        new Response(json("9.0.0", "9.0.0"), { headers: { "content-length": String(65 * 1024) } }),
    ],
    [
      "body read fails",
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error(ESCAPE));
            },
          }),
        ),
    ],
    ["not UTF-8", () => new Response(new Uint8Array([0x7b, 0xff, 0x7d]))],
    ["empty", () => new Response("")],
  ];
  for (const [label, answer] of cases) {
    assert.deepEqual(
      await checkFloor(ORIGIN, "0.2.0", fake(answer).fetcher),
      { kind: "ok" },
      label,
    );
  }
});

test("a body of the wrong shape fails open", async () => {
  for (const body of [
    "not json",
    "null",
    "[]",
    '"0.3.0"',
    JSON.stringify(["9.0.0", "9.0.0"]),
    json("9.0.0", undefined),
    json(undefined, "9.0.0"),
    json(9, "9.0.0"),
    json("9.0", "9.0.0"),
    json("09.0.0", "9.0.0"),
    json("v9.0.0", "9.0.0"),
    json("9.0.0-beta", "9.0.0"),
    json("1234567890.0.0", "1234567890.0.0"),
    json(" 9.0.0", "9.0.0"),
  ]) {
    assert.deepEqual(await floorFor(body), { kind: "ok" }, body);
  }
});

test("an own version that fails the check fails open", async () => {
  assert.deepEqual(await floorFor(json("9.0.0", "9.0.0"), "dev"), { kind: "ok" });
});

test("text from the body never reaches what the CLI prints", async () => {
  for (const body of [
    `{"minimum":"${ESCAPE}"`,
    `${ESCAPE}`,
    json(`9.0.0${ESCAPE}`, "9.0.0"),
    json("9.0.0", `9.0.0${ESCAPE}`),
    json(`0.1.0${ESCAPE}`, `9.0.0${ESCAPE}`),
    JSON.stringify({ minimum: "9.0.0", current: "9.0.0", note: ESCAPE }),
    JSON.stringify({ minimum: "0.1.0", current: "9.0.0", note: ESCAPE }),
  ]) {
    const text = printed(await floorFor(body));
    assert.doesNotMatch(text, /pwned/, body);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the point of the check
    assert.doesNotMatch(text, /[\x00-\x1f\x7f]/, body);
  }
});

test("the texts name the version, the origin and the way to upgrade", () => {
  assert.equal(
    belowText("0.1.0", "https://fidant.se", "0.2.0", upgradeHow("brew")),
    "this is fidant 0.1.0, and https://fidant.se needs 0.2.0 or later. To keep using it, upgrade it with brew upgrade fidant-labs/tap/fidant.",
  );
  assert.equal(
    behindText("0.1.0", "0.2.0", upgradeHow("checkout")),
    "a newer fidant is available: 0.2.0 (this is 0.1.0). To get it, update its checkout with git pull and pnpm install.",
  );
  // From a checkout, the default names the checkout's way.
  assert.match(behindText("0.1.0", "0.2.0"), /git pull and pnpm install\.$/);
});
