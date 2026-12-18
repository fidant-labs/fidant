import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { SAME_AS, UNLISTED } from "../site-files.ts";
import { SWEDISH_PATHS } from "./language.ts";
import {
  linkPageHtml,
  MESSAGES,
  pageHeading,
  pageHeadPreview,
  pageHtml,
  pagePreview,
} from "./preview.ts";
import { SHARE_LINES } from "./share-lines.ts";

const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");

test("the receive copy carries its link preview in its language, with no canonical", () => {
  const receiveSv = linkPageHtml(html, "receive", "sv", "/assets/prepaint-x.js", []);
  const t = MESSAGES.sv;
  assert.ok(receiveSv.includes(`<html lang="sv">`));
  assert.ok(receiveSv.includes(`<meta property="og:title" content="${t.preview.receiveTitle}" />`));
  assert.ok(
    receiveSv.includes(
      `<meta property="og:image" content="https://fidant.se/preview-receive.png" />`,
    ),
  );
  assert.ok(receiveSv.includes(`<meta name="twitter:card" content="summary_large_image" />`));
  assert.ok(
    receiveSv.includes(
      `<link rel="alternate" type="text/plain" href="/llms.txt" title="For AI agents" />`,
    ),
  );
  assert.equal(receiveSv.match(/<meta name="description"/g)?.length, 1);
  assert.ok(receiveSv.includes(`<title>${t.tabTitles.receive}</title>`));
  assert.ok(receiveSv.includes(">Krypteringen sker i din webbläsare,"));
  assert.ok(!receiveSv.includes("canonical"));
  assert.ok(!receiveSv.includes("modulepreload"));
  assert.ok(receiveSv.includes(`<div id="app"></div>`));
});

test("a receive or request link's page loads the pre-paint script, which never moves it to another address", () => {
  for (const page of ["receive", "submit"] as const) {
    for (const lang of ["en", "sv"] as const) {
      const out = linkPageHtml(html, page, lang, "/assets/prepaint-x.js", [`/assets/${page}-x.js`]);
      assert.ok(out.includes(`<script src="/assets/prepaint-x.js"></script>`), `${page} ${lang}`);
      assert.ok(!out.includes("data-sv"), `${page} ${lang}`);
      assert.ok(
        out.includes(`<link rel="modulepreload" crossorigin href="/assets/${page}-x.js" />`),
        `${page} ${lang}`,
      );
    }
  }
});

test("a public page gets its canonical, hreflang links, script and markup", () => {
  const page = pageHtml(html, {
    lang: "sv",
    title: "Om Fidant – Fidant",
    description: `Ett "citat" & <mer>`,
    image: "preview.png",
    path: "/about",
    script: { src: "/assets/prepaint-x.js" },
    markup: "<main>Om</main>",
    preload: ["/assets/site-sv-x.js"],
  });
  assert.ok(page.includes(`<link rel="canonical" href="https://fidant.se/sv/om" />`));
  assert.ok(page.includes(`<meta property="og:url" content="https://fidant.se/sv/om" />`));
  assert.ok(page.includes(`<link rel="alternate" hreflang="en" href="https://fidant.se/about" />`));
  assert.ok(page.includes(`<link rel="alternate" hreflang="sv" href="https://fidant.se/sv/om" />`));
  assert.ok(
    page.includes(`<link rel="alternate" hreflang="x-default" href="https://fidant.se/about" />`),
  );
  assert.ok(page.includes(`content="Ett &quot;citat&quot; &amp; &lt;mer>"`));
  assert.ok(page.includes(`<script src="/assets/prepaint-x.js"></script>`));
  assert.ok(page.includes(`<div id="app"><main>Om</main></div>`));
  assert.ok(page.includes(`<link rel="modulepreload" crossorigin href="/assets/site-sv-x.js" />`));

  const home = pageHtml(html, {
    lang: "en",
    title: "Fidant",
    description: "d",
    image: "preview.png",
    path: "/",
    script: { src: "/assets/prepaint-x.js", sv: "/sv" },
  });
  assert.ok(home.includes(`<link rel="canonical" href="https://fidant.se/" />`));
  assert.ok(home.includes(`<link rel="alternate" hreflang="sv" href="https://fidant.se/sv" />`));
  assert.ok(home.includes(`<script src="/assets/prepaint-x.js" data-sv="/sv"></script>`));
});

test("pageHtml refuses a page whose anchors moved", () => {
  assert.throws(
    () => pageHtml("<html>", { lang: "en", title: "", description: "", image: "preview.png" }),
    /expected <html lang="en"> once/,
  );
});

