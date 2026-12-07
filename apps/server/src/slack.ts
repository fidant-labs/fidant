import { createHmac, createPrivateKey, type KeyObject, sign, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { SLACK_CLIENT_ID, SLACK_REDIRECT_URI, SLACK_USER_ID } from "@fidant/protocol";

export type Slack = { signingSecret: string; targetKey: KeyObject };

export const slackBodyCap = 16 * 1024;

const pages = new Map([
  ["/fidant", { lead: "Share a secret with Fidant:", item: "secret" }],
  ["/fidant-secret", { lead: "Share a secret with Fidant:", item: "secret" }],
  ["/fidant-file", { lead: "Send a file with Fidant:", item: "file" }],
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

/** The app's client secret from its file, or undefined while it is missing, empty or FidantSignal's placeholder. */
export function loadSlackClient(env: Record<string, string | undefined>): string | undefined {
  try {
    const secret = readFileSync(env.SLACK_CLIENT_SECRET_FILE ?? "", "utf8").trim();
    return secret && !secret.startsWith("{") ? secret : undefined;
  } catch {
    return undefined;
  }
}

const installCode = /^[\w.-]{1,255}$/;

/**
 * Finishes an install: trades the code in Slack's redirect for a token with oauth.v2.access and
 * drops the token unread. True only when Slack answers `ok`. Never throws, and keeps nothing.
 */
export async function finishInstall(
  query: URLSearchParams,
  clientSecret: string,
  api: string,
  timeoutMs = 5000,
): Promise<boolean> {
  const codes = query.getAll("code");
  const code = codes[0] ?? "";
  if (query.has("error") || codes.length !== 1 || !installCode.test(code)) {
    return false;
  }
  try {
    const res = await fetch(`${api}/api/oauth.v2.access`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${SLACK_CLIENT_ID}:${clientSecret}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ code, redirect_uri: SLACK_REDIRECT_URI }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return false;
    }
    return ((await res.json()) as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}

/** A lasting contract (0032, "The post target"): version 2 appends the user the post mentions, version 1 has none. */
export function postTarget(
  key: KeyObject,
  fields: readonly string[],
  nowMs: number,
  user?: string,
): string {
  const at = Math.floor(nowMs / 1000);
  const payload = Buffer.from(JSON.stringify(user ? [...fields, at, user] : [...fields, at]));
  const signed = `${user ? 2 : 1}.${payload.toString("base64url")}`;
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
  origin: string,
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
  const fields = ["response_url", "channel_name", "team_domain"].map((f) => form.get(f) ?? "");
  if (page === undefined || fields.some((field) => !field)) {
    return { status: 400 };
  }
  const user = form.get("user_id") ?? "";
  const target = postTarget(
    slack.targetKey,
    fields,
    nowMs,
    SLACK_USER_ID.test(user) ? user : undefined,
  );
  const address = `${origin}/send`;
  // The item and the marker stay in the fragment, which never reaches the CDN or the server (0110 point 3).
  const link = `<${address}#${page.item}&chat.${target}|${address}>`;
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
