import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { en as enHow } from "./en.ts";
import { en } from "./site-en.ts";
import { info as enInfo } from "./site-info-en.ts";
import { sv } from "./site-sv.ts";
import { transfer as enTransfer } from "./site-transfer-en.ts";
import { transfer as svTransfer } from "./site-transfer-sv.ts";
import { sv as svHow } from "./sv.ts";

let copies = 0;
/** A copy of texts.ts of its own, with nothing loaded yet. */
const fresh = (): Promise<typeof import("./texts.ts")> => import(`./texts.ts?${++copies}`);

test("a language's text is there once it has loaded, and /how's only once /how has opened", async () => {
  const texts = await fresh();
  assert.throws(() => texts.siteText("en"), /en is not loaded/);
  await texts.loadLanguage("en");
  assert.deepEqual(texts.siteText("en"), en);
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
  assert.deepEqual(texts.siteText("sv"), sv);
  assert.equal(texts.technicalText("sv"), svHow.technical);
});

test("/how opening while another language loads loads that language's technical text too", async () => {
  const texts = await fresh();
  await texts.loadLanguage("en");
  const switching = texts.loadLanguage("sv");
  await texts.loadTechnical("en");
  await switching;
  assert.equal(texts.technicalText("sv"), svHow.technical);
  assert.deepEqual(texts.siteText("sv"), sv);
});

test("a language whose load failed leaves nothing behind, so /how does not fetch its technical text", async () => {
  const requested: string[] = [];
  let failSite = true;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      requested.push(specifier);
      if (failSite && specifier.endsWith("site-sv.ts")) {
        throw new Error("offline");
      }
      return next(specifier, context);
    },
  });
  try {
    const texts = await fresh();
    await texts.loadLanguage("en");
    await assert.rejects(texts.loadLanguage("sv"), /offline/);
    await texts.loadTechnical("en");
    assert.ok(!requested.some((specifier) => specifier.endsWith("/sv.ts")));
    failSite = false;
    await texts.loadLanguage("sv");
    assert.equal(texts.technicalText("sv"), svHow.technical);
  } finally {
    hooks.deregister();
  }
});

test("a switch that failed on the technical text after /how opened leaves /how openable", async () => {
  const requested: string[] = [];
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      requested.push(specifier);
      if (specifier.endsWith("/sv.ts")) {
        throw new Error("offline");
      }
      return next(specifier, context);
    },
  });
  try {
    const texts = await fresh();
    await texts.loadLanguage("en");
    await texts.loadTechnical("en");
    await assert.rejects(texts.loadLanguage("sv"), /offline/);
    await new Promise((resolve) => setImmediate(resolve));
    await assert.rejects(texts.loadLanguage("sv"), /offline/);
    requested.length = 0;
    await texts.loadTechnical("en");
    assert.ok(!requested.some((specifier) => specifier.endsWith("/sv.ts")));
  } finally {
    hooks.deregister();
  }
});

test("a language switched away from is not fetched when /how opens", async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith("/sv.ts")) {
        throw new Error("offline");
      }
      return next(specifier, context);
    },
  });
  try {
    const texts = await fresh();
    await texts.loadLanguage("en");
    await texts.loadLanguage("sv");
    await texts.loadLanguage("en");
    await texts.loadTechnical("en");
    assert.equal(texts.technicalText("en"), enHow.technical);
  } finally {
    hooks.deregister();
  }
});

test("loads that overlap import each text file once", async () => {
  const requested: string[] = [];
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      requested.push(specifier);
      return next(specifier, context);
    },
  });
  const imports = (file: string) =>
    requested.filter((specifier) => specifier.endsWith(`/${file}`)).length;
  try {
    let texts = await fresh();
    await texts.loadLanguage("en");
    await texts.loadTechnical("en", []);
    requested.length = 0;
    await Promise.all([texts.loadSiteParts("en", []), texts.loadTechnical("en", ["traces"])]);
    assert.equal(imports("traces-en.ts"), 1, "a move from one /how page to /how/traces");

    texts = await fresh();
    requested.length = 0;
    await Promise.all([
      texts.loadLanguage("en"),
      texts.loadSiteParts("en", []),
      texts.loadTechnical("en", ["traces"]),
    ]);
    assert.equal(imports("en.ts"), 1, "a first load onto /how/traces");
    assert.equal(imports("traces-en.ts"), 1, "a first load onto /how/traces");

    texts = await fresh();
    await texts.loadLanguage("en");
    requested.length = 0;
    await Promise.all([texts.loadLanguage("sv"), texts.loadLanguage("sv")]);
    assert.equal(imports("site-sv.ts"), 1, "two switches to Swedish");
  } finally {
    hooks.deregister();
  }
});

