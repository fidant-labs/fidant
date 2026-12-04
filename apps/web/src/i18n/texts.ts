// Each language's text, loaded when the page first needs it, so a visitor downloads only the
// language the page shows, and the technical text only with /how and the pages under it.

import type { CliText } from "./cli-en.ts";
import type { Technical } from "./en.ts";
import type { Lang } from "./language.ts";
import type { Messages } from "./site-en.ts";
import type { TracesText } from "./traces-en.ts";

const site: Partial<Record<Lang, Messages>> = {};
const technical: Partial<Record<Lang, Technical>> = {};
/** The parts of the technical text that one page alone needs: /how/cli's and /how/traces'. */
type Part = "cli" | "traces";
const cliText: Partial<Record<Lang, CliText>> = {};
const tracesTextOf: Partial<Record<Lang, TracesText>> = {};
const partsOpened = new Set<Part>();
let technicalOpened = false;

async function loadSite(lang: Lang) {
  site[lang] ??=
    lang === "sv" ? (await import("./site-sv.ts")).sv : (await import("./site-en.ts")).en;
}

async function loadTechnicalIn(lang: Lang) {
  technical[lang] ??=
    lang === "sv" ? (await import("./sv.ts")).sv.technical : (await import("./en.ts")).en.technical;
  if (partsOpened.has("cli")) {
    cliText[lang] ??=
      lang === "sv" ? (await import("./cli-sv.ts")).cli : (await import("./cli-en.ts")).cli;
  }
  if (partsOpened.has("traces")) {
    tracesTextOf[lang] ??=
      lang === "sv"
        ? (await import("./traces-sv.ts")).traces
        : (await import("./traces-en.ts")).traces;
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
 * `parts` names the pages whose own text comes too (everything when it is left out), so no other
 * /how page downloads them.
 */
export async function loadTechnical(
  lang: Lang,
  parts: readonly Part[] = ["cli", "traces"],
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

/** The text of /how/cli, once loadTechnical has loaded it with the "cli" part. */
export function cliTextOf(lang: Lang): CliText {
  const text = cliText[lang];
  if (!text) {
    throw new Error(`cliTextOf: ${lang} is not loaded`);
  }
  return text;
}

/** The text of the /how/traces explorer and its table, once loadTechnical has loaded it with the "traces" part. */
export function tracesText(lang: Lang): TracesText {
  const text = tracesTextOf[lang];
  if (!text) {
    throw new Error(`tracesText: ${lang} is not loaded`);
  }
  return text;
}
