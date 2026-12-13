export interface TrafficWeightMap {
  [versionId: string]: number
}

export function computeTrafficSum(weights: TrafficWeightMap): number {
  return Object.values(weights || {}).reduce((acc, v) => acc + (Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0), 0)
}

/**
 * Applies a canary split between the newest version (index 0) and previous stable version (index 1).
 * Older versions are zeroed out so the total is guaranteed to equal 100.
 */
export function applyCanaryPreset(versionIds: string[], newestPct: number): TrafficWeightMap {
  const out: TrafficWeightMap = {}
  if (!versionIds || versionIds.length === 0) return out
  const clamped = Math.max(0, Math.min(100, Math.round(newestPct)))
  if (versionIds.length === 1) {
    out[versionIds[0]] = 100
    return out
  }
  versionIds.forEach((id, idx) => {
    if (idx === 0) out[id] = clamped
    else if (idx === 1) out[id] = 100 - clamped
    else out[id] = 0
  })
  return out
}

export interface TraceSpanLite {
  id: string
  name: string
  kind: string
  duration_ms: number
}

export interface SpanBreakdownSummary {
  llmMs: number
  toolMs: number
  otherMs: number
  llmPct: number
  toolPct: number
  otherPct: number
  slowestSpan: TraceSpanLite | null
}

export function summarizeSpanBreakdown(totalMs: number, spans: TraceSpanLite[]): SpanBreakdownSummary {
  let llmMs = 0
  let toolMs = 0
  let slowest: TraceSpanLite | null = null
  for (const sp of spans || []) {
    const dur = Math.max(0, Number(sp.duration_ms || 0))
    const kind = (sp.kind || '').toUpperCase()
    if (kind === 'LLM' || kind === 'MODEL' || kind === 'THINKING') {
      llmMs += dur
    } else if (kind === 'TOOL' || kind === 'RAG' || kind === 'MCP' || kind === 'SANDBOX' || kind === 'SUBAGENT') {
      toolMs += dur
    }
    if (!slowest || dur > slowest.duration_ms) {
      slowest = { ...sp, duration_ms: dur }
    }
  }
  const baseTotal = Math.max(1, Number(totalMs || 0), llmMs + toolMs)
  const otherMs = Math.max(0, baseTotal - llmMs - toolMs)
  const llmPct = Math.round((llmMs / baseTotal) * 100)
  const toolPct = Math.round((toolMs / baseTotal) * 100)
  const otherPct = Math.max(0, 100 - llmPct - toolPct)
  return {
    llmMs,
    toolMs,
    otherMs,
    llmPct,
    toolPct,
    otherPct,
    slowestSpan: slowest,
  }
}

export const SLOW_TRACE_THRESHOLD_MS = 5000

export function isSlowTrace(durationMs: number, thresholdMs = SLOW_TRACE_THRESHOLD_MS): boolean {
  return Number.isFinite(durationMs) && durationMs >= thresholdMs
}

export interface CacheHitSummary {
  cachedTokens: number
  hitPct: number
}

export function computeCacheHitSummary(promptTokens?: number, cachedTokens?: number): CacheHitSummary {
  const cached = Math.max(0, Math.round(Number(cachedTokens || 0)))
  const prompt = Math.max(0, Math.round(Number(promptTokens || 0)))
  if (cached <= 0 || prompt <= 0) {
    return { cachedTokens: cached, hitPct: 0 }
  }
  return {
    cachedTokens: cached,
    hitPct: Math.min(100, Math.round((cached / prompt) * 100)),
  }
}

/**
 * Escapes CSV cell values and neutralizes OWASP Excel formula injection (=, +, -, @, tab, CR).
 */
export function neutralizeCSVFormulaCell(v: unknown): string {
  let s = String(v ?? '').replace(/\r?\n/g, ' ')
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`
  }
  return `"${s.replace(/"/g, '""')}"`
}

export interface TraceCSVRow {
  id: string
  session_id: string
  created_at: string
  user_id: string
  channel?: string
  agent_name?: string
  agent_id?: string
  model_id?: string
  status: string
  duration_ms: number
  first_token_ms: number
  tokens_used: number
  cost_credits?: number
  feedback_rating?: string
  input_text?: string
  output_text?: string
}

export function buildTracesExportCSV(traces: TraceCSVRow[]): string {
  const header = [
    'TraceID',
    'SessionID',
    '时间',
    '用户',
    '渠道',
    '智能体',
    '模型',
    '状态',
    '总耗时(ms)',
    '首字TTFT(ms)',
    'Tokens',
    '积分消耗',
    '员工反馈',
    '输入摘要',
    '输出摘要',
  ]
  const rows = (traces || []).map((tr) => [
    tr.id,
    tr.session_id,
    tr.created_at,
    tr.user_id,
    tr.channel || 'web',
    tr.agent_name || tr.agent_id || '通用',
    tr.model_id || 'default',
    tr.status,
    tr.duration_ms,
    tr.first_token_ms,
    tr.tokens_used,
    (tr.cost_credits || 0).toFixed(4),
    tr.feedback_rating || '',
    (tr.input_text || '').slice(0, 200),
    (tr.output_text || '').slice(0, 300),
  ])
  return '\uFEFF' + [header, ...rows].map((r) => r.map(neutralizeCSVFormulaCell).join(',')).join('\n')
}
