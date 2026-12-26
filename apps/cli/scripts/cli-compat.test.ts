import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { compareVersions, MINIMUM_CLI } from "@fidant/transfer/cli-floor";
import {
  type Answer,
  API,
  attestationArgs,
  checkAttestation,
  compatPlan,
  escapeData,
  FORMULA_WAIT_MS,
  formulaShas,
  type Get,
  type InstallDeps,
  installAll,
  installedLine,
  installRelease,
  nextPage,
  parsePart,
  parseReleases,
  partOf,
  plan,
  planCompat,
  publishedReleases,
  type Release,
  releasePaths,
  SIGNER_WORKFLOW,
  TAP,
  verifyAssetArgs,
} from "./cli-compat.ts";

const sha = (digit: string) => digit.repeat(64);
const longAgo = "2026-12-01T00:00:00Z";

function release(version: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    published_at: longAgo,
    assets: [{ name: `fidant-${version}.tgz`, digest: `sha256:${sha("a")}` }],
    ...overrides,
  };
}

function formula(version: string, digest: string, url?: string) {
  return `class Fidant < Formula
  desc "Send files end-to-end encrypted from the command-line"
  homepage "https://fidant.se"
  url "${url ?? `https://github.com/fidant-labs/homebrew-tap/releases/download/v${version}/fidant-${version}.tgz`}"
  sha256 "${digest}"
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
}

test("publishedReleases keeps published releases, oldest first, with their sha256", () => {
  const releases = publishedReleases([
    release("0.10.0", { assets: [{ name: "fidant-0.10.0.tgz", digest: `sha256:${sha("b")}` }] }),
    release("0.2.0"),
    release("0.9.0", { draft: true, prerelease: true, tag_name: "oops", assets: [] }),
  ]);
  assert.deepEqual(releases, [
    { version: "0.2.0", sha256: sha("a"), publishedAt: Date.parse(longAgo) },
    { version: "0.10.0", sha256: sha("b"), publishedAt: Date.parse(longAgo) },
  ]);
  assert.deepEqual(
    publishedReleases([release("0.1.0", { published_at: null })]).map((r) => r.publishedAt),
    [Number.NaN],
  );
});

test("publishedReleases throws on any published release it doesn't expect, naming it", () => {
  const cases: [string, unknown, RegExp][] = [
    ["prerelease", release("0.1.0", { prerelease: true }), /release "v0\.1\.0" is a prerelease/],
    ["no draft flag", release("0.1.0", { draft: undefined }), /has no draft flag/],
    ["bad tag", release("0.1.0", { tag_name: "0.1.0" }), /release "0\.1\.0" has no tag vX\.Y\.Z/],
    ["leading zero", release("0.1.0", { tag_name: "v0.01.0" }), /has no tag vX\.Y\.Z/],
    ["no tag", release("0.1.0", { tag_name: undefined, id: 7 }), /release with id 7 has no tag/],
    ["no files", release("0.1.0", { assets: [] }), /holds 0 files, not exactly one/],
    [
      "two files",
      release("0.1.0", {
        assets: [
          { name: "fidant-0.1.0.tgz", digest: `sha256:${sha("a")}` },
          { name: "extra.txt", digest: `sha256:${sha("a")}` },
        ],
      }),
      /holds 2 files/,
    ],
    [
      "wrong name",
      release("0.1.0", { assets: [{ name: "fidant-0.2.0.tgz", digest: `sha256:${sha("a")}` }] }),
      /holds "fidant-0\.2\.0\.tgz", not fidant-0\.1\.0\.tgz/,
    ],
    [
      "bad digest",
      release("0.1.0", { assets: [{ name: "fidant-0.1.0.tgz", digest: `sha256:${sha("A")}` }] }),
      /digest "sha256:A+", not sha256:<64 hex>/,
    ],
    [
      "no digest",
      release("0.1.0", { assets: [{ name: "fidant-0.1.0.tgz", digest: null }] }),
      /digest null/,
    ],
  ];
  for (const [label, item, error] of cases) {
    assert.throws(() => publishedReleases([item]), error, label);
  }
  assert.throws(() => publishedReleases([release("0.1.0"), release("0.1.0")]), /listed twice/);
  assert.throws(() => publishedReleases({}), /not a list/);
});

