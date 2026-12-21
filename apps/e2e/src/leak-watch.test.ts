import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { failOnLeaks, LeakWatch } from "./leak-watch.ts";
import { canaryKey, SeededRandom } from "./leaks/canary.ts";
import { cliOutputCaptures } from "./leaks/captures.ts";
import { minSealedBytes } from "./leaks/shape.ts";
import { frameRecord, Recorder, RecordLog } from "./recorder.ts";

// Without Mailpit, check() saves no mail.
delete process.env.FIDANT_E2E_MAILPIT;

// Sources under a temp dir, so a concurrent run's logs and packet capture can't change the result.
const dir = await mkdtemp(join(tmpdir(), "leak-watch-test-"));
after(() => rm(dir, { recursive: true, force: true }));
const sources = [
  { path: join(dir, "server.stdout.log"), read: "lines" },
  { path: join(dir, "coturn.pcap"), read: "binary" },
] as const;

/** A watch whose only recorder logged `key` to the console, under a test name no run uses. */
async function leakyWatch(name: string): Promise<LeakWatch> {
  const key = canaryKey(SeededRandom.fromLabel(name)).text;
  const watch = await LeakWatch.start(`leak-watch-test-${name}`, undefined, sources);
  watch.watchKey("fragment", key);
  const recorder = new RecordLog("default");
  recorder.add({ type: "console", time: "2026-11-25T00:00:00.000Z", url: "", text: `key=${key}` });
  watch.recorders = new Map([["default", recorder]]);
  return watch;
}

test("the teardown checks, cleans up, then throws the leak report", async () => {
  const steps: string[] = [];
  const watch = await leakyWatch("leak");
  const check = async () => {
    steps.push("check");
    return watch.check();
  };
  await assert.rejects(
    failOnLeaks({ check }, async () => {
      steps.push("clean-up");
    }).finally(() => steps.push("settled")),
    /Leak check failed[\s\S]*K fragment text in observations\/leak-watch-test-leak\/default\.jsonl#1/,
  );
  assert.deepEqual(steps, ["check", "clean-up", "settled"]);
});

test("the leak report wins over a clean-up failure", async () => {
  await assert.rejects(
    failOnLeaks(await leakyWatch("both"), async () => {
      throw new Error("clean-up broke");
    }),
    /Leak check failed/,
  );
});

test("a clean-up failure with no leak still propagates", async () => {
  await assert.rejects(
    failOnLeaks({ check: async () => undefined }, async () => {
      throw new Error("clean-up broke");
    }),
    /clean-up broke/,
  );
});

test("the teardown passes a test that leaks on purpose", async () => {
  const watch = await leakyWatch("expected");
  watch.expectLeaks();
  let cleaned = false;
  await failOnLeaks(watch, async () => {
    cleaned = true;
  });
  assert.equal(cleaned, true);
});

/**
 * A watch whose only log, the CLI's, recorded `frame` on the signaling socket after a valid
 * `hello`, under a test name no run uses. The log has the CLI's shape rule unless `shaped` is
 * false.
 */
async function cliWatch(name: string, frame: string, shaped = true): Promise<LeakWatch> {
  const watch = await LeakWatch.start(`leak-watch-test-${name}`, undefined, sources);
  const shape = shaped ? { sends: ["host", "relay", "refuse", "path"] as const } : undefined;
  const log = new RecordLog("cli", shape);
  const url = "wss://127.0.0.1:8443/signal";
  log.add(frameRecord("frame-received", url, JSON.stringify({ t: "hello", mail: false })));
  log.add(frameRecord("frame-sent", url, frame));
  watch.recorders = new Map([["cli", log]]);
  return watch;
}

const link = "AAAAAAAAAAAAAAAAAAAAAA";

test("a shape violation in a log with a shape rule fails the check, even when leaks are expected", async () => {
  const frame = JSON.stringify({ t: "path", link, path: "direct", name: "report.pdf" });
  const watch = await cliWatch("shape", frame);
  const expected =
    "observations/leak-watch-test-shape/cli.jsonl#2 frame-sent: " +
    "not a message the server accepts";
  const report = (await watch.check()) ?? "";
  assert.match(report, /Signaling shape violations:\n/);
  assert.ok(report.includes(expected), report);
  watch.expectLeaks();
  assert.ok((await watch.check())?.includes(expected));
  // The same frame in a log without a shape rule is not checked.
  assert.equal(await (await cliWatch("no-shape", frame, false)).check(), undefined);
});

test("a page's signaling frames get the shape check, except a frame named as malformed", async () => {
  const watch = await LeakWatch.start("leak-watch-test-page-shape", undefined, sources);
  const page = new Recorder("sender", []);
  const url = "wss://127.0.0.1:8443/signal";
  const sealed = Buffer.alloc(minSealedBytes).toString("base64url");
  const unknownField = JSON.stringify({ t: "relay", link, data: sealed, name: "report.pdf" });
  const plain = Buffer.from(JSON.stringify({ kind: "offer", sdp: "v=0\r\n" }));
  const json = JSON.stringify({ t: "relay", link, data: plain.toString("base64url") });
  page.add(frameRecord("frame-sent", url, unknownField));
  page.add(frameRecord("frame-sent", url, json));
  watch.recorders = new Map([["sender", page]]);
  const file = "observations/leak-watch-test-page-shape/sender.jsonl";
  const report = (await watch.check()) ?? "";
  assert.ok(report.includes(`${file}#1 frame-sent: not a message the server accepts`), report);
  assert.ok(report.includes(`${file}#2 frame-sent: relay data is JSON, not sealed`), report);
  watch.expectMalformedFrame(json);
  const rest = (await watch.check()) ?? "";
  assert.ok(rest.includes(`${file}#1 frame-sent`), rest);
  assert.ok(!rest.includes(`${file}#2`), rest);
});

test("a watched key in a frame of the CLI's log is found at its line", async () => {
  const key = canaryKey(SeededRandom.fromLabel("cli-frame")).text;
  const frame = JSON.stringify({ t: "path", link, path: "direct", key });
  const watch = await cliWatch("cli-frame", frame);
  watch.watchKey("fragment", key);
  const report = (await watch.check()) ?? "";
  assert.match(
    report,
    /K fragment text in observations\/leak-watch-test-cli-frame\/cli\.jsonl#2 frame-sent\.payload/,
  );
});

test("a watched key given only through capture() is found by check()", async () => {
  const key = canaryKey(SeededRandom.fromLabel("captured")).text;
  const watch = await LeakWatch.start("leak-watch-test-captured", undefined, sources);
  watch.watchKey("fragment", key);
  watch.capture([{ point: "captured line", bytes: Buffer.from(`key=${key}`) }]);
  assert.match((await watch.check()) ?? "", /K fragment text in captured line/);
});

test("the link is allowed once on the CLI's stdout, and its secret on stderr is found", async () => {
  const key = canaryKey(SeededRandom.fromLabel("cli-output")).text;
  const printed = `https://127.0.0.1:8443/r/${link}#${key}`;
  const watched = async (stderr: string) => {
    const watch = await LeakWatch.start("leak-watch-test-cli-output", undefined, sources);
    watch.watchKey("fragment", key);
    watch.capture(cliOutputCaptures("cli", { stdout: `${printed}\n`, stderr }, printed));
    return watch;
  };
  assert.equal(await (await watched("Delivered\n")).check(), undefined);
  const report = (await (await watched(`Waiting\nsecret ${key}\n`)).check()) ?? "";
  assert.match(report, /K fragment text in cli stderr:2/);
  assert.doesNotMatch(report, /cli stdout/);
});
