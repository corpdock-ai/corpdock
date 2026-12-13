import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBillingForecastMarkdown, forecastMonthEndBilling } from '../src/lib/billingForecast.ts'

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

test('buildBillingForecastMarkdown lists at-risk departments with projected percentages', () => {
  const fc = forecastMonthEndBilling([{ id: 's1', name: '销售一部', budget_usd: 100, used_usd: 60 }], 15, 30)
  const md = buildBillingForecastMarkdown(fc, '2026-12-13')
  assert.ok(md.includes('# 企业 AI 月度积分预测简报（CorpDock 企坞）'))
  assert.ok(md.includes('高消耗预警部门（1 个）'))
  assert.ok(md.includes('销售一部'))
  assert.ok(md.includes('120%'))
})

test('buildBillingForecastMarkdown outputs clean healthy verdict when no departments are at risk', () => {
  const fc = forecastMonthEndBilling([{ id: 'f1', name: '财务部', budget_usd: 200, used_usd: 20 }], 15, 30)
  const md = buildBillingForecastMarkdown(fc, '2026-12-13')
  assert.ok(md.includes('安全水位以内'))
  assert.ok(!md.includes('高消耗预警部门'))
})

test('buildBillingForecastMarkdown renders unified credits without currency symbols', () => {
  const fc = forecastMonthEndBilling([{ id: 'r1', name: '研发部', budget_usd: 100, used_usd: 10 }], 15, 30)
  const md = buildBillingForecastMarkdown(fc, '2026-12-13')
  assert.ok(md.includes('20,000 积分'))
  assert.ok(md.includes('100,000 积分'))
  assert.doesNotMatch(md, /¥|\$/)
})
