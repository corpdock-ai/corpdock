import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMemoriesMarkdown, parseCommandPackJSON } from '../src/lib/commandPack.ts'

test('parseCommandPackJSON strips leading slashes and skips duplicates or invalid entries', () => {
  const raw = JSON.stringify([
    { name: '/weekly-report', description: '周报汇总', prompt_template: '请汇总本周工作' },
    { name: 'existing-cmd', prompt_template: 'duplicate' },
    { name: 'weekly-report', prompt_template: 'duplicate in same pack' },
    { name: 'missing-template', description: 'no template' },
  ])
  const res = parseCommandPackJSON(raw, ['/existing-cmd'])
  assert.equal(res.items.length, 1)
  assert.equal(res.items[0].name, 'weekly-report')
  assert.equal(res.items[0].include_files, true)
  assert.equal(res.skippedDuplicates, 2)
  assert.equal(res.invalidCount, 1)
})

test('parseCommandPackJSON supports object wrapper { items: [...] }', () => {
  const raw = JSON.stringify({
    items: [{ name: 'quote', prompt_template: '生成报价单', include_files: false, kb_ids: ['kb-sales'] }],
  })
  const res = parseCommandPackJSON(raw)
  assert.equal(res.items.length, 1)
  assert.equal(res.items[0].include_files, false)
  assert.deepEqual(res.items[0].kb_ids, ['kb-sales'])
})

test('buildMemoriesMarkdown renders grouped Markdown for personal long-term memories', () => {
  const md = buildMemoriesMarkdown(
    [
      { category: 'preference', content: '结论先行，表格输出', status: 'active' },
      { category: 'profile', content: '财务部负责人', status: 'active' },
      { category: 'todo', content: '旧季度对账', status: 'archived' },
    ],
    '2026-12-13',
  )
  assert.ok(md.includes('# 我的长期记忆档案（CorpDock 企坞）'))
  assert.ok(md.includes('## 个人画像（1）'))
  assert.ok(md.includes('## 协作偏好（1）'))
  assert.ok(md.includes('- 旧季度对账（已归档）'))
})
