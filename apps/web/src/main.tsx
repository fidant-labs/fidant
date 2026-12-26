import { render } from "preact";
import { App, viewOf } from "./App.tsx";
import { I18nProvider } from "./i18n/I18n.tsx";
import { barePath, type Lang, localizedPath, startLanguage } from "./i18n/language.ts";
import { loadLanguage } from "./i18n/texts.ts";
import { movedSection } from "./pages/how/step-list.ts";
import { applyTheme, initialTheme } from "./theme.ts";

/** Encryption needs Web Crypto, which browsers only offer on HTTPS or localhost. */
function hasSecureCrypto(): boolean {
  return window.isSecureContext && typeof crypto !== "undefined" && crypto.subtle !== undefined;
}

/** The browser handles a drag only when an enabled field takes that kind (files into the file input, text into the other inputs and an editable textarea); anything else is cancelled so it cannot open the file and lose the page. */
function ignoreStrayDrop(event: DragEvent) {
  const target = event.target;
  const files = event.dataTransfer?.types.includes("Files") ?? false;
  if (
    (target instanceof HTMLInputElement &&
      !target.disabled &&
      (target.type === "file") === files) ||
    (target instanceof HTMLTextAreaElement && !target.disabled && !target.readOnly && !files)
  ) {
    return;
  }
  event.preventDefault();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = "none";
  }
}
window.addEventListener("dragover", ignoreStrayDrop);
window.addEventListener("drop", ignoreStrayDrop);

// Back or Forward to an entry made before a language switch shows the page in the current language.
// Added before the app's listeners, so the Router reads the fixed address.
addEventListener("popstate", () => {
  const current = localizedPath(location.pathname, document.documentElement.lang as Lang);
  if (current !== location.pathname) {
    history.replaceState(history.state, "", current + location.search + location.hash);
  }
});

// A stored light or dark choice; with none, the CSS already follows the system.
applyTheme(initialTheme());

const root = document.getElementById("app");
// The pre-paint script is opening the Swedish page, so this one stays unrendered.
// ponytail: a path with `//` gets the 404 page from the server, and stays as sent: preact-iso can't
// parse one that starts with `//`, and trims `/send//` to `/send`, so it wouldn't see the move to /send.
// A receive or request link's page still renders, to say the link is broken.
const unrouted = location.pathname.includes("//") && !/^\/[rs]\//.test(location.pathname);
if (root && !document.documentElement.hidden && !unrouted) {
  // The dev panel (src/dev) wraps the app in the dev server only: a build drops this import.
  const Root = import.meta.env.DEV ? (await import("./dev/DevApp.tsx")).DevApp : App;
  const lang = startLanguage(location.pathname);
  const moved = movedSection(barePath(location.pathname), location.hash);
  if (moved) {
    history.replaceState(history.state, "", localizedPath(moved, lang));
  }
  // Loaded first, so render reuses the elements of the page the server sent, correcting any that
  // differ (preact-iso's hydrate wouldn't correct them).
  try {
    await Promise.all([loadLanguage(lang), viewOf(barePath(location.pathname)).preload()]);
  } catch (error) {
    // The page the server sent stays, but nothing on it works, so say so (FID-916). Navigation already reloaded once.
    const notice = document.getElementById("load-failed");
    if (notice) {
      notice.hidden = false;
      notice.querySelector("button")?.addEventListener("click", () => location.reload());
    }
    throw error;
  }
  // Drawn again after "Clear it": the root keeps the first tree drawn, with the pages it opened, until the next.
  const draw = () =>
    render(
      <I18nProvider initial={lang}>
        <Root secure={hasSecureCrypto()} theme={initialTheme()} onClear={draw} />
      </I18nProvider>,
      root,
    );
  draw();
}
