import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  compareVersions,
  formulaVersion,
  pointFormula,
  releasePlan,
  releaseTag,
  releaseUrl,
} from "./formula.ts";

/** The tap's Formula/fidant.rb as merged, before any release existed. */
const tapFormula = `class Fidant < Formula
  desc "Send files end-to-end encrypted from the command-line"
  homepage "https://fidant.se"
  url "https://github.com/fidant-labs/homebrew-tap/releases/download/v0.1.0/fidant-0.1.0.tgz"
  sha256 "bfe39a6105b668a36e309d469ef8e526262e96193c495e4be61d0c276670ee58"
  license "MIT"

  depends_on "node"

  def install
    # npm ci follows the tarball's npm-shrinkwrap.json, which pins node-datachannel's tree.
    # npm install --global, which std_npm_args alone gives, ignores it.
    libexec.install Dir["*"]
    cd libexec do
      system "npm", "ci", "--omit=dev", *std_npm_args(prefix: false)
    end
    bin.install_symlink libexec/"dist/fidant.mjs" => "fidant"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/fidant --version")
  end
end
`;

const tapSha256 = "bfe39a6105b668a36e309d469ef8e526262e96193c495e4be61d0c276670ee58";
const digest = "a".repeat(64);
const script = fileURLToPath(new URL("formula.ts", import.meta.url));

test("names the release file in the tap", () => {
  assert.equal(releaseTag("1.2.3"), "v1.2.3");
  assert.equal(
    releaseUrl("1.2.3"),
    "https://github.com/fidant-labs/homebrew-tap/releases/download/v1.2.3/fidant-1.2.3.tgz",
  );
  for (const version of ["1.2", "1.2.3-rc.1", "v1.2.3", "01.2.3", "1.2.3 ", ""]) {
    assert.throws(() => releaseUrl(version), /is not X\.Y\.Z/);
  }
});

test("compares versions by number, not by text", () => {
  assert.ok(compareVersions("0.10.0", "0.9.9") > 0);
  assert.ok(compareVersions("1.0.0", "1.0.1") < 0);
  assert.equal(compareVersions("2.3.4", "2.3.4"), 0);
});

test("reads the version from the tap's formula", () => {
  assert.equal(formulaVersion(tapFormula), "0.1.0");
});

test("releases the formula's own version while its release is missing", () => {
  assert.deepEqual(releasePlan({ version: "0.1.0", formula: tapFormula, assetSha256: null }), {
    release: true,
    published: false,
    reason: "release fidant 0.1.0",
  });
});

const tapSha = "bfe39a6105b668a36e309d469ef8e526262e96193c495e4be61d0c276670ee58";

test("does nothing once the release exists, the formula names it and its sha256 is the file's", () => {
  const plan = releasePlan({ version: "0.1.0", formula: tapFormula, assetSha256: tapSha });
  assert.equal(plan.release, false);
  assert.equal(plan.published, true);
  assert.match(plan.reason, /already released/);
});

test("releases when the release exists and the formula names it but its sha256 differs", () => {
  const plan = releasePlan({ version: "0.1.0", formula: tapFormula, assetSha256: digest });
  assert.equal(plan.release, true);
  assert.equal(plan.published, true);
  assert.match(plan.reason, /sha256/);
});

test("releases a bumped version", () => {
  const plan = releasePlan({ version: "0.2.0", formula: tapFormula, assetSha256: null });
  assert.equal(plan.release, true);
  assert.equal(plan.published, false);
});

test("points the formula at a release that exists but that the formula doesn't name", () => {
  const plan = releasePlan({ version: "0.2.0", formula: tapFormula, assetSha256: digest });
  assert.equal(plan.release, true);
  assert.equal(plan.published, true);
});

test("refuses a version below the formula's", () => {
  const formula = pointFormula(tapFormula, "0.10.0", digest);
  for (const assetSha256 of [digest, null]) {
    assert.throws(
      () => releasePlan({ version: "0.9.0", formula, assetSha256 }),
      /0\.9\.0 is below the formula's 0\.10\.0/,
    );
  }
});

