export interface SessionContextStatsData {
  session_id: string
  model_id: string
  model_name: string
  system_tokens: number
  skills_tokens: number
  compacted_summary_tokens: number
  history_tokens: number
  tool_results_tokens: number
  total_tokens: number
  max_context_tokens: number
  usage_pct: number
  compaction_threshold_pct: number
  keep_recent_turns: number
  compaction_count: number
  uncompacted_turns: number
  latest_summary: string
  trusted_tools: string[]
  max_iterations: number
  approval_policy: string
  enable_loop_guard: boolean
  status: 'healthy' | 'warning' | 'critical' | string
}

export interface ContextSegment {
  key: string
  label: string
  tokens: number
  pct: number
  color: string
}

export function formatTokenCount(n: number): string {
  const v = Math.max(0, Math.round(Number(n) || 0))
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (v >= 10_000) return `${Math.round(v / 1000)}K`
  if (v >= 1_000) return `${(v / 1000).toFixed(1)}K`
  return String(v)
}

export function classifyContextHealth(usagePct: number, thresholdPct = 75): {
  tone: 'emerald' | 'amber' | 'rose'
  label: string
  shouldSuggestCompact: boolean
} {
  const u = Math.max(0, Math.min(100, Math.round(usagePct || 0)))
  const th = Math.max(50, Math.min(95, Math.round(thresholdPct || 75)))
  if (u >= th) {
    return { tone: 'rose', label: '接近上限 · 建议压缩', shouldSuggestCompact: true }
  }
  if (u >= Math.max(50, th - 20)) {
    return { tone: 'amber', label: '使用中位', shouldSuggestCompact: true }
  }
  return { tone: 'emerald', label: '充裕', shouldSuggestCompact: false }
}

export function computeContextSegments(stats: Pick<
  SessionContextStatsData,
  'system_tokens' | 'skills_tokens' | 'compacted_summary_tokens' | 'history_tokens' | 'tool_results_tokens' | 'max_context_tokens'
>): ContextSegment[] {
  const maxCtx = Math.max(1, Number(stats.max_context_tokens) || 128000)
  const raw = [
    { key: 'system', label: '系统提示与技能', tokens: Math.max(0, (stats.system_tokens || 0) + (stats.skills_tokens || 0)), color: '#0D9468' },
    { key: 'summary', label: '已压缩记忆', tokens: Math.max(0, stats.compacted_summary_tokens || 0), color: '#6366F1' },
    { key: 'history', label: '近期对话', tokens: Math.max(0, stats.history_tokens || 0), color: '#0EA5E9' },
    { key: 'tools', label: '工具输出', tokens: Math.max(0, stats.tool_results_tokens || 0), color: '#F59E0B' },
  ]
  let usedPct = 0
  return raw.map((item) => {
    const pct = Math.min(100 - usedPct, Math.round((item.tokens / maxCtx) * 1000) / 10)
    usedPct += pct
    return { ...item, pct }
  })
}

export function parseSlashCompactCommand(raw: string): { isCompact: boolean; focus: string } {
  const s = (raw || '').trim()
  if (!/^\/compact(?:\s|$)/i.test(s)) {
    return { isCompact: false, focus: '' }
  }
  const focus = s.replace(/^\/compact\s*/i, '').trim()
  return { isCompact: true, focus }
}

export function formatApprovalKindMeta(kind?: string, skillName?: string): {
  badge: string
  title: string
  tone: 'amber' | 'indigo' | 'rose'
} {
  if (kind === 'skill') {
    return {
      badge: skillName ? `技能 · ${skillName}` : '企业技能确认',
      title: '技能执行前人工确认',
      tone: 'indigo',
    }
  }
  if (kind === 'builtin_tool') {
    return {
      badge: '写入操作确认',
      title: '变更操作前人工确认',
      tone: 'amber',
    }
  }
  return {
    badge: '外部系统审批',
    title: '高危外部操作审批 (HITL)',
    tone: 'rose',
  }
}

export const MAX_ITERATION_PRESETS = [
  { value: 6, label: '快速 6 轮', desc: '制度问答与轻量检索' },
  { value: 12, label: '标准 12 轮', desc: '日常多步分析与出表' },
  { value: 20, label: '深度 20 轮', desc: '复杂脚本与跨库调研' },
  { value: 30, label: '攻坚 30 轮', desc: '长周期多文件交付' },
] as const

export const APPROVAL_POLICY_PRESETS = [
  {
    id: 'auto_safe',
    label: '智能安全（推荐）',
    desc: '只读与常规沙箱自动放行；高危 MCP 写入、标记需确认的技能与指定工具弹出人工确认卡。',
  },
  {
    id: 'confirm_writes',
    label: '写入全确认（类 Claude Code）',
    desc: '所有沙箱脚本执行、文件写入、团队文档修改前均暂停并弹出交互确认卡，支持「本会话免确认」。',
  },
  {
    id: 'auto_all',
    label: '高效全自动',
    desc: '内置工具默认自动执行不打断（仍受企业高危 MCP 审批与部门权限硬隔离约束）。',
  },
] as const

export const MUTATING_TOOL_OPTIONS = [
  { id: 'sandbox_bash', label: '沙箱执行脚本', desc: '运行 Python / Bash 命令' },
  { id: 'sandbox_write_file', label: '沙箱创建文件', desc: '写入新脚本或报告' },
  { id: 'sandbox_edit_file', label: '沙箱修改文件', desc: '局部编辑已有文件' },
  { id: 'wiki_write_page', label: '写入团队文档', desc: '新建或覆盖 Wiki 页面' },
  { id: 'wiki_replace_text', label: '修改团队文档', desc: '局部修订 Wiki 正文' },
  { id: 'wiki_rename_page', label: '重命名文档', desc: '修改标题与双向链接' },
  { id: 'memory_save', label: '保存长期记忆', desc: '写入个人偏好记忆' },
] as const
