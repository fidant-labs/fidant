import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compareVersions, MINIMUM_CLI } from "@fidant/transfer/cli-floor";

/**
 * The floor whose release isn't out yet, or undefined. A pull request that raises MINIMUM_CLI sets
 * it, because the recipes can name a release's sha256 only once cli-release.yml has published it.
 */
const FLOOR_WITHOUT_RELEASE: string | undefined = undefined;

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

test("the CI recipes don't pin a CLI below MINIMUM_CLI", () => {
  const [pinned = ""] = four(/\/download\/v([\d.]+)\//g);
  assert.equal(
    FLOOR_WITHOUT_RELEASE,
    compareVersions(pinned, MINIMUM_CLI) < 0 ? MINIMUM_CLI : undefined,
    `docs/sending-from-ci.md pins fidant ${pinned}, and MINIMUM_CLI is ${MINIMUM_CLI}. If that release is out, pin it in all four recipes and set FLOOR_WITHOUT_RELEASE in this test to undefined; if not, set it to "${MINIMUM_CLI}" and pin the release once it is out.`,
  );
});
