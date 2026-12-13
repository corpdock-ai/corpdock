import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOrgRosterCSV } from '../src/lib/orgRosterExport.ts'

test('buildOrgRosterCSV emits UTF-8 BOM, headers, role labels, and quota utilization', () => {
  const csv = buildOrgRosterCSV([
    {
      display_name: '陈明',
      username: 'chenming',
      email: 'chenming@corpdock.ai',
      department_name: '销售一部',
      role: 'dept_admin',
      status: 'active',
      monthly_budget_usd: 50,
      month_spent_usd: 12.5,
      feishu_open_id: 'ou_123',
      dingtalk_user_id: 'dt_456',
      wecom_user_id: 'wc_789',
    },
  ])
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes('姓名,用户名,邮箱,所属部门,企业角色,账号状态,月度额度(积分),本月已用(积分),额度使用率(%)'))
  assert.ok(csv.includes('陈明,chenming,chenming@corpdock.ai,销售一部,部门主管,正常在职,50000,12500.00,25.0,ou_123,dt_456,wc_789'))
})

test('buildOrgRosterCSV neutralizes Excel formula injection in user fields', () => {
  const csv = buildOrgRosterCSV([
    {
      display_name: '=CMD("calc")',
      username: '+malicious',
      email: '@evil.com',
      department_name: '财务部',
      role: 'member',
      status: 'disabled',
      monthly_budget_usd: 0,
      month_spent_usd: 0,
    },
  ])
  assert.ok(csv.includes(`"'=CMD(""calc"")"`))
  assert.ok(csv.includes("'+malicious"))
  assert.ok(csv.includes("'@evil.com"))
  assert.ok(csv.includes('已离职停权'))
})

test('buildOrgRosterCSV handles empty user list cleanly', () => {
  const csv = buildOrgRosterCSV([])
  assert.ok(csv.startsWith('\uFEFF姓名,'))
  assert.equal(csv.trim().split('\r\n').length, 1)
})
