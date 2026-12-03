import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { type Lang, localizedPath } from "../../web/src/i18n/language.ts";
import { pageHeading, pagePreview } from "../../web/src/i18n/preview.ts";
import { SHARE_LINES } from "../../web/src/i18n/share-lines.ts";
import { ORIGIN } from "../../web/src/site-files.ts";

const web = new URL("../../web/", import.meta.url);
const font = readFileSync(
  createRequire(new URL("package.json", web)).resolve(
    "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  ),
).toString("base64");

const logo = readFileSync(new URL("public/favicon.svg", web), "utf8");
const template = `<!doctype html><html><head><style>
@font-face { font-family: Geist; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; font-family: Geist; background: #fff; color: #111; padding: 72px 88px; display: flex; flex-direction: column; }
.top { display: flex; align-items: center; gap: 20px; font-size: 40px; font-weight: 700; letter-spacing: -0.01em; }
h1 { margin-top: auto; font-size: 76px; font-weight: 700; line-height: 1.05; letter-spacing: -0.025em; max-width: 1000px; }
p { margin-top: 28px; font-size: 34px; line-height: 1.35; color: #737373; max-width: 980px; }
svg { width: 64px; height: 64px; }
.bar { position: absolute; left: 0; right: 0; bottom: 0; height: 14px; background: #111; }
</style></head><body><div class="top">${logo}Fidant</div><h1></h1><p></p><div class="bar"></div></body></html>`;

/** The preview title the built page carries, which the build takes from the page's h1. */
function heading(path: string, lang: Lang, image: string): string {
  const local = localizedPath(path, lang);
  const file = new URL(`dist/pages${local === "/" ? "" : local}/index.html`, web);
  const html = readFileSync(file, "utf8");
  if (!html.includes(`<meta property="og:image" content="${ORIGIN}/${image}" />`)) {
    throw new Error(
      `previews: ${fileURLToPath(file)} doesn't name ${image}; build the web client first`,
    );
  }
  return pageHeading(html);
}

const out = new URL("public/og/", web);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(template);
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (!document.fonts.check("700 76px Geist")) {
      throw new Error("previews: Geist didn't load");
    }
  });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  let count = 0;
  for (const path of Object.keys(SHARE_LINES.en)) {
    for (const lang of ["en", "sv"] as const) {
      const { image, share } = pagePreview(path, lang);
      const fit = await page.evaluate(
        ([title, line]) => {
          const lines = (selector: string) => {
            const element = document.querySelector(selector) as HTMLElement;
            element.textContent = selector === "h1" ? title : line;
            const style = getComputedStyle(element);
            return Math.round(element.offsetHeight / Number.parseFloat(style.lineHeight));
          };
          return { h1: lines("h1"), p: lines("p"), overflow: document.body.scrollHeight > 630 };
        },
        [heading(path, lang, image), share] as const,
      );
      if (fit.h1 > 2 || fit.p > 2 || fit.overflow) {
        throw new Error(`previews: ${image} doesn't fit (${JSON.stringify(fit)})`);
      }
      await page.screenshot({ path: fileURLToPath(new URL(image.slice("og/".length), out)) });
      count++;
    }
  }
  console.log(`previews: wrote ${count} images to ${fileURLToPath(out)}`);
} finally {
  await browser.close();
}
