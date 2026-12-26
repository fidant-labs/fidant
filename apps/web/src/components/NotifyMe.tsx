// Notify me in the bottom bar of the send, submit and receive pages: the button that asks the
// browser, and what the browser answered.

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import { askToNotify, notifyPermission } from "../lib/notify.ts";
import { Icon } from "./icons.tsx";

export type NotifyMeState = {
  id: string;
  canAsk: boolean;
  answer: "on" | "blocked" | undefined;
  ask(): Promise<void>;
  /** Forgets the answer, for a new send. */
  clear(): void;
};

/**
 * `waiting`: there is something to wait for, so the page reads whether the browser may be asked.
 * That read is in an effect, so it never runs during prerender.
 */
export function useNotifyMe(id: string, waiting: boolean): NotifyMeState {
  const [canAsk, setCanAsk] = useState(false);
  const [answer, setAnswer] = useState<NotifyMeState["answer"]>(undefined);
  useEffect(() => {
    if (waiting) {
      setCanAsk(notifyPermission() === "default");
    }
  }, [waiting]);
  // When the answer replaces the button, it takes the focus the button (or nothing) held.
  useEffect(() => {
    const active = document.activeElement;
    if (answer && (active === document.body || active === document.getElementById(`${id}-me`))) {
      document.getElementById(`${id}-answer`)?.focus();
    }
  }, [answer]);
  return {
    id,
    canAsk,
    answer,
    ask: async () => {
      const permission = await askToNotify();
      if (permission !== "default") {
        setCanAsk(false);
        setAnswer(permission === "granted" ? "on" : "blocked");
      }
    },
    clear: () => setAnswer(undefined),
  };
}

/**
 * Notify me, the browser's answer and what the page adds share one grid cell, the hidden ones
 * keeping their space, so the bar's text doesn't move as they swap.
 */
export function NotifyMe({
  notifyMe,
  waiting,
  done,
  children,
}: {
  notifyMe: NotifyMeState;
  /** Something is on its way, so the button is worth offering. */
  waiting: boolean;
  /** Everything has arrived: the answer hides. */
  done: boolean;
  children?: ComponentChildren;
}) {
  const { t } = useI18n();
  const { id, canAsk, answer, ask } = notifyMe;
  return (
    <div class="grid max-w-full flex-none grid-cols-[minmax(0,auto)] items-center justify-items-end">
      <Button
        id={`${id}-me`}
        variant="outline"
        size="sm"
        // A bell alone on a phone, where the bar's text needs the room; the bell and the
        // words from sm up. The words stay for screen readers either way.
        className={`col-start-1 row-start-1 size-9 px-0 sm:h-fit sm:w-auto sm:px-2.5 ${waiting && canAsk ? "" : "invisible"}`}
        title={t.send.notifyMe}
        onClick={ask}
      >
        <Icon name="bell" class="size-4" />
        <span class="sr-only sm:not-sr-only">{t.send.notifyMe}</span>
      </Button>
      {answer && (
        // Takes the focus the button held, and tells the user what the browser answered.
        // Invisible while the button is offered again after an earlier answer.
        <p
          id={`${id}-answer`}
          tabIndex={-1}
          role="status"
          // Narrow, so the answer wraps instead of taking much width from the bar's text.
          class={`col-start-1 row-start-1 m-0 w-max max-w-28 text-right text-[0.8rem] leading-tight ${canAsk || done ? "invisible" : ""} text-muted-foreground`}
        >
          {answer === "on" ? t.send.notifyOn : t.send.notifyBlocked}
        </p>
      )}
      {children}
    </div>
  );
}
