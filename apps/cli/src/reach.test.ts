import assert from "node:assert/strict";
import { test } from "node:test";
import { errorCode, reachProblem } from "./reach.ts";

test("an untrusted local certificate names the fix", () => {
  assert.match(
    reachProblem("https://localhost:8450", "DEPTH_ZERO_SELF_SIGNED_CERT"),
    /NODE_EXTRA_CA_CERTS=\.certs\/cert\.pem/,
  );
  assert.doesNotMatch(
    reachProblem("https://fidant.se", "DEPTH_ZERO_SELF_SIGNED_CERT"),
    /NODE_EXTRA_CA_CERTS/,
  );
});

test("a refused or unknown host says so", () => {
  assert.match(reachProblem("https://localhost:8450", "ECONNREFUSED"), /pnpm start/);
  assert.doesNotMatch(reachProblem("https://fidant.se", "ECONNREFUSED"), /pnpm start/);
  assert.match(reachProblem("https://nowhere.test", "ENOTFOUND"), /Can't find nowhere\.test/);
  assert.match(reachProblem("https://fidant.se", undefined), /Can't reach https:\/\/fidant\.se\./);
});

test("the error code comes from the cause, or is a timeout", () => {
  assert.equal(
    errorCode(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })),
    "ECONNREFUSED",
  );
  assert.equal(errorCode(new DOMException("timed out", "TimeoutError")), "timeout");
  assert.equal(errorCode(new TypeError("fetch failed")), undefined);
});
