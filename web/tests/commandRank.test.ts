import test from 'node:test'
import assert from 'node:assert/strict'
import { rankCommandItems, scoreCommandMatch } from '../src/lib/commandRank.ts'

test('scoreCommandMatch prioritizes exact > prefix > substring > hint match', () => {
  const exact = scoreCommandMatch({ id: '1', group: '设置', label: '品牌定制', hint: '外观' }, '品牌定制')
  const prefix = scoreCommandMatch({ id: '2', group: '设置', label: '品牌定制与外观', hint: '外观' }, '品牌定制')
  const sub = scoreCommandMatch({ id: '3', group: '设置', label: '企业品牌定制', hint: '外观' }, '品牌定制')
  const hint = scoreCommandMatch({ id: '4', group: '设置', label: '常规设置', hint: '企业品牌定制与主色调' }, '品牌定制')
  const miss = scoreCommandMatch({ id: '5', group: '设置', label: '模型管理', hint: '配置 API' }, '品牌定制')

  assert.ok(exact > prefix && prefix > sub && sub > hint && hint > 0)
  assert.equal(miss, 0)
})

test('rankCommandItems supports multi-keyword AND search across label and hint', () => {
  const items = [
    { id: 'a', group: '系统设置', label: '成员与部门', hint: '批量调岗与部门额度水位' },
    { id: 'b', group: '系统设置', label: '安全合规', hint: '近 7 日安全风控雷达与审计' },
    { id: 'c', group: '系统设置', label: '办公群接入', hint: '飞书钉钉免公网长连接启停' },
  ]
  const res = rankCommandItems(items, '飞书 长连接')
  assert.equal(res.length, 1)
  assert.equal(res[0].id, 'c')
})

test('rankCommandItems preserves original order when query is blank', () => {
  const items = [
    { id: '1', group: 'g', label: 'B', hint: '' },
    { id: '2', group: 'g', label: 'A', hint: '' },
  ]
  const res = rankCommandItems(items, '   ')
  assert.deepEqual(res.map((x) => x.id), ['1', '2'])
})

test('localized command labels match while original search terms still work', () => {
  const item = { id: 'nav-auto', label: 'Automations', hint: 'Schedules', group: 'Actions', aliases: '定时任务 调度' }
  assert.equal(scoreCommandMatch(item, 'automations'), 100)
  assert.ok(scoreCommandMatch(item, '定时任务') > 0)
  assert.ok(scoreCommandMatch(item, '调度 schedules') > 0)
})
