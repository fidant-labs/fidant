// The traces in the bar at the bottom of the send, receive, request and submit pages: the button, and the panel or drawer it opens.

import { cn } from "cn";
import { type ComponentChildren, createPortal, Fragment } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge } from "#components/ui/badge";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import { describeTrace } from "../lib/format.ts";
import { type TraceLog as Log, tracesLeft, type Who } from "../lib/trace-log.ts";
import { Icon } from "./icons.tsx";

export type NamedLogs = ReadonlyArray<{ name?: string; log: Log }>;

function Facts({ rows }: { rows: ReadonlyArray<readonly [string, ComponentChildren]> }) {
  return (
    <dl class="mt-3 grid gap-2">
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt class="text-muted-foreground">{term}</dt>
          <dd class="m-0 wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// One colour per holder, light and dark, each at least 4.5:1 for text-xs (WCAG 1.4.3). The word
// on the pill carries the meaning; the colour only helps tell holders apart.
const WHO_CLASSES: Record<Who, string> = {
  server: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  relay: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
  cdn: "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
  sender: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  recipient: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  connection: "bg-muted text-foreground",
};

/**
 * This page's traces, oldest first, each with when this page saw it, who holds it and where, what
 * it is and for how long. Screen readers hear a line as "14:02:11 Server, Memory, lasted 29 s: Link
 * ID abc123…". No live region: a line per signaling message would flood a screen reader.
 */
function TraceLog({ log }: { log: Log }) {
  const { t, lang } = useI18n();
  return (
    <>
      {log.entries.length === 0 ? (
        <p class="mt-3 mb-0">{t.traces.empty}</p>
      ) : (
        <ol class="mt-3 mb-0 grid list-none gap-2 p-0">
          {log.entries.map((entry, index) => {
            const line = describeTrace(entry, log.role, lang);
            return (
              // Keyed by index: lines only change or drop off the front, and hold no state of their own.
              <li key={index} class="wrap-anywhere">
                {/* The first line: when, who, where and for how long, at the right edge even when it wraps; the text goes under it. */}
                <span class="flex flex-wrap items-baseline gap-x-2">
                  <time
                    datetime={new Date(entry.at).toISOString()}
                    class="text-muted-foreground tabular-nums"
                  >
                    {line.time}
                  </time>{" "}
                  {/* The marker that starts a new transfer holds nothing, so it has no pills or duration. */}
                  {line.who && (
                    <>
                      <Badge variant="secondary" className={WHO_CLASSES[line.who.kind]}>
                        {line.who.text}
                      </Badge>
                      <span class="sr-only">, </span>
                      {line.where !== undefined && (
                        <>
                          <Badge variant="outline">{line.where}</Badge>
                          <span class="sr-only">, </span>
                        </>
                      )}
                      <span class="ms-auto text-end text-muted-foreground">{line.duration}</span>
                    </>
                  )}
                </span>
                <span class="sr-only">: </span>
                <span class="block">{line.what}</span>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

/** Tailwind's `lg`, from which the traces are a panel beside the page; styles.css uses the same width. */
const WIDE = "(min-width: 64rem)";

/** Whether a media query matches, following changes. False while the build prerenders a page, which has no screen. */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof matchMedia === "function" && matchMedia(query).matches,
  );
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/**
 * Whether the traces panel is open on a wide screen, shared by every page's TraceDrawer, so
 * switching between pages (a file and a secret) keeps it open.
 */
let panelOpen = false;
const panelListeners = new Set<(open: boolean) => void>();

function setPanelOpen(open: boolean) {
  panelOpen = open;
  for (const listener of panelListeners) {
    listener(open);
  }
}

function usePanelOpen(): boolean {
  const [open, setOpen] = useState(panelOpen);
  useEffect(() => {
    setOpen(panelOpen);
    panelListeners.add(setOpen);
    return () => {
      panelListeners.delete(setOpen);
    };
  }, []);
  return open;
}

/** A page's "Traces": an icon button, for its bottom bar, that shows and hides the file facts and the trace log, in a panel beside the page on a wide screen and in a drawer on a narrower one. */
export function TraceDrawer({
  facts,
  visible,
  onGreen,
  traces,
}: {
  /** This page's trace logs, shown under the file facts, each under its link's name if it has one. */
  traces: NamedLogs;
  /** The file's facts, shown above the log; empty for a secret. */
  facts: ReadonlyArray<readonly [string, ComponentChildren]>;
  /** False while the page is hidden. A hidden page closes the drawer, so it never shows over the next page, and drops its panel, which is outside the page. */
  visible: boolean;
  /** True while the bar behind the button is green, with white text. */
  onGreen: boolean;
}) {
  const { t } = useI18n();
  const left = traces.reduce((sum, { log }) => sum + tracesLeft(log), 0);
  const name = t.traces.button(left);
  // Never modal. On a wide screen the button shows it as a panel beside the page,
  // until the button or Close hides it; on a narrower one it opens a drawer over the page, with a
  // scrim and a scroll lock (styles.css) of our own.
  const wide = useMediaQuery(WIDE);
  // The panel is shared by the pages, so it stays open when another page with traces shows; the
  // drawer is this page's, and closes when the page hides.
  const pinned = usePanelOpen();
  const [drawer, setDrawer] = useState(false);
  const open = visible && (wide ? pinned : drawer);
  // A panel carried over from another page shows at once, without sliding in again.
  // Decided while rendering, not in an effect, so the panel's first frame already has it.
  const carried = useRef(visible && panelOpen);
  const shownBefore = useRef(visible);
  if (shownBefore.current !== visible) {
    shownBefore.current = visible;
    carried.current = visible && panelOpen;
  }
  // App's slot beside the pages, which holds the panel on a wide screen. Read at once, so a page
  // that mounts with the panel open puts it in the slot from its first frame.
  const [slot, setSlot] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : document.getElementById("traces-slot"),
  );
  useEffect(() => setSlot(document.getElementById("traces-slot")), []);
  useEffect(() => {
    // A hidden page closes the drawer, so it never shows over the next page.
    if (!visible) {
      setDrawer(false);
    }
  }, [visible]);
  const wideBefore = useRef(wide);
  useEffect(() => {
    // Crossing lg swaps the panel and the drawer, so neither opens on its own after the other was
    // used. Only on a change: a page that mounts later must not close the panel another page opened.
    if (wideBefore.current === wide) {
      return;
    }
    wideBefore.current = wide;
    setDrawer(false);
    setPanelOpen(false);
  }, [wide]);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  // Closed, the sheet stays until it has slid out; a hidden page drops it at once.
  const [shown, setShown] = useState(open);
  useLayoutEffect(() => {
    if (open) {
      setShown(true);
    } else if (!visible || !panel.current || panel.current.getAnimations().length === 0) {
      setShown(false);
    }
  }, [open, visible]);
  const setOpen = (next: boolean, refocus = true) => {
    carried.current = false;
    // Only focus left in the sheet, or on nothing, goes back to the button.
    const active = document.activeElement;
    if (
      !next &&
      refocus &&
      (!active || active === document.body || panel.current?.contains(active))
    ) {
      button.current?.focus();
    }
    if (wide) {
      setPanelOpen(next);
    } else {
      setDrawer(next);
    }
  };
  // The drawer takes the focus; the panel beside the page doesn't.
  useEffect(() => {
    if (open && !wide) {
      closeButton.current?.focus();
    }
  }, [open, wide]);
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      // A modal dialog takes its own Escape; the wide panel closes only on an Escape from inside it.
      if (
        event.key !== "Escape" ||
        document.querySelector("dialog:modal") ||
        (wide && !(event.target instanceof Node && panel.current?.contains(event.target)))
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  const present = visible && (open || shown);
  const target = wide ? slot : typeof document === "undefined" ? null : document.body;
  return (
    <>
      {/* The drawer's scrim, in <body>: the bar's backdrop blur would hold it inside the bar. */}
      {open && !wide && typeof document !== "undefined"
        ? createPortal(
            <div
              aria-hidden="true"
              class="fixed inset-0 z-[49] bg-black/50 motion-safe:animate-in motion-safe:fade-in-0"
              onClick={() => setOpen(false)}
            />,
            document.body,
          )
        : null}
      {/* 40 × 40, no taller than the bar's two lines of text; from lg the icon and the word, which
          starts the button's name. The badge counts the traces still kept; its number is in the
          button's name, so screen readers hear it there and not twice. */}
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={present ? `${id}-sheet` : undefined}
        aria-label={name}
        title={name}
        onClick={() => setOpen(!open)}
        class={cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "relative size-10 flex-none cursor-pointer lg:w-auto lg:gap-2 lg:px-3",
          onGreen
            ? "text-white hover:bg-white/15 hover:text-white focus-visible:border-white focus-visible:ring-white/60 aria-expanded:bg-white/15 aria-expanded:text-white dark:hover:bg-white/15"
            : // Open, a light tint rather than the ghost button's solid one.
              "text-muted-foreground aria-expanded:bg-foreground/10 aria-expanded:text-muted-foreground",
        )}
      >
        <Icon name="footprints" class="size-5" />
        <span class="hidden lg:inline">{t.traces.title}</span>
        {left > 0 && (
          <Badge
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute top-0 right-0 h-4 min-w-4 px-1 text-[0.625rem] tabular-nums lg:-top-1.5 lg:-right-1.5",
              onGreen && "bg-white text-emerald-800",
            )}
          >
            {left > 99 ? "99+" : left}
          </Badge>
        )}
      </button>
      {present && target
        ? createPortal(
            // A phone's whole screen, a drawer from sm up, from lg a sticky panel in the page's slot.
            <div
              ref={panel}
              id={`${id}-sheet`}
              role="dialog"
              aria-labelledby={`${id}-title`}
              tabIndex={-1}
              data-slot="sheet-content"
              data-state={open ? "open" : "closed"}
              class={cn(
                "fixed inset-y-0 right-0 z-50 flex h-full w-full flex-col overflow-y-auto overscroll-none border-l bg-background p-6 text-[0.9rem] shadow-lg transition ease-in-out outline-none motion-safe:data-[state=closed]:animate-out data-[state=closed]:duration-300 data-[state=closed]:slide-out-to-right motion-safe:data-[state=open]:animate-in data-[state=open]:duration-500 data-[state=open]:slide-in-from-right motion-reduce:transition-none max-sm:border-l-0 sm:max-w-sm lg:sticky lg:inset-auto lg:top-[calc(4rem+1px)] lg:z-30 lg:mt-[calc(4rem+1px)] lg:h-[calc(100dvh-4rem-1px-var(--bar-height))] lg:max-w-none lg:shadow-none [&_code]:text-[0.85rem]",
                // A panel carried over from another page shows at once, without sliding in again.
                carried.current && "motion-safe:data-[state=open]:animate-none",
              )}
              onAnimationEnd={(event) => {
                if (!open && event.target === event.currentTarget) {
                  setShown(false);
                }
              }}
              // The drawer covers the page, so Tab wraps inside it; the panel beside the page lets Tab move on.
              onKeyDown={(event) => {
                if (event.key !== "Tab" || wide) {
                  return;
                }
                const stops = [
                  ...event.currentTarget.querySelectorAll<HTMLElement>(
                    "a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])",
                  ),
                ].filter((stop) => stop.checkVisibility());
                const first = stops[0];
                const last = stops.at(-1);
                const active = document.activeElement;
                if (!first || !last) {
                  return;
                }
                if (event.shiftKey && (active === first || active === event.currentTarget)) {
                  event.preventDefault();
                  last.focus();
                } else if (!event.shiftKey && active === last) {
                  event.preventDefault();
                  first.focus();
                }
              }}
              // Focus moved onto the page behind the drawer closes it and stays there, except on the Traces button.
              onFocusOut={(event) => {
                const to = event.relatedTarget as Node | null;
                if (open && !wide && to && !panel.current?.contains(to) && to !== button.current) {
                  setOpen(false, false);
                }
              }}
            >
              <div class="flex items-center justify-between gap-4">
                <h2 id={`${id}-title`} class="m-0 text-[1.25rem] font-bold">
                  {t.traces.title}
                </h2>
                <button
                  ref={closeButton}
                  type="button"
                  class={buttonVariants({ variant: "ghost", size: "sm" })}
                  onClick={() => setOpen(false)}
                >
                  {t.common.close}
                </button>
              </div>
              {facts.length > 0 && <Facts rows={facts} />}
              <p class="mt-3 mb-0 text-muted-foreground">{t.traces.note}</p>
              {traces.map(({ name, log }, index) => (
                <Fragment key={index}>
                  {name && (
                    <h3
                      class="mt-6 mb-0 border-t pt-4 text-base font-semibold wrap-anywhere"
                      translate={false}
                    >
                      {name}
                    </h3>
                  )}
                  <TraceLog log={log} />
                </Fragment>
              ))}
            </div>,
            target,
          )
        : null}
    </>
  );
}
