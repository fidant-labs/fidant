// Each language's text, loaded when the page first needs it, so a visitor downloads only the
// language the page shows, and /how's technical text only with /how.

import type { Technical } from "./en.ts";
import type { Lang } from "./language.ts";
import type { Messages } from "./site-en.ts";

const site: Partial<Record<Lang, Messages>> = {};
const technical: Partial<Record<Lang, Technical>> = {};
/** The languages this page has loaded or is loading. */
const langs = new Set<Lang>();
let howOpened = false;

async function loadSite(lang: Lang) {
  site[lang] ??=
    lang === "sv" ? (await import("./site-sv.ts")).sv : (await import("./site-en.ts")).en;
}

async function loadTechnicalIn(lang: Lang) {
  technical[lang] ??=
    lang === "sv" ? (await import("./sv.ts")).sv.technical : (await import("./en.ts")).en.technical;
}

/** Loads a language's text, with /how's technical text once /how has opened, so a switch never shows /how in two languages. */
export async function loadLanguage(lang: Lang): Promise<void> {
  langs.add(lang);
  await Promise.all([loadSite(lang), howOpened && loadTechnicalIn(lang)]);
}

/** Loads /how's technical text in `lang` and in every language the page has or is loading. */
export async function loadTechnical(lang: Lang): Promise<void> {
  howOpened = true;
  langs.add(lang);
  await Promise.all([...langs].map(loadTechnicalIn));
}

export function siteText(lang: Lang): Messages {
  const text = site[lang];
  if (!text) {
    throw new Error(`siteText: ${lang} is not loaded`);
  }
  return text;
}

export function technicalText(lang: Lang): Technical {
  const text = technical[lang];
  if (!text) {
    throw new Error(`technicalText: ${lang} is not loaded`);
  }
  return text;
}
