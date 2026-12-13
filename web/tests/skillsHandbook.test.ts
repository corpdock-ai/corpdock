import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSkillsHandbookMarkdown } from '../src/lib/skillsHandbook.ts'

test('buildSkillsHandbookMarkdown groups enabled skills by category and omits blocked/disabled skills', () => {
  const md = buildSkillsHandbookMarkdown(
    [
      { id: '1', slug: 'policy-qa', name: '制度问答', category: '行政人事', description: '查差旅报销', enabled: true, scan_status: 'passed', allowed_dept_ids: ['dept-root'] },
      { id: '2', slug: 'bad-skill', name: '高危拦截技能', category: '安全', enabled: true, scan_status: 'blocked' },
      { id: '3', slug: 'sales-quote', name: '报价单生成', category: '销售拓展', description: '生成 Word|Excel 报价', enabled: true, allowed_dept_ids: ['dept-sales'] },
      { id: '4', slug: 'disabled-sk', name: '已停用技能', category: '通用', enabled: false },
    ],
    { 'dept-sales': '销售部' },
    '星辰科技',
  )
  assert.ok(md.includes('# 星辰科技 · 企业 AI 技能使用手册'))
  assert.ok(md.includes('共收录 **2** 项'))
  assert.ok(md.includes('`/policy-qa`'))
  assert.ok(md.includes('销售部'))
  assert.ok(md.includes('生成 Word｜Excel 报价'))
  assert.ok(!md.includes('bad-skill'))
  assert.ok(!md.includes('disabled-sk'))
})

test('buildSkillsHandbookMarkdown handles empty skill list gracefully', () => {
  const md = buildSkillsHandbookMarkdown([])
  assert.ok(md.includes('共收录 **0** 项'))
  assert.ok(md.includes('暂无已启用的企业技能'))
})

test('buildSkillsHandbookMarkdown defaults missing category to 通用办公', () => {
  const md = buildSkillsHandbookMarkdown([{ id: '1', slug: 'daily', name: '日报助手', enabled: true }])
  assert.ok(md.includes('## 通用办公（1 项）'))
  assert.ok(md.includes('全员可用'))
})
