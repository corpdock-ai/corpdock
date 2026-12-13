export function formatUptimeZh(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0))
  const days = Math.floor(s / 86400)
  const hrs = Math.floor((s % 86400) / 3600)
  const mins = Math.floor((s % 3600) / 60)
  if (days > 0) return `${days} 天 ${hrs} 小时`
  if (hrs > 0) return `${hrs} 小时 ${mins} 分钟`
  if (mins > 0) return `${mins} 分钟`
  return `${s} 秒`
}

export function evaluateTelemetryHealth(params: {
  heapAllocMb: number
  errorRatePct: number
  avgLatencyMs: number
}): { grade: 'excellent' | 'good' | 'warn'; label: string } {
  if (params.errorRatePct >= 2 || params.heapAllocMb >= 512 || params.avgLatencyMs >= 1500) {
    return { grade: 'warn', label: '负载偏高' }
  }
  if (params.errorRatePct >= 0.5 || params.heapAllocMb >= 256 || params.avgLatencyMs >= 400) {
    return { grade: 'good', label: '运行良好' }
  }
  return { grade: 'excellent', label: '极佳稳态' }
}

export function formatHitRatePct(hits: number, coalesced: number, misses: number): string {
  const total = Math.max(0, (hits || 0) + (coalesced || 0) + (misses || 0))
  if (total === 0) return '暂无样本'
  const pct = (((hits || 0) + (coalesced || 0)) / total) * 100
  return `${pct.toFixed(1)}%`
}
