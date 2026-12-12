// Small pieces shared by the pages: text blocks and headings, links and navigation, the page column, short texts.
// Bigger ones are in src/components.

// For its side effects: its option hooks apply on every page, not only those that load the traces
// panel (docs/decisions/0005-shadcn-ui-on-preact.md, "Compat is global").
import "preact/compat";
import type { OpenPath } from "@fidant/transfer/peer";
import type { AnchorHTMLAttributes, ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./components/icons.tsx";
import { useI18n } from "./i18n/I18n.tsx";
import { localizedPath } from "./i18n/language.ts";

/** Attributes of an element `E`, with `class` as plain text that the component adds to its own. */
export type Props<Tag extends keyof JSX.IntrinsicElements> = Omit<
  JSX.IntrinsicElements[Tag],
  "class"
> & {
  class?: string | undefined;
};

export const join = (base: string, extra: string | undefined) =>
  extra ? `${base} ${extra}` : base;

/** The paragraph under a page's or a step's heading. */
export function Lede({ class: extra, ...props }: Props<"p">) {
  return <p {...props} class={join("mt-2 mb-6 text-[1.05rem] text-muted-foreground", extra)} />;
}

/** A label, its control and the lines under it. */
export function FormField({ class: extra, ...props }: Props<"div">) {
  return <div {...props} class={join("flex flex-col gap-2", extra)} />;
}

/** Small muted text: a field's hint, or a note on the page. `error`: the note says what went wrong, in red. */
export function Hint({ error, class: extra, ...props }: Props<"p"> & { error?: boolean }) {
  return (
    <p
      {...props}
      class={join(error ? "text-destructive" : "text-[0.9rem] text-muted-foreground", extra)}
    />
  );
}

/**
 * What is wrong with a field, under it. For a live region that stays rendered while idle, pass
 * `when={false}` and `otherwise`: then only the `otherwise` classes apply, without the error style.
 */
export function FieldError({
  class: extra,
  when = true,
  otherwise,
  ...props
}: Props<"p"> & { when?: boolean | undefined; otherwise?: string | undefined }) {
  return <p {...props} class={when ? join("m-0 text-destructive", extra) : otherwise} />;
}

/**
 * The "Step 1 of 2" line over a step's heading, on the send, request and submit pages, and the
 * line with the sender's name over the receive page's heading.
 */
export function StepLabel({ class: extra, ...props }: Props<"p">) {
  return (
    <p
      {...props}
      class={join("m-0 mb-1 text-[0.85rem] font-medium text-muted-foreground", extra)}
    />
  );
}

/**
 * A step after the first on the send, request and submit pages, set off by a line. `last`: the
 * last step shown, tall enough to the page's end that a glide always brings its top to its scroll margin.
 */
export function StepSection({
  last,
  class: extra,
  ...props
}: Props<"section"> & { last?: boolean }) {
  return (
    <section
      {...props}
      class={join(
        `mt-12 scroll-mt-16 border-t border-border pt-8 ${last ? "min-h-[calc(100dvh-4rem)]" : ""}`,
        extra,
      )}
    />
  );
}

/** The heading of a `StepSection`. */
export function StepTitle({ class: extra, ...props }: Props<"h2">) {
  return <h2 {...props} class={join("m-0 text-[1.75rem] font-bold", extra)} />;
}

/** A form's fields and its button on one row, wrapping on a narrow screen. */
export function FormRows({ class: extra, ...props }: Props<"form">) {
  return <form {...props} class={join("flex flex-wrap items-end gap-x-2 gap-y-4", extra)} />;
}

/** The box a secret is typed in: what is typed is never spellchecked, completed, corrected, suggested on or translated. */
export function SecretBox(props: Omit<JSX.IntrinsicElements["textarea"], "class">) {
  return (
    <textarea
      class="field-sizing-content max-h-[66dvh] min-h-[calc(6lh+1rem+2px)] w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-base transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-transparent dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
      rows={6}
      spellcheck={false}
      translate={false}
      autocomplete="off"
      writingsuggestions="false"
      // camelCase so Preact sets the attribute; the autocorrect property is a boolean in WebKit and Firefox.
      autoCorrect="off"
      autocapitalize="off"
      {...props}
    />
  );
}

/** A section's heading on the landing and app pages, in the display face. */
export function SectionTitle({ class: extra, ...props }: Props<"h2">) {
  return (
    <h2
      {...props}
      class={join("font-display-title m-0 mb-6 text-[1.75rem] sm:text-[2.1rem]", extra)}
    />
  );
}

/** A titled part of a text page: the privacy page, the info pages and the Slack and CLI docs. */
export function TextSection({
  headingId,
  heading,
  class: extra,
  children,
  ...props
}: Props<"section"> & { headingId: string; heading: ComponentChildren }) {
  return (
    <section {...props} class={join("mt-10", extra)} aria-labelledby={headingId}>
      <h2 class="mb-3 text-[1.25rem] font-bold" id={headingId}>
        {heading}
      </h2>
      {children}
    </section>
  );
}

/** A link in running text, underlined. */
export function TextLink({
  class: extra,
  ...props
}: Omit<Parameters<typeof Link>[0], "class"> & { class?: string | undefined }) {
  return (
    <Link {...props} class={join("rounded-sm font-medium underline underline-offset-4", extra)} />
  );
}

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

/**
 * A link that navigates inside the app. Modified clicks (new tab, new window), a `target`, and a
 * link off the site or to a file outside the app keep the browser default.
 */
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
      href={local(href)}
      {...props}
      onClick={(event) => {
        if (
          props.target ||
          !href.startsWith("/") ||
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
        {explain} <TextLink href={`/how/${kind}`}>{t.connection.more}</TextLink>
      </p>
    </div>
  );
}

/** A step's heading where it sits under a page's own h1: a size below the h1. */
export function SubHeading({
  level: Tag,
  class: extra,
  ...props
}: Props<"h2"> & { level: "h2" | "h3" }) {
  return (
    <Tag
      {...props}
      class={join("mt-0 mb-2 text-xl leading-tight font-bold wrap-anywhere", extra)}
    />
  );
}

/**
 * What went wrong, as the step's heading with a body under it. Announced at once (role="alert"),
 * and the red stays on the icon, so the heading and body read as calmly as any other step.
 */
export function Problem({
  title,
  body,
  heading = "h1",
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
      {heading === "h2" ? <SubHeading level="h2">{title}</SubHeading> : <h1>{title}</h1>}
      <Lede class="mb-0">{body}</Lede>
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
  return (
    <p>
      <TextLink href={href}>{text}</TextLink>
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
