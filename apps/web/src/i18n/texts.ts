// Each language's text, loaded when the page first needs it, so a visitor downloads only the
// language the page shows, and the technical text only with /how or /apps/cli.

import type { Technical } from "./en.ts";
import type { Lang } from "./language.ts";
import type { Messages } from "./site-en.ts";

const site: Partial<Record<Lang, Messages>> = {};
const technical: Partial<Record<Lang, Technical>> = {};
let technicalOpened = false;

async function loadSite(lang: Lang) {
  site[lang] ??=
    lang === "sv" ? (await import("./site-sv.ts")).sv : (await import("./site-en.ts")).en;
}

async function loadTechnicalIn(lang: Lang) {
  technical[lang] ??=
    lang === "sv" ? (await import("./sv.ts")).sv.technical : (await import("./en.ts")).en.technical;
}

/** Loads a language's text, with the technical text once /how or /apps/cli has started opening, so a switch never shows /how or /apps/cli in two languages. */
export async function loadLanguage(lang: Lang): Promise<void> {
  await Promise.all([loadSite(lang), technicalOpened && loadTechnicalIn(lang)]);
  if (technicalOpened) {
    await loadTechnicalIn(lang);
  }
}

/** Loads the technical text of /how and /apps/cli in `lang`, the language the page shows. */
export async function loadTechnical(lang: Lang): Promise<void> {
  technicalOpened = true;
  await loadTechnicalIn(lang);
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
