import test from 'node:test'
import assert from 'node:assert/strict'
import { applyCanaryPreset, computeTrafficSum, summarizeSpanBreakdown } from '../src/lib/traceAnalytics.ts'

test('applyCanaryPreset distributes traffic cleanly between latest and previous versions', () => {
  const weights = applyCanaryPreset(['v3', 'v2', 'v1'], 10)
  assert.deepEqual(weights, { v3: 10, v2: 90, v1: 0 })
  assert.equal(computeTrafficSum(weights), 100)

  const single = applyCanaryPreset(['v1'], 20)
  assert.deepEqual(single, { v1: 100 })
})

test('summarizeSpanBreakdown categorizes LLM vs Tool vs System latency and finds bottleneck', () => {
  const summary = summarizeSpanBreakdown(2000, [
    { id: '1', name: 'kb_search', kind: 'TOOL', duration_ms: 400 },
    { id: '2', name: 'deepseek-v4.1-flash', kind: 'LLM', duration_ms: 1200 },
    { id: '3', name: 'sandbox_exec', kind: 'SANDBOX', duration_ms: 200 },
  ])
  assert.equal(summary.llmMs, 1200)
  assert.equal(summary.toolMs, 600)
  assert.equal(summary.otherMs, 200)
  assert.equal(summary.llmPct, 60)
  assert.equal(summary.toolPct, 30)
  assert.equal(summary.otherPct, 10)
  assert.equal(summary.slowestSpan?.name, 'deepseek-v4.1-flash')
})

test('summarizeSpanBreakdown handles empty span list cleanly', () => {
  const summary = summarizeSpanBreakdown(500, [])
  assert.equal(summary.llmMs, 0)
  assert.equal(summary.toolMs, 0)
  assert.equal(summary.otherPct, 100)
  assert.equal(summary.slowestSpan, null)
})
