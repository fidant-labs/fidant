import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cli as enCli } from "./cli-en.ts";
import { cli as svCli } from "./cli-sv.ts";
import { en as enHow } from "./en.ts";
import { glossary as enGlossary } from "./glossary-en.ts";
import { glossary as svGlossary } from "./glossary-sv.ts";
import { pickLanguage } from "./language.ts";
import { protect as enProtect } from "./protect-en.ts";
import { protect as svProtect } from "./protect-sv.ts";
import { en } from "./site-en.ts";
import { info as enInfo } from "./site-info-en.ts";
import { info as svInfo } from "./site-info-sv.ts";
import { sv } from "./site-sv.ts";
import { transfer as enTransfer } from "./site-transfer-en.ts";
import { transfer as svTransfer } from "./site-transfer-sv.ts";
import { sv as svHow } from "./sv.ts";
import { traces as enTraces } from "./traces-en.ts";
import { traces as svTraces } from "./traces-sv.ts";

/** Every key path with the type of its value, like "menu.send: string". */
function shape(value: unknown, path = ""): string[] {
  if (value === null || typeof value !== "object") {
    return [`${path}: ${typeof value}`];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    shape(child, path ? `${path}.${key}` : key),
  );
}

test("Swedish and English have the same keys", () => {
  assert.deepEqual(
    shape({ ...sv, ...svTransfer, ...svInfo, ...svHow }).sort(),
    shape({ ...en, ...enTransfer, ...enInfo, ...enHow }).sort(),
  );
});

test("the text every page loads, the transfer pages' and the info pages' share no key", () => {
  const keys = [en, enTransfer, enInfo].flatMap((text) => Object.keys(text));
  assert.equal(new Set(keys).size, keys.length);
});

test("the glossary and the protection table have the same words in both languages", () => {
  assert.deepEqual(Object.keys(svGlossary).sort(), Object.keys(enGlossary).sort());
  assert.deepEqual(shape(svProtect).sort(), shape(enProtect).sort());
});

test("every text problem overrides a file problem", () => {
  for (const key of Object.keys(enTransfer.secret.problems)) {
    assert.ok(key in enTransfer.receive.problems, key);
  }
});

test("text shown while a file, a secret or a text moves doesn't call it a file", () => {
  for (const [{ connection, openTransfer }, { request }] of [
    [en, enTransfer],
    [sv, svTransfer],
  ] as const) {
    for (const text of [
      connection.direct.explain,
      connection.relay.explain,
      openTransfer.receive,
      openTransfer.request,
      openTransfer.submit,
      request.used,
    ]) {
      assert.doesNotMatch(text, /\b(files?|fil(en|er|erna)?)\b/i);
    }
  }
});

test("pickLanguage prefers the stored choice, then a Swedish browser", () => {
  assert.equal(pickLanguage("en", "sv-SE"), "en");
  assert.equal(pickLanguage("sv", "en-US"), "sv");
  assert.equal(pickLanguage(null, "sv-SE"), "sv");
  assert.equal(pickLanguage(null, "sv"), "sv");
  assert.equal(pickLanguage(null, "SV-fi"), "sv");
  assert.equal(pickLanguage(null, "en-GB"), "en");
  assert.equal(pickLanguage(null, "svx"), "en");
  assert.equal(pickLanguage("de", "de-DE"), "en");
});

test("index.html's meta description is the English tagline", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.ok(html.includes(`<meta name="description" content="${en.footer.tagline}" />`));
});

test("index.html's noscript text is the English noscript message", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const noscript = html.match(/<noscript>([\s\S]*)<\/noscript>/)?.[1] ?? "";
  assert.ok(noscript.includes(`>${en.noscript}</p>`));
});

test("index.html's load-failed notice is the English loadFailed message", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.ok(
    html.includes(
      `>${en.loadFailed.text} <button type="button" class="cursor-pointer underline">${en.loadFailed.retry}</button></p>`,
    ),
  );
});

