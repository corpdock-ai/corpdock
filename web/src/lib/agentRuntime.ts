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
  compaction_saved_tokens?: number
  kv_cache_hit_tokens?: number
  kv_cache_hit_pct?: number
  uncompacted_turns: number
  latest_summary: string
  pinned_instructions?: string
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
    label: '写入全确认（严格受控）',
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

export function formatDurationMs(ms?: number): string {
  const v = Number(ms || 0)
  if (!Number.isFinite(v) || v <= 0) return ''
  if (v < 1000) return `${Math.round(v)}ms`
  if (v < 60_000) return `${(v / 1000).toFixed(1)}s`
  const mins = Math.floor(v / 60_000)
  const secs = Math.round((v % 60_000) / 1000)
  return `${mins}m${secs}s`
}

export function summarizeToolArgs(tool: string, rawArgs: string): string {
  if (!rawArgs) return ''
  let obj: Record<string, any> | null = null
  try {
    const parsed = JSON.parse(rawArgs)
    if (parsed && typeof parsed === 'object') obj = parsed
  } catch {
    return ''
  }
  if (!obj) return ''

  const clip = (val: unknown, maxLen = 48): string => {
    const s = String(val ?? '').replace(/\s+/g, ' ').trim()
    if (!s) return ''
    return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s
  }

  switch (tool) {
    case 'kb_search':
    case 'kb_graph_query':
    case 'kb_grep_chunks':
    case 'web_search':
    case 'wiki_search':
    case 'memory_search':
    case 'search_conversations':
    case 'sandbox_code_search':
      return clip(obj.query || obj.pattern || obj.keyword || obj.q)
    case 'web_fetch':
    case 'browser_browse':
      return clip(obj.url, 52)
    case 'sandbox_bash':
    case 'sandbox_exec': {
      const cmd = String(obj.command || obj.cmd || '').trim()
      const firstLine = cmd.split('\n').find((l) => l.trim() && !l.trim().startsWith('#')) || cmd
      return clip(firstLine, 54)
    }
    case 'sandbox_write_file':
    case 'sandbox_read_file':
    case 'sandbox_edit_file':
    case 'read_artifact':
    case 'read_chat_attachment':
      return clip(obj.path || obj.filename || obj.query || obj.file_path, 50)
    case 'skill_read_file':
    case 'skill_read':
    case 'skill_run_script': {
      const slug = clip(obj.slug || obj.skill_slug, 26)
      const p = clip(obj.path || obj.script_path, 28)
      return [slug, p].filter(Boolean).join(' / ')
    }
    case 'wiki_read_page':
    case 'wiki_write_page':
    case 'wiki_replace_text':
    case 'wiki_rename_page':
      return clip(obj.title || obj.new_title || obj.page_id, 44)
    case 'database_query':
    case 'data_analysis':
      return clip(obj.sql || obj.query || obj.filename, 50)
    case 'kb_read_doc':
      return clip(obj.filename || obj.doc_id, 44)
    case 'todo_write': {
      const todos = Array.isArray(obj.todos) ? obj.todos : []
      return todos.length > 0 ? `${todos.length} 项计划` : ''
    }
    case 'delegate_subagent': {
      const role = clip(obj.role, 24)
      const task = clip(obj.task, 34)
      return [role, task].filter(Boolean).join(' · ')
    }
    default: {
      for (const k of ['query', 'path', 'filename', 'title', 'url', 'command', 'name', 'slug']) {
        if (typeof obj[k] === 'string' && obj[k].trim()) {
          return clip(obj[k], 46)
        }
      }
      return ''
    }
  }
}

export function parseSlashMaxCommand(raw: string): { isMax: boolean; maxSteps: number; rest: string } {
  const s = (raw || '').trim()
  const m = s.match(/^\/max\s+(\d{1,2})(?:\s+([\s\S]*))?$/i)
  if (!m) return { isMax: false, maxSteps: 0, rest: '' }
  const n = Math.max(2, Math.min(30, parseInt(m[1], 10) || 12))
  return { isMax: true, maxSteps: n, rest: (m[2] || '').trim() }
}

export function parseSlashPinCommand(raw: string): { isPin: boolean; clear: boolean; rule: string } {
  const s = (raw || '').trim()
  if (!/^\/pin(?:\s|$)/i.test(s)) {
    return { isPin: false, clear: false, rule: '' }
  }
  const rest = s.replace(/^\/pin\s*/i, '').trim()
  if (!rest || /^clear$/i.test(rest) || rest === '清空') {
    return { isPin: true, clear: true, rule: '' }
  }
  return { isPin: true, clear: false, rule: rest }
}

