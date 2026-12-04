import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { compareVersions, isVersion } from "../../../packages/transfer/src/command-floor.ts";
import { commandRelease, lacksCommandAfter } from "./command.ts";

// Every `needsCommandAfter("X.Y.Z")` in a spec names the newest release that lacks what the test
// checks (decision 0074). A marker above the checkout's own version names no release yet, so it
// would skip the test for releases that may have it.

const cliVersion = (
  JSON.parse(readFileSync(new URL("../../cli/package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

/** Each call's argument text, as written, trimmed. */
const markerArgs = (source: string) =>
  [...source.matchAll(/\bneedsCommandAfter\s*\(([^)]*)\)/g)].map((match) =>
    (match[1] ?? "").trim(),
  );

/** How many calls the source makes, whatever their argument. */
const markerCalls = (source: string) => [...source.matchAll(/\bneedsCommandAfter\s*\(/g)].length;

/** The version a marker names, or undefined when its argument isn't one string literal. */
const markerVersion = (arg: string) => /^"([^"\\]*)"$/.exec(arg)?.[1];

test("the marker scan finds each call and its argument", () => {
  const sample = [
    'import { needsCommandAfter } from "../src/command.ts";',
    'needsCommandAfter("0.1.0");',
    "  needsCommandAfter( '0.2.0' )",
    "needsCommandAfter(LATER)",
  ].join("\n");
  assert.equal(markerCalls(sample), 3);
  assert.deepEqual(markerArgs(sample), ['"0.1.0"', "'0.2.0'", "LATER"]);
  assert.deepEqual(markerArgs(sample).map(markerVersion), ["0.1.0", undefined, undefined]);
});

test("every needsCommandAfter marker in tests/ names a version up to apps/cli's own", () => {
  const dir = new URL("../tests/", import.meta.url);
  const specs = readdirSync(dir).filter((name) => name.endsWith(".spec.ts"));
  assert.ok(specs.length > 0, "found the specs");
  assert.ok(isVersion(cliVersion), "apps/cli's version is X.Y.Z");
  for (const name of specs) {
    const source = readFileSync(new URL(name, dir), "utf8");
    const args = markerArgs(source);
    assert.equal(args.length, markerCalls(source), `${name}: every needsCommandAfter call is read`);
    for (const arg of args) {
      const version = markerVersion(arg);
      assert.ok(
        version !== undefined && isVersion(version),
        `${name}: needsCommandAfter(${arg}) takes a version literal "X.Y.Z"`,
      );
      assert.ok(
        compareVersions(version, cliVersion) <= 0,
        `${name}: needsCommandAfter("${version}") is above apps/cli's version ${cliVersion}`,
      );
    }
  }
});

test("a marked test skips only for a release at or below its marker", () => {
  assert.equal(lacksCommandAfter("0.1.0", "0.1.0"), true, "equal skips");
  assert.equal(lacksCommandAfter("0.0.9", "0.1.0"), true, "older skips");
  assert.equal(lacksCommandAfter("0.1.1", "0.1.0"), false, "newer runs");
  assert.equal(lacksCommandAfter("0.10.0", "0.9.0"), false, "compares numbers, not text");
  assert.equal(lacksCommandAfter(undefined, "0.1.0"), false, "the checkout's command runs");
  assert.throws(() => lacksCommandAfter("0.1.0", "v0.1.0"), /X\.Y\.Z/);
});

test("FIDANT_E2E_CLI_RELEASE takes X.Y.Z and only beside FIDANT_E2E_CLI", () => {
  assert.equal(commandRelease(undefined, undefined), undefined);
  assert.equal(commandRelease("", "/x/fidant.mjs"), undefined);
  assert.equal(commandRelease("0.1.0", "/x/fidant.mjs"), "0.1.0");
  assert.throws(() => commandRelease("0.1.0", undefined), /set both or neither/);
  assert.throws(() => commandRelease("0.1.0", ""), /set both or neither/);
  for (const bad of ["v0.1.0", "0.1", "01.0.0", "0.1.0-rc.1", " 0.1.0"]) {
    assert.throws(() => commandRelease(bad, "/x/fidant.mjs"), /X\.Y\.Z/, bad);
  }
});