test("formulaShas takes each version's sha256 from the newest commit that names it", () => {
  const shas = formulaShas([
    // Newest first: the App's commit for 0.1.0 wins over the hand commits before it.
    { commit: "c3", text: formula("0.1.0", sha("c")) },
    { commit: "c2", text: formula("0.1.0", sha("b")) },
    { commit: "c1", text: formula("0.0.9", sha("9")) },
    { commit: "c0", text: formula("0.1.0", sha("a")) },
  ]);
  assert.deepEqual(
    [...shas],
    [
      ["0.1.0", sha("c")],
      ["0.0.9", sha("9")],
    ],
  );
});

test("formulaShas throws on a formula whose url or sha256 the tap can't have made", () => {
  assert.throws(
    () =>
      formulaShas([
        {
          commit: "c1",
          text: formula("0.1.0", sha("a"), "https://example.com/v0.1.0/fidant-0.1.0.tgz"),
        },
      ]),
    /formula commit c1: .*names no release file/,
  );
  assert.throws(
    () => formulaShas([{ commit: "c2", text: formula("0.1.0", "ABC") }]),
    /formula commit c2: .*not 64 hex/,
  );
});

const published = (...versions: string[]): Release[] =>
  versions.map((version) => ({ version, sha256: sha("a") }));

test("compatPlan follows 0076's rules", () => {
  assert.deepEqual(compatPlan({ releases: [], floor: "0.1.0", own: "0.1.0" }), {
    kind: "none-published",
  });
  // An unpublished floor that isn't the own version is a mistake, even below every release.
  assert.deepEqual(compatPlan({ releases: published("0.2.0"), floor: "0.1.5", own: "0.3.0" }), {
    kind: "bad-floor",
  });
  assert.deepEqual(compatPlan({ releases: published("0.2.0"), floor: "x", own: "x" }), {
    kind: "bad-floor",
  });
  // The floor raised to the own, unpublished version, with older releases published.
  assert.deepEqual(
    compatPlan({ releases: published("0.1.0", "0.2.0"), floor: "0.3.0", own: "0.3.0" }),
    { kind: "none-supported" },
  );
  assert.deepEqual(
    compatPlan({ releases: published("0.2.0", "0.1.0", "0.10.0"), floor: "0.2.0", own: "0.10.0" }),
    { kind: "run", releases: published("0.2.0", "0.10.0") },
  );
  // A floor that is the own version and also published runs from there.
  assert.deepEqual(
    compatPlan({ releases: published("0.1.0", "0.2.0"), floor: "0.2.0", own: "0.2.0" }),
    { kind: "run", releases: published("0.2.0") },
  );
});

test("the legs share the releases, each release in exactly one", () => {
  const releases = published("0.1.0", "0.2.0", "0.3.0", "0.4.0", "0.5.0");
  for (const parts of [1, 2, 3, 6]) {
    const legs = Array.from({ length: parts }, (_, i) => partOf(releases, { part: i + 1, parts }));
    assert.deepEqual(
      legs.flat().sort((a, b) => a.version.localeCompare(b.version)),
      releases,
      `${parts} legs`,
    );
  }
  assert.deepEqual(partOf(releases, { part: 1, parts: 2 }), published("0.2.0", "0.4.0"));
  assert.deepEqual(partOf(releases, { part: 1, parts: 6 }), []);
  assert.deepEqual(
    partOf(published("0.1.0", "0.1.1", "0.2.0", "0.3.0"), { part: 2, parts: 2 }),
    published("0.1.0", "0.3.0"),
    "a release that only one leg sees moves no other",
  );
});

test("parsePart takes <part>/<parts> counted from 1", () => {
  assert.deepEqual(parsePart("1/1"), { part: 1, parts: 1 });
  assert.deepEqual(parsePart("2/10"), { part: 2, parts: 10 });
  for (const bad of ["", "1", "0/2", "3/2", "1/0", "/2", "1/", "1/2/3", " 1/2", "1/2\n", "-1/2"]) {
    assert.equal(parsePart(bad), undefined, JSON.stringify(bad));
  }
});

test("nextPage follows rel=next only on api.github.com", () => {
  assert.equal(nextPage(null), null);
  assert.equal(nextPage(`<${API}/x?page=3>; rel="last"`), null);
  assert.equal(
    nextPage(`<${API}/x?page=1>; rel="prev", <${API}/x?page=3>; rel="next"`),
    `${API}/x?page=3`,
  );
  assert.throws(() => nextPage('<https://evil.example/x>; rel="next"'), /off https:\/\/api/);
  assert.throws(() => nextPage(`<${API}.evil.example/x>; rel="next"`), /off https:\/\/api/);
});

