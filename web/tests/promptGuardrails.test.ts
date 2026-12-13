import test from 'node:test'
import assert from 'node:assert/strict'
import { ENTERPRISE_PROMPT_SNIPPETS, appendGuardrailSnippet } from '../src/lib/promptGuardrails.ts'

test('ENTERPRISE_PROMPT_SNIPPETS provides 5 unique non-empty SMB guardrail presets', () => {
  assert.equal(ENTERPRISE_PROMPT_SNIPPETS.length, 5)
  const ids = new Set(ENTERPRISE_PROMPT_SNIPPETS.map((s) => s.id))
  assert.equal(ids.size, 5)
  for (const s of ENTERPRISE_PROMPT_SNIPPETS) {
    assert.ok(s.label.length >= 4)
    assert.ok(s.snippet.length >= 20)
  }
})

test('appendGuardrailSnippet appends with clean blank-line separator and prevents duplicates', () => {
  const snip = ENTERPRISE_PROMPT_SNIPPETS[0].snippet
  const first = appendGuardrailSnippet('你是财务助手。', snip)
  assert.equal(first.added, true)
  assert.equal(first.text, `你是财务助手。\n\n${snip}`)

  const second = appendGuardrailSnippet(first.text, snip)
  assert.equal(second.added, false)
  assert.equal(second.text, first.text)
})

test('appendGuardrailSnippet handles empty base prompt cleanly', () => {
  const snip = ENTERPRISE_PROMPT_SNIPPETS[4].snippet
  const res = appendGuardrailSnippet('   ', snip)
  assert.equal(res.added, true)
  assert.equal(res.text, snip)
})
