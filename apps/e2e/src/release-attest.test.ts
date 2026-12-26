import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { load } from "js-yaml";
import { euPagesBucket } from "../../infra/src/config.ts";
import { uploadCacheControl } from "./edge.ts";
import { bash, run, sha, withDir, workflow } from "./release-harness.ts";

type Step = { uses?: string; run?: string; with?: Record<string, unknown> } & Record<
  string,
  unknown
>;
type Job = { steps: Step[] } & Record<string, unknown>;
const jobs = (load(workflow) as { jobs: Record<string, Job> }).jobs;
const { web, release, attest, copy } = jobs as Record<"web" | "release" | "attest" | "copy", Job>;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const files: Record<string, string> = {
  "index.html": "shell",
  "assets/index-AbCd_-12.js": "js",
  "pages/index.html": "page",
  "pages/sv/index.html": "page",
  ".well-known/security.txt": "contact",
};
const list = Object.keys(files)
  .sort((a, b) => (a < b ? -1 : 1))
  .map((name) => `${sha256(files[name] ?? "")}  ${name}\n`)
  .join("");

function write(root: string) {
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  }
}

/** Runs the web job's step on `files` as `change` leaves them. */
const hashed = (change: (root: string) => void = () => {}) =>
  withDir((dir) => {
    const root = join(dir, "apps/web/dist");
    write(root);
    change(root);
    const output = join(dir, "output");
    writeFileSync(output, "");
    const ran = bash(run("Hash the list of page files"), dir, { GITHUB_OUTPUT: output });
    return { status: ran.status, stdout: ran.stdout, output: readFileSync(output, "utf8") };
  });

/** Runs the attest job's check on the artifact, `files` as `change` leaves them. */
const checked = (listed: string, change: (root: string) => void = () => {}) =>
  withDir((dir) => {
    write(join(dir, "web"));
    change(join(dir, "web"));
    const ran = bash(run("Check the files are the ones the web job built"), dir, {
      RUNNER_TEMP: dir,
      LIST_SHA256: listed,
    });
    const path = join(dir, "list");
    return {
      status: ran.status,
      stdout: ran.stdout,
      list: existsSync(path) ? readFileSync(path, "utf8") : "",
    };
  });

test("the attest job signs the path and SHA-256 of every file the web job built", () => {
  assert.deepEqual(hashed(), { status: 0, stdout: "", output: `list=${sha256(list)}\n` });
  assert.deepEqual(checked(sha256(list)), { status: 0, stdout: "", list });
  assert.deepEqual(attest.outputs, { digest: `\${{ steps.save.outputs.digest }}` });
  assert.deepEqual(web.outputs, { list: `\${{ steps.list.outputs.list }}` });
  const signing = attest.steps.findIndex((step) => step.uses?.startsWith("actions/attest@"));
  const checking = attest.steps.findIndex(
    (step) => step.name === "Check the files are the ones the web job built",
  );
  assert.ok(checking > 0 && checking < signing);
  assert.deepEqual(attest.steps[checking]?.env, {
    LIST_SHA256: `\${{ needs.web.outputs.list }}`,
  });
  assert.deepEqual(attest.steps[signing]?.with, {
    "subject-checksums": `\${{ runner.temp }}/list`,
  });
});

test("the attest job refuses an artifact that differs from the build, and a build that gave no list", () => {
  for (const change of [
    (root: string) => writeFileSync(join(root, "pages/index.html"), "other"),
    (root: string) => writeFileSync(join(root, "extra.js"), ""),
    (root: string) => unlinkSync(join(root, "index.html")),
  ]) {
    const { status, stdout } = checked(sha256(list), change);
    assert.equal(status, 1);
    assert.match(stdout, /^::error::the web artifact is not the one the web job built/);
  }
  assert.deepEqual(checked(""), {
    status: 1,
    stdout: "::error::the web job gave no list, so nothing is signed\n",
    list: "",
  });
});

test("neither job lists a link or a name that a log or a list could misread, and neither prints it", () => {
  for (const change of [
    (root: string) => symlinkSync("/etc/hosts", join(root, "hosts.txt")),
    (root: string) => symlinkSync("..", join(root, "up")),
    (root: string) => writeFileSync(join(root, "a\n::error::b.js"), ""),
    (root: string) => writeFileSync(join(root, "a b.js"), ""),
    (root: string) => writeFileSync(join(root, "$(id).js"), ""),
    (root: string) => writeFileSync(join(root, "-n\\.js"), ""),
    (root: string) => mkdirSync(join(root, "ä")),
  ]) {
    for (const { status, stdout, ...rest } of [hashed(change), checked(sha256(list), change)]) {
      assert.equal(status, 1);
      assert.match(
        stdout,
        /^::error::the web (client|artifact) holds a name with an unexpected character, a link or a special file, so [a-z ]+\n$/,
      );
      assert.ok(Object.values(rest).every((value) => value === ""));
    }
  }
});

