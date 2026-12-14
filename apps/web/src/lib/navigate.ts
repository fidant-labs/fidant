// Moving around the app without reloading the page.

const GLIDE_MS = 450;

/** Scrolls the window to `el` with an ease-in-out curve; stops if the user scrolls, jumps if they prefer less motion. */
export function glideTo(el: HTMLElement) {
  const offset = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const goal = () => el.getBoundingClientRect().top + scrollY - offset;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    scrollTo({ top: goal(), behavior: "instant" });
    return;
  }
  const from = scrollY;
  const start = performance.now();
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  const events = ["wheel", "touchstart", "keydown"] as const;
  for (const name of events) {
    addEventListener(name, stop, { once: true, passive: true });
  }
  const step = (now: number) => {
    const t = Math.min((now - start) / GLIDE_MS, 1);
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    if (!stopped) {
      scrollTo({ top: from + (goal() - from) * eased, behavior: "instant" });
    }
    if (t < 1 && !stopped) {
      requestAnimationFrame(step);
    } else {
      for (const name of events) {
        removeEventListener(name, stop);
      }
    }
  };
  requestAnimationFrame(step);
}

/**
 * Changes the page without reloading it, so a transfer held in memory survives. A link that
 * leads to the address already shown makes no new history entry, so Back never stays put. The
 * untrusted popstate moves preact-iso's LocationProvider and the Router in App.tsx, which reads it
 * as no push, so the scroll to the top is here.
 */
export function navigate(href: string) {
  const target = new URL(href, location.href).href;
  if (target === location.href) {
    history.replaceState(history.state, "", target);
  } else {
    history.pushState(null, "", target);
  }
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}
