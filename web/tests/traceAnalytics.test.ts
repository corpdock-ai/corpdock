import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCanaryPreset,
  buildTracesExportCSV,
  computeCacheHitSummary,
  computeTrafficSum,
  isSlowTrace,
  neutralizeCSVFormulaCell,
  summarizeSpanBreakdown,
} from '../src/lib/traceAnalytics.ts'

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

test('isSlowTrace flags traces at or above the 5000ms threshold cleanly', () => {
  assert.equal(isSlowTrace(4999), false)
  assert.equal(isSlowTrace(5000), true)
  assert.equal(isSlowTrace(12500), true)
  assert.equal(isSlowTrace(NaN), false)
})

test('neutralizeCSVFormulaCell prefixes dangerous spreadsheet triggers while preserving normal text', () => {
  assert.equal(neutralizeCSVFormulaCell('=CMD|\'calc\'!A0'), `"'=CMD|'calc'!A0"`)
  assert.equal(neutralizeCSVFormulaCell('+1+1'), `"'` + `+1+1"`)
  assert.equal(neutralizeCSVFormulaCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`)
  assert.equal(neutralizeCSVFormulaCell('正常中文 "引号"'), `"正常中文 ""引号"""`)
})

test('buildTracesExportCSV emits UTF-8 BOM and neutralizes malicious prompt/output formulas', () => {
  const csv = buildTracesExportCSV([
    {
      id: 'trc-1',
      session_id: 'sess-1',
      created_at: '2026-12-13T23:00:00Z',
      user_id: 'user-sales1',
      channel: 'feishu',
      agent_name: '差旅助手',
      model_id: 'deepseek-v4.1-flash',
      status: 'success',
      duration_ms: 6200,
      first_token_ms: 480,
      tokens_used: 950,
      cost_credits: 0.1234,
      feedback_rating: 'up',
      input_text: '=HYPERLINK("http://evil")',
      output_text: '-2+3',
    },
  ])
  assert.ok(csv.startsWith('\uFEFF"TraceID",'))
  assert.match(csv, /"'=HYPERLINK/)
  assert.match(csv, /"'-2\+3"/)
})

test('computeCacheHitSummary calculates bounded KV-cache hit percentage cleanly', () => {
  assert.deepEqual(computeCacheHitSummary(1000, 680), { cachedTokens: 680, hitPct: 68 })
  assert.deepEqual(computeCacheHitSummary(500, 999), { cachedTokens: 999, hitPct: 100 })
  assert.deepEqual(computeCacheHitSummary(0, 0), { cachedTokens: 0, hitPct: 0 })
  assert.deepEqual(computeCacheHitSummary(undefined, -10), { cachedTokens: 0, hitPct: 0 })
})
