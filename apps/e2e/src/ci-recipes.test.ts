import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const page = readFileSync(new URL("../../../docs/sending-from-ci.md", import.meta.url), "utf8");
const four = (pattern: RegExp) => {
  const found = [...page.matchAll(pattern)].map((match) => match.slice(1));
  assert.equal(
    found.length,
    4,
    `docs/sending-from-ci.md has 4 recipes, but ${pattern} matches ${found.length}`,
  );
  return new Set(found.flat());
};

test("the four CI recipes pin one CLI version and one checksum", () => {
  const versions = four(/\/download\/v([\d.]+)\/fidant-([\d.]+)\.tgz/g);
  const sums = four(/echo "([0-9a-f]{64}) {2}\S*fidant\.tgz"/g);
  const fix = "docs/sending-from-ci.md: give all four recipes the formula's url and sha256";
  assert.equal(versions.size, 1, `${fix}, not ${[...versions].join(" and ")}`);
  assert.equal(sums.size, 1, `${fix}, not ${[...sums].join(" and ")}`);
});
