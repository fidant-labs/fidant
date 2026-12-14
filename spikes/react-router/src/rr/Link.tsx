// apps/web's components/Link.tsx for the React Router variant: vite.config.ts swaps it in for the
// pages' imports, so they stay unchanged. Same exports and props. It calls React Router's navigate
// rather than rendering its <Link>, whose href is its `to`: here `to` may hold a key that must stay
// out of the DOM, so `href` stays what the page shows.

import type { AnchorHTMLAttributes } from "preact";
import { useNavigate } from "react-router";
import { join } from "../../../../apps/web/src/components/props.ts";
import { useI18n } from "../../../../apps/web/src/i18n/I18n.tsx";
import { localizedPath } from "../../../../apps/web/src/i18n/language.ts";
import { browserHandles } from "../../../../apps/web/src/link-click.ts";

export function Link({
  href,
  to,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  to?: string | undefined;
}) {
  const { lang } = useI18n();
  const navigate = useNavigate();
  const local = (path: string) => (path.startsWith("/") ? localizedPath(path, lang) : path);
  return (
    <a
      href={local(href)}
      {...props}
      onClick={(event) => {
        if (browserHandles(href, props.target, event)) {
          return;
        }
        event.preventDefault();
        const target = local(to ?? href);
        // As navigate.ts: a link to the address already shown makes no new history entry.
        navigate(target, { replace: new URL(target, location.href).href === location.href });
      }}
    />
  );
}

export function TextLink({
  class: extra,
  ...props
}: Omit<Parameters<typeof Link>[0], "class"> & { class?: string | undefined }) {
  return (
    <Link {...props} class={join("rounded-sm font-medium underline underline-offset-4", extra)} />
  );
}

export function SectionLink({ link: [text, href] }: { link: readonly [string, string] }) {
  return (
    <p>
      <TextLink href={href}>{text}</TextLink>
    </p>
  );
}
