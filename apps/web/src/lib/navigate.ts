// Moving around the app without reloading the page.

const GLIDE_MS = 450;

let stopGlide = () => {};

/** Scrolls the window to `el` with an ease-in-out curve, past its top where a low window wouldn't show `field`, which it then focuses; stops if the user scrolls or leaves the page, jumps if they prefer less motion. */
export function glideTo(el: HTMLElement, field?: HTMLElement | null) {
  stopGlide();
  const offset = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  // At least the width of a focus ring.
  const cover = Math.max(
    8,
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0,
  );
  const goal = () =>
    scrollY +
    Math.max(
      el.getBoundingClientRect().top - offset,
      (field?.getBoundingClientRect().bottom ?? Number.NEGATIVE_INFINITY) + cover - innerHeight,
    );
  field?.focus({ preventScroll: true });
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
  stopGlide = stop;
  const events = ["wheel", "touchstart", "keydown", "popstate"] as const;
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
  stopGlide();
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
