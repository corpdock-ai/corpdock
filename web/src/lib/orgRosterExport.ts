import { DEFAULT_CREDITS_PER_USD, usdToCredits } from './credits.ts'

export interface OrgRosterRow {
  display_name?: string
  username?: string
  email?: string
  department_name?: string
  role?: string
  status?: string
  monthly_budget_usd?: number
  used_budget_usd?: number
  month_spent_usd?: number
  feishu_open_id?: string
  dingtalk_user_id?: string
  wecom_user_id?: string
  im_bindings?: Array<{ platform: string; external_user_id: string }>
}

const ROLE_LABELS: Record<string, string> = {
  super_admin: '企业超管',
  dept_admin: '部门主管',
  member: '普通员工',
}

function escapeCSVCell(raw: string): string {
  const s = String(raw ?? '')
  const trimmed = s.replace(/^ +/, '')
  const neutralized =
    trimmed.length > 0 &&
    (trimmed[0] === '=' ||
      trimmed[0] === '+' ||
      trimmed[0] === '@' ||
      trimmed[0] === '\t' ||
      trimmed[0] === '\r' ||
      (trimmed[0] === '-' && !/^-\d+(\.\d+)?$/.test(trimmed)))
      ? `'${s}`
      : s
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`
  }
  return neutralized
}

/**
 * Build an Excel-ready UTF-8 BOM CSV of the enterprise employee roster, tri-IM bindings,
 * and monthly Credits quota utilization with OWASP CSV formula-injection neutralization.
 */
export function buildOrgRosterCSV(users: OrgRosterRow[], creditsPerUsd = DEFAULT_CREDITS_PER_USD): string {
  const header = [
    '姓名',
    '用户名',
    '邮箱',
    '所属部门',
    '企业角色',
    '账号状态',
    '月度额度(积分)',
    '本月已用(积分)',
    '额度使用率(%)',
    '飞书OpenID',
    '钉钉UserID',
    '企微UserID',
  ]
  const lines = [header.map(escapeCSVCell).join(',')]
  for (const u of users) {
    const budgetUsd = Number(u.monthly_budget_usd || 0)
    const spentUsd = Number(u.used_budget_usd ?? u.month_spent_usd ?? 0)
    const budgetCredits = usdToCredits(budgetUsd, creditsPerUsd)
    const spentCredits = usdToCredits(spentUsd, creditsPerUsd)
    const pct = budgetUsd > 0 ? ((spentUsd / budgetUsd) * 100).toFixed(1) : '0.0'
    const findBinding = (plat: string) =>
      (u.im_bindings || []).find((b) => b.platform === plat)?.external_user_id || ''
    const row = [
      u.display_name || '',
      u.username || '',
      u.email || '',
      u.department_name || '未分配部门',
      ROLE_LABELS[u.role || ''] || u.role || '普通员工',
      u.status === 'disabled' ? '已离职停权' : '正常在职',
      budgetCredits.toFixed(0),
      spentCredits.toFixed(2),
      pct,
      u.feishu_open_id || findBinding('feishu'),
      u.dingtalk_user_id || findBinding('dingtalk'),
      u.wecom_user_id || findBinding('wecom'),
    ]
    lines.push(row.map(escapeCSVCell).join(','))
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
