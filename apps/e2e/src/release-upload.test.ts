import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { siteDistributionId, siteDistributionOutput } from "../../infra/src/config.ts";
import {
  bash,
  checked,
  created,
  invalidation,
  release,
  rerun,
  run,
  skip,
  skipped,
  uploaded,
  uploadedLine,
  uploading,
  withDir,
} from "./release-harness.ts";

test("the upload checks both stacks and reads the distribution's ID before it puts the assets, then the rest, with the cache rules the edge test serves, into FidantPagesBucket's bucket, then invalidates every path and waits for that invalidation", () => {
  const done = release(skip);
  assert.equal(done.status, 0);
  assert.deepEqual(done.calls, [...skipped, ...uploading]);
  assert.equal(
    done.stdout,
    `live already names sha256:new\n${uploadedLine}invalidated every path of the fidant.se distribution\n`,
  );
  assert.equal(done.stderr, "");
  const other = release({
    ...skip,
    distribution: "E1U5RQF7T870K0",
    invalidation: "IDFDVBD632BHDS5",
  });
  assert.equal(other.status, 0);
  assert.deepEqual(other.calls.slice(-2), [
    "create-invalidation E1U5RQF7T870K0",
    "wait invalidation-completed IDFDVBD632BHDS5",
  ]);
});

test("an upload that cannot read the fidant.se distribution's ID, or reads one of the wrong form, fails before any put, and prints nothing aws said", () => {
  for (const distribution of [
    "!",
    "None",
    "",
    "E123",
    `E${"A".repeat(15)}`,
    siteDistributionId.toLowerCase(),
    `E${siteDistributionId.slice(1).toLowerCase()}`,
    `${siteDistributionId} x`,
    `${siteDistributionId}\nE1U5RQF7T870K0`,
  ]) {
    const { status, stdout, stderr, calls } = release({ ...skip, distribution });
    assert.equal(status, 1, distribution);
    assert.deepEqual(calls, [...skipped, ...checked.slice(0, 2)], distribution);
    assert.equal(
      stdout,
      `live already names sha256:new\n::error::could not read the fidant.se distribution's ID from FidantPages's outputs, so nothing is uploaded; ${rerun}, once FidantPages has its ${siteDistributionOutput} output\n`,
      distribution,
    );
    assert.equal(stderr, "", distribution);
  }
});

test("a failed put ends red with no invalidation, and a failed asset put puts nothing more, and neither prints anything aws said", () => {
  const assets = release({ ...skip, failUpload: 0 });
  assert.equal(assets.status, 1);
  assert.deepEqual(assets.calls, [...skipped, ...checked, ...uploaded.slice(0, 1)]);
  assert.equal(
    assets.stdout,
    `live already names sha256:new\n::error::could not upload the assets, so nothing else is uploaded and nothing is invalidated; ${rerun}\n`,
  );
  assert.equal(assets.stderr, "");
  const rest = release({ ...skip, failUpload: 1 });
  assert.equal(rest.status, 1);
  assert.deepEqual(rest.calls, [...skipped, ...checked, ...uploaded]);
  assert.equal(
    rest.stdout,
    `live already names sha256:new\n::error::the assets are uploaded, but not every other file of the web client, so nothing is invalidated, and the edges may serve old pages, new ones or a mix for up to a day; ${rerun}\n`,
  );
  assert.equal(rest.stderr, "");
});

test("an invalidation that fails or names no ID ends red after the upload, and prints nothing aws said", () => {
  for (const invalidation of ["!", "", "None"]) {
    const { status, stdout, stderr, calls } = release({ ...skip, invalidation });
    assert.equal(status, 1, invalidation);
    assert.deepEqual(calls, [...skipped, ...checked, ...uploaded, created], invalidation);
    assert.equal(
      stdout,
      `live already names sha256:new\n${uploadedLine}::error::the web client is uploaded, but the fidant.se distribution was not invalidated, so its edges may serve the old pages for up to a day; ${rerun}, to invalidate them\n`,
      invalidation,
    );
    assert.equal(stderr, "", invalidation);
  }
});

