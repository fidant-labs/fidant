import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import subsets from "@fontsource-variable/geist/unicode.json" with { type: "json" };
import subsetFont from "subset-font";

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

const FONTSOURCE = fileURLToPath(
  new URL(".", import.meta.resolve("@fontsource-variable/geist/unicode.json")),
);

export const LATIN_FILE = join(FONTSOURCE, "files/geist-latin-wght-normal.woff2");

const CSS = `@font-face {
  font-family: 'Geist Variable';
  font-style: normal;
  font-display: swap;
  font-weight: 400 700;
  src: url(./geist-latin.woff2) format('woff2-variations');
  unicode-range: ${LATIN};
}
`;

/** Writes geist.css and the latin file cut to weights 400 to 700 without the fraction features into dir. */
export async function writeGeist(dir: string): Promise<void> {
  const font = await subsetFont(
    await readFile(LATIN_FILE),
    String.fromCodePoint(...codePoints(LATIN)),
    {
      targetFormat: "woff2",
      variationAxes: { wght: { min: 400, max: 700 } },
      keepFeatures: FEATURES,
    },
  );
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "geist-latin.woff2"), font);
  await writeFile(join(dir, "geist.css"), CSS);
}
