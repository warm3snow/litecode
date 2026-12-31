import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_LOCALE, LOCALES, MESSAGES, type Locale } from './locales';

type Params = Record<string, string | number>;

const STORAGE_KEY = 'litecode.locale';

export function isLocale(value: string | null | undefined): value is Locale {
  return Boolean(value && LOCALES.some((item) => item.id === value));
}

function readLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    /* storage may be unavailable */
  }
  return DEFAULT_LOCALE;
}

function interpolate(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    params[key] !== undefined ? String(params[key]) : match,
  );
}

export function translate(locale: Locale, source: string, params?: Params): string {
  const template = MESSAGES[locale]?.[source] ?? MESSAGES.en[source] ?? source;
  return interpolate(template, params);
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (source: string, params?: Params) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  t: (source, params) => interpolate(source, params),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => readLocale());

  useEffect(() => {
    const meta = LOCALES.find((item) => item.id === locale) ?? LOCALES[0];
    document.documentElement.lang = meta.htmlLang;
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      /* storage may be unavailable */
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => setLocaleState(next), []);
  const t = useCallback((source: string, params?: Params) => translate(locale, source, params), [locale]);
  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
