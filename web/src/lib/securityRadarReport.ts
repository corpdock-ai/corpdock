export interface SecurityAnomalyBreakdownItem {
  action: string
  label: string
  count: number
  severity: string
}

export interface SecurityAnomalyRadarData {
  risk_level: string
  total_alerts: number
  breakdown: SecurityAnomalyBreakdownItem[]
}

const ACTION_ADVICE: Record<string, string> = {
  rbac_denied: '建议核查相关员工所属部门及知识库可见范围，排查是否存在误配或试探性越权。',
  dlp_redacted: '敏感词/密钥脱敏引擎已自动拦截外泄，建议在团队宣导避免直接粘贴明文生产密钥。',
  revoke_user_sessions: '存在强制踢下线记录，请确认对应账号密码已重置或离职交接已完成。',
  offboard_user: '存在员工离职停权交接记录，建议复核三端办公群权限与企业外链是否同步回收。',
  override_skill_risk: '存在高危技能特批放行记录，建议在「工具箱 → 技能」复检其脚本变更。',
  revoke_all_shares: '触发过全公司外链熔断，建议在安全中心确认对外分享策略是否需要收紧。',
}

export function buildSecurityRadarMarkdown(
  radar: SecurityAnomalyRadarData,
  companyName = '企坞 CorpDock',
  dateLabel = new Date().toISOString().slice(0, 10),
): string {
  const levelLabel =
    radar.risk_level === 'high'
      ? '🔴 高关注（建议立即核查）'
      : radar.risk_level === 'medium'
        ? '🟡 常规留痕（建议周度复核）'
        : '🟢 低风险稳态（运行健康）'

  const lines: string[] = [
    `# ${companyName} · 企业 AI 安全风控周报（近 7 日）`,
    '',
    `- **统计日期**：${dateLabel}`,
    `- **综合风险等级**：${levelLabel}`,
    `- **安全敏感事件总数**：${radar.total_alerts} 条`,
    '',
    '## 事件分类明细',
    '',
  ]

  const items = radar.breakdown || []
  if (items.length === 0) {
    lines.push('> 近 7 日未检测到高风险越权拦截、密钥脱敏触发或强制下线事件，企业 AI 工作台处于低风险稳态。')
  } else {
    lines.push('| 安全事件类型 | 动作标识 | 严重度 | 7日频次 | 治理建议 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const item of items) {
      const sevLabel = item.severity === 'high' ? '高风险' : item.severity === 'medium' ? '中风险' : '常规'
      const advice = ACTION_ADVICE[item.action] || '建议在「对话追踪与审计」中结合操作人与时间戳抽检复核。'
      lines.push(
        `| ${item.label.replace(/\|/g, '｜')} | \`${item.action}\` | ${sevLabel} | ${item.count} | ${advice} |`,
      )
    }
  }

  lines.push('', '---', '*本报告由企坞 CorpDock 企业安全风控雷达自动生成，可用于管理层周会与等保/内审留档。*')
  return lines.join('\n')
}
