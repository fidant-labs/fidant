import assert from "node:assert/strict";
import { test } from "node:test";
import { serverWatch } from "@fidant/transfer/server-watch";
import type { RequestReport } from "./request-activity.ts";
import { watched } from "./server-watch.ts";

test("two receive pages on one server: the bar stays until both have a socket", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let shown = false;
  const server = serverWatch((lost) => {
    shown = lost;
  });
  const pages = [watched(server, () => {}), watched(server, () => {})];
  for (const page of pages) {
    page({ type: "socket-connecting" });
  }
  t.mock.timers.tick(10_000);
  pages[0]?.({ type: "socket-open" });
  assert.equal(shown, true);
  pages[1]?.({ type: "socket-open" });
  assert.equal(shown, false);
});

test("a request's page is without the server until its socket opens, and after a drop it retries", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let shown = false;
  const server = serverWatch((lost) => {
    shown = lost;
  });
  const passed: RequestReport[] = [];
  const report = watched(server, (event) => passed.push(event));
  const after10s = (...events: RequestReport[]) => {
    events.forEach(report);
    t.mock.timers.tick(10_000);
    return shown;
  };
  assert.equal(after10s({ type: "socket-connecting" }, { type: "waiting" }), true, "it hangs");
  assert.equal(after10s({ type: "socket-open" }), false);
  assert.equal(after10s({ type: "waiting" }), false, "the pause before the next attempt");
  assert.equal(after10s({ type: "socket-closed", code: 1006, retries: true }), true);
  const path = Promise.resolve(undefined);
  assert.equal(after10s({ type: "connected", path }), false, "a file can move without the server");
  assert.equal(after10s({ type: "socket-connecting" }), true);
  // The old attempt's socket closes after the new one began.
  assert.equal(after10s({ type: "socket-closed", code: 1000, retries: false }), true);
  assert.equal(after10s({ type: "over" }), false, "the link was removed or ended");
  assert.equal(after10s({ type: "socket-closed", code: 1006, retries: false }), false);
  assert.equal(passed.length, 10);
});
