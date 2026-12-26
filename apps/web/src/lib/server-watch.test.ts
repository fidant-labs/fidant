import assert from "node:assert/strict";
import { test } from "node:test";
import type { RequestReport } from "./request-activity.ts";
import { serverWatch, watched } from "./server-watch.ts";

test("says so after 10 s without the server, and that it is back once every link's socket is", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let shown = false;
  const server = serverWatch((lost) => {
    shown = lost;
  });
  server.lost("a");
  t.mock.timers.tick(5000);
  // Each failed retry closes again, which doesn't start the wait over.
  server.lost("a");
  server.lost("b");
  t.mock.timers.tick(4999);
  assert.equal(shown, false);
  t.mock.timers.tick(1);
  assert.equal(shown, true);
  server.clear("a");
  assert.equal(shown, true, "b still has no server");
  server.clear("b");
  assert.equal(shown, false);
});

test("a short drop says nothing, and the next one gets its own 10 s", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: boolean[] = [];
  const server = serverWatch((lost) => shown.push(lost));
  server.lost();
  t.mock.timers.tick(9999);
  server.clear();
  server.lost();
  t.mock.timers.tick(9999);
  assert.ok(!shown.includes(true));
  t.mock.timers.tick(1);
  assert.equal(shown.at(-1), true);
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
  assert.equal(after10s({ type: "waiting" }), true, "a socket that hangs");
  assert.equal(after10s({ type: "socket-open" }), false);
  assert.equal(after10s({ type: "socket-closed", code: 1006, retries: true }), true);
  assert.equal(after10s({ type: "over" }), false, "the link was removed or ended");
  assert.equal(after10s({ type: "socket-closed", code: 1006, retries: false }), false);
  assert.equal(passed.length, 5);
});
