import { useEffect, useState } from 'react'
import {
  Bot,
  Cpu,
  Database,
  Download,
  GitFork,
  Keyboard,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  KBItem,
  ModelItem,
  RightPathToolSpec,
  SessionItem,
  SkillItem,
  apiJSON,
  downloadWithAuth,
} from '../lib/api'
import AgentChatPanel from './AgentChatPanel'
import SessionShareModal from './SessionShareModal'

interface Props {
  agents: AgentItem[]
  models: ModelItem[]
  kbs?: KBItem[]
  skills?: SkillItem[]
  initialSessionId?: string
  initialAgentId?: string
  initialPrompt?: string
  initialSkillSlug?: string
  initialKbIds?: string[]
  onClearInitial?: () => void
  onArtifactsUpdated?: () => void
  onSessionsChanged?: () => void
  hideSidebar?: boolean
  newSessionNonce?: number
  currentUserRole?: string
}

export default function ChatWorkbench({
  agents,
  models,
  kbs,
  skills,
  initialSessionId,
  initialAgentId,
  initialPrompt,
  initialSkillSlug,
  initialKbIds,
  onClearInitial,
  onArtifactsUpdated,
  onSessionsChanged,
  hideSidebar = false,
  newSessionNonce = 0,
  currentUserRole,
}: Props) {
  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentId || agents[0]?.id || '')
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [sessionSearch, setSessionSearch] = useState('')
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionId || '')
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [prefill, setPrefill] = useState<{ prompt?: string; skillSlug?: string; kbIds?: string[] }>({})
  const [showCapDrawer, setShowCapDrawer] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [renamingSid, setRenamingSid] = useState('')
  const [renameDraft, setRenameDraft] = useState('')
  const [toolCatalog, setToolCatalog] = useState<RightPathToolSpec[]>([])

  const currentAgent = selectedAgentId ? agents.find((a) => a.id === selectedAgentId) : agents[0]
  const chatModels = models.filter((m) => !m.model_type || m.model_type === 'chat')
  const defaultChatModel = chatModels.find((m) => m.is_default) || chatModels[0]
  const activeChatModel = chatModels.find((m) => m.id === selectedModelId) || defaultChatModel
  const maxContextTokens = activeChatModel?.capabilities?.max_context_tokens || 128000
  const estimatedContextTokens = (() => {
    let lastPrompt = 0
    let fallbackChars = 0
    for (const ev of events) {
      if (ev.type === 'done' && ev.metadata) {
        const pt = Number(ev.metadata.prompt_tokens || 0)
        const ct = Number(ev.metadata.completion_tokens || 0)
        if (pt + ct > lastPrompt) lastPrompt = pt + ct
      }
      if (ev.content) fallbackChars += ev.content.length
    }
    if (lastPrompt > 0) return lastPrompt
    return Math.round(fallbackChars * 0.65)
  })()
  const contextPct = Math.min(100, Math.round((estimatedContextTokens / Math.max(1000, maxContextTokens)) * 100))
  const activeAgentTools = toolCatalog.filter((t) => {
    if (t.requires_sandbox && currentAgent && !currentAgent.sandbox_enabled) return false
    const wl = currentAgent?.enabled_tools || []
    return wl.length === 0 || wl.includes(t.id) || wl.includes('*')
  })

  useEffect(() => {
    apiJSON<{ items: RightPathToolSpec[] }>('/api/v1/tools/catalog')
      .then((res) => setToolCatalog(res.items || []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!selectedAgentId && agents[0]?.id) {
      setSelectedAgentId(agents[0].id)
    }
  }, [agents, selectedAgentId])

  async function loadSessions(q?: string) {
    try {
      const kw = (q ?? sessionSearch).trim()
      const url = kw ? `/api/v1/sessions/search?q=${encodeURIComponent(kw)}` : '/api/v1/sessions'
      const data = await apiJSON<{ items: SessionItem[] }>(url)
      setSessions(data.items || [])
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (!hideSidebar) {
      loadSessions()
    }
  }, [hideSidebar])

  async function openSession(sid: string, aid?: string) {
    setActiveSessionId(sid)
    if (aid) setSelectedAgentId(aid)
    try {
      const data = await apiJSON<{ items: AgentEvent[] }>(`/api/v1/sessions/${sid}/events`)
      setEvents(data.items || [])
    } catch {
      setEvents([])
    }
  }

  useEffect(() => {
    if (initialSessionId) {
      openSession(initialSessionId, initialAgentId)
      onClearInitial?.()
    } else if (initialAgentId || initialPrompt || initialSkillSlug || initialKbIds?.length) {
      if (initialAgentId) setSelectedAgentId(initialAgentId)
      setActiveSessionId('')
      setEvents([])
      setPrefill({ prompt: initialPrompt, skillSlug: initialSkillSlug, kbIds: initialKbIds })
      onClearInitial?.()
    }
  }, [initialSessionId, initialAgentId, initialPrompt, initialSkillSlug])

  function startNewSession() {
    setActiveSessionId('')
    setEvents([])
  }

  useEffect(() => {
    if (newSessionNonce > 0) {
      startNewSession()
    }
  }, [newSessionNonce])

  async function togglePin(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    await apiJSON(`/api/v1/sessions/${s.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: !s.pinned }),
    })
    loadSessions()
  }

  async function saveSessionRename(sid: string) {
    const next = renameDraft.trim()
    setRenamingSid('')
    if (!next) return
    await apiJSON(`/api/v1/sessions/${sid}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: next }),
    }).catch(() => {})
    loadSessions()
    onSessionsChanged?.()
  }

  async function deleteSession(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    if (!confirm(`确认删除会话「${s.title}」？`)) return
    await apiJSON(`/api/v1/sessions/${s.id}`, { method: 'DELETE' })
    if (activeSessionId === s.id) startNewSession()
    loadSessions()
  }

  async function exportSession(fmt: 'md' | 'json') {
    if (activeSessionId) {
      try {
        await downloadWithAuth(
          `/api/v1/sessions/${encodeURIComponent(activeSessionId)}/export?format=${fmt}`,
          `corpdock-${activeSessionId}.${fmt}`,
        )
        return
      } catch {
        // Fallback to local client export for unsaved/in-memory events
      }
    }
    if (events.length === 0) return
    if (fmt === 'json') {
      const blob = new Blob([JSON.stringify({ session_id: activeSessionId || 'unsaved', events }, null, 2)], {
        type: 'application/json;charset=utf-8',
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `corpdock-${activeSessionId || 'chat'}.json`
      a.click()
      URL.revokeObjectURL(url)
      return
    }
    const lines: string[] = [
      `# ${currentAgent?.name || 'CorpDock'} 对话导出`,
      `- Session ID: \`${activeSessionId || 'unsaved'}\``,
      `- 导出时间: ${new Date().toLocaleString()}`,
      '',
    ]
    for (const ev of events) {
      if (ev.type === 'user' && ev.content) {
        lines.push(`## 用户\n\n${ev.content}\n`)
      } else if (ev.type === 'message' && ev.content) {
        lines.push(`## ${currentAgent?.name || '智能体'}\n\n${ev.content}\n`)
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-${activeSessionId || 'chat'}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex h-full min-h-0 bg-[#F5F7FA]">
      {/* Left: Enterprise Session History Sidebar (hidden when App main sidebar renders Recent Chats) */}
      {!hideSidebar && (
      <aside className="hidden w-72 shrink-0 flex-col border-r border-[#E5E7EB] bg-white lg:flex">
        <div className="flex items-center justify-between border-b border-[#F2F3F5] px-4 py-3">
          <span className="text-xs font-semibold text-[#1D2129]">任务会话历史</span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => loadSessions()}
              className="rounded-md p-1 text-[#86909C] hover:bg-[#F7F8FA] hover:text-[#1D2129]"
              title="刷新会话列表"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={startNewSession}
              className="inline-flex items-center gap-1 rounded-md bg-[#047857] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#065F46]"
            >
              <Plus className="h-3 w-3" />
              新任务
            </button>
          </div>
        </div>

        {/* Cross-session full-text search */}
        <div className="border-b border-[#F2F3F5] p-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86909C]" />
            <input
              id="chat-session-search"
              name="session_search"
              aria-label="跨会话搜索标题或聊天内容"
              value={sessionSearch}
              onChange={(e) => {
                setSessionSearch(e.target.value)
                loadSessions(e.target.value)
              }}
              placeholder="跨会话搜索标题或聊天内容..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-2.5 text-xs focus:border-[#047857] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {sessions.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs text-[#86909C]">
              暂无匹配的历史会话，点击上方「新任务」开始
            </div>
          ) : (
            sessions.map((s) => {
              const active = activeSessionId === s.id
              return (
                <div
                  key={s.id}
                  onClick={() => openSession(s.id, s.agent_id)}
                  className={`group cursor-pointer rounded-lg px-3 py-2.5 transition ${
                    active
                      ? 'bg-[#E6F4EE] text-[#065F46]'
                      : 'text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {s.pinned ? (
                        <Pin className="h-3 w-3 shrink-0 text-amber-500" />
                      ) : s.parent_session_id ? (
                        <GitFork className="h-3 w-3 shrink-0 text-[#047857]" />
                      ) : (
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      )}
                      {renamingSid === s.id ? (
                        <input
                          id="chat-session-rename"
                          name="session_rename"
                          autoFocus
                          value={renameDraft}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => saveSessionRename(s.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              saveSessionRename(s.id)
                            } else if (e.key === 'Escape') {
                              setRenamingSid('')
                            }
                          }}
                          aria-label="编辑会话名称"
                          className="h-6 min-w-0 flex-1 rounded border border-[#047857] bg-white px-1.5 text-xs text-[#1D2129] focus:outline-none"
                        />
                      ) : (
                        <span
                          className="truncate text-xs font-medium"
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            setRenamingSid(s.id)
                            setRenameDraft(s.title || '')
                          }}
                        >
                          {s.title || '未命名任务'}
                        </span>
                      )}
                    </div>
                    {renamingSid !== s.id && (
                      <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setRenamingSid(s.id)
                            setRenameDraft(s.title || '')
                          }}
                          title="重命名会话"
                          className="rounded p-1 text-[#86909C] hover:bg-white/80 hover:text-[#065F46]"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          onClick={(e) => togglePin(e, s)}
                          title={s.pinned ? '取消置顶' : '置顶会话'}
                          className="rounded p-1 hover:bg-white/80"
                        >
                          <Pin className={`h-3 w-3 ${s.pinned ? 'text-amber-500' : 'text-[#86909C]'}`} />
                        </button>
                        <button
                          onClick={(e) => deleteSession(e, s)}
                          title="删除会话"
                          className="rounded p-1 text-rose-500 hover:bg-white/80"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] opacity-75">
                    <span className="truncate">{s.agent_name || s.agent_id}</span>
                    <span className="uppercase">{s.channel}</span>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </aside>
      )}

      {/* Main Chat Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Selector Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECEF] bg-white px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[#047857]" />
              <select
                id="chat-agent-selector"
                name="chat_agent_selector"
                aria-label="选择企业智能体"
                value={selectedAgentId}
                onChange={(e) => {
                  setSelectedAgentId(e.target.value)
                  startNewSession()
                }}
                className="h-8 rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs font-medium text-[#1D2129] focus:border-[#047857] focus:outline-none"
              >
                {agents.length === 0 && <option value="">通用企业智能体 (默认全工具)</option>}
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.version})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-[#86909C]" />
              <select
                id="chat-model-selector"
                name="chat_model_selector"
                aria-label="选择对话模型"
                value={selectedModelId}
                onChange={(e) => setSelectedModelId(e.target.value)}
                className="h-8 rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs text-[#4E5969] focus:border-[#047857] focus:outline-none"
              >
                <option value="">
                  {currentAgent
                    ? `跟随智能体默认模型${defaultChatModel ? ` (${defaultChatModel.name})` : ''}`
                    : `默认模型 · ${defaultChatModel?.name || 'BYOK 聊天模型'}`}
                </option>
                {chatModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.model_id}) {m.has_api_key ? '✓' : '· 本地沙箱模式'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#86909C]">
            {estimatedContextTokens > 0 && (
              <div
                className="hidden items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-[#FAFAFB] px-2.5 py-1 sm:inline-flex"
                title={`当前会话上下文用量：约 ${estimatedContextTokens.toLocaleString()} / ${maxContextTokens.toLocaleString()} Tokens（超过 75% 将自动触发两阶段无损压缩）`}
              >
                <span className="text-[10px] text-[#4E5969]">上下文</span>
                <span className="h-1.5 w-12 overflow-hidden rounded-full bg-[#E5E7EB]">
                  <span
                    className={`block h-full rounded-full transition-all ${
                      contextPct >= 80 ? 'bg-rose-500' : contextPct >= 60 ? 'bg-amber-500' : 'bg-[#047857]'
                    }`}
                    style={{ width: `${Math.max(4, contextPct)}%` }}
                  />
                </span>
                <span className="font-mono text-[10px] text-[#4E5969]">
                  {estimatedContextTokens >= 1000
                    ? `${(estimatedContextTokens / 1000).toFixed(1)}K`
                    : estimatedContextTokens}
                  /{Math.round(maxContextTokens / 1000)}K
                </span>
              </div>
            )}
            {(events.length > 0 || activeSessionId) && (
              <div className="inline-flex overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
                <button
                  type="button"
                  onClick={() => exportSession('md')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:bg-[#F2FAF6] hover:text-[#065F46]"
                  title="导出完整 Markdown 对话报告"
                >
                  <Download className="h-3 w-3" />
                  导出 MD
                </button>
                <button
                  type="button"
                  onClick={() => exportSession('json')}
                  className="border-l border-[#EAECEF] px-2 py-1 font-mono text-[10px] font-medium text-[#86909C] hover:bg-[#F2FAF6] hover:text-[#065F46]"
                  title="导出结构化 JSON 事件记录（含工具入参与引文）"
                >
                  JSON
                </button>
                {activeSessionId && (
                  <button
                    type="button"
                    onClick={() => setShareOpen(true)}
                    className="inline-flex items-center gap-1 border-l border-[#EAECEF] px-2.5 py-1 text-[11px] font-medium text-[#065F46] hover:bg-[#F2FAF6]"
                    title="生成脱敏只读报告链接发到飞书/钉钉/企微群"
                  >
                    <Share2 className="h-3 w-3" />
                    分享
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowCapDrawer((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#A7D7C0] bg-[#E6F4EE] px-2.5 py-0.5 font-medium text-[#065F46] transition hover:bg-[#D1EAE0]"
              title="查看当前智能体已授权的右路工具箱、知识库与技能"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#047857]" />
              {!currentAgent || currentAgent.sandbox_enabled ? '自主 Agent · 沙箱就绪' : '自主 Agent · 知识检索'} · {activeAgentTools.length || 33} 工具
              <Wrench className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setShowShortcuts(true)}
              aria-label="查看快捷键与对话指令"
              title="快捷键与指令速查"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#EAECEF] bg-white text-[#4E5969] transition hover:border-[#047857] hover:text-[#065F46]"
            >
              <Keyboard className="h-3.5 w-3.5" />
            </button>
            {activeSessionId && (
              <span
                className="max-w-[140px] truncate rounded bg-[#F2F3F5] px-2 py-0.5 font-mono text-[10px] text-[#4E5969]"
                title={activeSessionId}
              >
                {activeSessionId}
              </span>
            )}
          </div>
        </div>

        {/* Reusable Flagship AgentChatPanel + Right Capabilities Drawer */}
        <div className="relative flex min-h-0 flex-1 bg-white">
          <div className="min-w-0 flex-1">
            <AgentChatPanel
              agent={currentAgent}
              modelProviderId={selectedModelId}
              sessionId={activeSessionId}
              onSessionChange={(sid) => setActiveSessionId(sid)}
              events={events}
              onEventsChange={setEvents}
              kbs={kbs}
              skills={skills}
              currentUserRole={currentUserRole}
              prefillPrompt={prefill.prompt}
              prefillSkillSlug={prefill.skillSlug}
              prefillKbIds={prefill.kbIds}
              onConsumedPrefill={() => setPrefill({})}
              onForkedSession={(newSid) => {
                loadSessions()
                onSessionsChanged?.()
                openSession(newSid, selectedAgentId)
              }}
              onCompleted={() => {
                loadSessions()
                onSessionsChanged?.()
                onArtifactsUpdated?.()
              }}
            />
          </div>

          {showCapDrawer && (
            <aside className="flex w-80 shrink-0 flex-col border-l border-[#EAECEF] bg-[#FAFAFA]">
              <div className="flex items-center justify-between border-b border-[#EAECEF] bg-white px-4 py-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1D2129]">
                  <Wrench className="h-3.5 w-3.5 text-[#047857]" />
                  本智能体已授权能力 ({activeAgentTools.length})
                </div>
                <button
                  type="button"
                  onClick={() => setShowCapDrawer(false)}
                  className="rounded p-1 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
                {/* Mounted KBs & Skills */}
                <div className="space-y-1.5 rounded-xl border border-[#EAECEF] bg-white p-3">
                  <div className="text-[11px] font-semibold text-[#4E5969]">挂载知识库 & 企业技能</div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {(currentAgent?.kb_ids || []).map((kid) => {
                      const k = (kbs || []).find((x) => x.id === kid)
                      return (
                        <span
                          key={kid}
                          className="inline-flex items-center gap-1 rounded-md bg-[#E6F4EE] px-2 py-0.5 text-[10px] font-medium text-[#065F46]"
                        >
                          <Database className="h-2.5 w-2.5" />
                          {k?.name || kid}
                        </span>
                      )
                    })}
                    {(currentAgent?.skill_ids || []).map((sid) => {
                      const sk = (skills || []).find((x) => x.id === sid)
                      return (
                        <span
                          key={sid}
                          className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700"
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          {sk?.name || sid}
                        </span>
                      )
                    })}
                  </div>
                </div>

                {/* Grouped Active Right-Path Tools */}
                {Array.from(new Set(activeAgentTools.map((t) => t.category))).map((cat) => (
                  <div key={cat} className="space-y-1.5">
                    <div className="px-1 text-[10px] font-semibold text-[#86909C]">{cat}</div>
                    {activeAgentTools
                      .filter((t) => t.category === cat)
                      .map((t) => (
                        <div
                          key={t.id}
                          className="rounded-lg border border-[#EAECEF] bg-white px-3 py-2"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-medium text-[#1D2129]">{t.label}</span>
                            <span className="rounded bg-[#F5F6F8] px-1.5 py-0.5 font-mono text-[9px] text-[#6B7280]">
                              {t.id}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#6B7280]">{t.description}</div>
                        </div>
                      ))}
                  </div>
                ))}
              </div>
            </aside>
          )}
        </div>
      </div>
      <SessionShareModal
        open={shareOpen}
        sessionId={activeSessionId}
        defaultTitle={sessions.find((s) => s.id === activeSessionId)?.title || `${currentAgent?.name || 'CorpDock'} 分析报告`}
        onClose={() => setShareOpen(false)}
      />

      {showShortcuts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setShowShortcuts(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAECEF] px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                <Keyboard className="h-4 w-4 text-[#047857]" />
                快捷键与效率指令速查
              </div>
              <button
                type="button"
                onClick={() => setShowShortcuts(false)}
                className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-[#F2F3F5] px-5 py-2 text-xs">
              {[
                { key: '⌘ K / Ctrl K', desc: '全局快捷跳转（对话 / 知识库 / Wiki / 产物 / 治理）' },
                { key: '⌘ , / Ctrl ,', desc: '打开企业系统设置中心' },
                { key: '@ 符号', desc: '在输入框中精准挂载知识库、单篇文档或企业技能' },
                { key: '/ 符号', desc: '呼出团队斜杠快捷指令（/weekly /contract /kpi）' },
                { key: '⌘ V / Ctrl V', desc: '直接粘贴剪贴板截图，触发多模态视觉分析' },
                { key: 'Enter / Shift+Enter', desc: '发送指令 / 换行；运行中发送自动排队纠偏插话' },
                { key: '双击会话标题', desc: '在侧边栏就地重命名历史会话，Enter 自动保存' },
                { key: 'Esc', desc: '关闭引用溯源抽屉、文档原文或产物预览窗' },
              ].map((row) => (
                <div key={row.key} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-[#4E5969]">{row.desc}</span>
                  <kbd className="shrink-0 rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1D2129]">
                    {row.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
