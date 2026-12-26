import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { load } from "js-yaml";
import { cliCompatGrep, cliCompatSpecs } from "./groups.ts";
import { formatBlocked, formatLeakReport, leakFailed } from "./leaks/report.ts";
import { bash, withDir } from "./release-harness.ts";

// ci.yml's cli-compat job (docs/decisions/0076-run-released-commands-against-pull-requests.md):
// these tests fail when the job loses a property that record gives it.

const text = readFileSync(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8");

type Step = {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
type Job = {
  needs?: string | string[];
  if?: unknown;
  environment?: unknown;
  permissions?: unknown;
  "runs-on"?: string;
  "timeout-minutes"?: unknown;
  strategy?: { "fail-fast"?: unknown; matrix?: Record<string, unknown> };
  env?: unknown;
  steps: Step[];
};

const jobs = (load(text) as { jobs: Record<string, Job> }).jobs;
const job = jobs["cli-compat"];
const planned = "steps.plan.outputs.run == 'true'";

const steps = (): Step[] => {
  assert.ok(job, "no cli-compat job");
  return job.steps;
};
const label = (s: Step): string => s.name ?? s.id ?? s.uses ?? s.run ?? "?";
const planIndex = (): number => {
  const index = steps().findIndex((s) => s.id === "plan");
  assert.ok(index >= 0, "no plan step");
  return index;
};
const named = (name: string): Step => {
  const found = steps().find((s) => s.name === name);
  assert.ok(found, `no step ${name}`);
  return found;
};
const isUpload = (s: Step): boolean => /^actions\/upload-artifact@/.test(s.uses ?? "");

test("the e2e check needs cli-compat, which has no job-level if, so a skipped run still counts", () => {
  assert.ok(job, "no cli-compat job");
  const needs = jobs.e2e?.needs;
  assert.ok(Array.isArray(needs) && needs.includes("cli-compat"), "e2e doesn't need it");
  assert.equal(job.if, undefined);
  assert.equal(job["runs-on"], "ubuntu-latest");
  assert.equal(job["timeout-minutes"], 25);
});

test("cli-compat may only read the contents and attestations, and names no environment or secret", () => {
  assert.ok(job, "no cli-compat job");
  assert.deepEqual(job.permissions, { contents: "read", attestations: "read" });
  assert.equal(job.environment, undefined);
  assert.doesNotMatch(JSON.stringify(job), /secrets\./);
});

test("cli-compat's checkout keeps no credentials", () => {
  const checkouts = steps().filter((s) => /^actions\/checkout@/.test(s.uses ?? ""));
  assert.equal(checkouts.length, 1);
  assert.equal(checkouts[0]?.with?.["persist-credentials"], false);
});

test("the plan runs right after installing dependencies, and every later step but the upload only when it says so", () => {
  const all = steps();
  const plan = planIndex();
  assert.match(all[plan - 1]?.run ?? "", /\npnpm install --frozen-lockfile\n$/);
  assert.equal(all[plan]?.if, undefined, "the plan always runs");
  const later = all.slice(plan + 1);
  assert.ok(later.length > 0);
  const upload = later.at(-1);
  assert.ok(upload && isUpload(upload), "the last step is the upload");
  assert.equal(named("Run the releases").id, "releases");
  assert.equal(upload.if, "failure() || steps.releases.outputs.retried == 'true'");
  for (const s of later.slice(0, -1)) {
    const condition = s.if ?? "";
    assert.ok(
      condition === planned || condition.startsWith(`${planned} && `),
      `${label(s)}: if is ${JSON.stringify(s.if)}`,
    );
  }
});

test("the upload leaves out saved mail under its own artifact name", () => {
  const uploads = steps().filter(isUpload);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0]?.with?.name, `e2e-observations-cli-compat-\${{ matrix.part }}`);
  assert.deepEqual(String(uploads[0]?.with?.path).trim().split("\n"), [
    "apps/e2e/observations",
    "apps/e2e/observations-retried",
    "!apps/e2e/observations/**/mail/**",
    "!apps/e2e/observations-retried/**/mail/**",
  ]);
});

