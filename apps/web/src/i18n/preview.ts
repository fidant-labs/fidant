import { ORIGIN, pageUrl, SAME_AS, UNLISTED } from "../site-files.ts";
import type { Lang } from "./language.ts";
import { SHARE_LINES } from "./share-lines.ts";
import { type BaseMessages, en } from "./site-en.ts";
import { sv } from "./site-sv.ts";

/** Both languages' text, for the build; the app loads only the one it shows (texts.ts). */
export const MESSAGES: Record<Lang, BaseMessages> = { sv, en };

export type PageHead = {
  lang: Lang;
  title: string;
  description: string;
  /** The link preview's title, when it differs from the tab title. */
  ogTitle?: string;
  image: "preview.png" | "preview-receive.png" | `og/${string}.png`;
  /** The page's share line: the link preview's description when the page's own is too long for one. */
  share?: string;
  /** A public page's English path: adds its canonical and hreflang links. */
  path?: string;
  /** Asks search engines to leave the page out. */
  noindex?: boolean;
  /** The pre-paint script, and on an English page with a Swedish twin, that twin's path. */
  script?: { src: string; sv?: string | undefined };
  /** The page rendered at build time. */
  markup?: string;
  /** Scripts the page imports as it starts, fetched beside the main script instead of after it. */
  preload?: readonly string[];
  /** Like preload, but named on the pre-paint script when it can redirect, so only the language that stays is fetched. */
  languagePreload?: readonly string[];
};

/** A listed page's own preview image, made by `pnpm --filter @fidant/e2e previews`, and its share line, by its English path. */
export function pagePreview(
  path: string,
  lang: Lang,
): { image: `og/${string}.png`; share: string } {
  const page = SAME_AS[path] ?? path;
  const share = SHARE_LINES[lang][page];
  if (share === undefined) {
    throw new Error(`pagePreview: ${page} has no ${lang} share line in share-lines.ts`);
  }
  const slug = page === "/" ? "index" : page.slice(1).replaceAll("/", "-");
  return { image: `og/${slug}-${lang}.png`, share };
}

/** The head fields a page's build output takes from its path, language and prerendered markup. */
export function pageHeadPreview(
  path: string,
  lang: Lang,
  markup: string,
): Pick<PageHead, "image" | "ogTitle" | "share"> {
  if (UNLISTED.includes(path)) {
    return { image: "preview.png" };
  }
  return { ...pagePreview(path, lang), ogTitle: pageHeading(markup) };
}

/** The text of the one h1 in a page's prerendered markup, which must hold text only. */
export function pageHeading(markup: string): string {
  const count = markup.match(/<h1\b/g)?.length ?? 0;
  if (count !== 1) {
    throw new Error(`pageHeading: expected one h1, found ${count}`);
  }
  const text = /<h1\b[^>]*>([^<]*)<\/h1>/.exec(markup)?.[1];
  if (text === undefined) {
    throw new Error("pageHeading: the h1 holds more than text");
  }
  return text.replaceAll("&lt;", "<").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
}

/** A copy of the built index.html with this page's head, text and markup; link previews and crawlers read only this. */
export function pageHtml(html: string, page: PageHead): string {
  const t = MESSAGES[page.lang];
  const description = attribute(page.description);
  const preview =
    page.share !== undefined && page.description.length > 160 ? attribute(page.share) : description;
  const tags = [
    `<meta name="description" content="${description}" />`,
    `<meta property="og:site_name" content="Fidant" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${attribute(page.ogTitle ?? page.title)}" />`,
    `<meta property="og:description" content="${preview}" />`,
    // Previews can't reach a local server, so the image always names the live site.
    `<meta property="og:image" content="${ORIGIN}/${page.image}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    // The file is in English, so its title is too, on every page.
    `<link rel="alternate" type="text/plain" href="/llms.txt" title="For AI agents" />`,
  ];
  if (page.noindex) {
    tags.push(`<meta name="robots" content="noindex" />`);
  }
  if (page.path !== undefined) {
    const url = (lang: Lang) => pageUrl(page.path ?? "/", lang);
    tags.push(
      `<meta property="og:url" content="${url(page.lang)}" />`,
      `<link rel="canonical" href="${url(page.lang)}" />`,
      `<link rel="alternate" hreflang="en" href="${url("en")}" />`,
      `<link rel="alternate" hreflang="sv" href="${url("sv")}" />`,
      `<link rel="alternate" hreflang="x-default" href="${url("en")}" />`,
    );
  }
  const deferred = page.script?.sv !== undefined;
  for (const src of [...(page.preload ?? []), ...(deferred ? [] : (page.languagePreload ?? []))]) {
    tags.push(`<link rel="modulepreload" crossorigin href="${attribute(src)}" />`);
  }
  const english = `<meta name="description" content="${attribute(MESSAGES.en.footer.tagline)}" />`;
  let out = replaceOnce(html, `<html lang="en">`, `<html lang="${page.lang}">`);
  out = replaceOnce(out, `<title>Fidant</title>`, `<title>${attribute(page.title)}</title>`);
  out = replaceOnce(out, english, tags.join("\n    "));
  out = replaceOnce(out, `>${MESSAGES.en.noscript}<`, `>${attribute(t.noscript)}<`);
  out = replaceOnce(out, `>${MESSAGES.en.loadFailed.text} <`, `>${attribute(t.loadFailed.text)} <`);
  out = replaceOnce(out, `>${MESSAGES.en.loadFailed.retry}<`, `>${attribute(t.loadFailed.retry)}<`);
  if (page.script) {
    const sv = page.script.sv === undefined ? "" : ` data-sv="${attribute(page.script.sv)}"`;
    const later =
      deferred && page.languagePreload?.length
        ? ` data-preload="${attribute(page.languagePreload.join(" "))}"`
        : "";
    const charset = `<meta charset="utf-8" />`;
    out = replaceOnce(
      out,
      charset,
      `${charset}\n    <script src="${page.script.src}"${sv}${later}></script>`,
    );
  }
  if (page.markup !== undefined) {
    out = replaceOnce(out, `<div id="app"></div>`, `<div id="app">${page.markup}</div>`);
  }
  return out;
}

/** A receive (/r/) or request link's page (/s/): both languages share its address, so its pre-paint script only applies the stored theme. */
export function linkPageHtml(
  html: string,
  page: "receive" | "submit",
  lang: Lang,
  script: string,
  preload: readonly string[],
): string {
  const t = MESSAGES[lang];
  return pageHtml(html, {
    lang,
    title: t.tabTitles[page],
    description: t.preview[`${page}Description`],
    ogTitle: t.preview[`${page}Title`],
    image: page === "receive" ? "preview-receive.png" : "preview.png",
    script: { src: script },
    preload,
  });
}

function replaceOnce(html: string, from: string, to: string): string {
  const parts = html.split(from);
  if (parts.length !== 2) {
    throw new Error(`pageHtml: expected ${from} once, found it ${parts.length - 1} times`);
  }
  return parts.join(to);
}

function attribute(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}
