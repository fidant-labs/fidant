import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { load } from "js-yaml";
import {
  euPagesBucket,
  imageRepository,
  releaseRoleName,
  releaseSessionSeconds,
  signalCluster,
  signalService,
  siteDistributionOutput,
} from "../../infra/src/config.ts";
import {
  back,
  bash,
  before,
  caller,
  failed,
  git,
  imageInputs,
  key,
  release,
  releaseJob,
  releaseSteps,
  rolling,
  run,
  sha,
  started,
  steady,
  tipCheck,
  withDir,
  workflow,
} from "./release-harness.ts";

test("the build job releases only a commit on main's first-parent history", () => {
  withDir((dir) => {
    const src = join(dir, "src");
    const work = join(dir, "work");
    mkdirSync(src);
    git(src, "init", "-q", "-b", "main");
    git(src, "commit", "-q", "--allow-empty", "-m", "a");
    git(src, "checkout", "-q", "-b", "feature");
    git(src, "commit", "-q", "--allow-empty", "-m", "b");
    const side = git(src, "rev-parse", "HEAD");
    git(src, "checkout", "-q", "main");
    git(src, "merge", "-q", "--no-ff", "-m", "m", "feature");
    const tip = git(src, "rev-parse", "HEAD");
    git(dir, "clone", "-q", src, work);
    const check = (sha: string) => {
      const { status, stdout } = bash(run("Check the commit is on main"), work, { SHA: sha });
      return { status, said: stdout.trim() };
    };

    assert.deepEqual(check(tip), { status: 0, said: "" });
    assert.deepEqual(check(side), { status: 1, said: `::error::refused ${side}: not on main` });
    assert.deepEqual(check(""), { status: 1, said: "::error::unexpected commit" });
    git(src, "branch", "-m", "main", "trunk");
    git(work, "fetch", "-q", "--prune", "origin");
    assert.deepEqual(check(tip), {
      status: 1,
      said: `::error::could not check ${tip} against main`,
    });
  });
});

test("the image key changes with each image input and with nothing else", () => {
  withDir((dir) => {
    const repo = join(dir, "repo");
    const output = join(dir, "output");
    for (const path of [...imageInputs, "apps/web"]) {
      mkdirSync(join(repo, path), { recursive: true });
      writeFileSync(join(repo, path, "f"), "0");
    }
    git(repo, "init", "-q");
    const commit = () => {
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "--allow-empty", "-m", "c");
    };
    const key = () => {
      writeFileSync(output, "");
      const { status } = bash(run("Key the image inputs"), repo, {
        IMAGE_INPUTS: imageInputs.join(" "),
        GITHUB_OUTPUT: output,
      });
      return { failed: status !== 0, output: readFileSync(output, "utf8") };
    };
    commit();
    let last = key();
    assert.match(last.output, /^key=[0-9a-f]{64}\n$/);
    writeFileSync(join(repo, "apps/web/f"), "1");
    commit();
    assert.deepEqual(key(), last);
    for (const path of imageInputs) {
      writeFileSync(join(repo, path, "f"), "1");
      commit();
      const next = key();
      assert.equal(next.failed, false, path);
      assert.notEqual(next.output, last.output, path);
      last = next;
    }
    git(repo, "rm", "-q", "-r", "packages/protocol");
    commit();
    assert.deepEqual(key(), { failed: true, output: "" });
  });
});

test("the image key covers every file the image is built from", () => {
  const allowed = readFileSync(
    new URL("../../server/Dockerfile.dockerignore", import.meta.url),
    "utf8",
  )
    .split("\n")
    .filter((line) => line.startsWith("!"))
    .map((line) => line.slice(1));
  assert.ok(allowed.length > 0);
  for (const path of [
    ...allowed,
    "apps/server/Dockerfile",
    "apps/server/Dockerfile.dockerignore",
  ]) {
    assert.ok(
      imageInputs.some((input) => path === input || path.startsWith(`${input}/`)),
      path,
    );
  }
});

