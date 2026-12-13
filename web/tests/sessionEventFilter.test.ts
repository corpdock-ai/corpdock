import test from 'node:test'
import assert from 'node:assert/strict'
import { filterSessionEventsByQuery } from '../src/lib/sessionEventFilter.ts'

const SAMPLE_EVENTS = [
  { type: 'user', content: '一线城市差旅住宿标准是多少？' },
  { type: 'tool_call', content: 'kb_search', metadata: { tool: 'kb_search' } },
  { type: 'message', content: '一线城市上限 550 元/晚，二线城市 400 元/晚。' },
  { type: 'user', content: '请帮我画一个 Q4 销售额柱状图' },
  { type: 'tool_call', content: 'sandbox_bash', metadata: { tool: 'sandbox_bash', filename: 'q4_sales.png' } },
  { type: 'message', content: '已生成 Q4 销售额柱状图并保存为 q4_sales.png。' },
]

test('filterSessionEventsByQuery returns full turn context when a turn matches', () => {
  const res = filterSessionEventsByQuery(SAMPLE_EVENTS, '550')
  assert.equal(res.totalTurns, 2)
  assert.equal(res.matchedTurns, 1)
  assert.equal(res.filtered.length, 3)
  assert.equal(res.filtered[0].type, 'user')
  assert.equal(res.filtered[2].type, 'message')
})

test('filterSessionEventsByQuery supports multi-token AND search across content and tool metadata', () => {
  const res = filterSessionEventsByQuery(SAMPLE_EVENTS, 'Q4 sandbox_bash')
  assert.equal(res.matchedTurns, 1)
  assert.equal(res.filtered.length, 3)
  assert.ok(res.filtered[0].content?.includes('柱状图'))
})

test('filterSessionEventsByQuery returns all events unmodified when query is blank', () => {
  const res = filterSessionEventsByQuery(SAMPLE_EVENTS, '   ')
  assert.equal(res.matchedTurns, 2)
  assert.equal(res.filtered.length, SAMPLE_EVENTS.length)
})
