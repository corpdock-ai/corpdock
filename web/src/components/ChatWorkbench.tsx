import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Terminal,
  X,
  AlertCircle,
  Cpu,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  ModelItem,
  SessionItem,
  apiJSON,
  formatBytes,
} from '../lib/api'

interface Props {
  agents: AgentItem[]
  models: ModelItem[]
  onArtifactCreated?: () => void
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
  | { kind: 'artifact'; artifact: Record<string, any> }
  | { kind: 'message'; content: string; meta?: Record<string, any> }
  | { kind: 'error'; content: string }

function buildDisplayBlocks(events: AgentEvent[]): DisplayBlock[] {
  const blocks: DisplayBlock[] = []
  for (const ev of events) {
    if (ev.type === 'user' && ev.content) {
      blocks.push({ kind: 'user', content: ev.content })
    } else if (ev.type === 'thinking' && ev.content) {
      blocks.push({ kind: 'thinking', content: ev.content })
    } else if (ev.type === 'tool_call') {
      blocks.push({
        kind: 'tool',
        tool: ev.content || String(ev.metadata?.tool ?? 'tool'),
        args: String(ev.metadata?.args ?? JSON.stringify(ev.metadata ?? {}, null, 2)),
        step: Number(ev.metadata?.step ?? 0) || undefined,
      })
    } else if (ev.type === 'tool_result') {
      // Attach result to the last matching tool block without a result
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
    } else if (ev.type === 'error' && ev.content) {
      blocks.push({ kind: 'error', content: ev.content })
    }
  }
  return blocks
}

function ThinkingCard({ content }: { content: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/50 text-xs">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-zinc-400 hover:text-zinc-200"
      >
        <span className="flex items-center gap-2 font-medium">
          <Cpu className="h-3.5 w-3.5 text-indigo-400" />
          自主思考与规划过程（点击查看）
        </span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="border-t border-zinc-800/80 px-3.5 py-2.5 leading-relaxed text-zinc-300 whitespace-pre-wrap">
          {content}
        </div>
      )}
    </div>
  )
}

