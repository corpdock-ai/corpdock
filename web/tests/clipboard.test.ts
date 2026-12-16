import test from 'node:test'
import assert from 'node:assert/strict'
import { copyTextReliable } from '../src/lib/clipboard.ts'

test('copyTextReliable returns false on empty string', async () => {
  const ok = await copyTextReliable('')
  assert.equal(ok, false)
})

test('copyTextReliable uses navigator.clipboard when available', async () => {
  let written = ''
  const origNav = globalThis.navigator
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (t: string) => {
          written = t
        },
      },
    },
  })
  try {
    const ok = await copyTextReliable('corpdock-copy-ok')
    assert.equal(ok, true)
    assert.equal(written, 'corpdock-copy-ok')
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav })
  }
})
