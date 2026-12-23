import { strict as assert } from 'node:assert'
import test from 'node:test'
import { trackNotifications } from '../src/lib/notificationTracker.ts'

const job = { id: 'job-1', kind: 'job', level: 'success' }
const doc = { id: 'doc-1', kind: 'document', level: 'warning' }
const tracker = () => ({ user: 'qa', seen: new Set<string>(), unread: new Set<string>(), feedReady: false, jobsReady: false })

test('recovering a missing first snapshot does not replay historical tasks or hide new messages', () => {
  const state = tracker()
  assert.deepEqual(trackNotifications(state, [], true, false).fresh, [])
  assert.deepEqual(trackNotifications(state, [doc], true, false).fresh, [doc])
  assert.deepEqual(trackNotifications(state, [doc, job], true, true).fresh, [])
  assert.deepEqual([...state.unread], ['doc-1:warning'])
  const done = { ...doc, level: 'success' }
  assert.deepEqual(trackNotifications(state, [done, job], true, true).fresh, [done])
  assert.deepEqual([...state.unread], ['doc-1:success'])
})

test('partial snapshots preserve unread events until they can be displayed again', () => {
  const state = tracker()
  trackNotifications(state, [], true, true)
  trackNotifications(state, [job, doc], true, true)
  const { visible } = trackNotifications(state, [job], false, true)
  for (const id of visible) state.unread.delete(id)
  assert.deepEqual([...state.unread], ['doc-1:warning'])
  assert.deepEqual(trackNotifications(state, [job, doc], true, true).fresh, [])
  trackNotifications(state, [job], true, true)
  assert.equal(state.unread.size, 0)
})