function ToolInspectorCard({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'result' | 'args'>('result')
  const done = block.result !== undefined
  const ok = block.meta?.meta?.ok !== false

  let formattedArgs = block.args
  try {
    formattedArgs = JSON.stringify(JSON.parse(block.args), null, 2)
  } catch {
    // keep raw
  }

  return (
    <div className="overflow-hidden rounded-xl border border-amber-500/25 bg-zinc-900/80 text-xs shadow-sm">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left transition hover:bg-zinc-800/50"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-500/15 text-amber-400">
            <Terminal className="h-3.5 w-3.5" />
          </span>
          <span className="font-mono font-semibold text-amber-200">{block.tool}</span>
          {block.step && (
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
              Step {block.step}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
              !done
                ? 'bg-indigo-500/15 text-indigo-300'
                : ok
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-rose-500/15 text-rose-300'
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
            {!done ? '执行中...' : ok ? '执行成功 · 点击查看详情' : '执行异常'}
          </span>
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 text-zinc-400" />
        ) : (
          <ChevronRight className="h-4 w-4 text-zinc-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-zinc-800 bg-zinc-950/80">
          <div className="flex items-center gap-1 border-b border-zinc-800/80 px-3 pt-2">
            <button
              onClick={() => setTab('result')}
              className={`rounded-t-md px-3 py-1.5 text-[11px] font-medium transition ${
                tab === 'result'
                  ? 'bg-zinc-900 text-emerald-300 border-x border-t border-zinc-800'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              返回结果 (Output / Stdout)
            </button>
            <button
              onClick={() => setTab('args')}
              className={`rounded-t-md px-3 py-1.5 text-[11px] font-medium transition ${
                tab === 'args'
                  ? 'bg-zinc-900 text-amber-300 border-x border-t border-zinc-800'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              调用入参 (Arguments)
            </button>
          </div>
          <pre className="max-h-72 overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-zinc-300">
            {tab === 'result' ? block.result || '(等待输出...)' : formattedArgs}
          </pre>
        </div>
      )}
    </div>
  )
}

export default function ChatWorkbench({ agents, models, onArtifactCreated }: Props) {
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [sessionId, setSessionId] = useState<string>('')
  const [selectedAgentId, setSelectedAgentId] = useState<string>('agent-analyst')
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [prompt, setPrompt] = useState('')
  const [running, setRunning] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<string[]>([])
  const [previewUrl, setPreviewUrl] = useState<{ title: string; url: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  const activeAgent = agents.find((a) => a.id === selectedAgentId) ?? agents[0]

  async function refreshSessions() {
    try {
      const res = await apiJSON<{ items: SessionItem[] }>('/api/v1/sessions')
      setSessions(res.items || [])
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    refreshSessions()
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [events])

  async function loadSession(id: string) {
    setSessionId(id)
    try {
      const res = await apiJSON<{ items: AgentEvent[] }>(`/api/v1/sessions/${id}/events`)
      setEvents(res.items || [])
    } catch {
      setEvents([])
    }
  }

  function startNewSession() {
    setSessionId('')
    setEvents([])
    setUploadedFiles([])
  }

  async function handleFileUpload(file: File) {
    const sid = sessionId || `sess-${Date.now().toString(36)}`
    if (!sessionId) setSessionId(sid)
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/v1/sessions/${sid}/upload`, {
        method: 'POST',
        body: fd,
      })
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
    if (!sessionId) setSessionId(sid)

    const enrichedPrompt =
      uploadedFiles.length > 0
        ? `${text}\n\n[已上传到沙箱 /workspace/uploads/ 的附件: ${uploadedFiles.join(', ')}]`
        : text

    setEvents((prev) => [...prev, { type: 'user', content: enrichedPrompt }])
    setUploadedFiles([])

    try {
      const res = await fetch('/api/v1/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sid,
          agent_id: selectedAgentId,
          model_provider_id: selectedModelId,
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
            setSessionId(parsed.content)
          } else if (parsed.type !== 'user') {
            setEvents((prev) => [...prev, parsed])
            if (parsed.type === 'artifact') onArtifactCreated?.()
          }
        }
      }
      refreshSessions()
    } catch (err: any) {
      setEvents((prev) => [
        ...prev,
        { type: 'error', content: `请求失败: ${err?.message ?? '无法连接后端'}` },
      ])
    } finally {
      setRunning(false)
    }
  }

  const blocks = buildDisplayBlocks(events)

  return (
    <div className="flex h-full min-h-0">
      {/* Left Session History Panel */}
      <div className="hidden w-60 flex-col border-r border-zinc-800/80 bg-zinc-950/60 p-3 lg:flex">
        <button
          onClick={startNewSession}
          className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-600/15 px-3 py-2 text-xs font-medium text-indigo-200 transition hover:bg-indigo-600/25"
        >
          <Plus className="h-3.5 w-3.5" />
          新建智能体任务
        </button>
        <div className="mb-2 flex items-center gap-1.5 px-1 text-[11px] font-medium text-zinc-500">
          <History className="h-3 w-3" />
          会话追踪记录 (Event Log)
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto">
          {sessions.length === 0 ? (
            <div className="px-2 py-4 text-center text-xs text-zinc-600">暂无历史任务</div>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => loadSession(s.id)}
                className={`w-full rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  sessionId === s.id
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                }`}
              >
                <div className="truncate font-medium">{s.title || s.id}</div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] text-zinc-500">
                  <span>{s.channel.toUpperCase()}</span>
                  <span className="truncate max-w-[110px]">{s.agent_name}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Main Interactive Chat Canvas */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Agent & Model Picker Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/30 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-zinc-500">当前智能体</span>
            <select
              value={selectedAgentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-100 outline-none focus:border-indigo-500"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} {a.sandbox_enabled ? '(含沙箱)' : '(纯RAG)'}
                </option>
              ))}
            </select>

            <span className="ml-2 text-zinc-500">路由模型</span>
            <select
              value={selectedModelId}
              onChange={(e) => setSelectedModelId(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-indigo-500"
            >
              <option value="">跟随 Agent 默认模型</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.model_id}) {m.has_api_key ? '✓' : '[未填Key]'}
                </option>
              ))}
            </select>
          </div>
          {sessionId && (
            <span className="font-mono text-[11px] text-zinc-500">Session: {sessionId}</span>
          )}
        </div>

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto px-5 py-6">
          <div className="mx-auto max-w-3xl space-y-4">
            {blocks.length === 0 ? (
              <div className="mt-8 space-y-6">
                <div className="rounded-2xl border border-zinc-800/80 bg-gradient-to-b from-zinc-900/80 to-zinc-950 p-7">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-400">
                      <Bot className="h-6 w-6" />
                    </div>
                    <div>
                      <h2 className="text-base font-semibold text-white">
                        {activeAgent?.name ?? 'CorpDock 企业智能体'}
                      </h2>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {activeAgent?.welcome_message ??
                          '在隔离 Docker 沙箱中执行脚本与分析，或检索部门授权知识库。'}
                      </p>
                    </div>
                  </div>
                  <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                    {(activeAgent?.starter_prompts?.length
                      ? activeAgent.starter_prompts
                      : [
                          '在沙箱中生成一份 Q4 模拟销售数据 Excel 和可视化 HTML 报告',
                          '查询公司 2026 年北京出差住宿和餐补报销标准',
                        ]
                    ).map((sp, i) => (
                      <button
                        key={i}
                        onClick={() => handleSend(sp)}
                        className="group flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-left text-xs text-zinc-300 transition hover:border-indigo-500/50 hover:bg-zinc-900"
                      >
                        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-400" />
                        <span>{sp}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              blocks.map((b, idx) => {
                if (b.kind === 'user') {
                  return (
                    <div key={idx} className="flex justify-end">
                      <div className="max-w-xl rounded-2xl rounded-tr-sm border border-indigo-500/30 bg-indigo-600/20 px-4 py-3 text-sm text-indigo-50 whitespace-pre-wrap">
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
                      className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3"
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                          {String(art.filename).endsWith('.xlsx') ? (
                            <FileSpreadsheet className="h-5 w-5" />
                          ) : (
                            <FileText className="h-5 w-5" />
                          )}
                        </div>
                        <div>
                          <div className="text-sm font-medium text-emerald-100">
                            {art.filename}
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            沙箱交付产物 · {formatBytes(Number(art.size_bytes || 0))}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {isHtml && (
                          <button
                            onClick={() =>
                              setPreviewUrl({
                                title: art.filename,
                                url: `${art.download_url}?inline=1`,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:border-emerald-500/50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            在线预览
                          </button>
                        )}
                        <a
                          href={art.download_url}
                          download={art.filename}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                        >
                          <Download className="h-3.5 w-3.5" />
                          下载
                        </a>
                      </div>
                    </div>
                  )
                }
                if (b.kind === 'error') {
                  return (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{b.content}</span>
                    </div>
                  )
                }
                return (
                  <div
                    key={idx}
                    className="rounded-2xl border border-zinc-800/90 bg-zinc-900/80 px-5 py-4 text-sm leading-relaxed text-zinc-100"
                  >
                    <div className="prose prose-invert prose-sm max-w-none prose-pre:bg-zinc-950 prose-pre:border prose-pre:border-zinc-800">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{b.content}</ReactMarkdown>
                    </div>
                  </div>
                )
              })
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Input Composer */}
        <div className="border-t border-zinc-800/80 bg-zinc-950/90 p-4">
          <div className="mx-auto max-w-3xl">
            {uploadedFiles.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {uploadedFiles.map((f, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-200"
                  >
                    <Paperclip className="h-3 w-3" />
                    /workspace/uploads/{f}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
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
                title="上传 Excel/CSV/PDF 到沙箱 /workspace/uploads/"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-100"
              >
                <Paperclip className="h-4 w-4" />
              </button>
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
                placeholder="输入企业任务，或上传 Excel/CSV 让智能体在 Docker 沙箱里跑完出报告..."
                className="h-11 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 text-sm text-white placeholder-zinc-500 outline-none focus:border-indigo-500"
              />
              <button
                onClick={() => handleSend()}
                disabled={running}
                className="flex h-11 items-center gap-1.5 rounded-xl bg-indigo-600 px-5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {running ? '执行中' : '发送'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Inline HTML Artifact Preview Modal */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
          <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-950 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <span className="text-sm font-medium text-zinc-100">
                产物预览 · {previewUrl.title}
              </span>
              <button
                onClick={() => setPreviewUrl(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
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