/** A fake API: answers by URL and records what was asked. */
function fakeApi(routes: Record<string, Answer>) {
  const asked: string[] = [];
  const get: Get = async (url) => {
    asked.push(url);
    return routes[url] ?? { status: 404, link: null, body: { message: "Not Found" } };
  };
  return { get, asked };
}

const ok = (body: unknown, link: string | null = null): Answer => ({ status: 200, link, body });
const releasesUrl = `${API}/repos/${TAP}/releases?per_page=100`;
const commitsUrl = `${API}/repos/${TAP}/commits?path=Formula/fidant.rb&sha=main&per_page=100`;
const commit = (digit: string) => digit.repeat(40);
const contentsUrl = (sha: string) => `${API}/repos/${TAP}/contents/Formula/fidant.rb?ref=${sha}`;
const contents = (text: string) =>
  ok({
    encoding: "base64",
    content: Buffer.from(text)
      .toString("base64")
      .replace(/(.{60})/g, "$1\n"),
  });

test("planCompat reads every page of releases and reads no formula when nothing runs", async () => {
  const { get, asked } = fakeApi({
    [releasesUrl]: ok([release("0.1.0", { draft: true })], `<${API}/page2>; rel="next"`),
    [`${API}/page2`]: ok([]),
  });
  assert.deepEqual(await planCompat({ get, floor: "0.1.0", own: "0.1.0" }), {
    kind: "none-published",
    floor: "0.1.0",
  });
  assert.deepEqual(asked, [releasesUrl, `${API}/page2`]);
});

test("planCompat refuses a next page off api.github.com", async () => {
  const { get, asked } = fakeApi({
    [releasesUrl]: ok([], '<https://github.com.evil.example/x>; rel="next"'),
  });
  await assert.rejects(planCompat({ get, floor: "0.1.0", own: "0.1.0" }), /next page points off/);
  assert.deepEqual(asked, [releasesUrl]);
});

test("planCompat names the floor when it is bad", async () => {
  const { get } = fakeApi({ [releasesUrl]: ok([release("0.1.0")]) });
  await assert.rejects(
    planCompat({ get, floor: "0.0.5", own: "0.2.0" }),
    /the floor 0\.0\.5 \(MINIMUM_CLI\) names neither a published release/,
  );
});

test("planCompat matches each release to the newest formula commit and stops reading there", async () => {
  const { get, asked } = fakeApi({
    [releasesUrl]: ok([
      release("0.1.0"),
      release("0.2.0", { assets: [{ name: "fidant-0.2.0.tgz", digest: `sha256:${sha("b")}` }] }),
    ]),
    [commitsUrl]: ok([{ sha: commit("3") }], `<${API}/commits2>; rel="next"`),
    [`${API}/commits2`]: ok([{ sha: commit("2") }, { sha: commit("1") }, { sha: commit("0") }]),
    [contentsUrl(commit("3"))]: contents(formula("0.2.0", sha("b"))),
    [contentsUrl(commit("2"))]: contents(formula("0.1.0", sha("a"))),
    [contentsUrl(commit("1"))]: contents(formula("0.1.0", sha("f"))),
  });
  assert.deepEqual(await planCompat({ get, floor: "0.1.0", own: "0.2.0" }), {
    kind: "run",
    floor: "0.1.0",
    releases: [
      { version: "0.1.0", sha256: sha("a") },
      { version: "0.2.0", sha256: sha("b") },
    ],
    waiting: [],
  });
  assert.deepEqual(asked, [
    releasesUrl,
    commitsUrl,
    contentsUrl(commit("3")),
    `${API}/commits2`,
    contentsUrl(commit("2")),
  ]);
});

