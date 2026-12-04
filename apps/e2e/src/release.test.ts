import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
  siteDistributionId,
  siteDistributionOutput,
} from "../../infra/src/config.ts";
import { uploadCacheControl } from "./edge.ts";

const workflow = readFileSync(
  new URL("../../../.github/workflows/release-jobs.yml", import.meta.url),
  "utf8",
);
const caller = readFileSync(
  new URL("../../../.github/workflows/release.yml", import.meta.url),
  "utf8",
);

function run(name: string): string {
  const start = workflow.indexOf(`- name: ${name}\n`);
  assert.ok(start > 0, name);
  const script = workflow.slice(start).match(/\n( +)run: \|\n((?:\1 +.*\n|\n)+)/)?.[2];
  assert.ok(script, name);
  const indent = script.length - script.trimStart().length;
  return script
    .split("\n")
    .map((line) => line.slice(indent))
    .join("\n");
}

const imageInputs = workflow.match(/\n +IMAGE_INPUTS: (.+)\n/)?.[1]?.split(" ") ?? [];

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

function bash(script: string, cwd: string, extra: Record<string, string>) {
  return spawnSync("/bin/bash", ["-e", "-c", script], {
    cwd,
    env: { ...env, ...extra },
    encoding: "utf8",
    timeout: 30000,
  });
}

function git(cwd: string, ...args: string[]): string {
  const { status, stdout } = spawnSync("git", ["-C", cwd, ...args], { env, encoding: "utf8" });
  assert.equal(status, 0, args.join(" "));
  return stdout.trim();
}

