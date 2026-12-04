// The /how steps and the page each path shows, apart from their components (steps.tsx), so the
// main script can name the /how pages without loading them.

import type { Technical } from "../i18n/en.ts";
import type { Messages } from "../i18n/site-en.ts";
import type { ArtId } from "./Drawing.tsx";

type Modes = Technical["modes"];

/**
 * A piece of a step's detail: a text section, with a drawing unless the step's own drawing already
 * shows it; a group of mode cards (each drawn with the drawing of the same name); a table; or the
 * word list.
 */
export type Block =
  | {
      section: keyof Technical["sections"];
      art?: ArtId;
      /** Only the short answer and a link to the page that has the rest, named by its text's key. */
      brief?: "slack";
    }
  | {
      [G in keyof Modes]: { modes: G; cards: ReadonlyArray<keyof Modes[G]["items"] & ArtId> };
    }[keyof Modes]
  | { table: "protect" | "data" }
  | { glossary: true }
  | { explorer: true };

/** The /how steps in order: their text on /how, their English URL slug (the Swedish one is in SWEDISH_PATHS), drawing and technical detail. */
export const STEPS = [
  {
    id: "stays",
    slug: "file",
    art: "stays",
    detail: [
      { section: "onComputer", art: "keys" },
      { section: "sentFile", art: "file" },
    ],
    more: ["architecture"],
  },
  {
    id: "secret",
    slug: "secret",
    art: "secret",
    detail: [{ section: "onComputerSecret", art: "keys" }, { section: "sentSecret" }],
    more: ["sharing-secrets"],
  },
  {
    id: "encryption",
    slug: "encryption",
    art: "layers",
    detail: [
      { section: "encLocks" },
      { section: "encKey", art: "keys" },
      { section: "encChanged", art: "frames" },
    ],
    more: ["keys"],
  },
  {
    id: "link",
    slug: "link",
    art: "link",
    detail: [
      { section: "linkParts" },
      { section: "linkPerPerson", art: "recipients" },
      { section: "linkWho", art: "keys" },
    ],
    more: ["recipients"],
  },
  { id: "open", slug: "connect", art: "open", detail: [{ section: "signal", art: "signal" }] },
  {
    id: "direct",
    slug: "direct",
    art: "direct",
    detail: [{ modes: "route", cards: ["local", "stun"] }, { section: "travel" }],
  },
  {
    id: "relay",
    slug: "relay",
    art: "relay",
    detail: [
      { modes: "route", cards: ["relay", "norelay"] },
      { section: "relaying" },
      { section: "norelay" },
    ],
  },
  { id: "transfer", slug: "transfer", art: "frames", detail: [{ section: "frames" }] },
  { id: "verification", slug: "verification", art: "check", detail: [{ section: "check" }] },
  { id: "masking", slug: "masking", art: "padding", detail: [{ section: "padding" }] },
  {
    id: "never",
    slug: "traces",
    art: "never",
    detail: [{ explorer: true }, { table: "data" }],
  },
  {
    id: "protection",
    slug: "protection",
    art: "site",
    detail: [
      { table: "protect" },
      { section: "site" },
      { section: "limits" },
      { section: "planned" },
    ],
  },
  { id: "tech", slug: "tech", art: "parts", detail: [{ glossary: true }] },
] as const satisfies ReadonlyArray<{
  id: keyof Messages["how"]["sections"];
  slug: string;
  art: ArtId;
  detail: ReadonlyArray<Block>;
  /** The Details pages to read more on, linked at the end of the step's page. */
  more?: ReadonlyArray<DetailPage["slug"]>;
}>;

export type Step = (typeof STEPS)[number];

/** The step a /how/<slug> path names, or undefined for /how itself and unknown slugs. */
export function howStep(path: string): Step | undefined {
  const slug = /^\/how\/([a-z]+)\/?$/.exec(path)?.[1];
  return STEPS.find((step) => step.slug === slug);
}

/**
 * The Details pages: the full technical text of the sections whose step pages show only a short
 * answer. A step's section with a short answer links to the page here that holds it. English URL
 * slug (the Swedish one is in SWEDISH_PATHS), the sections in order, and a drawing for each.
 */
export const DETAILS = [
  { slug: "architecture", sections: [{ section: "parts", art: "parts" }] },
  { slug: "sharing-secrets", sections: [{ section: "secret", art: "secret" }] },
  {
    slug: "recipients",
    sections: [
      { section: "link", art: "link" },
      { section: "recipients", art: "recipients" },
    ],
  },
  {
    slug: "keys",
    sections: [
      { section: "keys", art: "keys" },
      { section: "layers", art: "layers" },
    ],
  },
] as const satisfies ReadonlyArray<{
  slug: string;
  sections: ReadonlyArray<{ section: keyof Technical["sections"]; art?: ArtId }>;
}>;

export type DetailPage = (typeof DETAILS)[number];

/** The Details page that holds a section's full text, if it has one. */
export function detailOf(section: keyof Technical["sections"]): DetailPage | undefined {
  return DETAILS.find((page) => page.sections.some((s) => s.section === section));
}

/** The pages in the side menu of /how, /security and the pages under /how, by English path, in groups. Previous and next follow this order. */
export const DOCS = {
  start: ["/how", "/how/use", "/security"],
  apps: ["/how/slack", "/how/cli"],
  depth: ["/how/overview", ...STEPS.map((step) => `/how/${step.slug}`)],
  details: DETAILS.map((page) => `/how/${page.slug}`),
} as const;

/** The docs pages under /how that are no step: how to use Fidant, its Slack app, its command, the steps' overview and the Details pages. */
export const DOC_PAGE = new RegExp(
  `^/how/(use|slack|cli|overview|${DETAILS.map((page) => page.slug).join("|")})/?$`,
);