test("only the plan and install steps get the run's token", () => {
  for (const s of steps()) {
    const token = s.env?.GH_TOKEN;
    if (s.id === "plan" || s.name === "Install releases") {
      assert.equal(token, `\${{ github.token }}`, label(s));
    } else {
      assert.equal(token, undefined, label(s));
    }
  }
  assert.equal(job?.env, undefined, "no job-level env");
});

test("the legs count from 1 with none left out, so each release runs in one of them", () => {
  const parts = job?.strategy?.matrix?.part;
  assert.ok(Array.isArray(parts) && parts.length > 0);
  assert.deepEqual(job?.strategy?.matrix, { part: parts.map((_, i) => i + 1) });
  assert.equal(job?.strategy?.["fail-fast"], false);
  assert.equal(steps()[planIndex()]?.env?.PART, `\${{ matrix.part }}/\${{ strategy.job-total }}`);
});

test("the plan and install steps run cli-compat.ts's plan and install", () => {
  const plan = steps()[planIndex()]?.run ?? "";
  assert.match(
    plan,
    /\nnode apps\/cli\/scripts\/cli-compat\.ts plan "\$RUNNER_TEMP\/compat" "\$PART" --output "\$GITHUB_OUTPUT"\n/,
  );
  assert.match(
    named("Install releases").run ?? "",
    /\nnode apps\/cli\/scripts\/cli-compat\.ts install "\$RUNNER_TEMP\/compat"\n/,
  );
});

