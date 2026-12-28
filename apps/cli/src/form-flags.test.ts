import assert from "node:assert/strict";
import { test } from "node:test";
import { type Field, formFits } from "@fidant/transfer/form";
import { type FieldFlag, fieldsFrom } from "./form-flags.ts";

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
      "--choice 1 needs its options: write the label on the first line and one option on each line after it, with real line breaks, not \\n, all in one pair of quotes.",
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
