export interface ReadinessPillar {
  key: string
  label: string
  score: number
  max: number
  status: 'ready' | 'attention' | string
  detail?: Record<string, any>
}

export interface ReadinessBriefResp {
  score: number
  grade: string
  pillars: ReadinessPillar[]
  recommendations: string[]
  generated_at?: string
}

export type ReadinessTargetSection =
  | 'org'
  | 'models'
  | 'vectorstore'
  | 'channels'
  | 'security'
  | 'traces_audit'

export function mapReadinessPillarToSection(key: string): ReadinessTargetSection {
  switch (key) {
    case 'identity_rbac':
      return 'org'
    case 'model_failover':
      return 'models'
    case 'knowledge_governance':
      return 'vectorstore'
    case 'tri_im_channels':
      return 'channels'
    case 'security_dlp':
      return 'security'
    case 'audit_observability':
      return 'traces_audit'
    default:
      return 'security'
  }
}

export function buildReadinessBriefMarkdown(brief: ReadinessBriefResp, version = '0.1.210'): string {
  const lines: string[] = [
    `# CorpDock（企坞）企业生产就绪度体检简报 (v${version})`,
    '',
    `- **综合评分**：${brief.score}/100（${brief.grade} 级）`,
    ...(brief.generated_at ? [`- **生成时间**：${brief.generated_at}`] : []),
    '',
    '## 六维评估明细',
    '',
    '| 评估维度 | 得分 | 状态 |',
    '| --- | --- | --- |',
  ]

  for (const p of brief.pillars || []) {
    const statusLabel = p.status === 'ready' ? '✅ 已就绪' : '⚠️ 待优化'
    lines.push(`| ${p.label} | ${p.score}/${p.max} | ${statusLabel} |`)
  }

  if (brief.recommendations && brief.recommendations.length > 0) {
    lines.push('', '## 优先优化建议', '')
    for (const rec of brief.recommendations) {
      lines.push(`- ${rec}`)
    }
  } else {
    lines.push('', '> 全部 6 项企业生产就绪指标均已达标，可直接投入全员日常办公。')
  }

  return lines.join('\n')
}
