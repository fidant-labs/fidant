import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commandFile,
  compareVersions,
  isVersion,
  MINIMUM_COMMAND,
  parseCommandFile,
} from "./command-floor.ts";

test("MINIMUM_COMMAND is a version", () => {
  assert.ok(isVersion(MINIMUM_COMMAND));
});

test("isVersion takes X.Y.Z with digits only and no leading zeros", () => {
  for (const good of ["0.0.0", "0.1.0", "10.20.30", "999999999.0.1"]) {
    assert.ok(isVersion(good), good);
  }
  for (const bad of [
    "",
    "1",
    "1.2",
    "1.2.3.4",
    "01.2.3",
    "1.02.3",
    "1.2.03",
    "1000000000.0.0",
    "v1.2.3",
    "1.2.3-beta",
    "1.2.3\n",
    " 1.2.3",
    "1.2.3\x1b]0;x\x07",
    "١.٢.٣",
    1,
    null,
    undefined,
  ]) {
    assert.equal(isVersion(bad), false, JSON.stringify(bad));
  }
});

test("compareVersions compares each part as a number", () => {
  assert.equal(compareVersions("0.1.0", "0.1.0"), 0);
  assert.ok(compareVersions("0.9.0", "0.10.0") < 0);
  assert.ok(compareVersions("1.0.0", "0.99.99") > 0);
  assert.ok(compareVersions("0.1.2", "0.1.10") < 0);
  assert.ok(compareVersions("2.0.0", "10.0.0") < 0);
});

test("compareVersions throws on a string that isn't a version", () => {
  assert.throws(() => compareVersions("1.2", "1.2.3"));
  assert.throws(() => compareVersions("1.2.3", "x"));
});

test("commandFile writes minimum and current", () => {
  assert.equal(commandFile("0.2.0", "0.1.0"), '{"minimum":"0.1.0","current":"0.2.0"}\n');
  assert.deepEqual(JSON.parse(commandFile("7.0.0")), {
    minimum: MINIMUM_COMMAND,
    current: "7.0.0",
  });
});

test("commandFile throws on a bad version or a minimum above current", () => {
  assert.throws(() => commandFile("0.1"));
  assert.throws(() => commandFile("0.1.0", "x"));
  assert.throws(() => commandFile("0.1.0", "0.2.0"));
});

test("parseCommandFile reads what commandFile writes", () => {
  assert.deepEqual(parseCommandFile(commandFile("0.3.0", "0.2.0")), {
    minimum: "0.2.0",
    current: "0.3.0",
  });
});

test("parseCommandFile ignores extra fields", () => {
  assert.deepEqual(parseCommandFile('{"minimum":"0.1.0","current":"0.2.0","later":{"x":1}}'), {
    minimum: "0.1.0",
    current: "0.2.0",
  });
});

test("parseCommandFile gives undefined for anything else, without throwing", () => {
  for (const text of [
    "",
    "not json",
    "null",
    "[]",
    '"0.1.0"',
    "1",
    "{}",
    '{"minimum":"0.1.0"}',
    '{"current":"0.1.0"}',
    '{"minimum":0,"current":"0.1.0"}',
    '{"minimum":"0.1.0","current":"0.1"}',
    '{"minimum":"\\u001b]0;pwned\\u0007","current":"0.1.0"}',
    '{"minimum":"0.1.0","current":"0.1.0 "}',
    '["0.1.0","0.1.0"]',
  ]) {
    assert.equal(parseCommandFile(text), undefined, text);
  }
});

test("parseCommandFile doesn't read inherited fields", () => {
  const text = '{"__proto__":{"minimum":"0.1.0","current":"0.2.0"}}';
  assert.equal(parseCommandFile(text), undefined);
});
