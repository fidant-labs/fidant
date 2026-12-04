import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { load } from "js-yaml";
import { commandCompatSpecs } from "./groups.ts";

// ci.yml's command-compat job (docs/decisions/0076-run-released-commands-against-pull-requests.md):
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
  env?: unknown;
  steps: Step[];
};

const jobs = (load(text) as { jobs: Record<string, Job> }).jobs;
const job = jobs["command-compat"];
const planned = "steps.plan.outputs.run == 'true'";

const steps = (): Step[] => {
  assert.ok(job, "no command-compat job");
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

test("the e2e check needs command-compat, which has no job-level if, so a skipped run still counts", () => {
  assert.ok(job, "no command-compat job");
  const needs = jobs.e2e?.needs;
  assert.ok(Array.isArray(needs) && needs.includes("command-compat"), "e2e doesn't need it");
  assert.equal(job.if, undefined);
  assert.equal(job["runs-on"], "ubuntu-latest");
  assert.equal(job["timeout-minutes"], 25);
});

test("command-compat may only read the contents and attestations, and names no environment or secret", () => {
  assert.ok(job, "no command-compat job");
  assert.deepEqual(job.permissions, { contents: "read", attestations: "read" });
  assert.equal(job.environment, undefined);
  assert.doesNotMatch(JSON.stringify(job), /secrets\./);
});

test("command-compat's checkout keeps no credentials", () => {
  const checkouts = steps().filter((s) => /^actions\/checkout@/.test(s.uses ?? ""));
  assert.equal(checkouts.length, 1);
  assert.equal(checkouts[0]?.with?.["persist-credentials"], false);
});

test("the plan runs right after installing dependencies, and every later step but the failure upload only when it says so", () => {
  const all = steps();
  const plan = planIndex();
  assert.match(all[plan - 1]?.run ?? "", /\npnpm install --frozen-lockfile\n$/);
  assert.equal(all[plan]?.if, undefined, "the plan always runs");
  const later = all.slice(plan + 1);
  assert.ok(later.length > 0);
  const upload = later.at(-1);
  assert.ok(upload && isUpload(upload), "the last step is the failure upload");
  assert.equal(upload.if, "failure()");
  for (const s of later.slice(0, -1)) {
    const condition = s.if ?? "";
    assert.ok(
      condition === planned || condition.startsWith(`${planned} && `),
      `${label(s)}: if is ${JSON.stringify(s.if)}`,
    );
  }
});

test("the failure upload leaves out saved mail under its own artifact name", () => {
  const uploads = steps().filter(isUpload);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0]?.with?.name, "e2e-observations-command-compat");
  assert.deepEqual(String(uploads[0]?.with?.path).trim().split("\n"), [
    "apps/e2e/observations",
    "!apps/e2e/observations/**/mail/**",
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

test("the plan and install steps run command-compat.ts's plan and install", () => {
  const plan = steps()[planIndex()]?.run ?? "";
  assert.match(
    plan,
    /\nnode apps\/cli\/scripts\/command-compat\.ts plan "\$RUNNER_TEMP\/compat" --output "\$GITHUB_OUTPUT"\n/,
  );
  assert.match(
    named("Install releases").run ?? "",
    /\nnode apps\/cli\/scripts\/command-compat\.ts install "\$RUNNER_TEMP\/compat"\n/,
  );
});

test("every run of command-compat starts with set -euo pipefail and holds no expression", () => {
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
  assert.match(check.run ?? "", /jq -r \.minimum apps\/web\/dist\/command\.json/);
  assert.match(check.run ?? "", /"\$minimum" != "\$FLOOR"/);
  const all = steps();
  assert.ok(all.indexOf(check) === all.indexOf(named("Build")) + 1);
});

test("each installed release runs exactly commandCompatSpecs, named by the loop's version and path", () => {
  const run = named("Run the releases").run ?? "";
  const lines = run.split("\n").filter((line) => /\bpnpm --filter @fidant\/e2e e2e\b/.test(line));
  assert.equal(lines.length, 1);
  const match =
    /^\s*if ! FIDANT_E2E_CLI="\$path" FIDANT_E2E_CLI_RELEASE="\$v" pnpm --filter @fidant\/e2e e2e (.+); then$/.exec(
      lines[0] ?? "",
    );
  assert.ok(match, lines[0]);
  assert.deepEqual(match[1]?.split(" "), [...commandCompatSpecs]);
  assert.match(run, /read -r v path\b/);
  assert.match(
    run,
    /\[\[ \$v =~ \^\(0\|\[1-9\]\[0-9\]\*\)\\\.\(0\|\[1-9\]\[0-9\]\*\)\\\.\(0\|\[1-9\]\[0-9\]\*\)\$ \]\]/,
    "the loop checks each version again",
  );
  assert.match(run, /installed\.tsv/);
  assert.match(run, /::error::.*\$v.*0055.*needsCommandAfter.*0076/);
  assert.doesNotMatch(run, /FIDANT_E2E_GROUP/);
});

test("one build serves every release, before any runs, and it trusts no Slack test key", () => {
  const build = named("Build");
  assert.equal(build.run, "set -euo pipefail\npnpm run build\n");
  assert.doesNotMatch(named("Run the releases").run ?? "", /pnpm (run )?build|pnpm e2e\b/);
  const all = steps();
  assert.ok(all.indexOf(build) < all.indexOf(named("Run the releases")));
});
