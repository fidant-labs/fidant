// What the send page puts in the bottom bar's row (BarShell in components/PageBar.tsx).

import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { NotifyMe, type NotifyMeState } from "../../components/NotifyMe.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { TransferStatus } from "../../lib/favicon.ts";
import { onPhone } from "../../lib/on-phone.ts";

/** The open step, then how the links are doing, and Notify me or Send a new file or secret beside it. */
export function SendBarRow({
  status,
  stepText,
  sendingText,
  notifyMe,
  onNewSend,
}: {
  /** "idle" until there is a link, "active" while any is unfinished, "done" once all have delivered. */
  status: TransferStatus;
  /** The open step, shown before the first link. */
  stepText: string;
  /** How many links have delivered. */
  sendingText: string;
  notifyMe: NotifyMeState;
  onNewSend(): void;
}) {
  const { t } = useI18n();
  const unfinished = status === "active";
  const allDone = status === "done";
  return (
    <>
      {/* All three texts share one grid cell, the hidden ones keeping their space, so the bar is
          as tall at a step as while sending and when done, whichever text wraps to more lines
          (see SwapLabel). While every link has delivered, the other two leave the cell, so the
          narrower text beside Send a new file or secret sets its height alone and fits in three
          rows at 320 px; a link added then brings them back with the button gone. The text gives
          way on a narrow phone, hyphenating a long word, or breaking it where the browser can't,
          so the buttons beside it stay on the screen. */}
      <p
        class="m-0 grid min-w-0 flex-1 text-[0.9rem] leading-snug font-medium hyphens-auto wrap-anywhere"
        aria-hidden="true"
      >
        <span
          class={`col-start-1 row-start-1 flex items-center gap-3 ${allDone ? "hidden" : unfinished ? "invisible" : ""}`}
        >
          <span class="flex size-4 flex-none items-center justify-center">
            <span class="size-2 rounded-full bg-muted-foreground" />
          </span>
          <span>{stepText}</span>
        </span>
        <span
          class={`col-start-1 row-start-1 flex items-center gap-3 ${allDone ? "hidden" : unfinished ? "" : "invisible"}`}
        >
          {/* In a box as wide as the check that replaces it, so the text starts at the same place. */}
          <span class="flex size-4 flex-none items-center justify-center">
            <span class="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
          </span>
          <span>
            <span class="block">{sendingText}</span>
            <span class="block font-normal text-muted-foreground">
              {t.send.keepOpen(onPhone())}
            </span>
          </span>
        </span>
        <span
          class={`col-start-1 row-start-1 flex items-center gap-2 sm:gap-3 ${allDone ? "" : "invisible"}`}
        >
          <Icon name="check" class="size-4 flex-none" />
          <span>
            {/* Short, like "0 of 1 delivered" before it, so it fits beside Notify me on a phone;
                the status line says it in full. */}
            <span class="block">{t.send.doneTitle}</span>
            <span class="block font-normal">{t.send.closeTab}</span>
          </span>
        </span>
      </p>
      {/* Once there is a link, Notify me while sending, the browser's answer and Send a new
          file or secret once done share one grid cell. That button is only there once done, so
          while sending the cell is as narrow as the bell and the bar's text keeps to two rows. */}
      {(status !== "idle" || notifyMe.canAsk || notifyMe.answer) && (
        <NotifyMe notifyMe={notifyMe} waiting={unfinished} done={allDone}>
          {allDone && (
            // Only once every link has delivered, so it never cuts a transfer off.
            <Button
              size="sm"
              // On a phone it wraps to two short rows rather than squeezing the bar's text,
              // narrow enough that the done text beside it keeps to three rows at 320 px.
              className="col-start-1 row-start-1 bg-white text-emerald-800 hover:bg-white/90 focus-visible:border-white focus-visible:ring-white/60 max-sm:h-auto max-sm:max-w-28 max-sm:px-2 max-sm:py-1 max-sm:leading-tight max-sm:whitespace-normal"
              onClick={onNewSend}
            >
              {t.send.newSend}
            </Button>
          )}
        </NotifyMe>
      )}
    </>
  );
}
