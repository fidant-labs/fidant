import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

// The CLI release (docs/decisions/0075-release-the-command-from-ci.md, read with
// docs/decisions/0077-publish-makes-the-tap-formula.md): these tests fail when the workflow loses a
// property those records give it.

const text = readFileSync(
  new URL("../../../.github/workflows/cli-release.yml", import.meta.url),
  "utf8",
);

type Step = {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
type Job = {
  name?: string;
  strategy?: unknown;
  needs?: string | string[];
  if?: string;
  environment?: unknown;
  permissions?: Record<string, string>;
  "timeout-minutes"?: unknown;
  "runs-on"?: string;
  env?: Record<string, string>;
  steps: Step[];
};
type Workflow = {
  on: unknown;
  permissions: unknown;
  concurrency: unknown;
  jobs: Record<string, Job>;
};

const workflow = load(text) as Workflow;
const jobs = workflow.jobs;
const pushOnly = "github.event_name == 'push' && github.ref == 'refs/heads/main' && ";
const released = "needs.plan.outputs.release == 'true'";

function step(job: string, name: string): string {
  const script = jobs[job]?.steps.find((s) => s.name === name)?.run;
  assert.ok(script, `${job}: ${name}`);
  return script;
}

test("the CLI release runs on a push to main and on a pull request that change the version file or the workflow", () => {
  const paths = ["apps/cli/package.json", ".github/workflows/cli-release.yml"];
  assert.deepEqual(workflow.on, { push: { branches: ["main"], paths }, pull_request: { paths } });
});

test("push runs on main wait for each other, and a pull request's runs never share their group", () => {
  assert.deepEqual(workflow.concurrency, {
    group: `cli-release-\${{ github.ref }}`,
    "cancel-in-progress": false,
  });
});

test("the CLI release has the jobs, order and permissions of 0075", () => {
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(Object.keys(jobs), [
    "plan",
    "build",
    "brew",
    "x64",
    "attest",
    "publish",
    "verify",
  ]);
  const needs = Object.fromEntries(Object.entries(jobs).map(([id, job]) => [id, job.needs ?? []]));
  assert.deepEqual(needs, {
    plan: [],
    build: "plan",
    brew: ["plan", "build"],
    x64: ["plan", "build"],
    attest: ["plan", "build", "brew", "x64"],
    publish: ["plan", "build", "brew", "x64", "attest"],
    verify: ["plan", "publish"],
  });
  const permissions = Object.fromEntries(
    Object.entries(jobs).map(([id, job]) => [id, job.permissions]),
  );
  assert.deepEqual(permissions, {
    plan: { contents: "read" },
    build: { contents: "read" },
    brew: {},
    x64: { contents: "read" },
    attest: { "id-token": "write", attestations: "write", "artifact-metadata": "write" },
    publish: {},
    verify: { attestations: "read" },
  });
});

test("a pull request builds and installs, and only a push to main attests, publishes and verifies", () => {
  assert.equal(jobs.plan?.if, undefined);
  assert.equal(jobs.build?.if, released);
  assert.equal(jobs.brew?.if, released);
  assert.equal(jobs.x64?.if, released);
  for (const id of ["attest", "publish", "verify"]) {
    assert.equal(jobs[id]?.if, `${pushOnly}${released}`, id);
  }
});

test("the jobs a pull request runs say there that they are a dry run", () => {
  // GitHub shows a skipped job's name expression as raw text, so only plan, which always runs, has one.
  const mode = `\${{ github.event_name == 'pull_request' && 'dry run' || '' }}`;
  for (const [id, job] of Object.entries(jobs)) {
    const name = `\${{ github.event_name == 'pull_request' && 'plan (dry run)' || 'plan' }}`;
    assert.equal(job.name, id === "plan" ? name : undefined, id);
    const labelled = id !== "plan" && !job.if?.startsWith(pushOnly);
    assert.deepEqual(job.strategy, labelled ? { matrix: { mode: [mode] } } : undefined, id);
  }
});

test("Apple silicon installs, tests and audits, and Intel installs with npm and audits, before anything is published", () => {
  const brew = jobs.brew;
  assert.equal(brew?.["runs-on"], "macos-26");
  assert.equal(brew?.["timeout-minutes"], 45);
  const install = step("brew", "Install, test and audit");
  for (const command of [
    "brew install --build-from-source fidant-labs/tap/fidant",
    "brew test fidant-labs/tap/fidant",
    "brew audit --strict fidant-labs/tap/fidant",
  ]) {
    assert.ok(install.includes(`\n${command}\n`), command);
  }
  assert.match(step("brew", "Check the installed CLI"), /\[ "\$found" = darwin-arm64 \]/);
  // Intel gets no bottle of Node or much of its toolchain, so brew install there compiles for hours (0075).
  const x64 = jobs.x64;
  assert.equal(x64?.["runs-on"], "macos-26-intel");
  assert.equal(x64?.["timeout-minutes"], 30);
  assert.equal(x64?.env?.HOMEBREW_NO_ANALYTICS, "1");
  const intel = step("x64", "Install with npm and audit the formula");
  assert.ok(!intel.includes("brew install"));
  const order = [
    '\n[ "$(shasum -a 256 "$file" | cut -c1-64)" = "$DIGEST" ]',
    '\n[ "$(node -p process.arch)" = x64 ]',
    '\nnode apps/cli/scripts/install-check.ts "$file"\n',
    "\nbrew tap fidant-labs/tap\n",
    "\nbrew trust --formula fidant-labs/tap/fidant\n",
    '\ncp "$RUNNER_TEMP/cli/fidant.rb" "$(brew --repository fidant-labs/tap)/Formula/fidant.rb"\n',
    "\nbrew audit --strict fidant-labs/tap/fidant\n",
  ].map((line) => intel.indexOf(line));
  assert.ok(
    order.every((at, i) => at >= 0 && at > (order[i - 1] ?? -1)),
    String(order),
  );
  assert.match(
    step("brew", "Put the formula and the tarball in place"),
    /brew --cache --build-from-source fidant-labs\/tap\/fidant/,
  );
  assert.match(
    step("build", "Build and check the tarball"),
    /\nnode apps\/cli\/scripts\/install-check\.ts "\$file"\n/,
  );
});

test("the CLI release pins its actions and passes values to scripts only through env", () => {
  const uses = Object.values(jobs).flatMap((job) =>
    job.steps.flatMap((s) => (s.uses ? [s.uses] : [])),
  );
  assert.ok(uses.length > 0);
  for (const action of uses) {
    assert.match(action, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  }
  for (const line of text.split("\n").filter((l) => /\buses: /.test(l))) {
    assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, line);
  }
  for (const [id, job] of Object.entries(jobs)) {
    for (const s of job.steps) {
      if (s.run !== undefined) {
        assert.match(s.run, /^set -euo pipefail\n/, `${id}: ${s.name}`);
        assert.doesNotMatch(s.run, /\$\{\{/, `${id}: ${s.name}`);
      }
      if (s.uses?.startsWith("actions/checkout@")) {
        assert.equal(s.with?.["persist-credentials"], false, `${id}: checkout`);
      }
    }
  }
});

test("only publish holds the tap's credential, and neither it nor attest runs repository code", () => {
  for (const [id, job] of Object.entries(jobs)) {
    const json = JSON.stringify(job);
    if (id === "publish") {
      assert.equal(job.environment, "tap");
      continue;
    }
    assert.equal(job.environment, undefined, id);
    assert.doesNotMatch(json, /secrets\.|vars\.TAP_|create-github-app-token/, id);
  }
  const publish = JSON.stringify(jobs.publish);
  assert.match(publish, /secrets\.TAP_APP_PRIVATE_KEY/);
  assert.match(publish, /vars\.TAP_APP_CLIENT_ID/);
  const app = jobs.publish?.steps.find((s) =>
    s.uses?.startsWith("actions/create-github-app-token@"),
  );
  assert.deepEqual(app?.with, {
    "client-id": `\${{ vars.TAP_APP_CLIENT_ID }}`,
    "private-key": `\${{ secrets.TAP_APP_PRIVATE_KEY }}`,
    owner: "fidant-labs",
    repositories: "homebrew-tap",
    "permission-contents": "write",
  });
  for (const id of ["attest", "publish"]) {
    const job = JSON.stringify(jobs[id]);
    assert.doesNotMatch(job, /checkout|setup-node|pnpm|\bnode |\bnpm /, id);
  }
});

test("every gh call in publish names fidant-labs/homebrew-tap", () => {
  const scripts = (jobs.publish?.steps ?? []).flatMap((s) => (s.run ? [s.run] : []));
  // A gh call starts a line or a command substitution; the release notes only print one.
  const calls = [...scripts.join("\n").matchAll(/(?:^ *|\$\()(gh [^\n]*)/gm)].map(
    (m) => m[1] ?? "",
  );
  assert.ok(calls.length >= 6);
  for (const script of scripts.filter((s) => /\bgh /.test(s))) {
    assert.match(script, /\nrepo=fidant-labs\/homebrew-tap\n/);
  }
  for (const call of calls) {
    // An asset upload goes to the uploads host, the one other host the API has.
    assert.match(
      call,
      /^gh (api [^\n]*"(https:\/\/uploads\.github\.com\/)?repos\/\$repo\/|release [^\n]* --repo "\$repo")/,
      call,
    );
  }
  assert.match(step("publish", "Point the formula at the release"), /-f sha="\$FORMULA_SHA"/);
});

/** The tap's Formula/fidant.rb as merged, before any release existed. */
const tapFormula = `class Fidant < Formula
  desc "Send files end-to-end encrypted from the command-line"
  homepage "https://fidant.se"
  url "https://github.com/fidant-labs/homebrew-tap/releases/download/v0.1.0/fidant-0.1.0.tgz"
  sha256 "bfe39a6105b668a36e309d469ef8e526262e96193c495e4be61d0c276670ee58"
  license "MIT"

  depends_on "node"

  def install
    libexec.install Dir["*"]
    cd libexec do
      system "npm", "ci", "--omit=dev", *std_npm_args(prefix: false)
    end
    bin.install_symlink libexec/"dist/fidant.mjs" => "fidant"
  end
end
`;
const blobSha = "0123456789abcdef0123456789abcdef01234567";

// Stands in for gh: answers the formula's blob and contents, a commit, and the release by STUB_RELEASE: a file with
// the answer, 404 or 500, the way gh prints them. Any other call fails.
const stubGh = `#!/bin/bash
echo "$*" >>"$STUB_LOG"
case "$*" in
*"-X PUT"*) echo "committed stub" ;;
*"git/blobs/"*) cat "$STUB_BLOB" ;;
*"contents/Formula/fidant.rb"*) cat "$STUB_CONTENTS" ;;
*"releases/tags/"*)
  case "$STUB_RELEASE" in
  404) echo '{"message":"Not Found"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
  500) echo "gh: Server Error (HTTP 500)" >&2; exit 1 ;;
  *) cat "$STUB_RELEASE" ;;
  esac ;;
*"releases?per_page=100"*) ;;
*"-X POST"*"/assets?"*) echo '{}' ;;
*"-X POST"*"/releases"*) echo 42 ;;
*"-X PATCH"*"releases/42"*) echo false ;;
*"releases/42"*) printf 'fidant-%s.tgz\\tsha256:%s\\n' "$VERSION" "$DIGEST" ;;
*) echo "unexpected: gh $*" >&2; exit 1 ;;
esac
`;

function withStub(
  version: string,
  body: (
    run: (
      job: string,
      name: string,
      extra?: Record<string, string>,
    ) => { status: number | null; stdout: string; stderr: string; output: string },
    dir: string,
  ) => void,
) {
  const dir = mkdtempSync(join(tmpdir(), "cli-release-"));
  try {
    const bin = join(dir, "bin");
    const work = join(dir, "work");
    const temp = join(dir, "temp");
    mkdirSync(bin);
    mkdirSync(temp);
    mkdirSync(join(work, "apps/cli/scripts"), { recursive: true });
    writeFileSync(join(bin, "gh"), stubGh);
    chmodSync(join(bin, "gh"), 0o755);
    writeFileSync(
      join(work, "apps/cli/package.json"),
      JSON.stringify({ name: "@fidant/cli", type: "module", version }),
    );
    copyFileSync(
      fileURLToPath(new URL("../../cli/scripts/formula.ts", import.meta.url)),
      join(work, "apps/cli/scripts/formula.ts"),
    );
    const contents = join(dir, "contents.json");
    writeFileSync(
      contents,
      JSON.stringify({
        sha: blobSha,
        content: Buffer.from(tapFormula).toString("base64").replace(/.{60}/g, "$&\n"),
      }),
    );
    const run = (job: string, name: string, extra: Record<string, string> = {}) => {
      const output = join(temp, "output");
      writeFileSync(output, "");
      const result = spawnSync("/bin/bash", ["-c", step(job, name)], {
        cwd: work,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          RUNNER_TEMP: temp,
          GITHUB_OUTPUT: output,
          GITHUB_SERVER_URL: "https://github.com",
          GITHUB_REPOSITORY: "fidant-labs/fidant",
          GITHUB_RUN_ID: "1",
          STUB_LOG: join(dir, "gh.log"),
          STUB_CONTENTS: contents,
          ...extra,
        },
        encoding: "utf8",
        timeout: 30000,
      });
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        output: readFileSync(output, "utf8"),
      };
    };
    body(run, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function release(dir: string, assets: { name: string; digest?: string }[]) {
  const path = join(dir, "release.json");
  writeFileSync(path, JSON.stringify({ draft: false, tag_name: "v0.1.0", assets }));
  return path;
}

test("plan reads a 404 as not released, a release as released, and fails on any other answer", () => {
  withStub("0.1.0", (run, dir) => {
    const missing = run("plan", "Read the tap", { STUB_RELEASE: "404" });
    assert.equal(missing.status, 0, missing.stderr);
    assert.equal(missing.output, `formula_sha=${blobSha}\npublished=false\nasset_sha256=none\n`);
    assert.equal(readFileSync(join(dir, "temp/tap.rb"), "utf8"), tapFormula);

    const file = { name: "fidant-0.1.0.tgz", digest: `sha256:${"b".repeat(64)}` };
    const found = run("plan", "Read the tap", { STUB_RELEASE: release(dir, [file]) });
    assert.equal(found.status, 0, found.stderr);
    assert.equal(
      found.output,
      `formula_sha=${blobSha}\npublished=true\nasset_sha256=${"b".repeat(64)}\n`,
    );

    // A published release must hold exactly its one file, with a digest.
    for (const assets of [
      [],
      [{ ...file, name: "other.tgz" }],
      [file, { ...file, name: "extra" }],
      [{ name: file.name }],
    ]) {
      const odd = run("plan", "Read the tap", { STUB_RELEASE: release(dir, assets) });
      assert.equal(odd.status, 1, JSON.stringify(assets));
      assert.equal(odd.output, "");
    }

    const broken = run("plan", "Read the tap", { STUB_RELEASE: "500" });
    assert.equal(broken.status, 1);
    assert.equal(broken.output, "");
    assert.match(broken.stdout, /::error::could not read the tap's release v0\.1\.0/);

    const draft = join(dir, "draft.json");
    writeFileSync(draft, JSON.stringify({ draft: true }));
    assert.equal(run("plan", "Read the tap", { STUB_RELEASE: draft }).status, 1);
  });
  withStub("0.1", (run) => {
    const bad = run("plan", "Read the tap", { STUB_RELEASE: "404" });
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /is not X\.Y\.Z/);
  });
});

test("plan releases an unreleased version, skips a version whose formula holds the release's digest on push, and always builds on a pull request", () => {
  const formulaSha = "bfe39a6105b668a36e309d469ef8e526262e96193c495e4be61d0c276670ee58";
  withStub("0.1.0", (run) => {
    assert.equal(run("plan", "Read the tap", { STUB_RELEASE: "404" }).status, 0);
    const plan = (event: string, sha: string) => {
      const result = run("plan", "Plan", { EVENT: event, ASSET_SHA256: sha });
      assert.equal(result.status, 0, result.stderr);
      return result.output;
    };
    assert.equal(plan("push", "none"), "version=0.1.0\nrelease=true\npublished=false\n");
    assert.equal(plan("push", formulaSha), "version=0.1.0\nrelease=false\npublished=true\n");
    // A release the formula's checksum doesn't match is not done, so a later run repairs it.
    assert.equal(plan("push", "c".repeat(64)), "version=0.1.0\nrelease=true\npublished=true\n");
    assert.equal(plan("pull_request", formulaSha), "version=0.1.0\nrelease=true\npublished=true\n");
  });
  withStub("0.0.9", (run) => {
    assert.equal(run("plan", "Read the tap", { STUB_RELEASE: "404" }).status, 0);
    for (const event of ["push", "pull_request"]) {
      const down = run("plan", "Plan", { EVENT: event, ASSET_SHA256: "none" });
      assert.equal(down.status, 1, event);
      assert.equal(down.output, "", event);
      assert.match(down.stderr, /bump the version/);
    }
  });
});

test("only a run of a published version points the local formula at a missing url, after which the cache path is computed", () => {
  const put = step("brew", "Put the formula and the tarball in place");
  const sed = put.indexOf("sed -i");
  assert.ok(sed > 0);
  assert.ok(put.includes("-dry-run/"));
  // The sed sits in the one branch for a published release, on a push or a pull request...
  const guard = put.lastIndexOf("if ", sed);
  assert.match(put.slice(guard, sed), /^if \[ "\$PUBLISHED" = true \]; then\n/);
  assert.ok(put.indexOf("\nfi\n", sed) > sed);
  // ...it edits only the local tap copy, never the artifact's formula...
  assert.equal(put.match(/sed -i/g)?.length, 1);
  assert.match(
    put.slice(sed, put.indexOf("\n", sed)),
    /brew --repository fidant-labs\/tap\)\/Formula\/fidant\.rb"$/,
  );
  assert.doesNotMatch(put, /sed[^\n]*cli\/fidant\.rb/);
  // ...and the cache path depends on the url, so it comes after.
  assert.ok(put.indexOf("brew --cache") > put.indexOf("\nfi\n", sed));
  // Homebrew loads a third-party tap's formula only once it is trusted, and reading the cache path loads it.
  const trust = put.indexOf("\nbrew trust --formula fidant-labs/tap/fidant\n");
  const tap = put.indexOf("\nbrew tap fidant-labs/tap\n");
  assert.ok(tap >= 0 && tap < trust && trust < put.indexOf("brew --cache"));
  // CI's own installs send no Homebrew analytics.
  assert.equal(jobs.brew?.env?.HOMEBREW_NO_ANALYTICS, "1");
  assert.equal(jobs.verify?.env?.HOMEBREW_NO_ANALYTICS, "1");
  const env = jobs.brew?.steps.find(
    (x) => x.name === "Put the formula and the tarball in place",
  )?.env;
  assert.deepEqual(env, {
    VERSION: `\${{ needs.plan.outputs.version }}`,
    DIGEST: `\${{ needs.build.outputs.digest }}`,
    PUBLISHED: `\${{ needs.plan.outputs.published }}`,
  });
});

test("publish accepts a published release only when its one file is this build", () => {
  withStub("0.1.0", (run, dir) => {
    const tarball = Buffer.from("tarball");
    const digest = createHash("sha256").update(tarball).digest("hex");
    mkdirSync(join(dir, "temp/cli"));
    writeFileSync(join(dir, "temp/cli/fidant-0.1.0.tgz"), tarball);
    const publish = (assets: { name: string; digest: string }[]) =>
      run("publish", "Publish the release", {
        STUB_RELEASE: release(dir, assets),
        VERSION: "0.1.0",
        DIGEST: digest,
        SHA: "f".repeat(40),
        GH_TOKEN: "stub",
      });
    const same = publish([{ name: "fidant-0.1.0.tgz", digest: `sha256:${digest}` }]);
    assert.equal(same.status, 0, same.stderr);
    assert.match(same.stdout, /release v0\.1\.0 already holds this build/);
    const other = publish([{ name: "fidant-0.1.0.tgz", digest: `sha256:${"0".repeat(64)}` }]);
    assert.equal(other.status, 1);
    assert.match(other.stdout, /bump the version/);
    const two = publish([
      { name: "fidant-0.1.0.tgz", digest: `sha256:${digest}` },
      { name: "extra", digest: `sha256:${digest}` },
    ]);
    assert.equal(two.status, 1);
    assert.doesNotMatch(readFileSync(join(dir, "gh.log"), "utf8"), /release create|PATCH|DELETE/);
  });
});

// The stub's list of releases never shows a draft, as the real one didn't right after a create (FID-717).
test("publish finds the draft it made by the id its create answers, not by listing releases", () => {
  withStub("0.1.0", (run, dir) => {
    const tarball = Buffer.from("tarball");
    const digest = createHash("sha256").update(tarball).digest("hex");
    mkdirSync(join(dir, "temp/cli"));
    writeFileSync(join(dir, "temp/cli/fidant-0.1.0.tgz"), tarball);
    const result = run("publish", "Publish the release", {
      STUB_RELEASE: "404",
      VERSION: "0.1.0",
      DIGEST: digest,
      SHA: "f".repeat(40),
      GH_TOKEN: "stub",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /published v0\.1\.0/);
    const calls = readFileSync(join(dir, "gh.log"), "utf8").trim().split("\n");
    const create = calls.findIndex((c) =>
      /-X POST repos\/fidant-labs\/homebrew-tap\/releases /.test(c),
    );
    assert.ok(create >= 0, "creates the draft");
    assert.match(calls[create] ?? "", /draft=true/);
    assert.ok(!calls.slice(create).some((c) => c.includes("releases?per_page")));
    assert.ok(calls.some((c) => c.includes("releases/42/assets?name=fidant-0.1.0.tgz")));
    assert.ok(
      calls.some((c) => /-X PATCH repos\/fidant-labs\/homebrew-tap\/releases\/42 /.test(c)),
    );
  });
});

test("publish makes the formula from the tap's blob before it creates the release, and commits it only when it is the formula brew installed", () => {
  const names = (jobs.publish?.steps ?? []).map((s) => s.name);
  const make = names.indexOf("Make the formula");
  assert.ok(make >= 0 && make < names.indexOf("Publish the release"));
  withStub("0.2.0", (run, dir) => {
    const digest = "d".repeat(64);
    const temp = join(dir, "temp");
    mkdirSync(join(temp, "cli"));
    const hash = (formula: string) =>
      createHash("sha1")
        .update(`blob ${Buffer.byteLength(formula)}\0${formula}`)
        .digest("hex");
    // Runs publish's two formula steps in order, the second only after the first succeeds.
    const publish = (formula: string, extra: Record<string, string> = {}) => {
      const blob = join(dir, "blob");
      writeFileSync(blob, `${Buffer.from(formula).toString("base64").replace(/.{60}/g, "$&\n")}\n`);
      const env = {
        STUB_BLOB: blob,
        FORMULA_SHA: hash(formula),
        GH_TOKEN: "stub",
        VERSION: "0.2.0",
        DIGEST: digest,
        ...extra,
      };
      const made = run("publish", "Make the formula", env);
      if (made.status !== 0) {
        return made;
      }
      // Once checked, the artifact's formula plays no part: the commit is publish's own text.
      const checked = readFileSync(artifact, "utf8");
      writeFileSync(artifact, "class Other < Formula\nend\n");
      const result = run("publish", "Point the formula at the release", env);
      writeFileSync(artifact, checked);
      return result;
    };
    const log = join(dir, "gh.log");
    const calls = () => readFileSync(log, "utf8").split("\n");
    const puts = () => calls().filter((l) => l.includes("-X PUT"));
    // The build's formula, made by formula.ts point as the build job makes it.
    const tap = join(dir, "tap.rb");
    const artifact = join(temp, "cli/fidant.rb");
    writeFileSync(tap, tapFormula);
    const built = spawnSync(
      process.execPath,
      ["apps/cli/scripts/formula.ts", "point", tap, "0.2.0", digest, artifact],
      { cwd: join(dir, "work"), encoding: "utf8" },
    );
    assert.equal(built.status, 0, built.stderr);
    const expected = tapFormula
      .replace(
        /^ {2}url "[^"]*"$/m,
        '  url "https://github.com/fidant-labs/homebrew-tap/releases/download/v0.2.0/fidant-0.2.0.tgz"',
      )
      .replace(/^ {2}sha256 "[^"]*"$/m, `  sha256 "${digest}"`);
    assert.equal(readFileSync(artifact, "utf8"), expected);

    const same = publish(tapFormula);
    assert.equal(same.status, 0, same.stdout + same.stderr);
    assert.ok(calls().some((l) => l.includes(`git/blobs/${hash(tapFormula)} `)));
    assert.equal(puts().length, 1);
    assert.ok(puts()[0]?.includes(`content=${Buffer.from(expected).toString("base64")} `));
    assert.ok(puts()[0]?.includes(`sha=${hash(tapFormula)} `));

    const refused = (result: ReturnType<typeof publish>, message: RegExp) => {
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stdout, message);
      assert.equal(puts().length, 1);
    };
    // A formula the build changed beyond url and sha256 is never committed.
    writeFileSync(
      artifact,
      expected.replace("  def install\n", '  def install\n    system "curl", "x"\n'),
    );
    refused(publish(tapFormula), /the build's formula is not the tap's/);
    writeFileSync(artifact, expected);

    // A blob that is not the one plan read is refused, and so is a value that is not plan's or build's shape.
    refused(publish(tapFormula, { FORMULA_SHA: "0".repeat(40) }), /does not match its sha/);
    refused(publish(tapFormula, { DIGEST: `${"d".repeat(63)}|` }), /unexpected digest/);
    refused(publish(tapFormula, { VERSION: "0.2.0/../x" }), /unexpected version/);

    // The tap's formula must have exactly one url and one sha256, each a top-level line.
    const nested = tapFormula.replace(
      "  def install\n",
      '  resource "x" do\n    url "https://example.com/x.tgz"\n  end\n\n  def install\n',
    );
    refused(publish(nested), /no single top-level url line/);
    const bottle = tapFormula.replace(
      "  def install\n",
      `  bottle do\n    sha256 cellar: :any, arm64_tahoe: "${"e".repeat(64)}"\n  end\n\n  def install\n`,
    );
    refused(publish(bottle), /no single top-level sha256 line/);
    refused(publish(tapFormula.replace(/^ {2}url "/m, '   url "')), /no single top-level url line/);
  });
});

test("publish waits minutes for GitHub to serve the new file, within its time limit, then checks its digest", () => {
  const script = step("publish", "Check the public download");
  const flag = (name: string) => Number(script.match(new RegExp(`(?:^|\\s)--${name} (\\d+)`))?.[1]);
  const wait = flag("retry-max-time");
  assert.ok(wait >= 5 * 60, `waits ${wait} s`);
  assert.ok(wait + flag("max-time") < Number(jobs.publish?.["timeout-minutes"]) * 60 - 2 * 60);
  assert.match(script, new RegExp(`within ${wait / 60} minutes`));
  withStub("0.2.0", (run, dir) => {
    // Stands in for curl: writes STUB_DOWNLOAD to the -o path, or fails as curl does on a 404.
    writeFileSync(
      join(dir, "bin", "curl"),
      `#!/bin/bash
while [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done
[ -n "\${STUB_404:-}" ] && { echo "curl: (22) The requested URL returned error: 404" >&2; exit 22; }
printf %s "$STUB_DOWNLOAD" >"$out"
`,
    );
    chmodSync(join(dir, "bin", "curl"), 0o755);
    const digest = createHash("sha256").update("the build").digest("hex");
    const check = (extra: Record<string, string>) =>
      run("publish", "Check the public download", { VERSION: "0.2.0", DIGEST: digest, ...extra });
    assert.equal(check({ STUB_DOWNLOAD: "the build" }).status, 0);
    const other = check({ STUB_DOWNLOAD: "another file" });
    assert.equal(other.status, 1);
    assert.match(
      other.stdout,
      /^::error::https:\/\/github\.com\/.*\/v0\.2\.0\/fidant-0\.2\.0\.tgz is not this build$/m,
    );
    const missing = check({ STUB_404: "1" });
    assert.equal(missing.status, 1);
    assert.match(
      missing.stdout,
      /^::error::\S+ did not serve the file within 10 minutes; re-run the failed jobs/m,
    );
  });
});
