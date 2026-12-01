import { createHmac, createPrivateKey, type KeyObject, sign, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";

export type Slack = { signingSecret: string; targetKey: KeyObject };

export const slackBodyCap = 16 * 1024;

const pages = new Map([
  ["/fidant", { lead: "Share a secret with Fidant:", path: "/send/secret" }],
  ["/send-secret", { lead: "Share a secret with Fidant:", path: "/send/secret" }],
  ["/send-file", { lead: "Send a file with Fidant:", path: "/send/file" }],
]);

const warning =
  "Never type a secret, a file name or a link after the command: Slack sends it to us.";

export function loadSlack(env: Record<string, string | undefined>): Slack | undefined {
  try {
    const signingSecret = readFileSync(env.SLACK_SIGNING_SECRET_FILE ?? "", "utf8").trim();
    const targetKey = createPrivateKey({
      key: Buffer.from(readFileSync(env.SLACK_TARGET_KEY_FILE ?? "", "utf8").trim(), "base64"),
      format: "der",
      type: "pkcs8",
    });
    // FidantSignal's placeholder is a JSON object, which no signing secret starts like.
    if (!signingSecret || signingSecret.startsWith("{")) {
      return undefined;
    }
    return targetKey.asymmetricKeyType === "ed25519" ? { signingSecret, targetKey } : undefined;
  } catch {
    return undefined;
  }
}

/** A lasting contract: docs/decisions/0032-slack-and-mattermost-commands.md, "The post target". */
export function postTarget(key: KeyObject, fields: readonly string[], nowMs: number): string {
  const payload = Buffer.from(JSON.stringify([...fields, Math.floor(nowMs / 1000)]));
  const signed = `1.${payload.toString("base64url")}`;
  return `${signed}.${sign(null, Buffer.from(signed), key).toString("base64url")}`;
}

function signedBySlack(
  secret: string,
  headers: IncomingHttpHeaders,
  body: Buffer,
  nowMs: number,
): boolean {
  const timestamp = headers["x-slack-request-timestamp"];
  const signature = headers["x-slack-signature"];
  if (
    typeof timestamp !== "string" ||
    typeof signature !== "string" ||
    !/^\d{1,12}$/.test(timestamp) ||
    Math.abs(nowMs / 1000 - Number(timestamp)) > 300
  ) {
    return false;
  }
  const hmac = createHmac("sha256", secret).update(`v0:${timestamp}:`).update(body);
  const expected = Buffer.from(`v0=${hmac.digest("hex")}`);
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function slackAnswer(
  slack: Slack,
  headers: IncomingHttpHeaders,
  body: Buffer,
  origin: string | undefined,
  nowMs: number,
): { status: number; json?: string } {
  if (!signedBySlack(slack.signingSecret, headers, body, nowMs)) {
    return { status: 401 };
  }
  const form = new URLSearchParams(body.toString("utf8"));
  if (form.get("ssl_check") === "1") {
    return { status: 200 };
  }
  const page = pages.get(form.get("command") ?? "");
  if (page === undefined || origin === undefined) {
    return { status: 400 };
  }
  const fields = ["response_url", "channel_name", "team_domain"].map((f) => form.get(f) ?? "");
  const address = `${origin}${page.path}`;
  const link = `<${address}#chat.${postTarget(slack.targetKey, fields, nowMs)}|${address}>`;
  return {
    status: 200,
    json: JSON.stringify({
      response_type: "ephemeral",
      text: `${page.lead}\n${link}\n\n${warning}`,
      unfurl_links: false,
      unfurl_media: false,
    }),
  };
}
