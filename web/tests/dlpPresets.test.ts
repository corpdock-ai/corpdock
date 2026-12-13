import test from 'node:test'
import assert from 'node:assert/strict'
import { ENTERPRISE_DLP_PRESET_PACKS, mergeDLPTerms } from '../src/lib/dlpPresets.ts'

test('ENTERPRISE_DLP_PRESET_PACKS defines 3 distinct SMB packs with non-empty terms', () => {
  assert.equal(ENTERPRISE_DLP_PRESET_PACKS.length, 3)
  const ids = new Set(ENTERPRISE_DLP_PRESET_PACKS.map((p) => p.id))
  assert.equal(ids.size, 3)
  for (const p of ENTERPRISE_DLP_PRESET_PACKS) {
    assert.ok(p.terms.length >= 4)
    assert.ok(p.terms.every((t) => t.trim().length >= 2))
  }
})

test('mergeDLPTerms deduplicates cleanly and counts only newly added terms', () => {
  const res = mergeDLPTerms(['核心客户底价', '自建项目A'], ['核心客户底价', '未公开财报', '真实毛利率'])
  assert.deepEqual(res.next, ['核心客户底价', '自建项目A', '未公开财报', '真实毛利率'])
  assert.equal(res.addedCount, 2)
})

test('mergeDLPTerms filters out blank or single-char entries', () => {
  const res = mergeDLPTerms(['  ', 'x'], ['a', '高管薪资明细', '高管薪资明细'])
  assert.deepEqual(res.next, ['高管薪资明细'])
  assert.equal(res.addedCount, 1)
})
