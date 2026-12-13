import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAPIKeysLedgerCSV, resolveAPIKeyStatusLabel, type APIKeyLedgerRow } from '../src/lib/apiKeysExport.ts'

test('resolveAPIKeyStatusLabel distinguishes active, expired, disabled user, and revoked', () => {
  const now = Date.parse('2026-12-13T23:00:00Z')
  const base: APIKeyLedgerRow = {
    id: 'k1',
    name: 'ERP Sync',
    key_prefix: 'cd_sk_abcd****',
    user_display_name: 'Leo',
    department_name: '研发部',
    user_status: 'active',
    rate_limit_rpm: 60,
    usage_count: 12,
    expires_at: '2027-01-01T00:00:00Z',
    revoked: false,
    created_at: '2026-12-01T00:00:00Z',
  }
  assert.equal(resolveAPIKeyStatusLabel(base, now), '生效中')
  assert.equal(resolveAPIKeyStatusLabel({ ...base, expires_at: '2026-12-01T00:00:00Z' }, now), '已过期')
  assert.equal(resolveAPIKeyStatusLabel({ ...base, user_status: 'disabled' }, now), '员工已停权')
  assert.equal(resolveAPIKeyStatusLabel({ ...base, revoked: true }, now), '已吊销')
})

test('buildAPIKeysLedgerCSV emits UTF-8 BOM and neutralizes Excel formula injection', () => {
  const now = Date.parse('2026-12-13T23:00:00Z')
  const csv = buildAPIKeysLedgerCSV(
    [
      {
        id: 'k2',
        name: '=HYPERLINK("http://evil")',
        key_prefix: 'cd_sk_1234',
        user_display_name: '+Admin',
        department_name: '财务,部',
        user_status: 'active',
        agent_id: 'agent-1',
        agent_name: '制度助手',
        rate_limit_rpm: 120,
        usage_count: 99,
        expires_at: null,
        last_used_at: '2026-12-13T22:00:00Z',
        revoked: false,
        created_at: '2026-12-10T00:00:00Z',
      },
    ],
    now,
  )
  assert.ok(csv.startsWith('\uFEFF密钥名称,'))
  assert.match(csv, /'=HYPERLINK/)
  assert.match(csv, /'\+Admin/)
  assert.match(csv, /"财务,部"/)
  assert.match(csv, /永不过期/)
})

test('buildAPIKeysLedgerCSV handles empty list with clean header row only', () => {
  const csv = buildAPIKeysLedgerCSV([])
  const lines = csv.replace(/^\uFEFF/, '').split('\n')
  assert.equal(lines.length, 1)
  assert.match(lines[0], /密钥前缀\(脱敏\)/)
})
