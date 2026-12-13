import test from 'node:test'
import assert from 'node:assert/strict'
import { buildArtifactAnalysisPrompt, parseDelimitedTable } from '../src/lib/csvPreview.ts'

test('parseDelimitedTable parses UTF-8 BOM, quoted commas, and escaped quotes cleanly', () => {
  const csv = '\uFEFF区域,营收(万元),备注\n华东,482,"核心大区,同比+64%"\n华南,319,"包含""重点客户"""\n'
  const sheet = parseDelimitedTable(csv, 'q4_sales.csv')
  assert.equal(sheet.name, 'CSV 数据表')
  assert.equal(sheet.total_rows, 3)
  assert.equal(sheet.truncated, false)
  assert.deepEqual(sheet.rows[0], ['区域', '营收(万元)', '备注'])
  assert.deepEqual(sheet.rows[1], ['华东', '482', '核心大区,同比+64%'])
  assert.deepEqual(sheet.rows[2], ['华南', '319', '包含"重点客户"'])

  const tsv = '部门\t预算\n研发\t500\n财务\t200'
  const tSheet = parseDelimitedTable(tsv, 'budget.tsv', 2)
  assert.equal(tSheet.name, 'TSV 数据表')
  assert.equal(tSheet.total_rows, 3)
  assert.equal(tSheet.truncated, true)
  assert.equal(tSheet.rows.length, 2)

  assert.match(buildArtifactAnalysisPrompt('q4_sales.csv'), /Python 沙盒/)
  assert.match(buildArtifactAnalysisPrompt('chart.png'), /解读图表/)
  assert.match(buildArtifactAnalysisPrompt('policy.pdf'), /核心要点/)
})