test("planCompat fails, naming the version, when the formula disagrees or never named it", async () => {
  const mismatch = fakeApi({
    [releasesUrl]: ok([release("0.1.0")]),
    [commitsUrl]: ok([{ sha: commit("2") }]),
    [contentsUrl(commit("2"))]: contents(formula("0.1.0", sha("f"))),
  });
  await assert.rejects(
    planCompat({ get: mismatch.get, floor: "0.1.0", own: "0.1.0" }),
    /fidant 0\.1\.0: the newest formula commit naming it has sha256 f+, the release's file a+/,
  );
  const missing = fakeApi({
    [releasesUrl]: ok([release("0.1.0"), release("0.2.0")]),
    [commitsUrl]: ok([{ sha: commit("2") }]),
    [contentsUrl(commit("2"))]: contents(formula("0.1.0", sha("a"))),
  });
  await assert.rejects(
    planCompat({ get: missing.get, floor: "0.1.0", own: "0.2.0" }),
    /no formula commit on fidant-labs\/homebrew-tap's main names fidant 0\.2\.0's file/,
  );
  // Only releases at or above the floor need a formula commit.
  const above = fakeApi({
    [releasesUrl]: ok([release("0.1.0"), release("0.2.0")]),
    [commitsUrl]: ok([{ sha: commit("2") }]),
    [contentsUrl(commit("2"))]: contents(formula("0.2.0", sha("a"))),
  });
  assert.equal((await planCompat({ get: above.get, floor: "0.2.0", own: "0.2.0" })).kind, "run");
});

test("planCompat leaves out a release under 30 minutes old that no formula commit names yet, and fails on it after", async () => {
  const at = "2026-12-10T14:27:50Z";
  const minutes = (n: number) => Date.parse(at) + n * 60_000;
  const tap = (overrides: Record<string, unknown>, formulas = [formula("0.1.0", sha("a"))]) => {
    const commits = formulas.map((_, index) => commit(String(index + 1)));
    return fakeApi({
      [releasesUrl]: ok([
        release("0.1.0"),
        release("0.2.0", {
          assets: [{ name: "fidant-0.2.0.tgz", digest: `sha256:${sha("b")}` }],
          ...overrides,
        }),
      ]),
      [commitsUrl]: ok(commits.map((sha) => ({ sha }))),
      ...Object.fromEntries(
        commits.map((sha, index) => [contentsUrl(sha), contents(formulas[index] ?? "")]),
      ),
    }).get;
  };
  const plan = (get: Get, now: number, floor = "0.1.0") =>
    planCompat({ get, floor, own: "0.2.0", now });
  const young = tap({ published_at: at });
  assert.deepEqual(await plan(young, minutes(29)), {
    kind: "run",
    floor: "0.1.0",
    releases: [{ version: "0.1.0", sha256: sha("a") }],
    waiting: ["0.2.0"],
  });
  // A runner clock a little behind GitHub's, and a floor at the young release.
  assert.deepEqual(await plan(young, minutes(-0.1), "0.2.0"), {
    kind: "run",
    floor: "0.2.0",
    releases: [],
    waiting: ["0.2.0"],
  });
  const missing =
    /no formula commit on fidant-labs\/homebrew-tap's main names fidant 0\.2\.0's file/;
  await assert.rejects(plan(young, minutes(30)), missing);
  await assert.rejects(plan(young, minutes(-30)), missing);
  await assert.rejects(plan(tap({ published_at: undefined }), minutes(1)), missing);
  // Its age excuses only a missing formula commit: one that names it runs it, or fails on its sha256.
  const named = (digest: string) =>
    tap({ published_at: at }, [formula("0.2.0", digest), formula("0.1.0", sha("a"))]);
  assert.deepEqual(await plan(named(sha("b")), minutes(1)), {
    kind: "run",
    floor: "0.1.0",
    releases: [
      { version: "0.1.0", sha256: sha("a") },
      { version: "0.2.0", sha256: sha("b") },
    ],
    waiting: [],
  });
  await assert.rejects(
    plan(named(sha("f")), minutes(1)),
    /fidant 0\.2\.0: the newest formula commit/,
  );
});

