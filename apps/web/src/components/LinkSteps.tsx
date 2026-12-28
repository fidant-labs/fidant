// The step bar on a link's card (FID-775), and the line of bytes gone under it: the send page's
// recipient cards, the submit page's card and the request page's card show where a link is on its
// way to done. Its own file, so the receive page's chunk takes it without the send page's code.

import type { RecipientStatus } from "@fidant/transfer/sender-state";
import type { ComponentChildren } from "preact";
import { useI18n } from "../i18n/I18n.tsx";
import { formatProgress } from "../lib/format.ts";

const STEPS = ["waiting", "checking", "opened", "receiving", "delivered"] as const;
export type LinkStep = (typeof STEPS)[number];

/**
 * Where a link is on its way to delivered: finished steps green, the current one dark, and the
 * receiving step filling up as the file goes. Opened covers connecting and the offer, which follow
 * each other within seconds; with a safety number the check comes first, so connecting counts as
 * checking there. A link that stopped on the way is red up to where it stopped; any other failed
 * link can be opened again, so it is back at waiting. Nothing is green while the reply is held. Hidden from screen readers: the status sentence and the progress element
 * under it say the same. On a phone only the current step's name fits.
 */
export function LinkSteps({
  status,
  check,
  sent,
  stopped,
  names,
  held = false,
}: {
  status: RecipientStatus;
  check: boolean;
  /** The step a declined, interrupted or damaged transfer stopped at (`stoppedAt` in lib/stopped.ts). */
  stopped: LinkStep | undefined;
  /** How much of the file has gone, from 0 to 1. */
  sent: number;
  /** Names that replace the default ones, as on the submit page. */
  names?: Partial<Record<LinkStep, ComponentChildren>>;
  /** The request page holds the reply back. */
  held?: boolean;
}) {
  const { t } = useI18n();
  const steps = STEPS.filter((step) => check || step !== "checking");
  // Green as the bottom bar is once every link has delivered.
  const green = held ? "bg-primary" : "bg-emerald-600";
  const done = status === "delivered";
  const now: LinkStep =
    stopped ??
    (status === "connecting"
      ? check
        ? "checking"
        : "opened"
      : status === "offered"
        ? "opened"
        : status === "declined" || status === "failed"
          ? "waiting"
          : status);
  const at = steps.indexOf(now);
  return (
    <ol class="mt-2 mb-0 flex list-none gap-1 p-0 text-[0.75rem]" aria-hidden="true">
      {steps.map((step, i) => (
        <li key={step} class="min-w-0 flex-1">
          <span
            class={`block h-1 overflow-hidden rounded-full transition-colors ${stopped && i <= at ? "bg-destructive" : i < at || done ? green : i === at && step !== "receiving" ? "bg-primary" : "bg-border"}`}
          >
            {i === at && step === "receiving" && !stopped && (
              <span class={`block h-full ${green}`} style={{ width: `${sent * 100}%` }} />
            )}
          </span>
          <span
            class={`mt-1 flex whitespace-nowrap ${i === 0 ? "" : i === steps.length - 1 ? "justify-end" : "justify-center"} ${i === at ? "font-medium" : "text-muted-foreground max-sm:invisible"}`}
          >
            {names?.[step] ?? t.send.steps[step]}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The bytes gone under the steps, which draw them; screen readers get them here. */
export function SentLine({ label, sent, size }: { label: string; sent: number; size: number }) {
  const { lang } = useI18n();
  return (
    <p class="mt-3 mb-0 text-[0.85rem] text-muted-foreground tabular-nums">
      <progress class="sr-only" aria-label={label} max={size} value={sent} />
      {formatProgress(sent, size, lang)}
    </p>
  );
}
