import test from 'node:test'
import assert from 'node:assert/strict'
import { SessionHistory, ReplyBuffer } from '../src/lib/chatSession.ts'

for (const fail of [false, true]) {
  test('late history ' + (fail ? 'error' : 'response') + ' cannot replace the new session', async () => {
    const history = new SessionHistory()
    const seen: string[][] = []
    const old = Promise.withResolvers<string[]>()
    let signal!: AbortSignal
    const first = history.load(s => { signal = s; return old.promise }, items => seen.push(items))
    await history.load(async () => ['B'], items => seen.push(items))
    assert.ok(signal.aborted)
    if (fail) old.reject(new Error('offline'))
    else old.resolve(['A'])
    await first
    assert.deepEqual(seen, [['B']])
  })
}

test('new chat or unmount discards pending history', async () => {
  const history = new SessionHistory()
  const first = history.load(async () => ['A'], () => assert.fail('unexpected write'))
  history.cancel()
  await first
})

test('stop handler registered before the first token retains the whole reply once', () => {
  const reply = new ReplyBuffer()
  const stop = () => reply.drain()
  reply.append('你')
  reply.append('好')
  assert.equal(stop(), '你好')
  assert.equal(stop(), '')
  assert.equal(reply.append('next'), 'next')
})
