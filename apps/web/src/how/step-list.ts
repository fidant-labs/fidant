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
  | { section: keyof Technical["sections"]; art?: ArtId }
  | {
      [G in keyof Modes]: { modes: G; cards: ReadonlyArray<keyof Modes[G]["items"] & ArtId> };
    }[keyof Modes]
  | { table: "protect" | "data" | "linkRisks" }
  | { glossary: true }
  | { explorer: true };

/** The /how steps in order: their text on /how, their English URL slug (the Swedish one is in SWEDISH_PATHS), drawing and technical detail. */
export const STEPS = [
  {
    id: "stays",
    slug: "file",
    art: "stays",
    detail: [
      { section: "parts", art: "parts" },
      { modes: "send", cards: ["file", "secret"] },
      { section: "secret" },
      { section: "slack" },
      { section: "command" },
    ],
  },
  {
    id: "encryption",
    slug: "encryption",
    art: "layers",
    detail: [{ section: "keys", art: "keys" }, { section: "layers" }],
  },
  {
    id: "link",
    slug: "link",
    art: "link",
    detail: [
      { modes: "link", cards: ["link"] },
      { section: "link" },
      { table: "linkRisks" },
      { section: "recipients", art: "recipients" },
    ],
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
}>;

export type Step = (typeof STEPS)[number];

/** The step a /how/<slug> path names, or undefined for /how itself and unknown slugs. */
export function howStep(path: string): Step | undefined {
  const slug = /^\/how\/([a-z]+)\/?$/.exec(path)?.[1];
  return STEPS.find((step) => step.slug === slug);
}

/** The pages in the side menu of /how, /security and the pages under /how, by English path, in two groups. Previous and next follow this order. */
export const DOCS = {
  start: ["/how", "/how/use", "/security"],
  apps: ["/how/slack", "/how/cli"],
  depth: ["/how/overview", ...STEPS.map((step) => `/how/${step.slug}`)],
} as const;

/** The docs pages under /how that are no step: how to use Fidant, its Slack app, its command and the steps' overview. */
export const DOC_PAGE = /^\/how\/(use|slack|cli|overview)\/?$/;
