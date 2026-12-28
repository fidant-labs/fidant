// What the request page's one bottom bar says of all its links, and the traces it shows.

import type { NamedLogs } from "../../components/TraceDrawer.tsx";
import type { TransferText } from "../../i18n/site-transfer-en.ts";
import type { TransferStatus } from "../../lib/favicon.ts";
import { keepOpen } from "../../lib/keep-open.ts";
import { createTraceLog } from "../../lib/trace-log.ts";
import { barOf, holdsBack, holdsUnsaved, type LinkPage } from "../receive/view.ts";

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

/** Whether the link still needs the tab: it isn't done, and no Decline has ended its wait (decision 0247). */
export const waits = ({ done, pages }: BarLink): boolean =>
  !done && !pages.some(({ view }) => view.s === "declined");

/** What the tab hears of a link whose card says `status`: also whether what arrived is held back or left to download. */
export const tabStatus = (
  status: TransferStatus,
  unsaved: boolean,
  pages: readonly LinkPage[],
): TransferStatus =>
  status !== "done" ? status : pages.some(holdsBack) ? "held" : unsaved ? "unsaved" : "done";

/** What a link may need the person for, the most pressing first: each gives the bar's words, or undefined. */
const NEEDS: readonly ((t: TransferText, link: BarLink) => string | undefined)[] = [
  (t, { compare }) => (compare ? t.receive.bar.check : undefined),
  (t, { pages }) => {
    const asking = pages.find(
      (page) => (page.view.s === "save" || page.view.s === "offer") && !page.held,
    );
    return asking && barOf(t, asking.view).main;
  },
  (t, { unsaved, pages }) =>
    unsaved || pages.some((page) => holdsUnsaved(page.view) && !page.held)
      ? t.receive.saveFile
      : undefined,
  (t, { pages }) =>
    pages.some(holdsBack)
      ? t.request.bar.held
      : pages.some(({ view }) => view.s === "refused" || view.s === "failed")
        ? t.receive.bar.stopped
        : undefined,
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
  const bars = links.map(({ pages }) => pages.map(({ view, held }) => barOf(t, view, held)));
  const gone = links.map((link, i) =>
    link.done && !link.pages.some(holdsBack)
      ? 1
      : Math.max(0, ...(bars[i] ?? []).map(({ progress }) => progress)),
  );
  // A group may have stopped with nothing received, so it says nothing was checked.
  const checked = links.some(({ group }) => group) ? undefined : t.receive.bar.checked;
  return {
    main: first?.main ?? (done ? t.request.bar.done : counted),
    sub: first ? counted : done ? checked : links.some(waits) ? keepOpen(t) : undefined,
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
