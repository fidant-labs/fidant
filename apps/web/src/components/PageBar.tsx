// The bar at the bottom of the receive page and the submit page: what the page is doing, its progress,
// Notify me and the traces. The send page has its own, with what several links need.

import type { ComponentChildren } from "preact";
import { Button } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import type { TraceLog } from "../lib/trace-log.ts";
import { Icon, TraceDrawer } from "../ui.tsx";

export function PageBar({
  main,
  sub,
  done,
  waiting,
  progress,
  traces,
  facts,
  visible,
  notifyId,
  canAskToNotify,
  notifyAnswer,
  onNotify,
}: {
  main: string;
  sub: string | undefined;
  /** Everything has arrived: the bar turns green. */
  done: boolean;
  /** Something is on its way, so Notify me is worth offering. */
  waiting: boolean;
  /** How much has gone, from 0 to 1. */
  progress: number;
  traces: TraceLog;
  /** The file's facts for the traces panel. The file's name never shows there. */
  facts: ReadonlyArray<readonly [string, ComponentChildren]>;
  visible: boolean;
  notifyId: string;
  canAskToNotify: boolean;
  notifyAnswer: "on" | "blocked" | undefined;
  onNotify(): void;
}) {
  const { t } = useI18n();
  return (
    <div
      data-bottom-bar
      data-page-bar
      // White on emerald-700 is 5.5:1.
      class={`fixed inset-x-0 bottom-0 z-40 overflow-hidden bg-background/80 px-4 py-1.5 backdrop-blur-xl transition-colors duration-700 motion-reduce:transition-none ${done ? "text-white" : ""}`}
    >
      {/* The green that takes the bar once the file or secret has arrived, as on the send page. */}
      <div
        class={`absolute inset-x-0 top-0 h-[170%] bg-linear-to-b from-emerald-700 from-60% to-transparent transition-transform duration-700 ease-out motion-reduce:transition-none ${done ? "translate-y-0" : "-translate-y-full"}`}
        aria-hidden="true"
      />
      {/* The bar's top edge: a track that fills while the file arrives and stays full once done. */}
      <div class="absolute inset-x-0 top-0 h-1 bg-border" aria-hidden="true">
        {progress > 0 && (
          <div
            class={`h-full transition-[width,background-color] motion-reduce:transition-none ${done ? "bg-emerald-400" : "bg-emerald-600"}`}
            style={{ width: `${progress * 100}%` }}
          />
        )}
      </div>
      {/* The row with the text and Notify me is centred with the page's column, at most as wide;
          the Traces button is at the bar's right edge. On a phone the row takes what the button
          leaves. */}
      <div class="relative grid grid-cols-[1fr_minmax(0,36rem)_1fr] items-center">
        <div
          data-bar-row
          class="col-start-2 flex min-h-[3.95rem] min-w-0 items-center gap-2 sm:gap-3"
        >
          {/* The step's heading says the same, so this is no live region. */}
          <p class="m-0 flex min-w-0 flex-1 items-center gap-3 text-[0.9rem] leading-snug font-medium hyphens-auto wrap-anywhere">
            {done ? (
              <Icon name="check" class="size-4 flex-none" />
            ) : (
              <span class="flex size-4 flex-none items-center justify-center" aria-hidden="true">
                <span
                  class={
                    waiting
                      ? "size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
                      : "size-2 rounded-full bg-muted-foreground"
                  }
                />
              </span>
            )}
            <span>
              <span class="block">{main}</span>
              {sub && (
                <span class={`block font-normal ${done ? "" : "text-muted-foreground"}`}>
                  {sub}
                </span>
              )}
            </span>
          </p>
          {/* Notify me and the browser's answer share one grid cell, the hidden one keeping its
            space, so the bar's text doesn't move as they swap. */}
          {(canAskToNotify || notifyAnswer) && (
            <div class="grid flex-none items-center justify-items-end">
              <Button
                id={`${notifyId}-me`}
                type="button"
                variant="outline"
                size="sm"
                // A bell alone on a phone, the bell and the words from sm up, as on the send page.
                className={`col-start-1 row-start-1 size-9 px-0 sm:h-7 sm:w-auto sm:px-2.5 ${waiting && canAskToNotify ? "" : "invisible"}`}
                title={t.send.notifyMe}
                onClick={onNotify}
              >
                <Icon name="bell" class="size-4" />
                <span class="sr-only sm:not-sr-only">{t.send.notifyMe}</span>
              </Button>
              {notifyAnswer && (
                // Takes the focus the button held, and tells the recipient what the browser answered.
                <p
                  id={`${notifyId}-answer`}
                  tabIndex={-1}
                  role="status"
                  class={`col-start-1 row-start-1 m-0 w-max max-w-28 text-right text-[0.8rem] leading-tight ${canAskToNotify || done ? "invisible" : ""} text-muted-foreground`}
                >
                  {notifyAnswer === "on" ? t.send.notifyOn : t.send.notifyBlocked}
                </p>
              )}
            </div>
          )}
        </div>
        <div class="col-start-3 flex justify-end pl-2 sm:pl-3">
          <TraceDrawer onGreen={done} visible={visible} traces={traces} facts={facts} />
        </div>
      </div>
    </div>
  );
}
