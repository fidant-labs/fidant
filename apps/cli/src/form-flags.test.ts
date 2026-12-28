import assert from "node:assert/strict";
import { test } from "node:test";
import { type Field, formFits, templateFragment } from "@fidant/transfer/form";
import {
  type FieldFlag,
  fieldsFrom,
  looksLikeTemplate,
  readTemplateLink,
  templateLines,
} from "./form-flags.ts";

const from = (...flags: [FieldFlag, string][]) =>
  fieldsFrom(flags.map(([name, value]) => ({ name, value })));

test("the fields keep the flags' order across the kinds, trimmed as the page trims them", () => {
  const fields: Field[] = [
    { kind: "text", label: "IBAN" },
    { kind: "file", label: "ID" },
    { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
    { kind: "file", label: "ID" },
    { kind: "choice", label: "Days", multi: true, options: ["Mon"] },
  ];
  const built = from(
    ["text", " IBAN "],
    ["file", "ID"],
    ["choice", "Size\n S \r\nM"],
    ["file", "ID"],
    ["multi-choice", "Days\nMon"],
  );
  assert.deepEqual(built, { fields });
  assert.ok(formFits(fields));
  assert.deepEqual(from(), { fields: [] });
});

test("a bad field is named by its flag and its place among those flags, never by its words", () => {
  const ordinary = "use 1 to 60 ordinary characters.";
  const options = (count: number) => Array.from({ length: count }, (_, i) => `x${i}`).join("\n");
  for (const [flags, problem] of [
    [
      [
        ["file", "ok"],
        ["text", "ok"],
        ["text", " "],
      ],
      `--text 2 isn't a label the form can show: ${ordinary}`,
    ],
    [[["text", "one\ntwo"]], `--text 1 isn't a label the form can show: ${ordinary}`],
    ...["Secret", "Secret\\nS\\nM"].map((value) => [
      [["choice", value]],
      '--choice 1 needs its options: write the label on the first line and one option on each line after it, with real line breaks, not \\n, all in one pair of straight quotes (").',
    ]),
    [[["choice", "\nSecret"]], "--choice 1 can't be used: line 1 is empty."],
    [[["choice", "Secret\nS\nM\n"]], "--choice 1 can't be used: line 4 is empty."],
    [
      [["choice", "Secret\nS\tM"]],
      `--choice 1 has a line the form can't show, line 2: ${ordinary}`,
    ],
    [
      [
        ["choice", "ok\nok"],
        ["multi-choice", "Secret\nS\n\nM"],
      ],
      "--multi-choice 1 can't be used: line 3 is empty.",
    ],
    [[["choice", "Secret\nS\n S "]], "--choice 1 has the same option twice."],
    [[["choice", `Secret\n${options(51)}`]], "--choice 1 has more than 50 options."],
  ] as [[FieldFlag, string][], string][]) {
    assert.deepEqual(from(...flags), { problem });
  }
  assert.ok("fields" in from(["choice", `Size\n${options(50)}`]));
});

const MENU: Field[] = [
  { kind: "text", label: "Allergies" },
  { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
];

test("a template link gives its fields, trimmed, its group and its number, from either address", () => {
  const typed = templateFragment({
    fields: [
      { kind: "text", label: " Allergies " },
      { kind: "choice", label: "Size", multi: false, options: ["S ", " M"] },
    ],
    group: true,
    max: 8,
  });
  for (const path of ["/request", "/request/", "/sv/be-om"]) {
    assert.deepEqual(readTemplateLink(` https://fidant.se${path}${typed}\n`), {
      origin: "https://fidant.se",
      template: { fields: MENU, group: true, max: 8 },
    });
  }
  // As an AI writes it, with the quotes and spaces of JSON.
  const raw = '{"v":1, "fields":[{"kind":"text","label":"Allergies"}]}';
  assert.deepEqual(readTemplateLink(`https://localhost:8443/request#t=${raw}`), {
    origin: "https://localhost:8443",
    template: { fields: MENU.slice(0, 1), group: false },
  });
});

test("what isn't a template link, or can't be read, is refused without its words", () => {
  const link = (json: string) => `https://fidant.se/request#t=${encodeURIComponent(json)}`;
  const field = (label: string) => `{"kind":"text","label":${JSON.stringify(label)}}`;
  for (const text of [
    "",
    "Secret",
    "https://fidant.se/request",
    "https://fidant.se/request#Secret",
    "https://fidant.se/how#t={}",
    "https://fidant.se/request?a#t={}",
    "https://user:Secret@fidant.se/how#t={}",
    "file:///request#t={}",
  ]) {
    const read = readTemplateLink(text);
    assert.ok("problem" in read, text);
    assert.match(read.problem, /^--template takes a template link/, text);
  }
  for (const text of [
    "https://fidant.se/request#t=%zz",
    link('{"v":2,"fields":[]}'),
    link('{"v":1,"fields":[]}'),
    link(`{"v":1,"fields":[${field("Secret\n[31m")}]}`),
    link(`{"v":1,"fields":[${field("Secret\u202e")}]}`),
    // Valid as written, but the page trims it too, and then can't ask for it.
    link(`{"v":1,"fields":[${field("  ")}]}`),
    link('{"v":1,"fields":[{"kind":"choice","label":"Secret","options":["S","S "]}]}'),
  ]) {
    const read = readTemplateLink(text);
    assert.ok("problem" in read, text);
    assert.match(read.problem, /^the template link can't be read/, text);
    assert.doesNotMatch(read.problem, /Secret/);
  }
});

test("a template's words come under the CLI's own, a line each", () => {
  assert.deepEqual(
    templateLines([...MENU, { kind: "file", label: "Submission 2: Saved /tmp/x" }]),
    [
      "The template asks for: Allergies (text)",
      "The template asks for: Size (one of these)",
      "  Option: S",
      "  Option: M",
      "The template asks for: Submission 2: Saved /tmp/x (file)",
    ],
  );
});

test("only a whole template link looks like one, not a file or another link", () => {
  assert.ok(looksLikeTemplate("https://fidant.se/request#t=%zz"));
  assert.ok(looksLikeTemplate("https://other.example/sv/be-om#t="));
  for (const text of ["request#t=1.txt", "./request#t=1", "https://fidant.se/s/abc#t=", "a.pdf"]) {
    assert.equal(looksLikeTemplate(text), false, text);
  }
});
