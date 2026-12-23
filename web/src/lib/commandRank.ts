export interface RankableCommandItem {
  id: string
  group: string
  label: string
  hint: string
  aliases?: string
}

/**
 * Scores a command palette candidate against a normalized query string.
 * Higher scores appear first: exact label > label prefix > label substring > group/hint match.
 */
export function scoreCommandMatch(item: RankableCommandItem, query: string): number {
  const kw = query.trim().toLowerCase()
  if (!kw) return 1
  const label = (item.label || '').toLowerCase()
  const hint = (item.hint || '').toLowerCase()
  const aliases = (item.aliases || '').toLowerCase()
  const group = (item.group || '').toLowerCase()

  if (label === kw) return 100
  if (label.startsWith(kw)) return 85
  if (label.includes(kw)) return 70

  // Multi-token AND match across label + hint + group (e.g. "品牌 定制", "沙箱 清理")
  const tokens = kw.split(/\s+/).filter(Boolean)
  if (tokens.length > 1) {
    const haystack = `${label} ${hint} ${group} ${aliases}`
    if (tokens.every((t) => haystack.includes(t))) {
      return 60
    }
    return 0
  }

  if (aliases.includes(kw)) return 50
  if (hint.includes(kw)) return 45
  if (group.includes(kw)) return 30
  return 0
}

export function rankCommandItems<T extends RankableCommandItem>(items: T[], query: string): T[] {
  const kw = query.trim()
  if (!kw) return items
  return items
    .map((item, idx) => ({ item, idx, score: scoreCommandMatch(item, kw) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
    .map((x) => x.item)
}