function withDir(body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "release-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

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
  assert.deepEqual(doc.jobs, {
    release: {
      permissions: { contents: "read", "id-token": "write" },
      uses: "fidant-labs/fidant/.github/workflows/release-jobs.yml@main",
      secrets: { FIDANT_POC_ACCOUNT: `\${{ secrets.FIDANT_POC_ACCOUNT }}` },
    },
  });
  const called = load(workflow) as Record<string, unknown>;
  assert.deepEqual(called.on, {
    workflow_call: { secrets: { FIDANT_POC_ACCOUNT: { required: true } } },
  });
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

function tipCheck(sha: string, remote: string) {
  let result: { status: number | null; stdout: string } | undefined;
  withDir((dir) => {
    mkdirSync(join(dir, "bin"));
    writeFileSync(
      join(dir, "bin", "git"),
      `#!/bin/sh\n[ "$*" = "ls-remote https://github.com/o/r refs/heads/production" ] || exit 2\n${remote}\n`,
      { mode: 0o755 },
    );
    const { status, stdout } = bash(run("Check the commit is production's tip"), dir, {
      PATH: `${dir}/bin:${process.env.PATH}`,
      GITHUB_REPOSITORY: "o/r",
      SHA: sha,
    });
    result = { status, stdout: stdout.trim() };
  });
  assert.ok(result);
  return result;
}

test("a release run for any commit but production's tip refuses", () => {
  const tip = "a".repeat(40);
  const older = "c".repeat(40);
  assert.deepEqual(tipCheck(tip, `printf '${tip}\\trefs/heads/production\\n'`), {
    status: 0,
    stdout: "",
  });
  assert.deepEqual(
    tipCheck(
      tip,
      `printf '${tip}\\trefs/heads/production\\n${older}\\trefs/tags/x/refs/heads/production\\n'`,
    ),
    { status: 0, stdout: "" },
  );
  assert.deepEqual(tipCheck(older, `printf '${older}\\trefs/tags/x/refs/heads/production\\n'`), {
    status: 1,
    stdout: "::error::could not read production's tip",
  });
  assert.deepEqual(tipCheck(older, `printf '${tip}\\trefs/heads/production\\n'`), {
    status: 1,
    stdout: `::error::refused ${older}: production is at ${tip}, and only its newest release runs`,
  });
  for (const remote of ["exit 1", "true"]) {
    assert.deepEqual(tipCheck(tip, remote), {
      status: 1,
      stdout: "::error::could not read production's tip",
    });
  }
  assert.deepEqual(tipCheck("", "true"), { status: 1, stdout: "::error::unexpected commit" });
});

const fake = `
const fs = require("node:fs");
const tool = require("node:path").basename(process.argv[1]);
const args = process.argv.slice(2);
const said = args.join(" ");
const input = tool === "docker" && args[0] === "login" ? fs.readFileSync(0, "utf8") : "";
const state = JSON.parse(fs.readFileSync(process.env.STATE, "utf8"));
const at = (flag) => args[args.indexOf(flag) + 1];
const is = (...want) => JSON.stringify(args) === JSON.stringify(want);
const finish = (call, out, error, detail = "test") => {
  state.calls.push(call);
  fs.writeFileSync(process.env.STATE, JSON.stringify(state));
  if (error) {
    fs.writeSync(2, "An error occurred (" + error + ") when calling the operation: " + detail + "\\n");
    process.exit(254);
  }
  if (out !== undefined) fs.writeSync(1, typeof out === "string" ? out : JSON.stringify(out));
  process.exit(0);
};
const ecs = (answer) => (answer?.startsWith?.("!") ? [undefined, answer.slice(1)] : [answer]);
const registry = "123456789012.dkr.ecr.eu-north-1.amazonaws.com";
if (tool === "aws" && /^ecr batch-get-image --repository-name fidant-signal --image-ids \\S+ --output json$/.test(said)) {
  const id = at("--image-ids");
  const digest = id.startsWith("imageTag=") ? state.tags[id.slice(9)] : id.slice(12);
  finish("batch-get-image " + id, state.images.includes(digest)
    ? { images: [{ imageId: { imageDigest: digest }, imageManifest: "manifest:" + digest, imageManifestMediaType: "application/vnd.oci.image.manifest.v1+json" }], failures: [] }
    : { images: [], failures: [{ imageId: {}, failureCode: "ImageNotFound" }] });
} else if (tool === "aws" && /^ecr put-image --repository-name fidant-signal --image-tag \\S+ --image-manifest manifest:\\S+ --image-manifest-media-type application\\/vnd\\.oci\\.image\\.manifest\\.v1\\+json$/.test(said)) {
  const tag = at("--image-tag");
  const digest = at("--image-manifest").slice(9);
  const call = "put-image " + tag + " " + digest;
  if (state.failPut === call) finish(call, undefined, "ThrottlingException");
  if (state.lost?.[tag]) {
    state.tags[tag] = state.lost[tag];
    delete state.lost[tag];
    finish(call, undefined, "ImageTagAlreadyExistsException");
  }
  if (state.tags[tag] === digest) finish(call, undefined, "ImageAlreadyExistsException");
  if (state.tags[tag] && tag !== "live") finish(call, undefined, "ImageTagAlreadyExistsException");
  state.tags[tag] = digest;
  finish(call, "{}");
} else if (tool === "aws" && said === "ecr get-login-password --region eu-north-1") {
  finish("get-login-password", "password");
} else if (tool === "aws" && said === "ecs describe-services --cluster fidant --services fidant-signal --output json") {
  const answer = state.services.length > 1 ? state.services.shift() : state.services[0];
  finish("describe-services", ...ecs(answer));
} else if (tool === "aws" && said === "cloudformation describe-stacks --stack-name FidantSignal --query Stacks[0].StackStatus --output text") {
  if (state.stack === "!") finish("describe-stacks", undefined, "AccessDenied", "User: arn:aws:sts::210987654321:assumed-role/fidant-release/run is not authorized");
  finish("describe-stacks", (state.stack ?? "CREATE_COMPLETE") + "\\n");
} else if (tool === "aws" && said === "cloudformation describe-stacks --stack-name FidantPages --region us-east-1 --query Stacks[0].StackStatus --output text") {
  if (state.pages === "!") finish("describe-stacks FidantPages", undefined, "AccessDenied", "User: arn:aws:sts::210987654321:assumed-role/fidant-release/run is not authorized");
  finish("describe-stacks FidantPages", (state.pages ?? "CREATE_COMPLETE") + "\\n");
} else if (tool === "aws" && is("cloudformation", "describe-stacks", "--stack-name", "FidantPages", "--region", "us-east-1", "--query", "Stacks[0].Outputs[?OutputKey=='${siteDistributionOutput}'].OutputValue | [0]", "--output", "text")) {
  if (state.distribution === "!") finish("describe-stacks FidantPages outputs", undefined, "AccessDenied", "User: arn:aws:sts::210987654321:assumed-role/fidant-release/run is not authorized");
  finish("describe-stacks FidantPages outputs", state.distribution + "\\n");
} else if (tool === "aws" && said === "cloudformation describe-stacks --stack-name FidantPagesBucket --region eu-north-1 --query Stacks[0].StackStatus --output text") {
  if (state.bucketStack === "!") finish("describe-stacks FidantPagesBucket", undefined, "AccessDenied", "User: arn:aws:sts::210987654321:assumed-role/fidant-release/run is not authorized");
  if (state.bucketStack === "missing") finish("describe-stacks FidantPagesBucket", undefined, "ValidationError", "Stack with id FidantPagesBucket does not exist");
  finish("describe-stacks FidantPagesBucket", (state.bucketStack ?? "CREATE_COMPLETE") + "\\n");
} else if (tool === "aws" && said === "ecs update-service --cluster fidant --service fidant-signal --force-new-deployment --output json") {
  finish("update-service", ...ecs(state.update));
} else if (tool === "aws" && args[0] === "s3" && args[1] === "cp") {
  const call = "s3 cp " + JSON.stringify(args.slice(2).map((arg) => arg.replace(process.env.RUNNER_TEMP, "$RUNNER_TEMP")));
  finish(call, undefined, state.failUpload === state.calls.filter((c) => c.startsWith("s3 ")).length ? "AccessDenied" : undefined, "User: arn:aws:sts::210987654321:assumed-role/fidant-release/run is not authorized");
} else if (tool === "aws" && is("cloudfront", "create-invalidation", "--distribution-id", state.distribution, "--paths", "/*", "--query", "Invalidation.Id", "--output", "text")) {
  const call = "create-invalidation " + state.distribution;
  if (state.invalidation === "!") finish(call, undefined, "AccessDenied", "User: arn:aws:sts::210987654321:assumed-role/fidant-release/run is not authorized");
  state.created = state.invalidation;
  finish(call, state.invalidation + "\\n");
} else if (tool === "aws" && is("cloudfront", "wait", "invalidation-completed", "--distribution-id", state.distribution, "--id", state.created)) {
  finish("wait invalidation-completed " + state.created, undefined, state.wait === "!" ? "AccessDenied" : undefined, "User: arn:aws:sts::210987654321:assumed-role/fidant-release/run is not authorized");
} else if (tool === "docker" && said === "load -i " + process.env.RUNNER_TEMP + "/image/image.tar") {
  finish("docker load");
} else if (tool === "docker" && said === "login --username AWS --password-stdin " + registry) {
  if (input !== "password") finish("docker login without the password");
  finish("docker login");
} else if (tool === "docker" && said === "tag fidant-signal:build " + registry + "/fidant-signal:v2-" + process.env.SHA) {
  finish("docker tag");
} else if (tool === "docker" && said === "push --quiet " + registry + "/fidant-signal:v2-" + process.env.SHA) {
  state.images.push("sha256:new");
  state.tags["v2-" + process.env.SHA] = "sha256:new";
  finish("docker push");
} else {
  finish("unexpected: " + tool + " " + said, undefined, "Unexpected");
}
`;

const sha = "a".repeat(40);
const key = "b".repeat(64);
const invalidation = "I2J0I21PCUYOIK";

type Deployment = [id: string, status: string, rolloutState: string];
const service = (...deployments: Deployment[]) => ({
  services: [
    {
      status: "ACTIVE",
      deployments: deployments.map(([id, status, rolloutState]) => ({ id, status, rolloutState })),
    },
  ],
  failures: [],
});
const steady = service(["ecs-svc/1", "PRIMARY", "COMPLETED"]);
const rolling = service(
  ["ecs-svc/2", "PRIMARY", "IN_PROGRESS"],
  ["ecs-svc/1", "ACTIVE", "COMPLETED"],
);
const started = { service: rolling.services[0] };

const releaseJob = workflow.slice(workflow.indexOf("\n  release:\n"));
const releaseSteps = releaseJob
  .split(/\n {6}- /)
  .filter((step) => /\n {8}run: \|\n/.test(step))
  .map((step) => ({
    name: step.match(/^name: (.+)\n/)?.[1] ?? "",
    env: [...step.slice(0, step.indexOf("run: |")).matchAll(/\n {10}([A-Z0-9_]+): /g)].map(
      ([, name]) => name ?? "",
    ),
  }));
const emptyTar = createHash("sha256").update("").digest("hex");
const stepInputs: Record<string, string> = {
  SHA: sha,
  KEY: key,
  ACCOUNT: "123456789012",
  IMAGE_SHA256: emptyTar,
};

function release(start: {
  tags: Record<string, string>;
  services?: unknown[];
  update?: unknown;
  lost?: Record<string, string>;
  expire?: boolean;
  signal?: "INT" | "TERM";
  failPut?: string;
  failUpload?: number;
  tip?: string;
  digest?: string;
  stack?: string;
  pages?: string;
  bucketStack?: string;
  distribution?: string;
  invalidation?: string;
  wait?: string;
}) {
  let result:
    | {
        status: number | null;
        signal: NodeJS.Signals | null;
        stdout: string;
        stderr: string;
        calls: string[];
        tags: Record<string, string>;
      }
    | undefined;
  withDir((dir) => {
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, "image"));
    writeFileSync(join(dir, "image", "image.tar"), "");
    for (const tool of ["aws", "docker"]) {
      writeFileSync(join(dir, "bin", tool), `#!${process.execPath}\n${fake}`, { mode: 0o755 });
    }
    writeFileSync(
      join(dir, "bin", "git"),
      `#!/bin/sh\n[ "$*" = "ls-remote https://github.com/o/r refs/heads/production" ] || exit 2\nprintf '${start.tip ?? sha}\\trefs/heads/production\\n'\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(dir, "bin", "sleep"),
      start.signal
        ? `#!/bin/sh\nkill -${start.signal} $PPID\nexec /bin/sleep 12 >/dev/null 2>&1\n`
        : "#!/bin/sh\n",
      {
        mode: 0o755,
      },
    );
    const state = join(dir, "state.json");
    const images = [...new Set(Object.values(start.tags))];
    writeFileSync(
      state,
      JSON.stringify({
        calls: [],
        images,
        services: [],
        distribution: siteDistributionId,
        invalidation,
        ...start,
      }),
    );
    let status: number | null = 0;
    let signal: NodeJS.Signals | null = null;
    let stdout = "";
    let stderr = "";
    for (const step of releaseSteps) {
      const script = run(step.name);
      const inputs = step.env.map((name) => {
        assert.ok(name in stepInputs, name);
        return [name, (name === "IMAGE_SHA256" && start.digest) || (stepInputs[name] ?? "")];
      });
      const ran = bash(
        start.expire ? script.replace(/\$\(\(SECONDS \+ [^)]+\)\)/g, "$SECONDS") : script,
        dir,
        {
          PATH: `${dir}/bin:${process.env.PATH}`,
          STATE: state,
          RUNNER_TEMP: dir,
          GITHUB_REPOSITORY: "o/r",
          ...Object.fromEntries(inputs),
        },
      );
      ({ status, signal } = ran);
      stdout += ran.stdout;
      stderr += ran.stderr;
      if (status !== 0) {
        break;
      }
    }
    const end = JSON.parse(readFileSync(state, "utf8"));
    result = { status, signal, stdout, stderr, calls: end.calls, tags: end.tags };
  });
  assert.ok(result);
  return result;
}

