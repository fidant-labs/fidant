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
    assert.ok(size < limit, `${doc} is ${size} bytes: GitHub may stop formatting it`);
  }
});

test("docs/how-fidant-works.md links to every file of docs/how-fidant-works/", () => {
  const index = readFileSync(new URL("docs/how-fidant-works.md", root), "utf8");
  assert.deepEqual(
    sections.filter((doc) => !index.includes(`](${doc.slice("docs/".length)})`)),
    [],
  );
});

for (const lang of ["en", "sv"]) {
  test(`the /security link into docs/how-fidant-works/ lands on a heading (${lang})`, () => {
    const info = readFileSync(new URL(`apps/web/src/i18n/site-info-${lang}.ts`, root), "utf8");
    const links = [...info.matchAll(/blob\/main\/(docs\/how-fidant-works[^"#]*)#([^"]+)"/g)];
    assert.equal(links.length, 1);
    for (const [, doc, anchor] of links) {
      const headings = readFileSync(new URL(doc as string, root), "utf8").matchAll(/^#+ (.+)$/gm);
      const anchors = [...headings].map(([, title]) =>
        (title as string)
          .toLowerCase()
          .replace(/[^\p{L}\p{N}_ -]/gu, "")
          .replaceAll(" ", "-"),
      );
      assert.ok(anchors.includes(anchor as string), `${doc} has no heading for #${anchor}`);
    }
  });
}
