// React side of the translations: the provider that holds the current
// language, and the useI18n() hook every component uses.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  getLang,
  languageInfo,
  setCurrentLang,
  translate,
  translateMessage,
  translatePlural,
} from "./core";
import type { Key, Lang, LanguageInfo, Msg, PluralKey } from "./core";

export { LANGUAGES, msg } from "./core";
export type { Key, Lang, Msg } from "./core";

interface I18nState {
  lang: Lang;
  setLang: (lang: Lang) => void;
  info: LanguageInfo;
  /** Translate a key: t("search.title"), t("hotels.within", { radius: 1500 }). */
  t: (key: Key, params?: Record<string, string | number>) => string;
  /** Translate a key with plural forms: tp("unit.night", 3). */
  tp: (key: PluralKey, count: number, params?: Record<string, string | number>) => string;
  /** Translate a message from the backend or the validators (or pass a plain string through). */
  tm: (message: Msg | string) => string;
}

const I18nContext = createContext<I18nState | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(getLang);

  const setLang = useCallback((next: Lang) => {
    setCurrentLang(next);
    setLangState(next);
  }, []);

  // The page language and direction follow the choice: <html lang="ar" dir="rtl">.
  useEffect(() => {
    const info = languageInfo(lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = info.dir;
    document.title = translate("app.title");
  }, [lang]);

  // The value changes with the language, so every consumer re-renders in the new language.
  const value = useMemo<I18nState>(
    () => ({
      lang,
      setLang,
      info: languageInfo(lang),
      t: translate,
      tp: translatePlural,
      tm: translateMessage,
    }),
    [lang, setLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nState {
  const state = useContext(I18nContext);
  if (!state) throw new Error("useI18n must be used inside <I18nProvider>");
  return state;
}
