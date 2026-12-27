// The bar at the bottom of the send, receive, request and submit pages: what the page is doing, its
// progress, Notify me and the traces. BarShell is what they all share. PageBar fills it for every
// page but the send page, which fills the shell itself.

import type { ComponentChildren, ComponentProps } from "preact";
import { Button } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import type { Hash } from "../lib/use-prepared.ts";
import { Icon } from "./icons.tsx";
import { NotifyMe, type NotifyMeState } from "./NotifyMe.tsx";
import { type NamedLogs, TraceDrawer } from "./TraceDrawer.tsx";

type Facts = ReadonlyArray<readonly [string, ComponentChildren]>;

/** A file's facts for the traces panel: its size, once known for all that goes, its type and its hash. */
export function fileFacts(
  t: Messages,
  file: { size: number; type: string },
  withSize: boolean,
  hash: Hash,
): Facts {
  return [
    ...(withSize ? [[t.common.size, t.format.bytes(file.size)] as const] : []),
    [t.common.type, file.type || t.common.typeMissing],
    ["SHA-256", hash.status === "ready" ? <code>{hash.hex}</code> : t.send.hashPending],
  ];
}

export function BarShell({
  done,
  progress,
  traces,
  facts,
  visible,
  children,
}: {
  /** Everything has arrived: the bar turns green. */
  done: boolean;
  /** How much has gone, from 0 to 1, or undefined for an empty track. */
  progress: number | undefined;
  traces: NamedLogs;
  /** The file's facts for the traces panel. The file's name never shows there. */
  facts: Facts;
  visible: boolean;
  /** The row's text and what stands beside it. */
  children: ComponentChildren;
}) {
  return (
    // Over the whole page, so the bar sticks to the window's end, or in a small window (--bars-fit in
    // styles.css) ends the page.
    <div class="pointer-events-none absolute inset-0 flex flex-col justify-end">
      <div
        data-page-bar
        data-shown={visible || undefined}
        // White on emerald-700 is 5.5:1.
        class={`pointer-events-auto sticky bottom-[min(0rem,var(--bars-fit))] z-40 overflow-hidden bg-background/80 px-4 py-1.5 backdrop-blur-xl transition-colors duration-700 motion-reduce:transition-none ${done ? "text-white" : ""}`}
      >
        {/* The green that takes the bar once everything has arrived. It waits above the bar and
          slides down from the progress line, its soft lower edge first; 60 % of its height is
          solid, which covers the whole bar when it has landed. */}
        <div
          class={`absolute inset-x-0 top-0 h-[170%] bg-linear-to-b from-emerald-700 from-60% to-transparent transition-transform duration-700 ease-out motion-reduce:transition-none ${done ? "translate-y-0" : "-translate-y-full"}`}
          aria-hidden="true"
        />
        {/* The bar's top edge: a track that fills with what has gone. It is always there, and stays
          full in a lighter green once done, so the bar never changes height. */}
        <div class="absolute inset-x-0 top-0 h-1 bg-border" aria-hidden="true">
          {progress !== undefined && (
            <div
              class={`h-full transition-[width,background-color] motion-reduce:transition-none ${done ? "bg-emerald-400" : "bg-emerald-600"}`}
              style={{ width: `${progress * 100}%` }}
            />
          )}
        </div>
        {/* The row with the text and Notify me is centred with the page's column, at most as wide;
          the Traces button is at the bar's right edge. On a phone the row takes what the button
          leaves. */}
        <div class="relative grid grid-cols-[1fr_minmax(0,36rem)_1fr] items-center">
          {/* As tall at every step: two lines of text with room around them, and three lines, which a
            phone beside Notify me needs, in the same height with less room. */}
          <div
            data-bar-row
            class="col-start-2 flex min-h-[3.95rem] min-w-0 flex-wrap items-center justify-end gap-2 sm:gap-3"
          >
            {children}
          </div>
          {/* At the bar's end on every step. */}
          <div class="col-start-3 flex justify-end pl-2 sm:pl-3">
            <TraceDrawer onGreen={done} visible={visible} traces={traces} facts={facts} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** A button on the bar once it is green, in NotifyMe's cell. */
export function DoneButton(props: Pick<ComponentProps<typeof Button>, "onClick" | "children">) {
  return (
    <Button
      size="sm"
      // On a phone it wraps to two short rows rather than squeezing the bar's text,
      // narrow enough that the done text beside it keeps to three rows at 320 px.
      className="col-start-1 row-start-1 bg-white text-emerald-800 hover:bg-white/90 focus-visible:border-white focus-visible:ring-white/60 max-sm:max-w-28 max-sm:px-2 max-sm:py-1 max-sm:leading-tight max-sm:wrap-anywhere"
      {...props}
    />
  );
}

/** What the bar's text says of a lost server, in place of the line after it, in a window where the LostServer bar has scrolled away (styles.css). */
export function LostLine() {
  const { t } = useI18n();
  return (
    <span data-lost-line class="font-normal text-muted-foreground">
      {t.receive.problems.server.title}
    </span>
  );
}

/** The bar's text above the step's cards, in a small window where the bar itself waits at the page's end. Hidden from screen readers, which hear it elsewhere on the page. */
export function SmallWindowStatus({ children }: { children: ComponentChildren }) {
  return (
    <div
      data-bar-text
      aria-hidden="true"
      class="max-h-[clamp(0rem,-1*var(--bars-fit),99rem)] overflow-hidden text-[0.9rem] font-medium"
    >
      <p class="m-0 py-3">{children}</p>
    </div>
  );
}

export function PageBar({
  main,
  sub,
  done,
  waiting,
  progress,
  traces,
  facts,
  visible,
  notifyMe,
  action,
}: {
  main: string;
  sub: ComponentChildren;
  /** Everything has arrived: the bar turns green. */
  done: boolean;
  /** Something is on its way, so Notify me is worth offering. */
  waiting: boolean;
  /** How much has gone, from 0 to 1. */
  progress: number;
  traces: NamedLogs;
  /** The file's facts for the traces panel. The file's name never shows there. */
  facts: Facts;
  visible: boolean;
  notifyMe: NotifyMeState;
  /** A button in Notify me's place. */
  action?: ComponentChildren;
}) {
  return (
    <BarShell
      done={done}
      progress={progress > 0 ? progress : undefined}
      traces={traces}
      facts={facts}
      visible={visible}
    >
      {/* The step's heading says the same, so this is no live region. */}
      <p class="m-0 flex min-w-0 flex-[1_1_7rem] items-center gap-3 text-[0.9rem] leading-snug font-medium hyphens-auto wrap-anywhere">
        {done ? (
          <Icon name="check" class="size-4 flex-none" />
        ) : (
          <span class="flex size-4 flex-none items-center justify-center" aria-hidden="true">
            <span
              class={
                waiting
                  ? "size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
                  : "size-2 rounded-full bg-muted-foreground"
              }
            />
          </span>
        )}
        <span class="min-w-0">
          <span class="block">{main}</span>
          {!done && <LostLine />}
          {sub && (
            <span class={`block font-normal ${done ? "" : "text-muted-foreground"}`}>{sub}</span>
          )}
        </span>
      </p>
      {(notifyMe.canAsk || notifyMe.answer || action) && (
        <NotifyMe notifyMe={notifyMe} waiting={waiting} done={done || !!action}>
          {action}
        </NotifyMe>
      )}
    </BarShell>
  );
}
