import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_CREDITS_PER_USD,
  creditsToUsd,
  formatCredits,
  usdToCredits,
} from '../src/lib/credits.ts'

test('usdToCredits and creditsToUsd round-trip cleanly with default and custom rates', () => {
  assert.equal(DEFAULT_CREDITS_PER_USD, 1000)
  assert.equal(usdToCredits(30), 30000)
  assert.equal(usdToCredits(0.0125), 12.5)
  assert.equal(usdToCredits(10, 500), 5000)
  assert.equal(creditsToUsd(30000), 30)
  assert.equal(creditsToUsd(5000, 500), 10)
  assert.equal(creditsToUsd(-10), 0)
  assert.equal(usdToCredits(null), 0)
})

test('formatCredits renders readable enterprise credits across magnitudes', () => {
  assert.equal(formatCredits(0), '0')
  assert.equal(formatCredits(30000), '30,000')
  assert.equal(formatCredits(30000, { withUnit: true }), '30,000 积分')
  assert.equal(formatCredits(1250.5), '1,250.5')
  assert.equal(formatCredits(12.345), '12.35')
  assert.equal(formatCredits(0.156), '0.156')
  assert.equal(formatCredits(0.00042), '0.0004')
  assert.equal(formatCredits(12.3, { decimals: 2, withUnit: true }), '12.30 积分')
})
