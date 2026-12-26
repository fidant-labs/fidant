// What the request page's one bottom bar says of all its links, and the traces it shows.

import type { TransferText } from "../../i18n/site-transfer-en.ts";
import { keepOpen } from "../../lib/keep-open.ts";
import type { TraceLog } from "../../lib/trace-log.ts";
import { barOf, holdsUnsaved, type View } from "../receive/view.ts";

/** What each receive page on the request page tells the bar. */
export type LinkPage = { view: View; traces: TraceLog };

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

/** What the person has to do on a link now, if anything. */
function needOf(t: TransferText, { compare, unsaved, pages }: BarLink): string | undefined {
  if (compare) {
    return t.receive.bar.check;
  }
  if (unsaved || pages.some(({ view }) => holdsUnsaved(view))) {
    return t.receive.saveFile;
  }
  const asking = pages.find(({ view }) => ["offer", "save", "refused", "failed"].includes(view.s));
  return asking && barOf(t, asking.view).main;
}

/** The bar's text and state, or undefined without a bar. `link`: the first in the list that needs the person. */
export function requestBar(t: TransferText, links: readonly BarLink[]) {
  const [only] = links;
  if (!only) {
    return undefined;
  }
  if (links.length === 1) {
    const page = only.pages.find(({ view }) => view.s === "receiving") ?? only.pages[0];
    return page && { ...barOf(t, page.view), link: undefined };
  }
  const own = links.map((link) => ({
    ...link,
    need: needOf(t, link),
    bars: link.pages.map(({ view }) => barOf(t, view)),
  }));
  const link = own.find(({ need }) => need !== undefined);
  const count = links.filter(({ done }) => done).length;
  const done = count === links.length && !link;
  const counted = t.request.bar.count(count, links.length);
  const gone = own.map(({ done, bars }) =>
    done ? 1 : Math.max(0, ...bars.map(({ progress }) => progress)),
  );
  // A group may have stopped with nothing received, so it says nothing was checked.
  const checked = links.some(({ group }) => group) ? undefined : t.receive.bar.checked;
  return {
    main: link?.need ?? (done ? t.request.bar.done : counted),
    sub: link ? counted : done ? checked : keepOpen(t),
    done,
    waiting: !link && own.some(({ bars }) => bars.some(({ waiting }) => waiting)),
    progress: gone.reduce((sum, each) => sum + each, 0) / links.length,
    link,
  };
}

/** Each link's traces, under its name once there are several; those of a group's pages in one list by time. */
export function linkTraces(links: readonly BarLink[]): { name?: string; log: TraceLog }[] {
  return links.flatMap(({ name, pages }) => {
    const [first] = pages;
    const entries = pages.flatMap(({ traces }) => traces.entries).sort((a, b) => a.at - b.at);
    return first ? [{ ...(links.length > 1 && { name }), log: { ...first.traces, entries } }] : [];
  });
}
