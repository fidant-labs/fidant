// A link's activity (decision 0177): the button on its card, and the dialog with every line. No live
// region: the card's status sentence is one already, so a screen reader hears each event once.

import { useEffect, useId, useRef } from "preact/hooks";
import { Button } from "#components/ui/button";
import { ACTIVITY } from "../i18n/activity.ts";
import { useI18n } from "../i18n/I18n.tsx";
import type { ActivityLog } from "../lib/activity.ts";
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
    const el = dialog.current;
    if (open && el) {
      el.showModal();
      el.scrollTop = el.scrollHeight;
    } else {
      el?.close();
    }
  }, [open]);
  const time = new Intl.DateTimeFormat(lang, { timeStyle: "medium", hourCycle: "h23" });
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      closedby="any"
      class="m-auto w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-border bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-black/50"
      onClose={onClose}
    >
      {open && (
        <>
          <h3
            id={titleId}
            class="sticky top-0 m-0 bg-popover px-6 pt-6 pb-4 text-[1.25rem] font-bold wrap-anywhere"
          >
            {texts.title(name)}
          </h3>
          <ol class="m-0 min-h-42 list-none px-6 py-0 text-[0.9rem] leading-5">
            {log.map(({ at, event, sender }, i) => (
              <li key={i} class="flex items-baseline gap-2 py-1">
                <time
                  datetime={new Date(at).toISOString()}
                  class="font-mono text-[0.9em] text-muted-foreground"
                >
                  {time.format(at)}
                </time>
                <span>
                  {sender === undefined
                    ? texts.events[event]
                    : texts.sender(sender, texts.events[event])}
                </span>
              </li>
            ))}
          </ol>
          <div class="sticky bottom-0 flex items-center justify-between gap-4 bg-popover px-6 pt-4 pb-6">
            <Hint class="m-0">{texts.note}</Hint>
            <Button variant="outline" onClick={onClose}>
              {t.common.close}
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
