import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import { relayOutput, relays } from "../../infra/src/config.ts";
import { groups } from "./groups.ts";
import { bash, withDir } from "./release-harness.ts";

const dir = new URL("../../../.github/workflows/", import.meta.url);
const parse = (name: string): Record<string, unknown> => {
  const doc = load(readFileSync(new URL(name, dir), "utf8"));
  assert.ok(doc && typeof doc === "object", `${name}: not a mapping`);
  return doc as Record<string, unknown>;
};
const safeEvents = ["push", "pull_request", "schedule", "workflow_dispatch"];
const reviewCondition = [
  "github.event.pull_request.head.repo.full_name == github.repository &&",
  "github.event.pull_request.base.ref == 'main' &&",
  `contains(fromJSON('[633855,12341157,366906199]'), github.event.pull_request.user.id) &&`,
  "github.event.pull_request.draft == false",
].join(" ");

test("every workflow runs only on push, pull_request, schedule or workflow_dispatch, except release-jobs.yml, which runs only when release.yml calls it", () => {
  const names = readdirSync(dir).filter((n) => /\.ya?ml$/.test(n));
  assert.ok(names.length > 0);
  for (const name of names) {
    const on = parse(name).on;
    assert.ok(
      on && typeof on === "object" && !Array.isArray(on),
      `${name}: on is not a mapping of events`,
    );
    if (name === "release-jobs.yml") {
      assert.deepEqual(Object.keys(on), ["workflow_call"]);
      continue;
    }
    for (const event of Object.keys(on)) {
      assert.ok(safeEvents.includes(event), `${name}: ${event}`);
    }
    if (name !== "release.yml") {
      assert.doesNotMatch(readFileSync(new URL(name, dir), "utf8"), /release-jobs\.yml/, name);
    }
  }
});

test("the Claude review runs only for maintainers' and the agent App's pull requests from this repository into main", () => {
  const jobs = Object.entries(
    (parse("claude-review.yml").jobs ?? {}) as Record<string, { if?: unknown }>,
  );
  assert.ok(jobs.length > 0);
  for (const [id, job] of jobs) {
    const condition = typeof job.if === "string" ? job.if.replace(/\s+/g, " ").trim() : job.if;
    assert.equal(condition, reviewCondition, `job ${id}`);
  }
});

test("the Claude review run fails after posting a review that is not an approval", () => {
  const jobs = parse("claude-review.yml").jobs as Record<
    string,
    { steps?: { name?: string; id?: string; if?: unknown; run?: string }[] }
  >;
  const steps = jobs.review?.steps ?? [];
  const submit = steps.findIndex((s) => s.name === "Submit review");
  assert.ok(submit >= 0, "no Submit review step");
  assert.equal(steps[submit]?.id, "submit");
  assert.match(steps[submit]?.run ?? "", /echo "event=\$event" >> "\$GITHUB_OUTPUT"\n$/);
  const last = steps.at(-1);
  assert.equal(steps.length, submit + 2, "the failing step comes right after Submit review");
  assert.equal(last?.if, "steps.submit.outputs.event != 'APPROVE'");
  assert.match(last?.run ?? "", /\bexit 1\b/);
});

test("the Claude review logs why a call was refused, and no text the model wrote", () => {
  const jobs = parse("claude-review.yml").jobs as Record<
    string,
    { steps?: { name?: string; run?: string }[] }
  >;
  const run = jobs.review?.steps?.find((s) => s.name === "Review")?.run ?? "";
  const filter = /jq -c '([^']+)' "\$RUNNER_TEMP\/result\.json"/.exec(run)?.[1] ?? "";
  const logged = (output_tokens: number) =>
    JSON.parse(
      execFileSync("jq", ["-c", filter], {
        encoding: "utf8",
        input: JSON.stringify({
          is_error: true,
          api_error_status: 400,
          result: "Credit balance is too low",
          usage: { output_tokens },
        }),
      }),
    ) as { api_error_status: unknown; error: unknown };
  assert.equal(logged(0).api_error_status, 400);
  assert.equal(logged(0).error, "Credit balance is too low");
  assert.equal(logged(7).error, null);
});

