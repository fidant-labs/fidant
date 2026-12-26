import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { askAtTap, keepScreenOn } from "./wake-lock.ts";

const settled = () => new Promise((resolve) => setImmediate(resolve));

/** As a browser: refuses while hidden, and drops what it granted once the page hides. */
let page: EventTarget & { onvisibilitychange?: () => void };
let hidden: boolean;
let refuses: boolean;
let asked: number;
let held: Set<object>;
/** Set, a request waits for it. */
let answer: Promise<void> | undefined;

const show = (visible: boolean) => {
  hidden = !visible;
  if (hidden) {
    held.clear();
  }
  page.onvisibilitychange?.();
};
const tap = () => page.dispatchEvent(new Event("click"));
const setWakeLock = (wakeLock: unknown) =>
  Object.defineProperty(navigator, "wakeLock", { value: wakeLock, configurable: true });

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  page = new EventTarget();
  hidden = false;
  refuses = false;
  asked = 0;
  held = new Set();
  answer = undefined;
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  setWakeLock({
    async request(type: string) {
      assert.equal(type, "screen");
      asked++;
      await answer;
      if (hidden || refuses) {
        throw new DOMException("no", "NotAllowedError");
      }
      const lock = { release: async () => void held.delete(lock) };
      held.add(lock);
      return lock;
    },
  });
});
afterEach(async () => {
  // The module's timer and lock outlive a test.
  mock.timers.tick(60_000);
  await settled();
  mock.timers.reset();
  Reflect.deleteProperty(navigator, "wakeLock");
  Reflect.deleteProperty(globalThis, "document");
});

test("the screen stays on until 60 s after the last bytes, with one request", async () => {
  keepScreenOn();
  mock.timers.tick(59_999);
  keepScreenOn();
  mock.timers.tick(59_999);
  await settled();
  assert.equal(held.size, 1);
  mock.timers.tick(1);
  await settled();
  assert.equal(held.size, 0);
  show(false);
  show(true);
  await settled();
  assert.equal(asked, 1, "nothing is asked once nothing moves");
});

test("bytes that move again after the lock went ask for a new one", async () => {
  keepScreenOn();
  mock.timers.tick(60_000);
  await settled();
  keepScreenOn();
  await settled();
  assert.equal(held.size, 1);
});

test("the lock is asked for again once the page shows, also when bytes first moved while hidden", async () => {
  keepScreenOn();
  await settled();
  show(false);
  await settled();
  assert.equal(held.size, 0);
  show(true);
  await settled();
  assert.equal(held.size, 1);
  mock.timers.tick(60_000);
  show(false);
  keepScreenOn();
  await settled();
  assert.equal(held.size, 0);
  show(true);
  await settled();
  assert.equal(held.size, 1);
});

test("a request answered after the 60 s leaves no lock", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  answer = promise;
  keepScreenOn();
  mock.timers.tick(60_000);
  resolve();
  await settled();
  assert.equal(asked, 1);
  assert.equal(held.size, 0);
});

test("a request still open as the page hides and shows again leaves one lock", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  answer = promise;
  keepScreenOn();
  show(false);
  show(true);
  resolve();
  await settled();
  assert.equal(held.size, 1);
});

// An unhandled rejection fails the test.
test("a refusal is not asked again while bytes keep moving, only once they move after a pause", async () => {
  refuses = true;
  keepScreenOn();
  await settled();
  refuses = false;
  keepScreenOn();
  await settled();
  assert.equal(asked, 1);
  mock.timers.tick(60_000);
  keepScreenOn();
  await settled();
  assert.equal(held.size, 1);
});

test("each tap asks until one is granted, and that lock is let go at once", async () => {
  askAtTap();
  askAtTap();
  assert.equal(asked, 0);
  refuses = true;
  tap();
  await settled();
  assert.equal(asked, 1);
  refuses = false;
  tap();
  await settled();
  tap();
  await settled();
  assert.equal(asked, 2);
  assert.equal(held.size, 0);
});

test("a tap while files move leaves one lock, also when the first bytes were refused one", async () => {
  for (const refused of [false, true]) {
    refuses = refused;
    askAtTap();
    keepScreenOn();
    await settled();
    refuses = false;
    tap();
    await settled();
    assert.equal(held.size, 1);
    mock.timers.tick(60_000);
    await settled();
    assert.equal(held.size, 0);
  }
});

test("a browser without the API changes nothing", async () => {
  setWakeLock(undefined);
  askAtTap();
  tap();
  keepScreenOn();
  show(false);
  show(true);
  mock.timers.tick(60_000);
  await settled();
});