test("an English page names its language chunks for the pre-paint script, a Swedish page preloads them", () => {
  const head = { title: "t", description: "d", image: "preview.png" as const };
  const en = pageHtml(html, {
    ...head,
    lang: "en",
    script: { src: "/assets/prepaint-x.js", sv: "/sv" },
    preload: ["/assets/ui-x.js"],
    languagePreload: ["/assets/site-en-x.js", "/assets/en-x.js"],
  });
  assert.ok(en.includes(`data-preload="/assets/site-en-x.js /assets/en-x.js"`));
  assert.ok(en.includes(`href="/assets/ui-x.js"`));
  assert.ok(!en.includes(`<link rel="modulepreload" crossorigin href="/assets/site-en-x.js"`));
  assert.ok(!en.includes(`href="/assets/en-x.js"`));

  const sv = pageHtml(html, {
    ...head,
    lang: "sv",
    script: { src: "/assets/prepaint-x.js" },
    languagePreload: ["/assets/site-sv-x.js"],
  });
  assert.ok(sv.includes(`<link rel="modulepreload" crossorigin href="/assets/site-sv-x.js" />`));
  assert.ok(!sv.includes("data-preload"));
});

const listed = ["/", ...Object.keys(SWEDISH_PATHS)].filter((path) => !UNLISTED.includes(path));

test("every listed page has a share line in both languages, and no other page has one", () => {
  const pages = [...new Set(listed.map((path) => SAME_AS[path] ?? path))].sort();
  for (const lang of ["en", "sv"] as const) {
    assert.deepEqual(Object.keys(SHARE_LINES[lang]).sort(), pages, lang);
  }
});

test("every listed page has its own preview image in both languages, and every image a head names exists", () => {
  const own = listed.flatMap((path) =>
    (["en", "sv"] as const).map((lang) => pagePreview(path, lang).image),
  );
  const publicDir = new URL("../../public/", import.meta.url);
  for (const image of ["preview.png", "preview-receive.png", ...own]) {
    assert.ok(
      existsSync(new URL(image, publicDir)),
      `${image} is missing: run pnpm --filter @fidant/e2e previews`,
    );
  }
  for (const image of own) {
    const header = readFileSync(new URL(image, publicDir)).subarray(16, 24);
    assert.deepEqual([header.readUInt32BE(0), header.readUInt32BE(4)], [1200, 630], image);
  }
  assert.deepEqual(
    readdirSync(new URL("og/", publicDir)).sort(),
    [...new Set(own)].map((image) => image.slice("og/".length)).sort(),
  );
});

test("a link preview shows the share line only when the description is too long for it", () => {
  const head = { lang: "en", title: "t", image: "og/how-en.png", share: "Short." } as const;
  const long = "x".repeat(161);
  const cut = pageHtml(html, { ...head, description: long });
  assert.ok(cut.includes(`<meta property="og:description" content="Short." />`));
  assert.ok(cut.includes(`<meta name="description" content="${long}" />`));
  assert.ok(cut.includes(`<meta property="og:image" content="https://fidant.se/og/how-en.png" />`));
  const kept = pageHtml(html, { ...head, description: "x".repeat(160) });
  assert.ok(kept.includes(`<meta property="og:description" content="${"x".repeat(160)}" />`));
});

test("pageHeading reads the one h1 as text", () => {
  assert.equal(
    pageHeading(`<main><h1 class="x">A &amp;amp; B &quot;C&quot; &lt;D></h1></main>`),
    `A &amp; B "C" <D>`,
  );
  assert.throws(() => pageHeading("<h1>a</h1><h1>b</h1>"), /found 2/);
  assert.throws(() => pageHeading("<main></main>"), /found 0/);
  assert.throws(() => pageHeading("<h1>A <b>B</b></h1>"), /more than text/);
});

test("a page's head preview is its own image and heading when listed, the shared image when not", () => {
  const markup = "<h1>X</h1>";
  for (const lang of ["en", "sv"] as const) {
    for (const path of listed) {
      const { image, share } = pagePreview(path, lang);
      assert.deepEqual(pageHeadPreview(path, lang, markup), { image, share, ogTitle: "X" });
    }
    assert.equal(
      pageHeadPreview("/send/file", lang, markup).image,
      pagePreview("/send", lang).image,
    );
    for (const path of UNLISTED) {
      assert.deepEqual(pageHeadPreview(path, lang, markup), { image: "preview.png" });
    }
  }
});

test("only the build reads the share lines and only the build reads the preview module", () => {
  const src = new URL("../", import.meta.url);
  const preview = new URL("preview.ts", import.meta.url).href;
  const shareLines = new URL("share-lines.ts", import.meta.url).href;
  for (const name of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) {
      continue;
    }
    const file = new URL(name, src);
    const text = readFileSync(file, "utf8");
    for (const [, specifier] of text.matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]*)"/g)) {
      const target = new URL(specifier ?? "", file).href;
      assert.notEqual(target, preview, `${name} imports preview.ts`);
      assert.ok(target !== shareLines || file.href === preview, `${name} imports share-lines.ts`);
    }
  }
});
