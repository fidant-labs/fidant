import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import subsetFont from "subset-font";
import { codePoints, FEATURES, LATIN, LATIN_FILE, writeGeist } from "./geist.ts";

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

function hasGlyph(font: Buffer, point: number): Promise<boolean> {
  return subsetFont(font, String.fromCodePoint(point), { targetFormat: "sfnt" }).then(
    // A subset of a character the font lacks holds .notdef alone.
    (sfnt) => glyphCount(sfnt) >= 2,
  );
}

async function withBuilds<T>(run: (first: string, second: string) => Promise<T>): Promise<T> {
  const dirs = [await mkdtemp(join(tmpdir(), "geist-")), await mkdtemp(join(tmpdir(), "geist-"))];
  try {
    for (const dir of dirs) {
      await writeGeist(dir);
    }
    return await run(dirs[0] as string, dirs[1] as string);
  } finally {
    for (const dir of dirs) {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

test("the subset has a glyph for every latin character the latin file has one for", async () => {
  await withBuilds(async (dir) => {
    const latin = readFileSync(LATIN_FILE);
    const built = await readFile(join(dir, "geist-latin.woff2"));
    const missing = [];
    for (const point of codePoints(LATIN)) {
      if ((await hasGlyph(latin, point)) && !(await hasGlyph(built, point))) {
        missing.push(point.toString(16));
      }
    }
    assert.deepEqual(missing, []);
  });
});

test("two builds give the same file and css, one face of weight 400 700, within 19,500 bytes", async () => {
  await withBuilds(async (first, second) => {
    for (const name of ["geist-latin.woff2", "geist.css"]) {
      assert.ok((await readFile(join(first, name))).equals(await readFile(join(second, name))));
    }
    const css = await readFile(join(first, "geist.css"), "utf8");
    assert.equal(css.match(/@font-face/g)?.length, 1);
    assert.ok(css.includes("font-weight: 400 700;"));
    assert.ok(statSync(join(first, "geist-latin.woff2")).size <= 19_500);
  });
});

test("FEATURES lists every layout feature of the latin file but frac, numr and dnom", async () => {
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

test("no app style turns on the fraction features the subset drops", () => {
  const fractions =
    /diagonal-fractions|stacked-fractions|font-feature-settings|fontFeatureSettings|font-features-/;
  assert.deepEqual(
    appFiles().filter((path) => fractions.test(readFileSync(path, "utf8"))),
    [],
  );
});