export interface ParsedTodoItem {
  title: string
  status: 'pending' | 'in_progress' | 'completed'
}

export function extractLatestTodoPlan(
  blocks: Array<{ kind: string; tool?: string; args?: string }>,
): { items: ParsedTodoItem[]; doneCount: number; currentTask: string } | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i]
    if (b.kind !== 'tool' || b.tool !== 'todo_write' || !b.args) continue
    try {
      const parsed = JSON.parse(b.args)
      let rawTodos = parsed?.todos
      if (typeof rawTodos === 'string') rawTodos = JSON.parse(rawTodos)
      if (!Array.isArray(rawTodos) || rawTodos.length === 0) continue
      const items: ParsedTodoItem[] = rawTodos
        .map((t: any, idx: number) => {
          const st = String(t?.status || 'pending').toLowerCase()
          const norm: ParsedTodoItem['status'] =
            st === 'completed' || st === 'done'
              ? 'completed'
              : st === 'in_progress'
                ? 'in_progress'
                : 'pending'
          return {
            title: String(t?.title || t?.content || `步骤 ${idx + 1}`).trim(),
            status: norm,
          }
        })
        .filter((x) => Boolean(x.title))
      if (items.length === 0) continue
      const doneCount = items.filter((x) => x.status === 'completed').length
      const inProg = items.find((x) => x.status === 'in_progress') || items.find((x) => x.status === 'pending')
      return {
        items,
        doneCount,
        currentTask: inProg ? inProg.title : '所有规划步骤已完成',
      }
    } catch {
      continue
    }
  }
  return null
}

export function getComposerPlaceholder(permMode: string, running: boolean): string {
  if (running) {
    return '回复中，输入补充要求按回车可实时调整...'
  }
  switch (permMode) {
    case 'ask':
      return '[纯只读问答模式 · Ask] 仅查知识库、精读上传文档与联网检索，零写操作零代码执行（输入 /auto 切回智能）...'
    case 'plan_only':
      return '[只读规划模式] 描述目标，助手将输出可执行方案而不改动文件或数据（输入 /auto 切回默认）...'
    case 'confirm_writes':
      return '[写入确认模式] 执行脚本、改写文件或写文档前将弹出确认卡，支持改参后放行...'
    case 'full_access':
      return '[全权托管模式] 直接描述目标，助手将自主完成工具调用与多步交付...'
    default:
      return '输入问题（Enter 发送 / Shift+Enter 换行），支持拖拽文件、粘贴截图、@ 资料或 / 指令...'
  }
}

export function countPendingApprovals(
  blocks: Array<{ kind: string; meta?: Record<string, any> }>,
  locallyResolvedIds: Iterable<string> = [],
): number {
  const resolved = new Set(locallyResolvedIds)
  let count = 0
  for (const b of blocks || []) {
    if (b.kind !== 'approval') continue
    const id = String(b.meta?.approval_id || '')
    const st = String(b.meta?.status || 'pending').toLowerCase()
    if (st === 'approved' || st === 'rejected' || (id && resolved.has(id))) {
      continue
    }
    count++
  }
  return count
}

export function estimateApproxTokens(text: string): number {
  const s = (text || '').trim()
  if (!s) return 0
  // CJK characters average ~1.5 chars/token; ASCII words ~4 chars/token
  let cjk = 0
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x2e80) cjk++
  }
  const nonCjk = s.length - cjk
  return Math.max(1, Math.round(cjk * 0.72 + nonCjk / 3.8))
}

export interface AgentStaticBudgetSummary {
  promptTokens: number
  skillsTokens: number
  guardrailTokens: number
  totalStaticTokens: number
  maxContextTokens: number
  staticPct: number
  availableForHistoryTokens: number
  tone: 'emerald' | 'amber' | 'rose'
  verdict: string
}

