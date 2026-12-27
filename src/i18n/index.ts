import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from './locales/en';
import { ja } from './locales/ja';
import {
  FALLBACK_LOCALE,
  normalizeLocaleTag,
  resolveInitialLocale,
  syncLocaleQueryParam,
  type Locale,
} from './locale';

export const resources = {
  en: { translation: en },
  ja: { translation: ja },
} as const;

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: (typeof resources)['en'];
  }
}

const initialLocale = resolveInitialLocale();

if (!i18next.isInitialized) {
  void i18next.use(initReactI18next).init({
    resources,
    lng: initialLocale,
    fallbackLng: FALLBACK_LOCALE,
    supportedLngs: ['en', 'ja'],
    initAsync: false,
    interpolation: {
      escapeValue: false,
    },
    returnNull: false,
  });
}

export function applyDocumentLocale(locale: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.title = i18next.getFixedT(locale)('meta.title');
}

applyDocumentLocale(initialLocale);

export function getCurrentLocale(): Locale {
  return normalizeLocaleTag(i18next.resolvedLanguage ?? i18next.language) ?? FALLBACK_LOCALE;
}

export function getCoreT(locale?: Locale) {
  return i18next.getFixedT(locale ?? getCurrentLocale());
}

export function changeAppLocale(next: Locale): void {
  void i18next.changeLanguage(next);
  applyDocumentLocale(next);
  syncLocaleQueryParam(next);
}

export { i18next };
export type { Locale };
