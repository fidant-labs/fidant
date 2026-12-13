// Links that navigate inside the app.

import type { AnchorHTMLAttributes } from "preact";
import { useI18n } from "../i18n/I18n.tsx";
import { localizedPath } from "../i18n/language.ts";
import { navigate } from "../lib/navigate.ts";
import { join } from "./props.ts";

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

/** A link in running text, underlined. */
export function TextLink({
  class: extra,
  ...props
}: Omit<Parameters<typeof Link>[0], "class"> & { class?: string | undefined }) {
  return (
    <Link {...props} class={join("rounded-sm font-medium underline underline-offset-4", extra)} />
  );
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