export function estimateAgentStaticContextBudget(opts: {
  systemPrompt: string
  mountedSkillContents: string[]
  maxContextTokens?: number
  compactionThresholdPct?: number
}): AgentStaticBudgetSummary {
  const maxCtx = Math.max(16000, Number(opts.maxContextTokens) || 128000)
  const thresholdPct = Math.max(50, Math.min(95, Number(opts.compactionThresholdPct) || 75))
  const promptTokens = estimateApproxTokens(opts.systemPrompt)
  const skillsTokens = (opts.mountedSkillContents || []).reduce(
    (acc, md) => acc + estimateApproxTokens(md) + 30,
    0,
  )
  const guardrailTokens = 450 // grounding + language + dept KB routing profile
  const totalStaticTokens = promptTokens + skillsTokens + guardrailTokens
  const staticPct = Math.min(100, Math.round((totalStaticTokens / maxCtx) * 1000) / 10)
  const triggerBudget = Math.round((maxCtx * thresholdPct) / 100)
  const availableForHistoryTokens = Math.max(0, triggerBudget - totalStaticTokens)
  let tone: 'emerald' | 'amber' | 'rose' = 'emerald'
  let verdict = '静态前缀精炼，跨员工 KV 缓存复用极佳，对话可用窗口充裕'
  if (staticPct >= 28) {
    tone = 'rose'
    verdict = '静态前缀偏重（建议精简挂载技能或切更大上下文模型，避免频繁压缩）'
  } else if (staticPct >= 15) {
    tone = 'amber'
    verdict = '静态前缀适中，建议关注长对话压缩阈值与技能数量'
  }
  return {
    promptTokens,
    skillsTokens,
    guardrailTokens,
    totalStaticTokens,
    maxContextTokens: maxCtx,
    staticPct,
    availableForHistoryTokens,
    tone,
    verdict,
  }
}

export interface ApprovalIntentView {
  headline: string
  details: Array<{ label: string; value: string }>
}

export function formatApprovalIntent(
  toolName: string,
  rawArgs?: string,
  skillName?: string,
): ApprovalIntentView {
  let obj: Record<string, any> | null = null
  if (rawArgs) {
    try {
      const parsed = JSON.parse(rawArgs)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed
      }
    } catch {
      obj = null
    }
  }
  const clip = (v: unknown, max = 96) => {
    const s = String(v ?? '').trim().replace(/\s+/g, ' ')
    return s.length > max ? `${s.slice(0, max)}…` : s
  }

  switch (toolName) {
    case 'sandbox_bash': {
      const cmd = String(obj?.command || obj?.cmd || '')
      const firstLine =
        cmd
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l && !l.startsWith('#')) || cmd.trim()
      return {
        headline: '在隔离沙箱中执行脚本/命令',
        details: firstLine ? [{ label: '核心命令', value: clip(firstLine, 110) }] : [],
      }
    }
    case 'sandbox_write_file':
    case 'sandbox_edit_file': {
      const p = String(obj?.path || obj?.filename || '')
      const content = String(obj?.content || obj?.new_str || '')
      const details: Array<{ label: string; value: string }> = []
      if (p) details.push({ label: '目标路径', value: clip(p, 80) })
      if (content) details.push({ label: '写入规模', value: `约 ${content.length} 字符` })
      return {
        headline: toolName === 'sandbox_write_file' ? '创建或覆写沙箱文件' : '局部修改沙箱文件',
        details,
      }
    }
    case 'wiki_write_page':
    case 'wiki_replace_text':
    case 'wiki_rename_page': {
      const title = String(obj?.title || obj?.new_title || obj?.page_id || '')
      const details: Array<{ label: string; value: string }> = []
      if (title) details.push({ label: '团队文档', value: clip(title, 80) })
      if (obj?.space_id) details.push({ label: '文档空间', value: clip(obj.space_id, 40) })
      return {
        headline:
          toolName === 'wiki_rename_page'
            ? '重命名团队文档标题'
            : toolName === 'wiki_replace_text'
              ? '局部修订团队文档正文'
              : '新建或更新团队文档页面',
        details,
      }
    }
    case 'skill_read_file':
    case 'skill_run_script': {
      const slug = String(obj?.slug || '')
      const target = String(obj?.script_path || obj?.path || 'SKILL.md')
      const details: Array<{ label: string; value: string }> = []
      if (slug) details.push({ label: '技能标识', value: `@${slug}` })
      if (target) details.push({ label: '目标文件', value: clip(target, 80) })
      return {
        headline: skillName ? `执行受控企业技能「${skillName}」` : '执行受控企业技能',
        details,
      }
    }
    case 'memory_save': {
      const details: Array<{ label: string; value: string }> = []
      if (obj?.category) details.push({ label: '记忆分类', value: clip(obj.category, 30) })
      if (obj?.content) details.push({ label: '记忆内容', value: clip(obj.content, 100) })
      return { headline: '写入个人长期记忆', details }
    }
    default: {
      const details: Array<{ label: string; value: string }> = []
      if (obj) {
        for (const [k, v] of Object.entries(obj).slice(0, 4)) {
          const val = typeof v === 'string' ? v : JSON.stringify(v)
          details.push({ label: k, value: clip(val, 80) })
        }
      }
      return {
        headline: toolName ? `执行受控操作「${toolName}」` : '执行受控外部操作',
        details,
      }
    }
  }
}

