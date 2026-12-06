// FID-727: the index of decision records in docs/decisions/README.md, built from each
// record's header. Run `node apps/e2e/src/decision-index.ts` to rewrite it;
// decision-index.test.ts fails when it is stale.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

export const root = new URL("../../..", import.meta.url);
export const START = "<!-- decision-index:start -->";
export const END = "<!-- decision-index:end -->";

export type DecisionRecord = {
  number: string;
  file: string;
  title: string;
  status: string;
  linear: string;
  amends: string[];
  supersedes: string[];
};

// A record number, optionally "0055's" or followed by its file name in backticks.
const ITEM = String.raw`\d{4}(?:'s)?(?: \(\x60[^\x60]*\x60\))?`;
const RELATION = new RegExp(
  String.raw`\b(amends|supersedes) (${ITEM}(?:(?:,? and |, )${ITEM})*)`,
  "gi",
);

// Accepted records can't be reworded, so relations the parser can't read are listed here, by the
// amending record. An empty list means the record was checked and amends nothing it can list.
// decision-index.test.ts fails for a record that mentions amending and is in neither place.
export const READ_BY_HAND: Record<string, string[]> = {
  "0028": [], // "Superseded by 0029" is its own status, not a record it supersedes
  "0043": ["0001", "0004", "0006", "0007", "0013", "0041"],
  "0048": ["0040", "0042", "0047"],
  "0055": ["0040", "0042", "0046"],
  "0057": ["0041", "0047", "0052", "0054"],
  "0060": ["0015", "0023", "0043"],
  "0061": ["0041", "0049", "0054", "0057"],
  "0063": ["0041", "0071", "0074", "0084"],
  "0070": ["0057", "0061"],
  "0080": ["0061"],
  "0081": ["0041", "0061", "0069"],
  "0084": [],
  "0093": ["0054", "0057"],
  "0096": ["0070", "0080"],
  "0099": [],
  "0100": [], // amends every earlier record's naming of the CLI, with no list of numbers
};

export function parseRecord(file: string, text: string): DecisionRecord {
  const number = file.slice(0, 4);
  const field = (name: string) =>
    text.match(new RegExp(`^- ${name}: (.*)$`, "m"))?.[1]?.trim() ?? "";
  // ponytail: reads "amends 0040, 0042 and 0047" and "supersedes 0067" from the text before
  // the first section, or else from a line that starts "This record ". A record that names
  // what it amends only deeper in its text is missed; the README says to name it up front.
  const preamble = text.split(/\n## /)[0] ?? "";
  const scan = (part: string) => [...part.matchAll(RELATION)];
  let found = scan(preamble);
  if (found.length === 0) {
    found = scan(
      text
        .split("\n")
        .filter((line) => line.startsWith("This record "))
        .join("\n"),
    );
  }
  const numbers = (verb: string) => [
    ...new Set(
      found
        .filter((m) => m[1]?.toLowerCase() === verb)
        .flatMap((m) => m[2]?.match(/\b\d{4}\b(?!-)/g) ?? [])
        .filter((n) => n !== number),
    ),
  ];
  return {
    number,
    file,
    title: text.match(/^# \d{4}: (.*)$/m)?.[1]?.trim() ?? "",
    status: field("Status"),
    linear: field("Linear"),
    amends: [...new Set([...numbers("amends"), ...(READ_BY_HAND[number] ?? [])])]
      .filter((n) => n !== number)
      .sort(),
    supersedes: numbers("supersedes").sort(),
  };
}

export function readRecords(): DecisionRecord[] {
  return execFileSync("git", ["ls-files", "docs/decisions/"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .map((path) => path.slice("docs/decisions/".length))
    .filter((name) => /^\d{4}-.*\.md$/.test(name))
    .sort()
    .map((name) =>
      parseRecord(name, readFileSync(new URL(`docs/decisions/${name}`, root), "utf8")),
    );
}

const cell = (text: string) => text.replaceAll("|", "\\|");

export function renderIndex(records: DecisionRecord[]): string {
  const amendedBy = new Map<string, string[]>();
  for (const r of records) {
    for (const n of r.amends) {
      amendedBy.set(n, [...(amendedBy.get(n) ?? []), r.number]);
    }
  }
  const rows = records.map((r) =>
    [
      `[${r.number}](${r.file})`,
      cell(r.title),
      cell(r.status),
      cell(r.linear),
      [...r.amends, ...r.supersedes.map((n) => `supersedes ${n}`)].join(", "),
      (amendedBy.get(r.number) ?? []).join(", "),
    ].join(" | "),
  );
  return [
    START,
    "",
    "Generated from each record's header by `node apps/e2e/src/decision-index.ts`, then `pnpm format`; don't edit it by hand. A record that is amended holds only as its amendments say.",
    "",
    "| Record | Title | Status | Linear | Amends | Amended by |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((row) => `| ${row} |`),
    "",
    END,
  ].join("\n");
}

export const readmeUrl = new URL("docs/decisions/README.md", root);

export function withIndex(readme: string, index: string): string {
  const start = readme.indexOf(START);
  const end = readme.indexOf(END);
  if (start === -1 || end === -1) {
    return `${readme.trimEnd()}\n\n## Index\n\n${index}\n`;
  }
  return readme.slice(0, start) + index + readme.slice(end + END.length);
}

if (import.meta.main) {
  writeFileSync(readmeUrl, withIndex(readFileSync(readmeUrl, "utf8"), renderIndex(readRecords())));
}