test("every run of cli-compat starts with set -euo pipefail and holds no expression", () => {
  const runs = steps().filter((s) => s.run !== undefined);
  assert.ok(runs.length > 0);
  for (const s of runs) {
    assert.match(s.run ?? "", /^set -euo pipefail\n/, label(s));
    assert.doesNotMatch(s.run ?? "", /\$\{\{/, label(s));
  }
});

test("the build's floor is checked against the plan's", () => {
  const check = named("Check the floor");
  assert.equal(check.env?.FLOOR, `\${{ steps.plan.outputs.floor }}`);
  assert.match(check.run ?? "", /jq -r \.minimum apps\/web\/dist\/cli\.json/);
  assert.match(check.run ?? "", /"\$minimum" != "\$FLOOR"/);
  const all = steps();
  assert.ok(all.indexOf(check) === all.indexOf(named("Build")) + 1);
});

test("each installed release runs exactly cliCompatSpecs, named by the loop's version and path", () => {
  const run = named("Run the releases").run ?? "";
  const lines = run.split("\n").filter((line) => /\bpnpm --filter @fidant\/e2e e2e\b/.test(line));
  assert.equal(lines.length, 1);
  const match =
    /^\s*if ! PLAYWRIGHT_JSON_OUTPUT_FILE="\$report" FIDANT_E2E_CLI="\$path" FIDANT_E2E_CLI_RELEASE="\$v" pnpm --filter @fidant\/e2e e2e (.+) --grep '(.+)' --retries=1 --reporter=list,json; then$/.exec(
      lines[0] ?? "",
    );
  assert.ok(match, lines[0]);
  assert.deepEqual(match[1]?.split(" "), [...cliCompatSpecs]);
  assert.equal(match[2], cliCompatGrep);
  assert.match(run, /read -r v path\b/);
  assert.match(
    run,
    /\[\[ \$v =~ \^\(0\|\[1-9\]\[0-9\]\*\)\\\.\(0\|\[1-9\]\[0-9\]\*\)\\\.\(0\|\[1-9\]\[0-9\]\*\)\$ \]\]/,
    "the loop checks each version again",
  );
  assert.match(run, /installed\.tsv/);
  assert.match(run, /::error::.*\$v.*0055.*needsCliAfter.*0076/);
  assert.doesNotMatch(run, /FIDANT_E2E_GROUP/);
});

test("one build serves every release, before any runs, and it trusts no Slack test key", () => {
  const build = named("Build");
  assert.equal(build.run, "set -euo pipefail\npnpm run build\n");
  assert.doesNotMatch(named("Run the releases").run ?? "", /pnpm (run )?build|pnpm e2e\b/);
  const all = steps();
  assert.ok(all.indexOf(build) < all.indexOf(named("Run the releases")));
});

/** Runs the loop over `reports`, one release each, with a pnpm that leaves that report, unless its status is "unreported", and observations, and exits 1 on "unexpected". */
function runReleases(...reports: { status: string; error?: string }[]) {
  return withDir((dir) => {
    const file = (path: string, content: string, mode = 0o644) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content, { mode });
    };
    const versions = reports.map((_, i) => `0.${i + 1}.0`);
    // In CI, Playwright puts the pull request's diff in the report, and a diff can hold any text.
    const config = { metadata: { gitDiff: `+${leakFailed("")}` } };
    const cli = (v: string) => `compat/${v}/install/dist/fidant.mjs`;
    file("compat/installed.tsv", versions.map((v) => `${v}\t${join(dir, cli(v))}\n`).join(""));
    reports.forEach(({ status, error }, i) => {
      const v = versions[i] as string;
      file(cli(v), "");
      if (status === "unreported") {
        return;
      }
      const results = error ? [{ errors: [{ message: error }] }, { errors: [] }] : [{ errors: [] }];
      const spec = {
        title: "sends",
        file: "cli-send.spec.ts",
        line: 7,
        tests: [{ status, results }],
      };
      file(
        `${v}.json`,
        JSON.stringify({ config, suites: [{ specs: [], suites: [{ specs: [spec] }] }] }),
      );
    });
    file(
      "bin/pnpm",
      `#!/bin/sh
from="$RUNNER_TEMP/$FIDANT_E2E_CLI_RELEASE.json"
[ ! -f "$from" ] || cp "$from" "$PLAYWRIGHT_JSON_OUTPUT_FILE"
mkdir -p apps/e2e/observations
echo "$FIDANT_E2E_CLI_RELEASE" > apps/e2e/observations/run
! grep -qs '"unexpected"' "$from"
`,
      0o755,
    );
    file("output", "");
    file("summary", "");
    const { status, stdout, stderr } = bash(named("Run the releases").run ?? "", dir, {
      PATH: `${dir}/bin:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, "output"),
      GITHUB_STEP_SUMMARY: join(dir, "summary"),
    });
    return {
      status,
      stderr,
      stdout,
      summary: readFileSync(join(dir, "summary"), "utf8"),
      output: readFileSync(join(dir, "output"), "utf8"),
      kept: versions.filter((v) =>
        existsSync(join(dir, "apps/e2e/observations-retried", v, "run")),
      ),
    };
  });
}

test("a test that passes only when retried passes with a warning and a summary line, and its recordings are kept", () => {
  const line = "fidant 0.1.0 passed only when retried: cli-send.spec.ts:7 sends";
  const flaky = runReleases({ status: "flaky", error: "Lost connection" }, { status: "expected" });
  assert.equal(flaky.status, 0);
  assert.match(flaky.stdout, new RegExp(`^::warning::cli-compat: ${line}$`, "m"));
  assert.equal(flaky.stdout.match(/::warning::/g)?.length, 1);
  assert.equal(flaky.summary, `- ${line}\n`);
  assert.equal(flaky.output, "retried=true\n");
  assert.deepEqual(flaky.kept, ["0.1.0"]);

  const clean = runReleases({ status: "expected" }, { status: "skipped" });
  assert.equal(clean.status, 0);
  assert.equal(flaky.stderr + clean.stderr, "");
  assert.doesNotMatch(clean.stdout, /::(warning|error)::/);
  assert.deepEqual([clean.summary, clean.output, clean.kept], ["", "", []]);
});

test("a test that fails twice, or a leak check that fails once, fails the job", () => {
  const failed = runReleases({ status: "unexpected", error: "Lost connection" });
  assert.equal(failed.status, 1);
  assert.match(
    failed.stdout,
    /^::error::cli-compat: fidant 0\.1\.0 fails against this pull request/m,
  );

  for (const message of [
    formatLeakReport([], ["run/out.log:2: key"]),
    formatBlocked(["  recipient (request): https://example.com/"]),
  ]) {
    const leaked = runReleases({ status: "flaky", error: `Error: ${message}` });
    assert.equal(leaked.status, 1, message);
    assert.match(leaked.stdout, /^::error::cli-compat: a leak check failed with fidant 0\.1\.0/m);
  }
});

test("a release whose run left no report fails the job", () => {
  assert.notEqual(runReleases({ status: "expected" }, { status: "unreported" }).status, 0);
});
