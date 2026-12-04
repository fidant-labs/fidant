// Each language's text, loaded when the page first needs it, so a visitor downloads only the
// language the page shows, and the technical text only with /how and the pages under it.

import type { TechnicalPart } from "../site-files.ts";
import type { CliText } from "./cli-en.ts";
import type { Technical } from "./en.ts";
import type { GlossaryText } from "./glossary-en.ts";
import type { Lang } from "./language.ts";
import type { ProtectText } from "./protect-en.ts";
import type { Messages } from "./site-en.ts";
import type { TracesText } from "./traces-en.ts";

const site: Partial<Record<Lang, Messages>> = {};
const technical: Partial<Record<Lang, Technical>> = {};

/** The text of each part, by language. */
type PartTexts = { cli: CliText; traces: TracesText; glossary: GlossaryText; protect: ProtectText };
const partTexts: { [P in TechnicalPart]: Partial<Record<Lang, PartTexts[P]>> } = {
  cli: {},
  traces: {},
  glossary: {},
  protect: {},
};
/** Each part's loader: its text in a language, from the file only that part's page needs. */
const partLoaders: { [P in TechnicalPart]: (lang: Lang) => Promise<PartTexts[P]> } = {
  cli: async (lang) =>
    lang === "sv" ? (await import("./cli-sv.ts")).cli : (await import("./cli-en.ts")).cli,
  traces: async (lang) =>
    lang === "sv"
      ? (await import("./traces-sv.ts")).traces
      : (await import("./traces-en.ts")).traces,
  glossary: async (lang) =>
    lang === "sv"
      ? (await import("./glossary-sv.ts")).glossary
      : (await import("./glossary-en.ts")).glossary,
  protect: async (lang) =>
    lang === "sv"
      ? (await import("./protect-sv.ts")).protect
      : (await import("./protect-en.ts")).protect,
};
const partsOpened = new Set<TechnicalPart>();
let technicalOpened = false;

async function loadSite(lang: Lang) {
  site[lang] ??=
    lang === "sv" ? (await import("./site-sv.ts")).sv : (await import("./site-en.ts")).en;
}

async function loadBase(lang: Lang) {
  technical[lang] ??=
    lang === "sv" ? (await import("./sv.ts")).sv.technical : (await import("./en.ts")).en.technical;
}

async function loadPart<P extends TechnicalPart>(part: P, lang: Lang) {
  const texts: Partial<Record<Lang, PartTexts[P]>> = partTexts[part];
  texts[lang] ??= await partLoaders[part](lang);
}

/** Loads the base technical text and every part opened so far, in parallel, again for any part that opened meanwhile. */
async function loadTechnicalIn(lang: Lang) {
  for (;;) {
    const wanted = [...partsOpened];
    await Promise.all([loadBase(lang), ...wanted.map((part) => loadPart(part, lang))]);
    if (partsOpened.size === wanted.length) {
      return;
    }
  }
}

/** Loads a language's text, with the technical text once /how or a page under it has started opening, so a switch never shows them in two languages. */
export async function loadLanguage(lang: Lang): Promise<void> {
  await Promise.all([loadSite(lang), technicalOpened && loadTechnicalIn(lang)]);
  if (technicalOpened) {
    await loadTechnicalIn(lang);
  }
}

/**
 * Loads the technical text of /how and the pages under it in `lang`, the language the page shows.
 * `parts` names the pages whose own text comes too (every part when it is left out), so no other
 * /how page downloads them.
 */
export async function loadTechnical(
  lang: Lang,
  parts: readonly TechnicalPart[] = ["cli", "traces", "glossary", "protect"],
): Promise<void> {
  technicalOpened = true;
  for (const part of parts) {
    partsOpened.add(part);
  }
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

function partText<P extends TechnicalPart>(part: P, lang: Lang, name: string): PartTexts[P] {
  const text = partTexts[part][lang];
  if (!text) {
    throw new Error(`${name}: ${lang} is not loaded`);
  }
  return text;
}

/** The text of /how/cli, once loadTechnical has loaded it with the "cli" part. */
export function cliTextOf(lang: Lang): CliText {
  return partText("cli", lang, "cliTextOf");
}

/** The text of the /how/traces explorer and its table, once loadTechnical has loaded it with the "traces" part. */
export function tracesText(lang: Lang): TracesText {
  return partText("traces", lang, "tracesText");
}

/** The words explained on /how/tech, once loadTechnical has loaded them with the "glossary" part. */
export function glossaryText(lang: Lang): GlossaryText {
  return partText("glossary", lang, "glossaryText");
}

/** The table /how/protection shows, once loadTechnical has loaded it with the "protect" part. */
export function protectText(lang: Lang): ProtectText {
  return partText("protect", lang, "protectText");
}
