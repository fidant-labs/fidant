import assert from "node:assert/strict";
import { test } from "node:test";
import { compareVersions, MINIMUM_COMMAND } from "@fidant/transfer/command-floor";
import { FRAME_VERSION } from "@fidant/transfer/frames";
import cli from "../package.json" with { type: "json" };

/**
 * The floor that goes with each FRAME_VERSION (docs/decisions/0055-installed-command-version-skew.md,
 * "How CI checks it"). A change of FRAME_VERSION breaks every older command, so it fails
 * here until its pull request bumps apps/cli/package.json, raises MINIMUM_COMMAND to it
 * and records the pair.
 */
const FLOOR_FOR_FRAME: Record<number, string> = {
  4: "0.1.0",
};

test("the floor is at most the command's own version", () => {
  assert.ok(
    compareVersions(MINIMUM_COMMAND, cli.version) <= 0,
    `MINIMUM_COMMAND ${MINIMUM_COMMAND} is above apps/cli/package.json's ${cli.version}`,
  );
});

test("the floor is recorded for the current FRAME_VERSION and is at least that record", () => {
  const recorded = FLOOR_FOR_FRAME[FRAME_VERSION];
  assert.ok(
    recorded !== undefined,
    `FRAME_VERSION ${FRAME_VERSION} has no floor: bump apps/cli/package.json, raise MINIMUM_COMMAND to it and record the pair`,
  );
  assert.ok(compareVersions(MINIMUM_COMMAND, recorded) >= 0);
});
