import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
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