test("loading with no part loads no part's text", async () => {
  const texts = await fresh();
  await texts.loadTechnical("en", []);
  assert.equal(texts.technicalText("en"), enHow.technical);
  assert.throws(() => texts.cliTextOf("en"), /en is not loaded/);
  assert.throws(() => texts.tracesText("en"), /en is not loaded/);
  assert.throws(() => texts.glossaryText("en"), /en is not loaded/);
  assert.throws(() => texts.protectText("en"), /en is not loaded/);
});

test("a part's text comes only when its page opens, and follows a language switch", async () => {
  for (const [part, read, other, otherRead] of [
    ["cli", "cliTextOf", "traces", "tracesText"],
    ["traces", "tracesText", "glossary", "glossaryText"],
    ["glossary", "glossaryText", "protect", "protectText"],
    ["protect", "protectText", "cli", "cliTextOf"],
  ] as const) {
    const requested: string[] = [];
    const hooks = registerHooks({
      resolve(specifier, context, next) {
        requested.push(specifier);
        return next(specifier, context);
      },
    });
    try {
      const texts = await fresh();
      await texts.loadLanguage("en");
      await texts.loadTechnical("en", [part]);
      assert.doesNotThrow(() => texts[read]("en"), part);
      assert.throws(() => texts[otherRead]("en"), /en is not loaded/, other);
      await texts.loadLanguage("sv");
      assert.doesNotThrow(() => texts[read]("sv"), part);
      assert.throws(() => texts[otherRead]("sv"), /sv is not loaded/, other);
      assert.ok(
        requested.some((specifier) => specifier.endsWith(`/${part}-sv.ts`)),
        part,
      );
      assert.ok(!requested.some((specifier) => specifier.endsWith(`/${other}-sv.ts`)), other);
      assert.ok(!requested.some((specifier) => specifier.endsWith(`/${other}-en.ts`)), other);
    } finally {
      hooks.deregister();
    }
  }
});

test("a part opened while a language switch loads is loaded in the new language too", async () => {
  const texts = await fresh();
  await texts.loadLanguage("en");
  await texts.loadTechnical("en", []);
  const switching = texts.loadLanguage("sv");
  await texts.loadTechnical("en", ["traces"]);
  await switching;
  assert.doesNotThrow(() => texts.tracesText("sv"));
  assert.doesNotThrow(() => texts.tracesText("en"));
});

test("the transfer pages' text comes only when one of them opens, joins the same text, and follows a language switch", async () => {
  const requested: string[] = [];
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      requested.push(specifier);
      return next(specifier, context);
    },
  });
  try {
    const texts = await fresh();
    await texts.loadLanguage("en");
    await texts.loadSiteParts("en", []);
    const text = texts.siteText("en");
    assert.equal(Object.hasOwn(text, "send"), false);
    assert.ok(!requested.some((specifier) => specifier.includes("site-transfer-")));
    await texts.loadSiteParts("en", ["transfer"]);
    // The same object, since the page's context keeps the one it got at the last switch.
    assert.equal(texts.siteText("en"), text);
    assert.equal(text.send, enTransfer.send);
    assert.equal(text.footer, en.footer);
    await texts.loadLanguage("sv");
    assert.equal(texts.siteText("sv").receive, svTransfer.receive);
    assert.ok(requested.some((specifier) => specifier.endsWith("/site-transfer-sv.ts")));
  } finally {
    hooks.deregister();
  }
});

test("the transfer pages' text that loads before the language's joins it", async () => {
  const texts = await fresh();
  await texts.loadSiteParts("sv", ["transfer"]);
  await texts.loadLanguage("sv");
  assert.equal(texts.siteText("sv").secret, svTransfer.secret);
});

test("the info pages' text joins the same text as the transfer pages', and only it", async () => {
  const texts = await fresh();
  await texts.loadLanguage("en");
  const text = texts.siteText("en");
  await texts.loadSiteParts("en", ["info"]);
  assert.equal(texts.siteText("en"), text);
  assert.equal(text.privacy, enInfo.privacy);
  assert.equal(Object.hasOwn(text, "send"), false);
  await texts.loadSiteParts("en", ["transfer"]);
  assert.equal(text.slack, enInfo.slack);
  assert.ok(Object.hasOwn(text, "send"));
});
