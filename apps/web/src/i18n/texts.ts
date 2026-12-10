// Each language's text, loaded when the page first needs it, so a visitor downloads only the
// language the page shows, the transfer pages' and the info pages' text only with them, and the
// technical text only with /how and the pages under it.

import { SITE_PARTS, type SitePart, type TechnicalPart } from "../site-files.ts";
import type { CliText } from "./cli-en.ts";
import type { Technical } from "./en.ts";
import type { GlossaryText } from "./glossary-en.ts";
import type { Lang } from "./language.ts";
import type { ProtectText } from "./protect-en.ts";
import type { Messages } from "./site-en.ts";
import type { InfoText } from "./site-info-en.ts";
import type { TransferText } from "./site-transfer-en.ts";
import type { TracesText } from "./traces-en.ts";

/** One object per language, which the site parts join as they load, since the page's context keeps it. */
const site: Partial<Record<Lang, Messages>> = {};
const technical: Partial<Record<Lang, Technical>> = {};

type Part = TechnicalPart | SitePart;
/** The text of each part, by language. */
type PartTexts = {
  cli: CliText;
  traces: TracesText;
  glossary: GlossaryText;
  protect: ProtectText;
  transfer: TransferText;
  info: InfoText;
};
const partTexts: { [P in Part]: Partial<Record<Lang, PartTexts[P]>> } = {
  transfer: {},
  info: {},
  cli: {},
  traces: {},
  glossary: {},
  protect: {},
};
/** Each part's loader: its text in a language, from the file only that part's page needs. */
const partLoaders: { [P in Part]: (lang: Lang) => Promise<PartTexts[P]> } = {
  transfer: async (lang) =>
    lang === "sv"
      ? (await import("./site-transfer-sv.ts")).transfer
      : (await import("./site-transfer-en.ts")).transfer,
  info: async (lang) =>
    lang === "sv"
      ? (await import("./site-info-sv.ts")).info
      : (await import("./site-info-en.ts")).info,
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
const partsOpened = new Set<Part>();
let technicalOpened = false;

const isSitePart = (part: Part): part is SitePart => (SITE_PARTS as readonly Part[]).includes(part);

/** Each text file's load, by file and language, so loads that overlap share one fetch; a failed one can run again. */
const loads = new Map<string, Promise<unknown>>();
function loadOnce<T>(key: string, load: () => Promise<T>): Promise<T> {
  const running =
    loads.get(key) ??
    load().catch((error: unknown) => {
      loads.delete(key);
      throw error;
    });
  loads.set(key, running);
  return running as Promise<T>;
}

async function loadSite(lang: Lang) {
  const base = await loadOnce(`site-${lang}`, async () =>
    lang === "sv" ? (await import("./site-sv.ts")).sv : (await import("./site-en.ts")).en,
  );
  site[lang] ??= Object.assign(
    { ...base },
    ...SITE_PARTS.map((part) => partTexts[part][lang]),
  ) as Messages;
}

async function loadBase(lang: Lang) {
  technical[lang] ??= await loadOnce(`technical-${lang}`, async () =>
    lang === "sv" ? (await import("./sv.ts")).sv.technical : (await import("./en.ts")).en.technical,
  );
}

async function loadPart<P extends Part>(part: P, lang: Lang) {
  const texts: Partial<Record<Lang, PartTexts[P]>> = partTexts[part];
  texts[lang] ??= await loadOnce(`${part}-${lang}`, () => partLoaders[part](lang));
  if (isSitePart(part)) {
    Object.assign(site[lang] ?? {}, texts[lang]);
  }
}

/** Loads the base technical text once /how has opened and every part opened so far, in parallel, again for any part that opened meanwhile. */
async function loadOpenedIn(lang: Lang) {
  for (;;) {
    const wanted = [...partsOpened];
    await Promise.all([
      technicalOpened && loadBase(lang),
      ...wanted.map((part) => loadPart(part, lang)),
    ]);
    if (partsOpened.size === wanted.length) {
      return;
    }
  }
}

/** Loads a language's text, with every part and the technical text once their pages have started opening, so a switch never shows them in two languages. */
export async function loadLanguage(lang: Lang): Promise<void> {
  await Promise.all([loadSite(lang), loadOpenedIn(lang)]);
  await loadOpenedIn(lang);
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
  await loadOpenedIn(lang);
}

/**
 * Loads the site text of the pages that have a part of their own in `lang`, the language the page
 * shows, and from then on in each language a switch loads. `parts` names the parts (every part when
 * it is left out).
 */
export async function loadSiteParts(
  lang: Lang,
  parts: readonly SitePart[] = SITE_PARTS,
): Promise<void> {
  for (const part of parts) {
    partsOpened.add(part);
  }
  await loadOpenedIn(lang);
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

function partText<P extends Part>(part: P, lang: Lang, name: string): PartTexts[P] {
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

/** The text of the /how/traces explorer, once loadTechnical has loaded it with the "traces" part. */
export function tracesText(lang: Lang): TracesText {
  return partText("traces", lang, "tracesText");
}

/** The words explained on /how/tech, once loadTechnical has loaded them with the "glossary" part. */
export function glossaryText(lang: Lang): GlossaryText {
  return partText("glossary", lang, "glossaryText");
}

/** The table /how/risks shows, once loadTechnical has loaded it with the "protect" part. */
export function protectText(lang: Lang): ProtectText {
  return partText("protect", lang, "protectText");
}
