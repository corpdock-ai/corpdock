export type CitationToken =
  | { kind: 'text'; value: string }
  | { kind: 'citation'; index: number; raw: string }

// Matches inline citation markers like [1], [5], [1, 2], [1、2], [1-3], [来源1], [来源 1]
const CITATION_RE = /\[(?:来源\s*)?(\d+(?:\s*(?:,|、|-|–)\s*\d+)*)\]/g

function expandIndices(expr: string): number[] {
  const out: number[] = []
  const parts = expr.split(/\s*[,、]\s*/)
  for (const part of parts) {
    const range = part.match(/^(\d+)\s*[-–]\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (start > 0 && end >= start && end - start <= 10) {
        for (let n = start; n <= end; n++) out.push(n)
      }
    } else if (/^\d+$/.test(part.trim())) {
      const n = Number(part.trim())
      if (n > 0) out.push(n)
    }
  }
  return out
}

/**
 * Splits a prose string into plain text and clickable citation tokens.
 * Only converts brackets whose numeric index exists in `validIndices`, guaranteeing
 * zero false positives on code snippets, array indexes like [0], or arbitrary brackets.
 */
export function splitTextWithCitations(text: string, validIndices: Set<number>): CitationToken[] {
  if (!text || validIndices.size === 0 || !text.includes('[')) {
    return [{ kind: 'text', value: text }]
  }

  const tokens: CitationToken[] = []
  let lastIdx = 0
  CITATION_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = CITATION_RE.exec(text)) !== null) {
    const raw = match[0]
    const expanded = expandIndices(match[1])
    const allValid = expanded.length > 0 && expanded.every((n) => validIndices.has(n))
    if (!allValid) continue

    if (match.index > lastIdx) {
      tokens.push({ kind: 'text', value: text.slice(lastIdx, match.index) })
    }
    for (const n of expanded) {
      tokens.push({ kind: 'citation', index: n, raw })
    }
    lastIdx = match.index + raw.length
  }

  if (lastIdx === 0) {
    return [{ kind: 'text', value: text }]
  }
  if (lastIdx < text.length) {
    tokens.push({ kind: 'text', value: text.slice(lastIdx) })
  }
  return tokens
}

export interface GroupableCitation {
  index?: number
  document_id?: string
  title?: string
  kb_name?: string
  heading_path?: string
  content?: string
}

export interface GroupedCitationDoc<T extends GroupableCitation> {
  key: string
  title: string
  kb_name?: string
  firstIdx: number
  indices: number[]
  origPositions: number[]
  items: T[]
}

/**
 * Aggregates multiple matched RAG chunks from the same document into one clean
 * document-level pill for the answer footer, while keeping every chunk index
 * (`[1]`, `[5]`, ...) individually addressable from inline superscript badges.
 */
export function groupCitationsByDocument<T extends GroupableCitation>(
  citations: T[],
): GroupedCitationDoc<T>[] {
  const groups: GroupedCitationDoc<T>[] = []
  const byKey = new Map<string, GroupedCitationDoc<T>>()

  citations.forEach((c, pos) => {
    const title = (c.title || '企业文档').trim()
    const key = (c.document_id && c.document_id.trim()) || title
    const citNum = typeof c.index === 'number' && c.index > 0 ? c.index : pos + 1
    let g = byKey.get(key)
    if (!g) {
      g = {
        key,
        title,
        kb_name: c.kb_name,
        firstIdx: pos,
        indices: [],
        origPositions: [],
        items: [],
      }
      byKey.set(key, g)
      groups.push(g)
    }
    g.indices.push(citNum)
    g.origPositions.push(pos)
    g.items.push(c)
  })

  return groups
}

/**
 * Prunes unreferenced RAG candidate citations and sequentially renumbers the actually-cited
 * markers (e.g. [1] and [5] out of 6 candidates -> [1] and [2] with only 2 citations kept).
 * Preserves fenced code blocks, inline backtick spans, and Markdown links like [5](https://...).
 * Idempotent: already-compacted responses pass through unchanged; uncited prose keeps all candidates as fallback.
 */
export function compactUsedCitations<T extends GroupableCitation>(
  content: string,
  citations: T[],
): { content: string; citations: T[] } {
  if (!content || citations.length === 0 || !content.includes('[')) {
    return { content, citations }
  }

  const byOldIdx = new Map<number, T>()
  citations.forEach((c, pos) => {
    const oldIdx = typeof c.index === 'number' && c.index > 0 ? c.index : pos + 1
    if (!byOldIdx.has(oldIdx)) byOldIdx.set(oldIdx, c)
  })

  const oldToNew = new Map<number, number>()
  const usedOrder: number[] = []
  const assignNew = (oldIdx: number): number => {
    const existing = oldToNew.get(oldIdx)
    if (existing !== undefined) return existing
    const next = usedOrder.length + 1
    oldToNew.set(oldIdx, next)
    usedOrder.push(oldIdx)
    return next
  }

  const rewritePlain = (seg: string): string => {
    if (!seg.includes('[')) return seg
    let out = ''
    let last = 0
    CITATION_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = CITATION_RE.exec(seg)) !== null) {
      const mStart = match.index
      const mEnd = mStart + match[0].length
      if (mEnd < seg.length && seg[mEnd] === '(') continue
      const expanded = expandIndices(match[1])
      if (expanded.length === 0 || !expanded.every((n) => byOldIdx.has(n))) continue
      out += seg.slice(last, mStart)
      const mapped: number[] = []
      for (const oldIdx of expanded) {
        const newIdx = assignNew(oldIdx)
        if (!mapped.includes(newIdx)) mapped.push(newIdx)
      }
      out += `[${mapped.join(', ')}]`
      last = mEnd
    }
    if (last === 0) return seg
    return out + seg.slice(last)
  }

  const rewriteNonFenced = (chunk: string): string => {
    if (!chunk.includes('`')) return rewritePlain(chunk)
    const inlineParts = chunk.split('`')
    for (let k = 0; k < inlineParts.length; k += 2) {
      inlineParts[k] = rewritePlain(inlineParts[k])
    }
    return inlineParts.join('`')
  }

  const fencedParts = content.split('```')
  for (let i = 0; i < fencedParts.length; i += 2) {
    fencedParts[i] = rewriteNonFenced(fencedParts[i])
  }

  if (usedOrder.length === 0) {
    return { content, citations }
  }

  const compacted = usedOrder.map((oldIdx, pos) => ({
    ...byOldIdx.get(oldIdx)!,
    index: pos + 1,
  }))
  return { content: fencedParts.join('```'), citations: compacted }
}
