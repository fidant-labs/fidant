// Keeps the screen on while files move: a phone that locks by itself pauses the page. A refusal
// changes nothing. Safari refuses until one request comes within 5 s of a tap, then grants each until a reload.

import { useEffect } from "preact/hooks";

let moving = 0;
let lock: Promise<WakeLockSentinel | undefined> | undefined;

/** Lets go of the lock, also one not granted yet, and asks for a new one while files move. */
const renew = () => {
  lock?.then((held) => held?.release());
  if (moving) {
    lock = navigator.wakeLock?.request("screen").catch(() => undefined);
  }
};

/** Holds the page's one lock until every transfer that called this has let go. */
export function keepScreenOn(): () => void {
  // The browser drops the lock as the page hides. Added once however often this runs, and never removed.
  addEventListener("visibilitychange", renew);
  moving++;
  renew();
  return () => {
    moving--;
    renew();
  };
}

/** `active` only while bytes move, never while the page waits for a person: that can take hours. */
export function useWakeLock(active: boolean): void {
  useEffect(() => (active ? keepScreenOn() : undefined), [active]);
}
