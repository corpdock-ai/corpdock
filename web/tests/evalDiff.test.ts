import assert from 'node:assert/strict'
import test from 'node:test'
import { computeEvalRunDiff } from '../src/lib/evalDiff.ts'

test('computeEvalRunDiff identifies regressions and fixes and sorts regressions first', () => {
  const diff = computeEvalRunDiff(
    {
      id: 'run-1',
      model_id: 'model-a',
      pass_rate: 66.7,
      avg_latency_ms: 2400,
      results: [
        { case_id: 'c1', name: '差旅核验', passed: true, score: 100, latency_ms: 2000 },
        { case_id: 'c2', name: '防幻觉', passed: false, score: 40, latency_ms: 3000 },
        { case_id: 'c3', name: '跨部门隔离', passed: true, score: 100, latency_ms: 2200 },
      ],
    },
    {
      id: 'run-2',
      model_id: 'model-b',
      pass_rate: 66.7,
      avg_latency_ms: 1900,
      results: [
        { case_id: 'c1', name: '差旅核验', passed: false, score: 50, latency_ms: 1800 },
        { case_id: 'c2', name: '防幻觉', passed: true, score: 100, latency_ms: 2100 },
        { case_id: 'c3', name: '跨部门隔离', passed: true, score: 100, latency_ms: 1800 },
      ],
    },
  )

  assert.equal(diff.regressed_count, 1)
  assert.equal(diff.fixed_count, 1)
  assert.equal(diff.stable_pass_count, 1)
  assert.equal(diff.latency_delta_ms, -500)
  assert.equal(diff.cases[0].status, 'regressed')
  assert.equal(diff.cases[0].case_id, 'c1')
  assert.equal(diff.cases[0].score_delta, -50)
  assert.equal(diff.cases[1].status, 'fixed')
  assert.equal(diff.cases[1].case_id, 'c2')
})

test('computeEvalRunDiff handles newly added cases cleanly', () => {
  const diff = computeEvalRunDiff(
    { id: 'r1', model_id: 'm1', pass_rate: 100, avg_latency_ms: 1000, results: [] },
    {
      id: 'r2',
      model_id: 'm1',
      pass_rate: 100,
      avg_latency_ms: 1200,
      results: [{ case_id: 'c-new', name: '新增用例', passed: true, score: 95, latency_ms: 1200 }],
    },
  )
  assert.equal(diff.cases.length, 1)
  assert.equal(diff.cases[0].status, 'added')
  assert.equal(diff.stable_pass_count, 1)
})

test('computeEvalRunDiff computes positive pass rate improvement delta accurately', () => {
  const diff = computeEvalRunDiff(
    {
      id: 'r1',
      model_id: 'm1',
      pass_rate: 50,
      avg_latency_ms: 3000,
      results: [{ case_id: 'c1', name: 'Q1', passed: false, score: 20, latency_ms: 3000 }],
    },
    {
      id: 'r2',
      model_id: 'm2',
      pass_rate: 100,
      avg_latency_ms: 1500,
      results: [{ case_id: 'c1', name: 'Q1', passed: true, score: 100, latency_ms: 1500 }],
    },
  )
  assert.equal(diff.pass_rate_delta, 50)
  assert.equal(diff.fixed_count, 1)
  assert.equal(diff.regressed_count, 0)
})
