import { render } from "preact";
import { App, loadRoute, routeOf } from "./App.tsx";
import { I18nProvider } from "./i18n/I18n.tsx";
import { barePath, startLanguage } from "./i18n/language.ts";
import { loadLanguage } from "./i18n/texts.ts";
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

// A stored light or dark choice; with none, the CSS already follows the system.
applyTheme(initialTheme());

// No font request may depend on the text a page shows, so every face loads at once.
for (const face of document.fonts) {
  face.load().catch(() => undefined);
}

const root = document.getElementById("app");
// The pre-paint script is opening the Swedish page, so this one stays unrendered.
if (root && !document.documentElement.hidden) {
  // The dev panel (src/dev) wraps the app in the dev server only: a build drops this import.
  const Root = import.meta.env.DEV ? (await import("./dev/DevApp.tsx")).DevApp : App;
  const lang = startLanguage(location.pathname);
  // Loaded first, so render reuses the elements of the page the server sent, correcting any that differ.
  await Promise.all([loadLanguage(lang), loadRoute(routeOf(barePath(location.pathname)), lang)]);
  render(
    <I18nProvider initial={lang}>
      <Root secure={hasSecureCrypto()} theme={initialTheme()} />
    </I18nProvider>,
    root,
  );
}
