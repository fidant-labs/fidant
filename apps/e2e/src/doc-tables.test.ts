import assert from "node:assert/strict";
import { globSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

// FID-785: padded tables re-pad every row when one cell widens, so parallel pull requests
// conflict on the whole table. biome.json leaves these files unformatted; this keeps them unpadded.
const root = new URL("../../..", import.meta.url);
const sections = globSync("docs/how-fidant-works/**/*.md", { cwd: root });

for (const doc of ["docs/how-fidant-works.md", ...sections, "docs/features.md"]) {
  test(`${doc} writes its tables unpadded: | a | b | and | --- | --- |`, () => {
    const padded = readFileSync(new URL(doc, root), "utf8")
      .split("\n")
      .map((line, i) => ({ line, number: i + 1 }))
      .filter(({ line }) => line.startsWith("|"))
      .filter(
        ({ line }) => / {2}\||\| {2}/.test(line) || (/^[|:\- ]+$/.test(line) && /-{4}/.test(line)),
      )
      .map(({ line, number }) => `${doc}:${number}: ${line.slice(0, 60)}`);
    assert.deepEqual(padded, []);
  });
}

test("GitHub can format every file of docs/how-fidant-works/", () => {
  assert.ok(sections.length > 10);
  const limit = 200_000;
  for (const doc of sections) {
    const size = statSync(new URL(doc, root)).size;
    assert.ok(
      size < limit,
      `${doc} is ${size} bytes, over ${limit}: split it. GitHub stopped formatting the single file ` +
        "these came from when its HTML passed about 510 KB (measured 2026-12-26), and this text " +
        "makes up to 1.7 bytes of HTML per byte, so a file would fail from about 300,000 bytes.",
    );
  }
});

test("docs/how-fidant-works.md links to every file of docs/how-fidant-works/", () => {
  const index = readFileSync(new URL("docs/how-fidant-works.md", root), "utf8");
  assert.deepEqual(
    sections.filter((doc) => !index.includes(`](${doc.slice("docs/".length)})`)),
    [],
  );
});
