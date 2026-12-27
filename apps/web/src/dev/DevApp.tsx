// The dev panel: the app, plus a drawer that puts the live send and receive pages
// in any of their states without a transfer. The pages stay mounted and take each
// state in place, so going from one to the next shows what a real transfer shows.
// main.tsx loads this file only under `import.meta.env.DEV`, so the production
// build has none of it.

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { App } from "../App.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import { barePath, localizedPath } from "../i18n/language.ts";
import { navigate } from "../lib/navigate.ts";
import { readSession, writeSession } from "../lib/session.ts";
import type { Theme } from "../theme.ts";
import { type DevState, STATES } from "./states.ts";

// Session storage keeps the pick over a reload, which is how the dev server applies an edit.
const STATE_KEY = "dev-state";
const OPEN_KEY = "dev-open";
const INSECURE_KEY = "dev-insecure";
/** Bars the panel can hide, by their `data-banner` value, so a screenshot shows the page alone. */
const BANNERS = { localhost: "Localhost bar", "lost-server": "Server lost bar" } as const;
type Banner = keyof typeof BANNERS;
const hiddenKey = (banner: Banner) => `dev-hide-${banner}`;
const PLAY_MS = 1500;
/**
 * While the panel is open, the page, its bottom bar and the traces sheet move left of it, so the
 * panel sits beside the page instead of over it. 16rem is the panel's w-64. From lg the traces
 * panel is in the page's flow (App's #traces-slot), so only the drawer below lg needs moving.
 */
const BESIDE_THE_PAGE = `
body { padding-right: 16rem !important; }
[data-page-bar] { margin-right: 16rem !important; }
@media (max-width: 63.99rem) {
  [data-slot="sheet-content"] { right: 16rem !important; max-width: calc(100vw - 16rem) !important; }
  [data-slot="sheet-overlay"] { right: 16rem !important; }
}`;
const HREF: Record<DevState["page"], string> = {
  send: "/send",
  receive: "/r/dev",
  request: "/request",
  // A request link's own page; its key is no real point, so it never connects.
  submit: `/s/${"d".repeat(22)}#${"B".repeat(87)}`,
};
const PAGE_NAMES: Record<DevState["page"], string> = {
  send: "Send",
  receive: "Receive",
  request: "Request",
  submit: "Submit",
};

/** The transfer page the address shows, if any. */
function shownPage(): DevState["page"] | undefined {
  const path = barePath(location.pathname);
  if (path.startsWith("/r/")) {
    return "receive";
  }
  if (path === "/request") {
    return "request";
  }
  if (path.startsWith("/s/")) {
    return "submit";
  }
  return path === "/send" || path === "/send/file" ? "send" : undefined;
}

