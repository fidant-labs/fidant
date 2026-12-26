// How a connection runs, with a link to its /how step.

import type { OpenPath } from "@fidant/transfer/peer";
import { useI18n } from "../i18n/I18n.tsx";
import { Link, TextLink } from "./Link.tsx";

/** How a connection runs, on the send card: one line with a link to its /how step and nothing to open. */
export function PathNote({ path }: { path: OpenPath }) {
  const { t } = useI18n();
  const kind = path === "relay" ? "relay" : "direct";
  return (
    <p class="mt-2 mb-0 text-[0.9rem]">
      <span class="font-medium" aria-live="polite">
        {t.connection[kind].label}
      </span>{" "}
      <Link
        href={`/how/${kind}`}
        class="rounded-sm text-muted-foreground underline underline-offset-4"
      >
        {t.connection.more} <span class="max-[360px]:sr-only">{t.connection.about}</span>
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
      <p class="m-0 font-medium" aria-live="polite">
        {label}
      </p>
      <p class="mt-1 mb-0 text-muted-foreground">
        {explain}{" "}
        <TextLink href={`/how/${kind}`}>
          {t.connection.more} {t.connection.about}
        </TextLink>
      </p>
    </div>
  );
}
