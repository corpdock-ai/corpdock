import test from 'node:test'
import assert from 'node:assert/strict'
import { buildContextualFollowups, formatAnswerWithAttribution } from '../src/lib/chatFollowups.ts'

test('chatFollowups formats unique policy citations and builds contextual SMB follow-ups', () => {
  const out = formatAnswerWithAttribution('北京住宿上限 550 元/晚。', [
    { title: '2026差旅与日常报销制度.md' },
    { title: '2026差旅与日常报销制度.md' },
    { title: '2026采购与供应商管理细则.md' },
  ])
  assert.match(out, /参考制度 《2026差旅与日常报销制度\.md》、《2026采购与供应商管理细则\.md》/)
  assert.equal(out.split('2026差旅与日常报销制度.md').length - 1, 1)

  const plain = formatAnswerWithAttribution('已汇总本周任务。', [])
  assert.match(plain, /企坞 CorpDock/)

  const citedChips = buildContextualFollowups('住宿标准 550 元', true, false)
  assert.equal(citedChips.length, 3)
  assert.match(citedChips[0], /速查表/)

  const artChips = buildContextualFollowups('图表已生成', false, true)
  assert.equal(artChips.length, 3)
  assert.match(artChips[0], /管理群/)
})
