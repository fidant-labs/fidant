import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SLACK_CLIENT_ID, SLACK_REDIRECT_URI } from "@fidant/protocol";
import type { Service } from "./service.ts";

/** A test key: only a web build with FIDANT_E2E_SLACK_KEY=1 trusts its public half (apps/web/src/lib/slack-keys.ts). */
export const testTargetKey = "MC4CAQAwBQYDK2VwBCIEIH4ydBEYKqIXQeovVC162bk9SewVAg2QAGUAeK/3n1m3"; // gitleaks:allow

/** The only code the stub's oauth.v2.access takes. */
export const stubInstallCode = "x";
/** What the stub answers in place of a workspace's token; nothing may keep or log it. */
export const stubInstallToken = "stub-install-token-from-the-e2e-stack";

/**
 * Slack's three secrets for the server as files whose paths it hands on: a signing secret and a
 * client secret made for this run, and the test target key. Also a stub of Slack's oauth.v2.access
 * on loopback, which only the server calls (SLACK_API_ORIGIN), so it has no `url`.
 */
export const slack: Service = {
  name: "slack",
  start: async () => {
    const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-slack-"));
    const signingFile = join(dir, "signing-secret");
    const keyFile = join(dir, "target-key");
    const clientFile = join(dir, "client-secret");
    await writeFile(signingFile, `${randomBytes(16).toString("hex")}\n`, { mode: 0o600 });
    await writeFile(keyFile, `${testTargetKey}\n`, { mode: 0o600 });
    const clientSecret = randomBytes(16).toString("hex");
    await writeFile(clientFile, `${clientSecret}\n`, { mode: 0o600 });
    const auth = `Basic ${Buffer.from(`${SLACK_CLIENT_ID}:${clientSecret}`).toString("base64")}`;
    const stub = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const form = new URLSearchParams(body);
        const ok =
          req.method === "POST" &&
          req.url === "/api/oauth.v2.access" &&
          req.headers.authorization === auth &&
          form.get("code") === stubInstallCode &&
          form.get("redirect_uri") === SLACK_REDIRECT_URI;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(ok ? { ok, access_token: stubInstallToken } : { ok }));
      });
    });
    await new Promise<void>((done) => stub.listen(0, "127.0.0.1", done));
    const { port } = stub.address() as AddressInfo;
    return {
      name: "slack",
      env: {
        SLACK_SIGNING_SECRET_FILE: signingFile,
        SLACK_TARGET_KEY_FILE: keyFile,
        SLACK_CLIENT_SECRET_FILE: clientFile,
        SLACK_API_ORIGIN: `http://127.0.0.1:${port}`,
      },
      stop: async () => {
        stub.closeAllConnections();
        await new Promise((done) => stub.close(done));
        await rm(dir, { recursive: true, force: true });
      },
    };
  },
};