export function DevApp(props: { secure: boolean; theme: Theme; onClear: () => void }) {
  const { lang } = useI18n();
  const [index, setIndex] = useState(() => Number(readSession(STATE_KEY) ?? -1));
  const [open, setOpen] = useState(() => readSession(OPEN_KEY) !== "no");
  const [playing, setPlaying] = useState(false);
  const [hidden, setHidden] = useState(
    () =>
      new Set(
        (Object.keys(BANNERS) as Banner[]).filter((b) => readSession(hiddenKey(b)) === "yes"),
      ),
  );
  // Renders the app as on an address without HTTPS, to show the secure-connection screen.
  const [insecure, setInsecure] = useState(() => readSession(INSECURE_KEY) === "yes");
  const state = STATES[index];
  // The panel lists only the states of the page the address shows; App reports each move (onMove).
  const [page, setPage] = useState(shownPage);
  // Groups headed "Step n" in step order, each step's Errors after its states, the rest as listed;
  // a stable sort keeps a step's groups in order.
  const stepOf = (group: string) =>
    Number(/^Step (\d+)/.exec(group)?.[1] ?? 0) * 2 + (group.endsWith(" · Errors") ? 1 : 0);
  const groups = [...new Set(STATES.filter((s) => s.page === page).map((s) => s.group))].sort(
    (a, b) => stepOf(a) - stepOf(b),
  );
  // The shown page's states, in the order the panel lists them.
  const order = groups.flatMap((g) =>
    STATES.flatMap((s, i) => (s.page === page && s.group === g ? [i] : [])),
  );
  // A page keeps its last state while another page is picked, so it never goes back to connecting.
  const previews = useRef<NonNullable<Parameters<typeof App>[0]["preview"]>>({});
  // Built once per pick, so the page gets each state once.
  const preview = useMemo(() => {
    if (state) {
      previews.current = {
        ...previews.current,
        [state.page]: state.preview(),
      };
    }
    return previews.current;
  }, [state]);

  const pick = (next: number) => {
    setIndex(next);
    writeSession(STATE_KEY, String(next));
  };
  // Steps through the shown page's states only.
  const step = (by: number) => {
    const at = order.indexOf(index);
    const next = order[(at + by + order.length) % order.length];
    if (next !== undefined) {
      pick(at === -1 && by < 0 ? (order.at(-1) ?? next) : next);
    }
  };
  const showBanner = (banner: Banner, show: boolean) => {
    const next = new Set(hidden);
    if (show) {
      next.delete(banner);
    } else {
      next.add(banner);
    }
    setHidden(next);
    writeSession(hiddenKey(banner), show ? undefined : "yes");
  };
  const showInsecure = (on: boolean) => {
    setInsecure(on);
    writeSession(INSECURE_KEY, on ? "yes" : undefined);
    // The screen shows only where a transfer page would.
    if (on && !shownPage()) {
      navigate(localizedPath("/send", lang));
    }
  };
  const toggle = () => {
    setOpen(!open);
    writeSession(OPEN_KEY, open ? "no" : undefined);
  };

  useEffect(() => {
    if (state && shownPage() !== state.page) {
      navigate(localizedPath(HREF[state.page], lang));
    }
  }, [state]);

  // Plays to the end of the picked state's group.
  useEffect(() => {
    if (!playing) {
      return;
    }
    const next = order[order.indexOf(index) + 1];
    if (next === undefined || STATES[next]?.group !== state?.group) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => pick(next), PLAY_MS);
    return () => clearTimeout(timer);
  }, [playing, index]);

  const button = "rounded border border-border px-2 py-0.5 hover:bg-muted disabled:opacity-50";
  return (
    <>
      {/* A new App when the box changes: without HTTPS no transfer page mounts, so no status
          a picked state reported may outlive its page. */}
      <App
        key={String(insecure)}
        {...props}
        secure={props.secure && !insecure}
        preview={preview}
        onMove={() => setPage(shownPage())}
      />
      {hidden.size > 0 && (
        <style>
          {[...hidden].map((banner) => `[data-banner="${banner}"]{display:none}`).join("")}
        </style>
      )}
      {open && <style>{BESIDE_THE_PAGE}</style>}
      <button
        type="button"
        class="fixed top-1/2 right-0 z-[70] rounded-l-lg border border-r-0 border-border cursor-pointer bg-popover px-10 py-1.5 text-xs font-semibold text-popover-foreground shadow-lg [writing-mode:vertical-rl]"
        aria-expanded={open}
        aria-controls="dev-panel"
        onClick={toggle}
        hidden={open}
      >
        Dev
      </button>
      <aside
        id="dev-panel"
        aria-label="Dev panel"
        hidden={!open}
        class="fixed inset-y-0 right-0 z-[70] flex w-64 flex-col border-l border-border bg-popover text-xs text-popover-foreground shadow-xl"
      >
        <div class="flex flex-col gap-2 border-b border-border p-3">
          <div class="flex items-center justify-between">
            <strong class="text-sm">Dev panel</strong>
            <button type="button" class={button} onClick={toggle}>
              Hide
            </button>
          </div>
          <div class="flex flex-wrap gap-1">
            <button
              type="button"
              class={button}
              aria-label="Previous state"
              onClick={() => step(-1)}
            >
              ‹
            </button>
            <button type="button" class={button} aria-label="Next state" onClick={() => step(1)}>
              ›
            </button>
            <button
              type="button"
              class={button}
              disabled={!state}
              aria-pressed={playing}
              onClick={() => setPlaying(!playing)}
            >
              {playing ? "Pause" : "Play"}
            </button>
            {/* A reload, because the page's own state is gone once a state replaced it. */}
            <button
              type="button"
              class={button}
              disabled={!state}
              onClick={() => {
                writeSession(STATE_KEY, undefined);
                // The receive page's address here is not a real link.
                location.assign(
                  shownPage() === "receive" || shownPage() === "submit"
                    ? localizedPath("/send", lang)
                    : location.href,
                );
              }}
            >
              Back to live
            </button>
          </div>
          <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
            <legend class="mb-1 p-0 font-semibold">Show</legend>
            {(Object.keys(BANNERS) as Banner[]).map((banner) => (
              <label key={banner} class="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!hidden.has(banner)}
                  onChange={(event) => showBanner(banner, event.currentTarget.checked)}
                />
                {BANNERS[banner]}
              </label>
            ))}
            <label class="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!insecure}
                onChange={(event) => showInsecure(!event.currentTarget.checked)}
              />
              Secure connection
            </label>
          </fieldset>
          <p class="m-0 text-muted-foreground">
            {state
              ? "The page shows this state and connects to nothing."
              : "Live app. Pick a state to put its page in it."}
          </p>
        </div>
        <nav aria-label="Pages" class="flex gap-1 border-b border-border p-2">
          {(Object.keys(HREF) as DevState["page"][]).map((p) => (
            <button
              key={p}
              type="button"
              aria-current={p === page ? "page" : undefined}
              class="flex-1 rounded px-2 py-1 hover:bg-muted aria-[current]:bg-primary aria-[current]:text-primary-foreground"
              onClick={() => navigate(localizedPath(HREF[p], lang))}
            >
              {PAGE_NAMES[p]}
            </button>
          ))}
          {/* Leaves the picked state's page, which shows the pill for its active or finished transfer. */}
          <button
            type="button"
            class="flex-1 rounded px-2 py-1 hover:bg-muted"
            onClick={() => navigate(localizedPath("/", lang))}
          >
            Leave
          </button>
        </nav>
        <nav aria-label="States" class="flex-1 overflow-y-auto p-2">
          {!page && (
            <p class="m-0 p-2 text-muted-foreground">Open a page above to see its states.</p>
          )}
          {groups.map((group) => (
            <section key={group} class="mb-3">
              <h2 class="m-0 px-2 py-1 text-xs font-semibold text-muted-foreground">{group}</h2>
              {STATES.map(
                (s, i) =>
                  s.page === page &&
                  s.group === group && (
                    <button
                      key={s.name}
                      type="button"
                      aria-current={i === index ? "true" : undefined}
                      class="block w-full rounded px-2 py-1 text-left hover:bg-muted aria-[current]:bg-primary aria-[current]:text-primary-foreground"
                      onClick={() => {
                        setPlaying(false);
                        pick(i);
                      }}
                    >
                      {s.name}
                    </button>
                  ),
              )}
            </section>
          ))}
        </nav>
      </aside>
    </>
  );
}