const bucket = euPagesBucket(stepInputs.ACCOUNT ?? "");
const uploaded = [
  [
    "$RUNNER_TEMP/web/assets",
    `s3://${bucket}/assets`,
    "--recursive",
    "--no-follow-symlinks",
    "--cache-control",
    uploadCacheControl("assets/index.js"),
    "--region",
    "eu-north-1",
    "--only-show-errors",
  ],
  [
    "$RUNNER_TEMP/web",
    `s3://${bucket}`,
    "--recursive",
    "--no-follow-symlinks",
    "--exclude",
    "assets/*",
    "--cache-control",
    uploadCacheControl("pages/index.html"),
    "--region",
    "eu-north-1",
    "--only-show-errors",
  ],
].map((args) => `s3 cp ${JSON.stringify(args)}`);
const checked = [
  "describe-stacks FidantPages",
  "describe-stacks FidantPages outputs",
  "describe-stacks FidantPagesBucket",
];
const created = `create-invalidation ${siteDistributionId}`;
const uploading = [...checked, ...uploaded, created, `wait invalidation-completed ${invalidation}`];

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

test("the web job hands on the web client built for the signaling name, hidden files included", () => {
  const web = workflow.slice(workflow.indexOf("\n  web:\n"), workflow.indexOf("\n  release:\n"));
  assert.ok(
    web.includes(
      "      - run: pnpm install --frozen-lockfile\n      - name: Build the web client\n        env:\n          SIGNALS_FILE: signals.json\n        run: pnpm --filter @fidant/web build\n",
    ),
  );
  assert.ok(
    web.includes(
      "          name: web\n          path: apps/web/dist\n          retention-days: 1\n          if-no-files-found: error\n          include-hidden-files: true\n",
    ),
  );
  assert.match(releaseJob, /\n {10}name: web\n {10}path: \$\{\{ runner\.temp \}\}\/web\n/);
});