test("an invalidation not seen to complete ends red after the upload, and prints nothing aws said", () => {
  const { status, stdout, stderr, calls } = release({ ...skip, wait: "!" });
  assert.equal(status, 1);
  assert.deepEqual(calls, [...skipped, ...uploading]);
  assert.equal(
    stdout,
    `live already names sha256:new\n${uploadedLine}::error::the web client is uploaded, but invalidation ${invalidation} of the fidant.se distribution was not seen to complete, so its edges may serve the old pages for up to a day; ${rerun}, to invalidate them\n`,
  );
  assert.equal(stderr, "");
});

test("while FidantPages's status ends in _IN_PROGRESS the upload fails before any put, and UPDATE_COMPLETE uploads", () => {
  for (const pages of [
    "CREATE_IN_PROGRESS",
    "UPDATE_IN_PROGRESS",
    "REVIEW_IN_PROGRESS",
    "DELETE_IN_PROGRESS",
    "UPDATE_COMPLETE_CLEANUP_IN_PROGRESS",
  ]) {
    const { status, stdout, stderr, calls } = release({ ...skip, pages });
    assert.equal(status, 1, pages);
    assert.deepEqual(calls, [...skipped, "describe-stacks FidantPages"], pages);
    assert.equal(
      stdout,
      `live already names sha256:new\n::error::FidantPages is ${pages}, so nothing is uploaded; ${rerun}, once the stack has settled\n`,
    );
    assert.equal(stderr, "", pages);
  }
  const complete = release({ ...skip, pages: "UPDATE_COMPLETE" });
  assert.equal(complete.status, 0);
  assert.deepEqual(complete.calls, [...skipped, ...uploading]);
});

test("an upload that cannot read FidantPages's status fails before any put, and prints nothing aws said", () => {
  const { status, stdout, stderr, calls } = release({ ...skip, pages: "!" });
  assert.equal(status, 1);
  assert.deepEqual(calls, [...skipped, "describe-stacks FidantPages"]);
  assert.equal(
    stdout,
    "live already names sha256:new\n::error::could not read the status of FidantPages, so nothing is uploaded\n",
  );
  assert.equal(stderr, "");
});

test("while FidantPagesBucket's status ends in _IN_PROGRESS the upload fails before any put, and UPDATE_COMPLETE or a _FAILED status uploads", () => {
  for (const bucketStack of [
    "CREATE_IN_PROGRESS",
    "UPDATE_IN_PROGRESS",
    "REVIEW_IN_PROGRESS",
    "DELETE_IN_PROGRESS",
    "UPDATE_COMPLETE_CLEANUP_IN_PROGRESS",
  ]) {
    const { status, stdout, stderr, calls } = release({ ...skip, bucketStack });
    assert.equal(status, 1, bucketStack);
    assert.deepEqual(calls, [...skipped, ...checked], bucketStack);
    assert.equal(
      stdout,
      `live already names sha256:new\n::error::FidantPagesBucket is ${bucketStack}, so nothing is uploaded; ${rerun}, once the stack has settled\n`,
    );
    assert.equal(stderr, "", bucketStack);
  }
  for (const bucketStack of ["UPDATE_COMPLETE", "UPDATE_ROLLBACK_FAILED"]) {
    const settled = release({ ...skip, bucketStack });
    assert.equal(settled.status, 0, bucketStack);
    assert.deepEqual(settled.calls, [...skipped, ...uploading], bucketStack);
  }
});

test("an upload that cannot read FidantPagesBucket's status fails before any put, and prints nothing aws said", () => {
  for (const bucketStack of ["!", "missing"]) {
    const { status, stdout, stderr, calls } = release({ ...skip, bucketStack });
    assert.equal(status, 1, bucketStack);
    assert.deepEqual(calls, [...skipped, ...checked], bucketStack);
    assert.equal(
      stdout,
      "live already names sha256:new\n::error::could not read the status of FidantPagesBucket, so nothing is uploaded\n",
    );
    assert.equal(stderr, "", bucketStack);
  }
});

test("the upload refuses an unexpected account before it calls aws", () => {
  withDir((dir) => {
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin", "aws"), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    for (const account of ["", "1234567890123", "12345678901x"]) {
      const { status, stdout } = bash(run("Upload the web client"), dir, {
        PATH: `${dir}/bin:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        ACCOUNT: account,
      });
      assert.deepEqual(
        { status, said: stdout.trim() },
        { status: 1, said: "::error::unexpected input" },
      );
    }
  });
});
