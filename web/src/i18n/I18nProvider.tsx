import { ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { CoreMessageKey, formatCoreMessage } from './coreMessages'
import { translateText } from './translator'
import { LOCALE_OPTIONS, LOCALE_STORAGE_KEY, Locale, LocaleBundle, detectInitialLocale } from './types'

interface I18nContextValue {
  locale: Locale
  setLocale: (next: Locale) => void
  t: (key: CoreMessageKey, params?: Record<string, string | number>) => string
  tx: (zhText: string) => string
  loadingLocale: boolean
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'zh-CN',
  setLocale: () => {},
  t: (key, params) => formatCoreMessage('zh-CN', key, params),
  tx: (text) => text,
  loadingLocale: false,
})

const TRANSLATED_ATTRS = ['placeholder', 'title', 'aria-label'] as const
const SKIP_TEXT_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA'])
const SKIP_ATTR_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE'])
const CJK_RE = /[\u4e00-\u9fff]/

const origTextMap = new WeakMap<Text, string>()
const lastAppliedTextMap = new WeakMap<Text, string>()
const origAttrMap = new WeakMap<Element, Partial<Record<(typeof TRANSLATED_ATTRS)[number], string>>>()
const lastAppliedAttrMap = new WeakMap<Element, Partial<Record<(typeof TRANSLATED_ATTRS)[number], string>>>()

const bundleCache: Partial<Record<Locale, LocaleBundle>> = {}

async function loadLocaleBundle(locale: Locale): Promise<LocaleBundle | null> {
  if (locale === 'zh-CN') return null
  if (bundleCache[locale]) return bundleCache[locale]!
  if (locale === 'en') {
    const mod = await import('./locales/en')
    bundleCache.en = mod.default
    return mod.default
  }
  if (locale === 'ja') {
    const mod = await import('./locales/ja')
    bundleCache.ja = mod.default
    return mod.default
  }
  return null
}

function isSkippedElement(el: Element | null, forAttrs = false): boolean {
  const skipTags = forAttrs ? SKIP_ATTR_TAGS : SKIP_TEXT_TAGS
  let cur: Element | null = el
  while (cur) {
    if (skipTags.has(cur.tagName)) return true
    if (cur.hasAttribute('data-i18n-ignore')) return true
    if (cur.getAttribute('contenteditable') === 'true') return true
    if (cur.classList?.contains('katex')) return true
    cur = cur.parentElement
  }
  return false
}

function applyTextNode(node: Text, locale: Locale, bundle: LocaleBundle | null) {
  const parent = node.parentElement
  if (!parent || isSkippedElement(parent)) return
  const current = node.nodeValue ?? ''
  if (!current.trim()) return

  const lastApplied = lastAppliedTextMap.get(node)
  if (locale === 'zh-CN') {
    // Only restore nodes that WE actually translated AND React hasn't replaced with newer content
    const canonical = origTextMap.get(node)
    if (canonical !== undefined && lastApplied !== undefined && current === lastApplied && current !== canonical) {
      node.nodeValue = canonical
    }
    lastAppliedTextMap.delete(node)
    origTextMap.delete(node)
    return
  }

  // Non-Chinese locale: only cache canonical source when node contains CJK (never cache pure numbers like "0"!)
  if (lastApplied !== undefined && current === lastApplied) {
    // Node still holds our previously translated text; re-translate from canonical source
  } else if (CJK_RE.test(current)) {
    origTextMap.set(node, current)
  } else {
    // Pure ASCII/numeric node (e.g. dynamic counter 0 -> 35): clear stale cache & leave untouched
    origTextMap.delete(node)
    lastAppliedTextMap.delete(node)
    return
  }

  const canonical = origTextMap.get(node)
  if (!bundle || !canonical || !CJK_RE.test(canonical)) return

  const translated = translateText(canonical, locale, bundle)
  if (translated !== current) {
    node.nodeValue = translated
  }
  lastAppliedTextMap.set(node, translated)
}

function applyElementAttrs(el: Element, locale: Locale, bundle: LocaleBundle | null) {
  if (isSkippedElement(el, true)) return
  for (const attr of TRANSLATED_ATTRS) {
    const val = el.getAttribute(attr)
    if (!val) continue
    let origStore = origAttrMap.get(el)
    let lastStore = lastAppliedAttrMap.get(el)

    if (locale === 'zh-CN') {
      const canonical = origStore?.[attr]
      const last = lastStore?.[attr]
      if (canonical !== undefined && last !== undefined && val === last && val !== canonical) {
        el.setAttribute(attr, canonical)
      }
      if (lastStore) delete lastStore[attr]
      if (origStore) delete origStore[attr]
      continue
    }

    if (!origStore) {
      origStore = {}
      origAttrMap.set(el, origStore)
    }
    if (!lastStore) {
      lastStore = {}
      lastAppliedAttrMap.set(el, lastStore)
    }

    if (lastStore[attr] !== undefined && val === lastStore[attr]) {
      // keep canonical
    } else if (CJK_RE.test(val)) {
      origStore[attr] = val
    } else {
      delete origStore[attr]
      delete lastStore[attr]
      continue
    }

    const canonical = origStore[attr]
    if (!bundle || !canonical || !CJK_RE.test(canonical)) continue
    const translated = translateText(canonical, locale, bundle)
    if (translated !== val) {
      el.setAttribute(attr, translated)
    }
    lastStore[attr] = translated
  }
}

