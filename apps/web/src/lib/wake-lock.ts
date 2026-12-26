// Keeps the screen on while files move: a phone that locks by itself pauses the page. A refusal
// changes nothing. Safari refuses until one request comes within 5 s of a tap, then grants each until a reload.

let timer: ReturnType<typeof setTimeout> | undefined;
let lock: Promise<WakeLockSentinel | undefined> | undefined;

const ask = () => {
  navigator.wakeLock
    ?.request("screen")
    .then((held) => {
      document.removeEventListener("click", ask, true);
      renew();
      return held.release();
    })
    .catch(() => undefined);
};

/**
 * Asks at each tap until the browser grants a lock, and lets go of it at once: a page that sends, or
 * waits for an answer to its request, gets its last tap long before the first bytes move.
 */
export function askAtTap(): void {
  document.addEventListener("click", ask, true);
}

/** Lets go of the lock, also one not granted yet, and asks for a new one while the timer runs. */
const renew = () => {
  lock?.then((held) => held?.release());
  if (timer) {
    lock = navigator.wakeLock?.request("screen").catch(() => undefined);
  }
};

/**
 * Called each time bytes have moved: holds the page's one lock until 60 s after the last call,
 * which a lost connection that recovers stays within.
 */
export function keepScreenOn(): void {
  // The browser drops the lock as the page hides.
  document.onvisibilitychange = renew;
  const running = timer;
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    renew();
  }, 60_000);
  // Not on every call: a refused request would be repeated at each progress update.
  if (!running) {
    renew();
  }
}