test("every nightly leg runs the suite with FIDANT_E2E_LEAK_FULL=1 passed through env -i, and ci.yml never sets it", () => {
  const jobs = Object.entries(
    parse("nightly.yml").jobs as Record<
      string,
      { env?: Record<string, unknown>; steps?: { name?: string; run?: string }[] }
    >,
  );
  const suites = jobs.filter(([, job]) =>
    (job.steps ?? []).some((s) => /playwright" test\b/.test(s.run ?? "")),
  );
  assert.ok(suites.length > 0, "no nightly job runs the suite");
  for (const [id, job] of suites) {
    assert.equal(job.env?.FIDANT_E2E_LEAK_FULL, "1", `job ${id}`);
    const runs = (job.steps ?? []).filter((s) => /playwright" test\b/.test(s.run ?? ""));
    for (const step of runs) {
      const run = step.run ?? "";
      assert.match(run, /\benv -i\b/, `job ${id}: ${step.name}`);
      assert.match(
        run,
        / FIDANT_E2E_LEAK_FULL="\$FIDANT_E2E_LEAK_FULL" /,
        `job ${id}: ${step.name} drops FIDANT_E2E_LEAK_FULL at env -i`,
      );
    }
  }
  assert.doesNotMatch(
    readFileSync(new URL("ci.yml", dir), "utf8"),
    /FIDANT_E2E_LEAK_FULL/,
    "pull request runs stay on the capped base64 needles",
  );
});

test("nightly's report job needs every other nightly job and runs after each night that isn't for a pull request", () => {
  const jobs = parse("nightly.yml").jobs as Record<
    string,
    { needs?: string | string[]; if?: string }
  >;
  const report = jobs.report;
  assert.ok(report, "no report job");
  const needs = typeof report.needs === "string" ? [report.needs] : (report.needs ?? []);
  const others = Object.keys(jobs).filter((id) => id !== "report");
  assert.deepEqual(
    [...needs].sort(),
    others.sort(),
    "a nightly job that fails would open no issue",
  );
  assert.equal(
    report.if,
    "always() && github.event_name != 'pull_request'",
    "a matrix job's result can read success with a leg cancelled, as run 50257044088's did",
  );
});

test("nightly's install job names its macOS image, so a move of macos-latest changes nothing without a pull request", () => {
  const jobs = parse("nightly.yml").jobs as Record<string, Job>;
  assert.deepEqual(jobs.install?.strategy?.matrix, { os: ["ubuntu-latest", "macos-26"] });
});

// Stands in for gh: answers the run's jobs and the open issues from STUB_DIR through jq, and saves an issue call's arguments.
const reportGh = `#!/bin/bash
if [ "$1" = issue ]; then printf '%s\\0' "$@" >"$STUB_DIR/issue"; exit; fi
for arg; do [ "$prev" = --jq ] && filter=$arg; prev=$arg; done
case "$*" in
*"repos/fidant-labs/fidant/actions/runs/1/jobs?per_page=100"*) jq -r "$filter" "$STUB_DIR/jobs.json" ;;
*"--paginate repos/fidant-labs/fidant/issues?state=open&per_page=100"*) jq -r "$filter" "$STUB_DIR/issues.json" ;;
*) echo "unexpected: gh $*" >&2; exit 1 ;;
esac
`;

const runReport = (
  workflow: string,
  issues: object[],
  jobs: object[] = [],
  env: Record<string, string> = {},
) => {
  const steps =
    (parse(workflow).jobs as Record<string, { steps?: { run?: string }[] }>).report?.steps ?? [];
  assert.equal(steps.length, 1);
  let result: { status: number | null; issue: string[] } = { status: null, issue: [] };
  withDir((dir) => {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin", "gh"), reportGh, { mode: 0o755 });
    writeFileSync(join(dir, "jobs.json"), JSON.stringify({ total_count: jobs.length, jobs }));
    writeFileSync(join(dir, "issues.json"), JSON.stringify(issues));
    const { status, stderr } = bash(steps[0]?.run ?? "", dir, {
      PATH: `${dir}/bin:${process.env.PATH}`,
      STUB_DIR: dir,
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "fidant-labs/fidant",
      GITHUB_RUN_ID: "1",
      GITHUB_REF_NAME: "main",
      GITHUB_SHA: "a".repeat(40),
      ...env,
    });
    assert.equal(stderr, "");
    const call = join(dir, "issue");
    result = {
      status,
      issue: existsSync(call) ? readFileSync(call, "utf8").split("\0").slice(0, -1) : [],
    };
  });
  return result;
};

test("nightly's report lists each job that didn't pass, one that no runner took as no runner, and says nothing when all passed", () => {
  const report = (jobs: object[]) =>
    runReport(
      "nightly.yml",
      [{ number: 7, title: "Nightly failed", user: { login: "github-actions[bot]" } }],
      jobs,
    );
  const leg = (name: string, conclusion: string, runner_name: string) => ({
    name,
    status: "completed",
    conclusion,
    runner_name,
  });
  const passed = [
    leg("e2e (chromium)", "success", "GitHub Actions 1"),
    leg("install (ubuntu-latest)", "success", "GitHub Actions 2"),
    { name: "report", status: "in_progress", conclusion: null, runner_name: "GitHub Actions 3" },
  ];
  assert.deepEqual(report(passed), { status: 0, issue: [] });
  assert.deepEqual(
    report([
      ...passed,
      leg("install (macos-26)", "cancelled", ""),
      leg("e2e (webkit)", "cancelled", "GitHub Actions 4"),
      leg("e2e (firefox)", "failure", "GitHub Actions 5"),
    ]),
    {
      status: 0,
      issue: [
        "issue",
        "comment",
        "7",
        "--body",
        "https://github.com/fidant-labs/fidant/actions/runs/1 on main\n\n- install (macos-26): no runner\n- e2e (webkit): cancelled\n- e2e (firefox): failure",
      ],
    },
  );
});

for (const [workflow, job, title, unless] of [
  ["promote.yml", "promote", "Promote failed", ""],
  ["release.yml", "release", "Release failed", " && needs.release.outputs.superseded != 'true'"],
] as const) {
  test(`${workflow} reports a failed or cancelled run with the run, its commit and the runbook, on the Actions bot's open issue or a new one`, () => {
    const jobs = parse(workflow).jobs as Record<string, Job>;
    assert.deepEqual(Object.keys(jobs), [job, "report"]);
    assert.equal(jobs.report?.needs, job);
    assert.equal(
      jobs.report?.if,
      `always() && (needs.${job}.result == 'failure' || needs.${job}.result == 'cancelled')${unless}`,
    );
    const [step] = (jobs.report?.steps ?? []) as { env?: Record<string, string> }[];
    assert.deepEqual(Object.keys(step?.env ?? {}), ["GH_TOKEN", "GH_REPO"]);
    assert.match(step?.env?.GH_TOKEN ?? "", /^\$\{\{ github\.token \}\}$/);
    assert.match(step?.env?.GH_REPO ?? "", /^\$\{\{ github\.repository \}\}$/);
    const body = `https://github.com/fidant-labs/fidant/actions/runs/1 on ${"a".repeat(40)}\n\nWhat to do next: https://github.com/fidant-labs/fidant/blob/main/docs/runbooks/release-failures.md`;
    const bot = { login: "github-actions[bot]" };
    const others = [
      { number: 4, title, user: { login: "someone" } },
      { number: 5, title, user: bot, pull_request: {} },
      { number: 6, title: "Nightly failed", user: bot },
    ];
    assert.deepEqual(runReport(workflow, others), {
      status: 0,
      issue: ["issue", "create", "--title", title, "--body", body],
    });
    assert.deepEqual(runReport(workflow, [...others, { number: 7, title, user: bot }]), {
      status: 0,
      issue: ["issue", "comment", "7", "--body", body],
    });
  });
}

test("served-code.yml runs on each push to production and on a schedule, and no such run cancels one in progress", () => {
  const { on, concurrency } = parse("served-code.yml") as Record<string, Record<string, unknown>>;
  assert.deepEqual(on?.push, { branches: ["production"] });
  assert.deepEqual(on?.schedule, [{ cron: "17 * * * *" }]);
  assert.match(String(concurrency?.group), /^served-code-\$\{\{ github\.ref \}\}$/);
  assert.match(
    String(concurrency?.["cancel-in-progress"]),
    /^\$\{\{ github\.event_name == 'pull_request' \}\}$/,
  );
});

test("the workflow whose runs FidantApp's site check asks for exists and runs on a schedule", () => {
  const code = readFileSync(
    new URL("../../infra/src/site-check/index.mjs", import.meta.url),
    "utf8",
  );
  const name = /\/actions\/workflows\/([^/]+)\/runs\?event=schedule&/.exec(code)?.[1];
  assert.ok(name, "the address in index.mjs names a workflow");
  assert.ok((parse(name).on as Record<string, unknown>).schedule, name);
});

test("served-code.yml's build and comparisons hold no secret and no write, and the comparisons install nothing", () => {
  type Scoped = {
    needs?: unknown;
    if?: string;
    environment?: unknown;
    permissions?: unknown;
    steps?: { id?: string; uses?: string; run?: string; with?: Record<string, unknown> }[];
  };
  const workflow = parse("served-code.yml");
  assert.deepEqual(workflow.permissions, { contents: "read" });
  const jobs = workflow.jobs as Record<string, Scoped>;
  assert.deepEqual(Object.keys(jobs), ["build", "compare", "attested", "report"]);
  const { build, compare, attested, report } = jobs;
  assert.equal(build?.permissions, undefined);
  assert.deepEqual(compare?.permissions, { contents: "read", actions: "read" });
  assert.deepEqual(attested?.permissions, {
    contents: "read",
    actions: "read",
    attestations: "read",
  });
  assert.equal(attested?.needs, undefined);
  assert.equal(attested?.if, "github.event_name != 'pull_request'");
  assert.equal(attested?.steps?.[0]?.with?.ref, "main");
  assert.deepEqual(
    attested?.steps?.flatMap((step) => step.run ?? []),
    ["node .github/scripts/check-served.ts --attested"],
  );
  for (const job of [build, compare, attested]) {
    assert.equal(job?.environment, undefined);
    assert.doesNotMatch(JSON.stringify(job), /\bsecrets\b|\bcache\b/);
  }
  assert.equal(build?.steps?.[0]?.with?.ref, "production");
  assert.equal(build?.steps?.[1]?.id, "commit", "the commit is read before any package runs");
  assert.deepEqual(
    compare?.steps?.flatMap((step) => step.run ?? []),
    ['node .github/scripts/check-served.ts "$RUNNER_TEMP/web" "$COMMIT"'],
  );
  assert.match(
    String(compare?.steps?.[0]?.with?.ref),
    /^\$\{\{ github\.event_name == 'pull_request' && github\.sha \|\| 'main' \}\}$/,
  );
  assert.deepEqual(report?.needs, ["build", "compare", "attested"]);
  const ended = (job: string) =>
    `needs.${job}.result == 'failure' || needs.${job}.result == 'cancelled'`;
  assert.equal(
    report?.if,
    `always() && github.event_name != 'pull_request' && (((${ended("build")} || ${ended("compare")}) && needs.compare.outputs.result != 'superseded') || ((${ended("attested")}) && needs.attested.outputs.result != 'superseded'))`,
  );
});

test("served-code.yml reports each comparison by itself, a list missing in one place apart from none at all, on the Actions bot's open issue or a new one", () => {
  const title = "Served code check failed";
  const others = [
    { number: 4, title, user: { login: "someone" } },
    { number: 6, title: "Nightly failed", user: { login: "github-actions[bot]" } },
  ];
  const report = (env: Record<string, string>, issues: object[] = others) =>
    runReport("served-code.yml", issues, [], {
      COMPARED: "success",
      RESULT: "",
      ATTESTED: "success",
      LISTED: "",
      ...env,
    }).issue;
  const body = (...said: string[]) =>
    [
      "https://github.com/fidant-labs/fidant/actions/runs/1",
      ...said,
      "What to do next: https://github.com/fidant-labs/fidant/blob/main/docs/runbooks/served-code.md",
    ].join("\n\n");
  const built = "fidant.se answered with a build of the newest commit on production.";
  const listed = "fidant.se answered with the files on the signed list of the newest release.";
  assert.deepEqual(report({ COMPARED: "failure", RESULT: "different" }), [
    "issue",
    "create",
    "--title",
    title,
    "--body",
    body(
      "fidant.se answered with something else than a build of the newest commit on production. A failed release can cause this. The log of the compare job lists what differs.",
      listed,
    ),
  ]);
  const open = { number: 7, title, user: { login: "github-actions[bot]" } };
  assert.deepEqual(report({ ATTESTED: "failure", LISTED: "one-list" }, [...others, open]), [
    "issue",
    "comment",
    "7",
    "--body",
    body(
      built,
      "fidant.se answered with the files on the signed list of the newest release, but only one of the list's two places has it. The log of the attested job says which one lacks it.",
    ),
  ]);
  const said = (env: Record<string, string>) => report(env).at(-1)?.split("\n\n").slice(1, -1);
  const [unbuilt, unlisted] = said({ COMPARED: "skipped", ATTESTED: "cancelled" }) ?? [];
  assert.match(unbuilt ?? "", /with a build did not finish or did not compare everything/);
  assert.match(unlisted ?? "", /with the signed list of the newest release did not finish/);
  for (const untold of [unbuilt, unlisted]) {
    assert.match(
      untold ?? "",
      /can't tell what fidant\.se serves\. A swapped site can look like this/,
    );
  }
  assert.equal(
    said({ ATTESTED: "failure", LISTED: "no-list" })?.[1],
    "No signed list of the newest release's files could be verified, so this comparison can't tell what fidant.se serves. The release may have made none, but a swapped site can look like this too. The log of the attested job says why.",
  );
  assert.match(
    said({ ATTESTED: "failure", LISTED: "different" })?.[1] ?? "",
    /^fidant\.se answered with something else than the files on the signed list/,
  );
  assert.match(
    said({ COMPARED: "failure", RESULT: "superseded", ATTESTED: "failure" })?.[0] ?? "",
    /^Production moved on/,
  );
  assert.ok(existsSync(new URL("../../../docs/runbooks/served-code.md", import.meta.url)));
});

test("only the report jobs may write issues, and they hold no secret, environment, other write or action", () => {
  const names = readdirSync(dir).filter((n) => /\.ya?ml$/.test(n));
  type Scoped = { permissions?: unknown; environment?: unknown; uses?: unknown; steps?: object[] };
  const writesIssues = (p: unknown) =>
    p === "write-all" ||
    (!!p && typeof p === "object" && (p as Record<string, unknown>).issues === "write");
  const writers: Record<string, unknown> = {};
  for (const name of names) {
    const workflow = parse(name);
    assert.ok(
      workflow.permissions && !writesIssues(workflow.permissions),
      `${name}: permissions, whose default a repository setting decides`,
    );
    for (const [id, job] of Object.entries((workflow.jobs ?? {}) as Record<string, Scoped>)) {
      if (!writesIssues(job.permissions)) {
        continue;
      }
      writers[`${name} ${id}`] = job.permissions;
      assert.equal(job.environment, undefined, `${name} ${id}`);
      assert.equal(job.uses, undefined, `${name} ${id}`);
      assert.ok(!(job.steps ?? []).some((step) => "uses" in step), `${name} ${id}`);
      assert.doesNotMatch(JSON.stringify(job), /\bsecrets\b/, `${name} ${id}`);
    }
  }
  assert.deepEqual(writers, {
    "lighthouse.yml report": { issues: "write" },
    "nightly.yml report": { actions: "read", issues: "write" },
    "promote.yml report": { issues: "write" },
    "release.yml report": { issues: "write" },
    "served-code.yml report": { issues: "write" },
  });
});

test("deploy-infra.yml skips a push that changes only Markdown under apps/infra, and no infra code reads Markdown", () => {
  assert.deepEqual(parse("deploy-infra.yml").on, {
    push: {
      branches: ["main"],
      paths: [
        "apps/infra/**",
        "!apps/infra/**/*.md",
        "package.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
        ".node-version",
        ".github/scripts/install-pnpm.sh",
        ".github/workflows/deploy-infra.yml",
      ],
    },
  });
  const infra = new URL("../../infra/", import.meta.url);
  const files = readdirSync(infra, { recursive: true, encoding: "utf8" }).filter(
    (path) =>
      !/(^|\/)(node_modules|cdk\.out)(\/|$)/.test(path) &&
      !path.endsWith(".md") &&
      statSync(new URL(path, infra)).isFile(),
  );
  assert.ok(files.includes("src/app.ts"), "the walk found no infra code");
  for (const path of files) {
    assert.doesNotMatch(readFileSync(new URL(path, infra), "utf8"), /\.md["'`]/i, path);
  }
});

test("every job that runs pnpm installs it with install-pnpm.sh first, and every setup-node takes .node-version's exact release", () => {
  const version = readFileSync(new URL("../../../.node-version", import.meta.url), "utf8");
  assert.match(version, /^\d+\.\d+\.\d+\n$/);
  type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
  let installs = 0;
  for (const name of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const text = readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(text, /uses: pnpm\/|corepack|npm (install|i) .*pnpm/, name);
    const jobs = parse(name).jobs as Record<string, { steps?: Step[] }>;
    for (const [id, { steps = [] }] of Object.entries(jobs)) {
      const install = steps.findIndex((step) =>
        /^(set -euo pipefail\n)?\.github\/scripts\/install-pnpm\.sh\n?$/.test(step.run ?? ""),
      );
      const first = steps.findIndex(
        (step) => step.with?.cache === "pnpm" || /^\s*pnpm /m.test(step.run ?? ""),
      );
      installs += Number(install >= 0);
      assert.ok(first < 0 || (install >= 0 && install < first), `${name}: ${id}`);
      for (const step of steps.filter((step) => step.uses?.startsWith("actions/setup-node@"))) {
        assert.equal(step.with?.["node-version-file"], ".node-version", `${name}: ${id}`);
        assert.equal(step.with?.["node-version"], undefined, `${name}: ${id}`);
      }
    }
  }
  assert.ok(installs > 0);
});

test("install-pnpm.sh puts pnpm on PATH only when the tarball has packageManager's sha512", () => {
  const script = fileURLToPath(
    new URL("../../../.github/scripts/install-pnpm.sh", import.meta.url),
  );
  const install = (packageManager: (sum: string) => string) =>
    withDir((cwd) => {
      mkdirSync(join(cwd, "package", "bin"), { recursive: true });
      writeFileSync(join(cwd, "package", "bin", "pnpm.mjs"), "#!/bin/sh\necho pnpm runs\n", {
        mode: 0o755,
      });
      execFileSync("tar", ["-czf", "served.tgz", "package"], { cwd });
      const sum = createHash("sha512").update(readFileSync(join(cwd, "served.tgz")));
      const manifest = { packageManager: packageManager(sum.digest("hex")) };
      writeFileSync(join(cwd, "package.json"), JSON.stringify(manifest));
      mkdirSync(join(cwd, "stubs"));
      writeFileSync(
        join(cwd, "stubs", "curl"),
        '#!/bin/sh\necho "$@" >>curl.log\ncp served.tgz "$RUNNER_TEMP/pnpm/pnpm.tgz"\n',
        { mode: 0o755 },
      );
      const path = join(cwd, "github-path");
      writeFileSync(path, "");
      const { status, stdout } = bash(script, cwd, {
        PATH: `${join(cwd, "stubs")}:${process.env.PATH}`,
        RUNNER_TEMP: cwd,
        GITHUB_PATH: path,
      });
      const added = readFileSync(path, "utf8").trim();
      const log = join(cwd, "curl.log");
      return {
        status,
        stdout,
        fetched: existsSync(log) ? readFileSync(log, "utf8") : "",
        runs: added && execFileSync(join(added, "pnpm"), { encoding: "utf8" }),
      };
    });
  const good = install((sum) => `pnpm@1.2.3+sha512.${sum}`);
  assert.equal(good.status, 0, good.stdout);
  assert.match(good.fetched, / https:\/\/registry\.npmjs\.org\/pnpm\/-\/pnpm-1\.2\.3\.tgz$/m);
  assert.equal(good.runs, "pnpm runs\n");
  const wrong = install(() => `pnpm@1.2.3+sha512.${"0".repeat(128)}`);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout, /::error::pnpm 1\.2\.3 is not the one/);
  assert.equal(wrong.runs, "");
  for (const manager of ["pnpm@1.2.3", "pnpm@1.2.3+sha512.abc", "pnpm@^1.2.3"]) {
    const unpinned = install(() => manager);
    assert.equal(unpinned.status, 1, manager);
    assert.match(unpinned.stdout, /::error::packageManager is not/, manager);
    assert.equal(unpinned.fetched + unpinned.runs, "", manager);
  }
});

test("no workflow deploys FidantCi, FidantOrg or FidantWatch: only deploy-infra.yml runs cdk, and only to deploy literal stack names", () => {
  const names = readdirSync(dir).filter((n) => /\.ya?ml$/.test(n));
  assert.ok(names.includes("deploy-infra.yml"));
  for (const name of names) {
    const text = readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(
      text,
      /fidantci|fidantorg|fidantwatch|FIDANT_MGMT_ACCOUNT|FIDANT_ORG_ID/i,
      name,
    );
    if (name !== "deploy-infra.yml") {
      assert.doesNotMatch(text, /\bcdk\b/, name);
    }
  }
  const strings = (v: unknown): string[] =>
    typeof v === "string"
      ? [v]
      : v && typeof v === "object"
        ? Object.values(v).flatMap(strings)
        : [];
  const cdk = (v: unknown) => strings(v).filter((s) => /\bcdk\b/.test(s));
  const workflow = parse("deploy-infra.yml");
  assert.deepEqual(cdk(workflow), [
    `pnpm --filter ./apps/infra cdk deploy \${{ matrix.stack }} --require-approval never`,
    'pnpm --filter ./apps/infra cdk deploy FidantApp --require-approval never --outputs-file "$RUNNER_TEMP/outputs.json"',
    "pnpm --filter ./apps/infra cdk deploy FidantDns --require-approval never",
  ]);
  const jobs = Object.values(
    (workflow.jobs ?? {}) as Record<string, { strategy?: { matrix?: { include?: unknown } } }>,
  ).filter((job) => job.strategy);
  assert.equal(jobs.length, 1);
  const matrix = jobs[0]?.strategy?.matrix ?? {};
  assert.deepEqual(Object.keys(matrix), ["include"]);
  assert.ok(Array.isArray(matrix.include) && matrix.include.length > 0, "matrix.include");
  for (const entry of matrix.include as { stack?: unknown }[]) {
    assert.match(String(entry.stack), /^Fidant[A-Za-z]+$/);
  }
});

type DeployJob = Record<string, unknown> & {
  needs?: unknown;
  if?: unknown;
  outputs?: Record<string, string>;
  strategy?: { matrix?: { include?: { stack?: string }[] } };
  steps?: { id?: string; run?: string; env?: Record<string, string> }[];
};
const deployJobs = () => parse("deploy-infra.yml").jobs as Record<string, DeployJob>;

test("deploy-infra.yml deploys FidantDns only after FidantApp succeeded, with FidantApp's relay outputs passed through env", () => {
  const jobs = deployJobs();
  const { deploy, app, dns } = jobs;
  assert.ok(deploy && app && dns);
  assert.deepEqual(Object.keys(jobs).sort(), ["app", "deploy", "dns"]);
  const matrix = (deploy.strategy?.matrix?.include ?? []).map((entry) => entry.stack);
  assert.ok(!matrix.includes("FidantApp") && !matrix.includes("FidantDns"), String(matrix));
  assert.equal(app.needs, undefined);
  assert.equal(dns.needs, "app");
  assert.equal(dns.if, undefined, "dns must not run when app failed or was skipped");
  assert.deepEqual(app.outputs, { relays: `\${{ steps.relays.outputs.relays }}` });
  assert.equal(app.steps?.at(-1)?.id, "relays");
  assert.deepEqual(dns.steps?.at(-1)?.env, {
    FIDANT_DNS_ACCOUNT: `\${{ secrets.FIDANT_DNS_ACCOUNT }}`,
    FIDANT_POC_ACCOUNT: `\${{ secrets.FIDANT_POC_ACCOUNT }}`,
    FIDANT_RELAY_OUTPUTS: `\${{ needs.app.outputs.relays }}`,
  });
  for (const job of [app, dns]) {
    for (const step of job.steps ?? []) {
      assert.doesNotMatch(step.run ?? "", /\$\{\{/, "no expression inside the shell");
    }
    for (const key of ["runs-on", "environment", "timeout-minutes", "permissions", "env"]) {
      assert.deepEqual(job[key], deploy[key], key);
    }
    assert.deepEqual(job.steps?.slice(0, 5), deploy.steps?.slice(0, 5));
  }
});

test("deploy-infra.yml's app job hands on exactly FidantApp's relay outputs from the file cdk deploy writes", () => {
  const step = deployJobs().app?.steps?.find((s) => s.id === "relays");
  assert.ok(step?.run, "no relays step");
  const handed = (file: unknown) => {
    let result: { status: number | null; output: string } = { status: null, output: "" };
    withDir((dir) => {
      const output = join(dir, "output");
      writeFileSync(output, "");
      if (file !== undefined) {
        writeFileSync(join(dir, "outputs.json"), JSON.stringify(file));
      }
      const { status } = bash(step.run ?? "", dir, { RUNNER_TEMP: dir, GITHUB_OUTPUT: output });
      result = { status, output: readFileSync(output, "utf8") };
    });
    return result;
  };
  const addresses = Object.fromEntries(
    relays.map(({ id }, index) => [relayOutput(id), `13.53.0.${index + 1}`]),
  );
  const app = {
    Dkim1: "a._domainkey.notify CNAME a.dkim.amazonses.com",
    ...addresses,
    RequestBucket: "fidant-requests",
    RequestDkim1: "b._domainkey.relay CNAME b.dkim.amazonses.com",
  };
  const { status, output } = handed({ FidantApp: app });
  assert.equal(status, 0);
  const [line, ...rest] = output.split("\n");
  assert.deepEqual(rest, [""]);
  assert.match(line ?? "", /^relays=\{/);
  assert.deepEqual(JSON.parse((line ?? "").slice("relays=".length)), addresses);
  for (const file of [{}, undefined]) {
    const failed = handed(file);
    assert.notEqual(failed.status, 0, JSON.stringify(file));
    assert.equal(failed.output, "", JSON.stringify(file));
  }
});

test("every upload of the e2e observations leaves out saved mail, whose links carry key fragments", () => {
  const names = readdirSync(dir).filter((n) => /\.ya?ml$/.test(n));
  let uploads = 0;
  for (const name of names) {
    const jobs = (parse(name).jobs ?? {}) as Record<
      string,
      { steps?: { uses?: unknown; with?: { path?: unknown } }[] }
    >;
    for (const [id, job] of Object.entries(jobs)) {
      for (const step of job.steps ?? []) {
        const path = step.with?.path;
        if (typeof path !== "string" || !path.includes("observations")) {
          continue;
        }
        assert.match(String(step.uses), /^actions\/upload-artifact@/, `${name} ${id}`);
        const lines = path.trim().split("\n");
        const included = lines.filter((line) => !line.startsWith("!"));
        for (const folder of included) {
          assert.match(folder, /^apps\/e2e\/observations(-retried)?$/, `${name} ${id}`);
        }
        assert.deepEqual(
          lines,
          [...included, ...included.map((folder) => `!${folder}/**/mail/**`)],
          `${name} ${id}`,
        );
        uploads++;
      }
    }
  }
  assert.equal(
    uploads,
    4,
    "ci.yml's e2e-group and e2e-networks matrix jobs, its cli-compat job and nightly.yml's legs, one step each",
  );
});

type Job = {
  name?: string;
  needs?: string | string[];
  if?: unknown;
  strategy?: { "fail-fast"?: unknown; matrix?: Record<string, unknown> };
  steps?: { run?: string; env?: Record<string, unknown> }[];
};
const ciJobs = (): Record<string, Job> => parse("ci.yml").jobs as Record<string, Job>;

test("ci.yml's e2e job needs every job but check and fails unless each one succeeded", () => {
  const jobs = ciJobs();
  const e2e = jobs.e2e;
  assert.ok(e2e, "no e2e job");
  const needs = typeof e2e.needs === "string" ? [e2e.needs] : (e2e.needs ?? []);
  const others = Object.keys(jobs).filter((id) => id !== "e2e" && id !== "check");
  assert.deepEqual(
    [...needs].sort(),
    others.sort(),
    "a job the e2e check doesn't need could fail without turning it red",
  );
  assert.equal(e2e.if, "always()", "without always(), a failed job skips the check");
  const steps = e2e.steps ?? [];
  assert.equal(steps.length, 1);
  assert.match(String(steps[0]?.env?.RESULTS), /^\$\{\{ join\(needs\.\*\.result, ' '\) \}\}$/);
  assert.match(steps[0]?.run ?? "", /for result in \$RESULTS\b/);
  assert.match(steps[0]?.run ?? "", /"\$result" != success\b/);
  assert.doesNotMatch(steps[0]?.run ?? "", /\$\{\{/, "no expression inside the shell");
});

test("ci.yml's e2e job fails on any leg that didn't succeed, one no runner took included, whatever check reads", () => {
  const jobs = ciJobs();
  const run = (legs: object[]) => {
    let result: { status: number | null; stdout: string } = { status: null, stdout: "" };
    withDir((dir) => {
      mkdirSync(join(dir, "bin"));
      writeFileSync(join(dir, "bin", "gh"), reportGh, { mode: 0o755 });
      writeFileSync(
        join(dir, "jobs.json"),
        JSON.stringify({ total_count: legs.length, jobs: legs }),
      );
      const { status, stdout, stderr } = bash(jobs.e2e?.steps?.[0]?.run ?? "", dir, {
        PATH: `${dir}/bin:${process.env.PATH}`,
        STUB_DIR: dir,
        RESULTS: "success success success",
        GITHUB_REPOSITORY: "fidant-labs/fidant",
        GITHUB_RUN_ID: "1",
      });
      assert.equal(stderr, "");
      result = { status, stdout };
    });
    return result;
  };
  const leg = (name: string, conclusion: string | null, runner_name = "GitHub Actions 1") => ({
    name,
    status: conclusion === null ? "in_progress" : "completed",
    conclusion,
    runner_name,
  });
  const passed = [
    leg(jobs.check?.name ?? "check", "failure"),
    leg("e2e-transfer", "success"),
    leg("e2e-networks-paths", "success"),
    leg("cli-compat", "success"),
    leg(jobs.e2e?.name ?? "e2e", null),
  ];
  assert.deepEqual(run(passed), { status: 0, stdout: "" });
  assert.deepEqual(run([...passed, leg("e2e-trust", "cancelled", "")]), {
    status: 1,
    stdout: "::error::e2e-trust ended with result cancelled\n",
  });
});

test("ci.yml's e2e-group job runs each group in src/groups.ts once", () => {
  const job = ciJobs()["e2e-group"];
  assert.ok(job, "no e2e-group job");
  assert.equal(job.strategy?.["fail-fast"], false);
  assert.deepEqual(job.strategy?.matrix, { group: Object.keys(groups) });
  const runs = (job.steps ?? []).filter((s) => /^pnpm e2e\b/.test(s.run ?? ""));
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.run, "pnpm e2e");
  assert.match(String(runs[0]?.env?.FIDANT_E2E_GROUP), /^\$\{\{ matrix\.group \}\}$/);
});

test("ci.yml's e2e-networks job runs the @recovery tests in one leg and every other scenario in the other", () => {
  const job = ciJobs()["e2e-networks"];
  assert.ok(job, "no e2e-networks job");
  assert.equal(job.strategy?.["fail-fast"], false);
  assert.deepEqual(job.strategy?.matrix, {
    include: [
      { part: "recovery", filter: "--grep" },
      { part: "paths", filter: "--grep-invert" },
    ],
  });
  const runs = (job.steps ?? []).filter((s) => /\bpnpm e2e:networks\b/.test(s.run ?? ""));
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.run, 'pnpm e2e:networks "$FILTER" @recovery');
  assert.match(String(runs[0]?.env?.FILTER), /^\$\{\{ matrix\.filter \}\}$/);
});

test("nightly.yml runs the whole suite in each leg, never one group", () => {
  assert.doesNotMatch(readFileSync(new URL("nightly.yml", dir), "utf8"), /FIDANT_E2E_GROUP/);
});

test("only cli-release.yml names the tap, its environment or its App, and only it and the release's attest job may write attestations", () => {
  const names = readdirSync(dir).filter((n) => /\.ya?ml$/.test(n));
  assert.ok(names.includes("cli-release.yml"));
  type Job = { environment?: unknown; permissions?: unknown };
  const writesAttestations = (p: unknown) =>
    p === "write-all" ||
    (!!p && typeof p === "object" && (p as Record<string, unknown>).attestations === "write");
  const writers: string[] = [];
  for (const name of names.filter((n) => n !== "cli-release.yml")) {
    const text = readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(text, /homebrew-tap|TAP_APP_|create-github-app-token/i, name);
    const workflow = parse(name);
    assert.ok(!writesAttestations(workflow.permissions), `${name}: permissions`);
    for (const [id, job] of Object.entries((workflow.jobs ?? {}) as Record<string, Job>)) {
      if (writesAttestations(job.permissions)) {
        writers.push(`${name} ${id}`);
      }
      const env = job.environment;
      const named = env && typeof env === "object" ? (env as { name?: unknown }).name : env;
      const environment = String(named ?? "")
        .trim()
        .toLowerCase();
      assert.notEqual(environment, "tap", `${name} ${id}`);
    }
  }
  assert.deepEqual(writers, ["release-jobs.yml attest", "release.yml release"]);
});
