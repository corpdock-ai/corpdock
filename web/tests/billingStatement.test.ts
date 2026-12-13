import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBillingStatementHTML } from '../src/lib/billingStatement.ts'

test('buildBillingStatementHTML renders KPIs, department budgets, and model cost table', () => {
  const html = buildBillingStatementHTML(
    {
      wallet: { balance_credits: 9900.5, credits_per_usd: 1000, low_balance_alert: 500 } as any,
      totals: { total_tokens: 150000, prompt_tokens: 120000, completion_tokens: 30000, cost_usd: 0.25, credits_consumed: 250 } as any,
      by_department: [
        { department_id: 'd1', department_name: '销售与增长部', member_count: 5, monthly_budget_usd: 100, used_budget_usd: 25, total_tokens: 150000, credits_used: 250 } as any,
      ],
      by_model: [
        { model_id: 'deepseek-v4.1-flash', calls: 12, prompt_tokens: 120000, completion_tokens: 30000, cost_usd: 0.25, credits_used: 250 } as any,
      ],
      by_user: [],
      daily_trend: [],
    } as any,
    '2026-12-13',
  )
  assert.match(html, /<!doctype html>/)
  assert.match(html, /对账日期：2026-12-13/)
  assert.match(html, /销售与增长部/)
  assert.match(html, /25%/)
  assert.match(html, /deepseek-v4\.1-flash/)
  assert.match(html, /250\.00 积分/)
  assert.match(html, /25,000 \/ 100,000 积分/)
  assert.doesNotMatch(html, /¥|\$/)
})

test('buildBillingStatementHTML escapes malicious department/model names cleanly', () => {
  const html = buildBillingStatementHTML(
    {
      wallet: { balance_credits: 100, credits_per_usd: 1000, low_balance_alert: 50 } as any,
      totals: { total_tokens: 0, prompt_tokens: 0, completion_tokens: 0, cost_usd: 0, credits_consumed: 0 } as any,
      by_department: [
        { department_id: 'x', department_name: '<img src=x onerror=alert(1)>', member_count: 1, monthly_budget_usd: 0, used_budget_usd: 0, total_tokens: 0, credits_used: 0 } as any,
      ],
      by_model: [],
      by_user: [],
      daily_trend: [],
    } as any,
    '2026-12-13',
  )
  assert.doesNotMatch(html, /<img src=x/)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
})

test('buildBillingStatementHTML handles empty tables with clean Chinese fallbacks', () => {
  const html = buildBillingStatementHTML(
    {
      wallet: { balance_credits: 0, credits_per_usd: 1000, low_balance_alert: 500 } as any,
      totals: { total_tokens: 0, prompt_tokens: 0, completion_tokens: 0, cost_usd: 0, credits_consumed: 0 } as any,
      by_department: [],
      by_model: [],
      by_user: [],
      daily_trend: [],
    } as any,
  )
  assert.match(html, /暂无部门消费明细/)
  assert.match(html, /暂无模型调用记录/)
})
