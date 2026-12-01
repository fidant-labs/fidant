import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { E2E_TARGET_KEY } from "../../web/src/lib/slack-keys.ts";
import { testTargetKey } from "./stack/slack.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

test("the stack signs targets with the key whose public half an e2e build trusts", () => {
  const key = createPrivateKey({
    key: Buffer.from(testTargetKey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  assert.equal(createPublicKey(key).export({ format: "jwk" }).x, E2E_TARGET_KEY);
});

test("no production build sets FIDANT_E2E_SLACK_KEY", () => {
  for (const path of [
    ".github/workflows/release.yml",
    ".github/workflows/release-jobs.yml",
    ".github/workflows/promote.yml",
    ".github/workflows/deploy-infra.yml",
    "apps/infra/box/user-data.sh",
    "apps/server/Dockerfile",
    "apps/server/entrypoint.sh",
  ]) {
    assert.doesNotMatch(read(path), /FIDANT_E2E_SLACK_KEY/, path);
  }
  for (const path of ["package.json", "apps/web/package.json"]) {
    const { scripts } = JSON.parse(read(path)) as { scripts: Record<string, string> };
    for (const name of ["build", "start"]) {
      assert.doesNotMatch(scripts[name] ?? "", /FIDANT_E2E_SLACK_KEY/, `${path} ${name}`);
    }
  }
});
