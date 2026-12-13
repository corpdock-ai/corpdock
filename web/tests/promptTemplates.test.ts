import test from 'node:test'
import assert from 'node:assert/strict'
import { OFFICE_PROMPT_CATEGORIES, OFFICE_PROMPT_TEMPLATES } from '../src/lib/promptTemplates.ts'

test('office prompt templates cover all SMB department categories with unique IDs', () => {
  assert.ok(OFFICE_PROMPT_TEMPLATES.length >= 12)
  const ids = new Set<string>()
  const cats = new Set<string>()
  for (const tpl of OFFICE_PROMPT_TEMPLATES) {
    assert.ok(tpl.id && !ids.has(tpl.id), `duplicate or empty id: ${tpl.id}`)
    ids.add(tpl.id)
    assert.ok(tpl.title.length >= 4, `title too short: ${tpl.id}`)
    assert.ok(tpl.prompt.length >= 20, `prompt too short: ${tpl.id}`)
    cats.add(tpl.category)
  }
  for (const cat of OFFICE_PROMPT_CATEGORIES) {
    if (cat === '全部') continue
    assert.ok(cats.has(cat), `missing templates for category: ${cat}`)
  }
})
