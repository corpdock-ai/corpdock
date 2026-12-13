import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPageRange, paginateItems } from '../src/lib/pagination.ts'
import { detectChannelBrand, detectModelBrand } from '../src/lib/brandMeta.ts'

test('paginateItems slices accurately and clamps out-of-range pages', () => {
  const list = Array.from({ length: 25 }, (_, i) => i + 1)
  const p1 = paginateItems(list, 1, 10)
  assert.equal(p1.total, 25)
  assert.equal(p1.totalPages, 3)
  assert.equal(p1.items.length, 10)
  assert.equal(p1.startIndex, 1)
  assert.equal(p1.endIndex, 10)

  const p3 = paginateItems(list, 99, 10)
  assert.equal(p3.page, 3)
  assert.deepEqual(p3.items, [21, 22, 23, 24, 25])
  assert.equal(p3.startIndex, 21)
  assert.equal(p3.endIndex, 25)

  const empty = paginateItems([], 2, 10)
  assert.equal(empty.total, 0)
  assert.equal(empty.page, 1)
  assert.equal(empty.startIndex, 0)
})

test('buildPageRange emits compact ellipsis tokens for large page counts', () => {
  assert.deepEqual(buildPageRange(1, 5), [1, 2, 3, 4, 5])
  assert.deepEqual(buildPageRange(1, 12), [1, 2, 'ellipsis', 12])
  assert.deepEqual(buildPageRange(6, 12), [1, 'ellipsis', 5, 6, 7, 'ellipsis', 12])
  assert.deepEqual(buildPageRange(12, 12), [1, 'ellipsis', 11, 12])
})

test('detectModelBrand and detectChannelBrand identify mainstream internet brands', () => {
  assert.equal(detectModelBrand('DeepSeek V4.1 Flash', 'deepseek-v4.1-flash'), 'deepseek')
  assert.equal(detectModelBrand('通义千问', 'qwen3-max'), 'qwen')
  assert.equal(detectModelBrand('Claude Sonnet', 'claude-3-7-sonnet'), 'anthropic')
  assert.equal(detectModelBrand('GPT-4o', 'gpt-4o'), 'openai')
  assert.equal(detectModelBrand('Whisper-1', 'whisper-1'), 'openai')
  assert.equal(detectModelBrand('Local', 'llama3', 'http://localhost:11434/v1'), 'ollama')
  assert.equal(detectChannelBrand('feishu'), 'feishu')
  assert.equal(detectChannelBrand('dingtalk'), 'dingtalk')
  assert.equal(detectChannelBrand('wecom'), 'wecom')
  assert.equal(detectChannelBrand('openai_api'), 'openai')
})
