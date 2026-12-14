import test from 'node:test'
import assert from 'node:assert/strict'
import { describeParserChannel, humanizeParserLabel, humanizeRerankMode, pickExpectedEngineLabel } from '../src/lib/parserLabel.ts'

test('humanizeParserLabel distinguishes explicit parser channels cleanly', () => {
  assert.equal(humanizeParserLabel('markitdown (Pluggable Parser)'), 'MarkItDown')
  assert.equal(humanizeParserLabel('docreader_builtin'), 'DocReader 内置')
  assert.equal(humanizeParserLabel('mineru_cloud'), 'MinerU Cloud')
  assert.equal(humanizeParserLabel('paddleocr_vl_cloud'), 'PaddleOCR Cloud')
  assert.equal(humanizeParserLabel('paddleocr_vl'), 'PaddleOCR-VL')
  assert.equal(humanizeParserLabel(''), '自动解析')
})

test('describeParserChannel detects fallback without mislabeling actual engine', () => {
  const ch = describeParserChannel('weknora-docreader:builtin (fallback<-mineru_cloud)', {
    requested_engine: 'mineru_cloud',
    actual_engine: 'weknora-docreader:builtin',
    fallback: true,
    fallback_from: 'mineru_cloud',
    fallback_reason: 'HTTP 401 unauthorized',
    duration_ms: 1450,
  })
  assert.equal(ch.isFallback, true)
  assert.equal(ch.label, '回退→DocReader 内置')
  assert.equal(ch.requestedLabel, 'MinerU Cloud')
  assert.equal(ch.fallbackReason, 'HTTP 401 unauthorized')
  assert.match(ch.tooltip, /HTTP 401 unauthorized/)
})

test('pickExpectedEngineLabel matches KB parser rules by extension', () => {
  const rules = [
    { extensions: ['pdf'], engine: 'mineru_cloud' },
    { extensions: ['png', 'jpg'], engine: 'paddleocr_vl_cloud' },
  ]
  assert.equal(pickExpectedEngineLabel('report.PDF', rules), 'MinerU Cloud')
  assert.equal(pickExpectedEngineLabel('scan.png', rules), 'PaddleOCR Cloud')
  assert.equal(pickExpectedEngineLabel('notes.docx', rules), 'DocReader 内置')
})

test('humanizeRerankMode maps rerank modes cleanly with auto default', () => {
  assert.equal(humanizeRerankMode('auto'), '智能精排')
  assert.equal(humanizeRerankMode(undefined), '智能精排')
  assert.equal(humanizeRerankMode('api'), '外部精排')
  assert.equal(humanizeRerankMode('off'), '关闭精排')
})
