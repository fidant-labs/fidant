import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReach, reachProblem } from "./reach.ts";

const failing = (code: string) =>
  (async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code } });
  }) as unknown as typeof fetch;

test("a reachable origin has no problem", async () => {
  const ok = (async () => new Response(null)) as unknown as typeof fetch;
  assert.equal(await checkReach("https://fidant.se", ok), undefined);
});

test("an untrusted local certificate names the fix", async () => {
  const problem = await checkReach(
    "https://localhost:8450",
    failing("DEPTH_ZERO_SELF_SIGNED_CERT"),
  );
  assert.match(problem ?? "", /NODE_EXTRA_CA_CERTS=\.certs\/cert\.pem/);
});

test("a refused or unknown host says so", () => {
  assert.match(reachProblem("https://localhost:8450", "ECONNREFUSED"), /pnpm start/);
  assert.doesNotMatch(reachProblem("https://fidant.se", "ECONNREFUSED"), /pnpm start/);
  assert.match(reachProblem("https://nowhere.test", "ENOTFOUND"), /Can't find nowhere\.test/);
  assert.match(reachProblem("https://fidant.se", undefined), /Can't reach https:\/\/fidant\.se\./);
});
