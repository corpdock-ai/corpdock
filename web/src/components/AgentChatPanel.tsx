import { useEffect, useRef, useState } from 'react'
import RichMarkdown from './RichMarkdown'
import DocumentPreviewDrawer from './DocumentPreviewDrawer'
import {
  AlertCircle,
  AtSign,
  BookMarked,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Code2,
  Copy,
  Cpu,
  Database,
  Download,
  Eye,
  FileSearch,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GitFork,
  Globe,
  History,
  ListTodo,
  Network,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Slash,
  Sparkles,
  Square,
  Table2,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  CitationItem,
  CustomCommandItem,
  KBItem,
  SkillItem,
  XLSXSheetPreview,
  apiHeaders,
  apiJSON,
  downloadWithAuth,
  fetchBlobUrlWithAuth,
  formatBytes,
} from '../lib/api'

interface Props {
  agent?: AgentItem
  modelProviderId?: string
  sessionId: string
  onSessionChange: (id: string) => void
  events: AgentEvent[]
  onEventsChange: React.Dispatch<React.SetStateAction<AgentEvent[]>>
  onCompleted?: () => void
  onForkedSession?: (newSessionId: string) => void
  compact?: boolean
  headerTitle?: string
  kbs?: KBItem[]
  skills?: SkillItem[]
  prefillPrompt?: string
  prefillSkillSlug?: string
  prefillKbIds?: string[]
  onConsumedPrefill?: () => void
  currentUserRole?: string
}

type ToolBlock = {
  kind: 'tool'
  callId?: string
  tool: string
  args: string
  result?: string
  meta?: Record<string, any>
  step?: number
  parallel?: boolean
  batchSize?: number
}

type DisplayBlock =
  | { kind: 'user'; content: string; seq?: number; images?: string[]; steered?: boolean }
  | { kind: 'thinking'; content: string }
  | ToolBlock
  | { kind: 'approval'; content: string; meta: Record<string, any> }
  | { kind: 'artifact'; artifact: Record<string, any> }
  | {
      kind: 'message'
      content: string
      meta?: Record<string, any>
      seq?: number
      traceId?: string
      citations?: CitationItem[]
    }
  | { kind: 'done_meta'; meta: Record<string, any> }
  | { kind: 'error'; content: string }

function buildDisplayBlocks(events: AgentEvent[]): DisplayBlock[] {
  const blocks: DisplayBlock[] = []
  let pendingCitations: CitationItem[] = []

  for (const ev of events) {
    const seq = ev.seq ?? (typeof ev.metadata?.seq === 'number' ? ev.metadata.seq : undefined)
    if (ev.type === 'user' && ev.content) {
      pendingCitations = []
      const imgs = Array.isArray(ev.metadata?.images) ? (ev.metadata.images as string[]) : undefined
      const steered = Boolean(ev.metadata?.steered)
      blocks.push({ kind: 'user', content: ev.content, seq, images: imgs && imgs.length > 0 ? imgs : undefined, steered })
    } else if (ev.type === 'thinking' && ev.content) {
      // Merge consecutive thinking blocks cleanly so the UI doesn't show stacked duplicate thinking bars
      const prev = blocks[blocks.length - 1]
      if (prev && prev.kind === 'thinking') {
        prev.content = `${prev.content}\n\n${ev.content}`
      } else {
        blocks.push({ kind: 'thinking', content: ev.content })
      }
    } else if (ev.type === 'approval_required') {
      blocks.push({ kind: 'approval', content: ev.content || '', meta: ev.metadata || {} })
    } else if (ev.type === 'tool_call') {
      blocks.push({
        kind: 'tool',
        callId: ev.metadata?.call_id ? String(ev.metadata.call_id) : undefined,
        tool: ev.content || String(ev.metadata?.tool ?? 'tool'),
        args: String(ev.metadata?.args ?? JSON.stringify(ev.metadata ?? {}, null, 2)),
        step: Number(ev.metadata?.step ?? 0) || undefined,
        parallel: Boolean(ev.metadata?.parallel),
        batchSize: Number(ev.metadata?.batch_size ?? 0) || undefined,
      })
    } else if (ev.type === 'tool_result') {
      const cits = ev.metadata?.meta?.citations || ev.metadata?.citations
      if (Array.isArray(cits) && cits.length > 0) {
        pendingCitations = cits
      }
      const evCallId = ev.metadata?.call_id ? String(ev.metadata.call_id) : ''
      const evTool = String(ev.metadata?.tool ?? '')
      let attached = false
      // 1. Exact call_id match (guarantees 1:1 mapping even when same tool runs twice in parallel)
      if (evCallId) {
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i]
          if (b.kind === 'tool' && b.result === undefined && b.callId === evCallId) {
            b.result = ev.content ?? ''
            b.meta = ev.metadata
            if (ev.metadata?.parallel) b.parallel = true
            attached = true
            break
          }
        }
      }
      // 2. Fallback: FIFO match on exact tool name
      if (!attached && evTool) {
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i]
          if (b.kind === 'tool' && b.result === undefined && b.tool === evTool) {
            b.result = ev.content ?? ''
            b.meta = ev.metadata
            if (ev.metadata?.parallel) b.parallel = true
            attached = true
            break
          }
        }
      }
      if (!attached) {
        for (let i = blocks.length - 1; i >= 0; i--) {
          const b = blocks[i]
          if (b.kind === 'tool' && b.result === undefined) {
            b.result = ev.content ?? ''
            b.meta = ev.metadata
            if (ev.metadata?.parallel) b.parallel = true
            attached = true
            break
          }
        }
      }
      if (!attached) {
        blocks.push({
          kind: 'tool',
          tool: evTool || 'tool',
          args: '{}',
          result: ev.content ?? '',
          meta: ev.metadata,
          parallel: Boolean(ev.metadata?.parallel),
        })
      }
    } else if (ev.type === 'artifact' && ev.metadata) {
      blocks.push({ kind: 'artifact', artifact: ev.metadata })
    } else if (ev.type === 'message' && ev.content) {
      const msgCits = Array.isArray(ev.metadata?.citations)
        ? (ev.metadata.citations as CitationItem[])
        : pendingCitations
      blocks.push({
        kind: 'message',
        content: ev.content,
        meta: ev.metadata,
        seq,
        citations: msgCits.length > 0 ? msgCits : undefined,
      })
      pendingCitations = []
    } else if (ev.type === 'done' && ev.metadata && ev.metadata.trace_id) {
      // Attach trace_id to the immediately preceding message block so feedback buttons work!
      for (let i = blocks.length - 1; i >= 0; i--) {
        const b = blocks[i]
        if (b.kind === 'message') {
          b.traceId = String(ev.metadata.trace_id)
          if (seq && (!b.seq || seq > b.seq)) b.seq = seq
          break
        }
      }
      blocks.push({ kind: 'done_meta', meta: ev.metadata })
    } else if (ev.type === 'error' && ev.content) {
      blocks.push({ kind: 'error', content: ev.content })
    }
  }
  return blocks
}

