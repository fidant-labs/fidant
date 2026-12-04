import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type Answer,
  API,
  compatPlan,
  escapeData,
  formulaShas,
  type Get,
  nextPage,
  planCompat,
  publishedReleases,
  type Release,
  TAP,
} from "./command-compat.ts";

const sha = (digit: string) => digit.repeat(64);

function release(version: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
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
    { version: "0.2.0", sha256: sha("a") },
    { version: "0.10.0", sha256: sha("b") },
  ]);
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

test("compatPlan follows 0074's rules", () => {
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
    /the floor 0\.0\.5 \(MINIMUM_COMMAND\) names neither a published release/,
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
  const script = fileURLToPath(new URL("./command-compat.ts", import.meta.url));
  for (const args of [
    [],
    ["install", "x"],
    ["plan"],
    ["plan", "d", "--output"],
    ["plan", "d", "-o", "f"],
  ]) {
    const run = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    assert.equal(run.status, 2, args.join(" "));
    assert.match(run.stderr, /usage:/);
  }
});
