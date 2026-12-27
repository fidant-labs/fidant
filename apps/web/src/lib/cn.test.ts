import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { cn as reference } from "cn";
import { cn } from "./cn.ts";

const src = new URL("../", import.meta.url);
const sources = globSync("**/*.{ts,tsx}", { cwd: src })
  .filter((file) => !file.endsWith(".test.ts") && file !== "lib/cn.ts")
  .map((file) => ({ file, code: readFileSync(new URL(file, src), "utf8") }));

test("of any two classes in src/, it keeps those the cn package keeps", () => {
  // Prose isn't classes, though "top-level" looks like one: comments and translations are left out.
  const code = sources
    .filter(({ file }) => !file.startsWith("i18n/"))
    .map((source) => source.code.replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, ""));
  const words = new Set(code.flatMap((each) => each.match(/[^\s"`]+/g) ?? []));
  const merges = (join: typeof reference | typeof cn, word: string) =>
    join(`${word} ${word}`) === word;
  // Without SVG attributes, such as `stroke-width=`.
  const classes = [...words].filter(
    (word) => !/[.,;:]$|=(\{.*)?$/.test(word) && (merges(reference, word) || merges(cn, word)),
  );
  assert.ok(classes.length > 700, `found ${classes.length}`);
  const wrong: string[] = [];
  for (const a of classes) {
    for (const b of classes) {
      const pair = `${a} ${b}`;
      if (a !== b && cn(pair) !== reference(pair)) {
        wrong.push(`cn("${pair}") gives "${cn(pair)}", not "${reference(pair)}"`);
      }
    }
  }
  assert.deepEqual(
    wrong.slice(0, 20),
    [],
    `src/lib/cn.ts treats ${wrong.length} pairs of classes otherwise than the cn package, so a component's ` +
      "own class and one added to it could both apply, or the wrong one. Say what these classes set in SETS " +
      `there, and what else that sets in ALSO, or write the variants in one order:\n${wrong.slice(0, 20).join("\n")}\n`,
  );
});

test("a class covered only by one that is itself replaced stays, and falsy inputs add nothing", () => {
  const calls: Parameters<typeof cn>[] = [
    ["h-4 px-2", false, undefined, null, "size-6 p-1 w-2"],
    ["text-sm leading-4", "text-base", "leading-none"],
    ["m-1 mt-2 mx-3", "mt-4 m-0", ""],
    ["dark:hover:bg-muted bg-card", "dark:hover:bg-accent hover:bg-card"],
    ["unknown bg-card unknown", "bg-muted"],
  ];
  for (const call of calls) {
    assert.equal(cn(...call), reference(...call));
  }
  assert.equal(cn(), "");
});

test("nothing in src/ imports the cn package, which every page would load", () => {
  const importing = sources.filter(({ code }) => /from "cn"/.test(code)).map(({ file }) => file);
  assert.deepEqual(importing, [], "Import cn from src/lib/cn.ts instead.");
});
