import { type ComponentChildren, createContext } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Lang, localizedPath, rememberLanguage } from "./language.ts";
import type { Messages } from "./site-en.ts";
import { loadLanguage, siteText } from "./texts.ts";

type I18nValue = { lang: Lang; t: Messages; setLang: (lang: Lang) => void };

const I18nContext = createContext({} as I18nValue);

/** Switching loads the other language, then re-renders in place and changes the address without loading it, so a transfer held in page memory survives it. */
export function I18nProvider({
  initial,
  children,
}: {
  initial: Lang;
  children: ComponentChildren;
}) {
  const [lang, setLangState] = useState(initial);
  const picks = useRef(0);
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = (next: Lang) => {
    const pick = ++picks.current;
    loadLanguage(next).then(
      () => {
        if (pick !== picks.current) {
          return;
        }
        rememberLanguage(next);
        // Laid out before the text changes: in one layout, WebKit keeps back the scroll that holds the page still, and makes it under the next press.
        document.documentElement.lang = next;
        document.documentElement.getBoundingClientRect();
        setLangState(next);
        const path = localizedPath(location.pathname, next);
        if (path !== location.pathname) {
          history.replaceState(history.state, "", path + location.search + location.hash);
        }
      },
      () => undefined,
    );
  };
  return (
    <I18nContext.Provider value={{ lang, t: siteText(lang), setLang }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
