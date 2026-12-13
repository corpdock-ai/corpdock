import test from 'node:test'
import assert from 'node:assert/strict'
import { forecastMonthEndBilling } from '../src/lib/billingForecast.ts'

test('forecastMonthEndBilling extrapolates monthly burn rate and flags overspend departments', () => {
  const res = forecastMonthEndBilling(
    [
      { id: 'dept-sales', name: '销售部', budget_usd: 100, used_usd: 60 },
      { id: 'dept-fin', name: '财务部', budget_usd: 100, used_usd: 20 },
    ],
    15,
    30,
  )
  assert.equal(res.totalBudgetUsd, 200)
  assert.equal(res.totalUsedUsd, 80)
  assert.equal(res.projectedTotalUsd, 160)
  assert.equal(res.projectedPct, 80)
  assert.equal(res.atRiskDepts.length, 1)
  assert.equal(res.atRiskDepts[0].name, '销售部')
  assert.equal(res.atRiskDepts[0].projectedPct, 120)
})

test('forecastMonthEndBilling handles zero spend and empty departments safely', () => {
  const res = forecastMonthEndBilling([], 10, 31)
  assert.equal(res.projectedTotalUsd, 0)
  assert.equal(res.projectedPct, 0)
  assert.equal(res.atRiskDepts.length, 0)
})

test('forecastMonthEndBilling clamps out-of-range dayOfMonth safely', () => {
  const res = forecastMonthEndBilling([{ id: 'd1', name: '研发部', budget_usd: 50, used_usd: 45 }], 0, 30)
  assert.equal(res.dayOfMonth, 1)
  assert.ok(res.atRiskDepts.length === 1)
})
