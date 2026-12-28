import assert from "node:assert/strict";
import { test } from "node:test";
import type { Submission } from "../receive/ReceivePage.tsx";
import { answersCsv, csvSeparator } from "./answers-csv.ts";

const text = (label: string, value: string) => ({ label, text: value });
const one = (value: string): Submission[] => [{ from: "", items: [text("Q", value)] }];

/** The rows a spreadsheet reads that splits on `separator`, quotes and doubled quotes included. */
function read(csv: string, separator: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  const put = (char: string) => {
    const row = rows.at(-1) as string[];
    row[row.length - 1] += char;
  };
  for (let i = csv.startsWith("\ufeff") ? 1 : 0; i < csv.length; i++) {
    const char = csv[i] as string;
    if (quoted) {
      if (char !== '"') {
        put(char);
      } else if (csv[i + 1] === '"') {
        put(char);
        i++;
      } else {
        quoted = false;
      }
    } else if (char === '"' && rows.at(-1)?.at(-1) === "") {
      quoted = true;
    } else if (char === separator) {
      rows.at(-1)?.push("");
    } else if (char === "\n") {
      rows.push([""]);
    } else if (char !== "\r") {
      put(char);
    }
  }
  return rows.slice(0, -1);
}

test("a row per submission, the name first, then each field, a file by its name", () => {
  const submissions: Submission[] = [
    {
      from: "Åsa Öberg",
      items: [
        text("Rätt", 'Räksmörgås, "stor"; utan ägg'),
        text("Dagar", "Måndag\nFredag"),
        { label: "Kvitto", name: "kvitto å.pdf", size: 3, blob: new Blob(["pdf"]) },
      ],
    },
    { from: "", items: [text("Rätt", ""), text("Dagar", "Tisdag"), text("Kvitto", "x")] },
  ];
  for (const separator of [",", ";"] as const) {
    const csv = answersCsv(submissions, "Namn (inte verifierat)", separator);
    assert.equal(csv.codePointAt(0), 0xfeff);
    assert.deepEqual(read(csv, separator), [
      ["Namn (inte verifierat)", "Rätt", "Dagar", "Kvitto"],
      ["Åsa Öberg", 'Räksmörgås, "stor"; utan ägg', "Måndag\nFredag", "kvitto å.pdf"],
      ["", "", "Tisdag", "x"],
    ]);
  }
});

test("no cell starts a formula: a name, a label, an answer or a file's name", () => {
  const evil = "=1+1";
  const csv = answersCsv(
    [
      {
        from: evil,
        items: [text(evil, evil), { label: "F", name: evil, size: 1, blob: new Blob([]) }],
      },
    ],
    "Name",
    ",",
  );
  assert.deepEqual(read(csv, ","), [
    ["Name", "'=1+1", "F"],
    ["'=1+1", "'=1+1", "'=1+1"],
  ]);
  for (const start of [
    "=",
    "+",
    "-",
    "@",
    "＝",
    "＋",
    "－",
    "＠",
    "\t",
    "\r",
    "\n",
    " =",
    "\0=",
    "\v=",
    "\u200b=",
    "\u2060=",
    "\ufeff=",
  ]) {
    assert.equal(
      read(answersCsv(one(`${start}x`), "Name", ","), ",")[1]?.[1]?.[0],
      "'",
      JSON.stringify(start),
    );
  }
});

test("nor when a spreadsheet splits on the separator the file doesn't use", () => {
  for (const value of [
    "a;=1+1;b",
    "a,=1+1,b",
    "a\n=1+1\nb",
    "a\t=1+1\tb",
    'a;"=1+1;b',
    "a; =1+1;",
    "\n=1+1\nb",
    "\r=1+1\rb",
    "\t=1+1\tb",
    "a;\u200b=1+1;b",
    "\n\n;\t=1+1",
  ]) {
    for (const written of [",", ";"] as const) {
      const csv = answersCsv(one(value), "Name", written);
      for (const split of [",", ";", "\t"]) {
        for (const cell of read(csv, split).flat()) {
          assert.doesNotMatch(
            cell,
            /^[\s"\u200b]*[=+\-@]/,
            `${JSON.stringify(value)} ${written}${split}`,
          );
        }
      }
    }
  }
});

test("an answer of line breaks alone doesn't hold up the tab that has the keys", () => {
  for (const run of ["\n", "\t", "\n ", " ", "\u200b", ";", '"']) {
    const from = performance.now();
    answersCsv(one(run.repeat(32 * 1024)), "Name", ",");
    assert.ok(performance.now() - from < 200, JSON.stringify(run));
  }
});

test("an ordinary answer goes in as it was typed", () => {
  for (const value of ["Fish", "well-done", "a@b.se", "1 + 1 = 2", "no nuts, please", "'quoted'"]) {
    assert.equal(read(answersCsv(one(value), "Name", ","), ",")[1]?.[1], value);
  }
});

test("a semicolon separates on the Swedish page and where numbers have a decimal comma", () => {
  assert.equal(csvSeparator("en", "1.5"), ",");
  assert.equal(csvSeparator("en", "1,5"), ";");
  assert.equal(csvSeparator("sv", "1.5"), ";");
});
