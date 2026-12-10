// Pieces shared by the pages.

import type { OpenPath } from "@fidant/transfer/peer";
import { cn } from "cn";
import type { AnchorHTMLAttributes, ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Badge } from "#components/ui/badge";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "./i18n/I18n.tsx";
import { LANGUAGE_NAMES, type Lang, localizedPath } from "./i18n/language.ts";
import { describeTrace } from "./lib/format.ts";
import { type TraceLog as Log, tracesLeft, type Who } from "./lib/trace-log.ts";
import type { Theme } from "./theme.ts";

export const ICONS = {
  // Lucide's user and users: a request link for one person or a group.
  user: (
    <>
      <circle cx="12" cy="8" r="5" />
      <path d="M20 21a8 8 0 0 0-16 0" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2" />
      <path d="M11 18.5h2" />
    </>
  ),
  computer: (
    <>
      <rect x="4" y="4.5" width="16" height="11" rx="1.5" />
      <path d="M2 19.5h20" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  download: <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />,
  send: <path d="M21 3 10 14M21 3l-6.5 18-4.5-7-7-4.5z" />,
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  up: <path d="m18 15-6-6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  languages: <path d="m5 8 6 6m-7 0 6-6 2-3M2 5h12M7 2h1m14 20-5-10-5 10m2-4h6" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V13m0 3.5v.01" />
    </>
  ),
  declined: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="3.5" width="18" height="7" rx="1.5" />
      <rect x="3" y="13.5" width="18" height="7" rx="1.5" />
      <path d="M7 7h.01M7 17h.01" />
    </>
  ),
  cloud: <path d="M7 18h10.5a3.5 3.5 0 0 0 .4-6.98A5.5 5.5 0 0 0 7.2 10.6 3.75 3.75 0 0 0 7 18z" />,
  key: (
    <>
      <circle cx="6.5" cy="12" r="4" />
      <path d="M10.5 12H21v3.5M17.5 12v2.5" />
    </>
  ),
  tag: (
    <>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H15l6 6-6 6H4.5A1.5 1.5 0 0 1 3 16.5z" />
      <path d="M16 12h.01" />
    </>
  ),
  link: (
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 4.5 1.4 6 2.7 7.3A1 1 0 0 1 20 17H4a1 1 0 0 1-.7-1.7C4.6 14 6 12.5 6 8z" />
      <path d="M10.3 21a2 2 0 0 0 3.4 0" />
    </>
  ),
  footprints: (
    <>
      <path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z" />
      <path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z" />
      <path d="M16 17h4M4 13h4" />
    </>
  ),
};

type IconName = keyof typeof ICONS;

/** A green dot with a ring that keeps expanding, for a transfer still open. Decorative. */
export function LiveDot() {
  return (
    <span class="relative flex size-2.5 flex-none" aria-hidden="true">
      <span class="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75 motion-reduce:hidden" />
      <span class="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
    </span>
  );
}

