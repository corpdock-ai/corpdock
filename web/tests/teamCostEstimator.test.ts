import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateSMBMonthlyCost } from '../src/lib/teamCostEstimator.ts'

test('estimateSMBMonthlyCost calculates accurate 50-person DeepSeek vs 198 CNY SaaS savings', () => {
  const res = estimateSMBMonthlyCost({
    headcount: 50,
    dailyQueriesPerUser: 15,
    inputPricePerMUSD: 0.14,
    outputPricePerMUSD: 0.28,
  })
  assert.equal(res.monthlyQueries, 50 * 15 * 22)
  assert.equal(res.saasMonthlyCNY, 9900)
  assert.ok(res.monthlyApiCNY > 0 && res.monthlyApiCNY < 500)
  assert.ok(res.savingsPct >= 95)
  assert.equal(res.savedAnnualCNY, Math.round(res.savedMonthlyCNY * 12 * 100) / 100)
})

test('estimateSMBMonthlyCost handles zero-cost local Ollama models cleanly', () => {
  const res = estimateSMBMonthlyCost({
    headcount: 30,
    dailyQueriesPerUser: 20,
    inputPricePerMUSD: 0,
    outputPricePerMUSD: 0,
  })
  assert.equal(res.monthlyApiUSD, 0)
  assert.equal(res.monthlyApiCNY, 0)
  assert.equal(res.savedMonthlyCNY, 30 * 198)
})

test('estimateSMBMonthlyCost clamps invalid negative inputs safely', () => {
  const res = estimateSMBMonthlyCost({
    headcount: -5,
    dailyQueriesPerUser: 0,
    inputPricePerMUSD: -1,
    outputPricePerMUSD: -2,
  })
  assert.equal(res.monthlyQueries, 22)
  assert.equal(res.monthlyApiUSD, 0)
})
