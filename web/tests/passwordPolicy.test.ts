import test from 'node:test'
import assert from 'node:assert/strict'
import { generateStrongPassword, validatePasswordStrength } from '../src/lib/api.ts'

test('validatePasswordStrength enforces WeKnora 8-32 char letter+number policy', () => {
  assert.equal(validatePasswordStrength('').ok, false)
  assert.equal(validatePasswordStrength('Abc123').ok, false)
  assert.equal(validatePasswordStrength('onlyletters').ok, false)
  assert.equal(validatePasswordStrength('1234567890').ok, false)
  assert.equal(validatePasswordStrength('Corp 2026').ok, false)
  assert.equal(validatePasswordStrength('A'.repeat(30) + '123').ok, false)

  const medium = validatePasswordStrength('corpdock2026')
  assert.equal(medium.ok, true)
  assert.equal(medium.score, 2)

  const strong = validatePasswordStrength('CorpDock@2026')
  assert.equal(strong.ok, true)
  assert.equal(strong.score, 3)
})

test('generateStrongPassword always satisfies password policy', () => {
  for (let i = 0; i < 20; i++) {
    const pw = generateStrongPassword(12)
    assert.equal(pw.length, 12)
    assert.equal(validatePasswordStrength(pw).ok, true, `generated password failed policy: ${pw}`)
  }
})
