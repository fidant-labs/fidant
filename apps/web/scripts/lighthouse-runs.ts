// `pnpm lighthouse` in full when run as a script (see the end of this file). Prints one line per
// Lighthouse run: page, performance score and the metrics it is made of, so a failed run's log
// shows which metric dropped. Reports are never uploaded (FID-135).
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";

const METRICS = [
  ["fcp", "first-contentful-paint"],
  ["lcp", "largest-contentful-paint"],
  ["tbt", "total-blocking-time"],
  ["cls", "cumulative-layout-shift"],
  ["si", "speed-index"],
] as const;

type Report = {
  finalDisplayedUrl?: string;
  requestedUrl?: string;
  fetchTime?: string;
  categories: { performance?: { score: number | null } };
  audits: Record<string, { numericValue?: number } | undefined>;
};

export function runLine(report: Report): string {
  const url = new URL(report.requestedUrl ?? report.finalDisplayedUrl ?? "about:blank");
  const score = report.categories.performance?.score;
  const metrics = METRICS.map(([short, id]) => {
    const value = report.audits[id]?.numericValue;
    if (value === undefined) {
      return `${short}=?`;
    }
    return `${short}=${id === "cumulative-layout-shift" ? value.toFixed(3) : Math.round(value)}`;
  });
  return [url.pathname, `performance=${score ?? "?"}`, ...metrics].join(" ");
}

export function runLines(reports: Report[]): string[] {
  return reports
    .toSorted(
      (a, b) =>
        (a.requestedUrl ?? "").localeCompare(b.requestedUrl ?? "") ||
        (a.fetchTime ?? "").localeCompare(b.fetchTime ?? ""),
    )
    .map(runLine);
}

// Runs `pnpm lighthouse`: three passes over every page, the per-run lines, then the assertions.
// Each pass runs each page once (`numberOfRuns: 1`) instead of `numberOfRuns: 3` in one pass,
// which runs a page three times back to back: a slow moment on the runner then hits all three
// runs of that page and fails it. Spread over three passes, it hits at most one run per page.
if (import.meta.main) {
  // lhci would start its server on top of whatever already holds the port and score that instead.
  const inUse = await new Promise<boolean>((resolve) =>
    connect(8444, "localhost")
      .on("connect", function (this: Socket) {
        this.destroy();
        resolve(true);
      })
      .on("error", () => resolve(false)),
  );
  if (inUse) {
    console.error("Port 8444 is in use. Stop what holds it before running Lighthouse.");
    process.exit(1);
  }
  // Stops non-zero with one line saying why, not a stack trace.
  const lhci = (...args: string[]) => {
    const run = spawnSync("lhci", args, { stdio: "inherit" });
    if (run.status !== 0) {
      const why =
        run.error?.message ?? (run.signal ? `killed by ${run.signal}` : `exit ${run.status}`);
      console.error(`lhci ${args.join(" ")} failed: ${why}`);
      process.exit(run.status ?? 1);
    }
  };
  lhci("collect");
  lhci("collect", "--additive");
  lhci("collect", "--additive");
  const dir = ".lighthouseci";
  const reports = readdirSync(dir)
    .filter((name) => name.startsWith("lhr-") && name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as Report);
  console.log(`Performance per run (${reports.length} runs):`);
  for (const line of runLines(reports)) {
    console.log(`  ${line}`);
  }
  lhci("assert");
}