/** Decorative: the text next to an icon always carries its meaning. */
export function Icon({ name, class: cls }: { name: IconName; class?: string }) {
  return (
    <svg
      class={`flex-none ${cls ?? "size-[1.25em]"}`}
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}

export const lede = "mt-2 mb-6 text-[1.05rem] text-muted-foreground";

export const field = "flex flex-col gap-2";

/** Small muted text: a field's hint, or a note on the page. */
export const hint = "text-[0.9rem] text-muted-foreground";

/** What is wrong with a field, under it. */
export const fieldError = "m-0 text-destructive";

/** The "Step 1 of 2" line over a step's heading, on the send, request and submit pages. */
export const stepLabel = "m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground";

/** The last step shown: tall enough to the page's end that a glide always brings its top to its scroll margin. */
export const lastStep = "min-h-[calc(100dvh-4rem)]";

/** The secret box's look and settings: what is typed is never spellchecked, completed, corrected, suggested on or translated. */
export const secretBox = {
  class:
    "field-sizing-content max-h-[66dvh] min-h-[calc(6lh+1rem+2px)] w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-base transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-transparent dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
  rows: 6,
  spellcheck: false,
  translate: false,
  autocomplete: "off",
  writingsuggestions: "false",
  // camelCase so Preact sets the attribute; the autocorrect property is a boolean in WebKit and Firefox.
  autoCorrect: "off",
  autocapitalize: "off",
} as const;

export const formRows = "flex flex-wrap items-end gap-x-2 gap-y-4";

export const display = "font-display font-normal tracking-tight";

export type Route =
  | "landing"
  | "send"
  | "privacy"
  | "how"
  | "receive"
  | "submit"
  | "request"
  | "about"
  | "terms"
  | "security"
  | "apps"
  | "cli"
  | "slack"
  | "slackInstalled"
  | "slackNotInstalled"
  | "notFound";

/** The send page with the secret box shown and focused (decision 0110). */
export const SECRET_HREF = "/send#secret";

const GLIDE_MS = 450;

/** Scrolls the window to `el` with an ease-in-out curve; stops if the user scrolls, jumps if they prefer less motion. */
export function glideTo(el: HTMLElement) {
  const offset = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const goal = () => el.getBoundingClientRect().top + scrollY - offset;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    scrollTo({ top: goal(), behavior: "instant" });
    return;
  }
  const from = scrollY;
  const start = performance.now();
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  const events = ["wheel", "touchstart", "keydown"] as const;
  for (const name of events) {
    addEventListener(name, stop, { once: true, passive: true });
  }
  const step = (now: number) => {
    const t = Math.min((now - start) / GLIDE_MS, 1);
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    if (!stopped) {
      scrollTo({ top: from + (goal() - from) * eased, behavior: "instant" });
    }
    if (t < 1 && !stopped) {
      requestAnimationFrame(step);
    } else {
      for (const name of events) {
        removeEventListener(name, stop);
      }
    }
  };
  requestAnimationFrame(step);
}

/**
 * Changes the page without reloading it, so a transfer held in memory survives. A link that
 * leads to the address already shown makes no new history entry, so Back never stays put.
 */
export function navigate(href: string) {
  const target = new URL(href, location.href).href;
  if (target === location.href) {
    history.replaceState(history.state, "", target);
  } else {
    history.pushState(null, "", target);
  }
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}

/** A link that navigates inside the app; modified clicks (new tab, new window) keep the browser default. */
export function Link({
  href,
  to,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  /** Where a plain click goes, when that must differ from what the page shows in `href`. */
  to?: string | undefined;
}) {
  const { lang } = useI18n();
  const local = (path: string) => (path.startsWith("/") ? localizedPath(path, lang) : path);
  return (
    <a
      {...props}
      href={local(href)}
      onClick={(event) => {
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        navigate(local(to ?? href));
      }}
    />
  );
}

const MENU: ReadonlyArray<readonly ["send" | "request" | "how" | "privacy", string]> = [
  ["send", "/send"],
  ["request", "/request"],
  ["how", "/how"],
  ["privacy", "/privacy"],
];

const LANGS: readonly Lang[] = ["sv", "en"];
const THEME_ICONS: Record<Theme, IconName> = { system: "computer", light: "sun", dark: "moon" };

