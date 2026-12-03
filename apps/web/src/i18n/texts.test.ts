import assert from "node:assert/strict";
import { test } from "node:test";
import { en as enHow } from "./en.ts";
import { en } from "./site-en.ts";
import { sv } from "./site-sv.ts";
import { sv as svHow } from "./sv.ts";

let copies = 0;
/** A copy of texts.ts of its own, with nothing loaded yet. */
const fresh = (): Promise<typeof import("./texts.ts")> => import(`./texts.ts?${++copies}`);

test("a language's text is there once it has loaded, and /how's only once /how has opened", async () => {
  const texts = await fresh();
  assert.throws(() => texts.siteText("en"), /en is not loaded/);
  await texts.loadLanguage("en");
  assert.equal(texts.siteText("en"), en);
  assert.throws(() => texts.siteText("sv"), /sv is not loaded/);
  assert.throws(() => texts.technicalText("en"), /en is not loaded/);
  await texts.loadTechnical("en");
  assert.equal(texts.technicalText("en"), enHow.technical);
  assert.throws(() => texts.technicalText("sv"), /sv is not loaded/);
});

test("once /how has opened, a language loads with its technical text", async () => {
  const texts = await fresh();
  await texts.loadLanguage("en");
  await texts.loadTechnical("en");
  await texts.loadLanguage("sv");
  assert.equal(texts.siteText("sv"), sv);
  assert.equal(texts.technicalText("sv"), svHow.technical);
});

test("/how opening while another language loads loads that language's technical text too", async () => {
  const texts = await fresh();
  await texts.loadLanguage("en");
  const switching = texts.loadLanguage("sv");
  await texts.loadTechnical("en");
  assert.equal(texts.technicalText("sv"), svHow.technical);
  await switching;
  assert.equal(texts.siteText("sv"), sv);
});
