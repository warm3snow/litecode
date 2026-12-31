import zh from './zh';

export type Locale = 'en' | 'zh';

export interface LocaleMeta {
  id: Locale;
  label: string;
  htmlLang: string;
}

export const LOCALES: LocaleMeta[] = [
  { id: 'en', label: 'English', htmlLang: 'en' },
  { id: 'zh', label: '中文', htmlLang: 'zh-CN' },
];

/** English is the source language: message keys are the English templates. */
export const MESSAGES: Record<Locale, Record<string, string>> = {
  en: {},
  zh,
};

export const DEFAULT_LOCALE: Locale = 'en';