/** A button showing the current choice that opens a menu of all of them, the current one checked. */
function Choice<T extends string>({
  label,
  icon,
  value,
  options,
  onChange,
}: {
  label: string;
  icon: IconName;
  value: T;
  /** Value, text, and the text's language when it differs from the page's. */
  options: ReadonlyArray<readonly [T, string, string?]>;
  onChange(value: T): void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Set by each click on the button, so a keyboard open enters the menu and a pointer open doesn't.
  const entering = useRef(false);
  const items = () => [
    ...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? []),
  ];
  const enter = () =>
    (items().find((item) => item.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
  const opened = () => {
    const box = menu.current;
    const button = trigger.current;
    setOpen(true);
    if (!box || !button) {
      return;
    }
    // ponytail: placed once on open in browsers without anchor positioning; it doesn't follow a scroll.
    if (!CSS.supports("position-area", "block-start")) {
      const at = button.getBoundingClientRect();
      box.style.left = `${Math.max(8, at.right - box.offsetWidth)}px`;
      box.style.top = `${at.top - box.offsetHeight - 8}px`;
    }
    // A keyboard open enters the menu; a pointer open leaves focus on the button, without a ring, unless it is already in the menu.
    if (entering.current) {
      enter();
    } else if (!box.contains(document.activeElement)) {
      button.focus({ focusVisible: false });
    }
  };
  // The page the server sent holds the menu, so it can open before this renders, with no handler run. Its button has a focus ring only after a key.
  useLayoutEffect(() => {
    const box = menu.current;
    if (!box || !("popover" in HTMLElement.prototype) || !box.matches(":popover-open")) {
      return;
    }
    // Focus that left both button and menu (a Tab) closes it, as the Tab and focusout handlers do. Safari leaves a clicked button unfocused.
    const at = document.activeElement;
    if (at !== document.body && at !== trigger.current && !box.contains(at)) {
      box.hidePopover();
      return;
    }
    entering.current = trigger.current?.matches(":focus-visible") ?? false;
    opened();
  }, []);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        id={`${id}-button`}
        aria-haspopup="menu"
        aria-expanded={open}
        popovertarget={`${id}-menu`}
        class={`${buttonVariants({ variant: "ghost" })} text-muted-foreground`}
        onClick={(event) => {
          // 0 for a key's click and for click(). Not set on keydown: Space clicks on keyup, and a toggle event can run in between.
          entering.current = event.detail === 0;
        }}
        onKeyDown={(event) => {
          // The popover's own state: `open` waits for the toggle event and a render.
          const shown = menu.current?.matches(":popover-open") ?? false;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (shown) {
              enter();
            } else {
              trigger.current?.click();
            }
          } else if (event.key === "Tab" && shown) {
            menu.current?.hidePopover();
          }
        }}
      >
        <Icon name={icon} class="size-4" />
        <span class="sr-only">{label}: </span>
        {options.find(([option]) => option === value)?.[1]}
      </button>
      {/* Right after its button, so the browser adds no aria-details. In the top layer, so no z-index. */}
      <div
        ref={menu}
        id={`${id}-menu`}
        popover="auto"
        role="menu"
        aria-labelledby={`${id}-button`}
        class="inset-auto m-0 mb-2 min-w-40 rounded-xl border border-border bg-popover/90 p-1 text-popover-foreground shadow-xl backdrop-blur-xl [position-area:block-start_span-inline-start] [position-try-fallbacks:flip-block] animate-in fade-in zoom-in-95"
        onToggle={(event) => {
          if (event.newState === "open") {
            opened();
          } else {
            setOpen(false);
          }
        }}
        onKeyDown={(event) => {
          // Safari and macOS Firefox don't focus a clicked button, so the popover would hand the focus back elsewhere.
          if (event.key === "Tab" || event.key === "Escape") {
            trigger.current?.focus({ focusVisible: true });
            if (event.key === "Tab") {
              menu.current?.hidePopover();
            }
            return;
          }
          const list = items();
          const at = list.indexOf(document.activeElement as HTMLElement);
          const next =
            event.key === "ArrowDown"
              ? (at + 1) % list.length
              : event.key === "ArrowUp"
                ? (at - 1 + list.length) % list.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? list.length - 1
                    : -1;
          if (next >= 0) {
            event.preventDefault();
            list[next]?.focus();
          }
        }}
        onFocusOut={(event) => {
          const to = event.relatedTarget as Node | null;
          if (to && !menu.current?.contains(to) && to !== trigger.current) {
            menu.current?.hidePopover();
          }
        }}
      >
        <div class="px-2 py-1.5 text-xs text-muted-foreground" aria-hidden="true">
          {label}
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a menu's radio items sit in role="group"; a fieldset is not allowed in role="menu". */}
        <div role="group" aria-label={label}>
          {options.map(([option, text, lang]) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={option === value}
              tabIndex={-1}
              lang={lang}
              class="flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none select-none focus:bg-accent focus:text-accent-foreground"
              onPointerMove={(event) => event.currentTarget.focus({ focusVisible: false })}
              onClick={(event) => {
                trigger.current?.focus({ focusVisible: event.detail === 0 });
                menu.current?.hidePopover();
                onChange(option);
              }}
            >
              <span class="flex size-4 items-center justify-center">
                {option === value && <Icon name="check" class="size-4" />}
              </span>
              {text}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * On localhost, a yellow bar at the top of the page saying the links won't work on other computers.
 * It scrolls away with the page, so the header keeps its height and anchors still land below it.
 */
export function LocalhostBar() {
  const { t } = useI18n();
  if (typeof location === "undefined" || !LOCAL_HOSTS.has(location.hostname)) {
    return null;
  }
  return (
    <p
      role="note"
      data-banner="localhost"
      class="m-0 bg-yellow-300 px-4 py-1.5 text-center text-sm text-black"
    >
      {t.common.localhost}
    </p>
  );
}

export function Header({
  current,
  live,
}: {
  current: Route;
  /** The menu items with something open, a send on its way or a waiting request: each shows a live dot. */
  live: { send: boolean; request: boolean };
}) {
  const { t } = useI18n();
  return (
    // Sticky with its height taken back, so it lies over the page like a fixed header but starts
    // below the localhost bar.
    <header class="sticky top-0 z-50 -mb-[calc(4rem+1px)] border-b border-border/60 bg-background/70 backdrop-blur-xl backdrop-saturate-150">
      <div class="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-4">
        <Link
          href="/"
          aria-current={current === "landing" ? "page" : undefined}
          class="flex items-center gap-2 rounded-md text-[1.05rem] font-bold tracking-tight no-underline"
        >
          {/* The mark: a shepherd's crook, upright and bent over what it looks after. Same drawing as public/favicon.svg, and like it flips with the theme (docs/decisions/0035-logo-flips-with-the-theme.md). */}
          <svg
            class="size-8 flex-none rounded-md bg-foreground text-background"
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linecap="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M11.25 24.25V12.75a5 5 0 0 1 10 0v.5" />
            <circle cx="21.25" cy="19.75" r="2.5" fill="currentColor" stroke="none" />
          </svg>
          <span class="max-sm:sr-only">{t.product}</span>
        </Link>
        <nav aria-label={t.menu.label}>
          <ul class="flex items-center gap-0.5 sm:gap-1">
            {MENU.map(([section, href]) => {
              const here = section === current;
              return (
                // Below 26rem Privacy is only in the footer: all four fit at the phone size from 396 px in Swedish.
                <li key={section} class={section === "privacy" ? "max-[26rem]:hidden" : undefined}>
                  <Link
                    href={href}
                    aria-current={here ? "page" : undefined}
                    class={`${buttonVariants({ variant: here ? "secondary" : "ghost" })} relative max-sm:h-11 max-sm:px-1.5 max-sm:text-[0.9375rem]`}
                  >
                    {t.menu[section]}
                    {(section === "send" || section === "request") && live[section] && (
                      // On phones in the link's corner, taking no width: with both dots beside the text, the
                      // Swedish row overflows at 320 px.
                      <span class="max-sm:absolute max-sm:top-1 max-sm:right-0">
                        <LiveDot />
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </header>
  );
}

const FOOTER_LINKS: ReadonlyArray<
  readonly ["file" | "how" | "secret" | "privacy" | "about" | "terms" | "security" | "apps", string]
> = [
  ["file", "/send"],
  ["secret", SECRET_HREF],
  ["how", "/how"],
  ["apps", "/apps"],
  ["about", "/about"],
  ["privacy", "/privacy"],
  ["terms", "/terms"],
  ["security", "/security"],
];

export function Footer({ theme, onTheme }: { theme: Theme; onTheme(next: Theme): void }) {
  const { lang, t, setLang } = useI18n();
  const link =
    "rounded-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";
  return (
    <footer class="border-t border-border text-[0.9rem]">
      <div class="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:justify-between">
        <div class="max-w-xs">
          <p class="m-0 font-bold">{t.product}</p>
          <p class="mb-0 text-muted-foreground">{t.footer.tagline}</p>
        </div>
        <nav aria-label={t.footer.label}>
          <ul class="m-0 grid list-none grid-cols-2 gap-x-10 gap-y-2 p-0">
            {FOOTER_LINKS.map(([page, href]) => (
              <li key={page}>
                <Link href={href} class={link}>
                  {page === "how" || page === "secret" || page === "privacy"
                    ? t.menu[page]
                    : t.footer[page]}
                </Link>
              </li>
            ))}
            <li>
              <a href="https://github.com/fidant-labs/fidant" class={link}>
                {t.footer.source}
              </a>
            </li>
            <li>
              {/* Not Link, which shows the not-found page for a file. A new tab keeps a half-built form or a shown secret. */}
              <a href="/llms.txt" target="_blank" rel="noopener" class={link}>
                {t.footer.agents}
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <div class="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 pb-8">
        <p class="m-0 text-[0.85rem] text-muted-foreground">{t.footer.license}</p>
        <div class="flex flex-none items-center gap-1">
          <Choice
            label={t.menu.language}
            icon="languages"
            value={lang}
            options={LANGS.map((code) => [code, LANGUAGE_NAMES[code], code] as const)}
            onChange={setLang}
          />
          <Choice
            label={t.menu.theme}
            icon={THEME_ICONS[theme]}
            value={theme}
            options={(["system", "light", "dark"] as const).map(
              (v) => [v, t.menu.themes[v]] as const,
            )}
            onChange={onTheme}
          />
        </div>
      </div>
    </footer>
  );
}

/**
 * A page's `banner` while the server is out of reach: a bar like the localhost bar, just below the
 * header and held there while the page scrolls. The header gives its height back to the page, so the
 * top margin puts the bar under it, and the bottom margin gives that back too: the page moves down
 * by the bar's height only, and nothing on it ends up under the bar.
 */
export function LostServer({ children }: { children: ComponentChildren }) {
  return (
    <p
      role="alert"
      data-banner="lost-server"
      class="sticky top-[calc(4rem+1px)] z-40 mt-[calc(4rem+1px)] -mb-[calc(4rem+1px)] bg-red-700 px-4 py-1.5 text-center text-sm text-white"
    >
      {children}
    </p>
  );
}

/** Page content. The sticky header lies over its top padding, so the content starts under the header. */
export function Page({
  children,
  tall,
  full,
  banner,
}: {
  children: ComponentChildren;
  /** At least a screen high, so only the top of the footer shows. */
  tall?: boolean;
  /** At least a full screen high, so the footer starts below the first screen. */
  full?: boolean;
  /** A full-width bar just below the header, outside the page's column. */
  banner?: ComponentChildren;
}) {
  return (
    <>
      {banner}
      <main
        class={`mx-auto px-4 pt-24 pb-16 max-w-xl ${full ? "min-h-dvh" : tall ? "min-h-[calc(100dvh-4.5rem)]" : ""}`}
      >
        {children}
      </main>
    </>
  );
}

export type DirectState = "ready" | "active" | "done";

// The parts of the /how drawings, also drawn on the receive page.

/** A 24-unit icon centred on (x, y) at `s` times its size, its stroke still 2 units wide. */
export function ArtAt({
  x,
  y,
  s,
  class: cls,
  children,
}: {
  x: number;
  y: number;
  s: number;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <g
      transform={`translate(${x - 12 * s} ${y - 12 * s}) scale(${s})`}
      stroke-width={2 / s}
      class={cls}
    >
      {children}
    </g>
  );
}

export function ArtLockedFile({ x, y }: { x: number; y: number }) {
  return (
    <g class="fill-background">
      <ArtAt x={x} y={y} s={1.75}>
        {ICONS.file}
      </ArtAt>
      <ArtAt x={x} y={y + 3.5} s={1.05}>
        {ICONS.lock}
      </ArtAt>
    </g>
  );
}

export function ArtComputer({ x, y }: { x: number; y: number }) {
  return (
    <ArtAt x={x} y={y} s={4}>
      {ICONS.computer}
    </ArtAt>
  );
}

export function ArtServer({ x, y }: { x: number; y: number }) {
  return (
    <ArtAt x={x} y={y} s={2.5} class="text-muted-foreground">
      {ICONS.server}
    </ArtAt>
  );
}

/**
 * Where the locked file is drawn in each state: on the sender's computer, on its way, or arrived.
 * Each path's own drawing sets --art-from and --art-via; with less motion the file rests halfway.
 */
const FILE_AT: Record<DirectState, string> = {
  ready: "[translate:var(--art-from)]",
  active: "motion-reduce:animate-none motion-reduce:[translate:var(--art-half)]",
  done: "",
};

/**
 * The /how page's drawing of how the file travels: straight from the sender's computer to the
 * recipient's, or, with `via`, up to the named relay and down again. The names are under the
 * computers. Hidden from screen readers, so always pair it with a sentence that says the same.
 */
export function Direct({
  from,
  to,
  state,
  via,
}: {
  from: string;
  to: string;
  state: DirectState;
  /** The relay the file goes through, if it does. */
  via?: string | undefined;
}) {
  // Both drawings put the computers at x 44 and 196 of 240, the file's resting place on the right one.
  const y = via ? 108 : 72;
  return (
    <div class={`mx-auto mb-3 w-full max-w-72`} aria-hidden="true">
      <div class="relative">
        <svg
          class="w-full"
          viewBox={via ? "0 0 240 144" : "0 38 240 68"}
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d={via ? "M94 50 72 72m74-22 22 22" : `M82 ${y - 8}h76`}
            class={`text-muted-foreground ${state === "ready" ? "[stroke-dasharray:3_5]" : ""}`}
          />
          {via && <ArtServer x={120} y={24} />}
          <ArtComputer x={44} y={y} />
          <ArtComputer x={196} y={y} />
          <g
            class={`[--art-from:-152px_0] ${via ? "[--art-half:-76px_-76px] [--art-via:-76px_-76px]" : "[--art-half:-76px_0]"} ${state === "active" ? (via ? "animate-relay-loop" : "animate-travel-loop") : ""} ${FILE_AT[state]}`}
          >
            <ArtLockedFile x={196} y={y - 8} />
          </g>
        </svg>
        {via && (
          // Beside the relay, from just past its icon (148 of 240) to the drawing's edge.
          <span class="absolute top-[17%] left-[64%] max-w-[36%] -translate-y-1/2 text-[0.85rem] leading-tight text-muted-foreground">
            {via}
          </span>
        )}
      </div>
      {/* Under each computer: the columns match the drawing's (88, 64 and 88 of 240). */}
      <div class="grid grid-cols-[88fr_64fr_88fr] text-center text-[0.85rem] text-muted-foreground">
        <span class="truncate">{from}</span>
        <span />
        <span class="truncate">{to}</span>
      </div>
    </div>
  );
}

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

/** How a connection runs, on the send card: one line with a link to its /how step and nothing to open. */
export function PathNote({ path }: { path: OpenPath }) {
  const { t } = useI18n();
  const kind = path === "relay" ? "relay" : "direct";
  return (
    <p class="mt-2 mb-0 text-[0.9rem]">
      <span class="font-medium">{t.connection[kind].label}</span>{" "}
      <Link
        href={`/how/${kind}`}
        class="rounded-sm text-muted-foreground underline underline-offset-4"
      >
        {t.connection.more}
      </Link>
    </p>
  );
}

/** How a connection runs, with what that means and a link to its /how step, all shown at once. */
export function PathLine({ path }: { path: OpenPath }) {
  const { t } = useI18n();
  const kind = path === "relay" ? "relay" : "direct";
  const { label, explain } = t.connection[kind];
  return (
    <div class="mt-2 text-[0.9rem]">
      <p class="m-0 font-medium">{label}</p>
      <p class="mt-1 mb-0 text-muted-foreground">
        {explain}{" "}
        <Link href={`/how/${kind}`} class="rounded-sm font-medium underline underline-offset-4">
          {t.connection.more}
        </Link>
      </p>
    </div>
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
export function TraceLog({ log }: { log: Log }) {
  const { t, lang } = useI18n();
  return (
    <>
      <p class="mt-3 mb-0 text-muted-foreground">{t.traces.note}</p>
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
  /** This page's trace log, shown under the file facts. */
  traces: Log;
  /** The file's facts, shown above the log; empty for a secret. */
  facts: ReadonlyArray<readonly [string, ComponentChildren]>;
  /** False while the page is hidden. A hidden page closes the drawer, so it never shows over the next page, and drops its panel, which is outside the page. */
  visible: boolean;
  /** True while the bar behind the button is green, with white text. */
  onGreen: boolean;
}) {
  const { t } = useI18n();
  const left = tracesLeft(traces);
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
              <TraceLog log={traces} />
            </div>,
            target,
          )
        : null}
    </>
  );
}

/** A step's heading where it sits under a page's own h1: a size below the h1. */
export const subHeading = "mt-0 mb-2 text-xl leading-tight font-bold wrap-anywhere";

/**
 * What went wrong, as the step's heading with a body under it. Announced at once (role="alert"),
 * and the red stays on the icon, so the heading and body read as calmly as any other step.
 */
export function Problem({
  title,
  body,
  heading: Heading = "h1",
}: {
  title: string;
  body: string;
  /** h2 where the problem sits under another page's h1, as the receive page does on the Request a file page. */
  heading?: "h1" | "h2";
}) {
  return (
    <div role="alert" class="mb-6">
      <span class="mb-4 inline-flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <Icon name="alert" class="size-5" />
      </span>
      {/* The page heading: the receive page moves focus to it after each step. */}
      <Heading class={Heading === "h2" ? subHeading : undefined}>{title}</Heading>
      <p class={`${lede} mb-0`}>{body}</p>
    </div>
  );
}

/** Shows `active` in place of `idle` without the width changing: both share one grid cell and the hidden one keeps its space. */
export function SwapLabel({
  idle,
  active,
  on,
}: {
  idle: ComponentChildren;
  active: ComponentChildren;
  on: boolean;
}) {
  return (
    <span class="grid justify-items-center">
      <span class={`col-start-1 row-start-1 ${on ? "invisible" : ""}`}>{idle}</span>
      <span
        class={`col-start-1 row-start-1 inline-flex items-center gap-1.5 ${on ? "" : "invisible"}`}
      >
        <Icon name="check" class="size-4" />
        {active}
      </span>
    </span>
  );
}

type CopyNote = "copied" | "failed";

/** Copies a text to the clipboard; `note` says how it went, as a `copyNote` key, for 4 s. */
export function useCopyNote() {
  const [note, setNote] = useState<CopyNote | "">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const showNote = (next: CopyNote) => {
    clearTimeout(timer.current);
    setNote(next);
    timer.current = setTimeout(() => setNote(""), 4000);
  };

  const copy = async (text: string) => {
    try {
      if (!navigator.clipboard) {
        throw new Error("no clipboard");
      }
      await navigator.clipboard.writeText(text);
      showNote("copied");
    } catch {
      showNote("failed");
    }
  };

  return { note, copy };
}

/** A section's [text, href] link, on its own line. */
export function SectionLink({ link: [text, href] }: { link: readonly [string, string] }) {
  // Same-site links navigate in place, so a send open in another page survives.
  const Anchor = href.startsWith("/") ? Link : "a";
  return (
    <p>
      <Anchor href={href} class="font-medium underline underline-offset-4">
        {text}
      </Anchor>
    </p>
  );
}

/** A safety number shown as "482 913", heard digit by digit when it appears. */
export function CheckNumber({ number }: { number: string | undefined }) {
  return (
    <p class="m-0" role="status">
      {number && (
        <>
          <span
            class="font-mono text-3xl font-semibold tracking-widest tabular-nums"
            aria-hidden="true"
          >
            {number}
          </span>
          <span class="sr-only">{[...number.replace(" ", "")].join(" ")}</span>
        </>
      )}
    </p>
  );
}