test(
  "each leg plans its own releases, and one that no release falls to runs nothing",
  withDir(async (dir) => {
    const [major = 0, minor = 0, patch = 0] = MINIMUM_CLI.split(".").map(Number);
    const versions = [0, 1].map((later) => `${major}.${minor}.${patch + later}`);
    const { get } = fakeApi({
      [releasesUrl]: ok(versions.map((version) => release(version))),
      [commitsUrl]: ok(versions.map((_, index) => ({ sha: commit(String(index)) }))),
      ...Object.fromEntries(
        versions.map((version, index) => [
          contentsUrl(commit(String(index))),
          contents(formula(version, sha("a"))),
        ]),
      ),
    });
    const log = mock.method(console, "log", () => {});
    try {
      for (const parts of [1, 2, 3]) {
        const planned: string[] = [];
        for (let part = 1; part <= parts; part++) {
          const leg = join(dir, `${part}-${parts}`);
          await plan(leg, { part, parts }, `${leg}.output`, get);
          const file = join(leg, "releases.json");
          const runs = existsSync(file)
            ? parseReleases(JSON.parse(readFileSync(file, "utf8"))).map(({ version }) => version)
            : [];
          assert.equal(
            readFileSync(`${leg}.output`, "utf8"),
            `run=${runs.length > 0}\nfloor=${MINIMUM_CLI}\n`,
          );
          planned.push(...runs);
        }
        assert.deepEqual(planned.sort(compareVersions), versions, `${parts} legs`);
      }
    } finally {
      log.mock.restore();
    }
  }),
);

test("the formula wait outlasts cli-release.yml's publish job", () => {
  const workflow = readFileSync(
    fileURLToPath(new URL("../../../.github/workflows/cli-release.yml", import.meta.url)),
    "utf8",
  );
  const publish = workflow.slice(workflow.indexOf("\n  publish:\n"));
  const limit = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(publish)?.[1]);
  assert.ok(limit > 0 && FORMULA_WAIT_MS > limit * 60_000, `publish may run ${limit} minutes`);
});

test("planCompat refuses a commit sha that isn't 40 hex and any answer but 200", async () => {
  const badSha = fakeApi({
    [releasesUrl]: ok([release("0.1.0")]),
    [commitsUrl]: ok([{ sha: "../../x" }]),
  });
  await assert.rejects(
    planCompat({ get: badSha.get, floor: "0.1.0", own: "0.1.0" }),
    /formula commit "\.\.\/\.\.\/x" is not 40 hex/,
  );
  const down = fakeApi({ [releasesUrl]: { status: 503, link: null, body: undefined } });
  await assert.rejects(planCompat({ get: down.get, floor: "0.1.0", own: "0.1.0" }), /answered 503/);
});

test("escapeData keeps a tap value on one annotation line", () => {
  assert.equal(escapeData("a%b\r\nc"), "a%25b%0D%0Ac");
});

test("the command refuses wrong usage without reading the tap", () => {
  const script = fileURLToPath(new URL("./cli-compat.ts", import.meta.url));
  for (const args of [
    [],
    ["verify", "x"],
    ["install"],
    ["install", "d", "extra"],
    ["install", "d", "1/2"],
    ["install", "d", "--output", "f"],
    ["plan"],
    ["plan", "d"],
    ["plan", "d", "--output", "f"],
    ["plan", "d", "3/2"],
    ["plan", "d", "1/2", "--output"],
    ["plan", "d", "1/2", "-o", "f"],
  ]) {
    const run = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    assert.equal(run.status, 2, args.join(" "));
    assert.match(run.stderr, /usage:/);
  }
});

// The shape of `gh attestation verify --format json`: on 2026-12-04, gh 2.105.0 verified cli/cli's
// gh_2.106.1_linux_amd64.tar.gz (`--repo cli/cli`) and printed a list of one result, with the keys
// `attestation` and `verificationResult`. Its verificationResult.signature.certificate held
// buildSignerURI `https://github.com/cli/cli/.github/workflows/deployment.yml@refs/heads/trunk`,
// sourceRepositoryURI `https://github.com/cli/cli`, sourceRepositoryRef `refs/heads/trunk` and
// runnerEnvironment `github-hosted`, and verificationResult.statement.subject listed every file
// of that release as {name, digest: {sha256}}, the tarball's among them. Its _checksums.txt had no
// attestation: gh printed "no attestations found" and exited 1.
const fileSha = sha("e");
const signer = `https://github.com/${SIGNER_WORKFLOW}@refs/heads/main`;

function attestation(certificate: Record<string, unknown> = {}, subject?: unknown) {
  return {
    attestation: {},
    verificationResult: {
      mediaType: "application/vnd.dev.sigstore.verificationresult+json;version=0.1",
      signature: {
        certificate: {
          buildSignerURI: signer,
          sourceRepositoryURI: "https://github.com/fidant-labs/fidant",
          sourceRepositoryRef: "refs/heads/main",
          runnerEnvironment: "github-hosted",
          ...certificate,
        },
      },
      statement: {
        subject: subject ?? [
          { name: "other.tgz", digest: { sha256: sha("1") } },
          { name: "fidant-0.1.0.tgz", digest: { sha256: fileSha } },
        ],
      },
    },
  };
}

