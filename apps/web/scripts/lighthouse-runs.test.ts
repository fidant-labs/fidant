import assert from "node:assert/strict";
import { test } from "node:test";
import { runLine, runLines } from "./lighthouse-runs.ts";

const report = (path: string, fetchTime: string, score: number | null) => ({
  requestedUrl: `https://fidant.test:8444${path}`,
  fetchTime,
  categories: { performance: { score } },
  audits: {
    "first-contentful-paint": { numericValue: 1501.4 },
    "largest-contentful-paint": { numericValue: 2400.6 },
    "total-blocking-time": { numericValue: 0 },
    "cumulative-layout-shift": { numericValue: 0.01234 },
    "speed-index": { numericValue: 1827 },
  },
});

test("a run's line names the page, its score and each metric", () => {
  assert.equal(
    runLine(report("/sv/sakerhet", "2026-11-29T10:00:00Z", 0.77)),
    "/sv/sakerhet performance=0.77 fcp=1501 lcp=2401 tbt=0 cls=0.012 si=1827",
  );
});

test("a run without a score or a metric shows a question mark", () => {
  const r = report("/", "2026-11-29T10:00:00Z", null);
  r.audits["speed-index"] = undefined as never;
  assert.match(runLine(r), /^\/ performance=\? .* si=\?$/);
});

test("runs are grouped by page, oldest first", () => {
  const lines = runLines([
    report("/how", "2026-11-29T10:02:00Z", 0.9),
    report("/", "2026-11-29T10:03:00Z", 0.8),
    report("/how", "2026-11-29T10:00:00Z", 1),
  ]);
  assert.deepEqual(
    lines.map((l) => l.split(" ").slice(0, 2).join(" ")),
    ["/ performance=0.8", "/how performance=1", "/how performance=0.9"],
  );
});
