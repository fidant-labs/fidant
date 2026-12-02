import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import subsetFont from "subset-font";
import { CORE, codePoints, LATIN, LATIN_FILE, REST, unicodeRange } from "./geist.ts";

const web = join(import.meta.dirname, "..");

function appFiles(): string[] {
  const src = join(web, "src");
  return [
    join(web, "index.html"),
    ...readdirSync(src, { recursive: true, encoding: "utf8" })
      .map((file) => join(src, file))
      .filter((path) => statSync(path).isFile() && !path.endsWith(".test.ts")),
  ];
}

function glyphCount(sfnt: Buffer): number {
  for (let record = 12; record < 12 + sfnt.readUInt16BE(4) * 16; record += 16) {
    if (sfnt.toString("latin1", record, record + 4) === "maxp") {
      return sfnt.readUInt16BE(sfnt.readUInt32BE(record + 8) + 4);
    }
  }
  throw new Error("no maxp table");
}

test("the core and rest ranges split the latin range between them", () => {
  const core = codePoints(CORE);
  const rest = codePoints(REST);
  assert.deepEqual(
    [...core].filter((point) => rest.has(point)),
    [],
  );
  assert.equal(unicodeRange([...core, ...rest]), unicodeRange(codePoints(LATIN)));
});

// Chromium and WebKit draw disc markers from the font; Firefox hyphenates with U+2010.
const drawn: [RegExp, string][] = [
  [/list-disc|list-style(-type)?:\s*disc/, "•"],
  [/hyphens-auto|hyphens:\s*auto/, "‐"],
];

test("the core holds every latin character of the app's text", () => {
  const core = codePoints(CORE);
  const latin = codePoints(LATIN);
  const missing = new Set<string>();
  for (const path of appFiles()) {
    const source = readFileSync(path, "utf8");
    const text =
      source + drawn.flatMap(([style, char]) => (style.test(source) ? [char] : [])).join("");
    for (const char of text) {
      const point = char.codePointAt(0) as number;
      if (latin.has(point) && !core.has(point) && !/\p{Cc}/u.test(char)) {
        missing.add(`U+${point.toString(16).toUpperCase().padStart(4, "0")} ${char} in ${path}`);
      }
    }
  }
  assert.deepEqual([...missing], []);
});

test("the latin file has a glyph for every core character but U+2010", async () => {
  const latin = readFileSync(LATIN_FILE);
  const missing = [];
  for (const point of codePoints(CORE)) {
    // Geist lacks U+2010, so Firefox, finding the core claims it, hyphenates with Geist's "-".
    if (point === 0x2010) {
      continue;
    }
    const sfnt = await subsetFont(latin, String.fromCodePoint(point), { targetFormat: "sfnt" });
    // A subset of a character the font lacks holds .notdef alone.
    if (glyphCount(sfnt) < 2) {
      missing.push(`U+${point.toString(16).toUpperCase()}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("no app style turns on the fraction features the subsets drop", () => {
  const fractions =
    /diagonal-fractions|stacked-fractions|font-feature-settings|fontFeatureSettings|font-features-/;
  assert.deepEqual(
    appFiles().filter((path) => fractions.test(readFileSync(path, "utf8"))),
    [],
  );
});
