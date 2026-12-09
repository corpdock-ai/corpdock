import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Paperclip,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react'
import { AgentEvent, AgentItem, formatBytes } from '../lib/api'

interface Props {
  agent?: AgentItem
  modelProviderId?: string
  sessionId: string
  onSessionChange: (id: string) => void
  events: AgentEvent[]
  onEventsChange: React.Dispatch<React.SetStateAction<AgentEvent[]>>
  onCompleted?: () => void
  compact?: boolean
  headerTitle?: string
}

type ToolBlock = {
  kind: 'tool'
  tool: string
  args: string
  result?: string
  meta?: Record<string, any>
  step?: number
}

type DisplayBlock =
  | { kind: 'user'; content: string }
  | { kind: 'thinking'; content: string }
  | ToolBlock
  | { kind: 'approval'; content: string; meta: Record<string, any> }
  | { kind: 'artifact'; artifact: Record<string, any> }
  | { kind: 'message'; content: string; meta?: Record<string, any> }
  | { kind: 'done_meta'; meta: Record<string, any> }
  | { kind: 'error'; content: string }

function buildDisplayBlocks(events: AgentEvent[]): DisplayBlock[] {
  const blocks: DisplayBlock[] = []
  for (const ev of events) {
    if (ev.type === 'user' && ev.content) {
      blocks.push({ kind: 'user', content: ev.content })
    } else if (ev.type === 'thinking' && ev.content) {
      blocks.push({ kind: 'thinking', content: ev.content })
    } else if (ev.type === 'approval_required') {
      blocks.push({ kind: 'approval', content: ev.content || '', meta: ev.metadata || {} })
    } else if (ev.type === 'tool_call') {
      blocks.push({
        kind: 'tool',
        tool: ev.content || String(ev.metadata?.tool ?? 'tool'),
        args: String(ev.metadata?.args ?? JSON.stringify(ev.metadata ?? {}, null, 2)),
        step: Number(ev.metadata?.step ?? 0) || undefined,
      })
    } else if (ev.type === 'tool_result') {
      let attached = false
      for (let i = blocks.length - 1; i >= 0; i--) {
        const b = blocks[i]
        if (b.kind === 'tool' && b.result === undefined) {
          b.result = ev.content ?? ''
          b.meta = ev.metadata
          attached = true
          break
        }
      }
      if (!attached) {
        blocks.push({
          kind: 'tool',
          tool: String(ev.metadata?.tool ?? 'tool'),
          args: '{}',
          result: ev.content ?? '',
          meta: ev.metadata,
        })
      }
    } else if (ev.type === 'artifact' && ev.metadata) {
      blocks.push({ kind: 'artifact', artifact: ev.metadata })
    } else if (ev.type === 'message' && ev.content) {
      blocks.push({ kind: 'message', content: ev.content, meta: ev.metadata })
    } else if (ev.type === 'done' && ev.metadata && ev.metadata.trace_id) {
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved, reviewer_id: 'Leo (企业超管)' }),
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
          <Cpu className="h-3.5 w-3.5 text-[#165DFF]" />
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

function ToolInspectorCard({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'result' | 'args'>('result')
  const [copied, setCopied] = useState(false)
  const done = block.result !== undefined
  const ok = block.meta?.meta?.ok !== false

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
    <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white text-xs shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left transition hover:bg-[#F8FAFC]"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#E8F3FF] text-[#165DFF]">
            <Terminal className="h-3.5 w-3.5" />
          </span>
          <span className="font-mono font-semibold text-[#1D2129]">{block.tool}</span>
          {block.step && (
            <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] font-medium text-[#4E5969]">
              Step {block.step}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
              !done
                ? 'bg-[#E8F3FF] text-[#165DFF]'
                : ok
                  ? 'bg-[#E8FFEA] text-[#00B42A]'
                  : 'bg-[#FFECE8] text-[#F53F3F]'
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
            {!done ? '执行中...' : ok ? '成功 · 点击查看入参/输出' : '执行异常'}
          </span>
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 text-[#86909C]" />
        ) : (
          <ChevronRight className="h-4 w-4 text-[#86909C]" />
        )}
      </button>

      {open && (
        <div className="border-t border-[#E5E7EB] bg-[#F9FAFB]">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-3 pt-1.5">
            <div className="flex gap-1">
              <button
                onClick={() => setTab('result')}
                className={`rounded-t-md px-3 py-1.5 text-[11px] font-medium transition ${
                  tab === 'result'
                    ? 'bg-white text-[#165DFF] border-x border-t border-[#E5E7EB]'
                    : 'text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                返回结果 (Output / Stdout)
              </button>
              <button
                onClick={() => setTab('args')}
                className={`rounded-t-md px-3 py-1.5 text-[11px] font-medium transition ${
                  tab === 'args'
                    ? 'bg-white text-[#165DFF] border-x border-t border-[#E5E7EB]'
                    : 'text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                调用入参 (Arguments)
              </button>
            </div>
            <button
              onClick={copyActive}
              className="mb-1 inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#4E5969] hover:bg-[#E5E7EB]/60"
            >
              {copied ? <Check className="h-3 w-3 text-[#00B42A]" /> : <Copy className="h-3 w-3" />}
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

export default function AgentChatPanel({
  agent,
  modelProviderId,
  sessionId,
  onSessionChange,
  events,
  onEventsChange,
  onCompleted,
  compact = false,
  headerTitle,
}: Props) {
  const [prompt, setPrompt] = useState('')
  const [running, setRunning] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<string[]>([])
  const [previewUrl, setPreviewUrl] = useState<{ title: string; url: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [events])

  async function handleFileUpload(file: File) {
    const sid = sessionId || `sess-${Date.now().toString(36)}`
    if (!sessionId) onSessionChange(sid)
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/v1/sessions/${sid}/upload`, { method: 'POST', body: fd })
      if (res.ok) {
        const data = await res.json()
        setUploadedFiles((prev) => [...prev, data.filename])
      }
    } finally {
      setUploading(false)
    }
  }

  async function handleSend(overridePrompt?: string) {
    const text = (overridePrompt ?? prompt).trim()
    if (!text || running) return
    setRunning(true)
    if (!overridePrompt) setPrompt('')

    const sid = sessionId || `sess-${Date.now().toString(36)}`
    if (!sessionId) onSessionChange(sid)

    const enrichedPrompt =
      uploadedFiles.length > 0
        ? `${text}\n\n[已上传到沙箱 /workspace/uploads/ 的附件: ${uploadedFiles.join(', ')}]`
        : text

    onEventsChange((prev) => [...prev, { type: 'user', content: enrichedPrompt }])
    setUploadedFiles([])

    try {
      const res = await fetch('/api/v1/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sid,
          agent_id: agent?.id || 'agent-analyst',
          model_provider_id: modelProviderId || '',
          prompt: enrichedPrompt,
          channel: 'web',
        }),
      })
      const reader = res.body?.getReader()
      const decoder = new TextDecoder()
      if (!reader) return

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
          } else if (parsed.type !== 'user') {
            onEventsChange((prev) => [...prev, parsed])
          }
        }
      }
      onCompleted?.()
    } catch (err: any) {
      onEventsChange((prev) => [
        ...prev,
        { type: 'error', content: `请求失败: ${err?.message ?? '无法连接后端'}` },
      ])
    } finally {
      setRunning(false)
    }
  }

  const blocks = buildDisplayBlocks(events)

  return (
    <div className="flex h-full flex-col bg-white">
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

      <div className="flex-1 overflow-y-auto px-4 py-5 bg-[#FAFBFC]">
        <div className={`mx-auto space-y-3.5 ${compact ? 'max-w-full' : 'max-w-3xl'}`}>
          {blocks.length === 0 ? (
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                  style={{ backgroundColor: agent?.avatar_color || '#165DFF' }}
                >
                  {(agent?.name || 'AI').slice(0, 1)}
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#1D2129]">
                    {agent?.name ?? 'CorpDock 企业智能体'}
                  </div>
                  <div className="mt-0.5 text-xs text-[#4E5969]">
                    {agent?.welcome_message || '你好！请直接输入任务或点击下方示例开始测试。'}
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
                    className="flex items-start gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-2.5 text-left text-xs text-[#1D2129] transition hover:border-[#165DFF]/50 hover:bg-[#EDF2FE]/50"
                  >
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#165DFF]" />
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
                    <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#DBEAFE] px-4 py-2.5 text-sm leading-relaxed text-[#1E3A8A] whitespace-pre-wrap">
                      {b.content}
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
                const isHtml = String(art.filename || '').endsWith('.html')
                return (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded-xl border border-[#B7EB8F] bg-[#F6FFED] px-4 py-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#00B42A]/10 text-[#00B42A]">
                        {String(art.filename).endsWith('.xlsx') ? (
                          <FileSpreadsheet className="h-5 w-5" />
                        ) : (
                          <FileText className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[#1D2129]">
                          {art.filename}
                        </div>
                        <div className="text-[11px] text-[#4E5969]">
                          隔离沙箱产物 · {formatBytes(Number(art.size_bytes || 0))}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {isHtml && (
                        <button
                          onClick={() =>
                            setPreviewUrl({
                              title: art.filename,
                              url: `${art.download_url}?inline=1`,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[#D9D9D9] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          预览
                        </button>
                      )}
                      <a
                        href={art.download_url}
                        download={art.filename}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#165DFF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0E42D2]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        下载
                      </a>
                    </div>
                  </div>
                )
              }
              if (b.kind === 'approval') {
                return <ApprovalCard key={idx} content={b.content} meta={b.meta} onResolved={onCompleted} />
              }
              if (b.kind === 'done_meta') {
                return (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center gap-2 text-[11px] text-[#86909C]"
                  >
                    <span className="rounded bg-[#F2F3F5] px-2 py-0.5 font-mono text-[#4E5969]">
                      {String(b.meta.version || 'V1.0')} · {String(b.meta.model || 'local')}
                    </span>
                    <span className="font-mono">
                      Tokens: {Number(b.meta.total_tokens || 0)} ({Number(b.meta.prompt_tokens || 0)} in / {Number(b.meta.completion_tokens || 0)} out)
                    </span>
                    <span className="font-mono text-[#165DFF]">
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
              return (
                <div key={idx} className="space-y-1">
                  <div className="text-[11px] font-medium text-[#86909C]">
                    {agent?.name || 'AI 智能助理'}
                  </div>
                  <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-sm leading-relaxed text-[#1D2129] shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                    <div className="prose prose-sm max-w-none prose-pre:bg-[#F7F8FA] prose-pre:text-[#1D2129] prose-pre:border prose-pre:border-[#E5E7EB]">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{b.content}</ReactMarkdown>
                    </div>
                  </div>
                </div>
              )
            })
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-[#E5E7EB] bg-white p-3.5">
        <div className={`mx-auto ${compact ? 'max-w-full' : 'max-w-3xl'}`}>
          {uploadedFiles.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {uploadedFiles.map((f, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1 rounded-md border border-[#165DFF]/30 bg-[#EDF2FE] px-2 py-0.5 text-[11px] text-[#165DFF]"
                >
                  <Paperclip className="h-3 w-3" />
                  /workspace/uploads/{f}
                </span>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 rounded-xl border border-[#D9DEE8] bg-white px-2.5 py-1.5 focus-within:border-[#165DFF] focus-within:ring-2 focus-within:ring-[#165DFF]/10">
            <input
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
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4E5969] hover:bg-[#F2F3F5] hover:text-[#165DFF]"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
              placeholder="输入测试消息，或上传 Excel/CSV 让沙箱自动执行..."
              className="flex-1 bg-transparent text-sm text-[#1D2129] placeholder-[#86909C] outline-none"
            />
            <button
              onClick={() => handleSend()}
              disabled={running}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white transition hover:bg-[#0E42D2] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {running ? '运行中' : '发送'}
            </button>
          </div>
        </div>
      </div>

      {/* Inline HTML Preview Modal */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-6 backdrop-blur-[2px]">
          <div className="flex h-[84vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3">
              <span className="text-sm font-semibold text-[#1D2129]">
                产物在线预览 · {previewUrl.title}
              </span>
              <button
                onClick={() => setPreviewUrl(null)}
                className="rounded-lg p-1 text-[#4E5969] hover:bg-[#F2F3F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <iframe
              src={previewUrl.url}
              title={previewUrl.title}
              sandbox="allow-scripts"
              className="flex-1 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  )
}
