export interface DLPPresetPack {
  id: string
  label: string
  description: string
  terms: string[]
}

export const ENTERPRISE_DLP_PRESET_PACKS: DLPPresetPack[] = [
  {
    id: 'finance',
    label: '财务与报价防泄密',
    description: '保护核心底价、未公开财报、银行对公账户与毛利明细',
    terms: ['核心客户底价', '未公开财报', '对公回款账号', '真实毛利率', '渠道返点底表'],
  },
  {
    id: 'hr',
    label: '人事与薪资合规',
    description: '保护高管薪酬、绩效定级、股权激励与拟裁员名单',
    terms: ['高管薪资明细', '期权授予清单', '年度调薪底稿', '绩效末位名单', '核心骨干离职评估'],
  },
  {
    id: 'rd',
    label: '研发与架构机密',
    description: '保护生产库密码、私有源码代号、堡垒机内网凭证',
    terms: ['生产库主密码', '堡垒机根密钥', '未发布架构白皮书', '核心算法权重参数'],
  },
]

/**
 * Merge new DLP confidential terms into existing list while trimming blanks and deduplicating.
 */
export function mergeDLPTerms(existing: string[], additions: string[]): { next: string[]; addedCount: number } {
  const seen = new Set<string>()
  const next: string[] = []
  for (const t of existing) {
    const clean = String(t || '').trim()
    if (clean.length >= 2 && !seen.has(clean)) {
      seen.add(clean)
      next.push(clean)
    }
  }
  let addedCount = 0
  for (const t of additions) {
    const clean = String(t || '').trim()
    if (clean.length >= 2 && !seen.has(clean)) {
      seen.add(clean)
      next.push(clean)
      addedCount++
    }
  }
  return { next, addedCount }
}
