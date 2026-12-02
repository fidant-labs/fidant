import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import subsetFont from "subset-font";
import {
  ACCENTS,
  CORE,
  codePoints,
  FEATURES,
  LATIN,
  LATIN_FILE,
  REST,
  unicodeRange,
  writeGeist,
} from "./geist.ts";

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

function table(sfnt: Buffer, tag: string): number | undefined {
  for (let record = 12; record < 12 + sfnt.readUInt16BE(4) * 16; record += 16) {
    if (sfnt.toString("latin1", record, record + 4) === tag) {
      return sfnt.readUInt32BE(record + 8);
    }
  }
  return undefined;
}

function glyphCount(sfnt: Buffer): number {
  const maxp = table(sfnt, "maxp");
  if (maxp === undefined) {
    throw new Error("no maxp table");
  }
  return sfnt.readUInt16BE(maxp + 4);
}

function featureTags(sfnt: Buffer): string[] {
  const tags = new Set<string>();
  for (const name of ["GSUB", "GPOS"]) {
    const start = table(sfnt, name);
    if (start === undefined) {
      continue;
    }
    const list = start + sfnt.readUInt16BE(start + 6);
    for (let index = 0; index < sfnt.readUInt16BE(list); index++) {
      const record = list + 2 + index * 6;
      tags.add(sfnt.toString("latin1", record, record + 4));
    }
  }
  return [...tags].sort();
}

test("the core and rest ranges split the latin range and its accents between them", () => {
  const core = codePoints(CORE);
  const rest = codePoints(REST);
  assert.deepEqual(
    [...core].filter((point) => rest.has(point)),
    [],
  );
  assert.equal(
    unicodeRange([...core, ...rest]),
    unicodeRange([...codePoints(LATIN), ...codePoints(ACCENTS)]),
  );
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
    const source = readFileSync(path, "utf8")
      .replace(/\\u\{([0-9a-f]+)\}/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
      .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)));
    const text =
      source + drawn.flatMap(([style, char]) => (style.test(source) ? [char] : [])).join("");
    for (const char of text) {
      const point = char.codePointAt(0) as number;
      if (latin.has(point) && !core.has(point) && !/\p{Cc}/u.test(char)) {
        missing.add(`${unicodeRange([point])} ${char} in ${path}`);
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
      missing.push(unicodeRange([point]));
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

test("two builds give the same two faces, each weight 400 700, within the core's size", async () => {
  const dirs = [await mkdtemp(join(tmpdir(), "geist-")), await mkdtemp(join(tmpdir(), "geist-"))];
  try {
    for (const dir of dirs) {
      await writeGeist(dir);
    }
    const [first, second] = dirs as [string, string];
    const names = (await readdir(first)).sort();
    assert.deepEqual(names, (await readdir(second)).sort());
    for (const name of names) {
      assert.ok((await readFile(join(first, name))).equals(await readFile(join(second, name))));
    }
    const css = await readFile(join(first, "geist.css"), "utf8");
    assert.equal(css.match(/@font-face/g)?.length, 2);
    assert.deepEqual(
      [...css.matchAll(/font-weight: ([^;]+);/g)].map((match) => match[1]),
      ["400 700", "400 700"],
    );
    for (const match of css.matchAll(/url\(([^)]+)\)/g)) {
      assert.ok(existsSync(join(first, match[1] as string)), `${match[1]} exists`);
    }
    assert.ok(statSync(join(first, "geist-core.woff2")).size <= 13_500);
  } finally {
    for (const dir of dirs) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("the subsets keep every layout feature of the latin file but frac, numr and dnom", async () => {
  const sfnt = await subsetFont(readFileSync(LATIN_FILE), "", {
    keepAllGlyphs: true,
    targetFormat: "sfnt",
  });
  const dropped = ["frac", "numr", "dnom"];
  assert.deepEqual(
    featureTags(sfnt).filter((tag) => !dropped.includes(tag)),
    [...FEATURES].sort(),
  );
});