test("checkAttestation accepts results that name cli-release.yml on main and the file", () => {
  checkAttestation([attestation()], fileSha);
  checkAttestation([attestation(), attestation()], fileSha);
});

test("checkAttestation refuses any result that isn't exactly the expected identity, naming the field", () => {
  const base = "https://github.com/fidant-labs/fidant/.github/workflows";
  const cases: [string, unknown, RegExp][] = [
    ["empty", [], /no verified attestation/],
    ["not a list", { verificationResult: {} }, /no verified attestation/],
    [
      "wrong workflow",
      [attestation({ buildSignerURI: `${base}/ci.yml@refs/heads/main` })],
      /attestation 1 of 1's buildSignerURI is ".*ci\.yml@refs\/heads\/main", not/,
    ],
    [
      "workflow name extended",
      [attestation({ buildSignerURI: `${base}/cli-release.yml-evil@refs/heads/main` })],
      /buildSignerURI/,
    ],
    [
      "workflow prefix",
      [attestation({ buildSignerURI: `${base}/cli-releases.yml@refs/heads/main` })],
      /buildSignerURI/,
    ],
    [
      "signer on another ref",
      [attestation({ buildSignerURI: `${base}/cli-release.yml@refs/heads/dev` })],
      /buildSignerURI/,
    ],
    [
      "other repository",
      [attestation({ sourceRepositoryURI: "https://github.com/fidant-labs/fidant-evil" })],
      /sourceRepositoryURI/,
    ],
    ["wrong ref", [attestation({ sourceRepositoryRef: "refs/heads/dev" })], /sourceRepositoryRef/],
    ["tag ref", [attestation({ sourceRepositoryRef: "refs/tags/main" })], /sourceRepositoryRef/],
    [
      "self-hosted",
      [attestation({ runnerEnvironment: "self-hosted" })],
      /runnerEnvironment is "self-hosted", not github-hosted/,
    ],
    [
      "wrong digest",
      [attestation({}, [{ name: "fidant-0.1.0.tgz", digest: { sha256: sha("f") } }])],
      /attestation 1 of 1's subject names no sha256 e+/,
    ],
    ["no subject", [attestation({}, "none")], /subject names no sha256/],
    [
      "missing certificate field",
      [attestation({ runnerEnvironment: undefined })],
      /runnerEnvironment is undefined, not github-hosted/,
    ],
    ["missing signature", [{ verificationResult: { statement: {} } }], /buildSignerURI is/],
    // Every result must hold, not just one.
    [
      "one bad result of two",
      [attestation(), attestation({ runnerEnvironment: "self-hosted" })],
      /attestation 2 of 2's runnerEnvironment/,
    ],
  ];
  for (const [label, json, error] of cases) {
    assert.throws(() => checkAttestation(json, fileSha), error, label);
  }
});

test("the gh calls use cli-release.yml's verify identity, as an args array", () => {
  assert.deepEqual(attestationArgs("/d/f.tgz"), [
    "attestation",
    "verify",
    "/d/f.tgz",
    "--repo",
    "fidant-labs/fidant",
    "--signer-workflow",
    "fidant-labs/fidant/.github/workflows/cli-release.yml",
    "--source-ref",
    "refs/heads/main",
    "--deny-self-hosted-runners",
    "--format",
    "json",
  ]);
  assert.deepEqual(verifyAssetArgs("0.1.0", "/d/f.tgz"), [
    "release",
    "verify-asset",
    "v0.1.0",
    "/d/f.tgz",
    "--repo",
    "fidant-labs/homebrew-tap",
  ]);
});