// Emailed links are off until verified transfers (FID-376), so the public pages say nothing about them.
// The send and receive strings stay, because they render only while mail is on.
test("the public pages don't mention emailed links", () => {
  const banned =
    /emailed|we email|us to email|emails it|email the link|mailbox|our mail service|mejlad|mejlar|mejla länk|email or code|mejl eller en kod|emailed codes|mejlade koder|vår mejltjänst|inkorg|brevlåd/i;
  for (const [
    { landing, serverFacts },
    { terms, security, privacy },
    { technical },
    cli,
    traces,
    glossary,
  ] of [
    [en, enInfo, enHow, enCli, enTraces, { enGlossary, enProtect }],
    [sv, svInfo, svHow, svCli, svTraces, { svGlossary, svProtect }],
  ] as const) {
    const text = JSON.stringify({
      landing,
      serverFacts,
      terms,
      security,
      technical,
      cli,
      traces,
      glossary,
      privacy,
    });
    assert.doesNotMatch(text, banned);
  }
});

// /how/cli is where the CLI's requests and options are described
// (docs/how-fidant-works/sending-from-the-cli.md), in both languages.
test("the /how/cli text gives the link to fidant receive only on stdin or at a prompt", () => {
  for (const [cli, page] of [
    [enCli, enInfo.cli],
    [svCli, svInfo.cli],
  ]) {
    assert.match(JSON.stringify(page), /pbpaste \| fidant receive/);
    const text = JSON.stringify(cli);
    assert.match(text, /pbpaste \| fidant receive/);
    assert.match(text, /fidant receive < link\.txt/);
    assert.doesNotMatch(text, /\becho\b|fidant receive https/);
  }
});

test("the traces explorer links to the CLI's section on traces, in both languages", () => {
  for (const [cli, traces, heading] of [
    [enCli, enTraces, "Traces on your computer"],
    [svCli, svTraces, "Spår på din dator"],
  ] as const) {
    const part = cli.sections.findIndex((section) => section.heading === heading) + 1;
    assert.match(JSON.stringify(traces), new RegExp(`"/how/cli#part-${part}"`));
  }
});

test("the /how/cli text names the CLI's requests and options", () => {
  for (const cli of [enCli, svCli]) {
    const text = JSON.stringify(cli);
    for (const needle of ["/cli.json", "/signals.json", "--signaling", "--from"]) {
      assert.ok(text.includes(needle), needle);
    }
  }
});

// The web text describes the web app and only links to the CLI's pages for the CLI
// (AGENTS.md, Invariants), so the CLI's options, requests and terminal traces stay in
// cli-en.ts and cli-sv.ts (/how/cli) and `cli` (its short page, /apps/cli).
test("the web text describes the web app, not the CLI", () => {
  const banned =
    /--signaling|--from|--print-links|--secret|--pick|shell's history|skalets historik|\/cli\.json|\/signals\.json/i;
  for (const [site, transfer, info, { technical }, traces, glossary] of [
    [en, enTransfer, enInfo, enHow, enTraces, { enGlossary, enProtect }],
    [sv, svTransfer, svInfo, svHow, svTraces, { svGlossary, svProtect }],
  ] as const) {
    const { cli: _page, ...pages } = info;
    assert.doesNotMatch(JSON.stringify({ site, transfer, pages }), banned);
    assert.doesNotMatch(JSON.stringify({ technical, traces, glossary }), banned);
  }
});

// A section's sub-headings line up with its paragraphs, in both languages.
test("every section's subheads has one entry per paragraph", () => {
  for (const { technical } of [enHow, svHow]) {
    for (const [key, section] of Object.entries(technical.sections)) {
      const { body, subheads } = section as {
        body: readonly string[];
        subheads?: readonly string[];
      };
      if (subheads) {
        assert.equal(subheads.length, body.length, key);
        assert.ok(subheads[0], `${key} starts with a sub-heading`);
      }
    }
  }
});

// The card holds the space of "sent" and "verified". A line wraps by its width, which its length only approximates: measure a new text in the page's font (decision 0201).
test("the lines an emailed link's card doesn't hold the space of are no longer than the one it waits with", () => {
  const to = "a***@example.se";
  for (const { send } of [enTransfer, svTransfer]) {
    for (const state of ["sending", "sent", "verifying"] as const) {
      const text = send.mail[state](to);
      assert.ok(text.endsWith(to), text);
      assert.ok(text.length <= send.mail.sent(to).length, text);
    }
  }
});
