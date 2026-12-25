import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDisplayBlocks, toolResultFailed } from '../src/lib/chatBlocks.ts'
import type { AgentEvent } from '../src/lib/api'

const user = { type: 'user', content: 'test' } as const
const call = (id?: string, tool = 'kb_search'): AgentEvent => ({
  type: 'tool_call', content: tool, metadata: { call_id: id, args: '{}' },
})
const result = (content: string, id?: string, tool = 'kb_search'): AgentEvent => ({
  type: 'tool_result', content, metadata: { call_id: id, tool },
})
const tools = (events: AgentEvent[]) => buildDisplayBlocks(events).filter(b => b.kind === 'tool')

test('a new turn can reuse a call ID without filling in a previous interrupted call', () => {
  const turns = tools([user, call('x'), { type: 'error', content: 'offline' }, user, call('x'), result('new', 'x')])
  assert.deepEqual(turns.map(t => t.result), [undefined, 'new'])
  assert.equal(turns[0].interrupted, true)
})

test('preserve reversed parallel results and an empty completed output', () => {
  const turns = tools([user, call('a'), call('b'), result('second', 'b'), result('', 'a')])
  assert.deepEqual(turns.map(t => t.result), ['', 'second'])
})

test('an unnumbered result can only be attached to an unambiguous open call', () => {
  const turns = tools([call('a'), call('b'), result('uncertain'), result('B', 'b'), result('A', 'a')])
  assert.deepEqual(turns.map(t => t.result), ['A', 'B', 'uncertain'])
  assert.deepEqual(tools([call(), result('one')]).map(t => t.result), ['one'])
})

test('a failed follow-up with no answer cannot overwrite the previous trace or sequence', () => {
  const blocks = buildDisplayBlocks([user, { type: 'message', content: 'ok', seq: 2 },
    { type: 'done', seq: 3, metadata: { trace_id: 'first' } }, user,
    { type: 'error', content: 'unable to answer' }, { type: 'done', seq: 6, metadata: { trace_id: 'second' } }])
  const message = blocks.find(b => b.kind === 'message')
  assert.equal(message?.traceId, 'first')
  assert.equal(message?.seq, 3)
})

test('keep approval outcomes separate from a running tool with the same name', () => {
  const turns = tools([call('a'), { type: 'tool_result', content: 'failed', metadata: {
    approval_id: 'approved', tool: 'kb_search', execution_failed: true,
  } }, result('actual', 'a')])
  assert.deepEqual(turns.map(b => b.result), ['actual', 'failed'])
  assert.deepEqual(turns.map(toolResultFailed), [false, true])
})

test('a steering note stays in the same run and an ordinary prompt ends it', () => {
  const turns = tools([call('a'), { ...user, metadata: { steered: true } }, result('A', 'a'), call('b'), user, call('c')])
  assert.equal(turns[0].result, 'A')
  assert.equal(turns[1].interrupted, true)
  assert.equal(turns[2].interrupted, undefined)
})

test('closing without metadata clears pending calls and citations', () => {
  const blocks = buildDisplayBlocks([call('x'), { type: 'tool_result', content: 'excerpt',
    metadata: { call_id: 'z', citations: [{ index: 1, title: 'old' }] } },
    { type: 'done' }, { type: 'message', content: 'reply [1]' }])
  assert.equal(blocks.find(b => b.kind === 'tool')?.interrupted, true)
  assert.equal(blocks.find(b => b.kind === 'message')?.citations, undefined)
})

test('a result with an unknown ID never steals a pending call by tool name', () => {
  const turns = tools([call('a'), result('orphan', 'b'), result('actual', 'a')])
  assert.deepEqual(turns.map(b => b.result), ['actual', 'orphan'])
})

test('turn-local citations and trace IDs still attach when a reply exists', () => {
  const blocks = buildDisplayBlocks([user, call('a'), {
    type: 'tool_result', content: 'ok', metadata: { call_id: 'a', meta: { citations: [{ index: 1, title: 'report' }] } },
  }, { type: 'message', content: 'see [1]' }, { type: 'done', seq: 7, metadata: { trace_id: 'correct' } }])
  const reply = blocks.find(b => b.kind === 'message')
  assert.equal(reply?.traceId, 'correct')
  assert.equal(reply?.citations?.[0].title, 'report')
  assert.equal(reply?.seq, 7)
})
