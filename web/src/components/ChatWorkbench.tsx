import { useEffect, useState } from 'react'
import {
  Bot,
  Cpu,
  Download,
  GitFork,
  MessageSquare,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  KBItem,
  ModelItem,
  SessionItem,
  SkillItem,
  apiJSON,
} from '../lib/api'
import AgentChatPanel from './AgentChatPanel'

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
}: Props) {
  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentId || agents[0]?.id || 'agent-analyst')
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [sessionSearch, setSessionSearch] = useState('')
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionId || '')
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [prefill, setPrefill] = useState<{ prompt?: string; skillSlug?: string; kbIds?: string[] }>({})

  const currentAgent = agents.find((a) => a.id === selectedAgentId) ?? agents[0]
  const chatModels = models.filter((m) => !m.model_type || m.model_type === 'chat')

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
    loadSessions()
  }, [])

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

  async function deleteSession(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    if (!confirm(`确认删除会话「${s.title}」？`)) return
    await apiJSON(`/api/v1/sessions/${s.id}`, { method: 'DELETE' })
    if (activeSessionId === s.id) startNewSession()
    loadSessions()
  }

  function exportMarkdown() {
    if (events.length === 0) return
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
              className="inline-flex items-center gap-1 rounded-md bg-[#165DFF] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0E42D2]"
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
              value={sessionSearch}
              onChange={(e) => {
                setSessionSearch(e.target.value)
                loadSessions(e.target.value)
              }}
              placeholder="跨会话搜索标题或聊天内容..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-2.5 text-xs focus:border-[#165DFF] focus:bg-white focus:outline-none"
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
                      ? 'bg-[#EDF2FE] text-[#165DFF]'
                      : 'text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {s.pinned ? (
                        <Pin className="h-3 w-3 shrink-0 text-amber-500" />
                      ) : s.parent_session_id ? (
                        <GitFork className="h-3 w-3 shrink-0 text-indigo-500" />
                      ) : (
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      )}
                      <span className="truncate text-xs font-medium">{s.title || '未命名任务'}</span>
                    </div>
                    <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[#165DFF]" />
              <select
                value={selectedAgentId}
                onChange={(e) => {
                  setSelectedAgentId(e.target.value)
                  startNewSession()
                }}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#1D2129] focus:border-[#165DFF] focus:outline-none"
              >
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
                value={selectedModelId}
                onChange={(e) => setSelectedModelId(e.target.value)}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#4E5969] focus:border-[#165DFF] focus:outline-none"
              >
                <option value="">跟随智能体默认模型</option>
                {chatModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.model_id}) {m.has_api_key ? '✓' : '· 本地沙箱模式'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#86909C]">
            {events.length > 0 && (
              <button
                onClick={exportMarkdown}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
              >
                <Download className="h-3 w-3" />
                导出 MD
              </button>
            )}
            {currentAgent?.sandbox_enabled && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Docker 隔离沙箱就绪
              </span>
            )}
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

        {/* Reusable Flagship AgentChatPanel */}
        <div className="min-h-0 flex-1 bg-white">
          <AgentChatPanel
            agent={currentAgent}
            modelProviderId={selectedModelId}
            sessionId={activeSessionId}
            onSessionChange={(sid) => setActiveSessionId(sid)}
            events={events}
            onEventsChange={setEvents}
            kbs={kbs}
            skills={skills}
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
      </div>
    </div>
  )
}
