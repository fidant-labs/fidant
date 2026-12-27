import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CODE_RESULTS,
  CONNECTION_PATHS,
  ERROR_CODES,
  type LogEvent,
  type LogFields,
  REFUSED_REASONS,
  UPGRADE_REJECT_REASONS,
} from "@fidant/protocol";
import {
  relayCertDays,
  relayKeyReturns,
  signalConnectionsWarning,
  signalFull,
} from "../../../infra/src/config.ts";
import { LIMITS } from "../../../server/src/signaling.ts";
import { canaryKey, SeededRandom } from "./canary.ts";
import {
  checkServerLog,
  formatLogViolation,
  type LogRule,
  serverLogAllowlist,
} from "./server-log.ts";

const random = SeededRandom.fromLabel("server log test");

/** The rules each line breaks, in order. */
function rules(...lines: string[]): LogRule[] {
  return checkServerLog(lines, serverLogAllowlist).map((violation) => violation.rule);
}

const line = (fields: Record<string, unknown>) => JSON.stringify(fields);

test("passes the lines the server writes", () => {
  const lines = [
    line({ event: "listening", port: 8443 }),
    line({ event: "upgrade-rejected", reason: "origin" }),
    line({ event: "rate-limited" }),
    line({ event: "host", links: 3 }),
    line({ event: "joined", link: "aZ09_-" }),
    line({ event: "refused", link: "abcdef", reason: "busy" }),
    line({ event: "relay", link: "abcdef", bytes: 0 }),
    line({ event: "error", code: "not-on-link" }),
    line({ event: "path", path: "relay" }),
    line({ event: "email", link: "abcdef" }),
    line({ event: "email", link: "abcdef", reason: "limit" }),
    line({ event: "relay-key", relay: "sto", keySha256: "0f".repeat(32) }),
    line({ event: "relay-key", relay: "sto", keySha256: "0f".repeat(32), returned: true }),
    line({ event: "relay-cert", relay: "sto", daysLeft: 13 }),
    "",
    "   ",
  ];
  assert.deepEqual(checkServerLog(lines, serverLogAllowlist), []);
});

test("passes every reason, code and path that @fidant/protocol defines", () => {
  const lines = [
    ...[...REFUSED_REASONS, ...UPGRADE_REJECT_REASONS, ...CODE_RESULTS]
      .filter((reason) => reason !== "turn")
      .map((reason) => line({ event: "refused", reason })),
    ...ERROR_CODES.map((code) => line({ event: "error", code })),
    ...CONNECTION_PATHS.map((path) => line({ event: "path", path })),
  ];
  assert.deepEqual(checkServerLog(lines, serverLogAllowlist), []);
});

test("fails text that is not JSON", () => {
  assert.deepEqual(rules("listening on https://localhost:8443"), ["json"]);
  assert.deepEqual(rules(`${line({ event: "host" })} trailing`), ["json"]);
});

test("fails JSON that is not one object", () => {
  assert.deepEqual(rules("[]", '"listening"', "42", "null"), [
    "object",
    "object",
    "object",
    "object",
  ]);
});

test("fails an unknown key", () => {
  assert.deepEqual(rules(line({ event: "host", name: "report.pdf" })), ["key"]);
});

test("fails a missing or unknown event", () => {
  assert.deepEqual(rules(line({ link: "abcdef" }), line({ event: "upload" })), ["event", "event"]);
  assert.deepEqual(rules(line({ event: 1 })), ["event"]);
});

test("fails a link that is not a 6-character prefix", () => {
  assert.deepEqual(rules(line({ event: "joined", link: "abcdefg" })), ["link"]);
  assert.deepEqual(rules(line({ event: "joined", link: "abc.ef" })), ["link"]);
  assert.deepEqual(rules(line({ event: "joined", link: 123456 })), ["link"]);
});

test("catches a key in the link field", () => {
  const key = canaryKey(random.fork("key"));
  assert.deepEqual(rules(line({ event: "joined", link: key.text })), ["link"]);
});

