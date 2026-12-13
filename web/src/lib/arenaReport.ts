import { DEFAULT_CREDITS_PER_USD, formatCredits } from './credits.ts'

export interface ArenaResultItem {
  id: string
  name: string
  model_id: string
  ok: boolean
  latency_ms: number
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens: number
  estimated_cost_cny?: number
  estimated_credits?: number
  answer: string
  error?: string
}

export interface ArenaReportInput {
  prompt: string
  rag_citations?: string[]
  fastest_model_id?: string
  cheapest_model_id?: string
  results: ArenaResultItem[]
  generatedAt?: string
  creditsPerUsd?: number
}

export function resolveArenaCredits(r: ArenaResultItem, creditsPerUsd = DEFAULT_CREDITS_PER_USD): number {
  if (typeof r.estimated_credits === 'number' && Number.isFinite(r.estimated_credits)) {
    return r.estimated_credits
  }
  const cny = Number(r.estimated_cost_cny || 0)
  if (!Number.isFinite(cny) || cny <= 0) return 0
  return Math.round(((cny / 7.2) * creditsPerUsd) * 10000) / 10000
}

/**
 * Formats a Multi-Model Enterprise Arena comparison run into a clean, shareable
 * Chinese Markdown report unified strictly around enterprise Credits (积分).
 */
export function formatArenaMarkdownReport(data: ArenaReportInput): string {
  const ts = data.generatedAt || new Date().toISOString().slice(0, 19).replace('T', ' ')
  const rate = data.creditsPerUsd || DEFAULT_CREDITS_PER_USD
  const lines: string[] = [
    '# 企业大模型同题横评报告（CorpDock 多模型擂台）',
    '',
    `- **评估时间**：${ts}`,
    `- **参评模型数**：${data.results.length} 个`,
    `- **测试提问**：${data.prompt.trim()}`,
  ]

  const uniqueCites = Array.from(new Set((data.rag_citations || []).filter(Boolean)))
  if (uniqueCites.length > 0) {
    lines.push(`- **同步注入知识库参考**：${uniqueCites.join('、')}`)
  }

  lines.push('', '## 一、 速度与积分消耗横向对比', '')
  lines.push('| 模型名称 | 模型标识 | 状态 | 耗时 (ms) | 总 Tokens | 预估消耗积分 | 亮点标记 |')
  lines.push('| --- | --- | --- | ---: | ---: | ---: | --- |')

  for (const r of data.results) {
    const badges: string[] = []
    if (r.ok && data.results.length > 1 && r.id === data.fastest_model_id) badges.push('⚡ 最快')
    if (r.ok && data.results.length > 1 && r.id === data.cheapest_model_id) badges.push('💰 最省积分')
    const status = r.ok ? '成功' : '失败'
    const cr = resolveArenaCredits(r, rate)
    const cost = formatCredits(cr, { withUnit: true })
    lines.push(
      `| ${r.name} | \`${r.model_id}\` | ${status} | ${r.latency_ms} | ${r.total_tokens || 0} | ${cost} | ${badges.join(' ') || '-'} |`,
    )
  }

  lines.push('', '## 二、 各模型完整回答明细', '')
  for (const r of data.results) {
    lines.push(`### ${r.name}（\`${r.model_id}\`）`)
    lines.push('')
    if (r.ok) {
      lines.push((r.answer || '（模型未返回正文）').trim())
    } else {
      lines.push(`> 调用失败：${r.error || '未知错误'}`)
    }
    lines.push('')
  }

  lines.push('---', '_由企坞（CorpDock）企业多模型实测擂台自动生成_')
  return lines.join('\n')
}
