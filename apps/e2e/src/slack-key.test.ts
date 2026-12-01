import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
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

function assertOnlyScripts(path: string, allowed: string[]) {
  const { scripts = {} } = JSON.parse(read(path)) as { scripts?: Record<string, string> };
  for (const [name, command] of Object.entries(scripts)) {
    assert.equal(/FIDANT_E2E_SLACK_KEY/.test(command), allowed.includes(name), `${path} ${name}`);
  }
}

test("only the nightly workflow and the root e2e script set FIDANT_E2E_SLACK_KEY", () => {
  for (const file of readdirSync(new URL(".github/workflows/", root))) {
    const path = `.github/workflows/${file}`;
    assert.equal(/FIDANT_E2E_SLACK_KEY/.test(read(path)), file === "nightly.yml", path);
  }
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split(
    "\0",
  );
  assert.deepEqual(
    files.filter((path) => /(^|\/)package\.(json5|yaml)$/.test(path)),
    [],
    "pnpm also reads package.json5 and package.yaml, which this test does not scan",
  );
  const manifests = files.filter((path) => /(^|\/)package\.json$/.test(path));
  assert.ok(manifests.includes("package.json") && manifests.includes("apps/web/package.json"));
  for (const path of manifests) {
    assertOnlyScripts(path, path === "package.json" ? ["e2e"] : []);
  }
  for (const path of [
    "apps/infra/box/user-data.sh",
    "apps/server/Dockerfile",
    "apps/server/entrypoint.sh",
  ]) {
    assert.doesNotMatch(read(path), /FIDANT_E2E_SLACK_KEY/, path);
  }
});
