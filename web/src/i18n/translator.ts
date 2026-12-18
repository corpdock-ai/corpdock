import type { Locale, LocaleBundle } from './types'

const CJK_RE = /[\u4e00-\u9fff]/
const FILE_EXT_RE = /\.(pdf|docx?|xlsx?|pptx?|csv|md|txt|html?|png|jpe?g|webp|gif|svg|zip|json|ya?ml|go|tsx?|py|sh)$/i

const normalizedIndexCache = new WeakMap<LocaleBundle, Map<string, string>>()

function normalizeKey(s: string): string {
  return s
    .replace(/\s*（/g, ' (')
    .replace(/）/g, ')')
    .replace(/\s*\(/g, ' (')
    .replace(/。$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function getNormalizedIndex(bundle: LocaleBundle): Map<string, string> {
  let idx = normalizedIndexCache.get(bundle)
  if (!idx) {
    idx = new Map<string, string>()
    for (const [k, v] of Object.entries(bundle.phrases)) {
      const nk = normalizeKey(k)
      if (!idx.has(nk)) idx.set(nk, v)
    }
    normalizedIndexCache.set(bundle, idx)
  }
  return idx
}

function lookupExact(s: string, bundle: LocaleBundle): string | undefined {
  if (bundle.phrases[s] !== undefined) return bundle.phrases[s]
  const norm = normalizeKey(s)
  const fromIdx = getNormalizedIndex(bundle).get(norm)
  if (fromIdx !== undefined) return fromIdx
  const tight = s.replace(/\s+/g, '')
  if (tight !== s && bundle.phrases[tight] !== undefined) return bundle.phrases[tight]
  return undefined
}

function translateCore(text: string, locale: Locale, bundle: LocaleBundle, depth = 0): string {
  if (locale === 'zh-CN' || !text || !CJK_RE.test(text)) return text
  const trimmed = text.trim()
  if (!trimmed) return text

  // 1. Exact phrase match (O(1) fast path + full-width paren normalization)
  const exact = lookupExact(trimmed, bundle)
  if (exact !== undefined) return exact

  // Skip pure user filenames with extensions unless explicitly matched
  if (FILE_EXT_RE.test(trimmed) && !trimmed.includes(' ') && !trimmed.includes('：') && !trimmed.includes('·')) {
    return trimmed
  }

  // 1b. Peel leading/trailing JSX split-node punctuation wrappers like "可用助手 (", "· 近 30 天", "次会话 ·", "会话)"
  // Carefully avoids breaking balanced parentheses like "文档 (2)" or "新对话（推荐）".
  if (depth < 2) {
    const hasBalancedParens =
      (trimmed.includes('(') && trimmed.includes(')')) || (trimmed.includes('（') && trimmed.includes('）'))
    const wrapRe = hasBalancedParens
      ? /^([·•\-–—/|✓✔:：,，\s]*)(.+?)([·•\-–—/|:：,，\s]*)$/
      : /^([·•\-–—/|()\[\]（）✓✔:：,，\s]*)(.+?)([·•\-–—/|()\[\]（）:：,，\s]*)$/
    const wrapMatch = trimmed.match(wrapRe)
    if (wrapMatch && (wrapMatch[1] || wrapMatch[3]) && wrapMatch[2] && wrapMatch[2] !== trimmed) {
      const inner = translateCore(wrapMatch[2].trim(), locale, bundle, depth + 1)
      if (inner !== wrapMatch[2].trim()) {
        const pre = locale === 'en' ? wrapMatch[1].replace(/（/g, '(').replace(/）/g, ')').replace(/：/g, ': ') : wrapMatch[1]
        const suf = locale === 'en' ? wrapMatch[3].replace(/（/g, ' (').replace(/）/g, ')').replace(/：/g, ':') : wrapMatch[3]
        return `${pre}${inner}${suf}`
      }
    }
  }

  // 2. Parameterized dynamic regex rules (counts, dates, quotas, pagination, greetings)
  let current = trimmed
  for (const rule of bundle.patterns) {
    if (rule.regex.test(current)) {
      current = current.replace(rule.regex, rule.replace as any)
      if (!CJK_RE.test(current)) return current
    }
  }

  // Re-check exact dictionary after pattern normalization
  if (current !== trimmed) {
    const afterExact = lookupExact(current, bundle)
    if (afterExact !== undefined) return afterExact
  }

  if (depth < 2 && CJK_RE.test(current)) {
    // 3a. Trailing count badge e.g. "文档 (2)" or "已选择 (3)"
    const parenCount = current.match(/^(.+?)\s*[（(]([^()（）]+)[）)]$/)
    if (parenCount) {
      const head = translateCore(parenCount[1].trim(), locale, bundle, depth + 1)
      const inner = translateCore(parenCount[2].trim(), locale, bundle, depth + 1)
      if (head !== parenCount[1].trim() || inner !== parenCount[2].trim()) {
        const combined = `${head} (${inner})`
        if (!CJK_RE.test(combined) || locale === 'ja') return combined
        current = combined
      }
    }

    // 3b. Dot-separated compound phrases e.g. "总公司（全员） · 管理员" or "次 · 历史会话"
    if (current.includes('·')) {
      const parts = current.split(/\s*·\s*/)
      const translatedParts = parts.map((p) => (p ? translateCore(p, locale, bundle, depth + 1) : p))
      if (translatedParts.some((tp, i) => tp !== parts[i])) {
        const joined = translatedParts.join(' · ')
        if (!CJK_RE.test(joined) || locale === 'ja') return joined
        current = joined
      }
    }

    // 3c. Slash-separated labels e.g. "部门 / 角色" or "输入 / 输出摘要"
    if (current.includes(' / ')) {
      const parts = current.split(' / ')
      const translatedParts = parts.map((p) => translateCore(p, locale, bundle, depth + 1))
      const joined = translatedParts.join(' / ')
      if (locale === 'en' ? !CJK_RE.test(joined) : translatedParts.some((tp, i) => tp !== parts[i])) {
        return joined
      }
    }

    // 3d. Colon-prefixed labels e.g. "企业下发：全员可见" or "版本策略：跟随最新版本"
    const colonMatch = current.match(/^([^：:]{1,24})[：:]\s*(.+)$/)
    if (colonMatch) {
      const k = translateCore(colonMatch[1].trim(), locale, bundle, depth + 1)
      const v = translateCore(colonMatch[2].trim(), locale, bundle, depth + 1)
      if (k !== colonMatch[1].trim() || v !== colonMatch[2].trim()) {
        const sep = locale === 'ja' ? '：' : ': '
        return `${k}${sep}${v}`
      }
    }
  }

  // 4. Clean zero-Frankenstein glossary pass: ONLY apply if the phrase is short & translates cleanly
  // without producing spaceless English words (e.g. "RolePermission") or mixed Chinese+English labels.
  if (CJK_RE.test(current) && bundle.glossary.length > 0 && current.length <= 16) {
    let out = current
    for (const [zhTerm, translated] of bundle.glossary) {
      if (out.includes(zhTerm)) {
        const replacement = locale === 'en' ? ` ${translated} ` : translated
        out = out.split(zhTerm).join(replacement)
      }
    }
    if (locale === 'en' && !CJK_RE.test(out)) {
      return out
        .replace(/（/g, ' (')
        .replace(/）/g, ')')
        .replace(/，/g, ', ')
        .replace(/。/g, '.')
        .replace(/、/g, ', ')
        .replace(/：/g, ': ')
        .replace(/\s+([,.:;!?)\]])/g, '$1')
        .replace(/([(\[])\s+/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim()
    }
    // For ja, reject partially translated outputs that still mix unmapped Simplified Chinese characters with katakana/English
    if (locale === 'ja' && out !== current && current.length <= 10 && !/[与为从仅于让把将给对并将已未暂无请点选]/.test(out)) {
      return out.replace(/\s{2,}/g, ' ').trim()
    }
  }

  return current
}

/**
 * Pure deterministic translation entry point preserving leading/trailing whitespace
 * (critical for inline JSX text nodes beside <strong> or <span> siblings).
 */
export function translateText(raw: string, locale: Locale, bundle?: LocaleBundle | null): string {
  if (locale === 'zh-CN' || !bundle || !raw || !CJK_RE.test(raw)) return raw
  const match = raw.match(/^(\s*)([\s\S]*?)(\s*)$/)
  if (!match) return raw
  const [, lead, body, trail] = match
  const translated = translateCore(body, locale, bundle, 0)
  return `${lead}${translated}${trail}`
}
