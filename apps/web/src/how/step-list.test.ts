import assert from "node:assert/strict";
import test from "node:test";
import { howStep, STEPS } from "./step-list.ts";

test("every section of a rewritten step page has a drawing, and no drawing repeats on the page", () => {
  for (const step of STEPS.filter((s) => "more" in s)) {
    const arts: string[] = [step.art];
    for (const block of step.detail) {
      if (!("section" in block)) {
        continue;
      }
      assert.ok("art" in block, `/how/${step.slug}: ${block.section} has no drawing`);
      arts.push(block.art);
    }
    assert.equal(new Set(arts).size, arts.length, `/how/${step.slug} repeats a drawing: ${arts}`);
  }
});

test("every step's address finds its step", () => {
  for (const step of STEPS) {
    assert.equal(howStep(`/how/${step.slug}`)?.id, step.id);
  }
});
