// docs/decisions/0032-slack-and-mattermost-commands.md, "Mattermost".

import { decodeBase64url } from "@fidant/transfer/base64url";
import { parseRecipientLocation } from "@fidant/transfer/link";
import type { Lang } from "../i18n/language.ts";
import { SKEW_MS, TARGET_LIFE_MS } from "./slack-target.ts";

/** A Mattermost server's plugin page to open, with the token it binds to one conversation, until when (ms since 1970). */
export type MattermostTarget = {
  service: "mattermost";
  site: string;
  /** The site's host, port included, as the post button shows it. */
  host: string;
  token: string;
  channel: string;
  until: number;
};

const TOKEN = /^[A-Z2-7]{26}$/;
const CHANNEL = /^[a-z0-9_-]{0,64}$/;

/** The target in a `#chat.m1.<payload>` marker, or undefined unless it opens an `https:` site, is under 30 minutes old and names a channel. Nothing signs it: the button shows its host. */
export function mattermostTarget(marker: string, now: number): MattermostTarget | undefined {
  const [chat, version, payload = "", ...rest] = marker.split(".");
  if (chat !== "#chat" || version !== "m1" || rest.length > 0) {
    return undefined;
  }
  const bytes = decodeBase64url(payload);
  if (!bytes) {
    return undefined;
  }
  let fields: unknown;
  try {
    fields = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (!Array.isArray(fields) || fields.length !== 4) {
    return undefined;
  }
  const [site, token, seconds, channel] = fields as unknown[];
  if (
    typeof site !== "string" ||
    typeof token !== "string" ||
    !TOKEN.test(token) ||
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds) ||
    typeof channel !== "string" ||
    !CHANNEL.test(channel) ||
    // A direct or group message has no name to show, so the page offers copying only.
    channel === "" ||
    !URL.canParse(site)
  ) {
    return undefined;
  }
  const url = new URL(site);
  if (url.protocol !== "https:" || site !== `${url.origin}${url.pathname}`.replace(/\/$/, "")) {
    return undefined;
  }
  const made = seconds * 1000;
  if (made > now + SKEW_MS || now - made >= TARGET_LIFE_MS) {
    return undefined;
  }
  return {
    service: "mattermost",
    site,
    host: url.host,
    token,
    channel,
    until: made + TARGET_LIFE_MS,
  };
}

/** The plugin page that posts `link` with its line in `lang`, or undefined for a link that isn't a plain Fidant link. */
export function mattermostPostUrl(
  target: MattermostTarget,
  lang: Lang,
  link: string,
): string | undefined {
  const parsed = URL.canParse(link) ? parseRecipientLocation(new URL(link)) : undefined;
  if (!parsed || parsed.mark !== undefined) {
    return undefined;
  }
  return `${target.site}/plugins/se.fidant/post#${target.token}.${lang}.${parsed.linkId}.${parsed.secret}`;
}
