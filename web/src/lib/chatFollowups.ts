export interface CitationRef {
  title?: string
  heading?: string
}

/**
 * Formats an assistant answer with clean enterprise source attribution so employees
 * can paste authoritative answers directly into Feishu / DingTalk / WeCom chats or emails.
 */
export function formatAnswerWithAttribution(content: string, citations?: CitationRef[]): string {
  const base = (content || '').trim()
  if (!base) return ''
  const titles = Array.from(
    new Set(
      (citations || [])
        .map((c) => (c?.title || '').trim())
        .filter(Boolean),
    ),
  )
  if (titles.length === 0) {
    return `${base}\n\n—— 由企坞 CorpDock 智能助手整理`
  }
  const refs = titles.slice(0, 4).map((t) => `《${t}》`).join('、')
  return `${base}\n\n—— 来源：企坞 CorpDock · 参考制度 ${refs}`
}

/**
 * Deterministically builds 3 concise, context-aware SMB follow-up prompts (zero extra LLM tokens).
 */
export function buildContextualFollowups(
  content: string,
  hasCitations: boolean,
  hasArtifacts: boolean,
): string[] {
  const txt = content || ''
  if (hasArtifacts) {
    return [
      '提炼 3 条可直接发管理群的核心结论',
      '帮我排查数据里的异常波动项并解释原因',
      '把上述分析整理成一页周报摘要',
    ]
  }
  if (hasCitations) {
    return [
      '整理成一页审批与执行速查表',
      '帮我起草一封发给同事/主管的说明邮件',
      '这条制度还有哪些容易踩坑的边界条件？',
    ]
  }
  if (txt.includes('|') || txt.includes('元') || txt.includes('%')) {
    return [
      '按优先级列出接下来 3 步行动清单',
      '精简成可直接发办公群的简短汇报版',
      '针对其中的风险点给出应对预案',
    ]
  }
  return [
    '精简成 3 条要点方便发群汇报',
    '补充具体执行步骤与责任人建议',
    '帮我转写成正式通知/邮件文案',
  ]
}
