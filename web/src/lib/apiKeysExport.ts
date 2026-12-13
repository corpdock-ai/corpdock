export interface APIKeyLedgerRow {
  id: string
  name: string
  key_prefix: string
  user_display_name: string
  department_name: string
  user_status: string
  agent_id?: string
  agent_name?: string
  rate_limit_rpm: number
  usage_count: number
  last_used_at?: string | null
  expires_at?: string | null
  revoked: boolean
  created_at: string
}

function csvSafeCell(v: unknown): string {
  let s = String(v ?? '').replace(/\r?\n/g, ' ')
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`
  }
  if (s.includes(',') || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export function resolveAPIKeyStatusLabel(k: APIKeyLedgerRow, nowMs = Date.now()): string {
  if (k.revoked) return '已吊销'
  if (k.user_status === 'disabled') return '员工已停权'
  if (k.expires_at && new Date(k.expires_at).getTime() < nowMs) return '已过期'
  return '生效中'
}

export function buildAPIKeysLedgerCSV(rows: APIKeyLedgerRow[], nowMs = Date.now()): string {
  const headers = [
    '密钥名称',
    '密钥前缀(脱敏)',
    '绑定员工',
    '所属部门',
    '路由智能体',
    '限流(RPM)',
    '累计调用次数',
    '当前状态',
    '过期时间',
    '最近调用时间',
    '创建时间',
  ]
  const lines = [headers.join(',')]
  for (const k of rows) {
    lines.push(
      [
        k.name,
        k.key_prefix,
        k.user_display_name,
        k.department_name,
        k.agent_id ? k.agent_name || k.agent_id : '全部允许的智能体',
        k.rate_limit_rpm,
        k.usage_count,
        resolveAPIKeyStatusLabel(k, nowMs),
        k.expires_at || '永不过期',
        k.last_used_at || '-',
        k.created_at,
      ]
        .map(csvSafeCell)
        .join(','),
    )
  }
  return '\uFEFF' + lines.join('\n')
}
