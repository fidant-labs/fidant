import {
  CODE_RESULTS,
  CONNECTION_PATHS,
  ERROR_CODES,
  LOG_EVENTS,
  type LogFields,
  REFUSED_REASONS,
  UPGRADE_REJECT_REASONS,
} from "@fidant/protocol";

/**
 * The values server stdout may carry (0001, "Server stdout"). Every field is an enum value, a
 * 6-character link prefix, a count, a relay's ID, its certificate's days left or the SHA-256 of a relay's certificate key, so no
 * free text can reach the log.
 */
export interface LogAllowlist {
  events: ReadonlySet<string>;
  reasons: ReadonlySet<string>;
  codes: ReadonlySet<string>;
  paths: ReadonlySet<string>;
}

/** The rule a log line breaks. */
export type LogRule =
  | "json"
  | "object"
  | "key"
  | "event"
  | "link"
  | "links"
  | "bytes"
  | "port"
  | "reason"
  | "code"
  | "path"
  | "relay"
  | "keySha256"
  | "returned"
  | "daysLeft";

export interface LogViolation {
  /** 1-based, as editors count. */
  line: number;
  rule: LogRule;
  /** What is wrong, such as `unknown key "name"`. */
  message: string;
  /**
   * The start of the line. Violations are printed in public CI logs, so the excerpt is cut short;
   * any canary in it is a throwaway test value.
   */
  excerpt: string;
}

/**
 * The allowlist for today's server. Events, reasons, codes and paths come from @fidant/protocol, so a
 * new enum value there is allowed here too.
 */
export const serverLogAllowlist: LogAllowlist = {
  events: new Set<string>(LOG_EVENTS),
  // LogReason in @fidant/protocol.
  reasons: new Set<string>([
    // The server never logs a `refused` with `turn` (decision 0036).
    ...REFUSED_REASONS.filter((reason) => reason !== "turn"),
    ...UPGRADE_REJECT_REASONS,
    ...CODE_RESULTS,
    "unverified",
  ]),
  codes: new Set<string>(ERROR_CODES),
  paths: new Set<string>(CONNECTION_PATHS),
};

const excerptLength = 120;
const linkPattern = /^[A-Za-z0-9_-]{6}$/;
const relayPattern = /^[a-z][a-z0-9]{1,15}$/;
const sha256Pattern = /^[0-9a-f]{64}$/;
const counts = ["links", "bytes", "port", "daysLeft"] as const;
const relayEvents: unknown[] = ["relay-key", "relay-cert"];
// Keyed like the /privacy page's field list, so a new LogFields key fails the typecheck here too.
const allowedKeys = new Set(
  Object.keys({
    event: true,
    link: true,
    links: true,
    bytes: true,
    reason: true,
    code: true,
    port: true,
    path: true,
    relay: true,
    keySha256: true,
    returned: true,
    daysLeft: true,
  } satisfies Record<"event" | keyof LogFields, true>),
);

/**
 * Checks server stdout line by line: each non-empty line is one JSON object with only the
 * allowed keys, and each value has the form its field allows.
 * Reports every broken rule; an empty result means the log is clean.
 */
export function checkServerLog(lines: string[], allowlist: LogAllowlist): LogViolation[] {
  const violations: LogViolation[] = [];
  lines.forEach((text, index) => {
    if (text.trim() === "") {
      return;
    }
    const report = (rule: LogRule, message: string) =>
      violations.push({ line: index + 1, rule, message, excerpt: excerpt(text) });
    let entry: unknown;
    try {
      entry = JSON.parse(text);
    } catch {
      report("json", "not JSON");
      return;
    }
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      report("object", "not a JSON object");
      return;
    }
    const fields = entry as Record<string, unknown>;
    for (const key of Object.keys(fields)) {
      if (!allowedKeys.has(key)) {
        report("key", `unknown key ${quote(key)}`);
      }
    }
    const { event, link, reason, code, path, relay, keySha256 } = fields;
    if (typeof event !== "string" || !allowlist.events.has(event)) {
      report("event", event === undefined ? "no event" : `unknown event ${quote(event)}`);
    }
    if ("link" in fields && (typeof link !== "string" || !linkPattern.test(link))) {
      report("link", "link is not a 6-character link prefix");
    }
    for (const key of counts) {
      const value = fields[key];
      if (key in fields && !(Number.isSafeInteger(value) && (value as number) >= 0)) {
        report(key, `${key} is not a non-negative integer`);
      }
    }
    if ("reason" in fields && (typeof reason !== "string" || !allowlist.reasons.has(reason))) {
      report("reason", `unknown reason ${quote(reason)}`);
    }
    if ("code" in fields && (typeof code !== "string" || !allowlist.codes.has(code))) {
      report("code", `unknown code ${quote(code)}`);
    }
    if ("path" in fields && (typeof path !== "string" || !allowlist.paths.has(path))) {
      report("path", `unknown path ${quote(path)}`);
    }
    if (
      "relay" in fields &&
      (!relayEvents.includes(event) || typeof relay !== "string" || !relayPattern.test(relay))
    ) {
      report("relay", "relay is not a relay-key or relay-cert line's relay ID");
    }
    if (
      "keySha256" in fields &&
      (event !== "relay-key" || typeof keySha256 !== "string" || !sha256Pattern.test(keySha256))
    ) {
      report("keySha256", "keySha256 is not a relay-key line's SHA-256 in hex");
    }
    if ("returned" in fields && (event !== "relay-key" || fields.returned !== true)) {
      report("returned", "returned is not a relay-key line's true");
    }
    if ("daysLeft" in fields && event !== "relay-cert") {
      report("daysLeft", "daysLeft is not on a relay-cert line");
    }
  });
  return violations;
}

/** One line per violation, `<location>: <rule>: <message>: <excerpt>`, for test failures and logs. */
export function formatLogViolation(violation: LogViolation, location: string): string {
  return `${location}: ${violation.rule}: ${violation.message}: ${violation.excerpt}`;
}

function excerpt(text: string): string {
  return text.length > excerptLength ? `${text.slice(0, excerptLength)}…` : text;
}

/** A value for a message, cut short like the excerpt. */
function quote(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}
