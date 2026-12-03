import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "@playwright/test";
// ponytail: relative imports, not a workspace dependency on the web app, for its text and image names.
import { type Lang, localizedPath } from "../../web/src/i18n/language.ts";
import { pagePreview } from "../../web/src/i18n/preview.ts";
import { SHARE_LINES } from "../../web/src/i18n/share-lines.ts";
import { ORIGIN } from "../../web/src/site-files.ts";

const web = new URL("../../web/", import.meta.url);
const font = readFileSync(
  createRequire(new URL("package.json", web)).resolve(
    "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  ),
).toString("base64");

const mark = `<path d="M11.25 24.25V12.75a5 5 0 0 1 10 0v.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="21.25" cy="19.75" r="2.5" fill="#fff"/>`;
const logo = (size: number) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#111"/>${mark}</svg>`;
const template = `<!doctype html><html><head><style>
@font-face { font-family: Geist; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; font-family: Geist; background: #fff; color: #111; padding: 72px 88px; display: flex; flex-direction: column; }
.top { display: flex; align-items: center; gap: 20px; font-size: 40px; font-weight: 700; letter-spacing: -0.01em; }
h1 { margin-top: auto; font-size: 76px; font-weight: 700; line-height: 1.05; letter-spacing: -0.025em; max-width: 1000px; }
p { margin-top: 28px; font-size: 34px; line-height: 1.35; color: #737373; max-width: 980px; }
.bar { position: absolute; left: 0; right: 0; bottom: 0; height: 14px; background: #111; }
</style></head><body><div class="top">${logo(64)}Fidant</div><h1></h1><p></p><div class="bar"></div></body></html>`;

/** The preview title the built page carries, which the build takes from the page's h1. */
function heading(path: string, lang: Lang, image: string): string {
  const local = localizedPath(path, lang);
  const file = new URL(`dist/pages${local === "/" ? "" : local}/index.html`, web);
  const html = readFileSync(file, "utf8");
  if (!html.includes(`<meta property="og:image" content="${ORIGIN}/${image}" />`)) {
    throw new Error(`previews: ${file.pathname} doesn't name ${image}; build the web client first`);
  }
  const title = /<meta property="og:title" content="([^"]*)" \/>/.exec(html)?.[1];
  if (title === undefined) {
    throw new Error(`previews: ${file.pathname} has no og:title`);
  }
  return title.replaceAll("&lt;", "<").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
}

const out = new URL("public/og/", web);
rmSync(out, { recursive: true, force: true });
mkdirSync(out);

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
      await page.screenshot({ path: new URL(image.slice("og/".length), out).pathname });
      count++;
    }
  }
  console.log(`previews: wrote ${count} images to ${out.pathname}`);
} finally {
  await browser.close();
}
