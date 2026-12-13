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
    } else if (kind === 'TOOL' || kind === 'RAG' || kind === 'MCP' || kind === 'SANDBOX') {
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
