// The bottom of every page: its links and the language and theme menus.

import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import { LANGUAGE_NAMES, type Lang } from "../i18n/language.ts";
import { SECRET_HREF } from "../lib/routes.ts";
import type { Theme } from "../theme.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Link } from "./Link.tsx";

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

/** A muted link in the footer's list, underlined on hover. */
function FooterLink(props: Parameters<typeof Link>[0]) {
  return (
    <Link
      {...props}
      class="rounded-sm text-muted-foreground underline-offset-4 wrap-anywhere hover:text-foreground hover:underline"
    />
  );
}

export function Footer({ theme, onTheme }: { theme: Theme; onTheme(next: Theme): void }) {
  const { lang, t, setLang } = useI18n();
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
                <FooterLink href={href}>
                  {page === "how" || page === "secret" || page === "privacy"
                    ? t.menu[page]
                    : t.footer[page]}
                </FooterLink>
              </li>
            ))}
            <li>
              <FooterLink href="https://github.com/fidant-labs/fidant">
                {t.footer.source}
              </FooterLink>
            </li>
            <li>
              {/* A new tab, which Link leaves to the browser: in place, it would show the not-found page for a file. A new tab keeps a half-built form or a shown secret. */}
              <FooterLink href="/llms.txt" target="_blank" rel="noopener">
                {t.footer.agents}
              </FooterLink>
            </li>
          </ul>
        </nav>
      </div>
      <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 pb-8">
        <p class="m-0 flex-[1_1_4rem] text-[0.85rem] text-muted-foreground">{t.footer.license}</p>
        <div class="flex max-w-full flex-none flex-wrap items-center gap-1">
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