test("parseReleases takes only what the plan writes", () => {
  assert.deepEqual(
    parseReleases([
      { version: "0.1.0", sha256: sha("a") },
      { version: "0.10.0", sha256: sha("b") },
    ]),
    [
      { version: "0.1.0", sha256: sha("a") },
      { version: "0.10.0", sha256: sha("b") },
    ],
  );
  const cases: [unknown, RegExp][] = [
    [[], /not a non-empty list/],
    [{}, /not a non-empty list/],
    [[{ version: "0.1.0", sha256: sha("a"), path: "/x" }], /not exactly \{version, sha256\}/],
    [[{ version: "../0.1.0", sha256: sha("a") }], /version "\.\.\/0\.1\.0" is not X\.Y\.Z/],
    [[{ version: "0.1.0", sha256: sha("A") }], /sha256 "A+" is not 64 hex/],
    [
      [
        { version: "0.2.0", sha256: sha("a") },
        { version: "0.1.0", sha256: sha("a") },
      ],
      /entry 2, 0\.1\.0, is not newer than 0\.2\.0/,
    ],
    [
      [
        { version: "0.1.0", sha256: sha("a") },
        { version: "0.1.0", sha256: sha("a") },
      ],
      /not newer/,
    ],
  ];
  for (const [json, error] of cases) {
    assert.throws(() => parseReleases(json), error);
  }
});

test("releasePaths puts each release under its version and the CLI at dist/fidant.mjs", () => {
  assert.deepEqual(releasePaths("/c", "0.1.0"), {
    root: "/c/0.1.0",
    file: "/c/0.1.0/fidant-0.1.0.tgz",
    install: "/c/0.1.0/install",
    binary: "/c/0.1.0/install/dist/fidant.mjs",
  });
  assert.throws(() => releasePaths("/c", ".."), /not X\.Y\.Z/);
  assert.equal(installedLine("0.1.0", "/c/x.mjs"), "0.1.0\t/c/x.mjs\n");
  assert.throws(() => installedLine("0.1.0", "/c/a\tb"), /one line/);
  assert.throws(() => installedLine("v0.1.0", "/c/x"), /one line/);
});

const bytes = Buffer.from("a release file");
const bytesSha = createHash("sha256").update(bytes).digest("hex");

/** Fake download, gh, unpack, npm and node that pass, with overrides, recording what ran. */
function fakeDeps(
  over: Partial<Record<"attest" | "asset" | "version", Partial<ReturnType<InstallDeps["run"]>>>> & {
    download?: InstallDeps["download"];
    npmStatus?: number;
  } = {},
) {
  const calls: string[] = [];
  /** The environment each command was given, by its first word; undefined means inherited. */
  const envs: Record<string, NodeJS.ProcessEnv | undefined> = {};
  const passed = { status: 0, stdout: "", stderr: "" };
  const deps: InstallDeps = {
    download:
      over.download ??
      (async (url) => {
        calls.push(`GET ${url}`);
        return bytes;
      }),
    run: (command, args, env) => {
      calls.push([command === process.execPath ? "node" : command, ...args.slice(0, 2)].join(" "));
      envs[`${command === process.execPath ? "node" : command} ${args[0]}`] = env;
      if (args[0] === "attestation") {
        return {
          ...passed,
          stdout: JSON.stringify([attestation({}, [{ digest: { sha256: bytesSha } }])]),
          ...over.attest,
        };
      }
      if (args[0] === "release") {
        return { ...passed, ...over.asset };
      }
      return {
        ...passed,
        stdout: `${/\/([^/]+)\/install\//.exec(args[0] ?? "")?.[1]}\n`,
        ...over.version,
      };
    },
    unpack: (file, dir) => {
      calls.push(`unpack ${file.endsWith(".tgz")} ${dir.endsWith("/install")}`);
    },
    npmCi: (dir, cache, env) => {
      calls.push(`npm ci ${dir.endsWith("/install")} ${cache.endsWith("/npm-cache")}`);
      envs["npm ci"] = env;
      return { status: over.npmStatus ?? 0, stderr: "npm ERR! nope\n" };
    },
  };
  return { deps, calls, envs };
}

