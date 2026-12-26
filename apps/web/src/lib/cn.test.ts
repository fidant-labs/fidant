import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { cn as reference } from "cn";
import { cn } from "./cn.ts";

const src = new URL("../", import.meta.url);
const sources = globSync("**/*.tsx", { cwd: src }).map((file) => ({
  file,
  code: readFileSync(new URL(file, src), "utf8"),
}));

test("of any two classes in src/, it keeps those the cn package keeps", () => {
  const words = new Set(sources.flatMap(({ code }) => code.match(/[^\s"`]+/g) ?? []));
  const classes = [...words].filter(
    (word) => reference(`${word} ${word}`) === word && !/=(\{.*)?$/.test(word),
  );
  assert.ok(classes.length > 700, `found ${classes.length}`);
  const wrong: string[] = [];
  for (const a of classes) {
    for (const b of classes) {
      const pair = `${a} ${b}`;
      if (a !== b && cn(pair) !== reference(pair)) {
        wrong.push(pair);
      }
    }
  }
  assert.deepEqual(wrong, [], "Add what these classes set to src/lib/cn.ts.");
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
