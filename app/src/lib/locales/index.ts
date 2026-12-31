import zh from './zh';

/** English is the source language: message keys are the English templates. */
export const MESSAGES = {
  en: {} as Record<string, string>,
  zh,
};

export type Locale = keyof typeof MESSAGES;

export interface LocaleMeta {
  id: Locale;
  label: string;
  htmlLang: string;
}

export const LOCALES: LocaleMeta[] = [
  { id: 'en', label: 'English', htmlLang: 'en' },
  { id: 'zh', label: '中文', htmlLang: 'zh-CN' },
];

export const DEFAULT_LOCALE: Locale = 'en';
