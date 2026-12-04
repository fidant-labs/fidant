// docs/decisions/0032-slack-and-mattermost-commands.md, "The post target" and "The post".

import { SLACK_USER_ID } from "@fidant/protocol";
import { decodeBase64url } from "@fidant/transfer/base64url";

/** Where a valid target posts, until when (ms since 1970), and from version 2 the Slack user its post mentions. */
export type SlackTarget = {
  responseUrl: string;
  channel: string;
  team: string;
  until: number;
  user?: string;
};

/** Slack takes up to five messages within 30 minutes of the command on its `response_url`. */
export const POSTS_PER_TARGET = 5;
export const TARGET_LIFE_MS = 30 * 60_000;
// The sender's clock may run behind the container's; Slack allows its own timestamps five minutes.
export const SKEW_MS = 5 * 60_000;
const ORIGIN = "https://hooks.slack.com";
// Names that tell the sender nothing: Slack's for a direct message, and one reported for some private channels.
const NO_LABEL = new Set(["directmessage", "privategroup"]);

declare const __SLACK_TARGET_KEYS__: readonly string[];

/** The public keys the build trusts (vite.config.ts, lib/slack-keys.ts). */
export function builtTargetKeys(): readonly string[] {
  return __SLACK_TARGET_KEYS__;
}

async function signedByOneOf(
  keys: readonly string[],
  signature: Uint8Array<ArrayBuffer>,
  signed: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  for (const key of keys) {
    const raw = decodeBase64url(key);
    if (raw?.length !== 32) {
      continue;
    }
    try {
      const imported = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, [
        "verify",
      ]);
      if (await crypto.subtle.verify({ name: "Ed25519" }, imported, signature, signed)) {
        return true;
      }
    } catch {
      // A browser without Ed25519 offers copying only.
    }
  }
  return false;
}

/** The target in a `#chat.<target>` marker, or undefined unless one of `keys` signed it, it is under 30 minutes old and it posts to Slack. */
export async function slackTarget(
  marker: string,
  keys: readonly string[],
  now: number,
): Promise<SlackTarget | undefined> {
  const [chat, version, payload = "", sig = "", ...rest] = marker.split(".");
  // Every format the page has accepted stays readable; a later one gets its own version.
  if (chat !== "#chat" || (version !== "1" && version !== "2") || rest.length > 0) {
    return undefined;
  }
  const signature = decodeBase64url(sig);
  const bytes = decodeBase64url(payload);
  if (signature?.length !== 64 || !bytes) {
    return undefined;
  }
  if (!(await signedByOneOf(keys, signature, new TextEncoder().encode(`${version}.${payload}`)))) {
    return undefined;
  }
  let fields: unknown;
  try {
    fields = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (!Array.isArray(fields) || fields.length !== (version === "1" ? 4 : 5)) {
    return undefined;
  }
  const [responseUrl, channel, team, seconds, user] = fields as unknown[];
  if (version === "2" && (typeof user !== "string" || !SLACK_USER_ID.test(user))) {
    return undefined;
  }
  if (
    typeof responseUrl !== "string" ||
    typeof channel !== "string" ||
    typeof team !== "string" ||
    !channel ||
    NO_LABEL.has(channel) ||
    !team ||
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds)
  ) {
    return undefined;
  }
  const made = seconds * 1000;
  if (!responseUrl.startsWith(`${ORIGIN}/`) || !URL.canParse(responseUrl)) {
    return undefined;
  }
  if (made > now + SKEW_MS || now - made >= TARGET_LIFE_MS) {
    return undefined;
  }
  return {
    responseUrl,
    channel,
    team,
    until: made + TARGET_LIFE_MS,
    ...(typeof user === "string" && { user }),
  };
}

/** The post's text: with a user, a line that mentions them and `lead`, such as "shared a secret with Fidant:", comes first. */
export function slackPostText(target: SlackTarget, lead: string, text: string): string {
  return target.user ? `<@${target.user}> ${lead}\n${text}` : text;
}

/** Posts `text` into the target's conversation for everyone in it. True only when Slack answered 200. */
export async function postToSlack(
  target: SlackTarget,
  text: string,
  timeoutMs = 15_000,
): Promise<boolean> {
  try {
    const res = await fetch(target.responseUrl, {
      method: "POST",
      // A JSON content type would need a preflight, which hooks.slack.com answers with a 404.
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({
        response_type: "in_channel",
        replace_original: false,
        unfurl_links: false,
        unfurl_media: false,
        text,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.status === 200;
  } catch {
    return false;
  }
}
