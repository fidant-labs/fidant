// The alerts for the relay asks on the send page (decision 0036). Each ask has
// its own schedule, timed from when that ask showed, and its own notification,
// which each of its alerts replaces. An ask that ends stops only its own alerts.

import { ALERT_AFTER_MS } from "../lib/notify.ts";

/**
 * Sounds or shows the `nth` alert (1, 2, 3) of one ask; `last` is the final one.
 * Returns a function that closes what it showed.
 */
export type FireAlert = (nth: number, last: boolean) => () => void;

export type AskAlerts = {
  /** The link IDs asking now. A new one starts its schedule; a gone one stops its alerts. */
  set(linkIds: readonly string[]): void;
  /** Stops every ask's alerts. */
  stop(): void;
};

export function askAlerts(fire: FireAlert, afterMs: readonly number[] = ALERT_AFTER_MS): AskAlerts {
  const open = new Map<string, () => void>();
  const start = (linkId: string) => {
    let close = () => {};
    const timers = afterMs.map((ms, i) =>
      setTimeout(() => {
        close();
        close = fire(i + 1, i === afterMs.length - 1);
      }, ms),
    );
    open.set(linkId, () => {
      timers.forEach(clearTimeout);
      close();
    });
  };
  const end = (linkId: string) => {
    open.get(linkId)?.();
    open.delete(linkId);
  };
  return {
    set(linkIds) {
      const now = new Set(linkIds);
      for (const linkId of [...open.keys()]) {
        if (!now.has(linkId)) {
          end(linkId);
        }
      }
      for (const linkId of now) {
        if (!open.has(linkId)) {
          start(linkId);
        }
      }
    },
    stop() {
      for (const linkId of [...open.keys()]) {
        end(linkId);
      }
    },
  };
}
