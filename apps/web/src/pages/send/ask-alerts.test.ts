import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { ALERT_AFTER_MS } from "../../lib/notify.ts";
import { askAlerts } from "./ask-alerts.ts";

type Fired = { nth: number; last: boolean; at: number; closed: boolean };

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
afterEach(() => mock.timers.reset());

/** Moves the faked clock in 1 s steps: the faked `Date` reads the end of each tick, not when a timer was due. */
function advance(ms: number) {
  for (let left = ms; left > 0; left -= 1000) {
    mock.timers.tick(Math.min(1000, left));
  }
}

/** Records each alert with when it fired and whether what it showed was closed. */
function recorder() {
  const fired: Fired[] = [];
  const alerts = askAlerts((nth, last) => {
    const entry = { nth, last, at: Date.now(), closed: false };
    fired.push(entry);
    return () => {
      entry.closed = true;
    };
  });
  return { fired, alerts };
}

test("one ask alerts at once, after a minute and after five, closing each notification", () => {
  const { fired, alerts } = recorder();
  alerts.set(["a"]);
  mock.timers.tick(0);
  advance(300_000);
  assert.deepEqual(
    fired.map(({ nth, last, at, closed }) => ({ nth, last, at, closed })),
    [
      { nth: 1, last: false, at: 0, closed: true },
      { nth: 2, last: false, at: 60_000, closed: true },
      { nth: 3, last: true, at: 300_000, closed: false },
    ],
  );
  alerts.stop();
  assert.equal(fired[2]?.closed, true);
});

test("two asks open at once: each is timed from when it showed", () => {
  const { fired, alerts } = recorder();
  alerts.set(["a"]);
  mock.timers.tick(0);
  advance(30_000);
  alerts.set(["a", "b"]);
  mock.timers.tick(0);
  advance(400_000);
  assert.deepEqual(
    fired.map(({ nth, at }) => [nth, at]),
    [
      [1, 0],
      [1, 30_000],
      [2, 60_000],
      [2, 90_000],
      [3, 300_000],
      [3, 330_000],
    ],
  );
});

test("an ask that ends stops only its own alerts, and closes only its notification", () => {
  const { fired, alerts } = recorder();
  alerts.set(["a"]);
  mock.timers.tick(0);
  advance(30_000);
  alerts.set(["a", "b"]);
  mock.timers.tick(0);
  advance(40_000);
  // a fired at 0 and 60 000, b at 30 000. Allowing a stops a's alerts and closes its second.
  assert.deepEqual(
    fired.map(({ at, closed }) => [at, closed]),
    [
      [0, true],
      [30_000, false],
      [60_000, false],
    ],
  );
  alerts.set(["b"]);
  assert.deepEqual(
    fired.map(({ at, closed }) => [at, closed]),
    [
      [0, true],
      [30_000, false],
      [60_000, true],
    ],
  );
  // b neither beeps again at once nor starts over: its next alerts are at 90 000 and 330 000.
  advance(400_000);
  assert.deepEqual(
    fired.slice(3).map(({ nth, at }) => [nth, at]),
    [
      [2, 90_000],
      [3, 330_000],
    ],
  );
});

test("an ask that ends and shows again starts its schedule over", () => {
  const { fired, alerts } = recorder();
  alerts.set(["a"]);
  mock.timers.tick(0);
  advance(10_000);
  alerts.set([]);
  mock.timers.tick(0);
  advance(100_000);
  alerts.set(["a"]);
  mock.timers.tick(0);
  advance(60_000);
  assert.deepEqual(
    fired.map(({ nth, at }) => [nth, at]),
    [
      [1, 0],
      [1, 110_000],
      [2, 170_000],
    ],
  );
});

test("stop ends every ask's alerts", () => {
  const { fired, alerts } = recorder();
  alerts.set(["a", "b"]);
  mock.timers.tick(0);
  alerts.stop();
  mock.timers.tick(ALERT_AFTER_MS.at(-1) ?? 0);
  assert.deepEqual(
    fired.map(({ nth, closed }) => [nth, closed]),
    [
      [1, true],
      [1, true],
    ],
  );
});