test("fails counts that are not non-negative integers", () => {
  assert.deepEqual(
    rules(
      line({ event: "host", links: -1 }),
      line({ event: "relay", bytes: 1.5 }),
      line({ event: "relay", bytes: "100" }),
      line({ event: "listening", port: 2 ** 60 }),
    ),
    ["links", "bytes", "bytes", "port"],
  );
});

test("fails an unknown reason or code", () => {
  assert.deepEqual(rules(line({ event: "refused", reason: "gone" })), ["reason"]);
  // The relay choice is never logged (decision 0036).
  assert.deepEqual(rules(line({ event: "refused", reason: "turn" })), ["reason"]);
  assert.deepEqual(rules(line({ event: "error", code: "oops" })), ["code"]);
  assert.deepEqual(rules(line({ event: "error", code: null })), ["code"]);
});

test("fails an unknown path", () => {
  assert.deepEqual(rules(line({ event: "path", path: "turn" })), ["path"]);
  assert.deepEqual(rules(line({ event: "path", path: "10.0.0.1" })), ["path"]);
  assert.deepEqual(rules(line({ event: "path", path: 1 })), ["path"]);
});

test("fails a relay, a key digest, a return or days left that isn't one", () => {
  const keySha256 = "0f".repeat(32);
  assert.deepEqual(
    rules(
      line({ event: "relay-key", relay: "sto.relay.fidant.se", keySha256 }),
      line({ event: "relay-key", relay: "sto", keySha256: "0F".repeat(32) }),
      line({ event: "joined", link: "abcdef", keySha256 }),
      line({ event: "relay-key", relay: "sto", keySha256, returned: false }),
      line({ event: "joined", link: "abcdef", relay: "sto" }),
      line({ event: "joined", link: "abcdef", returned: true }),
      line({ event: "relay-cert", relay: "sto.relay.fidant.se", daysLeft: 13 }),
      line({ event: "relay-cert", relay: "sto", daysLeft: "13" }),
      line({ event: "relay-key", relay: "sto", keySha256, daysLeft: 13 }),
    ),
    [
      ...["relay", "keySha256", "keySha256", "returned", "relay", "returned"],
      ...["relay", "daysLeft", "daysLeft"],
    ],
  );
});

test("FidantSignal's metric filter names the event and the field of a returned relay key", () => {
  const event: LogEvent = "relay-key";
  const field: keyof LogFields = "returned";
  assert.equal(relayKeyReturns.pattern, `{ ($.event = "${event}") && ($.${field} IS TRUE) }`);
});

test("FidantSignal's metric filter names the event of a relay certificate's days left", () => {
  const event: LogEvent = "relay-cert";
  assert.equal(relayCertDays.pattern, `{ $.event = "${event}" }`);
});

test("FidantSignal's metric filter names the event and the reason of a connection refused because the server is full", () => {
  const event: LogEvent = "upgrade-rejected";
  const reason: (typeof UPGRADE_REJECT_REASONS)[number] = "full";
  assert.equal(signalFull.pattern, `{ ($.event = "${event}") && ($.reason = "${reason}") }`);
});

test("the connection alarm's threshold is 60 % of the server's socket limit, counted on both sides of the load balancer", () => {
  assert.equal(signalConnectionsWarning, 0.6 * LIMITS.sockets * 2);
});

test("reports every broken rule with its line number", () => {
  const violations = checkServerLog(
    [line({ event: "host" }), "", line({ event: "nope", extra: 1 })],
    serverLogAllowlist,
  );
  assert.deepEqual(
    violations.map((v) => [v.line, v.rule]),
    [
      [3, "key"],
      [3, "event"],
    ],
  );
  const [first] = violations;
  assert.ok(first);
  assert.match(formatLogViolation(first, "out.log:3"), /^out\.log:3: key: unknown key "extra": \{/);
});

test("cuts long excerpts", () => {
  const long = `not json ${"x".repeat(500)}`;
  const [violation] = checkServerLog([long], serverLogAllowlist);
  assert.equal(violation?.excerpt, `${long.slice(0, 120)}…`);
});
