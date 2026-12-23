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

/** Whether the middle of `el` shows: on screen, and under neither the header nor the bottom bar. */
export function onScreen(el: HTMLElement): boolean {
  const { left, top, width, height } = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

let route: ((url: string) => void) | undefined;

/** Layout hands over preact-iso's `route`, so its Router scrolls to the top once the new page shows. */
export function routeWith(to: (url: string) => void) {
  route = to;
}

/**
 * Changes the page without reloading it, so a transfer held in memory survives. A new path goes
 * through preact-iso, whose Router scrolls to the top only after the new page has rendered, so the
 * old one never jumps first. A move that keeps the path (a fragment, a link to the page shown)
 * makes no new history entry when the address is the same, so Back never stays put; the untrusted
 * popstate moves Layout's place, and preact-iso reads it as no push, so the scroll to the top is here.
 */
export function navigate(href: string) {
  const url = new URL(href, location.href);
  if (route && url.pathname !== location.pathname) {
    route(url.pathname + url.search + url.hash);
    return;
  }
  if (url.href === location.href) {
    history.replaceState(history.state, "", url.href);
  } else {
    history.pushState(null, "", url.href);
  }
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}