function withDir(run: (dir: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "cli-compat-"));
    try {
      await run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test(
  "installRelease runs npm ci and the release's --version without the job's tokens, and gh with them",
  withDir(async (dir) => {
    const saved = { GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
    process.env.GH_TOKEN = "gh-token";
    process.env.GITHUB_TOKEN = "github-token";
    try {
      const { deps, envs } = fakeDeps();
      const binary = await installRelease(dir, { version: "0.1.0", sha256: bytesSha }, deps);
      const tokenFree = [envs["npm ci"], envs[`node ${binary}`]];
      for (const env of tokenFree) {
        assert.ok(env, "an explicit environment, not the inherited one");
        assert.equal(env.GH_TOKEN, undefined);
        assert.equal(env.GITHUB_TOKEN, undefined);
        assert.equal(env.PATH, process.env.PATH);
      }
      assert.equal(envs["gh attestation"], undefined, "gh inherits GH_TOKEN");
      assert.equal(envs["gh release"], undefined, "gh inherits GH_TOKEN");
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  }),
);

test(
  "installAll checks and installs each release in order and lists it in installed.tsv",
  withDir(async (dir) => {
    writeFileSync(
      join(dir, "releases.json"),
      JSON.stringify([
        { version: "0.1.0", sha256: bytesSha },
        { version: "0.2.0", sha256: bytesSha },
      ]),
    );
    const { deps, calls } = fakeDeps();
    await installAll(dir, deps);
    assert.equal(
      readFileSync(join(dir, "installed.tsv"), "utf8"),
      `0.1.0\t${dir}/0.1.0/install/dist/fidant.mjs\n0.2.0\t${dir}/0.2.0/install/dist/fidant.mjs\n`,
    );
    assert.deepEqual(readFileSync(join(dir, "0.1.0", "fidant-0.1.0.tgz")), bytes);
    assert.deepEqual(calls.slice(0, 6), [
      "GET https://github.com/fidant-labs/homebrew-tap/releases/download/v0.1.0/fidant-0.1.0.tgz",
      "gh attestation verify",
      "gh release verify-asset",
      "unpack true true",
      "npm ci true true",
      `node ${dir}/0.1.0/install/dist/fidant.mjs --version`,
    ]);
    assert.equal(calls.length, 12);
  }),
);

test(
  "installRelease fails at the first check that fails, naming the version and the check",
  withDir(async (dir) => {
    const release: Release = { version: "0.1.0", sha256: bytesSha };
    const cases: [string, Parameters<typeof fakeDeps>[0], RegExp, number][] = [
      [
        "download",
        {
          download: async () => {
            throw new Error("GET x answered 404");
          },
        },
        /Error: fidant 0\.1\.0: download: GET x answered 404$/,
        0,
      ],
      [
        "bytes",
        { download: async () => Buffer.from("tampered") },
        /Error: fidant 0\.1\.0: sha256 \(a, b\): the file has [0-9a-f]{64}, the release's digest and the formula [0-9a-f]{64}$/,
        0,
      ],
      [
        "unattested",
        { attest: { status: 1, stdout: "", stderr: "Error: no attestations found\n" } },
        /Error: fidant 0\.1\.0: build provenance \(d\): no build provenance from cli-release\.yml on main \(exited 1: Error: no attestations found\)$/,
        1,
      ],
      [
        "gh missing",
        { attest: { status: null, error: new Error("spawnSync gh ENOENT") } },
        /build provenance \(d\): .*spawnSync gh ENOENT/,
        1,
      ],
      [
        "attested by a self-hosted runner",
        {
          attest: {
            stdout: JSON.stringify([
              attestation({ runnerEnvironment: "self-hosted" }, [{ digest: { sha256: bytesSha } }]),
            ]),
          },
        },
        /build provenance \(d\): attestation 1 of 1's runnerEnvironment/,
        1,
      ],
      ["not JSON", { attest: { stdout: "oops" } }, /build provenance \(d\): .*JSON/, 1],
      [
        "release asset",
        { asset: { status: 1, stderr: "no matching attestation\n" } },
        /Error: fidant 0\.1\.0: release attestation \(c\): exited 1: no matching attestation$/,
        2,
      ],
      ["npm", { npmStatus: 1 }, /Error: fidant 0\.1\.0: npm ci: exited 1: npm ERR! nope$/, 4],
      [
        "wrong version",
        { version: { stdout: "0.1.1\n" } },
        /Error: fidant 0\.1\.0: --version: printed "0\.1\.1"$/,
        5,
      ],
    ];
    for (const [label, over, error, ran] of cases) {
      const { deps, calls } = fakeDeps(over);
      await assert.rejects(installRelease(dir, release, deps), error, label);
      // Nothing after the failed check runs: only the GET (when made) and earlier steps.
      assert.equal(calls.filter((call) => !call.startsWith("GET ")).length, ran, label);
    }
  }),
);

test(
  "installAll refuses a releases.json the plan didn't write",
  withDir(async (dir) => {
    writeFileSync(join(dir, "releases.json"), JSON.stringify([{ version: "x", sha256: bytesSha }]));
    await assert.rejects(installAll(dir, fakeDeps().deps), /^Error: releases\.json: .*not X\.Y\.Z/);
  }),
);
