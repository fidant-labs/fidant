import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Service } from "./service.ts";

/** Slack's two secrets for the server, made for this run, as files whose paths it hands on. */
export const slack: Service = {
  name: "slack",
  start: async () => {
    const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-slack-"));
    const signingFile = join(dir, "signing-secret");
    const keyFile = join(dir, "target-key");
    await writeFile(signingFile, `${randomBytes(16).toString("hex")}\n`, { mode: 0o600 });
    const { privateKey } = generateKeyPairSync("ed25519");
    const der = privateKey.export({ type: "pkcs8", format: "der" });
    await writeFile(keyFile, `${der.toString("base64")}\n`, { mode: 0o600 });
    return {
      name: "slack",
      env: { SLACK_SIGNING_SECRET_FILE: signingFile, SLACK_TARGET_KEY_FILE: keyFile },
      stop: () => rm(dir, { recursive: true, force: true }),
    };
  },
};