export function formatElapsedWait(startedAtMs: number, nowMs = Date.now()): string {
  const sec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
  if (sec < 60) return `已等待 ${sec}s`
  const min = Math.floor(sec / 60)
  const remSec = sec % 60
  if (min < 60) return `已等待 ${min}m ${remSec}s`
  const hrs = Math.floor(min / 60)
  return `已等待 ${hrs}h+`
}

export function formatTodoPlanMarkdown(items: ParsedTodoItem[]): string {
  return (items || [])
    .map((it) => {
      const mark = it.status === 'completed' ? 'x' : ' '
      const suffix = it.status === 'in_progress' ? ' *(进行中)*' : ''
      return `- [${mark}] ${it.title}${suffix}`
    })
    .join('\n')
}

export interface AutoResumeSummary {
  approved: boolean
  edited: boolean
  label: string
}

export function classifyAutoResumePrompt(text: string): AutoResumeSummary | null {
  const s = (text || '').trim()
  if (s.startsWith('我已主动修改参数') || s.startsWith('我已人工调整参数并批准')) {
    return { approved: true, edited: true, label: '已按修改后参数放行并回传结果，助手继续作答' }
  }
  if (s.startsWith('我已批准你执行')) {
    return { approved: true, edited: false, label: '已确认放行并回传执行结果，助手继续作答' }
  }
  if (s.startsWith('我拒绝了你刚刚申请执行的工具')) {
    return { approved: false, edited: false, label: '已拒绝该操作并通知助手调整方案' }
  }
  return null
}

export interface RuntimeScenarioPreset {
  id: string
  label: string
  badge: string
  desc: string
  maxIterations: number
  approvalPolicy: 'auto_safe' | 'confirm_writes' | 'auto_all'
  compactionThresholdPct: number
  keepRecentTurns: number
  enableLoopGuard: boolean
  temperature: number
  maxOutputTokens: number
}

export const RUNTIME_SCENARIO_PRESETS: RuntimeScenarioPreset[] = [
  {
    id: 'compliance_strict',
    label: '合规审慎型',
    badge: '财务 / 法务 / 人事',
    desc: '写入前一律人工确认、低温防幻觉、较早压缩省 Token',
    maxIterations: 8,
    approvalPolicy: 'confirm_writes',
    compactionThresholdPct: 70,
    keepRecentTurns: 4,
    enableLoopGuard: true,
    temperature: 0.1,
    maxOutputTokens: 4096,
  },
  {
    id: 'office_balanced',
    label: '日常办公均衡型',
    badge: '通用 / 行政 / 销售',
    desc: '智能安全放行、12 轮多步分析、平衡响应速度与稳定性',
    maxIterations: 12,
    approvalPolicy: 'auto_safe',
    compactionThresholdPct: 75,
    keepRecentTurns: 4,
    enableLoopGuard: true,
    temperature: 0.3,
    maxOutputTokens: 4096,
  },
  {
    id: 'deep_research',
    label: '深度攻坚分析型',
    badge: '研发 / 数据 / 项目',
    desc: '24 轮长任务、高输出上限与 6 轮近尾保真，适合复杂出表与研报',
    maxIterations: 24,
    approvalPolicy: 'auto_safe',
    compactionThresholdPct: 80,
    keepRecentTurns: 6,
    enableLoopGuard: true,
    temperature: 0.4,
    maxOutputTokens: 8192,
  },
]

/** Mirrors backend InferModelContextWindow so static prefix estimates match runtime windows. */
export function inferModelContextWindow(modelId?: string): number {
  const m = String(modelId || '').trim().toLowerCase()
  if (/gemini-2\.5|gemini-2\.0|gemini-1\.5|gpt-4\.1/.test(m)) return 1000000
  if (/deepseek-v4|claude-4|claude-sonnet-4|claude-opus-4|claude-3[.-][57]|gpt-5|\bo3\b|\bo4\b|kimi-k2|moonshot-v1-128k/.test(m)) {
    return 200000
  }
  if (/llama3|mistral|gemma|phi/.test(m)) return 32768
  return 128000
}
