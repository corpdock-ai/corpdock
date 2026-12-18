export type Locale = 'zh-CN' | 'en' | 'ja'

export interface LocaleOption {
  code: Locale
  label: string
  nativeLabel: string
  shortLabel: string
  htmlLang: string
}

export const LOCALE_STORAGE_KEY = 'corpdock_locale_v1'

export const LOCALE_OPTIONS: LocaleOption[] = [
  { code: 'zh-CN', label: '简体中文', nativeLabel: '简体中文', shortLabel: '中文', htmlLang: 'zh-CN' },
  { code: 'en', label: 'English', nativeLabel: 'English', shortLabel: 'EN', htmlLang: 'en' },
  { code: 'ja', label: '日本語', nativeLabel: '日本語', shortLabel: '日本語', htmlLang: 'ja' },
]

export interface PatternRule {
  regex: RegExp
  replace: string | ((substring: string, ...args: string[]) => string)
}

export interface LocaleBundle {
  phrases: Record<string, string>
  patterns: PatternRule[]
  glossary: Array<[string, string]>
}

export function normalizeLocale(input?: string | null): Locale {
  if (!input) return 'zh-CN'
  const low = input.trim().toLowerCase()
  if (low === 'en' || low.startsWith('en-')) return 'en'
  if (low === 'ja' || low.startsWith('ja-') || low === 'jp') return 'ja'
  if (low === 'zh' || low.startsWith('zh-')) return 'zh-CN'
  return 'zh-CN'
}

export function detectInitialLocale(navLang?: string | null): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY)
    if (saved === 'zh-CN' || saved === 'en' || saved === 'ja') {
      return saved
    }
  } catch {
    // ignore storage errors in restricted environments
  }
  const browserLang =
    navLang ??
    (typeof navigator !== 'undefined' ? navigator.language || navigator.languages?.[0] || '' : '')
  if (browserLang) {
    return normalizeLocale(browserLang)
  }
  return 'zh-CN'
}
