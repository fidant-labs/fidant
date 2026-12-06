import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { compareVersions, isVersion } from "@fidant/transfer/cli-floor";
import { cliRelease, lacksCliAfter } from "./cli.ts";

// Every `needsCliAfter("X.Y.Z")` in a spec names the newest release that lacks what the test
// checks (decision 0076). A marker above the checkout's own version names no release yet, so it
// would skip the test for releases that may have it.

const cliVersion = (
  JSON.parse(readFileSync(new URL("../../cli/package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

/** Each call's argument text, as written, trimmed. */
const markerArgs = (source: string) =>
  [...source.matchAll(/\bneedsCliAfter\s*\(([^)]*)\)/g)].map((match) => (match[1] ?? "").trim());

/** How many calls the source makes, whatever their argument. */
const markerCalls = (source: string) => [...source.matchAll(/\bneedsCliAfter\s*\(/g)].length;

/** The version a marker names, or undefined when its argument isn't one string literal. */
const markerVersion = (arg: string) => /^"([^"\\]*)"$/.exec(arg)?.[1];

test("the marker scan finds each call and its argument", () => {
  const sample = [
    'import { needsCliAfter } from "../src/cli.ts";',
    'needsCliAfter("0.1.0");',
    "  needsCliAfter( '0.2.0' )",
    "needsCliAfter(LATER)",
  ].join("\n");
  assert.equal(markerCalls(sample), 3);
  assert.deepEqual(markerArgs(sample), ['"0.1.0"', "'0.2.0'", "LATER"]);
  assert.deepEqual(markerArgs(sample).map(markerVersion), ["0.1.0", undefined, undefined]);
});

test("every needsCliAfter marker in tests/ names a version up to apps/cli's own", () => {
  const dir = new URL("../tests/", import.meta.url);
  const specs = readdirSync(dir).filter((name) => name.endsWith(".spec.ts"));
  assert.ok(specs.length > 0, "found the specs");
  assert.ok(isVersion(cliVersion), "apps/cli's version is X.Y.Z");
  for (const name of specs) {
    const source = readFileSync(new URL(name, dir), "utf8");
    const args = markerArgs(source);
    assert.equal(args.length, markerCalls(source), `${name}: every needsCliAfter call is read`);
    for (const arg of args) {
      const version = markerVersion(arg);
      assert.ok(
        version !== undefined && isVersion(version),
        `${name}: needsCliAfter(${arg}) takes a version literal "X.Y.Z"`,
      );
      assert.ok(
        compareVersions(version, cliVersion) <= 0,
        `${name}: needsCliAfter("${version}") is above apps/cli's version ${cliVersion}`,
      );
    }
  }
});

test("a marked test skips only for a release at or below its marker", () => {
  assert.equal(lacksCliAfter("0.1.0", "0.1.0"), true, "equal skips");
  assert.equal(lacksCliAfter("0.0.9", "0.1.0"), true, "older skips");
  assert.equal(lacksCliAfter("0.1.1", "0.1.0"), false, "newer runs");
  assert.equal(lacksCliAfter("0.10.0", "0.9.0"), false, "compares numbers, not text");
  assert.equal(lacksCliAfter(undefined, "0.1.0"), false, "the checkout's CLI runs");
  assert.throws(() => lacksCliAfter("0.1.0", "v0.1.0"), /X\.Y\.Z/);
});

test("FIDANT_E2E_CLI_RELEASE takes X.Y.Z and only beside FIDANT_E2E_CLI", () => {
  assert.equal(cliRelease(undefined, undefined), undefined);
  assert.equal(cliRelease("", "/x/fidant.mjs"), undefined);
  assert.equal(cliRelease("0.1.0", "/x/fidant.mjs"), "0.1.0");
  assert.throws(() => cliRelease("0.1.0", undefined), /set both or neither/);
  assert.throws(() => cliRelease("0.1.0", ""), /set both or neither/);
  for (const bad of ["v0.1.0", "0.1", "01.0.0", "0.1.0-rc.1", " 0.1.0"]) {
    assert.throws(() => cliRelease(bad, "/x/fidant.mjs"), /X\.Y\.Z/, bad);
  }
});
