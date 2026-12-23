export interface AutomationRunSummaryInput {
  id: string
  status: string
  trigger_type: string
  duration_ms: number
  webhook_status?: string
  result_summary?: string
  error_msg?: string
  created_at: string
}

export interface AutomationRunHealth {
  total: number
  successCount: number
  failedCount: number
  successRatePct: number
  avgDurationMs: number
  p95DurationMs: number
  webhookDeliveredCount: number
}

export function summarizeAutomationRuns(runs: AutomationRunSummaryInput[]): AutomationRunHealth {
  if (!runs || runs.length === 0) {
    return {
      total: 0,
      successCount: 0,
      failedCount: 0,
      successRatePct: 100,
      avgDurationMs: 0,
      p95DurationMs: 0,
      webhookDeliveredCount: 0,
    }
  }
  let successCount = 0
  let failedCount = 0
  let webhookDeliveredCount = 0
  let sumDur = 0
  const durs: number[] = []

  for (const r of runs) {
    const st = (r.status || '').toLowerCase()
    if (st === 'success') successCount++
    else if (st === 'failed') failedCount++
    if ((r.webhook_status || '').toLowerCase() === 'sent') webhookDeliveredCount++
    const d = Math.max(0, Number(r.duration_ms || 0))
    sumDur += d
    durs.push(d)
  }
  durs.sort((a, b) => a - b)
  const p95Idx = Math.min(durs.length - 1, Math.floor(durs.length * 0.95))
  const finished = successCount + failedCount
  const successRatePct = finished > 0 ? Math.round((successCount / finished) * 100) : 100

  return {
    total: runs.length,
    successCount,
    failedCount,
    successRatePct,
    avgDurationMs: Math.round(sumDur / runs.length),
    p95DurationMs: durs[p95Idx] || 0,
    webhookDeliveredCount,
  }
}

function escapeCSVCell(val: unknown): string {
  const s = String(val ?? '')
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

export function buildAutomationRunsCSV(taskName: string, runs: AutomationRunSummaryInput[]): string {
  const headers = ['任务名称', '执行ID', '状态', '触发方式', '耗时(ms)', '群推送状态', '执行时间', '结果摘要', '错误信息']
  const lines = [headers.map(escapeCSVCell).join(',')]
  for (const r of runs || []) {
    lines.push(
      [
        taskName,
        r.id,
        r.status,
        r.trigger_type,
        r.duration_ms ?? 0,
        r.webhook_status || '无',
        r.created_at,
        (r.result_summary || '').replace(/\s+/g, ' ').slice(0, 300),
        (r.error_msg || '').replace(/\s+/g, ' ').slice(0, 300),
      ]
        .map(escapeCSVCell)
        .join(','),
    )
  }
  return '\uFEFF' + lines.join('\r\n')
}

export function taskStatusKey(status?: string) {
  switch (status?.toLowerCase()) {
    case 'success': return 'task.completed'
    case 'failed': return 'task.runFailed'
    case 'timeout': return 'task.timeout'
    case 'awaiting_approval': return 'task.pendingApproval'
    case 'running': return 'task.running'
    case 'scheduled':
    case 'idle':
    case undefined:
    case '': return 'task.notRun'
    default: return 'task.unknownStatus'
  }
}