const skipped = [`batch-get-image imageTag=v2-inputs-${key}`, "batch-get-image imageTag=live"];
const skip = { tags: { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:new" } };
const rerun = "re-run the newest release run, the one for production's tip";
const uploadedLine = "uploaded the web client to FidantPagesBucket's bucket\n";

test("the upload checks both stacks and reads the distribution's ID before it puts the assets, then the rest, with the cache rules the edge test serves, into FidantPagesBucket's bucket, then invalidates every path and waits for that invalidation", () => {
  const done = release(skip);
  assert.equal(done.status, 0);
  assert.deepEqual(done.calls, [...skipped, ...uploading]);
  assert.equal(
    done.stdout,
    `live already names sha256:new\n${uploadedLine}invalidated every path of the fidant.se distribution\n`,
  );
  assert.equal(done.stderr, "");
  const other = release({
    ...skip,
    distribution: "E1U5RQF7T870K0",
    invalidation: "IDFDVBD632BHDS5",
  });
  assert.equal(other.status, 0);
  assert.deepEqual(other.calls.slice(-2), [
    "create-invalidation E1U5RQF7T870K0",
    "wait invalidation-completed IDFDVBD632BHDS5",
  ]);
});

test("an upload that cannot read the fidant.se distribution's ID, or reads one of the wrong form, fails before any put, and prints nothing aws said", () => {
  for (const distribution of [
    "!",
    "None",
    "",
    "E123",
    `E${"A".repeat(15)}`,
    siteDistributionId.toLowerCase(),
    `E${siteDistributionId.slice(1).toLowerCase()}`,
    `${siteDistributionId} x`,
    `${siteDistributionId}\nE1U5RQF7T870K0`,
  ]) {
    const { status, stdout, stderr, calls } = release({ ...skip, distribution });
    assert.equal(status, 1, distribution);
    assert.deepEqual(calls, [...skipped, ...checked.slice(0, 2)], distribution);
    assert.equal(
      stdout,
      `live already names sha256:new\n::error::could not read the fidant.se distribution's ID from FidantPages's outputs, so nothing is uploaded; ${rerun}, once FidantPages has its ${siteDistributionOutput} output\n`,
      distribution,
    );
    assert.equal(stderr, "", distribution);
  }
});

test("a failed put ends red with no invalidation, and a failed asset put puts nothing more, and neither prints anything aws said", () => {
  const assets = release({ ...skip, failUpload: 0 });
  assert.equal(assets.status, 1);
  assert.deepEqual(assets.calls, [...skipped, ...checked, ...uploaded.slice(0, 1)]);
  assert.equal(
    assets.stdout,
    `live already names sha256:new\n::error::could not upload the assets, so nothing else is uploaded and nothing is invalidated; ${rerun}\n`,
  );
  assert.equal(assets.stderr, "");
  const rest = release({ ...skip, failUpload: 1 });
  assert.equal(rest.status, 1);
  assert.deepEqual(rest.calls, [...skipped, ...checked, ...uploaded]);
  assert.equal(
    rest.stdout,
    `live already names sha256:new\n::error::the assets are uploaded, but not every other file of the web client, so nothing is invalidated, and the edges may serve old pages, new ones or a mix for up to a day; ${rerun}\n`,
  );
  assert.equal(rest.stderr, "");
});

test("an invalidation that fails or names no ID ends red after the upload, and prints nothing aws said", () => {
  for (const invalidation of ["!", "", "None"]) {
    const { status, stdout, stderr, calls } = release({ ...skip, invalidation });
    assert.equal(status, 1, invalidation);
    assert.deepEqual(calls, [...skipped, ...checked, ...uploaded, created], invalidation);
    assert.equal(
      stdout,
      `live already names sha256:new\n${uploadedLine}::error::the web client is uploaded, but the fidant.se distribution was not invalidated, so its edges may serve the old pages for up to a day; ${rerun}, to invalidate them\n`,
      invalidation,
    );
    assert.equal(stderr, "", invalidation);
  }
});

test("an invalidation not seen to complete ends red after the upload, and prints nothing aws said", () => {
  const { status, stdout, stderr, calls } = release({ ...skip, wait: "!" });
  assert.equal(status, 1);
  assert.deepEqual(calls, [...skipped, ...uploading]);
  assert.equal(
    stdout,
    `live already names sha256:new\n${uploadedLine}::error::the web client is uploaded, but invalidation ${invalidation} of the fidant.se distribution was not seen to complete, so its edges may serve the old pages for up to a day; ${rerun}, to invalidate them\n`,
  );
  assert.equal(stderr, "");
});

test("while FidantPages's status ends in _IN_PROGRESS the upload fails before any put, and UPDATE_COMPLETE uploads", () => {
  for (const pages of [
    "CREATE_IN_PROGRESS",
    "UPDATE_IN_PROGRESS",
    "REVIEW_IN_PROGRESS",
    "DELETE_IN_PROGRESS",
    "UPDATE_COMPLETE_CLEANUP_IN_PROGRESS",
  ]) {
    const { status, stdout, stderr, calls } = release({ ...skip, pages });
    assert.equal(status, 1, pages);
    assert.deepEqual(calls, [...skipped, "describe-stacks FidantPages"], pages);
    assert.equal(
      stdout,
      `live already names sha256:new\n::error::FidantPages is ${pages}, so nothing is uploaded; ${rerun}, once the stack has settled\n`,
    );
    assert.equal(stderr, "", pages);
  }
  const complete = release({ ...skip, pages: "UPDATE_COMPLETE" });
  assert.equal(complete.status, 0);
  assert.deepEqual(complete.calls, [...skipped, ...uploading]);
});

test("an upload that cannot read FidantPages's status fails before any put, and prints nothing aws said", () => {
  const { status, stdout, stderr, calls } = release({ ...skip, pages: "!" });
  assert.equal(status, 1);
  assert.deepEqual(calls, [...skipped, "describe-stacks FidantPages"]);
  assert.equal(
    stdout,
    "live already names sha256:new\n::error::could not read the status of FidantPages, so nothing is uploaded\n",
  );
  assert.equal(stderr, "");
});

test("while FidantPagesBucket's status ends in _IN_PROGRESS the upload fails before any put, and UPDATE_COMPLETE or a _FAILED status uploads", () => {
  for (const bucketStack of [
    "CREATE_IN_PROGRESS",
    "UPDATE_IN_PROGRESS",
    "REVIEW_IN_PROGRESS",
    "DELETE_IN_PROGRESS",
    "UPDATE_COMPLETE_CLEANUP_IN_PROGRESS",
  ]) {
    const { status, stdout, stderr, calls } = release({ ...skip, bucketStack });
    assert.equal(status, 1, bucketStack);
    assert.deepEqual(calls, [...skipped, ...checked], bucketStack);
    assert.equal(
      stdout,
      `live already names sha256:new\n::error::FidantPagesBucket is ${bucketStack}, so nothing is uploaded; ${rerun}, once the stack has settled\n`,
    );
    assert.equal(stderr, "", bucketStack);
  }
  for (const bucketStack of ["UPDATE_COMPLETE", "UPDATE_ROLLBACK_FAILED"]) {
    const settled = release({ ...skip, bucketStack });
    assert.equal(settled.status, 0, bucketStack);
    assert.deepEqual(settled.calls, [...skipped, ...uploading], bucketStack);
  }
});

test("an upload that cannot read FidantPagesBucket's status fails before any put, and prints nothing aws said", () => {
  for (const bucketStack of ["!", "missing"]) {
    const { status, stdout, stderr, calls } = release({ ...skip, bucketStack });
    assert.equal(status, 1, bucketStack);
    assert.deepEqual(calls, [...skipped, ...checked], bucketStack);
    assert.equal(
      stdout,
      "live already names sha256:new\n::error::could not read the status of FidantPagesBucket, so nothing is uploaded\n",
    );
    assert.equal(stderr, "", bucketStack);
  }
});

test("the upload refuses an unexpected account before it calls aws", () => {
  withDir((dir) => {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin", "aws"), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    for (const account of ["", "1234567890123", "12345678901x"]) {
      const { status, stdout } = bash(run("Upload the web client"), dir, {
        PATH: `${dir}/bin:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        ACCOUNT: account,
      });
      assert.deepEqual(
        { status, said: stdout.trim() },
        { status: 1, said: "::error::unexpected input" },
      );
    }
  });
});

test("a release whose image inputs already have their image, which live names, moves nothing and uploads the web client", () => {
  const { status, calls, tags } = release({
    tags: { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:new" },
  });
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    `batch-get-image imageTag=v2-inputs-${key}`,
    "batch-get-image imageTag=live",
    ...uploading,
  ]);
  assert.deepEqual(tags, { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:new" });
});

test("a new image is pushed and tagged, and with no service live moves and nothing deploys", () => {
  const missing = {
    services: [],
    failures: [
      {
        arn: "arn:aws:ecs:eu-north-1:123456789012:service/fidant/fidant-signal",
        reason: "MISSING",
      },
    ],
  };
  const { status, calls, tags } = release({ tags: {}, services: [missing] });
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    `batch-get-image imageTag=v2-inputs-${key}`,
    `batch-get-image imageTag=v2-${sha}`,
    "docker load",
    "get-login-password",
    "docker login",
    "docker tag",
    "docker push",
    `batch-get-image imageTag=v2-${sha}`,
    `put-image v2-inputs-${key} sha256:new`,
    `batch-get-image imageTag=v2-inputs-${key}`,
    "batch-get-image imageTag=live",
    `batch-get-image imageTag=v2-failed-${key}`,
    "describe-services",
    "batch-get-image imageDigest=sha256:new",
    "put-image live sha256:new",
    ...uploading,
  ]);
  assert.deepEqual(tags, {
    [`v2-${sha}`]: "sha256:new",
    [`v2-inputs-${key}`]: "sha256:new",
    live: "sha256:new",
  });
});

test("a release never reads a commit, inputs- or failed- tag from before the v2- prefix, live excepted, so it tags its own image even when an old tag names another", () => {
  const old = {
    [`inputs-${key}`]: "sha256:bad",
    [sha]: "sha256:bad",
    [`failed-${key}`]: "sha256:bad",
  };
  const { status, calls, tags } = release({
    tags: { ...old, live: "sha256:bad" },
    services: [{ services: [], failures: [{ reason: "MISSING" }] }],
  });
  assert.equal(status, 0);
  for (const call of calls) {
    assert.doesNotMatch(call, /imageTag=(inputs-|failed-|[0-9a-f]{40})/);
  }
  assert.deepEqual(tags, {
    ...old,
    [`v2-${sha}`]: "sha256:new",
    [`v2-inputs-${key}`]: "sha256:new",
    live: "sha256:new",
  });
});

const before = { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:old" };
const moved = [
  `batch-get-image imageTag=v2-inputs-${key}`,
  "batch-get-image imageTag=live",
  `batch-get-image imageTag=v2-failed-${key}`,
  "describe-services",
  "describe-services",
  "describe-stacks",
  "batch-get-image imageDigest=sha256:new",
  "put-image live sha256:new",
  "update-service",
];

test("with no cluster live moves and nothing deploys, and a refused check moves nothing", () => {
  const noCluster = release({ tags: before, services: ["!ClusterNotFoundException"] });
  assert.equal(noCluster.status, 0);
  assert.deepEqual(noCluster.calls, [
    ...moved.slice(0, 4),
    "batch-get-image imageDigest=sha256:new",
    "put-image live sha256:new",
    ...uploading,
  ]);

  const denied = release({ tags: before, services: ["!AccessDeniedException"] });
  assert.equal(denied.status, 1);
  assert.deepEqual(denied.calls, moved.slice(0, 4));
  assert.deepEqual(denied.tags, before);
});

test("a deployment that completes leaves live on the new image", () => {
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const { status, calls, tags } = release({
    tags: before,
    services: [steady, steady, rolling, done],
    update: started,
  });
  assert.equal(status, 0);
  assert.deepEqual(calls, [...moved, "describe-services", "describe-services", ...uploading]);
  assert.deepEqual(tags, { ...before, live: "sha256:new" });
});

test("while FidantSignal's status ends in _IN_PROGRESS a release fails before live moves or a deployment starts, and UPDATE_COMPLETE or a _FAILED status goes on", () => {
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const would = { tags: before, services: [steady, steady, rolling, done], update: started };
  for (const stack of [
    "UPDATE_IN_PROGRESS",
    "REVIEW_IN_PROGRESS",
    "UPDATE_ROLLBACK_COMPLETE_CLEANUP_IN_PROGRESS",
  ]) {
    const { status, stdout, calls, tags } = release({ ...would, stack });
    assert.equal(status, 1, stack);
    assert.deepEqual(calls, moved.slice(0, 6), stack);
    assert.deepEqual(tags, before, stack);
    assert.equal(
      stdout,
      `::error::FidantSignal is ${stack}, so live does not move; re-run the newest release run, the one for production's tip, once the stack has settled\n`,
    );
  }
  for (const stack of ["UPDATE_COMPLETE", "UPDATE_ROLLBACK_FAILED"]) {
    const settled = release({ ...would, stack });
    assert.equal(settled.status, 0, stack);
    assert.deepEqual(
      settled.calls,
      [...moved, "describe-services", "describe-services", ...uploading],
      stack,
    );
    assert.deepEqual(settled.tags, { ...before, live: "sha256:new" }, stack);
  }
});

test("a release that cannot read FidantSignal's status fails before live moves, and prints nothing aws said", () => {
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const { status, stdout, stderr, calls, tags } = release({
    tags: before,
    services: [steady, steady, rolling, done],
    update: started,
    stack: "!",
  });
  assert.equal(status, 1);
  assert.deepEqual(calls, moved.slice(0, 6));
  assert.deepEqual(tags, before);
  assert.equal(stdout, "::error::could not read FidantSignal's status\n");
  assert.equal(stderr, "");
});

const failed = service(["ecs-svc/3", "PRIMARY", "IN_PROGRESS"], ["ecs-svc/2", "ACTIVE", "FAILED"]);
const back = service(["ecs-svc/3", "PRIMARY", "COMPLETED"]);
const marked = { ...before, [`v2-failed-${key}`]: "sha256:new" };
const markFailed = [
  "batch-get-image imageDigest=sha256:new",
  `put-image v2-failed-${key} sha256:new`,
];

test("a deployment that fails moves live back to the image the service went back to, tags the new image v2-failed-<key>, and fails", () => {
  const { status, stdout, calls, tags } = release({
    tags: before,
    services: [steady, steady, rolling, failed, back],
    update: started,
  });
  assert.equal(status, 1);
  assert.deepEqual(calls, [
    ...moved,
    "describe-services",
    "describe-services",
    "describe-services",
    "batch-get-image imageDigest=sha256:old",
    "put-image live sha256:old",
    ...markFailed,
  ]);
  assert.deepEqual(tags, marked);
  assert.match(
    stdout,
    new RegExp(
      `^::error::the new task failed its health check; the service is going back to sha256:old\nlive names sha256:old again\ntagged sha256:new v2-failed-${key}\n$`,
      "m",
    ),
  );
});

test("a deployment that cannot start moves live back, leaves the image untagged as failed, and fails", () => {
  const { status, stdout, calls, tags } = release({
    tags: before,
    services: [steady],
    update: "!AccessDeniedException",
  });
  assert.equal(status, 1);
  assert.deepEqual(calls, [
    ...moved,
    "batch-get-image imageDigest=sha256:old",
    "put-image live sha256:old",
  ]);
  assert.deepEqual(tags, before);
  assert.match(stdout, /::error::could not start a deployment/);
});

test("a later release with the same image inputs moves nothing, starts no deployment and warns, and other inputs still deploy", () => {
  const first = release({
    tags: before,
    services: [steady, steady, rolling, failed, back],
    update: started,
  });
  assert.equal(first.status, 1);
  const again = release({ tags: first.tags, services: [steady] });
  assert.equal(again.status, 0);
  assert.deepEqual(again.calls, [...moved.slice(0, 3), ...uploading]);
  assert.deepEqual(again.tags, marked);
  assert.match(
    again.stdout,
    new RegExp(
      `^::warning::the server image for these inputs failed before and is not deployed: sha256:new is tagged v2-failed-${key}\\.`,
      "m",
    ),
  );
  assert.match(
    again.stdout,
    /then re-run the newest release run, the one for production's tip, or promote a later commit\.$/m,
  );

  const other = "c".repeat(64);
  const earlier = {
    [`v2-inputs-${other}`]: "sha256:bad",
    [`v2-failed-${other}`]: "sha256:bad",
    ...before,
  };
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const next = release({
    tags: earlier,
    services: [steady, steady, rolling, done],
    update: started,
  });
  assert.equal(next.status, 0);
  assert.deepEqual(next.calls, [...moved, "describe-services", "describe-services", ...uploading]);
  assert.deepEqual(next.tags, { ...earlier, live: "sha256:new" });
});

test("a v2-failed-<key> tag that is already there counts only when it names the image that failed", () => {
  const rolledBack = {
    tags: before,
    services: [steady, steady, rolling, failed, back],
    update: started,
  };
  const same = release({ ...rolledBack, lost: { [`v2-failed-${key}`]: "sha256:new" } });
  assert.equal(same.status, 1);
  assert.deepEqual(same.calls.slice(-3), [
    ...markFailed,
    `batch-get-image imageTag=v2-failed-${key}`,
  ]);
  assert.deepEqual(same.tags, marked);
  assert.match(same.stdout, new RegExp(`^tagged sha256:new v2-failed-${key}$`, "m"));

  const another = release({ ...rolledBack, lost: { [`v2-failed-${key}`]: "sha256:old" } });
  assert.equal(another.status, 1);
  assert.deepEqual(another.calls.slice(-3), [
    ...markFailed,
    `batch-get-image imageTag=v2-failed-${key}`,
  ]);
  assert.deepEqual(another.tags, { ...before, [`v2-failed-${key}`]: "sha256:old" });
  assert.match(another.stdout, /::error::the new task failed its health check/);
  assert.doesNotMatch(another.stdout, new RegExp(`v2-failed-${key}`));
});

const serviceReplaced = service(["ecs-svc/9", "PRIMARY", "COMPLETED"]);

test("a release that stops after live moved puts live back, so the next release with the same inputs deploys", () => {
  const stopped = release({
    tags: before,
    services: [steady, steady, "!ThrottlingException"],
    update: started,
  });
  assert.notEqual(stopped.status, 0);
  assert.deepEqual(stopped.tags, before);
  assert.match(
    stopped.stdout,
    /::error::the release stopped before the service was confirmed to run sha256:new\nmoving live back to sha256:old\nlive names sha256:old again\n/,
  );

  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const again = release({
    tags: stopped.tags,
    services: [steady, steady, rolling, done],
    update: started,
  });
  assert.equal(again.status, 0);
  assert.ok(again.calls.includes("update-service"));
  assert.deepEqual(again.tags, { ...before, live: "sha256:new" });
});

test("a deployment that does not finish in time puts live back and tags nothing failed", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, rolling],
    update: started,
    expire: true,
  });
  assert.equal(status, 1);
  assert.match(stdout, /::error::the deployment did not finish in time/);
  assert.deepEqual(tags, before);
});

