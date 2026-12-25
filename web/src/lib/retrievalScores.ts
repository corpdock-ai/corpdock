export function diagnosticScore(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(4)) : null
}

export function displayScore(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '—'
}

// These tools return fixed ranking weights, not measured relevance.
export function citationBadge(matchType: string, score?: number | null) {
  switch (matchType) {
    case 'grep_exact': return 'refs.exact'
    case 'read_doc': return 'refs.directRead'
    case 'chunk_snippet': return 'refs.snippet'
  }
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) return null
  return Math.round(score * 100)
}
