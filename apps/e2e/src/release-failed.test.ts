import assert from "node:assert/strict";
import { test } from "node:test";
import {
  back,
  before,
  failed,
  key,
  marked,
  markFailed,
  moved,
  release,
  rolling,
  service,
  serviceReplaced,
  sha,
  started,
  steady,
  uploading,
} from "./release-harness.ts";

test("a deployment that fails moves live back to the image the service went back to, tags the new image v2-failed-<key>, and fails", () => {
  const { status, stdout, calls, tags } = release({
    tags: before,
    services: [steady, steady, rolling, failed, back],
    update: started,
  });
  assert.equal(status, 1);
  assert.deepEqual(calls, [
    ...moved,
    "describe-services",
    "describe-services",
    "describe-services",
    "batch-get-image imageDigest=sha256:old",
    "put-image live sha256:old",
    ...markFailed,
  ]);
  assert.deepEqual(tags, marked);
  assert.match(
    stdout,
    new RegExp(
      `^::error::the new task failed its health check; the service is going back to sha256:old\nlive names sha256:old again\ntagged sha256:new v2-failed-${key}\n$`,
      "m",
    ),
  );
});

test("a deployment that cannot start moves live back, leaves the image untagged as failed, and fails", () => {
  const { status, stdout, calls, tags } = release({
    tags: before,
    services: [steady],
    update: "!AccessDeniedException",
  });
  assert.equal(status, 1);
  assert.deepEqual(calls, [
    ...moved,
    "batch-get-image imageDigest=sha256:old",
    "put-image live sha256:old",
  ]);
  assert.deepEqual(tags, before);
  assert.match(stdout, /::error::could not start a deployment/);
});

test("a later release with the same image inputs moves nothing, starts no deployment and warns, and other inputs still deploy", () => {
  const first = release({
    tags: before,
    services: [steady, steady, rolling, failed, back],
    update: started,
  });
  assert.equal(first.status, 1);
  const again = release({ tags: first.tags, services: [steady] });
  assert.equal(again.status, 0);
  assert.deepEqual(again.calls, [...moved.slice(0, 3), ...uploading]);
  assert.deepEqual(again.tags, marked);
  assert.match(
    again.stdout,
    new RegExp(
      `^::warning::the server image for these inputs failed before and is not deployed: sha256:new is tagged v2-failed-${key}\\.`,
      "m",
    ),
  );
  assert.match(
    again.stdout,
    /then re-run the newest release run, the one for production's tip, or promote a later commit\.$/m,
  );

  const other = "c".repeat(64);
  const earlier = {
    [`v2-inputs-${other}`]: "sha256:bad",
    [`v2-failed-${other}`]: "sha256:bad",
    ...before,
  };
  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const next = release({
    tags: earlier,
    services: [steady, steady, rolling, done],
    update: started,
  });
  assert.equal(next.status, 0);
  assert.deepEqual(next.calls, [...moved, "describe-services", "describe-services", ...uploading]);
  assert.deepEqual(next.tags, { ...earlier, live: "sha256:new" });
});

test("a v2-failed-<key> tag that is already there counts only when it names the image that failed", () => {
  const rolledBack = {
    tags: before,
    services: [steady, steady, rolling, failed, back],
    update: started,
  };
  const same = release({ ...rolledBack, lost: { [`v2-failed-${key}`]: "sha256:new" } });
  assert.equal(same.status, 1);
  assert.deepEqual(same.calls.slice(-3), [
    ...markFailed,
    `batch-get-image imageTag=v2-failed-${key}`,
  ]);
  assert.deepEqual(same.tags, marked);
  assert.match(same.stdout, new RegExp(`^tagged sha256:new v2-failed-${key}$`, "m"));

  const another = release({ ...rolledBack, lost: { [`v2-failed-${key}`]: "sha256:old" } });
  assert.equal(another.status, 1);
  assert.deepEqual(another.calls.slice(-3), [
    ...markFailed,
    `batch-get-image imageTag=v2-failed-${key}`,
  ]);
  assert.deepEqual(another.tags, { ...before, [`v2-failed-${key}`]: "sha256:old" });
  assert.match(another.stdout, /::error::the new task failed its health check/);
  assert.doesNotMatch(another.stdout, new RegExp(`v2-failed-${key}`));
});

test("a release that stops after live moved puts live back, so the next release with the same inputs deploys", () => {
  const stopped = release({
    tags: before,
    services: [steady, steady, "!ThrottlingException"],
    update: started,
  });
  assert.notEqual(stopped.status, 0);
  assert.deepEqual(stopped.tags, before);
  assert.match(
    stopped.stdout,
    /::error::the release stopped before the service was confirmed to run sha256:new\nmoving live back to sha256:old\nlive names sha256:old again\n/,
  );

  const done = service(["ecs-svc/2", "PRIMARY", "COMPLETED"]);
  const again = release({
    tags: stopped.tags,
    services: [steady, steady, rolling, done],
    update: started,
  });
  assert.equal(again.status, 0);
  assert.ok(again.calls.includes("update-service"));
  assert.deepEqual(again.tags, { ...before, live: "sha256:new" });
});

