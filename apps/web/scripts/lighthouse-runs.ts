// Prints one line per Lighthouse run: page, performance score and the metrics it is made of, so
// a failed run's log shows which metric dropped. Reports are never uploaded (FID-135).
import { readdirSync, readFileSync } from "node:fs";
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

if (import.meta.main) {
  const dir = process.argv[2] ?? ".lighthouseci";
  const reports = readdirSync(dir)
    .filter((name) => name.startsWith("lhr-") && name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as Report);
  console.log(`Performance per run (${reports.length} runs):`);
  for (const line of runLines(reports)) {
    console.log(`  ${line}`);
  }
}