test("the release workflow pins its actions and keeps credentials away from repository code", () => {
  for (const action of workflow.match(/uses: \S+/g) ?? []) {
    assert.match(action, /@[0-9a-f]{40}$/);
  }
  for (const [, , script] of workflow.matchAll(/\n( +)run: \|\n((?:\1 +.*\n|\n)+)/g)) {
    assert.match(script ?? "", /^ *set -euo pipefail\n/);
    assert.doesNotMatch(script ?? "", /\$\{\{/);
  }
  const buildAt = workflow.indexOf("\n  build:\n");
  const webAt = workflow.indexOf("\n  web:\n");
  const releaseAt = workflow.indexOf("\n  release:\n");
  assert.ok(buildAt > 0 && webAt > buildAt && releaseAt > webAt);
  const build = workflow.slice(buildAt, webAt);
  const web = workflow.slice(webAt, releaseAt);
  const release = workflow.slice(releaseAt);
  assert.match(workflow.slice(0, buildAt), /\npermissions: \{\}\n/);
  for (const job of [build, web]) {
    assert.match(job, /\n {4}permissions:\n {6}contents: read\n {4}\S/);
    assert.doesNotMatch(job, /id-token|secrets\.|aws-actions/);
    assert.match(
      job,
      /actions\/checkout@[^\n]*\n {8}with:\n(?: {10}.*\n)* {10}persist-credentials: false\n/,
    );
  }
  assert.doesNotMatch(build, /pnpm install|setup-node/);
  assert.match(web, /\n {4}needs: build\n/);
  assert.match(release, /\n {4}needs: \[build, web\]\n/);
  assert.match(release, /\n {4}permissions:\n {6}id-token: write\n {4}\S/);
  assert.doesNotMatch(release, /checkout|pnpm|node /);
  assert.match(release, /\n {4}environment: app\n/);
});

test("release.yml and deploy-infra.yml queue in one group without cancelling", () => {
  const infra = readFileSync(
    new URL("../../../.github/workflows/deploy-infra.yml", import.meta.url),
    "utf8",
  );
  const lock =
    "\nconcurrency:\n  group: fidant-deploy\n  cancel-in-progress: false\n  queue: max\n";
  for (const [name, file] of [
    ["release.yml", caller],
    ["deploy-infra.yml", infra],
  ] as const) {
    assert.ok(file.includes(lock), name);
    assert.equal(file.match(/concurrency:/g)?.length, 1, name);
  }
  assert.doesNotMatch(workflow, /concurrency:/);
});

test("release.yml only calls release-jobs.yml on the branch main by its full path and passes it only the account", () => {
  const doc = load(caller) as Record<string, unknown>;
  assert.deepEqual(doc.on, { push: { branches: ["production"] } });
  assert.deepEqual(doc.permissions, {});
  const jobs = doc.jobs as Record<string, unknown>;
  assert.deepEqual(Object.keys(jobs), ["release", "report"]);
  assert.deepEqual(jobs.release, {
    permissions: { contents: "read", "id-token": "write" },
    uses: "fidant-labs/fidant/.github/workflows/release-jobs.yml@main",
    secrets: { FIDANT_POC_ACCOUNT: `\${{ secrets.FIDANT_POC_ACCOUNT }}` },
  });
  const called = load(workflow) as Record<string, unknown>;
  assert.deepEqual(called.on, {
    workflow_call: {
      outputs: { superseded: { value: `\${{ jobs.release.outputs.superseded }}` } },
      secrets: { FIDANT_POC_ACCOUNT: { required: true } },
    },
  });
  assert.match(
    releaseJob,
    /\n {4}outputs:\n {6}superseded: \$\{\{ steps\.tip\.outputs\.superseded \}\}\n {4}steps:\n/,
  );
  assert.match(releaseJob, /- name: Check the commit is production's tip\n {8}id: tip\n/);
  assert.deepEqual(called.permissions, {});
});

test("the release workflow names what the infra names", () => {
  for (const text of [
    `repo=${imageRepository}\n`,
    `--cluster ${signalCluster} --services ${signalService}`,
    `--cluster ${signalCluster} --service ${signalService}`,
    `role-to-assume: arn:aws:iam::\${{ secrets.FIDANT_POC_ACCOUNT }}:role/${releaseRoleName}\n`,
    `- name: Check the account secret arrived\n        env:\n          ACCOUNT: \${{ secrets.FIDANT_POC_ACCOUNT }}\n`,
    `bucket=${euPagesBucket("$ACCOUNT")}\n`,
    `--query "Stacks[0].Outputs[?OutputKey=='${siteDistributionOutput}'].OutputValue | [0]" --output text`,
    "aws-region: eu-north-1",
  ]) {
    assert.ok(workflow.includes(text), text);
  }
  assert.doesNotMatch(workflow, /fidant-pages-\$\{?ACCOUNT\}?(?!-eu-north-1)/);
});

test("the release job refuses a run that is not production's tip before it gets credentials, and keeps its session longer than its waits", () => {
  const release = workflow.slice(workflow.indexOf("\n  release:\n"));
  const check = release.indexOf("- name: Check the commit is production's tip\n");
  const credentials = release.indexOf("uses: aws-actions/configure-aws-credentials@");
  assert.ok(check > 0 && check < credentials);
  const seconds = [...run("Push the image, move live and redeploy").matchAll(/SECONDS \+ (\d+)/g)];
  const settles = [
    ...run("Push the image, move live and redeploy").matchAll(/^ *settled (\d+)$/gm),
  ];
  const waits = [...seconds, ...settles].map(([, n]) => Number(n));
  assert.equal(waits.length, 3);
  assert.equal(release.match(/aws cloudfront wait invalidation-completed /g)?.length, 1);
  assert.match(run("Upload the web client"), /aws cloudfront wait invalidation-completed /);
  // 20 s between checks, 30 checks: https://docs.aws.amazon.com/cli/latest/reference/cloudfront/wait/invalidation-completed.html
  waits.push(20 * 30);
  const session = Number(release.match(/role-duration-seconds: (\d+)/)?.[1]);
  assert.equal(session, releaseSessionSeconds);
  const timeout = Number(release.match(/\n {4}timeout-minutes: (\d+)/)?.[1]) * 60;
  assert.ok(waits.reduce((a, b) => a + b) < timeout);
  assert.ok(timeout < session);
});

test("the release job stops before it signs in when the account secret is missing, and never prints it", () => {
  const release = workflow.slice(workflow.indexOf("\n  release:\n"));
  const check = release.indexOf("- name: Check the account secret arrived\n");
  const credentials = release.indexOf("uses: aws-actions/configure-aws-credentials@");
  assert.ok(check > 0 && check < credentials);
  withDir((dir) => {
    for (const account of ["123456789012", "", "12345678901", "1234567890123", "12345678901a"]) {
      const ran = bash(run("Check the account secret arrived"), dir, { ACCOUNT: account });
      const ok = account === "123456789012";
      assert.equal(ran.status === 0, ok, account);
      assert.equal(
        ran.stdout,
        ok
          ? ""
          : "::error::FIDANT_POC_ACCOUNT is empty or not 12 digits, so the release does not sign in\n",
      );
      assert.equal(ran.stderr, "");
    }
  });
});

test("a release run for any commit but production's tip refuses, and only one that is behind the tip says it is superseded", () => {
  const tip = "a".repeat(40);
  const older = "c".repeat(40);
  assert.deepEqual(tipCheck(tip, `printf '${tip}\\trefs/heads/production\\n'`), {
    status: 0,
    stdout: "",
    output: "",
  });
  assert.deepEqual(
    tipCheck(
      tip,
      `printf '${tip}\\trefs/heads/production\\n${older}\\trefs/tags/x/refs/heads/production\\n'`,
    ),
    { status: 0, stdout: "", output: "" },
  );
  assert.deepEqual(tipCheck(older, `printf '${older}\\trefs/tags/x/refs/heads/production\\n'`), {
    status: 1,
    stdout: "::error::could not read production's tip",
    output: "",
  });
  assert.deepEqual(tipCheck(older, `printf '${tip}\\trefs/heads/production\\n'`), {
    status: 1,
    stdout: `::error::refused ${older}: production is at ${tip}, and only its newest release runs`,
    output: "superseded=true\n",
  });
  for (const remote of ["exit 1", "true"]) {
    assert.deepEqual(tipCheck(tip, remote), {
      status: 1,
      stdout: "::error::could not read production's tip",
      output: "",
    });
  }
  assert.deepEqual(tipCheck("", "true"), {
    status: 1,
    stdout: "::error::unexpected commit",
    output: "",
  });
});

test("the release job runs each step only after every step before it succeeded, and uploads the web client last", () => {
  assert.doesNotMatch(releaseJob, /\n +(if|continue-on-error):/);
  assert.deepEqual(
    releaseSteps.map(({ name }) => name),
    [
      "Check the commit is production's tip",
      "Check the account secret arrived",
      "Push the image, move live and redeploy",
      "Upload the web client",
    ],
  );
});

test("the web job hands on the web client built for the signaling name, hidden files included, for 30 days", () => {
  const web = workflow.slice(workflow.indexOf("\n  web:\n"), workflow.indexOf("\n  release:\n"));
  assert.ok(
    web.includes(
      "      - run: pnpm install --frozen-lockfile\n      - name: Build the web client\n        env:\n          SIGNALS_FILE: signals.json\n        run: pnpm --filter @fidant/web build\n",
    ),
  );
  assert.ok(
    web.includes(
      "          name: web\n          path: apps/web/dist\n          retention-days: 30\n          if-no-files-found: error\n          include-hidden-files: true\n",
    ),
  );
  assert.match(releaseJob, /\n {10}name: web\n {10}path: \$\{\{ runner\.temp \}\}\/web\n/);
});

test("a release that the tip check refuses calls nothing and uploads nothing", () => {
  const { status, stdout, calls, tags } = release({ tags: before, tip: "c".repeat(40) });
  assert.equal(status, 1);
  assert.match(stdout, /^::error::refused a{40}: production is at c{40}/);
  assert.deepEqual(calls, []);
  assert.deepEqual(tags, before);
});

test("a release whose image is not the one the build job saved fails before docker load and calls no aws", () => {
  const { status, stdout, calls } = release({ tags: before, digest: "0".repeat(64) });
  assert.equal(status, 1);
  assert.match(stdout, /^::error::the image artifact is not the one the build job saved/);
  assert.deepEqual(calls, []);
});

test("the build job publishes the digest of the tar it saved", () => {
  assert.match(workflow, /\n {6}digest: \$\{\{ steps\.save\.outputs\.digest \}\}\n/);
  assert.match(workflow, /IMAGE_SHA256: \$\{\{ needs\.build\.outputs\.digest \}\}/);
  const save = /\n {8}id: save\n[\s\S]*?(?=\n {6}- |\n[^ ]|$)/.exec(workflow)?.[0] ?? "";
  const steps = [
    'docker save fidant-signal:build -o "$RUNNER_TEMP/image.tar"',
    'digest=$(sha256sum "$RUNNER_TEMP/image.tar" | cut -c1-64)',
    'echo "digest=$digest" >>"$GITHUB_OUTPUT"',
  ].map((line) => save.indexOf(line));
  assert.ok(
    steps.every((at, i) => at >= 0 && (i === 0 || at > (steps[i - 1] ?? 0))),
    steps.join(),
  );
});

test("a release whose image step fails uploads nothing", () => {
  for (const start of [
    { tags: before, services: ["!AccessDeniedException"] },
    { tags: before, services: [steady, steady, rolling, failed, back], update: started },
    { tags: before, services: [steady], update: "!AccessDeniedException" },
    { tags: before, services: [steady, steady, rolling], update: started, expire: true },
    { tags: before, services: [steady, steady, "!ThrottlingException"], update: started },
    { tags: { [`v2-${sha}`]: "sha256:new" }, lost: { [`v2-inputs-${key}`]: "sha256:other" } },
  ]) {
    const { status, calls } = release(start);
    assert.notEqual(status, 0, JSON.stringify(start));
    assert.ok(!calls.some((call) => call.startsWith("s3 ")), JSON.stringify(start));
  }
});
