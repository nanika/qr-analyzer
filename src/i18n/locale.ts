export type Locale = 'ja' | 'en';

export const SUPPORTED_LOCALES: readonly Locale[] = ['ja', 'en'] as const;
export const FALLBACK_LOCALE: Locale = 'en';

/**
 * Normalize a BCP-47 language tag (e.g., "ja-JP", "en_US", "JA") to a supported Locale,
 * or return null if unsupported.
 */
export function normalizeLocaleTag(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
  if (primary === 'ja') return 'ja';
  if (primary === 'en') return 'en';
  return null;
}

/**
 * Resolve the initial application locale.
 * Priority:
 *   1. URL query parameter `hl` (e.g., ?hl=ja, ?hl=en; unsupported values fall back to 'en')
 *   2. Browser language list (`navigator.languages` -> `navigator.language`)
 *   3. Fallback to 'en'
 */
export function resolveInitialLocale(
  search?: string,
  browserLanguages?: readonly string[] | null,
  browserLanguage?: string | null
): Locale {
  const effectiveSearch =
    search !== undefined ? search : typeof window !== 'undefined' ? window.location.search : '';

  if (effectiveSearch) {
    const params = new URLSearchParams(effectiveSearch);
    const hl = params.get('hl');
    if (hl !== null && hl.trim() !== '') {
      return normalizeLocaleTag(hl) ?? FALLBACK_LOCALE;
    }
  }

  const langs =
    browserLanguages !== undefined
      ? browserLanguages
      : typeof navigator !== 'undefined'
        ? navigator.languages
        : undefined;

  if (langs && langs.length > 0) {
    for (const tag of langs) {
      const matched = normalizeLocaleTag(tag);
      if (matched) return matched;
    }
  }

  const singleLang =
    browserLanguage !== undefined
      ? browserLanguage
      : typeof navigator !== 'undefined'
        ? navigator.language
        : undefined;

  return normalizeLocaleTag(singleLang) ?? FALLBACK_LOCALE;
}

/**
 * Update the browser URL's `hl` query parameter via history.replaceState
 * without altering other query parameters or the URL hash.
 */
export function syncLocaleQueryParam(locale: Locale): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const url = new URL(window.location.href);
  url.searchParams.set('hl', locale);
  window.history.replaceState(window.history.state, '', url.toString());
}

/**
 * Format locale code for Intl APIs (e.g. time formatting).
 */
export function toIntlLocale(locale: Locale): string {
  return locale === 'ja' ? 'ja-JP' : 'en-US';
}
