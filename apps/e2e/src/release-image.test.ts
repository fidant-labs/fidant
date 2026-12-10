import assert from "node:assert/strict";
import { test } from "node:test";
import {
  before,
  key,
  moved,
  release,
  rolling,
  service,
  sha,
  started,
  steady,
  uploading,
} from "./release-harness.ts";

test("a release whose image inputs already have their image, which live names, moves nothing and uploads the web client", () => {
  const { status, calls, tags } = release({
    tags: { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:new" },
  });
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    `batch-get-image imageTag=v2-inputs-${key}`,
    "batch-get-image imageTag=live",
    ...uploading,
  ]);
  assert.deepEqual(tags, { [`v2-inputs-${key}`]: "sha256:new", live: "sha256:new" });
});

test("a new image is pushed and tagged, and with no service live moves and nothing deploys", () => {
  const missing = {
    services: [],
    failures: [
      {
        arn: "arn:aws:ecs:eu-north-1:123456789012:service/fidant/fidant-signal",
        reason: "MISSING",
      },
    ],
  };
  const { status, calls, tags } = release({ tags: {}, services: [missing] });
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    `batch-get-image imageTag=v2-inputs-${key}`,
    `batch-get-image imageTag=v2-${sha}`,
    "docker load",
    "get-login-password",
    "docker login",
    "docker tag",
    "docker push",
    `batch-get-image imageTag=v2-${sha}`,
    `put-image v2-inputs-${key} sha256:new`,
    `batch-get-image imageTag=v2-inputs-${key}`,
    "batch-get-image imageTag=live",
    `batch-get-image imageTag=v2-failed-${key}`,
    "describe-services",
    "batch-get-image imageDigest=sha256:new",
    "put-image live sha256:new",
    ...uploading,
  ]);
  assert.deepEqual(tags, {
    [`v2-${sha}`]: "sha256:new",
    [`v2-inputs-${key}`]: "sha256:new",
    live: "sha256:new",
  });
});

test("a release never reads a commit, inputs- or failed- tag from before the v2- prefix, live excepted, so it tags its own image even when an old tag names another", () => {
  const old = {
    [`inputs-${key}`]: "sha256:bad",
    [sha]: "sha256:bad",
    [`failed-${key}`]: "sha256:bad",
  };
  const { status, calls, tags } = release({
    tags: { ...old, live: "sha256:bad" },
    services: [{ services: [], failures: [{ reason: "MISSING" }] }],
  });
  assert.equal(status, 0);
  for (const call of calls) {
    assert.doesNotMatch(call, /imageTag=(inputs-|failed-|[0-9a-f]{40})/);
  }
  assert.deepEqual(tags, {
    ...old,
    [`v2-${sha}`]: "sha256:new",
    [`v2-inputs-${key}`]: "sha256:new",
    live: "sha256:new",
  });
});

test("with no cluster live moves and nothing deploys, and a refused check moves nothing", () => {
  const noCluster = release({ tags: before, services: ["!ClusterNotFoundException"] });
  assert.equal(noCluster.status, 0);
  assert.deepEqual(noCluster.calls, [
    ...moved.slice(0, 4),
    "batch-get-image imageDigest=sha256:new",
    "put-image live sha256:new",
    ...uploading,
  ]);

  const denied = release({ tags: before, services: ["!AccessDeniedException"] });
  assert.equal(denied.status, 1);
  assert.deepEqual(denied.calls, moved.slice(0, 4));
  assert.deepEqual(denied.tags, before);
});

test("a deployment that completes leaves live on the new image", () => {
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const { status, calls, tags } = release({
    tags: before,
    services: [steady, steady, rolling, done],
    update: started,
  });
  assert.equal(status, 0);
  assert.deepEqual(calls, [...moved, "describe-services", "describe-services", ...uploading]);
  assert.deepEqual(tags, { ...before, live: "sha256:new" });
});

test("while FidantSignal's status ends in _IN_PROGRESS a release fails before live moves or a deployment starts, and UPDATE_COMPLETE or a _FAILED status goes on", () => {
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const would = { tags: before, services: [steady, steady, rolling, done], update: started };
  for (const stack of [
    "UPDATE_IN_PROGRESS",
    "REVIEW_IN_PROGRESS",
    "UPDATE_ROLLBACK_COMPLETE_CLEANUP_IN_PROGRESS",
  ]) {
    const { status, stdout, calls, tags } = release({ ...would, stack });
    assert.equal(status, 1, stack);
    assert.deepEqual(calls, moved.slice(0, 6), stack);
    assert.deepEqual(tags, before, stack);
    assert.equal(
      stdout,
      `::error::FidantSignal is ${stack}, so live does not move; re-run the newest release run, the one for production's tip, once the stack has settled\n`,
    );
  }
  for (const stack of ["UPDATE_COMPLETE", "UPDATE_ROLLBACK_FAILED"]) {
    const settled = release({ ...would, stack });
    assert.equal(settled.status, 0, stack);
    assert.deepEqual(
      settled.calls,
      [...moved, "describe-services", "describe-services", ...uploading],
      stack,
    );
    assert.deepEqual(settled.tags, { ...before, live: "sha256:new" }, stack);
  }
});

test("a release that cannot read FidantSignal's status fails before live moves, and prints nothing aws said", () => {
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const { status, stdout, stderr, calls, tags } = release({
    tags: before,
    services: [steady, steady, rolling, done],
    update: started,
    stack: "!",
  });
  assert.equal(status, 1);
  assert.deepEqual(calls, moved.slice(0, 6));
  assert.deepEqual(tags, before);
  assert.equal(stdout, "::error::could not read FidantSignal's status\n");
  assert.equal(stderr, "");
});
