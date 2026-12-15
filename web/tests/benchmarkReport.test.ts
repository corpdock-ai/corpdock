import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBenchmarkCompareMarkdown } from '../src/lib/benchmarkReport.ts'

test('buildBenchmarkCompareMarkdown renders table, deltas, and macro average row', () => {
  const md = buildBenchmarkCompareMarkdown({
    dimension: 'embedding_model',
    base_key: 'text-embedding-3-small',
    target_key: 'BAAI/bge-m3',
    summary: {
      matched_datasets: 2,
      base_avg_pass_rate: 95.0,
      target_avg_pass_rate: 97.5,
      pass_rate_delta: 2.5,
      base_avg_recall_at_5: 99.0,
      target_avg_recall_at_5: 99.0,
      recall_at_5_delta: 0.0,
      base_avg_mrr: 96.0,
      target_avg_mrr: 97.5,
      mrr_delta: 1.5,
      base_avg_latency_ms: 1350,
      target_avg_latency_ms: 500,
    },
    comparisons: [
      {
        dataset_id: 'cmrc2018_zh',
        dataset_name: 'CMRC2018 | 中文阅读',
        category: 'rag_zh',
        base: { pass_rate: 95.0, recall_at_5: 100.0, mrr: 98.0, avg_latency_ms: 1400 },
        target: { pass_rate: 100.0, recall_at_5: 100.0, mrr: 100.0, avg_latency_ms: 480 },
        delta: {
          pass_rate_delta: 5.0,
          recall_at_5_delta: 0.0,
          mrr_delta: 2.0,
          answer_score_delta: 5.0,
          avg_latency_ms_delta: -920,
        },
      },
    ],
  })

  assert.match(md, /# CorpDock Benchmark A\/B 对比报告/)
  assert.match(md, /CMRC2018 \\\| 中文阅读/)
  assert.match(md, /\+5\.0%/)
  assert.match(md, /-920ms/)
  assert.match(md, /\*\*宏平均 \(Macro Avg\)\*\*/)
  assert.match(md, /-850ms/)
})

test('buildBenchmarkCompareMarkdown returns empty string when comparisons is empty', () => {
  const md = buildBenchmarkCompareMarkdown({
    dimension: 'run_label',
    base_key: 'a',
    target_key: 'b',
    summary: { matched_datasets: 0 },
    comparisons: [],
  })
  assert.equal(md, '')
})