test("moves only the url and sha256, keeping every other line", () => {
  const pointed = pointFormula(tapFormula, "0.2.0", digest);
  const before = tapFormula.split("\n");
  const after = pointed.split("\n");
  assert.equal(after.length, before.length);
  const changed = after.flatMap((line, i) => (line === before[i] ? [] : [line]));
  assert.deepEqual(changed, [`  url "${releaseUrl("0.2.0")}"`, `  sha256 "${digest}"`]);
  assert.equal(formulaVersion(pointed), "0.2.0");
  assert.equal(pointFormula(pointed, "0.1.0", tapSha256), tapFormula);
});

test("refuses a sha256 that is not 64 lowercase hex digits", () => {
  for (const sha of ["A".repeat(64), "a".repeat(63), `sha256:${digest}`, ""]) {
    assert.throws(() => pointFormula(tapFormula, "0.2.0", sha), /not 64 lowercase hex/);
  }
});

test("refuses a formula without the npm ci line", () => {
  const formula = tapFormula.replace(
    'system "npm", "ci", "--omit=dev", *std_npm_args(prefix: false)',
    'system "npm", "install", *std_npm_args',
  );
  assert.throws(() => pointFormula(formula, "0.2.0", digest), /no line system "npm", "ci"/);
  assert.throws(() => formulaVersion(formula), /no line system "npm", "ci"/);
});

test('refuses a formula without depends_on "node"', () => {
  const formula = tapFormula.replace('  depends_on "node"\n', "");
  assert.throws(() => formulaVersion(formula), /depends_on "node"/);
});

test("refuses a second url or sha256 in a resource block", () => {
  const resource = `  resource "extra" do
    url "https://example.com/extra.tgz"
    sha256 "${digest}"
  end

  def install`;
  const formula = tapFormula.replace("  def install", resource);
  assert.throws(() => pointFormula(formula, "0.2.0", digest), /sets url 2 times/);
  const shaOnly = tapFormula.replace(
    "  def install",
    `  # pinned\n    sha256 "${digest}"\n  def install`,
  );
  assert.throws(() => pointFormula(shaOnly, "0.2.0", digest), /sets sha256 2 times/);
});

test("refuses a url that is nested, missing or outside the tap's releases", () => {
  const nested = tapFormula.replace('  url "', '    url "');
  assert.throws(() => formulaVersion(nested), /not a top-level url/);
  const missing = tapFormula.replace(/^ {2}url .*\n/m, "");
  assert.throws(() => formulaVersion(missing), /sets url 0 times/);
  const elsewhere = tapFormula.replace("fidant-labs/homebrew-tap", "someone/homebrew-tap");
  assert.throws(() => formulaVersion(elsewhere), /names no release file of the tap/);
  const mismatched = tapFormula.replace("fidant-0.1.0.tgz", "fidant-0.2.0.tgz");
  assert.throws(() => formulaVersion(mismatched), /names no release file of the tap/);
});

test("the command prints the plan for GITHUB_OUTPUT and points the formula", () => {
  const dir = mkdtempSync(join(tmpdir(), "fidant-formula-"));
  try {
    const path = join(dir, "fidant.rb");
    writeFileSync(path, tapFormula);
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

    const plan = run("plan", "0.2.0", path, "none");
    assert.equal(plan.status, 0, plan.stderr);
    assert.equal(plan.stdout, "version=0.2.0\nrelease=true\npublished=false\n");
    assert.equal(plan.stderr, "release fidant 0.2.0\n");

    const done = run("plan", "0.1.0", path, tapSha);
    assert.equal(done.stdout, "version=0.1.0\nrelease=false\npublished=true\n");

    const stale = run("plan", "0.1.0", path, digest);
    assert.equal(stale.stdout, "version=0.1.0\nrelease=true\npublished=true\n");

    const downgrade = run("plan", "0.0.9", path, "none");
    assert.equal(downgrade.status, 1);
    assert.equal(downgrade.stdout, "");
    assert.match(downgrade.stderr, /^formula: version 0\.0\.9 is below/);

    assert.equal(run("plan", "0.2.0", path, "true").status, 2);
    assert.equal(run("point", path, "0.2.0").status, 2);

    const stdout = run("point", path, "0.2.0", digest);
    assert.equal(stdout.status, 0, stdout.stderr);
    assert.equal(stdout.stdout, pointFormula(tapFormula, "0.2.0", digest));

    const out = join(dir, "out.rb");
    assert.equal(run("point", path, "0.2.0", digest, out).status, 0);
    assert.equal(readFileSync(out, "utf8"), stdout.stdout);

    const bad = run("point", path, "0.2.0", "nope");
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /^formula: sha256 "nope"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