test("a deployment that left the list puts live back and tags nothing failed", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, serviceReplaced],
    update: started,
  });
  assert.equal(status, 1);
  assert.match(
    stdout,
    /::error::the deployment left the service's list before it finished; live goes back to sha256:old, and the next release/,
  );
  assert.deepEqual(tags, before);
});

test("a rollback that does not settle in time puts live back and tags nothing failed", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, failed, failed],
    update: started,
    expire: true,
  });
  assert.equal(status, 1);
  assert.match(stdout, /::error::the service did not settle in time/);
  assert.doesNotMatch(stdout, new RegExp(`v2-failed-${key}`));
  assert.deepEqual(tags, before);
});

test("a service that does not settle in time before live moves changes nothing", () => {
  const { status, stdout, calls, tags } = release({
    tags: before,
    services: [rolling],
    expire: true,
  });
  assert.equal(status, 1);
  assert.match(stdout, /::error::the service did not settle in time/);
  assert.ok(!calls.includes("put-image live sha256:new"));
  assert.ok(!calls.includes("update-service"));
  assert.deepEqual(tags, before);
});

test("a release that is stopped by SIGTERM while it waits puts live back and exits 143", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, rolling],
    update: started,
    signal: "TERM",
  });
  assert.equal(status, 143);
  assert.deepEqual(tags, before);
  assert.match(stdout, /::error::the release stopped before the service was confirmed to run/);
});

