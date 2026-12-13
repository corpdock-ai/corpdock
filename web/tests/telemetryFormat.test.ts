import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateTelemetryHealth, formatHitRatePct, formatUptimeZh } from '../src/lib/telemetryFormat.ts'

test('formatUptimeZh formats seconds, minutes, hours, and days cleanly', () => {
  assert.equal(formatUptimeZh(45), '45 秒')
  assert.equal(formatUptimeZh(310), '5 分钟')
  assert.equal(formatUptimeZh(3720), '1 小时 2 分钟')
  assert.equal(formatUptimeZh(90000), '1 天 1 小时')
})

test('evaluateTelemetryHealth classifies excellent, good, and warn thresholds accurately', () => {
  assert.equal(evaluateTelemetryHealth({ heapAllocMb: 18, errorRatePct: 0, avgLatencyMs: 12 }).grade, 'excellent')
  assert.equal(evaluateTelemetryHealth({ heapAllocMb: 300, errorRatePct: 0.1, avgLatencyMs: 80 }).grade, 'good')
  assert.equal(evaluateTelemetryHealth({ heapAllocMb: 40, errorRatePct: 2.5, avgLatencyMs: 25 }).grade, 'warn')
})

test('formatHitRatePct handles zero total and computes combined hit + coalesced ratio', () => {
  assert.equal(formatHitRatePct(0, 0, 0), '暂无样本')
  assert.equal(formatHitRatePct(15, 5, 5), '80.0%')
})
