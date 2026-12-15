/**
 * Preprocesses LLM Markdown before passing to react-markdown + remark-math + rehype-katex:
 *  1. Preserves fenced code blocks (``` / ~~~) and inline code spans (`...`) untouched.
 *  2. Normalizes standard LaTeX delimiters `\[ ... \]` -> `$$ ... $$` and `\( ... \)` -> `$ ... $`
 *     so DeepSeek/GPT/Claude formulas render crisply with KaTeX.
 *  3. Escapes literal currency dollar signs (e.g. "$1,577.00 million vs $1,699.00") so
 *     enterprise financial reports never get corrupted into squashed italic math text.
 */

const LATEX_SIGNAL_RE = /\\[a-zA-Z]+|[=^_{}]|\b(?:sin|cos|tan|log|ln|lim|sum|prod|sqrt|frac|times|cdot)\b/

/**
 * Repairs two recurring KaTeX-incompatible LaTeX quirks emitted by MinerU Cloud / OCR models
 * strictly inside math spans (`$...$` / `$$...$$`):
 *  - Unescaped `_` inside `\text{...}` (e.g. `\text{Gini_index}` -> `\text{Gini\_index}`)
 *  - Math-mode `\mathrm{...}` nested inside text-mode `\textbf{...}` (`\textbf{\mathrm{其中}}` -> `\textbf{其中}`)
 */
function repairMinerUKaTeXQuirks(mathSpan: string): string {
  let s = mathSpan.replace(/\\text\s*\{([^{}]*)\}/g, (_m, inner: string) => {
    const fixed = inner.replace(/(?<!\\)_/g, '\\_')
    return `\\text{${fixed}}`
  })
  s = s.replace(/\\textbf\s*\{\s*\\mathrm\s*\{([^{}]*)\}\s*\}/g, (_m, inner: string) => `\\textbf{${inner}}`)
  return s
}

function escapeCurrencyDollarsInProse(segment: string): string {
  // Step 1: Convert explicit LaTeX display \[ ... \] and inline \( ... \) into KaTeX syntax
  let out = segment.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
  out = out.replace(/\\\(([^\n]+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)

  // Step 2: Inspect single-dollar spans $...$ (ignoring $$...$$ display blocks)
  // If a candidate span starts with a currency number (e.g. $1,577.00 ... $) and contains
  // natural prose words without real LaTeX operators, escape the leading currency $.
  // We split by $$ blocks first so display math is never touched.
  const parts = out.split(/(\$\$[\s\S]*?\$\$)/g)
  return parts
    .map((part) => {
      if (part.startsWith('$$') && part.endsWith('$$')) return repairMinerUKaTeXQuirks(part)
      // Protect already-escaped \$ by temporary sentinel
      const SENTINEL = '\uE000ESCAPED_DOLLAR\uE001'
      let text = part.replace(/\\\$/g, SENTINEL)
      // Escape obvious standalone currency literals like "$1,577.00", "$4.2B", "$88", "$100-$200"
      // ONLY when the span between two `$` does NOT look like a genuine LaTeX expression.
      text = text.replace(/\$([^\n$]+?)\$/g, (full, inner: string) => {
        const trimmed = inner.trim()
        // If inner starts with a digit and has natural prose words (space + 2+ letters/CJK)
        // or lacks any LaTeX math signal, it's two currency amounts in prose!
        const startsWithAmount = /^\d[\d,]*(?:\.\d+)?/.test(trimmed)
        const hasProseWords = /\s+[A-Za-z]{2,}|[\u4e00-\u9fff]/.test(trimmed)
        const hasMathSignal = LATEX_SIGNAL_RE.test(trimmed)
        if (startsWithAmount && (hasProseWords || !hasMathSignal)) {
          return `${SENTINEL}${inner}${SENTINEL}`
        }
        return repairMinerUKaTeXQuirks(full)
      })
      // Also escape a single remaining unclosed currency like "$1577.00" safely (harmless for remark-math,
      // but prevents accidental pairing with a later currency sign on the same line)
      return text.replaceAll(SENTINEL, '\\$')
    })
    .join('')
}

function separateBareURLsFromCJK(segment: string): string {
  // Prevent remark-gfm autolink from swallowing trailing fullwidth punctuation or CJK text
  // (e.g. "http://localhost，后端" or "http://host.docker.internal:11434）或任意") into broken punycode hrefs.
  // Skip URLs already inside Markdown link/image destinations like `](http://...)`.
  return segment.replace(
    /(^|[\s(（【「『《：:，,；;])((?:https?:\/\/)[A-Za-z0-9\-._~:/?#[\]@!$&'*+,;=%]+?)([，。；：、！？）】》」』\u4E00-\u9FFF])/g,
    '$1$2 $3',
  )
}

export function preprocessMarkdownMath(raw: string): string {
  if (!raw) return raw
  const needsMath = raw.includes('$') || raw.includes('\\(') || raw.includes('\\[')
  const needsURLFix = raw.includes('http://') || raw.includes('https://')
  if (!needsMath && !needsURLFix) {
    return raw
  }

  // Split by fenced code blocks first (```...``` or ~~~...~~~)
  const fenceParts = raw.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g)
  return fenceParts
    .map((chunk) => {
      if (chunk.startsWith('```') || chunk.startsWith('~~~')) return chunk
      // Split by inline code spans (`...`)
      const inlineParts = chunk.split(/(`[^`\n]+`)/g)
      return inlineParts
        .map((seg) => {
          if (seg.startsWith('`') && seg.endsWith('`')) return seg
          let next = needsMath ? escapeCurrencyDollarsInProse(seg) : seg
          if (needsURLFix) next = separateBareURLsFromCJK(next)
          return next
        })
        .join('')
    })
    .join('')
}
