import { useEffect, useState } from 'react'
import {
  Bot,
  Cpu,
  MessageSquare,
  Plus,
  RefreshCw,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  ModelItem,
  SessionItem,
  apiJSON,
} from '../lib/api'
import AgentChatPanel from './AgentChatPanel'

interface Props {
  agents: AgentItem[]
  models: ModelItem[]
  initialSessionId?: string
  initialAgentId?: string
  onClearInitial?: () => void
  onArtifactsUpdated?: () => void
}

export default function ChatWorkbench({
  agents,
  models,
  initialSessionId,
  initialAgentId,
  onClearInitial,
  onArtifactsUpdated,
}: Props) {
  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentId || agents[0]?.id || 'agent-analyst')
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionId || '')
  const [events, setEvents] = useState<AgentEvent[]>([])

  const currentAgent = agents.find((a) => a.id === selectedAgentId) ?? agents[0]

  useEffect(() => {
    if (!selectedAgentId && agents[0]?.id) {
      setSelectedAgentId(agents[0].id)
    }
  }, [agents, selectedAgentId])

  async function loadSessions() {
    try {
      const data = await apiJSON<{ items: SessionItem[] }>('/api/v1/sessions')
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
    }
  }, [initialSessionId, initialAgentId])

  function startNewSession() {
    setActiveSessionId('')
    setEvents([])
  }

  return (
    <div className="flex h-full min-h-0 bg-[#F5F7FA]">
      {/* Left: Enterprise Session History Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[#E5E7EB] bg-white lg:flex">
        <div className="flex items-center justify-between border-b border-[#F2F3F5] px-4 py-3.5">
          <span className="text-xs font-semibold text-[#1D2129]">任务会话历史</span>
          <div className="flex items-center gap-1">
            <button
              onClick={loadSessions}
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

        <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {sessions.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs text-[#86909C]">
              暂无历史会话，点击上方「新任务」开始
            </div>
          ) : (
            sessions.map((s) => {
              const active = activeSessionId === s.id
              return (
                <button
                  key={s.id}
                  onClick={() => openSession(s.id, s.agent_id)}
                  className={`w-full rounded-lg px-3 py-2.5 text-left transition ${
                    active
                      ? 'bg-[#EDF2FE] text-[#165DFF]'
                      : 'text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span className="truncate text-xs font-medium">{s.title || '未命名任务'}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] opacity-75">
                    <span className="truncate">{s.agent_name || s.agent_id}</span>
                    <span className="uppercase">{s.channel}</span>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </aside>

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
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.model_id}) {m.has_api_key ? '✓' : '· 本地沙箱模式'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#86909C]">
            {currentAgent?.sandbox_enabled && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Docker 隔离沙箱就绪
              </span>
            )}
            {activeSessionId && (
              <span className="rounded bg-[#F2F3F5] px-2 py-0.5 font-mono text-[10px] text-[#4E5969]">
                {activeSessionId}
              </span>
            )}
          </div>
        </div>

        {/* Reusable Light-Mode AgentChatPanel */}
        <div className="min-h-0 flex-1 bg-white">
          <AgentChatPanel
            agent={currentAgent}
            modelProviderId={selectedModelId}
            sessionId={activeSessionId}
            onSessionChange={(sid) => setActiveSessionId(sid)}
            events={events}
            onEventsChange={setEvents}
            onCompleted={() => {
              loadSessions()
              onArtifactsUpdated?.()
            }}
          />
        </div>
      </div>
    </div>
  )
}
