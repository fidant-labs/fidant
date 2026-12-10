import assert from "node:assert/strict";
import { test } from "node:test";
import { barePath } from "./i18n/language.ts";
import {
  llmsTxt,
  pageUrl,
  sitemap,
  siteParts,
  technicalParts,
  usesTechnicalText,
} from "./site-files.ts";

test("sitemap lists each URL", () => {
  assert.equal(
    sitemap(["https://fidant.se/", "https://fidant.se/sv"]),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://fidant.se/</loc></url>
  <url><loc>https://fidant.se/sv</loc></url>
</urlset>
`,
  );
});

test("llmsTxt lists each page with its link and description", () => {
  assert.equal(
    llmsTxt("Files encrypted.", [
      {
        heading: "English",
        pages: [{ title: "About", description: "Who.", url: "https://fidant.se/about" }],
      },
      {
        heading: "Svenska",
        pages: [{ title: "Om", description: "Vem.", url: "https://fidant.se/sv/om" }],
      },
    ]),
    `# Fidant

> Files encrypted.

## English

- [About](https://fidant.se/about): Who.

## Svenska

- [Om](https://fidant.se/sv/om): Vem.
`,
  );
});

test("llmsTxt puts any details between the summary and the links", () => {
  assert.equal(
    llmsTxt(
      "Files encrypted.",
      [
        {
          heading: "English",
          pages: [{ title: "About", description: "Who.", url: "https://fidant.se/about" }],
        },
      ],
      "## For AI agents\n\nRun it in the background.",
    ),
    `# Fidant

> Files encrypted.

## For AI agents

Run it in the background.

## English

- [About](https://fidant.se/about): Who.
`,
  );
});

test("pageUrl names the page in its language", () => {
  assert.equal(pageUrl("/", "en"), "https://fidant.se/");
  assert.equal(pageUrl("/", "sv"), "https://fidant.se/sv");
  assert.equal(pageUrl("/about", "sv"), "https://fidant.se/sv/om");
});

test("pageUrl gives the CLI's handoff page the send page's address, in each language", () => {
  assert.equal(pageUrl("/send", "en"), "https://fidant.se/send");
  assert.equal(pageUrl("/send", "sv"), "https://fidant.se/sv/skicka");
  assert.equal(pageUrl("/send/file", "en"), "https://fidant.se/send");
  assert.equal(pageUrl("/send/file", "sv"), "https://fidant.se/sv/skicka");
});

test("the /how pages preload the technical text, and no other page does", () => {
  for (const path of [
    "/how",
    "/how/link",
    "/how/traces",
    "/how/cli",
    "/how/send",
    "/how/request",
  ]) {
    assert.equal(usesTechnicalText(path), true, path);
  }
  for (const path of [
    "/",
    "/send",
    "/about",
    "/security",
    "/howto",
    "/cli",
    "/cli/x",
    "/clix",
    "/apps",
    "/apps/cli",
    "/apps/cli/x",
  ]) {
    assert.equal(usesTechnicalText(path), false, path);
  }
});

test("only the pages that need a part of the technical text name it", () => {
  assert.deepEqual(technicalParts("/how/cli"), ["cli"]);
  assert.deepEqual(technicalParts("/how/cli/"), ["cli"]);
  assert.deepEqual(technicalParts("/how/traces"), ["traces"]);
  assert.deepEqual(technicalParts("/how/traces/"), ["traces"]);
  assert.deepEqual(technicalParts("/how/tech"), ["glossary"]);
  assert.deepEqual(technicalParts("/how/risks"), ["protect"]);
  assert.deepEqual(technicalParts("/how/constructor"), []);
  for (const path of [
    "/how",
    "/how/encryption",
    "/how/send",
    "/how/request",
    "/how/slack",
    "/how/clix",
    "/apps/cli",
    "/",
    "/how/cli/x",
  ]) {
    assert.deepEqual(technicalParts(path), [], path);
  }
});

test("a Swedish address names the same part as its English one", () => {
  assert.deepEqual(technicalParts(barePath("/sv/hur/ordlista")), ["glossary"]);
  assert.deepEqual(technicalParts(barePath("/sv/hur/cli")), ["cli"]);
  assert.deepEqual(technicalParts(barePath("/sv/hur/spar")), ["traces"]);
  assert.deepEqual(technicalParts(barePath("/sv/hur/kryptering")), []);
});

test("the send, request, receive and submit pages, and no other page, load the transfer text", () => {
  for (const path of [
    "/send",
    "/send/",
    "/send/file",
    "/request",
    "/r/abc",
    "/s/abc",
    barePath("/sv/skicka/fil"),
  ]) {
    assert.deepEqual(siteParts(path), ["transfer"], path);
  }
  for (const path of [
    "/",
    "/how",
    "/how/send",
    "/how/traces",
    "/sendx",
    "/requests",
    "/r",
    "/404",
  ]) {
    assert.deepEqual(siteParts(path), [], path);
  }
});

test("the privacy, about, terms, security and apps pages and /how/slack, and no other page, load the info text", () => {
  for (const path of [
    "/privacy",
    "/about",
    "/terms",
    "/security",
    "/apps",
    "/apps/cli",
    "/apps/slack",
    "/apps/slack/installed",
    "/apps/slack/not-installed",
    "/how/slack",
    "/how/slack/",
    barePath("/sv/sakerhet"),
  ]) {
    assert.deepEqual(siteParts(path), ["info"], path);
  }
});

test("a page with no site part of its own loads none", () => {
  for (const path of ["/", "/how", "/how/traces", "/how/cli", "/how/slackx", "/aboutx", "/404"]) {
    assert.deepEqual(siteParts(path), [], path);
  }
});
