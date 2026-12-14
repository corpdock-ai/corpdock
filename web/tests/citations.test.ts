import test from 'node:test'
import assert from 'node:assert/strict'
import { compactUsedCitations, groupCitationsByDocument, splitTextWithCitations } from '../src/lib/citations.ts'

test('splitTextWithCitations parses single, consecutive, comma, range, and Chinese-prefix citations', () => {
  const valid = new Set([1, 2, 3, 5])

  assert.deepEqual(splitTextWithCitations('服务端建议用 API Key [1]。', valid), [
    { kind: 'text', value: '服务端建议用 API Key ' },
    { kind: 'citation', index: 1, raw: '[1]' },
    { kind: 'text', value: '。' },
  ])

  assert.deepEqual(splitTextWithCitations('参考 [1][5] 与 [1, 2] 及 [1-3] 和 [来源 5]', valid), [
    { kind: 'text', value: '参考 ' },
    { kind: 'citation', index: 1, raw: '[1]' },
    { kind: 'citation', index: 5, raw: '[5]' },
    { kind: 'text', value: ' 与 ' },
    { kind: 'citation', index: 1, raw: '[1, 2]' },
    { kind: 'citation', index: 2, raw: '[1, 2]' },
    { kind: 'text', value: ' 及 ' },
    { kind: 'citation', index: 1, raw: '[1-3]' },
    { kind: 'citation', index: 2, raw: '[1-3]' },
    { kind: 'citation', index: 3, raw: '[1-3]' },
    { kind: 'text', value: ' 和 ' },
    { kind: 'citation', index: 5, raw: '[来源 5]' },
  ])
})

test('splitTextWithCitations ignores out-of-range numbers, [0], and non-citation brackets', () => {
  const valid = new Set([1, 2])
  assert.deepEqual(splitTextWithCitations('数组 arr[0] 或 [99] 与 [TODO]', valid), [
    { kind: 'text', value: '数组 arr[0] 或 [99] 与 [TODO]' },
  ])
  assert.deepEqual(splitTextWithCitations('没有匹配源 [1]', new Set()), [
    { kind: 'text', value: '没有匹配源 [1]' },
  ])
})

test('groupCitationsByDocument merges multiple chunks from the same document while preserving chunk indices', () => {
  const grouped = groupCitationsByDocument([
    { index: 1, document_id: 'doc-1', title: '产品使用说明.md', heading_path: '认证方式' },
    { index: 2, document_id: 'doc-1', title: '产品使用说明.md', heading_path: 'JWT 登录' },
    { index: 3, document_id: 'doc-2', title: '权限白名单.md', heading_path: '403 排查' },
    { index: 4, document_id: 'doc-1', title: '产品使用说明.md', heading_path: 'API Key 权限' },
  ])
  assert.equal(grouped.length, 2)
  assert.equal(grouped[0].title, '产品使用说明.md')
  assert.deepEqual(grouped[0].indices, [1, 2, 4])
  assert.deepEqual(grouped[0].origPositions, [0, 1, 3])
  assert.equal(grouped[1].title, '权限白名单.md')
  assert.deepEqual(grouped[1].indices, [3])
})

test('compactUsedCitations keeps only cited chunks, renumbers sequentially, and protects code/links', () => {
  const raw = [
    { index: 1, document_id: 'd1', title: '产品使用说明.md', heading_path: '认证方式' },
    { index: 2, document_id: 'd1', title: '产品使用说明.md', heading_path: '背景' },
    { index: 3, document_id: 'd1', title: '产品使用说明.md', heading_path: '安装' },
    { index: 4, document_id: 'd1', title: '产品使用说明.md', heading_path: '配置' },
    { index: 5, document_id: 'd1', title: '产品使用说明.md', heading_path: '403 排查' },
    { index: 6, document_id: 'd1', title: '产品使用说明.md', heading_path: '附录' },
  ]
  const text =
    '服务端建议用 API Key [1]。若返回 403 查白名单 [5]。行内 `arr[5]` 与 [5](https://example.com) 不改。\n```ts\nconst x = a[5]\n```\n复引 [1, 5]。'
  const res = compactUsedCitations(text, raw)
  assert.equal(res.citations.length, 2)
  assert.equal(res.citations[0].index, 1)
  assert.equal(res.citations[0].heading_path, '认证方式')
  assert.equal(res.citations[1].index, 2)
  assert.equal(res.citations[1].heading_path, '403 排查')
  assert.ok(res.content.includes('API Key [1]。'))
  assert.ok(res.content.includes('查白名单 [2]。'))
  assert.ok(res.content.includes('`arr[5]`'))
  assert.ok(res.content.includes('[5](https://example.com)'))
  assert.ok(res.content.includes('const x = a[5]'))
  assert.ok(res.content.includes('复引 [1, 2]。'))

  // Idempotent on second pass
  const res2 = compactUsedCitations(res.content, res.citations)
  assert.deepEqual(res2, res)

  // Fallback when prose contains no citation markers
  const uncited = compactUsedCitations('无角标直接总结。', raw)
  assert.equal(uncited.citations.length, 6)
})
