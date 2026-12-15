export interface BenchmarkCompareRow {
  dataset_id: string
  dataset_name: string
  category: string
  base: {
    pass_rate: number
    recall_at_5: number
    mrr: number
    avg_latency_ms: number
  }
  target: {
    pass_rate: number
    recall_at_5: number
    mrr: number
    avg_latency_ms: number
  }
  delta: {
    pass_rate_delta: number
    recall_at_5_delta: number
    mrr_delta: number
    answer_score_delta: number
    avg_latency_ms_delta: number
  }
}

export interface BenchmarkComparePayload {
  dimension: string
  base_key: string
  target_key: string
  summary: {
    matched_datasets: number
    base_avg_pass_rate?: number
    target_avg_pass_rate?: number
    pass_rate_delta?: number
    base_avg_recall_at_5?: number
    target_avg_recall_at_5?: number
    recall_at_5_delta?: number
    base_avg_mrr?: number
    target_avg_mrr?: number
    mrr_delta?: number
    base_avg_latency_ms?: number
    target_avg_latency_ms?: number
  }
  comparisons: BenchmarkCompareRow[]
}

function escapeCell(text: string): string {
  return String(text || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
}

function fmtSigned(val: number, suffix: string, digits = 1): string {
  const num = Number.isFinite(val) ? val : 0
  const body = digits > 0 ? num.toFixed(digits) : String(Math.round(num))
  return `${num >= 0 ? '+' : ''}${body}${suffix}`
}

export function buildBenchmarkCompareMarkdown(data: BenchmarkComparePayload): string {
  if (!data || !Array.isArray(data.comparisons) || data.comparisons.length === 0) {
    return ''
  }
  const lines = [
    `# CorpDock Benchmark A/B 对比报告`,
    ``,
    `- **对比维度**：\`${escapeCell(data.dimension)}\``,
    `- **基线 (Base)**：\`${escapeCell(data.base_key)}\``,
    `- **新方案 (Target)**：\`${escapeCell(data.target_key)}\``,
    `- **匹配数据集**：${data.summary.matched_datasets}`,
    ``,
    `| 数据集 | 基线通过率 | 新方案通过率 | Δ通过率 | 基线 Recall@5 | 新方案 Recall@5 | ΔRecall@5 | ΔMRR | Δ延迟(ms) |`,
    `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
  ]
  for (const row of data.comparisons) {
    lines.push(
      `| ${escapeCell(row.dataset_name)} (\`${escapeCell(row.dataset_id)}\`) | ${row.base.pass_rate.toFixed(1)}% | ${row.target.pass_rate.toFixed(1)}% | ${fmtSigned(row.delta.pass_rate_delta, '%')} | ${row.base.recall_at_5.toFixed(1)}% | ${row.target.recall_at_5.toFixed(1)}% | ${fmtSigned(row.delta.recall_at_5_delta, '%')} | ${fmtSigned(row.delta.mrr_delta, '%')} | ${fmtSigned(row.delta.avg_latency_ms_delta, 'ms', 0)} |`,
    )
  }
  if (typeof data.summary.base_avg_pass_rate === 'number' && typeof data.summary.target_avg_pass_rate === 'number') {
    const latDelta =
      typeof data.summary.target_avg_latency_ms === 'number' && typeof data.summary.base_avg_latency_ms === 'number'
        ? data.summary.target_avg_latency_ms - data.summary.base_avg_latency_ms
        : 0
    lines.push(
      `| **宏平均 (Macro Avg)** | **${data.summary.base_avg_pass_rate.toFixed(1)}%** | **${data.summary.target_avg_pass_rate.toFixed(1)}%** | **${fmtSigned(data.summary.pass_rate_delta ?? 0, '%')}** | **${(data.summary.base_avg_recall_at_5 ?? 0).toFixed(1)}%** | **${(data.summary.target_avg_recall_at_5 ?? 0).toFixed(1)}%** | **${fmtSigned(data.summary.recall_at_5_delta ?? 0, '%')}** | **${fmtSigned(data.summary.mrr_delta ?? 0, '%')}** | **${fmtSigned(latDelta, 'ms', 0)}** |`,
    )
  }
  return lines.join('\n') + '\n'
}