function sweepSubtree(root: Node, locale: Locale, bundle: LocaleBundle | null) {
  if (root.nodeType === Node.TEXT_NODE) {
    applyTextNode(root as Text, locale, bundle)
    return
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return
  const rootEl = root as Element
  if (isSkippedElement(rootEl, true)) return

  applyElementAttrs(rootEl, locale, bundle)
  if (isSkippedElement(rootEl, false)) return

  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let current = walker.nextNode()
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) {
      applyTextNode(current as Text, locale, bundle)
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      applyElementAttrs(current as Element, locale, bundle)
    }
    current = walker.nextNode()
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => detectInitialLocale())
  // Pair the loaded bundle tightly with its target locale so switching en -> ja NEVER sweeps the DOM with a stale en bundle!
  const [loadedBundle, setLoadedBundle] = useState<{ locale: Locale; bundle: LocaleBundle } | null>(null)
  const [loadingLocale, setLoadingLocale] = useState(false)
  const applyingRef = useRef(false)
  const activeBundle = loadedBundle && loadedBundle.locale === locale ? loadedBundle.bundle : null
  const localeRef = useRef<Locale>(locale)
  const bundleRef = useRef<LocaleBundle | null>(activeBundle)

  localeRef.current = locale
  bundleRef.current = activeBundle

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next)
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next)
    } catch {
      // ignore storage errors
    }
  }, [])

  // Sync <html lang>, <title>, and load target bundle lazily
  const origDocTitleRef = useRef<string | null>(null)
  useEffect(() => {
    const opt = LOCALE_OPTIONS.find((o) => o.code === locale) || LOCALE_OPTIONS[0]
    document.documentElement.lang = opt.htmlLang
    if (origDocTitleRef.current === null && document.title) {
      origDocTitleRef.current = document.title
    }
    let cancelled = false

    if (locale === 'zh-CN') {
      setLoadedBundle(null)
      setLoadingLocale(false)
      if (origDocTitleRef.current) {
        document.title = origDocTitleRef.current
      }
      if (document.body) {
        applyingRef.current = true
        try {
          sweepSubtree(document.body, 'zh-CN', null)
        } finally {
          applyingRef.current = false
        }
      }
      return
    }

    setLoadingLocale(true)
    loadLocaleBundle(locale)
      .then((loaded) => {
        if (cancelled) return
        setLoadedBundle(loaded ? { locale, bundle: loaded } : null)
        setLoadingLocale(false)
        if (origDocTitleRef.current) {
          document.title = translateText(origDocTitleRef.current, locale, loaded)
        }
        if (document.body) {
          applyingRef.current = true
          try {
            sweepSubtree(document.body, locale, loaded)
          } finally {
            applyingRef.current = false
          }
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingLocale(false)
      })

    return () => {
      cancelled = true
    }
  }, [locale])

  // Live MutationObserver keeps dynamically mounted modals/drawers/tables 100% localized
  useEffect(() => {
    if (locale === 'zh-CN' || !activeBundle || !document.body) return
    let rafId = 0
    const pendingRoots = new Set<Node>()

    const flush = () => {
      rafId = 0
      if (applyingRef.current) return
      const curLocale = localeRef.current
      const curBundle = bundleRef.current
      if (curLocale === 'zh-CN' || !curBundle) {
        pendingRoots.clear()
        return
      }
      applyingRef.current = true
      try {
        for (const r of pendingRoots) {
          if (document.body.contains(r)) {
            sweepSubtree(r, curLocale, curBundle)
          }
        }
        pendingRoots.clear()
      } finally {
        applyingRef.current = false
      }
    }

    const observer = new MutationObserver((mutations) => {
      if (applyingRef.current) return
      for (const m of mutations) {
        if (m.type === 'characterData' && m.target) {
          pendingRoots.add(m.target)
        } else if (m.type === 'attributes' && m.target) {
          pendingRoots.add(m.target)
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((n) => pendingRoots.add(n))
        }
      }
      if (pendingRoots.size > 0 && !rafId) {
        rafId = requestAnimationFrame(flush)
      }
    })

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['placeholder', 'title', 'aria-label'],
    })

    // Run one immediate sweep to catch anything mounted before observer attached
    applyingRef.current = true
    try {
      sweepSubtree(document.body, locale, activeBundle)
    } finally {
      applyingRef.current = false
    }

    return () => {
      observer.disconnect()
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [locale, activeBundle])

  const t = useCallback(
    (key: CoreMessageKey, params?: Record<string, string | number>) => formatCoreMessage(locale, key, params),
    [locale],
  )

  const tx = useCallback(
    (zhText: string) => translateText(zhText, locale, activeBundle),
    [locale, activeBundle],
  )

  return (
    <I18nContext.Provider value={{ locale, setLocale, t, tx, loadingLocale }}>
      {children}
    </I18nContext.Provider>
  )
}

export function useI18n() {
  return useContext(I18nContext)
}
