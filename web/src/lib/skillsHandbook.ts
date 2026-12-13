export interface HandbookSkillInput {
  id: string
  slug: string
  name: string
  category?: string
  description?: string
  version?: string
  enabled?: boolean
  scan_status?: string
  allowed_dept_ids?: string[]
}

export function buildSkillsHandbookMarkdown(
  skills: HandbookSkillInput[],
  deptNameMap: Record<string, string> = {},
  companyName = '企坞 CorpDock',
): string {
  const active = (skills || []).filter((s) => s.enabled !== false && s.scan_status !== 'blocked')
  const grouped = new Map<string, HandbookSkillInput[]>()
  for (const sk of active) {
    const cat = (sk.category || '通用办公').trim() || '通用办公'
    if (!grouped.has(cat)) grouped.set(cat, [])
    grouped.get(cat)!.push(sk)
  }

  const lines: string[] = [
    `# ${companyName} · 企业 AI 技能使用手册`,
    '',
    `> 共收录 **${active.length}** 项已启用且通过安全扫描的企业技能。员工在工作台或飞书/钉钉/企微群中直接输入 \`/技能标识\` 即可一键调用。`,
    '',
  ]

  if (active.length === 0) {
    lines.push('_当前暂无已启用的企业技能，请先在「工具箱 → 技能」中启用或安装企业模板。_')
    return lines.join('\n')
  }

  for (const [cat, list] of grouped.entries()) {
    lines.push(`## ${cat}（${list.length} 项）`, '')
    lines.push('| 技能名称 | 快捷触发指令 | 适用部门 | 功能说明 |')
    lines.push('| --- | --- | --- | --- |')
    for (const sk of list) {
      const depts =
        !sk.allowed_dept_ids || sk.allowed_dept_ids.length === 0 || sk.allowed_dept_ids.includes('dept-root')
          ? '全员可用'
          : sk.allowed_dept_ids.map((id) => deptNameMap[id] || id).join(' / ')
      const desc = (sk.description || '企业标准业务技能包').replace(/\|/g, '｜').replace(/\s+/g, ' ').trim()
      const name = (sk.name || sk.slug).replace(/\|/g, '｜')
      lines.push(`| ${name} | \`/${sk.slug}\` | ${depts} | ${desc} |`)
    }
    lines.push('')
  }

  return lines.join('\n')
}
