import test from 'node:test'
import assert from 'node:assert/strict'
import {
  citationHighlight,
  extractHighlightPhrases,
  findBestHighlightBlockIndex,
  stripMarkdownForHighlight,
} from '../src/lib/highlightPassage.ts'

test('stripMarkdownForHighlight removes markdown headings, bold, links, and images cleanly', () => {
  const raw =
    '### 第三章 差旅报销标准\n> **住宿上限**：一线城市 ![chart](/api/v1/assets/abc.png) 为 [600元/晚](https://example.com)。'
  const cleaned = stripMarkdownForHighlight(raw)
  assert.ok(!cleaned.includes('###'))
  assert.ok(!cleaned.includes('**'))
  assert.ok(!cleaned.includes('/api/v1/assets/abc.png'))
  assert.ok(cleaned.includes('第三章 差旅报销标准'))
  assert.ok(cleaned.includes('600元/晚'))
})

test('findBestHighlightBlockIndex matches multi-line markdown chunk inside rendered blocks', () => {
  const blocks = [
    '第一章 总则与适用范围',
    '员工在北上广深出差时，酒店住宿标准上限为 600 元/晚，超标需提前审批。',
    '第三章 发票核验流程',
  ]
  const chunkQuery = '## 住宿标准\n> 酒店住宿标准上限为 **600 元/晚**，超标需提前审批。'
  assert.equal(findBestHighlightBlockIndex(blocks, chunkQuery), 1)
})

test('findBestHighlightBlockIndex matches zero-space Chinese phrases via CJK shingles without false positives', () => {
  const blocks = [
    '企业知识库支持向量检索与全文检索混合召回。',
    '所有外部网络访问必须通过安全网关并记录审计日志。',
    '研发部门每周五下午四点组织代码评审会议。',
  ]
  const query = '关于企业外部网络访问通过安全网关记录审计日志的要求'
  assert.equal(findBestHighlightBlockIndex(blocks, query), 1)
  assert.equal(findBestHighlightBlockIndex(blocks, '量子力学超导材料制备工艺'), -1)
})

test('extractHighlightPhrases strips figure caption prefix and keeps core sentence', () => {
  const phrases = extractHighlightPhrases(
    '[图注] 2025年Q4华东区销售额达到1.85亿元，同比增长34.2%。图表展示了各季度分布趋势。',
  )
  assert.ok(phrases.length > 0)
  assert.ok(phrases[0].includes('2025年Q4华东区销售额达到1.85亿元'))
})

test('citation jumps to the visible evidence, even if two chunks share a heading', () => {
  const heading = '第三章 · 差旅审批与报销'
  const blocks = [heading, '出差前先登记预计金额。', '返程后七个工作日内提交发票，交由财务复核。']
  for (const [i, body] of [[1, '…出差前先登记预计金额。'], [2, '返程后七个工作日内提交发票…']] as const) {
    assert.equal(findBestHighlightBlockIndex(blocks, citationHighlight(body, heading)), i)
  }
  assert.equal(citationHighlight('  ', heading), heading)
  assert.equal(citationHighlight('## 第三章 · 差旅审批与报销\n返程后七个工作日内提交发票', heading), '返程后七个工作日内提交发票')
})

test('table excerpts target a row instead of the repeated column header', () => {
  const query = citationHighlight('（表格节选）\n| 区域 | 额度 |\n| --- | ---: |\n| 深圳分部 | 9800 |', '额度')
  assert.equal(findBestHighlightBlockIndex(['区域 额度', '上海分部 6800', '深圳分部 9800'], query), 2)
})
