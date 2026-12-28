// What the request page's one bottom bar says of all its links, and the traces it shows.

import type { NamedLogs } from "../../components/TraceDrawer.tsx";
import type { TransferText } from "../../i18n/site-transfer-en.ts";
import { keepOpen } from "../../lib/keep-open.ts";
import { createTraceLog } from "../../lib/trace-log.ts";
import { barOf, holdsUnsaved, type LinkPage } from "../receive/view.ts";

export type BarLink = {
  key: number;
  name: string;
  group: boolean;
  /** Its answer has arrived, or a group stopped collecting. */
  done: boolean;
  /** Its safety number waits for an answer. */
  compare: boolean;
  /** A group that stopped collecting still has a file to download. */
  unsaved: boolean;
  /** A one-person link's page, once it has made its request, or a group's, none once it stopped. */
  pages: readonly LinkPage[];
};

/** Whether the page holds back a reply: an offer, a text, or a file that may not be saved. */
export const holdsBack = ({ view, held }: LinkPage): boolean =>
  held &&
  (view.s === "offer" ||
    (view.s === "done" &&
      (view.blob !== undefined || view.items?.some(({ blob, saved }) => blob && !saved) === true)));

/** What a link may need the person for, the most pressing first: each gives the bar's words, or undefined. */
const NEEDS: readonly ((t: TransferText, link: BarLink) => string | undefined)[] = [
  (t, { compare }) => (compare ? t.receive.bar.check : undefined),
  (t, { pages }) => {
    const asking = pages.find(
      (page) => page.view.s === "save" || (page.view.s === "offer" && !page.held),
    );
    return asking && barOf(t, asking.view).main;
  },
  (t, { unsaved, pages }) =>
    unsaved || pages.some((page) => holdsUnsaved(page.view) && !page.held)
      ? t.receive.saveFile
      : undefined,
  (t, { pages }) => {
    const ended = pages.find(({ view }) => view.s === "refused" || view.s === "failed");
    return pages.some(holdsBack) ? t.request.bar.held : ended && barOf(t, ended.view).main;
  },
];

/** The bar's text and state, or undefined without a bar. `link`: the one that needs the person most, the first in the list of those. */
export function requestBar(t: TransferText, links: readonly BarLink[]) {
  const [only] = links;
  if (!only) {
    return undefined;
  }
  if (links.length === 1) {
    const page = only.pages.find(({ view }) => view.s === "receiving") ?? only.pages[0];
    return page && { ...barOf(t, page.view, page.held), link: undefined };
  }
  const needs = NEEDS.flatMap((need) =>
    links.flatMap((link) => {
      const main = need(t, link);
      return main === undefined ? [] : [{ main, link }];
    }),
  );
  const [first] = needs;
  const count = links.filter(
    (link) => link.done && !needs.some((need) => need.link === link),
  ).length;
  const done = count === links.length;
  const counted = t.request.bar.count(count, links.length);
  const bars = links.map(({ pages }) => pages.map(({ view }) => barOf(t, view)));
  const gone = links.map((link, i) =>
    link.done ? 1 : Math.max(0, ...(bars[i] ?? []).map(({ progress }) => progress)),
  );
  // A group may have stopped with nothing received, so it says nothing was checked.
  const checked = links.some(({ group }) => group) ? undefined : t.receive.bar.checked;
  return {
    main: first?.main ?? (done ? t.request.bar.done : counted),
    sub: first ? counted : done ? checked : keepOpen(t),
    done,
    waiting: !first && bars.flat().some(({ waiting }) => waiting),
    progress: gone.reduce((sum, each) => sum + each, 0) / links.length,
    link: first?.link,
  };
}

/** Each link's traces, under its name once there are several; those of a group's pages in one list by time. */
export function linkTraces(links: readonly BarLink[]): NamedLogs {
  const logs = links.flatMap(({ key, name, pages }) => {
    const [first] = pages;
    const entries = pages.flatMap(({ traces }) => traces.entries).sort((a, b) => a.at - b.at);
    return first
      ? [{ key, ...(links.length > 1 && { name }), log: { ...first.traces, entries } }]
      : [];
  });
  return logs.length > 0 ? logs : [{ log: createTraceLog("recipient") }];
}
