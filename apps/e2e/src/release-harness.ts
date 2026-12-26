// The release workflow test harness, shared by release*.test.ts, which are split so node --test runs them in parallel (FID-792).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  euPagesBucket,
  siteDistributionId,
  siteDistributionOutput,
} from "../../infra/src/config.ts";
import { uploadCacheControl } from "./edge.ts";

export const workflow = readFileSync(
  new URL("../../../.github/workflows/release-jobs.yml", import.meta.url),
  "utf8",
);
export const caller = readFileSync(
  new URL("../../../.github/workflows/release.yml", import.meta.url),
  "utf8",
);

export function run(name: string): string {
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

export const imageInputs = workflow.match(/\n +IMAGE_INPUTS: (.+)\n/)?.[1]?.split(" ") ?? [];

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

export function bash(script: string, cwd: string, extra: Record<string, string>) {
  return spawnSync("/bin/bash", ["-e", "-c", script], {
    cwd,
    env: { ...env, ...extra },
    encoding: "utf8",
    timeout: 30000,
  });
}

export function git(cwd: string, ...args: string[]): string {
  const { status, stdout } = spawnSync("git", ["-C", cwd, ...args], { env, encoding: "utf8" });
  assert.equal(status, 0, args.join(" "));
  return stdout.trim();
}

export function withDir<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "release-"));
  try {
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function tipCheck(sha: string, remote: string) {
  let result: { status: number | null; stdout: string; output: string } | undefined;
  withDir((dir) => {
    const output = join(dir, "output");
    writeFileSync(output, "");
    mkdirSync(join(dir, "bin"));
    writeFileSync(
      join(dir, "bin", "git"),
      `#!/bin/sh\n[ "$*" = "ls-remote https://github.com/o/r refs/heads/production" ] || exit 2\n${remote}\n`,
      { mode: 0o755 },
    );
    const { status, stdout } = bash(run("Check the commit is production's tip"), dir, {
      PATH: `${dir}/bin:${process.env.PATH}`,
      GITHUB_REPOSITORY: "o/r",
      GITHUB_OUTPUT: output,
      SHA: sha,
    });
    result = { status, stdout: stdout.trim(), output: readFileSync(output, "utf8") };
  });
  assert.ok(result);
  return result;
}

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

export const sha = "a".repeat(40);
export const key = "b".repeat(64);
export const invalidation = "I2J0I21PCUYOIK";

type Deployment = [id: string, status: string, rolloutState: string];
export const service = (...deployments: Deployment[]) => ({
  services: [
    {
      status: "ACTIVE",
      deployments: deployments.map(([id, status, rolloutState]) => ({ id, status, rolloutState })),
    },
  ],
  failures: [],
});
export const steady = service(["ecs-svc/1", "PRIMARY", "COMPLETED"]);
export const rolling = service(
  ["ecs-svc/2", "PRIMARY", "IN_PROGRESS"],
  ["ecs-svc/1", "ACTIVE", "COMPLETED"],
);
export const started = { service: rolling.services[0] };

export const releaseJob = workflow.slice(
  workflow.indexOf("\n  release:\n"),
  workflow.indexOf("\n  attest:\n"),
);
export const releaseSteps = releaseJob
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

export function release(start: {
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
        sinceSignal: number | undefined;
      }
    | undefined;
  withDir((dir) => {
    const signalled = join(dir, "signalled");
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
        ? `#!/bin/sh\n[ -e '${signalled}' ] || : > '${signalled}'\nkill -${start.signal} $PPID\nexec /bin/sleep 12 >/dev/null 2>&1\n`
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
          GITHUB_OUTPUT: join(dir, "output"),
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
    const sinceSignal = existsSync(signalled)
      ? Date.now() - statSync(signalled).mtimeMs
      : undefined;
    const end = JSON.parse(readFileSync(state, "utf8"));
    result = { status, signal, stdout, stderr, calls: end.calls, tags: end.tags, sinceSignal };
  });
  assert.ok(result);
  return result;
}

const bucket = euPagesBucket(stepInputs.ACCOUNT ?? "");
export const uploaded = [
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
export const checked = [
  "describe-stacks FidantPages",
  "describe-stacks FidantPages outputs",
  "describe-stacks FidantPagesBucket",
];
export const created = `create-invalidation ${siteDistributionId}`;
export const uploading = [
  ...checked,
  ...uploaded,
  created,
  `wait invalidation-completed ${invalidation}`,
];

export const skipped = [
  `batch-get-image imageTag=v2-inputs-${key}`,
  "batch-get-image imageTag=live",
];
export const skip = { tags: { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:new" } };
export const rerun = "re-run the newest release run, the one for production's tip";
export const uploadedLine = "uploaded the web client to FidantPagesBucket's bucket\n";

export const before = { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:old" };
export const moved = [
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

export const failed = service(
  ["ecs-svc/3", "PRIMARY", "IN_PROGRESS"],
  ["ecs-svc/2", "ACTIVE", "FAILED"],
);
export const back = service(["ecs-svc/3", "PRIMARY", "COMPLETED"]);
export const marked = { ...before, [`v2-failed-${key}`]: "sha256:new" };
export const markFailed = [
  "batch-get-image imageDigest=sha256:new",
  `put-image v2-failed-${key} sha256:new`,
];

export const serviceReplaced = service(["ecs-svc/9", "PRIMARY", "COMPLETED"]);
