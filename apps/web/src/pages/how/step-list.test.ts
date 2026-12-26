import assert from "node:assert/strict";
import test from "node:test";
import { DETAILS, howStep, movedSection, STEPS } from "./step-list.ts";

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

test("a link to a section /how had before the introduction finds where it is now", () => {
  for (const id of ["stays", "encryption", "open", "relay", "never", "protection"]) {
    assert.equal(movedSection("/how", `#${id}`), `/how/overview#${id}`);
    assert.ok(
      STEPS.some((step) => step.id === id),
      id,
    );
  }
  for (const slug of ["transfer", "verification", "masking"]) {
    assert.equal(movedSection("/how/", `#${slug}`), `/how/${slug}`);
    assert.ok(
      DETAILS.some((page) => page.slug === slug),
      slug,
    );
  }
  for (const [path, hash] of [
    ["/how", ""],
    ["/how", "#link"],
    ["/how", "#tech"],
    ["/how/overview", "#relay"],
    ["/r/id", "#relay"],
  ] as const) {
    assert.equal(movedSection(path, hash), undefined, path + hash);
  }
});
