import test from 'node:test'
import assert from 'node:assert/strict'
import { humanizeParserLabel, humanizeRerankMode } from '../src/lib/parserLabel.ts'

test('humanizeParserLabel converts raw backend parser strings into clean Chinese office labels', () => {
  assert.equal(humanizeParserLabel('markitdown (Pluggable Parser)'), '通用文档解析')
  assert.equal(humanizeParserLabel('docreader_builtin'), '深度文档解析')
  assert.equal(humanizeParserLabel('mineru_cloud'), 'MinerU 版面解析')
  assert.equal(humanizeParserLabel('paddleocr_vl'), 'OCR 视觉解析')
  assert.equal(humanizeParserLabel(''), '自动解析')
})

test('humanizeRerankMode maps rerank modes cleanly with auto default', () => {
  assert.equal(humanizeRerankMode('auto'), '智能精排')
  assert.equal(humanizeRerankMode(undefined), '智能精排')
  assert.equal(humanizeRerankMode('api'), '外部精排')
  assert.equal(humanizeRerankMode('off'), '关闭精排')
})