test("a deployment that does not finish in time puts live back and tags nothing failed", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, rolling],
    update: started,
    expire: true,
  });
  assert.equal(status, 1);
  assert.match(stdout, /::error::the deployment did not finish in time/);
  assert.deepEqual(tags, before);
});

test("a deployment that left the list puts live back and tags nothing failed", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, serviceReplaced],
    update: started,
  });
  assert.equal(status, 1);
  assert.match(
    stdout,
    /::error::the deployment left the service's list before it finished; live goes back to sha256:old, and the next release/,
  );
  assert.deepEqual(tags, before);
});

test("a rollback that does not settle in time puts live back and tags nothing failed", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, failed, failed],
    update: started,
    expire: true,
  });
  assert.equal(status, 1);
  assert.match(stdout, /::error::the service did not settle in time/);
  assert.doesNotMatch(stdout, new RegExp(`v2-failed-${key}`));
  assert.deepEqual(tags, before);
});

test("a service that does not settle in time before live moves changes nothing", () => {
  const { status, stdout, calls, tags } = release({
    tags: before,
    services: [rolling],
    expire: true,
  });
  assert.equal(status, 1);
  assert.match(stdout, /::error::the service did not settle in time/);
  assert.ok(!calls.includes("put-image live sha256:new"));
  assert.ok(!calls.includes("update-service"));
  assert.deepEqual(tags, before);
});

test("a release that is stopped by SIGTERM while it waits puts live back and exits 143", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, rolling],
    update: started,
    signal: "TERM",
  });
  assert.equal(status, 143);
  assert.deepEqual(tags, before);
  assert.match(stdout, /::error::the release stopped before the service was confirmed to run/);
});

test("a release that gets SIGINT while it waits, which the shell alone gets first, puts live back and exits 130 before GitHub's SIGTERM", () => {
  const { status, tags, sinceSignal } = release({
    tags: before,
    services: [steady, steady, rolling],
    update: started,
    signal: "INT",
  });
  assert.ok(
    sinceSignal !== undefined && sinceSignal < 7500,
    `exited ${sinceSignal} ms after SIGINT`,
  );
  assert.equal(status, 130);
  assert.deepEqual(tags, before);
});

test("a release that gets SIGINT while it waits to settle exits before GitHub's SIGTERM and never moves live or starts a deployment", () => {
  const { status, calls, tags, sinceSignal } = release({
    tags: before,
    services: [rolling],
    signal: "INT",
  });
  assert.ok(
    sinceSignal !== undefined && sinceSignal < 7500,
    `exited ${sinceSignal} ms after SIGINT`,
  );
  assert.equal(status, 130);
  assert.ok(!calls.includes("put-image live sha256:new"));
  assert.ok(!calls.includes("update-service"));
  assert.deepEqual(tags, before);
});

test("a release whose restore fails says live still names the new image and does not claim otherwise", () => {
  const { status, stdout, tags } = release({
    tags: before,
    services: [steady, steady, "!ThrottlingException"],
    update: started,
    failPut: "put-image live sha256:old",
  });
  assert.notEqual(status, 0);
  assert.equal(tags.live, "sha256:new");
  assert.match(
    stdout,
    /^::error::could not move live back to sha256:old: it still names sha256:new, so a release with these inputs ends without deploying until live moves\. Move it back as docs\/runbooks\/release-failures\.md says, then re-run the newest release run, the one for production's tip\.$/m,
  );
  assert.doesNotMatch(stdout, /live names sha256:old again/);
});

test("an image whose commit tag is there but whose inputs tag is not is tagged without a docker load", () => {
  const missing = { services: [], failures: [{ reason: "MISSING" }] };
  const { status, calls, tags } = release({
    tags: { [`v2-${sha}`]: "sha256:new" },
    services: [missing],
  });
  assert.equal(status, 0);
  assert.ok(!calls.some((call) => call.startsWith("docker")));
  assert.deepEqual(tags, {
    [`v2-${sha}`]: "sha256:new",
    [`v2-inputs-${key}`]: "sha256:new",
    live: "sha256:new",
  });
});

test("an inputs tag that already names another image fails the release", () => {
  const { status, calls, tags } = release({
    tags: { [`v2-${sha}`]: "sha256:new", other: "sha256:other" },
    lost: { [`v2-inputs-${key}`]: "sha256:other" },
  });
  assert.equal(status, 1);
  assert.ok(!calls.includes("describe-services"));
  assert.ok(!("live" in tags));
});