function ApprovalCard({
  content,
  meta,
  onResolved,
}: {
  content: string
  meta: Record<string, any>
  onResolved?: () => void
}) {
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected'>('pending')
  const [busy, setBusy] = useState(false)
  const [resultText, setResultText] = useState('')
  const approvalId = String(meta.approval_id || '')

  async function decide(approved: boolean) {
    if (!approvalId || busy) return
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/approvals/${approvalId}/decision`, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ approved, reviewer_id: '当前审批人' }),
      })
      const data = await res.json()
      setStatus(approved ? 'approved' : 'rejected')
      setResultText(String(data.output || data.message || '已处理'))
      onResolved?.()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-amber-800">
          <ShieldAlert className="h-4 w-4 text-amber-600" />
          高危工具人工审批拦截 (HITL)
        </div>
        <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] text-amber-700">
          {String(meta.tool_name || 'mcp_tool')}
        </span>
      </div>
      <p className="mt-1.5 text-[#4E5969]">{content}</p>
      {meta.args && (
        <pre className="mt-2 max-h-28 overflow-auto rounded-lg border border-amber-200/80 bg-white p-2 font-mono text-[11px] text-[#1D2129]">
          {String(meta.args)}
        </pre>
      )}
      {status === 'pending' ? (
        <div className="mt-3 flex items-center gap-2">
          <button
            onClick={() => decide(true)}
            disabled={busy}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? '执行中...' : '批准执行'}
          </button>
          <button
            onClick={() => decide(false)}
            disabled={busy}
            className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
          >
            拒绝拦截
          </button>
        </div>
      ) : (
        <div className="mt-2.5 rounded-lg border border-[#E5E7EB] bg-white p-2.5">
          <div className={`font-semibold ${status === 'approved' ? 'text-emerald-700' : 'text-rose-600'}`}>
            {status === 'approved' ? '✓ 管理员已批准并执行' : '✕ 管理员已拒绝执行'}
          </div>
          {resultText && (
            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-[#4E5969]">
              {resultText}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

function ThinkingCard({ content }: { content: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] text-xs">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[#4E5969] hover:text-[#1D2129]"
      >
        <span className="flex items-center gap-2 font-medium">
          <Cpu className="h-3.5 w-3.5 text-[#065F46]" />
          自主规划与思考过程
        </span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="border-t border-[#E5E7EB] px-3.5 py-2.5 leading-relaxed text-[#4E5969] whitespace-pre-wrap">
          {content}
        </div>
      )}
    </div>
  )
}

const TOOL_BADGE_MAP: Record<string, { label: string; icon: any; tone: string }> = {
  kb_search: { label: '知识库混合检索', icon: Database, tone: 'bg-[#E6F4EE] text-[#065F46]' },
  kb_graph_query: { label: '2-Hop 图谱推理', icon: Network, tone: 'bg-violet-50 text-violet-700' },
  kb_list_docs: { label: '知识库文档目录', icon: FileText, tone: 'bg-[#E6F4EE] text-[#065F46]' },
  kb_read_doc: { label: '知识库文档精读', icon: BookOpen, tone: 'bg-[#E6F4EE] text-[#065F46]' },
  kb_grep_chunks: { label: '原文关键词匹配', icon: FileSearch, tone: 'bg-teal-50 text-teal-700' },
  kb_chunk_snippet: { label: '切片上下文窗口', icon: BookMarked, tone: 'bg-teal-50 text-teal-700' },
  memory_search: { label: '长期记忆召回', icon: Brain, tone: 'bg-pink-50 text-pink-700' },
  memory_save: { label: '长期记忆写入', icon: Brain, tone: 'bg-pink-50 text-pink-700' },
  search_conversations: { label: '历史会话检索', icon: History, tone: 'bg-slate-100 text-slate-700' },
  web_search: { label: '互联网实时搜索', icon: Globe, tone: 'bg-sky-50 text-sky-700' },
  web_fetch: { label: '网页正文抓取', icon: Globe, tone: 'bg-sky-50 text-sky-700' },
  browser_browse: { label: '受控浏览器浏览', icon: Globe, tone: 'bg-sky-50 text-sky-700' },
  wiki_list_spaces: { label: 'Wiki 空间与目录', icon: BookOpen, tone: 'bg-emerald-50 text-emerald-700' },
  wiki_search: { label: '企业 Wiki 检索', icon: BookOpen, tone: 'bg-emerald-50 text-emerald-700' },
  wiki_read_page: { label: 'Wiki 页面阅读', icon: BookOpen, tone: 'bg-emerald-50 text-emerald-700' },
  wiki_write_page: { label: 'Wiki 活文档写入', icon: BookOpen, tone: 'bg-emerald-50 text-emerald-700' },
  wiki_replace_text: { label: 'Wiki 精准修订', icon: BookOpen, tone: 'bg-emerald-50 text-emerald-700' },
  wiki_rename_page: { label: 'Wiki 重命名与双链', icon: BookOpen, tone: 'bg-emerald-50 text-emerald-700' },
  database_query: { label: '企业只读 SQL 查询', icon: Database, tone: 'bg-[#E6F4EE] text-[#065F46]' },
  data_schema: { label: '表格免SQL体检', icon: Table2, tone: 'bg-amber-50 text-amber-700' },
  data_analysis: { label: 'DuckDB 数据分析', icon: Table2, tone: 'bg-amber-50 text-amber-700' },
  read_artifact: { label: '持久化产物精读', icon: FileText, tone: 'bg-[#E6F4EE] text-[#065F46]' },
  todo_write: { label: '任务清单规划', icon: ListTodo, tone: 'bg-indigo-50 text-indigo-700' },
  ask_user: { label: '结构化澄清追问', icon: Sparkles, tone: 'bg-[#E6F4EE] text-[#065F46]' },
  sandbox_bash: { label: '隔离沙箱命令', icon: Terminal, tone: 'bg-zinc-100 text-zinc-700' },
  sandbox_write_file: { label: '沙箱文件写入', icon: FileText, tone: 'bg-zinc-100 text-zinc-700' },
  sandbox_edit_file: { label: '沙箱精准编辑', icon: FileText, tone: 'bg-zinc-100 text-zinc-700' },
  sandbox_read_file: { label: '沙箱文件读取', icon: FileText, tone: 'bg-zinc-100 text-zinc-700' },
  sandbox_ls: { label: '沙箱目录巡检', icon: FolderOpen, tone: 'bg-zinc-100 text-zinc-700' },
  sandbox_list_outputs: { label: '沙箱产物清单', icon: FileText, tone: 'bg-zinc-100 text-zinc-700' },
  sandbox_exec: { label: '隔离沙箱执行', icon: Terminal, tone: 'bg-zinc-100 text-zinc-700' },
  sandbox_code_search: { label: 'Semble 代码搜索', icon: Code2, tone: 'bg-indigo-50 text-indigo-700' },
  sandbox_find_related: { label: 'Semble 关联文件', icon: Search, tone: 'bg-indigo-50 text-indigo-700' },
  skill_read_file: { label: '企业技能包读取', icon: Sparkles, tone: 'bg-purple-50 text-purple-700' },
  skill_read: { label: '企业技能加载', icon: Sparkles, tone: 'bg-purple-50 text-purple-700' },
  skill_run_script: { label: '技能脚本运行', icon: Sparkles, tone: 'bg-purple-50 text-purple-700' },
}

function TodoChecklistInline({ args }: { args: string }) {
  let todos: Array<{ title?: string; content?: string; status?: string }> = []
  try {
    const parsed = JSON.parse(args)
    if (Array.isArray(parsed?.todos)) {
      todos = parsed.todos
    } else if (typeof parsed?.todos === 'string') {
      const inner = JSON.parse(parsed.todos)
      if (Array.isArray(inner)) todos = inner
    }
  } catch {
    return null
  }
  if (todos.length === 0) return null
  const doneCount = todos.filter((t) => {
    const st = (t.status || '').toLowerCase()
    return st === 'completed' || st === 'done'
  }).length
  return (
    <div className="border-t border-[#EAECEF] bg-[#FAFAFA] px-3.5 py-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="font-medium text-[#1D2129]">任务执行清单</span>
        <span className="font-mono text-[#065F46]">
          {doneCount}/{todos.length} 已完成
        </span>
      </div>
      <div className="space-y-1">
        {todos.map((t, i) => {
          const st = (t.status || 'pending').toLowerCase()
          const isDone = st === 'completed' || st === 'done'
          const isProg = st === 'in_progress'
          const label = t.title || t.content || `步骤 ${i + 1}`
          return (
            <div key={i} className="flex items-start gap-2 text-[11px]">
              {isDone ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#047857]" />
              ) : isProg ? (
                <span className="mt-1 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-amber-500" />
              ) : (
                <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C9CDD4]" />
              )}
              <span className={isDone ? 'text-[#86909C] line-through' : 'text-[#1D2129]'}>{label}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ToolInspectorCard({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'result' | 'args'>('result')
  const [copied, setCopied] = useState(false)
  const done = block.result !== undefined
  const ok = block.meta?.meta?.ok !== false
  const toolMeta = TOOL_BADGE_MAP[block.tool] || {
    label: block.tool.startsWith('mcp_') ? '企业 MCP 工具' : '工具调用',
    icon: Terminal,
    tone: 'bg-[#E6F4EE] text-[#065F46]',
  }
  const ToolIcon = toolMeta.icon

  let formattedArgs = block.args
  try {
    formattedArgs = JSON.stringify(JSON.parse(block.args), null, 2)
  } catch {
    // keep raw
  }

  function copyActive() {
    navigator.clipboard?.writeText(tab === 'result' ? block.result || '' : formattedArgs)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[#EAECEF] bg-white text-xs shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left transition hover:bg-[#FAFAFA]"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className={`flex h-6 w-6 items-center justify-center rounded-md ${toolMeta.tone}`}>
            <ToolIcon className="h-3.5 w-3.5" />
          </span>
          <span className="font-medium text-[#1D2129]">{toolMeta.label}</span>
          <span className="rounded bg-[#F5F6F8] px-1.5 py-0.5 font-mono text-[10px] text-[#6B7280]">
            {block.tool}
          </span>
          {block.step && (
            <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] font-medium text-[#4E5969]">
              Step {block.step}
            </span>
          )}
          {(block.parallel || block.meta?.parallel || block.meta?.meta?.parallel) && (
            <span
              className="inline-flex items-center gap-0.5 rounded-full border border-[#A7D7C0] bg-[#F2FAF6] px-1.5 py-0.5 text-[10px] font-medium text-[#065F46]"
              title="只读多工具同轮并行执行，显著降低响应耗时"
            >
              <Zap className="h-2.5 w-2.5" />
              并发{block.batchSize && block.batchSize > 1 ? ` ×${block.batchSize}` : ''}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
              !done
                ? 'bg-amber-50 text-amber-700'
                : ok
                  ? 'bg-[#E6F4EE] text-[#065F46]'
                  : 'bg-[#FFECE8] text-[#F53F3F]'
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
            {!done ? '执行中...' : ok ? '成功' : '执行异常'}
          </span>
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 text-[#86909C]" />
        ) : (
          <ChevronRight className="h-4 w-4 text-[#86909C]" />
        )}
      </button>

      {block.tool === 'todo_write' && <TodoChecklistInline args={block.args} />}

      {open && (
        <div className="border-t border-[#EAECEF] bg-[#F9FAFB]">
          <div className="flex items-center justify-between border-b border-[#EAECEF] px-3 pt-1.5">
            <div className="flex gap-1">
              <button
                onClick={() => setTab('result')}
                className={`rounded-t-md px-3 py-1.5 text-[11px] font-medium transition ${
                  tab === 'result'
                    ? 'border-x border-t border-[#EAECEF] bg-white text-[#065F46]'
                    : 'text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                返回结果 (Output / Stdout)
              </button>
              <button
                onClick={() => setTab('args')}
                className={`rounded-t-md px-3 py-1.5 text-[11px] font-medium transition ${
                  tab === 'args'
                    ? 'border-x border-t border-[#EAECEF] bg-white text-[#065F46]'
                    : 'text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                调用入参 (Arguments)
              </button>
            </div>
            <button
              onClick={copyActive}
              className="mb-1 inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#4E5969] hover:bg-[#EAECEF]/60"
            >
              {copied ? <Check className="h-3 w-3 text-[#047857]" /> : <Copy className="h-3 w-3" />}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          <pre className="max-h-64 overflow-auto bg-white p-3.5 font-mono text-[11px] leading-relaxed text-[#1D2129]">
            {tab === 'result' ? block.result || '(等待输出...)' : formattedArgs}
          </pre>
        </div>
      )}
    </div>
  )
}

function AuthImageThumb({
  url,
  alt,
  onOpen,
}: {
  url: string
  alt: string
  onOpen: (blobUrl: string) => void
}) {
  const [blobUrl, setBlobUrl] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    let created = ''
    fetchBlobUrlWithAuth(url)
      .then((u) => {
        if (!alive) {
          URL.revokeObjectURL(u)
          return
        }
        created = u
        setBlobUrl(u)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
      if (created) URL.revokeObjectURL(created)
    }
  }, [url])

  if (failed || !blobUrl) return null
  return (
    <button
      type="button"
      onClick={() => onOpen(blobUrl)}
      className="mt-2.5 block overflow-hidden rounded-lg border border-[#D4E9DF] bg-white p-1.5 text-left transition hover:border-[#047857]"
      title="点击放大查看图表"
    >
      <img src={blobUrl} alt={alt} className="max-h-60 max-w-full rounded object-contain" />
    </button>
  )
}

export default function AgentChatPanel({
  agent,
  modelProviderId,
  sessionId,
  onSessionChange,
  events,
  onEventsChange,
  onCompleted,
  onForkedSession,
  compact = false,
  headerTitle,
  kbs: propKBs,
  skills: propSkills,
  prefillPrompt,
  prefillSkillSlug,
  prefillKbIds,
  onConsumedPrefill,
  currentUserRole,
}: Props) {
  const [prompt, setPrompt] = useState('')
  const [running, setRunning] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [streamingThinking, setStreamingThinking] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<string[]>([])
  const [uploadedImages, setUploadedImages] = useState<Array<{ filename: string; object_key: string; image_url: string }>>([])
  const [previewUrl, setPreviewUrl] = useState<{
    title: string
    kind: 'html' | 'image' | 'xlsx'
    url?: string
    revokeOnClose?: boolean
    sheets?: XLSXSheetPreview[]
    activeSheet?: number
    downloadUrl: string
  } | null>(null)
  const [actionToast, setActionToast] = useState('')
  const [pendingSteers, setPendingSteers] = useState<string[]>([])
  const [steeringBusy, setSteeringBusy] = useState(false)

  // v0.9 Mentions (@KB/@Doc/@Skill) & Slash Commands (/)
  const [allKBs, setAllKBs] = useState<KBItem[]>(propKBs || [])
  const [allSkills, setAllSkills] = useState<SkillItem[]>(propSkills || [])
  const [allDocs, setAllDocs] = useState<Array<{ id: string; kb_id: string; kb_name: string; filename: string }>>([])
  const [allCommands, setAllCommands] = useState<CustomCommandItem[]>([])

  const [scopedKBs, setScopedKBs] = useState<Array<{ id: string; name: string }>>([])
  const [scopedDocs, setScopedDocs] = useState<Array<{ id: string; name: string }>>([])
  const [scopedSkills, setScopedSkills] = useState<Array<{ slug: string; name: string }>>([])
  const [pickerMode, setPickerMode] = useState<'none' | 'mention' | 'command'>('none')
  const [pickerFilter, setPickerFilter] = useState('')

  // v0.9 Permission Mode & Thinking Effort
  const canEnableFullAccess = currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [permMode, setPermMode] = useState<'default_safe' | 'full_access'>('default_safe')
  const [confirmFullModal, setConfirmFullModal] = useState(false)
  const [deepThinking, setDeepThinking] = useState(false)

  // v0.9 Citation Drawer, Feedback, Save-to-KB modal
  const [activeCitations, setActiveCitations] = useState<{ list: CitationItem[]; selectedIdx: number } | null>(null)
  const [citationDocReader, setCitationDocReader] = useState<{ kbId: string; docId: string } | null>(null)
  const [feedbackMap, setFeedbackMap] = useState<Record<string, 'up' | 'down'>>({})
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [saveKbContent, setSaveKbContent] = useState<string | null>(null)
  const [saveKbTargetId, setSaveKbTargetId] = useState('')
  const [saveKbFilename, setSaveKbFilename] = useState('')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const streamingSessionRef = useRef<string | null>(null)

  useEffect(() => {
    if (abortRef.current && streamingSessionRef.current && sessionId !== streamingSessionRef.current) {
      // Switching to another session detaches local reader while letting previous backend task finish cleanly
      abortRef.current.abort()
      abortRef.current = null
      streamingSessionRef.current = null
      setRunning(false)
      setStreamingText('')
      setStreamingThinking('')
    }
    if (!sessionId || streamingSessionRef.current === sessionId) return
    let cancelled = false
    apiJSON<{ running?: boolean; seq?: number }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/status`)
      .then(async (st) => {
        if (cancelled || !st?.running) return
        const ctrl = new AbortController()
        abortRef.current = ctrl
        streamingSessionRef.current = sessionId
        setRunning(true)
        showToast('已自动接管后台运行中的任务流')
        try {
          const res = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/stream?after_seq=0`, {
            headers: apiHeaders(),
            signal: ctrl.signal,
          })
          const reader = res.body?.getReader()
          if (!reader) return
          const decoder = new TextDecoder()
          let buffer = ''
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const frames = buffer.split('\n\n')
            buffer = frames.pop() ?? ''
            for (const frame of frames) {
              const dataLine = frame.split('\n').find((l) => l.startsWith('data: '))
              if (!dataLine) continue
              const parsed = JSON.parse(dataLine.slice(6)) as AgentEvent
              if ((parsed.type as string) === 'message_delta' && parsed.content) {
                setStreamingText((prev) => prev + parsed.content)
              } else if ((parsed.type as string) === 'thinking_delta' && parsed.content) {
                setStreamingThinking((prev) => prev + parsed.content)
              } else if (parsed.type === 'user' && parsed.metadata?.steered) {
                setPendingSteers((prev) => prev.filter((s) => s !== parsed.content))
                onEventsChange((prev) => [...prev, parsed])
              } else if (parsed.type !== 'session' && parsed.type !== 'user') {
                if (parsed.type === 'message' || parsed.type === 'tool_call' || parsed.type === 'done' || parsed.type === 'error') {
                  setStreamingText('')
                }
                if (parsed.type === 'thinking' || parsed.type === 'message' || parsed.type === 'done' || parsed.type === 'error') {
                  setStreamingThinking('')
                }
                onEventsChange((prev) => [...prev, parsed])
              }
            }
          }
          onCompleted?.()
        } catch {
          // ignore abort on unmount/switch
        } finally {
          if (abortRef.current === ctrl) {
            abortRef.current = null
            streamingSessionRef.current = null
            setRunning(false)
            setStreamingText('')
            setStreamingThinking('')
          }
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [sessionId])

  function stopStreaming() {
    const activeSid = streamingSessionRef.current || sessionId
    if (activeSid) {
      fetch(`/api/v1/sessions/${encodeURIComponent(activeSid)}/cancel`, {
        method: 'POST',
        headers: apiHeaders(),
      }).catch(() => {})
    }
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
      streamingSessionRef.current = null
      setRunning(false)
      if (streamingText) {
        onEventsChange((prev) => [...prev, { type: 'message', content: streamingText + '\n\n*(已手动停止生成)*' }])
      }
      setStreamingText('')
      setStreamingThinking('')
      showToast('已向后台发送停止指令并中断生成')
    }
  }

  async function handleSteer() {
    const text = prompt.trim()
    const activeSid = streamingSessionRef.current || sessionId
    if (!text || !running || !activeSid || steeringBusy) return
    setSteeringBusy(true)
    try {
      const res = await fetch(`/api/v1/sessions/${encodeURIComponent(activeSid)}/steer`, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ content: text }),
      })
      if (res.ok) {
        setPrompt('')
        setPendingSteers((prev) => [...prev, text])
        showToast('⚡ 已注入运行中实时纠偏指令，将在当前步骤完成后立即生效')
      } else {
        const j = await res.json().catch(() => ({}))
        showToast(j?.error || '当前任务已接近结束，请稍后直接发送新消息')
      }
    } finally {
      setSteeringBusy(false)
    }
  }

  function showToast(msg: string) {
    setActionToast(msg)
    setTimeout(() => setActionToast(''), 3000)
  }

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (citationDocReader) {
        setCitationDocReader(null)
      } else if (previewUrl) {
        if (previewUrl.revokeOnClose && previewUrl.url) URL.revokeObjectURL(previewUrl.url)
        setPreviewUrl(null)
      } else if (activeCitations) {
        setActiveCitations(null)
      }
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [citationDocReader, previewUrl, activeCitations])

  useEffect(() => {
    if (propKBs) setAllKBs(propKBs)
  }, [propKBs])

  useEffect(() => {
    if (propSkills) setAllSkills(propSkills)
  }, [propSkills])

  useEffect(() => {
    apiJSON<{ docs: any[]; commands: CustomCommandItem[] }>('/api/v1/portal/overview')
      .then((res) => {
        setAllDocs(res.docs || [])
        setAllCommands(res.commands || [])
      })
      .catch(() => {})
    if (!propKBs) {
      apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases')
        .then((r) => setAllKBs(r.items || []))
        .catch(() => {})
    }
    if (!propSkills) {
      apiJSON<{ items: SkillItem[] }>('/api/v1/skills')
        .then((r) => setAllSkills(r.items || []))
        .catch(() => {})
    }
  }, [])

  // Handle prefill from Employee Portal
  useEffect(() => {
    if (prefillPrompt || prefillSkillSlug || (prefillKbIds && prefillKbIds.length > 0)) {
      if (prefillPrompt) setPrompt(prefillPrompt)
      if (prefillSkillSlug) {
        const sk = allSkills.find((s) => s.slug === prefillSkillSlug)
        setScopedSkills([{ slug: prefillSkillSlug, name: sk?.name || prefillSkillSlug }])
      }
      if (prefillKbIds && prefillKbIds.length > 0) {
        setScopedKBs(
          prefillKbIds.map((id) => ({ id, name: allKBs.find((k) => k.id === id)?.name || id })),
        )
      }
      onConsumedPrefill?.()
    }
  }, [prefillPrompt, prefillSkillSlug, prefillKbIds])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [events, streamingText, streamingThinking])

  async function handleFileUpload(file: File) {
    const sid = sessionId || `sess-${Date.now().toString(36)}`
    streamingSessionRef.current = sid
    if (!sessionId) onSessionChange(sid)
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/v1/sessions/${sid}/upload`, {
        method: 'POST',
        headers: apiHeaders(),
        body: fd,
      })
      if (res.ok) {
        const data = await res.json()
        if (data.is_image && data.object_key && data.image_url) {
          setUploadedImages((prev) => [
            ...prev,
            { filename: data.filename, object_key: data.object_key, image_url: data.image_url },
          ])
          showToast(`已添加图片 ${data.filename}（将直通多模态视觉模型识别）`)
        } else {
          setUploadedFiles((prev) => [...prev, data.filename])
        }
      }
    } finally {
      setUploading(false)
    }
  }

  function handlePaste(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const file = it.getAsFile()
        if (file) {
          e.preventDefault()
          const ext = file.type.split('/')[1] || 'png'
          const named = new File([file], `paste-${Date.now()}.${ext}`, { type: file.type })
          handleFileUpload(named)
          break
        }
      }
    }
  }

  async function handleSend(overridePrompt?: string) {
    const text = (overridePrompt ?? prompt).trim()
    if ((!text && uploadedImages.length === 0) || running) return
    const effectiveText = text || '请结合这张图片分析其中的核心信息、文字与数据。'
    setRunning(true)
    setPickerMode('none')
    if (!overridePrompt) setPrompt('')

    const sid = sessionId || `sess-${Date.now().toString(36)}`
    streamingSessionRef.current = sid
    if (!sessionId) onSessionChange(sid)

    const enrichedPrompt =
      uploadedFiles.length > 0
        ? `${effectiveText}\n\n[已上传到沙箱 /workspace/uploads/ 的附件: ${uploadedFiles.join(', ')}]`
        : effectiveText

    const sendImageKeys = uploadedImages.map((im) => im.object_key)
    const sendImageURLs = uploadedImages.map((im) => im.image_url)

    onEventsChange((prev) => [
      ...prev,
      {
        type: 'user',
        content: enrichedPrompt,
        metadata: sendImageURLs.length > 0 ? { images: sendImageURLs } : undefined,
      },
    ])
    setUploadedFiles([])
    setUploadedImages([])

    const ac = new AbortController()
    abortRef.current = ac

    try {
      const res = await fetch('/api/v1/chat/stream', {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        signal: ac.signal,
        body: JSON.stringify({
          session_id: sid,
          agent_id: agent?.id || '',
          model_provider_id: modelProviderId || '',
          prompt: enrichedPrompt,
          channel: 'web',
          image_keys: sendImageKeys,
          image_urls: sendImageURLs,
          scoped_kb_ids: scopedKBs.map((k) => k.id),
          scoped_doc_ids: scopedDocs.map((d) => d.id),
          preferred_skill_slugs: scopedSkills.map((s) => s.slug),
          permission_mode: permMode,
          thinking_effort: deepThinking ? 'high' : 'auto',
        }),
      })
      if (!res.ok) {
        let errText = `请求被拒绝 (HTTP ${res.status})`
        try {
          const j = await res.json()
          if (j?.error) errText = String(j.error)
        } catch {}
        onEventsChange((prev) => [...prev, { type: 'error', content: errText }])
        return
      }
      const reader = res.body?.getReader()
      const decoder = new TextDecoder()
      if (!reader) return

      setStreamingText('')
      setStreamingThinking('')
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const frames = buffer.split('\n\n')
        buffer = frames.pop() ?? ''
        for (const frame of frames) {
          const dataLine = frame.split('\n').find((l) => l.startsWith('data: '))
          if (!dataLine) continue
          const parsed = JSON.parse(dataLine.slice(6)) as AgentEvent
          if (parsed.type === 'session' && parsed.content) {
            onSessionChange(parsed.content)
          } else if ((parsed.type as string) === 'message_delta' && parsed.content) {
            setStreamingText((prev) => prev + parsed.content)
          } else if ((parsed.type as string) === 'thinking_delta' && parsed.content) {
            setStreamingThinking((prev) => prev + parsed.content)
          } else if (parsed.type === 'user' && parsed.metadata?.steered) {
            setPendingSteers((prev) => prev.filter((s) => s !== parsed.content))
            onEventsChange((prev) => [...prev, parsed])
          } else if (parsed.type !== 'user') {
            if (parsed.type === 'message' || parsed.type === 'tool_call' || parsed.type === 'done' || parsed.type === 'error') {
              setStreamingText('')
            }
            if (parsed.type === 'thinking' || parsed.type === 'message' || parsed.type === 'done' || parsed.type === 'error') {
              setStreamingThinking('')
            }
            onEventsChange((prev) => [...prev, parsed])
          }
        }
      }
      setStreamingText('')
      setStreamingThinking('')
      onCompleted?.()
    } catch (err: any) {
      setStreamingText('')
      setStreamingThinking('')
      if (err?.name !== 'AbortError') {
        onEventsChange((prev) => [
          ...prev,
          { type: 'error', content: `请求失败: ${err?.message ?? '无法连接后端'}` },
        ])
      }
    } finally {
      abortRef.current = null
      streamingSessionRef.current = null
      setPendingSteers([])
      setRunning(false)
    }
  }

  async function submitFeedback(traceId: string, rating: 'up' | 'down') {
    await apiJSON(`/api/v1/traces/${traceId}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ rating }),
    })
    setFeedbackMap((prev) => ({ ...prev, [traceId]: rating }))
    showToast(rating === 'up' ? '已记录点赞反馈至 Trace' : '已记录踩反馈至 Trace')
  }

  async function forkAtSeq(seq?: number) {
    if (!sessionId) return
    const res = await apiJSON<{ id: string; title: string }>(`/api/v1/sessions/${sessionId}/fork`, {
      method: 'POST',
      body: JSON.stringify({ up_to_seq: seq || 0 }),
    })
    showToast(`已创建分支会话：${res.title}`)
    onForkedSession?.(res.id)
  }

  async function rewindToSeq(seq?: number) {
    if (!sessionId || !seq) return
    if (!confirm('确认将当前会话回滚到此轮回复？该轮之后的消息将被移除。')) return
    await apiJSON(`/api/v1/sessions/${sessionId}/rewind`, {
      method: 'POST',
      body: JSON.stringify({ up_to_seq: seq }),
    })
    const evRes = await apiJSON<{ items: AgentEvent[] }>(`/api/v1/sessions/${sessionId}/events`)
    onEventsChange(evRes.items || [])
    showToast('会话已回滚至指定轮次')
  }

  async function saveAnswerToKB() {
    if (!saveKbContent || !saveKbTargetId) return
    const fn = (saveKbFilename.trim() || `AI精选沉淀-${new Date().toISOString().slice(0, 10)}`) + '.md'
    await apiJSON(`/api/v1/knowledge-bases/${saveKbTargetId}/documents`, {
      method: 'POST',
      body: JSON.stringify({ filename: fn, content: saveKbContent }),
    })
    setSaveKbContent(null)
    showToast(`回答已切片向量化并存入知识库：${fn}`)
  }

  function handlePromptChange(v: string) {
    setPrompt(v)
    if (v.startsWith('/') && !v.includes(' ')) {
      setPickerMode('command')
      setPickerFilter(v.slice(1).toLowerCase())
    } else if (v.endsWith('@')) {
      setPickerMode('mention')
      setPickerFilter('')
    } else if (pickerMode === 'command' && !v.startsWith('/')) {
      setPickerMode('none')
    }
  }

  const blocks = buildDisplayBlocks(events)

  return (
    <div className="relative flex h-full bg-white">
      <div className="flex min-w-0 flex-1 flex-col">
        {headerTitle && (
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[#1D2129]">{headerTitle}</span>
              {sessionId && (
                <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] text-[#86909C]">
                  {sessionId}
                </span>
              )}
            </div>
            <button
              onClick={() => {
                onSessionChange('')
                onEventsChange([])
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[#4E5969] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空对话
            </button>
          </div>
        )}

        {actionToast && (
          <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-center text-xs font-medium text-emerald-700">
            {actionToast}
          </div>
        )}

        {/* Messages Scroll Area */}
        <div className="flex-1 overflow-y-auto bg-[#FAFBFC] px-4 py-5">
          <div className={`mx-auto space-y-3.5 ${compact ? 'max-w-full' : 'max-w-3xl'}`}>
            {blocks.length === 0 ? (
              <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                    style={{ backgroundColor: agent?.avatar_color || '#047857' }}
                  >
                    {(agent?.name || 'AI').slice(0, 1)}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1D2129]">
                      {agent?.name ?? 'CorpDock 企业智能体'}
                    </div>
                    <div className="mt-0.5 text-xs text-[#4E5969]">
                      {agent?.welcome_message || '你好！输入 @ 可限定知识库/文档/技能，输入 / 可唤起团队快捷指令。'}
                    </div>
                  </div>
                </div>
                <div className={`mt-4 grid gap-2 ${compact ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
                  {(agent?.starter_prompts?.length
                    ? agent.starter_prompts
                    : [
                        '在沙箱中生成一份 Q4 模拟销售数据 Excel 和可视化 HTML 报告',
                        '查询公司 2026 年北京出差住宿和餐补报销标准',
                      ]
                  ).map((sp, i) => (
                    <button
                      key={i}
                      onClick={() => handleSend(sp)}
                      className="flex items-start gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2.5 text-left text-xs text-[#1D2129] transition hover:border-[#047857]/50 hover:bg-[#E6F4EE]/50"
                    >
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#065F46]" />
                      <span>{sp}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              blocks.map((b, idx) => {
                if (b.kind === 'user') {
                  return (
                    <div key={idx} className="flex justify-end">
                      <div className={`max-w-[82%] space-y-2 rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                        b.steered
                          ? 'border border-amber-300 bg-amber-50 text-amber-950'
                          : 'bg-[#E6F4EE] text-[#14532D]'
                      }`}>
                        {b.steered && (
                          <div className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            <Zap className="h-3 w-3" />
                            运行中插话纠偏
                          </div>
                        )}
                        {b.images && b.images.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {b.images.map((u, imi) => (
                              <a key={imi} href={u} target="_blank" rel="noreferrer" className="block">
                                <img
                                  src={u}
                                  alt={`upload-${imi + 1}`}
                                  className="max-h-44 max-w-[260px] rounded-lg border border-[#A7D7C0] bg-white object-contain"
                                />
                              </a>
                            ))}
                          </div>
                        )}
                        <div>{b.content}</div>
                      </div>
                    </div>
                  )
                }
                if (b.kind === 'thinking') {
                  return <ThinkingCard key={idx} content={b.content} />
                }
                if (b.kind === 'tool') {
                  return <ToolInspectorCard key={idx} block={b} />
                }
                if (b.kind === 'artifact') {
                  const art = b.artifact
                  const fn = String(art.filename || '')
                  const lowerFn = fn.toLowerCase()
                  const isHtml = lowerFn.endsWith('.html') || lowerFn.endsWith('.htm')
                  const isXlsx = lowerFn.endsWith('.xlsx')
                  const isImage =
                    /\.(png|jpe?g|webp|gif|svg)$/i.test(lowerFn) ||
                    String(art.mime_type || '').startsWith('image/')
                  const downloadUrl = String(art.download_url || '')
                  const artId = String(art.id || '')

                  const closePreview = () => {
                    if (previewUrl?.revokeOnClose && previewUrl.url) {
                      URL.revokeObjectURL(previewUrl.url)
                    }
                    setPreviewUrl(null)
                  }

                  const openHtmlPreview = async () => {
                    try {
                      const blob = await fetchBlobUrlWithAuth(`${downloadUrl}?inline=1`)
                      setPreviewUrl({
                        title: fn,
                        kind: 'html',
                        url: blob,
                        revokeOnClose: true,
                        downloadUrl,
                      })
                    } catch {
                      showToast('无法加载产物预览')
                    }
                  }

                  const openXlsxPreview = async () => {
                    if (!artId) return
                    try {
                      const data = await apiJSON<{
                        previewable: boolean
                        language: string
                        sheets?: XLSXSheetPreview[]
                      }>(`/api/v1/artifacts/${artId}/preview`)
                      if (data.sheets && data.sheets.length > 0) {
                        setPreviewUrl({
                          title: fn,
                          kind: 'xlsx',
                          sheets: data.sheets,
                          activeSheet: 0,
                          downloadUrl,
                        })
                      } else {
                        showToast('该 Excel 文件暂无可预览工作表')
                      }
                    } catch {
                      showToast('Excel 预览加载失败，请直接下载查看')
                    }
                  }

                  void closePreview
                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#A7D7C0] bg-[#F2FAF6] px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E6F4EE] text-[#047857]">
                            {isXlsx || lowerFn.endsWith('.csv') ? (
                              <FileSpreadsheet className="h-5 w-5" />
                            ) : (
                              <FileText className="h-5 w-5" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-[#1D2129]">{fn}</div>
                            <div className="text-[11px] text-[#4E5969]">
                              隔离沙箱产物 · {formatBytes(Number(art.size_bytes || 0))}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {isHtml && (
                            <button
                              type="button"
                              onClick={openHtmlPreview}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#D9D9D9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1D2129] hover:border-[#047857] hover:text-[#065F46]"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              预览网页
                            </button>
                          )}
                          {isXlsx && artId && (
                            <button
                              type="button"
                              onClick={openXlsxPreview}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#D9D9D9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1D2129] hover:border-[#047857] hover:text-[#065F46]"
                            >
                              <Table2 className="h-3.5 w-3.5" />
                              预览表格
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              downloadWithAuth(downloadUrl, fn).catch(() => showToast('文件下载失败'))
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#065F46]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            下载
                          </button>
                        </div>
                      </div>
                      {isImage && downloadUrl && (
                        <AuthImageThumb
                          url={`${downloadUrl}?inline=1`}
                          alt={fn}
                          onOpen={(blob) =>
                            setPreviewUrl({
                              title: fn,
                              kind: 'image',
                              url: blob,
                              revokeOnClose: false,
                              downloadUrl,
                            })
                          }
                        />
                      )}
                    </div>
                  )
                }
                if (b.kind === 'approval') {
                  return <ApprovalCard key={idx} content={b.content} meta={b.meta} onResolved={onCompleted} />
                }
                if (b.kind === 'done_meta') {
                  return (
                    <div key={idx} className="flex flex-wrap items-center gap-2 text-[11px] text-[#86909C]">
                      <span className="rounded bg-[#F2F3F5] px-2 py-0.5 font-mono text-[#4E5969]">
                        {String(b.meta.version || 'V1.0')} · {String(b.meta.model || 'local')}
                      </span>
                      <span className="font-mono">
                        Tokens: {Number(b.meta.total_tokens || 0)} ({Number(b.meta.prompt_tokens || 0)} in /{' '}
                        {Number(b.meta.completion_tokens || 0)} out)
                      </span>
                      <span className="font-mono text-[#065F46]">
                        消耗 {Number(b.meta.cost_credits || 0).toFixed(4)} 积分
                      </span>
                      <span className="font-mono">Trace: {String(b.meta.trace_id)}</span>
                    </div>
                  )
                }
                if (b.kind === 'error') {
                  return (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-xl border border-[#FFCCC7] bg-[#FFF2F0] p-3 text-xs text-[#CF1322]"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{b.content}</span>
                    </div>
                  )
                }

                // Assistant Message with Citations + Flagship Action Toolbar
                const fb = b.traceId ? feedbackMap[b.traceId] : undefined
                return (
                  <div key={idx} className="space-y-1.5">
                    <div className="flex items-center gap-2 text-[11px] font-medium text-[#86909C]">
                      <span>{agent?.name || 'AI 智能助理'}</span>
                      {Number(b.meta?.redacted_count || 0) > 0 && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                          DLP 已脱敏 {b.meta?.redacted_count} 处敏感信息
                        </span>
                      )}
                    </div>
                    <div className="rounded-xl border border-[#EAECEF] bg-white px-4 py-3 text-sm leading-relaxed text-[#1D2129] shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                      <RichMarkdown content={b.content} />

                      {/* Interactive ask_user Clarification Quick-Reply Chips */}
                      {b.meta?.ask_user && Array.isArray(b.meta.ask_user.options) && b.meta.ask_user.options.length > 0 && (
                        <div className="mt-3 rounded-xl border border-[#A7D7C0] bg-[#F2FAF6] p-3">
                          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#065F46]">
                            <Sparkles className="h-3.5 w-3.5 text-[#047857]" />
                            请点击一项快速确认（或在下方直接回复补充说明）
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {(b.meta.ask_user.options as string[]).map((opt, oi) => (
                              <button
                                key={oi}
                                type="button"
                                disabled={running}
                                onClick={() => handleSend(`我选择：${opt}`)}
                                className="rounded-lg border border-[#A7D7C0] bg-white px-3 py-1.5 text-xs font-medium text-[#065F46] transition hover:border-[#047857] hover:bg-[#047857] hover:text-white disabled:opacity-50"
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Clickable [1][2] Citation Badges */}
                      {b.citations && b.citations.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#F2F3F5] pt-2.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#86909C]">
                            <BookOpen className="h-3 w-3 text-[#047857]" />
                            引用溯源：
                          </span>
                          {b.citations.map((c, ci) => (
                            <button
                              key={c.chunk_id || ci}
                              onClick={() => setActiveCitations({ list: b.citations!, selectedIdx: ci })}
                              className="inline-flex items-center gap-1 rounded-md border border-[#A7D7C0] bg-[#E6F4EE] px-2 py-0.5 text-[11px] font-medium text-[#065F46] transition hover:bg-[#D1EAE0]"
                            >
                              <span className="font-mono font-bold">[{c.index}]</span>
                              <span className="max-w-[160px] truncate">{c.title}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Answer Action Toolbar (Copy / Feedback / Save-to-KB / Fork / Rewind) */}
                      {!compact && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#F2F3F5] pt-2 text-[11px] text-[#86909C]">
                          <button
                            onClick={() => {
                              navigator.clipboard?.writeText(b.content)
                              setCopiedIdx(idx)
                              setTimeout(() => setCopiedIdx(null), 1500)
                            }}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#F2F3F5] hover:text-[#1D2129]"
                          >
                            {copiedIdx === idx ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                            {copiedIdx === idx ? '已复制' : '复制'}
                          </button>

                          {b.traceId && (
                            <>
                              <button
                                onClick={() => submitFeedback(b.traceId!, 'up')}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                                  fb === 'up'
                                    ? 'bg-emerald-50 font-medium text-emerald-700'
                                    : 'hover:bg-[#F2F3F5] hover:text-[#1D2129]'
                                }`}
                                title="点赞此回答"
                              >
                                <ThumbsUp className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => submitFeedback(b.traceId!, 'down')}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                                  fb === 'down'
                                    ? 'bg-rose-50 font-medium text-rose-600'
                                    : 'hover:bg-[#F2F3F5] hover:text-[#1D2129]'
                                }`}
                                title="反馈回答不准确"
                              >
                                <ThumbsDown className="h-3 w-3" />
                              </button>
                            </>
                          )}

                          <button
                            onClick={() => {
                              // Find the most recent user prompt before this message and re-run
                              for (let u = idx - 1; u >= 0; u--) {
                                const blk = blocks[u]
                                if (blk.kind === 'user') {
                                  handleSend(blk.content)
                                  break
                                }
                              }
                            }}
                            disabled={running}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#F2F3F5] hover:text-[#065F46] disabled:opacity-40"
                            title="用上一条提问重新生成"
                          >
                            <RefreshCw className="h-3 w-3" />
                            重新生成
                          </button>

                          <button
                            onClick={() => {
                              setSaveKbContent(b.content)
                              setSaveKbTargetId(allKBs[0]?.id || '')
                              setSaveKbFilename(`知识沉淀-${new Date().toISOString().slice(0, 10)}`)
                            }}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#F2F3F5] hover:text-[#065F46]"
                          >
                            <BookMarked className="h-3 w-3" />
                            存入知识库
                          </button>

                          {sessionId && (
                            <>
                              <button
                                onClick={() => forkAtSeq(b.seq)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#F2F3F5] hover:text-[#065F46]"
                                title="从此轮回复分叉出新会话"
                              >
                                <GitFork className="h-3 w-3" />
                                分叉会话
                              </button>
                              {b.seq && (
                                <button
                                  onClick={() => rewindToSeq(b.seq)}
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-[#F2F3F5] hover:text-amber-700"
                                  title="回滚到此轮回复"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  回滚到此轮
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })
            )}

            {/* Live Token-by-Token SSE Streaming Thinking & Reply */}
            {streamingThinking && (
              <div className="rounded-xl border border-[#A7D7C0] bg-[#F8FAFC] p-3 text-xs">
                <div className="mb-1.5 flex items-center gap-2 font-medium text-[#065F46]">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#047857]" />
                  正在实时深度思考...
                </div>
                <div className="max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed text-[#4E5969]">
                  {streamingThinking}
                  <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-[#047857]/70 align-middle" />
                </div>
              </div>
            )}

            {streamingText && (
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[11px] font-medium text-[#86909C]">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                  <span>{agent?.name || 'AI 智能助理'} · 实时流式输出中</span>
                </div>
                <div className="rounded-xl border border-[#A7D7C0] bg-white px-4 py-3 text-sm leading-relaxed text-[#1D2129] shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                  <RichMarkdown content={streamingText} />
                  <span className="inline-block h-4 w-1.5 animate-pulse bg-[#047857] align-middle" />
                </div>
              </div>
            )}

            {running && !streamingText && !streamingThinking && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2 text-xs text-[#4E5969]">
                <span className="h-2 w-2 animate-ping rounded-full bg-[#047857]" />
                智能体正在规划并请求模型首字响应...
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Composer with @Mentions, /Commands, Permission Mode & Deep Thinking */}
        <div className="relative border-t border-[#E5E7EB] bg-white p-3.5">
          <div className={`mx-auto ${compact ? 'max-w-full' : 'max-w-3xl'}`}>
            {/* Floating @Mention or /Command Popover */}
            {pickerMode !== 'none' && (
              <div className="mb-2 max-h-60 overflow-y-auto rounded-xl border border-[#A7D7C0] bg-white p-2.5 text-xs shadow-lg">
                <div className="mb-2 flex items-center justify-between border-b border-[#F2F3F5] pb-1.5">
                  <span className="font-semibold text-[#065F46]">
                    {pickerMode === 'command'
                      ? '选择企业 / 快捷指令模板'
                      : '通过 @ 显式限定本轮知识库、具体文档或企业技能'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="chat-picker-filter"
                      name="picker_filter"
                      aria-label="筛选指令、知识库或技能"
                      value={pickerFilter}
                      onChange={(e) => setPickerFilter(e.target.value)}
                      placeholder="筛选..."
                      className="h-6 w-32 rounded border border-[#E5E7EB] px-2 text-[11px]"
                    />
                    <button
                      type="button"
                      aria-label="关闭快捷选择浮层"
                      onClick={() => setPickerMode('none')}
                      className="text-[#86909C] hover:text-[#1D2129]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {pickerMode === 'command' ? (
                  <div className="space-y-1">
                    {allCommands
                      .filter(
                        (c) =>
                          !pickerFilter ||
                          c.name.toLowerCase().includes(pickerFilter) ||
                          c.description.toLowerCase().includes(pickerFilter),
                      )
                      .map((c) => (
                        <button
                          key={c.id}
                          onClick={() => {
                            setPrompt(c.prompt_template)
                            if (c.kb_ids?.length) {
                              setScopedKBs(
                                c.kb_ids.map((id) => ({
                                  id,
                                  name: allKBs.find((k) => k.id === id)?.name || id,
                                })),
                              )
                            }
                            setPickerMode('none')
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-[#E6F4EE]"
                        >
                          <div>
                            <span className="font-mono font-semibold text-[#065F46]">/{c.name}</span>
                            <span className="ml-2 text-[#4E5969]">{c.description}</span>
                          </div>
                          <span className="text-[10px] text-[#86909C]">点击填充</span>
                        </button>
                      ))}
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <div className="mb-1 font-semibold text-[#4E5969]">@知识库</div>
                      <div className="space-y-1">
                        {allKBs
                          .filter((k) => !pickerFilter || k.name.toLowerCase().includes(pickerFilter))
                          .map((k) => (
                            <button
                              key={k.id}
                              onClick={() => {
                                if (!scopedKBs.some((x) => x.id === k.id)) {
                                  setScopedKBs((p) => [...p, { id: k.id, name: k.name }])
                                }
                                setPrompt((p) => p.replace(/@$/, ''))
                                setPickerMode('none')
                              }}
                              className="flex w-full items-center gap-1.5 truncate rounded px-2 py-1 text-left hover:bg-[#E6F4EE] hover:text-[#065F46]"
                            >
                              <Database className="h-3 w-3 shrink-0" />
                              <span className="truncate">{k.name}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 font-semibold text-[#4E5969]">@具体文档</div>
                      <div className="space-y-1">
                        {allDocs
                          .filter((d) => !pickerFilter || d.filename.toLowerCase().includes(pickerFilter))
                          .slice(0, 8)
                          .map((d) => (
                            <button
                              key={d.id}
                              onClick={() => {
                                if (!scopedDocs.some((x) => x.id === d.id)) {
                                  setScopedDocs((p) => [...p, { id: d.id, name: d.filename }])
                                }
                                setPrompt((p) => p.replace(/@$/, ''))
                                setPickerMode('none')
                              }}
                              className="flex w-full items-center gap-1.5 truncate rounded px-2 py-1 text-left hover:bg-[#E6F4EE] hover:text-[#065F46]"
                            >
                              <FileText className="h-3 w-3 shrink-0" />
                              <span className="truncate">{d.filename}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 font-semibold text-[#4E5969]">@企业技能</div>
                      <div className="space-y-1">
                        {allSkills
                          .filter(
                            (s) =>
                              s.enabled &&
                              (!pickerFilter ||
                                s.name.toLowerCase().includes(pickerFilter) ||
                                s.slug.toLowerCase().includes(pickerFilter)),
                          )
                          .slice(0, 8)
                          .map((s) => (
                            <button
                              key={s.id}
                              onClick={() => {
                                if (!scopedSkills.some((x) => x.slug === s.slug)) {
                                  setScopedSkills((p) => [...p, { slug: s.slug, name: s.name }])
                                }
                                setPrompt((p) => p.replace(/@$/, ''))
                                setPickerMode('none')
                              }}
                              className="flex w-full items-center gap-1.5 truncate rounded px-2 py-1 text-left hover:bg-violet-50 hover:text-violet-700"
                            >
                              <Sparkles className="h-3 w-3 shrink-0" />
                              <span className="truncate">{s.name}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Active Mention, Image Preview & Upload Chips */}
            {(scopedKBs.length > 0 || scopedDocs.length > 0 || scopedSkills.length > 0 || uploadedFiles.length > 0 || uploadedImages.length > 0) && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                {uploadedImages.map((im, i) => (
                  <div
                    key={im.object_key || i}
                    className="group relative flex items-center gap-1.5 rounded-lg border border-[#A7D7C0] bg-[#F2FAF6] p-1 pr-2 text-[11px] text-[#065F46]"
                  >
                    <img
                      src={im.image_url}
                      alt={im.filename}
                      className="h-9 w-9 rounded object-cover border border-[#A7D7C0] bg-white"
                    />
                    <span className="max-w-[120px] truncate font-medium">{im.filename}</span>
                    <button
                      type="button"
                      onClick={() => setUploadedImages((p) => p.filter((_, idx) => idx !== i))}
                      className="rounded p-0.5 text-[#065F46]/70 hover:bg-[#D1EAE0] hover:text-[#065F46]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {scopedKBs.map((k) => (
                  <span
                    key={k.id}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] text-blue-700"
                  >
                    <Database className="h-3 w-3" />@{k.name}
                    <button onClick={() => setScopedKBs((p) => p.filter((x) => x.id !== k.id))}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {scopedDocs.map((d) => (
                  <span
                    key={d.id}
                    className="inline-flex items-center gap-1 rounded-md border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[11px] text-cyan-800"
                  >
                    <FileText className="h-3 w-3" />@{d.name}
                    <button onClick={() => setScopedDocs((p) => p.filter((x) => x.id !== d.id))}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {scopedSkills.map((s) => (
                  <span
                    key={s.slug}
                    className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] text-violet-700"
                  >
                    <Sparkles className="h-3 w-3" />@{s.name}
                    <button onClick={() => setScopedSkills((p) => p.filter((x) => x.slug !== s.slug))}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {uploadedFiles.map((f, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 rounded-md border border-[#047857]/30 bg-[#E6F4EE] px-2 py-0.5 text-[11px] text-[#065F46]"
                  >
                    <Paperclip className="h-3 w-3" />
                    /workspace/uploads/{f}
                  </span>
                ))}
              </div>
            )}

            {/* Mode Control Strip */}
            {!compact && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setPickerMode(pickerMode === 'mention' ? 'none' : 'mention')}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] px-2 py-0.5 text-[#4E5969] hover:border-[#047857] hover:text-[#065F46]"
                  >
                    <AtSign className="h-3 w-3" />
                    @知识库 / 技能
                  </button>
                  <button
                    onClick={() => setPickerMode(pickerMode === 'command' ? 'none' : 'command')}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] px-2 py-0.5 text-[#4E5969] hover:border-[#047857] hover:text-[#065F46]"
                  >
                    <Slash className="h-3 w-3" />
                    /快捷指令
                  </button>
                  <button
                    onClick={() => setDeepThinking((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                      deepThinking
                        ? 'border-indigo-300 bg-indigo-50 font-medium text-indigo-700'
                        : 'border-[#E5E7EB] text-[#4E5969]'
                    }`}
                  >
                    <Cpu className="h-3 w-3" />
                    深度思考{deepThinking ? ' ON' : ''}
                  </button>
                </div>

                {canEnableFullAccess ? (
                  <button
                    onClick={() => {
                      if (permMode === 'default_safe') setConfirmFullModal(true)
                      else setPermMode('default_safe')
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                      permMode === 'full_access'
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {permMode === 'full_access' ? (
                      <>
                        <ShieldAlert className="h-3 w-3" />
                        允许完全访问 (点击切回默认)
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-3 w-3" />
                        默认安全权限
                      </>
                    )}
                  </button>
                ) : (
                  <span
                    title="默认安全权限（开启完全访问免审批模式仅限部门主管或企业超级管理员）"
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700"
                  >
                    <ShieldCheck className="h-3 w-3" />
                    默认安全权限
                  </span>
                )}
              </div>
            )}

            {/* Pending Mid-Run Steer Indicator */}
            {running && pendingSteers.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-1.5 text-[11px] text-amber-900">
                <Zap className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="font-medium">待生效实时纠偏 ({pendingSteers.length})：</span>
                <span className="truncate text-amber-800">{pendingSteers[pendingSteers.length - 1]}</span>
              </div>
            )}

            {/* Main Input Box */}
            <div className="flex items-center gap-2 rounded-xl border border-[#DCE0E6] bg-white px-2.5 py-1.5 focus-within:border-[#047857] focus-within:ring-2 focus-within:ring-[#047857]/15">
              <input
                id="chat-file-upload"
                name="chat_file_upload"
                aria-label="上传附件到沙箱"
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) handleFileUpload(file)
                  e.target.value = ''
                }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                title="上传附件到沙箱 /workspace/uploads/"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4E5969] hover:bg-[#F2F3F5] hover:text-[#065F46]"
              >
                <Paperclip className="h-4 w-4" />
              </button>
              <input
                id="chat-prompt-input"
                name="chat_prompt"
                aria-label="输入问题或指令"
                value={prompt}
                onChange={(e) => handlePromptChange(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    if (running) handleSteer()
                    else handleSend()
                  }
                }}
                placeholder={
                  running
                    ? '智能体执行中，可直接输入补充要求并回车「插话纠偏」...'
                    : '输入问题，可直接 Cmd+V 粘贴截图识图，或输入 @ 知识库、/ 指令...'
                }
                className="flex-1 bg-transparent text-sm text-[#1D2129] placeholder-[#86909C] outline-none"
              />
              {running ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  {prompt.trim() && (
                    <button
                      type="button"
                      onClick={handleSteer}
                      disabled={steeringBusy}
                      title="不中断当前任务，在下一轮思考前注入你的补充要求"
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-medium text-white transition hover:bg-amber-600 disabled:opacity-60"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      插话纠偏
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stopStreaming}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 text-xs font-medium text-rose-600 transition hover:bg-rose-100"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    停止
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => handleSend()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 text-xs font-medium text-white transition hover:bg-[#065F46]"
                >
                  <Send className="h-3.5 w-3.5" />
                  发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right-Side Clickable Citation Source Drawer (Multimodal Image + Parent-Child Ready) */}
      {activeCitations && (
        <aside className="flex w-96 shrink-0 flex-col border-l border-[#EAECEF] bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-[#EAECEF] px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1D2129]">
              <BookOpen className="h-4 w-4 text-[#047857]" />
              知识库引用溯源 ({activeCitations.list.length} 条)
            </div>
            <button
              onClick={() => setActiveCitations(null)}
              className="rounded p-1 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
            {activeCitations.list.map((c, i) => {
              const selected = activeCitations.selectedIdx === i
              return (
                <div
                  key={c.chunk_id || i}
                  onClick={() => setActiveCitations({ ...activeCitations, selectedIdx: i })}
                  className={`cursor-pointer space-y-2 rounded-xl border p-3.5 transition ${
                    selected ? 'border-[#047857] bg-[#E6F4EE]/35' : 'border-[#EAECEF] bg-white hover:border-[#047857]/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-all font-mono font-bold text-[#065F46]">[{c.index}] {c.title}</span>
                    <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                      {c.parent_resolved && (
                        <span className="shrink-0 whitespace-nowrap rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                          父块
                        </span>
                      )}
                      <span className="shrink-0 whitespace-nowrap rounded bg-[#E6F4EE] px-1.5 py-0.5 font-mono text-[10px] text-[#065F46]">
                        {c.score.toFixed(2)} · {c.match_type}
                      </span>
                    </div>
                  </div>
                  {c.heading_path && (
                    <div className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                      章节：§ {c.heading_path}
                    </div>
                  )}
                  {c.image_url && (
                    <a href={c.image_url} target="_blank" rel="noreferrer" className="block">
                      <img
                        src={c.image_url}
                        alt={c.title}
                        className="max-h-44 w-full rounded-lg border border-[#EAECEF] bg-[#FAFAFA] object-contain"
                      />
                    </a>
                  )}
                  <div className="whitespace-pre-wrap leading-relaxed text-[#1D2129]">{c.content}</div>
                  {c.neighbor && (
                    <div className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-2 text-[11px] text-[#4E5969] whitespace-pre-wrap">
                      <div className="mb-0.5 font-semibold text-indigo-700">邻域上下文 (#k±1)</div>
                      {c.neighbor}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-[#86909C]">
                    <span className="truncate">知识库：{c.kb_name} · doc_id: {c.document_id}</span>
                    {c.kb_id && c.document_id && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setCitationDocReader({ kbId: c.kb_id, docId: c.document_id })
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#A7D7C0] bg-white px-2 py-0.5 text-[10px] font-medium text-[#065F46] hover:bg-[#E6F4EE]"
                      >
                        <Eye className="h-2.5 w-2.5" />
                        阅读原文
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </aside>
      )}

      {/* Save Answer to KB Modal */}
      {saveKbContent !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[#1D2129]">将优质回答存入企业知识库</h3>
              <button type="button" aria-label="关闭存入知识库弹窗" onClick={() => setSaveKbContent(null)} className="text-[#86909C]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div>
                <label htmlFor="save-kb-target" className="mb-1 block font-medium text-[#4E5969]">目标知识库</label>
                <select
                  id="save-kb-target"
                  name="save_kb_target"
                  value={saveKbTargetId}
                  onChange={(e) => setSaveKbTargetId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                >
                  {allKBs.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="save-kb-filename" className="mb-1 block font-medium text-[#4E5969]">文档标题</label>
                <input
                  id="save-kb-filename"
                  name="save_kb_filename"
                  value={saveKbFilename}
                  onChange={(e) => setSaveKbFilename(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3">
              <button onClick={() => setSaveKbContent(null)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                取消
              </button>
              <button
                onClick={saveAnswerToKB}
                className="rounded-lg bg-[#047857] px-4 py-1.5 text-xs font-medium text-white"
              >
                立即切片入库
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WorkBuddy Full-Access Risk Confirmation Modal */}
      {confirmFullModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl">
            <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-3.5 text-sm font-semibold text-amber-900">
              <ShieldAlert className="h-4 w-4 text-amber-600" />
              切换至「允许完全访问」模式确认
            </div>
            <div className="space-y-2 p-5 text-xs leading-relaxed text-[#4E5969]">
              <p>
                开启后，智能体在本会话的 Docker 隔离沙箱内可更积极执行多步脚本与文件读写；外部高危写入 MCP 连接器仍受企业管理员策略与审计日志约束。
              </p>
              <p className="font-medium text-amber-800">请确认你了解当前会话的自主执行边界。</p>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3">
              <button onClick={() => setConfirmFullModal(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                保持默认安全模式
              </button>
              <button
                onClick={() => {
                  setPermMode('full_access')
                  setConfirmFullModal(false)
                  if (sessionId) {
                    apiJSON(`/api/v1/sessions/${sessionId}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ permission_mode: 'full_access' }),
                    }).catch(() => {})
                  }
                }}
                className="rounded-lg bg-amber-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
              >
                确认切换
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Artifact Preview Modal (HTML / Image / Excel Table) */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 sm:p-6 backdrop-blur-[2px]">
          <div className="flex h-[84vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3">
              <span className="truncate text-sm font-semibold text-[#1D2129]">
                产物在线预览 · {previewUrl.title}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadWithAuth(previewUrl.downloadUrl, previewUrl.title).catch(() =>
                      showToast('文件下载失败'),
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#065F46]"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载文件
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (previewUrl.revokeOnClose && previewUrl.url) URL.revokeObjectURL(previewUrl.url)
                    setPreviewUrl(null)
                  }}
                  className="rounded-lg p-1 text-[#4E5969] hover:bg-[#F2F3F5]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {previewUrl.kind === 'xlsx' && previewUrl.sheets ? (
              <div className="flex flex-1 flex-col overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F7F8FA] px-4 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {previewUrl.sheets.map((sh, i) => (
                      <button
                        key={sh.name + i}
                        type="button"
                        onClick={() => setPreviewUrl((p) => (p ? { ...p, activeSheet: i } : p))}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                          (previewUrl.activeSheet || 0) === i
                            ? 'bg-[#047857] text-white'
                            : 'bg-white text-[#4E5969] border border-[#E5E7EB] hover:border-[#047857]'
                        }`}
                      >
                        {sh.name} ({sh.total_rows} 行)
                      </button>
                    ))}
                  </div>
                  {previewUrl.sheets[previewUrl.activeSheet || 0]?.truncated && (
                    <span className="text-[11px] text-amber-700">已预览前 120 行，完整数据请下载查看</span>
                  )}
                </div>
                <div className="flex-1 overflow-auto bg-white p-4">
                  {(() => {
                    const sheet = previewUrl.sheets[previewUrl.activeSheet || 0]
                    if (!sheet || sheet.rows.length === 0) {
                      return <div className="py-12 text-center text-xs text-[#86909C]">该工作表暂无数据</div>
                    }
                    const [header, ...bodyRows] = sheet.rows
                    return (
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="bg-[#F2FAF6] text-[#065F46]">
                            <th className="w-10 border border-[#E5E7EB] px-2 py-1.5 text-center font-mono text-[10px] text-[#86909C]">
                              #
                            </th>
                            {header.map((cell, ci) => (
                              <th key={ci} className="whitespace-nowrap border border-[#E5E7EB] px-3 py-2 font-semibold">
                                {cell || `列 ${ci + 1}`}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {bodyRows.map((row, ri) => (
                            <tr key={ri} className={ri % 2 === 1 ? 'bg-[#F9FAFB]' : 'bg-white'}>
                              <td className="border border-[#E5E7EB] px-2 py-1.5 text-center font-mono text-[10px] text-[#86909C]">
                                {ri + 2}
                              </td>
                              {header.map((_, ci) => (
                                <td key={ci} className="whitespace-nowrap border border-[#E5E7EB] px-3 py-1.5 text-[#1D2129]">
                                  {row[ci] ?? ''}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )
                  })()}
                </div>
              </div>
            ) : previewUrl.kind === 'image' && previewUrl.url ? (
              <div className="flex flex-1 items-center justify-center overflow-auto bg-[#F7F8FA] p-6">
                <img
                  src={previewUrl.url}
                  alt={previewUrl.title}
                  className="max-h-full max-w-full rounded-lg border border-[#E5E7EB] bg-white shadow-sm object-contain"
                />
              </div>
            ) : (
              <iframe
                src={previewUrl.url}
                title={previewUrl.title}
                sandbox="allow-scripts"
                className="flex-1 bg-white"
              />
            )}
          </div>
        </div>
      )}
      <DocumentPreviewDrawer
        kbId={citationDocReader?.kbId || ''}
        docId={citationDocReader?.docId || null}
        onClose={() => setCitationDocReader(null)}
      />
    </div>
  )
}