test("a release that gets SIGINT while it waits, which the shell alone gets first, puts live back and exits 130 before GitHub's SIGTERM", () => {
  const start = performance.now();
  const { status, tags } = release({
    tags: before,
    services: [steady, steady, rolling],
    update: started,
    signal: "INT",
  });
  assert.ok(performance.now() - start < 7500);
  assert.equal(status, 130);
  assert.deepEqual(tags, before);
});

test("a release that gets SIGINT while it waits to settle exits before GitHub's SIGTERM and never moves live or starts a deployment", () => {
  const start = performance.now();
  const { status, calls, tags } = release({
    tags: before,
    services: [rolling],
    signal: "INT",
  });
  assert.ok(performance.now() - start < 7500);
  assert.equal(status, 130);
  assert.ok(!calls.includes("put-image live sha256:new"));
  assert.ok(!calls.includes("update-service"));
  assert.deepEqual(tags, before);
});

test("a release whose restore fails says live still names the new image and does not claim otherwise", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, "!ThrottlingException"],
    update: started,
    failPut: "put-image live sha256:old",
  });
  assert.notEqual(status, 0);
  assert.equal(tags.live, "sha256:new");
  assert.match(
    stdout,
    /^::error::could not move live back to sha256:old: it still names sha256:new, so a release with these inputs ends without deploying until live moves\. Move it back as docs\/runbooks\/release-failures\.md says, then re-run the newest release run, the one for production's tip\.$/m,
  );
  assert.doesNotMatch(stdout, /live names sha256:old again/);
});

test("an image whose commit tag is there but whose inputs tag is not is tagged without a docker load", () => {
  const missing = { services: [], failures: [{ reason: "MISSING" }] };
  const { status, calls, tags } = release({
    tags: { [`v2-${sha}`]: "sha256:new" },
    services: [missing],
  });
  assert.equal(status, 0);
  assert.ok(!calls.some((call) => call.startsWith("docker")));
  assert.deepEqual(tags, {
    [`v2-${sha}`]: "sha256:new",
    [`v2-inputs-${key}`]: "sha256:new",
    live: "sha256:new",
  });
});

test("an inputs tag that already names another image fails the release", () => {
  const { status, calls, tags } = release({
    tags: { [`v2-${sha}`]: "sha256:new", other: "sha256:other" },
    lost: { [`v2-inputs-${key}`]: "sha256:other" },
  });
  assert.equal(status, 1);
  assert.ok(!calls.includes("describe-services"));
  assert.ok(!("live" in tags));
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
