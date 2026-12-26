import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { keepScreenOn } from "./wake-lock.ts";

const settled = () => new Promise((resolve) => setImmediate(resolve));

/** As a browser: refuses while hidden, and drops what it granted once the page hides. */
let page: EventTarget;
let hidden: boolean;
let refuses: boolean;
let asked: number;
let held: Set<object>;
/** Set, a request waits for it. */
let answer: Promise<void> | undefined;
let ends: (() => void)[];

const show = (visible: boolean) => {
  hidden = !visible;
  if (hidden) {
    held.clear();
  }
  page.dispatchEvent(new Event("visibilitychange"));
};
const start = () => {
  const end = keepScreenOn();
  ends.push(end);
  return () => {
    ends.splice(ends.indexOf(end), 1);
    end();
  };
};
const setWakeLock = (wakeLock: unknown) =>
  Object.defineProperty(navigator, "wakeLock", { value: wakeLock, configurable: true });

beforeEach(() => {
  page = new EventTarget();
  hidden = false;
  refuses = false;
  asked = 0;
  held = new Set();
  answer = undefined;
  ends = [];
  globalThis.addEventListener = page.addEventListener.bind(page) as typeof addEventListener;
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
  for (const end of ends) {
    end();
  }
  await settled();
  Reflect.deleteProperty(navigator, "wakeLock");
  Reflect.deleteProperty(globalThis, "addEventListener");
});

test("the screen stays on from a transfer's start to its end", async () => {
  const end = start();
  await settled();
  assert.equal(held.size, 1);
  end();
  await settled();
  assert.equal(held.size, 0);
  show(false);
  show(true);
  await settled();
  assert.equal(asked, 1, "nothing is asked once nothing moves");
});

test("two transfers hold one lock, until the last one ends", async () => {
  const first = start();
  const second = start();
  await settled();
  assert.equal(held.size, 1);
  first();
  await settled();
  assert.equal(held.size, 1);
  second();
  await settled();
  assert.equal(held.size, 0);
});

test("the lock is asked for again once the page shows, also when the transfer began hidden", async () => {
  const end = start();
  await settled();
  show(false);
  await settled();
  assert.equal(held.size, 0);
  show(true);
  await settled();
  assert.equal(held.size, 1);
  end();
  show(false);
  start();
  await settled();
  assert.equal(held.size, 0);
  show(true);
  await settled();
  assert.equal(held.size, 1);
});

test("a transfer that ends before the request is answered leaves no lock", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  answer = promise;
  start()();
  resolve();
  await settled();
  assert.equal(asked, 1);
  assert.equal(held.size, 0);
});

test("a request still open as the page hides and shows again leaves one lock", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  answer = promise;
  start();
  show(false);
  show(true);
  resolve();
  await settled();
  assert.equal(held.size, 1);
});

// An unhandled rejection fails the test.
test("a refusal changes nothing, and the next transfer asks again", async () => {
  refuses = true;
  const end = start();
  await settled();
  end();
  await settled();
  refuses = false;
  start();
  await settled();
  assert.equal(held.size, 1);
});

test("a browser without the API changes nothing", async () => {
  setWakeLock(undefined);
  const end = start();
  show(false);
  show(true);
  end();
  await settled();
});
