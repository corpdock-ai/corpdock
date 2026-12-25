import test from 'node:test'
import assert from 'node:assert/strict'
import { citationBadge, diagnosticScore, displayScore } from '../src/lib/retrievalScores.ts'

test('missing scores remain distinct from genuine zero in results and copied diagnostics', () => {
  for (const n of [undefined, null, NaN, Infinity]) {
    assert.equal(displayScore(n), '—')
    assert.equal(diagnosticScore(n), null)
  }
  assert.equal(displayScore(0), '0.000')
  assert.equal(diagnosticScore(0), 0)
  assert.equal(diagnosticScore(0.0123456), 0.0123)
  assert.equal(displayScore(0.0123456), '0.012')
})

test('citation labels do not turn fixed tool weights or invalid scores into percentages', () => {
  assert.equal(citationBadge('grep_exact', 0.92), 'refs.exact')
  assert.equal(citationBadge('chunk_snippet'), 'refs.snippet')
  assert.equal(citationBadge('read_doc', 1), 'refs.directRead')
  for (const n of [null, undefined, NaN, -1, 4]) assert.equal(citationBadge('hybrid', n), null)
  assert.equal(citationBadge('hybrid', 1), 100)
  assert.equal(citationBadge('hybrid', 0), 0)
})
