import test from 'node:test'
import assert from 'node:assert/strict'

import { describeCronCN, parseCronPreview } from '../src/lib/cronPreview.ts'
import { computeLineDiff } from '../src/lib/textDiff.ts'
import { ENTERPRISE_SKILL_TEMPLATES } from '../src/lib/skillTemplates.ts'
import { CONNECTOR_TEMPLATES } from '../src/lib/connectorTemplates.ts'
import { DEFAULT_WORKSPACE_PREFS } from '../src/lib/workspacePrefs.ts'
import { formatBytes, formatMs } from '../src/lib/api.ts'

test('cronPreview parses valid 5-field expressions and computes deterministic next 5 runs', () => {
  const anchor = new Date(2026, 11, 10, 8, 30, 0) // 2026-12-10 08:30 (Thu)
  const weekday = parseCronPreview('0 9 * * 1-5', 5, anchor)
  assert.equal(weekday.valid, true)
  assert.equal(weekday.summary, '每周一至周五 09:00 执行')
  assert.equal(weekday.nextRuns.length, 5)
  assert.match(weekday.nextRuns[0], /^2026-12-10 09:00/)
  assert.match(weekday.nextRuns[1], /^2026-12-11 09:00/)
  // Skips Sat 12-12 & Sun 12-13 -> Mon 12-14
  assert.match(weekday.nextRuns[2], /^2026-12-14 09:00/)

  const every15 = parseCronPreview('*/15 * * * *', 3, anchor)
  assert.equal(every15.valid, true)
  assert.equal(every15.summary, '每隔 15 分钟执行一次')
  assert.equal(every15.nextRuns.length, 3)

  assert.equal(describeCronCN('30 18 * * *'), '每天 18:30 执行')
  assert.equal(describeCronCN('0 10 * * 0,6'), '每周末 10:00 执行')
  assert.equal(describeCronCN('15 * * * *'), '每小时第 15 分执行')
  assert.equal(describeCronCN('0 9 1 * *'), '每月 1 日 09:00 执行')
})

test('cronPreview rejects invalid field counts, out-of-range bounds, and malformed ranges', () => {
  for (const bad of ['', '0 9 * *', '0 9 * * * *', '60 9 * * *', '0 24 * * *', '0 9 32 * *', '0 9 * * 1-2-3', '0 9 10-5 * *', '*/0 * * * *']) {
    const res = parseCronPreview(bad)
    assert.equal(res.valid, false, `expected invalid for "${bad}"`)
    assert.equal(res.nextRuns.length, 0)
  }
})

test('computeLineDiff computes exact LCS additions/deletions and handles large-file fallback', () => {
  const same = computeLineDiff('a\nb\nc', 'a\nb\nc')
  assert.equal(same.added, 0)
  assert.equal(same.removed, 0)
  assert.equal(same.rows.length, 3)

  const changed = computeLineDiff('line1\nold\nline3', 'line1\nnewA\nnewB\nline3')
  assert.equal(changed.removed, 1)
  assert.equal(changed.added, 2)
  assert.equal(changed.rows.filter((r) => r.kind === 'same').length, 2)

  // Guard >250k DP matrix fallback (>500 x >500 lines)
  const bigA = Array.from({ length: 520 }, (_, i) => `row-${i}`).join('\n')
  const bigB = Array.from({ length: 520 }, (_, i) => (i === 10 ? 'row-changed' : `row-${i}`)).join('\n')
  const bigDiff = computeLineDiff(bigA, bigB)
  assert.equal(bigDiff.added, 1)
  assert.equal(bigDiff.removed, 1)
})

test('enterprise skill & MCP connector starter templates maintain strict structural integrity', () => {
  assert.ok(ENTERPRISE_SKILL_TEMPLATES.length >= 4)
  const skillSlugs = new Set<string>()
  for (const tpl of ENTERPRISE_SKILL_TEMPLATES) {
    assert.ok(tpl.slug && !skillSlugs.has(tpl.slug), `duplicate skill slug: ${tpl.slug}`)
    skillSlugs.add(tpl.slug)
    assert.ok(tpl.name.length > 0 && tpl.description.length > 0)
    assert.ok(tpl.files.some((f) => f.path === 'SKILL.md'), `${tpl.slug} missing SKILL.md`)
  }

  assert.ok(CONNECTOR_TEMPLATES.length >= 5)
  const connSlugs = new Set<string>()
  for (const tpl of CONNECTOR_TEMPLATES) {
    assert.ok(tpl.slug && !connSlugs.has(tpl.slug), `duplicate connector slug: ${tpl.slug}`)
    connSlugs.add(tpl.slug)
    assert.ok(Array.isArray(tpl.tool_allowlist) && Array.isArray(tpl.require_approval_tools))
  }
})

test('workspacePrefs defaults and api formatting helpers behave deterministically', () => {
  assert.equal(DEFAULT_WORKSPACE_PREFS.defaultHome, 'chat')
  for (const [k, v] of Object.entries(DEFAULT_WORKSPACE_PREFS)) {
    if (k.startsWith('show')) {
      assert.equal(typeof v, 'boolean', `pref ${k} must be boolean`)
    }
  }
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2.0 KB')
  assert.equal(formatBytes(5 * 1024 * 1024), '5.00 MB')
  assert.equal(formatMs(420), '420ms')
  assert.equal(formatMs(1500), '1.50s')
})
