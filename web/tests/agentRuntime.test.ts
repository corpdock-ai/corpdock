import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyContextHealth,
  computeContextSegments,
  formatApprovalKindMeta,
  formatTokenCount,
  parseSlashCompactCommand,
} from '../src/lib/agentRuntime.ts'

test('formatTokenCount formats tokens cleanly across raw, K, and M ranges', () => {
  assert.equal(formatTokenCount(0), '0')
  assert.equal(formatTokenCount(850), '850')
  assert.equal(formatTokenCount(1840), '1.8K')
  assert.equal(formatTokenCount(42300), '42K')
  assert.equal(formatTokenCount(128000), '128K')
  assert.equal(formatTokenCount(1250000), '1.3M')
})

test('classifyContextHealth classifies healthy, warning, and critical thresholds cleanly', () => {
  assert.equal(classifyContextHealth(22, 75).tone, 'emerald')
  assert.equal(classifyContextHealth(22, 75).shouldSuggestCompact, false)
  assert.equal(classifyContextHealth(62, 75).tone, 'amber')
  assert.equal(classifyContextHealth(62, 75).shouldSuggestCompact, true)
  assert.equal(classifyContextHealth(78, 75).tone, 'rose')
  assert.equal(classifyContextHealth(78, 75).shouldSuggestCompact, true)
})

test('computeContextSegments caps total percentage at 100% and preserves 4 categories', () => {
  const segs = computeContextSegments({
    system_tokens: 4000,
    skills_tokens: 2000,
    compacted_summary_tokens: 1500,
    history_tokens: 12000,
    tool_results_tokens: 8000,
    max_context_tokens: 100000,
  })
  assert.equal(segs.length, 4)
  assert.equal(segs[0].tokens, 6000)
  const sum = segs.reduce((acc, s) => acc + s.pct, 0)
  assert.ok(sum > 27 && sum <= 100)
})

test('parseSlashCompactCommand extracts optional focus guidance cleanly', () => {
  assert.deepEqual(parseSlashCompactCommand('/compact'), { isCompact: true, focus: '' })
  assert.deepEqual(parseSlashCompactCommand('  /COMPACT 保留差旅金额与产物路径  '), {
    isCompact: true,
    focus: '保留差旅金额与产物路径',
  })
  assert.deepEqual(parseSlashCompactCommand('/compactness'), { isCompact: false, focus: '' })
  assert.deepEqual(parseSlashCompactCommand('普通提问'), { isCompact: false, focus: '' })
})

test('formatApprovalKindMeta distinguishes skill, builtin_tool, and mcp approvals', () => {
  const sk = formatApprovalKindMeta('skill', '财务核验')
  assert.equal(sk.tone, 'indigo')
  assert.match(sk.badge, /财务核验/)
  assert.equal(formatApprovalKindMeta('builtin_tool').tone, 'amber')
  assert.equal(formatApprovalKindMeta('mcp').tone, 'rose')
})
