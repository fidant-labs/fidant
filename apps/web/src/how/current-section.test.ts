import assert from "node:assert/strict";
import { test } from "node:test";
import { currentSection } from "./current-section.ts";

const ids = ["a", "b", "c"];

test("the last section that has reached the line is current", () => {
  assert.equal(currentSection(ids, new Set(["a", "b"]), false, true), "b");
});

test("a jump to the top that leaves every section below the line marks none", () => {
  assert.equal(currentSection(ids, new Set(), false, false), undefined);
});

test("the last section is current at the end of a scrolled page", () => {
  assert.equal(currentSection(ids, new Set(["a"]), true, true), "c");
});

test("a page short enough to show its end at the top marks no section", () => {
  assert.equal(currentSection(ids, new Set(), true, false), undefined);
});
