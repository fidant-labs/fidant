import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";

const { handler } = await import(new URL("./index.mjs", import.meta.url).href);

const time = "2026-12-28T12:00:00Z";

function look(t: TestContext, event: unknown, runs: object[], status = 200) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(time) });
  const get = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ workflow_runs: runs }, { status }),
  );
  return { get, answer: handler(event) as Promise<string> };
}

test("a good scheduled run that started under 24 hours ago passes, and the look asks GitHub for only that", async (t) => {
  const { get, answer } = look(t, { time }, [{ created_at: "2026-12-27T12:00:01Z" }]);
  assert.equal(await answer, "The last good scheduled run started 2026-12-27T12:00:01Z.");
  assert.deepEqual(
    get.mock.calls.map((call) => String((call.arguments as unknown[])[0])),
    [
      "https://api.github.com/repos/fidant-labs/fidant/actions/workflows/served-code.yml/runs?event=schedule&status=success&per_page=1",
    ],
  );
});

test("a run that started 24 hours ago, none, a bad date or a refusal from GitHub throws", async (t) => {
  const old = [{ created_at: "2026-12-27T12:00:00Z" }];
  await assert.rejects(look(t, { time }, old).answer, {
    message:
      "No good scheduled run in the 24 hours before 2026-12-28T12:00:00Z. The last one started 2026-12-27T12:00:00Z.",
  });
  await assert.rejects(look(t, { time }, []).answer, /last one started never/);
  await assert.rejects(look(t, { time }, [{ created_at: "soon" }]).answer, /last one started soon/);
  await assert.rejects(look(t, { time }, [{ created_at: time }], 403).answer, /answered 403/);
});

test("a request that fails and an answer without a list of runs throw", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(handler({ time }), /fetch failed/);
  t.mock.method(globalThis, "fetch", async () => Response.json({}));
  await assert.rejects(handler({ time }), TypeError);
});

test("a later time in the event makes a recent run too old, and a missing, bad or earlier time can't make an old one pass", async (t) => {
  const recent = [{ created_at: "2026-12-28T11:00:00Z" }];
  const old = [{ created_at: "2026-12-26T12:00:00Z" }];
  const refused = /No good scheduled run/;
  await assert.rejects(look(t, { time: "2026-12-30T12:00:00Z" }, recent).answer, refused);
  await assert.rejects(look(t, {}, recent).answer, refused);
  await assert.rejects(look(t, { time: "soon" }, recent).answer, refused);
  await assert.rejects(look(t, { time: "2026-12-26T13:00:00Z" }, old).answer, refused);
});
