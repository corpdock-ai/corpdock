export interface ArenaResultItem {
  id: string
  name: string
  model_id: string
  ok: boolean
  latency_ms: number
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens: number
  estimated_cost_cny: number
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
}

/**
 * Formats a Multi-Model Enterprise Arena comparison run into a clean, shareable
 * Chinese Markdown report suitable for IT procurement and management review.
 */
export function formatArenaMarkdownReport(data: ArenaReportInput): string {
  const ts = data.generatedAt || new Date().toISOString().slice(0, 19).replace('T', ' ')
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

  lines.push('', '## 一、 速度与成本横向对比', '')
  lines.push('| 模型名称 | 模型标识 | 状态 | 耗时 (ms) | 总 Tokens | 预估成本 (CNY) | 亮点标记 |')
  lines.push('| --- | --- | --- | ---: | ---: | ---: | --- |')

  for (const r of data.results) {
    const badges: string[] = []
    if (r.ok && data.results.length > 1 && r.id === data.fastest_model_id) badges.push('⚡ 最快')
    if (r.ok && data.results.length > 1 && r.id === data.cheapest_model_id) badges.push('💰 最省')
    const status = r.ok ? '成功' : '失败'
    const cost = `¥${Number(r.estimated_cost_cny || 0).toFixed(5)}`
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
