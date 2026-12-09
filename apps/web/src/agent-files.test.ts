import assert from "node:assert/strict";
import test from "node:test";
import { parseTemplate } from "@fidant/transfer/form";
import { Ajv } from "ajv";
import {
  agentSection,
  TEMPLATE_EXAMPLE,
  TEMPLATE_EXAMPLE_LINK,
  TEMPLATE_SCHEMA,
  templateDoc,
} from "./agent-files.ts";

const validate = new Ajv({ strict: true }).compile(TEMPLATE_SCHEMA);

/** The JSON a template link carries, read as the page reads it. */
function jsonOf(link: string): unknown {
  return JSON.parse(decodeURIComponent(new URL(link).hash.slice(3)));
}

/** The JSON block and the link under "## Example" in the doc. */
function docExample(): { json: string; link: string } {
  const lines = templateDoc().split("## Example")[1]?.split("\n") ?? [];
  const json = lines.find((line) => line.startsWith("{")) ?? "";
  const link = lines.find((line) => line.startsWith("https://")) ?? "";
  return { json, link };
}

test("the doc's example link opens the example form", () => {
  const { link } = docExample();
  assert.equal(link, TEMPLATE_EXAMPLE_LINK);
  assert.deepEqual(parseTemplate(new URL(link).hash), TEMPLATE_EXAMPLE);
});

test("the doc's example JSON, percent-encoded, opens the same form and passes the schema", () => {
  const { json } = docExample();
  assert.deepEqual(parseTemplate(`#t=${encodeURIComponent(json)}`), TEMPLATE_EXAMPLE);
  assert.ok(validate(JSON.parse(json)), JSON.stringify(validate.errors));
  assert.ok(validate(jsonOf(TEMPLATE_EXAMPLE_LINK)), JSON.stringify(validate.errors));
});

test("the doc's raw example, typed into a browser unencoded, opens the same form", () => {
  // A browser percent-encodes spaces and quotes in a typed fragment; the page decodes once.
  const typed = docExample().json.replaceAll(" ", "%20").replaceAll('"', "%22");
  assert.deepEqual(parseTemplate(`#t=${typed}`), TEMPLATE_EXAMPLE);
});

test("the schema refuses what the parser refuses", () => {
  const field = { kind: "text", label: "Name" };
  const choice = { kind: "choice", label: "Pick", options: ["A", "B"] };
  for (const template of [
    { v: 2, fields: [field] },
    { v: 1, fields: [] },
    { v: 1, fields: Array(11).fill(field) },
    { v: 1, fields: [{ kind: "date", label: "When" }] },
    { v: 1, fields: [{ kind: "text", label: "" }] },
    { v: 1, fields: [{ kind: "text", label: "x".repeat(61) }] },
    { v: 1, fields: [{ ...choice, options: [] }] },
    { v: 1, fields: [{ ...choice, options: ["A", "A"] }] },
    { v: 1, fields: [{ ...choice, options: Array.from({ length: 51 }, (_, i) => `${i}`) }] },
    { v: 1, fields: [{ ...choice, multi: "yes" }] },
    { v: 1, fields: [{ kind: "choice", label: "Pick" }] },
  ]) {
    const hash = `#t=${encodeURIComponent(JSON.stringify(template))}`;
    assert.equal(parseTemplate(hash), "invalid", hash);
    assert.equal(validate(template), false, hash);
  }
  for (const template of [
    { v: 1, fields: [field, { kind: "file", label: "Receipt" }, choice] },
    { v: 1, fields: [{ ...choice, multi: true, note: "an unknown key is ignored" }] },
  ]) {
    const hash = `#t=${encodeURIComponent(JSON.stringify(template))}`;
    assert.notEqual(parseTemplate(hash), "invalid", hash);
    assert.ok(validate(template), JSON.stringify(validate.errors));
  }
});

test("the agent section links the template doc and the CLI's pages", () => {
  const section = agentSection();
  for (const url of [
    "https://fidant.se/request-template.txt",
    "https://fidant.se/request",
    "https://fidant.se/send",
    "https://fidant.se/how",
    "https://fidant.se/how/cli",
    "https://fidant.se/apps/cli",
  ]) {
    assert.ok(section.includes(url), url);
  }
  assert.match(section, /--print-links > links\.tsv/);
});
