import test from 'node:test'
import assert from 'node:assert/strict'
import { formatArenaMarkdownReport } from '../src/lib/arenaReport.ts'

test('formatArenaMarkdownReport renders fastest/cheapest badges and unique RAG citations', () => {
  const md = formatArenaMarkdownReport({
    prompt: '查询 2026 北京出差住宿上限',
    rag_citations: ['2026差旅制度.md', '2026差旅制度.md', '采购细则.md'],
    fastest_model_id: 'm1',
    cheapest_model_id: 'm2',
    generatedAt: '2026-12-13 18:00:00',
    results: [
      {
        id: 'm1',
        name: 'DeepSeek V4.1 Flash',
        model_id: 'deepseek-v4.1-flash',
        ok: true,
        latency_ms: 820,
        total_tokens: 410,
        estimated_cost_cny: 0.00052,
        answer: '北京一线城市住宿上限 550 元/晚。',
      },
      {
        id: 'm2',
        name: 'Qwen3-32B-Local',
        model_id: 'qwen3:32b',
        ok: true,
        latency_ms: 1450,
        total_tokens: 430,
        estimated_cost_cny: 0,
        answer: '一线城市 550 元/晚，餐补 100 元/天。',
      },
    ],
  })

  assert.match(md, /# 企业大模型同题横评报告/)
  assert.match(md, /2026差旅制度\.md、采购细则\.md/)
  assert.match(md, /⚡ 最快/)
  assert.match(md, /💰 最省积分/)
  assert.match(md, /北京一线城市住宿上限 550 元\/晚/)
})

test('formatArenaMarkdownReport handles single model without comparative badges', () => {
  const md = formatArenaMarkdownReport({
    prompt: '测试单模型',
    fastest_model_id: 'm1',
    cheapest_model_id: 'm1',
    results: [
      {
        id: 'm1',
        name: 'DeepSeek',
        model_id: 'deepseek-v4.1-flash',
        ok: true,
        latency_ms: 600,
        total_tokens: 120,
        estimated_cost_cny: 0.0001,
        answer: '单模型回复',
      },
    ],
  })

  assert.doesNotMatch(md, /⚡ 最快/)
  assert.doesNotMatch(md, /💰 最省/)
  assert.match(md, /单模型回复/)
})

test('formatArenaMarkdownReport clearly formats failed model calls', () => {
  const md = formatArenaMarkdownReport({
    prompt: '容错测试',
    results: [
      {
        id: 'm-err',
        name: 'Broken Model',
        model_id: 'bad-id',
        ok: false,
        latency_ms: 120,
        total_tokens: 0,
        estimated_cost_cny: 0,
        answer: '',
        error: 'HTTP 401: invalid api key',
      },
    ],
  })

  assert.match(md, /\| 失败 \|/)
  assert.match(md, /调用失败：HTTP 401: invalid api key/)
})

test('formatArenaMarkdownReport omits RAG section when no citations provided and formats zero cost', () => {
  const md = formatArenaMarkdownReport({
    prompt: '   离线本地 Ollama 测试   ',
    results: [
      {
        id: 'ollama-1',
        name: 'Qwen2.5 Local',
        model_id: 'qwen2.5:14b',
        ok: true,
        latency_ms: 910,
        total_tokens: 256,
        estimated_cost_cny: 0,
        answer: '',
      },
    ],
  })

  assert.doesNotMatch(md, /同步注入知识库参考/)
  assert.match(md, /0 积分/)
  assert.doesNotMatch(md, /¥/)
  assert.match(md, /（模型未返回正文）/)
})
