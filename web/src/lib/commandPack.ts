export interface CommandPackItem {
  name: string
  description: string
  prompt_template: string
  kb_ids: string[]
  include_files: boolean
  enabled: boolean
}

export interface MemoryExportItem {
  category?: string
  content: string
  status?: string
  created_at?: string
}

export interface ParsedCommandPack {
  items: CommandPackItem[]
  skippedDuplicates: number
  invalidCount: number
}

/**
 * Parse and validate an imported team slash-command JSON payload while skipping
 * invalid entries and already-installed command names (case-insensitive).
 */
export function parseCommandPackJSON(raw: string, existingNames: string[] = []): ParsedCommandPack {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { items: [], skippedDuplicates: 0, invalidCount: 0 }
  }
  const parsed = JSON.parse(trimmed)
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : []
  if (!Array.isArray(list)) {
    return { items: [], skippedDuplicates: 0, invalidCount: 0 }
  }

  const seen = new Set(existingNames.map((n) => n.trim().replace(/^\/+/, '').toLowerCase()).filter(Boolean))
  const items: CommandPackItem[] = []
  let skippedDuplicates = 0
  let invalidCount = 0

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') {
      invalidCount++
      continue
    }
    const rawName = String(entry.name || '').trim().replace(/^\/+/, '')
    const promptTemplate = String(entry.prompt_template || '').trim()
    if (!rawName || !promptTemplate) {
      invalidCount++
      continue
    }
    const key = rawName.toLowerCase()
    if (seen.has(key)) {
      skippedDuplicates++
      continue
    }
    seen.add(key)
    items.push({
      name: rawName,
      description: String(entry.description || '').trim(),
      prompt_template: promptTemplate,
      kb_ids: Array.isArray(entry.kb_ids) ? entry.kb_ids.map((x: unknown) => String(x)).filter(Boolean) : [],
      include_files: entry.include_files !== false,
      enabled: entry.enabled !== false,
    })
  }

  return { items, skippedDuplicates, invalidCount }
}

const CATEGORY_TITLES: Record<string, string> = {
  profile: '个人画像',
  preference: '协作偏好',
  fact: '工作事实',
  todo: '长期目标与待办',
  interest: '关注主题',
}

/**
 * Render personal long-term memories into a clean, grouped Markdown document.
 */
export function buildMemoriesMarkdown(memories: MemoryExportItem[], exportedDate?: string): string {
  const dateStr = exportedDate || new Date().toISOString().slice(0, 10)
  const lines: string[] = [
    '# 我的长期记忆档案（CorpDock 企坞）',
    '',
    `- 导出日期：${dateStr}`,
    `- 总条目数：${memories.length}`,
    '',
  ]

  if (memories.length === 0) {
    lines.push('_当前暂无长期记忆条目。_')
    return lines.join('\n')
  }

  const groups = new Map<string, MemoryExportItem[]>()
  for (const m of memories) {
    const cat = (m.category || 'preference').trim() || 'preference'
    const bucket = groups.get(cat) || []
    bucket.push(m)
    groups.set(cat, bucket)
  }

  const orderedCats = [
    ...Object.keys(CATEGORY_TITLES).filter((c) => groups.has(c)),
    ...[...groups.keys()].filter((c) => !(c in CATEGORY_TITLES)),
  ]

  for (const cat of orderedCats) {
    const bucket = groups.get(cat) || []
    lines.push(`## ${CATEGORY_TITLES[cat] || cat}（${bucket.length}）`)
    lines.push('')
    for (const item of bucket) {
      const statusTag = item.status === 'archived' ? '（已归档）' : ''
      lines.push(`- ${item.content.trim()}${statusTag}`)
    }
    lines.push('')
  }

  return lines.join('\n').trimEnd() + '\n'
}
