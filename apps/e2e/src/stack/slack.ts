import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Service } from "./service.ts";

/** A test key: only a web build with FIDANT_E2E_SLACK_KEY=1 trusts its public half (apps/web/src/lib/slack-keys.ts). */
export const testTargetKey = "MC4CAQAwBQYDK2VwBCIEIH4ydBEYKqIXQeovVC162bk9SewVAg2QAGUAeK/3n1m3"; // gitleaks:allow

/** Slack's two secrets for the server as files whose paths it hands on: a signing secret made for this run, and the test target key. */
export const slack: Service = {
  name: "slack",
  start: async () => {
    const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-slack-"));
    const signingFile = join(dir, "signing-secret");
    const keyFile = join(dir, "target-key");
    await writeFile(signingFile, `${randomBytes(16).toString("hex")}\n`, { mode: 0o600 });
    await writeFile(keyFile, `${testTargetKey}\n`, { mode: 0o600 });
    return {
      name: "slack",
      env: { SLACK_SIGNING_SECRET_FILE: signingFile, SLACK_TARGET_KEY_FILE: keyFile },
      stop: () => rm(dir, { recursive: true, force: true }),
    };
  },
};
