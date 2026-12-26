// The /how steps and the page each path shows, apart from their components (steps.tsx), so the
// main script can name the /how pages without loading them.

import type { Technical } from "../../i18n/en.ts";
import type { ArtId } from "./Drawing.tsx";

/**
 * A piece of a step's or a Details page's content: a text section with an optional drawing (every
 * section on a step page has its own, which step-list.test.ts checks), the risk table, the word
 * list, or the trace explorer.
 */
export type Block =
  | {
      section: keyof Technical["sections"];
      art?: ArtId;
    }
  | { table: "protect" }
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
    detail: [
      { section: "onComputerSecret", art: "keys" },
      { section: "sentSecret", art: "padding" },
    ],
    more: ["sharing-secrets", "masking"],
  },
  {
    id: "encryption",
    slug: "encryption",
    art: "layers",
    detail: [
      { section: "encLocks", art: "locks" },
      { section: "encKey", art: "keys" },
      { section: "encChanged", art: "frames" },
    ],
    more: ["keys", "transfer", "verification"],
  },
  {
    id: "link",
    slug: "link",
    art: "link",
    detail: [
      { section: "linkParts", art: "linkParts" },
      { section: "linkPerPerson", art: "recipients" },
      { section: "linkWho", art: "keys" },
    ],
    more: ["recipients"],
  },
  {
    id: "open",
    slug: "connect",
    art: "open",
    detail: [
      { section: "connFind", art: "pair" },
      { section: "connMessages", art: "signal" },
      { section: "connNumber", art: "number" },
      { section: "connDrop", art: "reconnect" },
    ],
    more: ["connecting"],
  },
  {
    id: "direct",
    slug: "direct",
    art: "direct",
    detail: [
      { section: "dirLocal", art: "local" },
      { section: "dirPublic", art: "stun" },
      { section: "dirSees", art: "seen" },
    ],
    more: ["routes"],
  },
  {
    id: "relay",
    slug: "relay",
    art: "relay",
    detail: [
      { section: "relWhen", art: "stun" },
      { section: "relAllow", art: "norelay" },
      { section: "relSees", art: "never" },
      { section: "relOff", art: "budget" },
    ],
    more: ["relaying", "masking"],
  },
  {
    id: "never",
    slug: "traces",
    art: "never",
    detail: [
      { section: "trServer", art: "parts" },
      { section: "trAws", art: "counts" },
      { section: "trBrowsers", art: "stays" },
      { explorer: true },
    ],
  },
  {
    id: "protection",
    slug: "protection",
    art: "site",
    detail: [
      { section: "protSafe", art: "layers" },
      { section: "protSite", art: "never" },
      { section: "protLimits", art: "limits" },
      { section: "protPlanned", art: "check" },
    ],
    more: ["risks"],
  },
] as const satisfies ReadonlyArray<{
  id: keyof Technical["how"]["sections"];
  slug: string;
  art: ArtId;
  detail: ReadonlyArray<Block>;
  /** The Details pages to read more on, linked at the end of the step's page. */
  more?: ReadonlyArray<DetailPage["slug"]>;
}>;

export type Step = (typeof STEPS)[number];

/** The step a /how/<slug> path names, or undefined for /how itself and unknown slugs. */
export function howStep(path: string): Step | undefined {
  const slug = /^\/how\/([a-z-]+)\/?$/.exec(path)?.[1];
  return STEPS.find((step) => step.slug === slug);
}

/**
 * The Details pages: the full technical text of the sections that the step pages only summarise
 * as lists. English URL slug (the Swedish one is in SWEDISH_PATHS), each page's blocks in order (a section may have a drawing).
 */
export const DETAILS = [
  { slug: "tech", detail: [{ glossary: true }] },
  { slug: "architecture", detail: [{ section: "parts", art: "parts" }] },
  { slug: "sharing-secrets", detail: [{ section: "secret", art: "secret" }] },
  {
    slug: "recipients",
    detail: [
      { section: "link", art: "link" },
      { section: "recipients", art: "recipients" },
      { section: "request" },
    ],
  },
  { slug: "connecting", detail: [{ section: "signal", art: "signal" }] },
  {
    slug: "relaying",
    detail: [
      { section: "relaying", art: "relay" },
      { section: "norelay", art: "norelay" },
    ],
  },
  {
    slug: "routes",
    detail: [
      { section: "travel", art: "direct" },
      { section: "routesDirect", art: "stun" },
    ],
  },
  {
    slug: "risks",
    detail: [
      { table: "protect" },
      { section: "site", art: "site" },
      { section: "limits" },
      { section: "planned" },
    ],
  },
  { slug: "transfer", detail: [{ section: "frames", art: "frames" }] },
  { slug: "verification", detail: [{ section: "check", art: "check" }] },
  { slug: "masking", detail: [{ section: "padding", art: "padding" }] },
  {
    slug: "keys",
    detail: [
      { section: "keys", art: "keys" },
      { section: "layers", art: "layers" },
    ],
  },
] as const satisfies ReadonlyArray<{
  slug: string;
  detail: ReadonlyArray<Block>;
}>;

export type DetailPage = (typeof DETAILS)[number];

/** The pages in the side menu of /how and the pages under it, by English path, in groups. Previous and next follow this order. */
export const DOCS = {
  start: ["/how", "/how/send", "/how/request"],
  apps: ["/how/slack", "/how/cli"],
  depth: ["/how/overview", ...STEPS.map((step) => `/how/${step.slug}`)],
  details: DETAILS.map((page) => `/how/${page.slug}`),
} as const;

const MOVED =
  /^#(?:(stays|encryption|open|relay|never|protection)|(transfer|verification|masking))$/;

/**
 * Where a section that /how had before the introduction took its address is now, or undefined.
 * `#link` and `#direct` stay on /how: the introduction has its own sections with those names.
 * `#tech` stays too: its page loads the glossary's text, which only that page's address may ask for.
 */
export function movedSection(path: string, hash: string): string | undefined {
  const [, step, detail] = (/^\/how\/?$/.test(path) && MOVED.exec(hash)) || [];
  return step ? `/how/overview#${step}` : detail && `/how/${detail}`;
}

/** The docs pages under /how that are no step: the Send and Request guides, the Slack app's and the CLI's pages, the steps' overview and the Details pages. */
export const DOC_PAGE = new RegExp(
  `^/how/(send|request|slack|cli|overview|${DETAILS.map((page) => page.slug).join("|")})/?$`,
);
