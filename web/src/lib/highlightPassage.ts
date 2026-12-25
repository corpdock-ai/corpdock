/**
 * Passage jump-highlight matching helpers for DocumentPreviewDrawer.
 * Handles plain queries, multi-line Markdown RAG chunks, image captions,
 * and zero-space CJK phrases cleanly without false-matching unrelated blocks.
 */

export function stripMarkdownForHighlight(raw: string): string {
  return (raw || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\r/g, '\n')
    .trim()
}

export function extractHighlightPhrases(raw: string): string[] {
  const cleaned = stripMarkdownForHighlight(raw)
  if (!cleaned) return []

  const phrases: string[] = []
  const seen = new Set<string>()
  const add = (s: string) => {
    const norm = s.replace(/\s+/g, ' ').trim()
    if (norm.length >= 2 && !seen.has(norm.toLowerCase())) {
      seen.add(norm.toLowerCase())
      phrases.push(norm)
    }
  }

  // 1. If short single-line query, try verbatim first
  const singleLine = cleaned.replace(/\s+/g, ' ').trim()
  if (singleLine.length <= 96) {
    add(singleLine)
  }

  // 2. Extract meaningful cleaned lines (skip tiny boilerplate labels like "[图注]" or "Page 1")
  const lines = cleaned
    .split('\n')
    .map((l) => l.replace(/^\[图注\]\s*/i, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 6)

  for (const line of lines.slice(0, 4)) {
    if (line.length <= 96) {
      add(line)
    } else {
      // Split by sentence punctuation or take a distinctive 48-char prefix
      const firstSentence = line.split(/[。！？.!?;；]/)[0]?.trim() || ''
      if (firstSentence.length >= 8 && firstSentence.length <= 96) {
        add(firstSentence)
      }
      add(line.slice(0, 48).trim())
    }
  }

  if (phrases.length === 0) {
    add(singleLine.slice(0, 64))
  }
  return phrases
}

function buildSearchTokens(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens = new Set<string>()

  // Latin/numeric words (>=2 chars)
  const latinMatches = lower.match(/[a-z0-9][a-z0-9._-]{1,}/g) || []
  for (const m of latinMatches) {
    if (m.length >= 2) tokens.add(m)
  }

  // CJK contiguous runs -> 2..4 char shingles so Chinese chunks match without spaces
  const cjkRuns = lower.match(/[\u4e00-\u9fff]{2,}/g) || []
  for (const run of cjkRuns) {
    if (run.length <= 6) {
      tokens.add(run)
    } else {
      for (let i = 0; i <= Math.min(run.length - 4, 24); i += 2) {
        tokens.add(run.slice(i, i + 4))
      }
    }
  }
  return Array.from(tokens).slice(0, 40)
}

/**
 * Given a list of candidate block texts (e.g., rendered DOM p/li/h1..h4/td/blockquote/pre),
 * returns the index of the best matching block or -1 if nothing matches reliably.
 */
export function findBestHighlightBlockIndex(blockTexts: string[], queryRaw: string): number {
  const phrases = extractHighlightPhrases(queryRaw)
  if (phrases.length === 0 || blockTexts.length === 0) return -1

  const loweredBlocks = blockTexts.map((t) => (t || '').replace(/\s+/g, ' ').toLowerCase())

  // Pass 1: exact substring match of any candidate phrase (most precise)
  for (const p of phrases) {
    const needle = p.toLowerCase()
    const idx = loweredBlocks.findIndex((txt) => txt.includes(needle))
    if (idx >= 0) return idx
  }

  // Pass 2: token / CJK-shingle overlap scoring with minimum confidence guard
  const tokens = buildSearchTokens(phrases.join(' '))
  if (tokens.length === 0) return -1
  const totalWeight = tokens.reduce((acc, tok) => acc + tok.length, 0)
  const minScore = Math.max(4, Math.min(12, Math.floor(totalWeight * 0.25)))

  let bestIdx = -1
  let bestScore = 0
  for (let i = 0; i < loweredBlocks.length; i++) {
    const txt = loweredBlocks[i]
    if (!txt) continue
    const score = tokens.reduce((acc, tok) => (txt.includes(tok) ? acc + tok.length : acc), 0)
    if (score >= minScore && score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestIdx
}

// Use the displayed passage, not a shared heading, when opening an answer citation.
export function citationHighlight(content = '', heading = ''): string {
  const parts = content.trim().replace(/^…|…$/g, '').split(/\r?\n/)
  const divider = parts.findIndex(line => /^\s*\|(?:\s*:?-{3,}:?\s*\|)+/.test(line))
  if (divider >= 0) {
    const row = parts.slice(divider + 1).find(line => line.trim().startsWith('|'))
    if (row) return stripMarkdownForHighlight(row.replace(/\|/g, ' ')).replace(/\s+/g, ' ').slice(0, 120)
  }
  const body = parts.find(line => line.trim() && !/^\s*#{1,6}\s/.test(line) && line.trim() !== heading.trim())
  return Array.from((body || heading || content).trim()).slice(0, 160).join('')
}
