import test from 'node:test'
import assert from 'node:assert/strict'
import {
  beginSandboxListing,
  clearSandboxListing,
  completeSandboxListing,
  emptySandboxListing,
  visibleSandboxListing,
} from '../src/lib/sandboxListing.ts'
import { newClientSessionId, chatDraftKey } from '../src/lib/clientSession.ts'

const file = (name: string) => ({ path: name, name, group: 'outputs', size_bytes: 1, modified_at: '' })

test('late sandbox response cannot replace a different session or newer refresh', () => {
  let state = beginSandboxListing(emptySandboxListing(), 'A', 1)
  state = beginSandboxListing(state, 'B', 2)
  state = completeSandboxListing(state, 'B', 2, { files: [file('B')], total_count: 205, total_bytes: 205 })
  assert.equal(state.totalCount, 205)
  assert.deepEqual(state.files.map((item) => item.name), ['B'])
  assert.equal(completeSandboxListing(state, 'A', 1, { files: [file('A')] }), state)
  assert.equal(visibleSandboxListing(state, 'A').files.length, 0)
  const refresh = beginSandboxListing(state, 'B', 3)
  assert.equal(completeSandboxListing(refresh, 'B', 2), refresh)
})

test('cleaning one session cannot clear another list or resurrect an old response', () => {
  let state = beginSandboxListing(emptySandboxListing(), 'B', 1)
  assert.equal(clearSandboxListing(state, 'A'), state)
  state = clearSandboxListing(state, 'B')
  state = completeSandboxListing(state, 'B', 1, { files: [file('stale')] })
  assert.deepEqual(state.files, [])
})

test('browser session identifiers use independent random values instead of timestamps', () => {
  const ids = Array.from({ length: 100 }, () => newClientSessionId())
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.every((id) => /^sess-[0-9a-f]{32}$/.test(id)))
})

test('draft storage keys isolate users, sessions and compact agent previews', () => {
  const keys = [
    chatDraftKey('finance', false),
    chatDraftKey('sales', false),
    chatDraftKey('finance', false, 'session-a'),
    chatDraftKey('finance', false, 'session-b'),
    chatDraftKey('finance', true, 'session-a', 'agent-a'),
    chatDraftKey('finance', true, 'session-a', 'agent-b'),
  ]
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(chatDraftKey('finance', false, 'session-a', 'agent-b'), keys[2])
  assert.equal(chatDraftKey('', false), '')
})
