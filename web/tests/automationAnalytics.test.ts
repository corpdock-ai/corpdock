import test from 'node:test'
import assert from 'node:assert/strict'
import { taskStatusKey, buildAutomationRunsCSV, summarizeAutomationRuns } from '../src/lib/automationAnalytics.ts'

test('summarizeAutomationRuns computes success rate, avg, P95 latency, and webhook deliveries', () => {
  const stats = summarizeAutomationRuns([
    { id: '1', status: 'success', trigger_type: 'cron', duration_ms: 1000, webhook_status: 'sent', created_at: '2026-12-13T01:00:00Z' },
    { id: '2', status: 'success', trigger_type: 'cron', duration_ms: 2000, webhook_status: 'sent', created_at: '2026-12-13T02:00:00Z' },
    { id: '3', status: 'failed', trigger_type: 'manual', duration_ms: 5000, webhook_status: 'skipped', created_at: '2026-12-13T03:00:00Z' },
    { id: '4', status: 'success', trigger_type: 'cron', duration_ms: 1200, webhook_status: 'sent', created_at: '2026-12-13T04:00:00Z' },
  ])
  assert.equal(stats.total, 4)
  assert.equal(stats.successCount, 3)
  assert.equal(stats.failedCount, 1)
  assert.equal(stats.successRatePct, 75)
  assert.equal(stats.avgDurationMs, 2300)
  assert.equal(stats.p95DurationMs, 5000)
  assert.equal(stats.webhookDeliveredCount, 3)
})

test('summarizeAutomationRuns handles empty run list safely', () => {
  const stats = summarizeAutomationRuns([])
  assert.equal(stats.total, 0)
  assert.equal(stats.successRatePct, 100)
  assert.equal(stats.avgDurationMs, 0)
})

test('buildAutomationRunsCSV emits UTF-8 BOM and neutralizes Excel formula injection', () => {
  const csv = buildAutomationRunsCSV('=CMD|早报', [
    {
      id: 'run-1',
      status: 'success',
      trigger_type: 'manual',
      duration_ms: 850,
      webhook_status: 'sent',
      result_summary: '+100% 增长',
      created_at: '2026-12-13T09:00:00Z',
    },
  ])
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes(`"'=CMD|早报"`))
  assert.ok(csv.includes(`"'+100% 增长"`))
})

test('task labels distinguish a pending first run, a failed run and an unknown response', () => {
  for (const state of [undefined, '', 'idle', 'scheduled']) assert.equal(taskStatusKey(state), 'task.notRun')
  assert.equal(taskStatusKey('FAILED'), 'task.runFailed')
  assert.equal(taskStatusKey('timeout'), 'task.timeout')
  assert.equal(taskStatusKey('awaiting_approval'), 'task.pendingApproval')
  assert.equal(taskStatusKey('other'), 'task.unknownStatus')
})
