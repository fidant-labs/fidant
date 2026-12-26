// A link's activity (decision 0177): the button on its card, and the dialog with every line. The open
// dialog makes the card's live status sentence inert, so its list is a live region of its own.

import { useEffect, useId, useRef } from "preact/hooks";
import { Button, dropRepeat } from "#components/ui/button";
import { ACTIVITY } from "../i18n/activity.ts";
import { useI18n } from "../i18n/I18n.tsx";
import type { Lang } from "../i18n/language.ts";
import type { ActivityLog } from "../lib/activity.ts";
import { formatClock } from "../lib/format.ts";
import { Hint } from "./text.tsx";

export function ActivityButton({
  name,
  log,
  onOpen,
}: {
  name: string;
  log: ActivityLog;
  onOpen(): void;
}) {
  const texts = ACTIVITY[useI18n().lang];
  return (
    <Button
      variant="ghost"
      aria-haspopup="dialog"
      aria-label={texts.buttonFor(log.length, name)}
      className="h-6 px-1.5 text-[0.8rem] font-normal text-muted-foreground tabular-nums"
      onKeyDown={dropRepeat}
      onClick={(event) => {
        // Safari doesn't focus a clicked button, and the dialog gives focus back to what had it.
        event.currentTarget.focus();
        onOpen();
      }}
    >
      {texts.button(log.length)}
    </Button>
  );
}

/** The day a line starts, when it isn't the day of the line before it, or today for the first. */
function newDay(log: ActivityLog, i: number, lang: Lang): string | undefined {
  const day = (at: number) => new Date(at).toDateString();
  const at = log[i]?.at ?? 0;
  return day(at) === day(log[i - 1]?.at ?? Date.now())
    ? undefined
    : new Date(at).toLocaleDateString(lang, { day: "numeric", month: "long" });
}

/** Open while it has a `log`. */
export function ActivityDialog({
  name,
  log,
  onClose,
}: {
  name: string | undefined;
  log: ActivityLog | undefined;
  onClose(): void;
}) {
  const { t, lang } = useI18n();
  const texts = ACTIVITY[lang];
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const open = name !== undefined && log !== undefined;
  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [open]);
  // Opens at the newest line, and stays there as lines come unless the reader scrolled up.
  const height = useRef(0);
  useEffect(() => {
    const el = dialog.current;
    if (!open || !el) {
      height.current = 0;
      return;
    }
    if (el.scrollTop + el.clientHeight >= height.current - 8) {
      el.scrollTop = el.scrollHeight;
    }
    height.current = el.scrollHeight;
  }, [open, log]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      class="m-auto w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-border bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-black/50"
      onClose={onClose}
    >
      {open && (
        <>
          <h3
            id={titleId}
            tabIndex={-1}
            autofocus
            class="top-0 m-0 bg-popover px-6 pt-6 pb-4 text-[1.25rem] font-bold wrap-anywhere outline-none [@media(min-height:36rem)]:sticky"
          >
            {texts.title(name)}
          </h3>
          <div role="log" aria-labelledby={titleId}>
            <ol class="m-0 list-none [@media(min-height:36rem)]:min-h-42 px-6 py-0 text-[0.9rem] leading-5">
              {log.map(({ at, event, sender }, i) => {
                const day = newDay(log, i, lang);
                return (
                  <li key={i} class="flex flex-wrap items-baseline gap-x-2 py-1">
                    {day && <span class="w-full font-semibold">{day}</span>}
                    <time
                      datetime={new Date(at).toISOString()}
                      class="font-mono text-[0.9em] text-muted-foreground"
                    >
                      {formatClock(at)}
                    </time>
                    <span class="min-w-0 flex-1">
                      {sender === undefined
                        ? texts.events[event]
                        : texts.sender(sender, texts.events[event])}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
          <div class="bottom-0 [@media(min-height:36rem)]:sticky flex items-center justify-between gap-4 bg-popover px-6 pt-4 pb-6">
            <Hint class="m-0">{texts.note}</Hint>
            <Button variant="outline" onKeyDown={dropRepeat} onClick={onClose}>
              {t.common.close}
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