test("the release neither waits for its signed list nor fails because of it", () => {
  assert.deepEqual(Object.keys(jobs), ["build", "web", "release", "attest", "copy"]);
  assert.deepEqual(release.needs, ["build", "web"]);
  const hash = web.steps.find((step) => step.name === "Hash the list of page files");
  assert.equal(hash?.["continue-on-error"], true);
  for (const [job, needs] of [
    [attest, "web"],
    [copy, "attest"],
  ] as const) {
    assert.equal(job.needs, needs);
    assert.equal(job["continue-on-error"], true);
    const steps = job.steps.map((step) => Number(step["timeout-minutes"]));
    assert.ok(steps.reduce((a, b) => a + b) < Number(job["timeout-minutes"]));
  }
  assert.match(String(copy.if), /^needs\.attest\.outputs\.digest != ''$/);
});

test("the attest job can sign and store a list and nothing else, and runs nothing from the repository or the build", () => {
  assert.deepEqual(attest.permissions, { "id-token": "write", attestations: "write" });
  assert.equal(attest.environment, undefined, "the release role trusts only the environment app");
  assert.doesNotMatch(JSON.stringify(attest), /secrets\.|aws|checkout|setup-node|cache/);
  assert.deepEqual(
    attest.steps.flatMap((step) => step.uses?.split("@")[0] ?? []),
    ["actions/download-artifact", "actions/attest", "actions/upload-artifact"],
  );
  assert.deepEqual(copy.permissions, { "id-token": "write" });
  assert.equal(copy.environment, "app");
  assert.deepEqual(
    copy.steps.flatMap((step) => step.uses?.split("@")[0] ?? []),
    ["actions/download-artifact", "aws-actions/configure-aws-credentials"],
  );
  for (const step of [...attest.steps, ...copy.steps]) {
    assert.doesNotMatch(step.run ?? "", /\b(node|npm|npx|pnpm|git|curl|eval|source)\b/);
  }
});

test("the copy job publishes only the list the attest job signed, under its commit, and never prints the account", () => {
  const account = "123456789012";
  const names = copy.steps.map((step) => step.name ?? step.uses?.split("@")[0]);
  assert.deepEqual(names, [
    "actions/download-artifact",
    "Check the list is the one the attest job signed",
    "aws-actions/configure-aws-credentials",
    "Publish the signed list",
  ]);
  withDir((dir) => {
    writeFileSync(join(dir, "bundle"), "signed");
    writeFileSync(join(dir, "output"), "");
    const saved = bash(run("Save the signed list"), dir, {
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, "output"),
      BUNDLE: join(dir, "bundle"),
    });
    assert.equal(saved.status, 0);
    assert.equal(readFileSync(join(dir, "output"), "utf8"), `digest=${sha256("signed")}\n`);

    const check = (env: Record<string, string>) =>
      bash(run("Check the list is the one the attest job signed"), dir, {
        RUNNER_TEMP: dir,
        ACCOUNT: account,
        LIST_SHA256: sha256("signed"),
        ...env,
      });
    assert.deepEqual([check({}).status, check({}).stdout], [0, ""]);
    assert.equal(check({ ACCOUNT: "" }).status, 1);
    assert.equal(check({ LIST_SHA256: sha256("other") }).status, 1);

    mkdirSync(join(dir, "bin"));
    const publish = (exit: number, commit = sha) => {
      rmSync(join(dir, "args"), { force: true });
      writeFileSync(
        join(dir, "bin", "aws"),
        `#!/bin/sh\nprintf '%s\\n' "$@" >"$RUNNER_TEMP/args"\necho "arn:aws:sts::${account}:x" >&2\nexit ${exit}\n`,
        { mode: 0o755 },
      );
      const ran = bash(run("Publish the signed list"), dir, {
        PATH: `${dir}/bin:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        ACCOUNT: account,
        SHA: commit,
      });
      assert.doesNotMatch(ran.stdout + ran.stderr, new RegExp(account));
      return ran;
    };
    assert.equal(publish(0).stdout, `published https://fidant.se/attestations/${sha}.json\n`);
    assert.deepEqual(readFileSync(join(dir, "args"), "utf8").trimEnd().split("\n"), [
      "s3",
      "cp",
      join(dir, "signed/list.json"),
      `s3://${euPagesBucket(account)}/attestations/${sha}.json`,
      "--cache-control",
      uploadCacheControl("attestations/x.json"),
      "--region",
      "eu-north-1",
      "--only-show-errors",
    ]);
    assert.equal(publish(1).status, 1);
    assert.equal(publish(0, "../index.html").status, 1);
    assert.ok(!existsSync(join(dir, "args")));
  });
});
