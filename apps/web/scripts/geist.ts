import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import subsets from "@fontsource-variable/geist/unicode.json" with { type: "json" };
import subsetFont from "subset-font";

/** The characters every page preloads: ASCII, Swedish, the symbols the app's text uses, and the list bullet and hyphen that browsers draw. */
export const CORE =
  "U+0020-007E,U+00A0,U+00B7,U+00C4,U+00C5,U+00C9,U+00D6,U+00D7,U+00E4,U+00E5,U+00E9,U+00F6,U+2010,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2022,U+2026,U+2039,U+203A";

export const LATIN = subsets.latin;

// Every feature of the latin file except frac, numr and dnom, which no CSS here turns on.
export const FEATURES = ["ccmp", "locl", "liga", "pnum", "tnum", "kern", "mark", "mkmk"];

export function codePoints(range: string): Set<number> {
  const points = new Set<number>();
  for (const part of range.split(",")) {
    const match = /^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/i.exec(part.trim());
    if (!match?.[1]) {
      throw new Error(`geist: cannot read unicode-range part "${part}"`);
    }
    const end = Number.parseInt(match[2] ?? match[1], 16);
    for (let point = Number.parseInt(match[1], 16); point <= end; point++) {
      points.add(point);
    }
  }
  return points;
}

export function unicodeRange(points: Iterable<number>): string {
  const sorted = [...new Set(points)].sort((a, b) => a - b);
  const hex = (point: number) => point.toString(16).toUpperCase().padStart(4, "0");
  const parts: string[] = [];
  for (let start = 0; start < sorted.length; ) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === (sorted[end] as number) + 1) {
      end++;
    }
    const [first, last] = [sorted[start] as number, sorted[end] as number];
    parts.push(first === last ? `U+${hex(first)}` : `U+${hex(first)}-${hex(last)}`);
    start = end + 1;
  }
  return parts.join(",");
}

const core = codePoints(CORE);

/** Combining accents that the latin file draws but its unicode-range leaves out, so a decomposed name keeps Geist. */
export const ACCENTS = "U+0300,U+0301,U+0303,U+0309,U+0323";

export const REST = unicodeRange([
  ...[...codePoints(LATIN)].filter((point) => !core.has(point)),
  ...codePoints(ACCENTS),
]);

const FONTSOURCE = fileURLToPath(
  new URL(".", import.meta.resolve("@fontsource-variable/geist/unicode.json")),
);

export const LATIN_FILE = join(FONTSOURCE, "files/geist-latin-wght-normal.woff2");

function subset(font: Buffer, range: string): Promise<Buffer> {
  return subsetFont(font, String.fromCodePoint(...codePoints(range)), {
    targetFormat: "woff2",
    variationAxes: { wght: { min: 400, max: 700 } },
    keepFeatures: FEATURES,
  });
}

function face(src: string, range: string): string {
  return `@font-face {
  font-family: 'Geist Variable';
  font-style: normal;
  font-display: swap;
  font-weight: 400 700;
  src: url(${src}) format('woff2-variations');
  unicode-range: ${range};
}
`;
}

/** Writes geist.css and the core and rest subsets of the latin file into dir. */
export async function writeGeist(dir: string): Promise<void> {
  const latin = await readFile(LATIN_FILE);
  const [coreFont, restFont] = [await subset(latin, CORE), await subset(latin, REST)];
  const css = [face("./geist-core.woff2", CORE), face("./geist-rest.woff2", REST)].join("\n");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "geist-core.woff2"), coreFont);
  await writeFile(join(dir, "geist-rest.woff2"), restFont);
  await writeFile(join(dir, "geist.css"), css);
}
