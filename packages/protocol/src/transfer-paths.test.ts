import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { LOG_EVENTS } from "./server-log.ts";

// "Every path and its traces" in docs/how-fidant-works/ is the audit baseline for every transfer
// path. These checks make a new signaling message, log event or log field, or a moved file, fail
// until the doc follows.
const root = new URL("../../../", import.meta.url);
const traces = new URL("docs/how-fidant-works/every-path-and-its-traces/", root);
const source = readFileSync(new URL("signaling.ts", import.meta.url), "utf8");
const logSource = readFileSync(new URL("server-log.ts", import.meta.url), "utf8");

/** Whether `text` has a table row that starts with `name` in backticks. */
function hasRow(text: string, name: string): boolean {
  return new RegExp(`^\\| \`${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\` +\\|`, "m").test(text);
}

test("the doc has a table row for every signaling message type", () => {
  const messages = readFileSync(new URL("every-signaling-message.md", traces), "utf8");
  const types = new Set([...source.matchAll(/\bt: "([a-z-]+)"/g)].map((m) => m[1] as string));
  assert.ok(types.size > 10);
  for (const t of types) {
    assert.ok(hasRow(messages, t), `the messages table has no row for \`${t}\``);
  }
});

test("the doc has a table row for every log event and lists every log field", () => {
  const log = readFileSync(new URL("every-server-log-line.md", traces), "utf8");
  const fields = [
    ...(logSource.match(/export type LogFields = \{([^}]*)\}/)?.[1] ?? "").matchAll(/(\w+)\??:/g),
  ].map((m) => m[1] as string);
  assert.ok(fields.length > 3);
  for (const e of LOG_EVENTS) {
    assert.ok(hasRow(log, e), `the log table has no row for \`${e}\``);
  }
  const line = log.split("\n").find((l) => l.startsWith("Fields:")) ?? "";
  assert.ok(line, "the log section has no Fields: line");
  for (const f of fields) {
    assert.ok(line.includes(`\`${f}\``), `the Fields: line doesn't name \`${f}\``);
  }
});

test("every file the doc names exists", () => {
  const docs = globSync("docs/how-fidant-works{.md,/**/*.md}", { cwd: root });
  assert.ok(docs.length > 10);
  let named = 0;
  for (const doc of docs) {
    const text = readFileSync(new URL(doc, root), "utf8");
    for (const [, path] of text.matchAll(
      /`((?:apps|packages|docs|\.github|\.claude)\/[^`\s]+\.\w+)`/g,
    )) {
      named++;
      assert.ok(existsSync(new URL(path as string, root)), `${doc} names ${path}`);
    }
  }
  assert.ok(named > 100);
});
