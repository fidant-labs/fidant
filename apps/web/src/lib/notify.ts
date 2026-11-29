// Browser notifications that tell the sender a link has delivered or needs an
// answer, and the recipient that a file or secret needs them or has arrived, and
// a beep for the sender's questions.
//
// A notification leaves the page: the operating system shows it and can keep
// it in its notification list, and some systems mirror that list to other
// devices. So callers pass only fixed text and counts, never a file name, a
// sender's or recipient's name, a link or a key.

import { notifyIcon } from "./notify-icon.ts";

const api = () => (typeof Notification === "undefined" ? undefined : Notification);

/** Where the page stands with notifications; "default" means asking is worth it. */
export function notifyPermission(): NotificationPermission | "unsupported" {
  const N = api();
  if (!N) {
    return "unsupported";
  }
  if (N.permission === "default") {
    // Chrome on Android has `Notification` but its constructor throws, because a page there
    // needs a service worker to notify. Without permission this shows nothing anywhere.
    try {
      new N("").close();
    } catch {
      return "unsupported";
    }
  }
  return N.permission;
}

/** Asks the browser for permission. Call it from a click. */
export async function askToNotify(): Promise<NotificationPermission | "unsupported"> {
  const N = api();
  if (!N) {
    return "unsupported";
  }
  try {
    // Older Safari has only the callback form, which returns nothing: awaiting that would
    // settle before the user answers. Newer browsers return a promise and still call the
    // callback, so whichever answer comes first wins.
    return await new Promise<NotificationPermission>((resolve, reject) => {
      const answer: Promise<NotificationPermission> | undefined = N.requestPermission(resolve);
      answer?.then(resolve, reject);
    });
  } catch {
    return N.permission;
  }
}

/** When the alerts for one open question go off, counted from when it shows. */
export const ALERT_AFTER_MS = [0, 60_000, 300_000];

/**
 * Shows a notification if the user allowed it and isn't looking at the page.
 * Clicking it brings the page back. Returns a function that closes it.
 */
export function notify(
  title: string,
  body: string,
  options?: { requireInteraction?: boolean },
): () => void {
  const N = api();
  if (N?.permission !== "granted" || document.hasFocus()) {
    return () => {};
  }
  try {
    // Inline, so a delivery asks the server for nothing. On macOS Chrome keeps its own icon
    // on the left and shows this one beside the text; elsewhere it takes the browser's place.
    const notification = new N(title, { body, icon: notifyIcon, ...options });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    return () => {
      try {
        notification.close();
      } catch {
        // Already gone.
      }
    };
  } catch {
    // What it tells is on the page; a notification is only a nudge.
    return () => {};
  }
}

let audio: AudioContext | undefined;

/**
 * Makes the page able to beep later, from a timer. Call it from a click:
 * browsers keep an audio context silent until the user has acted on the page.
 */
export function armSound(): void {
  try {
    if (typeof AudioContext === "undefined") {
      return;
    }
    audio ??= new AudioContext();
    audio.resume().catch(() => {});
  } catch {
    // No sound; the page still shows what the beep would have pointed at.
  }
}

/**
 * How long a beep waits for a paused audio context to resume. A browser can hold `resume()`
 * open until the next click, and a beep that late would sound for an ask long since answered,
 * or together with the beeps queued after it.
 */
export const RESUME_WAIT_MS = 1000;

/**
 * Plays `times` short tones, louder the more there are. Silent unless `armSound` worked.
 * A browser can pause the context while the tab is in the background (Safari on iPhone), so a
 * paused one is resumed first; a browser may still refuse that without a click.
 */
export function beep(times: number): void {
  const context = audio;
  if (context?.state === "running") {
    play(context, times);
    return;
  }
  if (context?.state !== "suspended" && context?.state !== "interrupted") {
    return;
  }
  const asked = Date.now();
  context
    .resume()
    .then(() => {
      if (context.state === "running" && Date.now() - asked <= RESUME_WAIT_MS) {
        play(context, times);
      }
    })
    .catch(() => {});
}

function play(context: AudioContext, times: number): void {
  try {
    const gain = context.createGain();
    gain.gain.value = Math.min(1, 0.2 * times);
    gain.connect(context.destination);
    for (let i = 0; i < times; i++) {
      const tone = context.createOscillator();
      tone.frequency.value = 880;
      tone.connect(gain);
      const at = context.currentTime + i * 0.3;
      tone.start(at);
      tone.stop(at + 0.15);
    }
  } catch {
    // As in armSound.
  }
}
