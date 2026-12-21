import { ReactNode, useEffect, useRef, useState } from 'react'
import { confirmAction } from '../lib/confirmDialog'
import { useI18n } from '../i18n/I18nProvider'
import { buildPrintableChatHTML } from '../lib/exportChat'
import {
  beginSandboxListing,
  clearSandboxListing,
  completeSandboxListing,
  emptySandboxListing,
  visibleSandboxListing,
  type SandboxListingResponse,
} from '../lib/sandboxListing'
import { App as AntApp, Button, Drawer, Dropdown, Input, type MenuProps, Modal, Select, Tag, Tooltip, message } from 'antd'
import {
  DatabaseOutlined,
  DownloadOutlined,
  FolderOpenOutlined,
  KeyOutlined,
  ReloadOutlined,
  SearchOutlined,
  ShareAltOutlined,
  ToolOutlined,
  DeleteOutlined,
  CloseOutlined,
} from '@ant-design/icons'
import {
  Bot,
  Building2,
  Cpu,
  Database,
  Download,
  FolderOpen,
  GitFork,
  KeyRound,
  Keyboard,
  MessageSquare,
  Pencil,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  ConnectorItem,
  KBItem,
  ModelItem,
  RightPathToolSpec,
  SessionItem,
  SkillItem,
  apiJSON,
  downloadWithAuth,
} from '../lib/api'
import AgentChatPanel from './AgentChatPanel'
import ContextInspectorPopover from './ContextInspectorPopover'
import SessionShareModal from './SessionShareModal'
import { filterSessionEventsByQuery } from '../lib/sessionEventFilter'
import { formatTokenCount } from '../lib/agentRuntime'
import { formatCredits } from '../lib/credits'
import { BrandIcon, SearchableSelect, detectModelBrand } from './ui'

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
  currentUserId: string
  currentUserRole?: string
  headerLeading?: ReactNode
  headerTrailing?: ReactNode
}

export default function ChatWorkbench({
  agents,
  models,
  kbs = [],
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
  currentUserId,
  currentUserRole,
  headerLeading,
  headerTrailing,
}: Props) {
  const { t } = useI18n()
  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentId || agents[0]?.id || '')
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [sessionSearch, setSessionSearch] = useState('')
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionId || '')
  const activeSessionRef = useRef(initialSessionId || '')
  const historyRequestRef = useRef(0)
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [prefill, setPrefill] = useState<{ prompt?: string; skillSlug?: string; kbIds?: string[] }>({})
  const [showCapDrawer, setShowCapDrawer] = useState(false)
  const [connectors, setConnectors] = useState<ConnectorItem[]>([])
  const [showChatSearch, setShowChatSearch] = useState(false)
  const [chatSearchQuery, setChatSearchQuery] = useState('')
  const [shareOpen, setShareOpen] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [archiveSessionOpen, setArchiveSessionOpen] = useState(false)
  const [archiveKbId, setArchiveKbId] = useState('')
  const [archiveTitle, setArchiveTitle] = useState('')
  const [archivingSession, setArchivingSession] = useState(false)
  const [archiveToast, setArchiveToast] = useState('')
  const [renamingSid, setRenamingSid] = useState('')
  const [renameDraft, setRenameDraft] = useState('')
  const [toolCatalog, setToolCatalog] = useState<RightPathToolSpec[]>([])
  const [sandboxListing, setSandboxListing] = useState(emptySandboxListing)
  const sandboxRequestRef = useRef(0)
  const [cleaningSessionId, setCleaningSessionId] = useState('')
  const cleaningSessionRef = useRef('')
  const visibleListing = visibleSandboxListing(sandboxListing, activeSessionId)
  const sandboxFiles = visibleListing.files
  const sandboxTotalBytes = visibleListing.totalBytes
  const sandboxTotalCount = visibleListing.totalCount
  const sandboxLoading = visibleListing.loading
  const sandboxCleaning = cleaningSessionId === activeSessionId && Boolean(cleaningSessionId)

  const loadSandboxFiles = async (sid: string) => {
    if (!sid || sid !== activeSessionRef.current) return
    const requestId = ++sandboxRequestRef.current
    setSandboxListing((current) => beginSandboxListing(current, sid, requestId))
    try {
      const res = await apiJSON<SandboxListingResponse>(`/api/v1/sessions/${encodeURIComponent(sid)}/sandbox/files`)
      setSandboxListing((current) => completeSandboxListing(current, sid, requestId, res))
    } catch {
      setSandboxListing((current) => completeSandboxListing(current, sid, requestId))
    }
  }

  const { modal } = AntApp.useApp()
  const handleCleanSandbox = () => {
    const sid = activeSessionId
    if (!sid || cleaningSessionRef.current) return
    modal.confirm({
      title: '确认清空当前会话沙箱临时文件？',
      content: '仅清理当前会话工作目录中的临时文件与上传副本，已保存的产件历史不受影响。',
      okText: '确认清理',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        if (cleaningSessionRef.current) return
        cleaningSessionRef.current = sid
        setCleaningSessionId(sid)
        try {
          const res = await apiJSON<{ removed_files: number; freed_bytes: number }>(
            `/api/v1/sessions/${encodeURIComponent(sid)}/sandbox/files`,
            { method: 'DELETE' }
          )
          setSandboxListing((current) => clearSandboxListing(current, sid))
          setArchiveToast(`已清理沙箱 ${res.removed_files || 0} 个文件`)
          setTimeout(() => setArchiveToast(''), 3000)
        } catch (e: any) {
          setArchiveToast(`清理失败：${e?.message || '未知错误'}`)
          setTimeout(() => setArchiveToast(''), 3000)
        } finally {
          cleaningSessionRef.current = ''
          setCleaningSessionId('')
        }
      },
    })
  }

  const formatBytes = (b: number) => {
    if (!b || b <= 0) return '0 B'
    if (b < 1024) return `${b} B`
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
    return `${(b / (1024 * 1024)).toFixed(2)} MB`
  }

  useEffect(() => {
    if (!showCapDrawer) return
    apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors')
      .then((res) => setConnectors(res.items || []))
      .catch(() => {})
  }, [showCapDrawer, selectedAgentId])

  useEffect(() => {
    if (showCapDrawer && activeSessionId) {
      loadSandboxFiles(activeSessionId)
    } else {
      setSandboxListing(emptySandboxListing())
    }
  }, [showCapDrawer, activeSessionId])

  const currentAgent = selectedAgentId ? agents.find((a) => a.id === selectedAgentId) : agents[0]
  const chatModels = models.filter((m) => !m.model_type || m.model_type === 'chat')
  const defaultChatModel = chatModels.find((m) => m.is_default) || chatModels[0]
  const sessionUsage = (() => {
    let totalTokens = 0
    let cachedTokens = 0
    let totalCredits = 0
    for (const ev of events) {
      if (ev.type === 'done' && ev.metadata) {
        totalTokens += Number(ev.metadata.total_tokens || 0)
        cachedTokens += Number(ev.metadata.cached_tokens || 0)
        totalCredits += Number(ev.metadata.cost_credits || 0)
      }
    }
    return {
      totalTokens,
      cachedTokens,
      totalCredits,
    }
  })()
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

  const sessionSearchTimerRef = useRef<number | null>(null)
  const sessionSearchReqRef = useRef(0)

  async function loadSessions(q?: string) {
    const reqId = ++sessionSearchReqRef.current
    try {
      const kw = (q ?? sessionSearch).trim()
      const url = kw ? `/api/v1/sessions/search?q=${encodeURIComponent(kw)}` : '/api/v1/sessions'
      const data = await apiJSON<{ items: SessionItem[] }>(url)
      if (reqId === sessionSearchReqRef.current) {
        setSessions(data.items || [])
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    return () => {
      if (sessionSearchTimerRef.current) window.clearTimeout(sessionSearchTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!hideSidebar) {
      loadSessions()
    }
  }, [hideSidebar])

  function selectSession(sid: string) {
    if (activeSessionRef.current === sid) return
    activeSessionRef.current = sid
    historyRequestRef.current += 1
    setActiveSessionId(sid)
    setEvents([])
  }

  async function openSession(sid: string, aid?: string) {
    selectSession(sid)
    const requestId = ++historyRequestRef.current
    if (aid) setSelectedAgentId(aid)
    try {
      const data = await apiJSON<{ items: AgentEvent[] }>(`/api/v1/sessions/${encodeURIComponent(sid)}/events`)
      if (historyRequestRef.current === requestId && activeSessionRef.current === sid) {
        setEvents(data.items || [])
      }
    } catch {
      if (historyRequestRef.current === requestId && activeSessionRef.current === sid) {
        setEvents([])
      }
    }
  }

  useEffect(() => {
    if (initialSessionId) {
      openSession(initialSessionId, initialAgentId)
      if (initialPrompt || initialSkillSlug || initialKbIds?.length) {
        setPrefill({ prompt: initialPrompt, skillSlug: initialSkillSlug, kbIds: initialKbIds })
      }
      onClearInitial?.()
    } else if (initialAgentId || initialPrompt || initialSkillSlug || initialKbIds?.length) {
      if (initialAgentId) setSelectedAgentId(initialAgentId)
      selectSession('')
      setEvents([])
      setPrefill({ prompt: initialPrompt, skillSlug: initialSkillSlug, kbIds: initialKbIds })
      onClearInitial?.()
    }
  }, [initialSessionId, initialAgentId, initialPrompt, initialSkillSlug])

  function startNewSession() {
    selectSession('')
    setEvents([])
  }

  useEffect(() => {
    if (newSessionNonce > 0) {
      startNewSession()
    }
  }, [newSessionNonce])

  async function togglePin(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    try {
      await apiJSON(`/api/v1/sessions/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !s.pinned }),
      })
      loadSessions()
    } catch (err: any) {
      message.error(`置顶操作失败：${err?.message || '请稍后重试'}`)
    }
  }

  async function saveSessionRename(sid: string) {
    const next = renameDraft.trim()
    setRenamingSid('')
    if (!next) return
    try {
      await apiJSON(`/api/v1/sessions/${sid}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: next }),
      })
      loadSessions()
      onSessionsChanged?.()
    } catch (err: any) {
      message.error(`重命名失败：${err?.message || '请稍后重试'}`)
    }
  }

  async function deleteSession(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    const ok = await confirmAction({ title: `确认删除会话「${s.title}」？` })
    if (!ok) return
    try {
      await apiJSON(`/api/v1/sessions/${s.id}`, { method: 'DELETE' })
      if (activeSessionId === s.id) startNewSession()
      loadSessions()
    } catch (err: any) {
      message.error(`删除会话失败：${err?.message || '请稍后重试'}`)
    }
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
      message.success('已导出对话 JSON 文件')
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
    message.success('已导出对话 Markdown 文件')
  }

  function exportPrintableHTML() {
    const html = buildPrintableChatHTML(currentAgent?.name, events)
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-report-${activeSessionId || new Date().toISOString().slice(0, 10)}.html`
    a.click()
    URL.revokeObjectURL(url)
    message.success('已导出可打印 HTML 对话报告')
  }

  const chatSearchResult = filterSessionEventsByQuery(events, showChatSearch ? chatSearchQuery : '')
  const displayedEvents = showChatSearch && chatSearchQuery.trim() ? chatSearchResult.filtered : events

  return (
    <div className="flex h-full min-h-0 bg-white">
      {/* Left: Enterprise Session History Sidebar (hidden when App main sidebar renders Recent Chats) */}
      {!hideSidebar && (
      <aside className="hidden w-72 shrink-0 flex-col border-r border-black/[0.07] bg-[#F8F9FA] lg:flex">
        <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-3">
          <span className="text-xs font-semibold text-[#18181B]">历史对话</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => loadSessions()}
              className="rounded-md p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
              title="刷新"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={startNewSession}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0A7C57]"
            >
              <Plus className="h-3 w-3" />
              新对话
            </button>
          </div>
        </div>

        {/* Cross-session full-text search */}
        <div className="border-b border-black/[0.06] p-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#A1A1AA]" />
            <input
              id="chat-session-search"
              name="session_search"
              aria-label="搜索历史对话"
              value={sessionSearch}
              onChange={(e) => {
                const next = e.target.value
                setSessionSearch(next)
                if (sessionSearchTimerRef.current) window.clearTimeout(sessionSearchTimerRef.current)
                sessionSearchTimerRef.current = window.setTimeout(() => {
                  loadSessions(next)
                }, 220)
              }}
              placeholder="搜索历史对话..."
              className="h-8 w-full rounded-lg border border-black/[0.08] bg-white pl-8 pr-7 text-xs focus:border-[#0D9468] focus:outline-none"
            />
            {sessionSearch && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  if (sessionSearchTimerRef.current) window.clearTimeout(sessionSearchTimerRef.current)
                  setSessionSearch('')
                  loadSessions('')
                }}
                className="absolute right-2 top-2 rounded text-[#A1A1AA] hover:text-[#18181B]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {sessions.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs text-[#8E95A2]">
              暂无历史对话
            </div>
          ) : (
            sessions.map((s) => {
              const active = activeSessionId === s.id
              return (
                <div
                  key={s.id}
                  onClick={() => openSession(s.id, s.agent_id)}
                  className={`group cursor-pointer rounded-lg px-3 py-2 transition ${
                    active
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {s.pinned ? (
                        <Pin className="h-3 w-3 shrink-0 text-amber-500" />
                      ) : s.parent_session_id ? (
                        <GitFork className="h-3 w-3 shrink-0 text-[#0D9468]" />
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
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              saveSessionRename(s.id)
                            } else if (e.key === 'Escape') {
                              setRenamingSid('')
                            }
                          }}
                          aria-label="编辑会话名称"
                          className="h-6 min-w-0 flex-1 rounded border border-[#0D9468] bg-white px-1.5 text-xs text-[#1D2129] focus:outline-none"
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
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setRenamingSid(s.id)
                            setRenameDraft(s.title || '')
                          }}
                          title="重命名会话"
                          className="rounded p-1 text-[#86909C] hover:bg-white/80 hover:text-[#0B7A56]"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => togglePin(e, s)}
                          title={s.pinned ? '取消置顶' : '置顶会话'}
                          className="rounded p-1 hover:bg-white/80"
                        >
                          <Pin className={`h-3 w-3 ${s.pinned ? 'text-amber-500' : 'text-[#86909C]'}`} />
                        </button>
                        <button
                          type="button"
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
        {/* Single Unified 48px Top Bar */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-1.5 border-b border-black/[0.06] bg-white px-2.5 sm:gap-2 sm:px-7">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            {headerLeading}
            <SearchableSelect
              id="chat-agent-selector"
              ariaLabel="选择助手"
              size="sm"
              className="min-w-0 max-w-[116px] flex-1 sm:max-w-[144px] lg:max-w-[176px]"
              value={selectedAgentId}
              onChange={(val) => {
                setSelectedAgentId(val)
                startNewSession()
              }}
              placeholder="通用办公助手"
              searchPlaceholder="搜索企业助手..."
              options={
                agents.length === 0
                  ? [{ value: '', label: '通用办公助手', icon: <Bot className="h-3.5 w-3.5 text-[#0D9468]" /> }]
                  : agents.map((a) => ({
                      value: a.id,
                      label: a.name,
                      sublabel: a.description || a.slug,
                      icon: (
                        <span
                          className="flex h-4.5 w-4.5 items-center justify-center rounded-md text-[10px] font-bold text-white"
                          style={{ backgroundColor: a.avatar_color || '#0D9468' }}
                        >
                          {a.name.slice(0, 1)}
                        </span>
                      ),
                    }))
              }
            />

            <span className="hidden h-3.5 w-px shrink-0 bg-black/[0.08] sm:block" />

            <SearchableSelect
              id="chat-model-selector"
              ariaLabel="选择模型"
              size="sm"
              className="min-w-0 max-w-[120px] flex-1 sm:max-w-[172px] lg:max-w-[248px]"
              value={selectedModelId}
              onChange={(val) => setSelectedModelId(val)}
              placeholder={defaultChatModel ? `默认 · ${defaultChatModel.name}` : '默认模型'}
              searchPlaceholder="搜索对话模型..."
              options={[
                {
                  value: '',
                  label: defaultChatModel ? `默认 · ${defaultChatModel.name}` : '默认模型',
                  badge: defaultChatModel?.capabilities?.max_context_tokens
                    ? formatTokenCount(defaultChatModel.capabilities.max_context_tokens)
                    : undefined,
                  icon: (
                    <BrandIcon
                      brand={detectModelBrand(defaultChatModel?.name, defaultChatModel?.model_id, defaultChatModel?.base_url)}
                      size={14}
                    />
                  ),
                },
                ...chatModels.map((m) => ({
                  value: m.id,
                  label: m.name,
                  sublabel: m.model_id,
                  badge: m.capabilities?.max_context_tokens ? formatTokenCount(m.capabilities.max_context_tokens) : undefined,
                  icon: <BrandIcon brand={detectModelBrand(m.name, m.model_id, m.base_url)} size={14} />,
                })),
              ]}
            />
          </div>

          <div className="flex shrink-0 items-center gap-1 text-xs text-[#71717A]">
            {sessionUsage.totalTokens > 0 && (
              <span
                className="hidden items-center gap-1 rounded-lg bg-[#F8F9FA] px-2 py-1 font-mono text-[10.5px] text-[#52525B] md:inline-flex"
                title={`本会话累计消耗 ${sessionUsage.totalTokens.toLocaleString()} Tokens${sessionUsage.cachedTokens > 0 ? `（含 KV 缓存命中 ${sessionUsage.cachedTokens.toLocaleString()} tok）` : ''} · ${formatCredits(sessionUsage.totalCredits, { withUnit: true })}`}
              >
                <span>
                  {sessionUsage.totalTokens >= 1000
                    ? `${(sessionUsage.totalTokens / 1000).toFixed(1)}K`
                    : sessionUsage.totalTokens}{' '}
                  tok
                </span>
                <span className="text-[#A1A1AA]">·</span>
                <span className="text-[#0B7A56]">{formatCredits(sessionUsage.totalCredits, { withUnit: true })}</span>
              </span>
            )}
            {activeSessionId && (
              <ContextInspectorPopover
                sessionId={activeSessionId}
                agentId={currentAgent?.id}
                modelProviderId={selectedModelId}
                refreshKey={events.length}
                onCompacted={() => {
                  if (activeSessionId) {
                    openSession(activeSessionId, currentAgent?.id)
                  }
                }}
              />
            )}
            {(events.length > 0 || activeSessionId) && (
              <>
                {events.length > 0 && (
                  <Tooltip title="在当前长会话中快速搜索对话轮次">
                    <Button
                      size="small"
                      type={showChatSearch ? 'primary' : 'text'}
                      ghost={showChatSearch}
                      icon={<SearchOutlined />}
                      onClick={() => {
                        setShowChatSearch((v) => {
                          if (v) setChatSearchQuery('')
                          return !v
                        })
                      }}
                    >
                      <span className="hidden sm:inline">搜会话</span>
                    </Button>
                  </Tooltip>
                )}
                <Dropdown
                  trigger={['click']}
                  placement="bottomRight"
                  menu={{
                    items: [
                      {
                        key: 'html',
                        label: (
                          <div className="flex items-center justify-between gap-4">
                            <span>精美打印报告</span>
                            <span className="font-mono text-[10.5px] text-[#8F959E]">HTML/PDF</span>
                          </div>
                        ),
                        onClick: () => exportPrintableHTML(),
                      },
                      ...(activeSessionId && kbs.length > 0
                        ? [
                            {
                              key: 'archive-kb',
                              label: (
                                <div className="flex items-center justify-between gap-4 text-[#0B7A56]">
                                  <span>整组对话入知识库</span>
                                  <span className="font-mono text-[10.5px]">RAG</span>
                                </div>
                              ),
                              onClick: () => {
                                setArchiveKbId(kbs[0]?.id || '')
                                const curSess = sessions.find((s) => s.id === activeSessionId)
                                setArchiveTitle(curSess?.title || `对话沉淀-${new Date().toISOString().slice(0, 10)}`)
                                setArchiveSessionOpen(true)
                              },
                            },
                          ]
                        : []),
                      {
                        key: 'md',
                        label: (
                          <div className="flex items-center justify-between gap-4">
                            <span>Markdown 文档</span>
                            <span className="font-mono text-[10.5px] text-[#8F959E]">.md</span>
                          </div>
                        ),
                        onClick: () => exportSession('md'),
                      },
                      {
                        key: 'json',
                        label: (
                          <div className="flex items-center justify-between gap-4">
                            <span>结构化存档</span>
                            <span className="font-mono text-[10.5px] text-[#8F959E]">.json</span>
                          </div>
                        ),
                        onClick: () => exportSession('json'),
                      },
                      ...(activeSessionId
                        ? [
                            { type: 'divider' as const },
                            {
                              key: 'debug',
                              label: (
                                <div className="flex items-center justify-between gap-4">
                                  <span>运行诊断包</span>
                                  <span className="font-mono text-[10.5px] text-[#0D9468]">零密钥</span>
                                </div>
                              ),
                              onClick: () => {
                                const qs = new URLSearchParams()
                                if (currentAgent?.id) qs.set('agent_id', currentAgent.id)
                                if (selectedModelId) qs.set('model_provider_id', selectedModelId)
                                downloadWithAuth(
                                  `/api/v1/sessions/${encodeURIComponent(activeSessionId)}/debug-bundle${qs.toString() ? `?${qs.toString()}` : ''}`,
                                  `corpdock-debug-${activeSessionId}.json`,
                                ).catch(() => {})
                              },
                            },
                          ]
                        : []),
                    ] as MenuProps['items'],
                  }}
                >
                  <Button size="small" type="text" icon={<DownloadOutlined />}>
                    <span className="hidden sm:inline">导出</span>
                  </Button>
                </Dropdown>
                {activeSessionId && (
                  <Tooltip title="生成只读分享链接">
                    <Button size="small" type="text" icon={<ShareAltOutlined />} onClick={() => setShareOpen(true)}>
                      <span className="hidden sm:inline">分享</span>
                    </Button>
                  </Tooltip>
                )}
              </>
            )}
            <Tooltip title={t('capabilities.open')}>
              <Button
                size="small"
                type={showCapDrawer ? 'primary' : 'text'}
                aria-label={t('capabilities.open')}
                ghost={showCapDrawer}
                icon={<ToolOutlined />}
                onClick={() => setShowCapDrawer((v) => !v)}
              >
                <span className="hidden lg:inline">能力</span>
              </Button>
            </Tooltip>
            {headerTrailing && (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-[#E5E7EB]" />
                {headerTrailing}
              </>
            )}
          </div>
        </div>

        {/* In-Conversation Turn Search Strip */}
        {showChatSearch && events.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F8F9FB] px-4 py-2 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Input
                id="chat-session-turn-search"
                size="small"
                allowClear
                autoFocus
                prefix={<SearchOutlined className="text-[#8F959E]" />}
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setChatSearchQuery('')
                    setShowChatSearch(false)
                  }
                }}
                placeholder="输入关键词筛选当前长会话轮次（空格分隔支持多词联合查找）..."
              />
            </div>
            <div className="flex items-center gap-2">
              <Tag color="success" variant="filled" className="m-0 font-mono text-[11px]">
                命中 {chatSearchResult.matchedTurns} / {chatSearchResult.totalTurns} 轮
              </Tag>
              <Button
                size="small"
                type="text"
                aria-label="关闭会话内搜索"
                icon={<CloseOutlined />}
                onClick={() => {
                  setChatSearchQuery('')
                  setShowChatSearch(false)
                }}
              />
            </div>
          </div>
        )}

        {/* Reusable Flagship AgentChatPanel + Right Capabilities Drawer */}
        <div className="relative flex min-h-0 flex-1 bg-white">
          <div className="min-w-0 flex-1">
            <AgentChatPanel
              agent={currentAgent}
              modelProviderId={selectedModelId}
              models={models}
              onSelectModel={(mid) => setSelectedModelId(mid)}
              sessionId={activeSessionId}
              onSessionChange={selectSession}
              events={displayedEvents}
              onEventsChange={setEvents}
              kbs={kbs}
              skills={skills}
              currentUserId={currentUserId}
              currentUserRole={currentUserRole}
              prefillPrompt={prefill.prompt}
              prefillSkillSlug={prefill.skillSlug}
              prefillKbIds={prefill.kbIds}
              onConsumedPrefill={() => setPrefill({})}
              onNewSession={startNewSession}
              onForkedSession={(newSid) => {
                loadSessions()
                onSessionsChanged?.()
                openSession(newSid, selectedAgentId)
              }}
              onCompleted={() => {
                loadSessions()
                onSessionsChanged?.()
                onArtifactsUpdated?.()
                if (showCapDrawer && activeSessionRef.current) {
                  loadSandboxFiles(activeSessionRef.current)
                }
              }}
            />
          </div>
        </div>
      </div>

      <Drawer
        open={showCapDrawer}
        onClose={() => setShowCapDrawer(false)}
        size={360}
        title={t('capabilities.title', { count: activeAgentTools.length })}
        styles={{ body: { padding: 14, background: '#F8F9FB' } }}
      >
        <div className="space-y-3 text-xs">
          {currentAgent && (
            <div className="space-y-2 rounded-lg border border-[#EAECEF] bg-white p-3">
              <div className="text-xs font-semibold text-[#1F2329]">当前助手运行守卫</div>
              <div className="flex flex-wrap gap-1.5">
                <Tag variant="filled" className="m-0 font-mono text-[11px]">
                  上限 {currentAgent.max_iterations || 12} 轮
                </Tag>
                <Tag variant="filled" className="m-0 text-[11px]">
                  {currentAgent.approval_policy === 'confirm_writes'
                    ? '写入全确认'
                    : currentAgent.approval_policy === 'auto_all'
                      ? '高效全自动'
                      : '智能安全'}
                </Tag>
                <Tag variant="filled" className="m-0 font-mono text-[11px]">
                  {currentAgent.compaction_threshold_pct || 75}% 自动压缩
                </Tag>
                {currentAgent.enable_loop_guard !== false && (
                  <Tag color="success" variant="filled" className="m-0 text-[11px]">
                    防死循环护航
                  </Tag>
                )}
              </div>
              <div className="border-t border-[#EFEFF2] pt-2">
                <div className="mb-1.5 text-[11px] text-[#646A73]">快捷对话指令（点击填入）：</div>
                <div className="flex flex-wrap gap-1">
                  {['/compact', '/uncompact', '/pin ', '/max 20 ', '/ask', '/plan', '/confirm'].map((cmd) => (
                    <Button
                      key={cmd}
                      size="small"
                      className="h-6 px-2 font-mono text-[11px]"
                      onClick={() => {
                        setPrefill({ prompt: cmd })
                        setShowCapDrawer(false)
                      }}
                    >
                      {cmd.trim()}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-[#EAECEF] bg-white p-3">
            <div className="text-xs font-semibold text-[#1F2329]">已关联知识库与技能</div>
            <div className="flex flex-wrap gap-1.5">
              {(currentAgent?.kb_ids || []).map((kid) => {
                const k = (kbs || []).find((x) => x.id === kid)
                return (
                  <Tag key={kid} color="success" variant="filled" icon={<DatabaseOutlined />} className="m-0">
                    {k?.name || kid}
                  </Tag>
                )
              })}
              {(currentAgent?.skill_ids || []).map((sid) => {
                const sk = (skills || []).find((x) => x.id === sid)
                return (
                  <Tag key={sid} variant="filled" className="m-0">
                    {sk?.name || sid}
                    {sk?.require_approval ? ' · 需确认' : ''}
                  </Tag>
                )
              })}
            </div>
          </div>

          {(currentAgent?.connector_ids || []).length > 0 && (
            <div className="space-y-2 rounded-lg border border-[#EAECEF] bg-white p-3">
              <div className="text-xs font-semibold text-[#1F2329]">
                已挂载外部连接器 ({(currentAgent?.connector_ids || []).length})
              </div>
              <div className="space-y-1.5">
                {(currentAgent?.connector_ids || []).map((cid) => {
                  const conn = connectors.find((x) => x.id === cid)
                  const isPersonal = conn?.auth_scope === 'personal'
                  return (
                    <div
                      key={cid}
                      className="flex items-center justify-between gap-2 rounded-md bg-[#F8F9FB] px-2.5 py-1.5"
                    >
                      <span className="truncate font-medium text-[#1F2329]">{conn?.name || cid}</span>
                      <Tag
                        color={isPersonal ? (conn?.personal_bound ? 'geekblue' : 'warning') : 'default'}
                        variant="filled"
                        icon={isPersonal ? <KeyOutlined /> : undefined}
                        className="m-0 shrink-0 text-[10.5px]"
                      >
                        {isPersonal ? (conn?.personal_bound ? '个人·已授权' : '个人·待绑定') : '企业公共'}
                      </Tag>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-[#EAECEF] bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[#1F2329]">
                <FolderOpenOutlined className="text-[#0D9468]" />
                <span>{t('sandbox.title')}</span>
                <Tag variant="filled" className="m-0 text-[10.5px]">
                  {sandboxTotalCount === 1 ? t('sandbox.singleFile') : t('sandbox.fileCount', { count: sandboxTotalCount })} · {formatBytes(sandboxTotalBytes)}
                </Tag>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="small"
                  type="text"
                  icon={<ReloadOutlined spin={sandboxLoading} />}
                  aria-label={t('sandbox.refresh')}
                  disabled={!activeSessionId || sandboxLoading}
                  onClick={() => activeSessionId && loadSandboxFiles(activeSessionId)}
                />
                {sandboxTotalCount > 0 && (
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    loading={sandboxCleaning}
                    disabled={Boolean(cleaningSessionId) && !sandboxCleaning}
                    onClick={handleCleanSandbox}
                  >
                    清空
                  </Button>
                )}
              </div>
            </div>
            {!activeSessionId ? (
              <div className="text-[11px] text-[#8F959E]">发起对话后可实时查看沙箱中的上传与产件文件。</div>
            ) : sandboxFiles.length === 0 ? (
              <div className="text-[11px] text-[#8F959E]">当前沙箱工作区为空。</div>
            ) : (
              <div className="max-h-48 space-y-1 overflow-y-auto">
                {sandboxFiles.map((f) => (
                  <div
                    key={f.path}
                    className="flex items-center justify-between gap-2 rounded-md bg-[#F8F9FB] px-2 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <Tag
                          color={f.group === 'outputs' ? 'success' : f.group === 'uploads' ? 'blue' : 'default'}
                          variant="filled"
                          className="m-0 px-1 text-[10px]"
                        >
                          {f.group === 'outputs' ? '产件' : f.group === 'uploads' ? '上传' : '临时'}
                        </Tag>
                        <span className="truncate font-medium text-[#1F2329]" title={f.path}>
                          {f.name}
                        </span>
                      </div>
                      <div className="truncate text-[10.5px] text-[#8F959E]">
                        {formatBytes(f.size_bytes)} · {f.path}
                      </div>
                    </div>
                    <Button
                      size="small"
                      type="text"
                      icon={<DownloadOutlined />}
                      onClick={() =>
                        downloadWithAuth(
                          `/api/v1/sessions/${encodeURIComponent(activeSessionId)}/sandbox/download?path=${encodeURIComponent(f.path)}`,
                          f.name,
                        )
                      }
                    />
                  </div>
                ))}
              </div>
            )}
            {sandboxTotalCount > sandboxFiles.length && (
              <div className="text-[11px] text-[#8F959E]">
                {t('sandbox.previewCount', { shown: sandboxFiles.length })}
              </div>
            )}
          </div>

          {Array.from(new Set(activeAgentTools.map((t) => t.category))).map((cat) => (
            <div key={cat} className="space-y-1.5">
              <div className="px-1 text-[11px] font-semibold text-[#8F959E]">{cat}</div>
              <div className="divide-y divide-[#EFEFF2] rounded-lg border border-[#EAECEF] bg-white">
                {activeAgentTools
                  .filter((t) => t.category === cat)
                  .map((t) => (
                    <div key={t.id} className="px-3 py-2">
                      <div className="font-medium text-[#1F2329]">{t.label}</div>
                      <div className="mt-0.5 text-[11px] text-[#646A73]">{t.description}</div>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </Drawer>
      <SessionShareModal
        open={shareOpen}
        sessionId={activeSessionId}
        defaultTitle={sessions.find((s) => s.id === activeSessionId)?.title || `${currentAgent?.name || '企坞'} 对话分享`}
        onClose={() => setShareOpen(false)}
      />

      <Modal
        open={showShortcuts}
        onCancel={() => setShowShortcuts(false)}
        footer={null}
        width={480}
        title="常用快捷键"
      >
        <div className="divide-y divide-[#EFEFF2] text-xs">
          {[
            { key: '⌘ K / Ctrl K', desc: '快速搜索和切换页面' },
            { key: '⌘ , / Ctrl ,', desc: '打开系统管理后台' },
            { key: '@', desc: '引用公司知识库、具体文档或技能' },
            { key: '/compact [重点]', desc: '手动四段式压缩较早对话历史' },
            { key: '/uncompact', desc: '无损撤销最近一次上下文压缩' },
            { key: '/pin 规则', desc: '固定本会话回答口径与约束' },
            { key: '/clear', desc: '开启全新空白上下文会话' },
            { key: '/max 20 [任务]', desc: '单轮临时放宽自主循环上限' },
            { key: '/ask · /plan · /confirm · /auto', desc: '一键切换问答/规划/确认/智能权限模式' },
            { key: '⌘ V / Ctrl V', desc: '直接粘贴截图并让助手解读' },
            { key: 'Enter / Shift+Enter', desc: '发送消息 / 换行' },
            { key: 'Esc', desc: '关闭浮层，或在生成中即时停止' },
          ].map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-3 py-2">
              <span className="text-[#4E5969]">{row.desc}</span>
              <Tag className="m-0 shrink-0 font-mono text-[11px]">{row.key}</Tag>
            </div>
          ))}
        </div>
      </Modal>

      {archiveToast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-md border border-[#C5E6D8] bg-[#EEF7F3] px-4 py-2 text-xs font-medium text-[#0B7A56] shadow-md">
          {archiveToast}
        </div>
      )}

      <Modal
        open={Boolean(archiveSessionOpen && activeSessionId)}
        onCancel={() => setArchiveSessionOpen(false)}
        title="整组对话沉淀入企业知识库"
        okText={archivingSession ? '切片入库中...' : '确认沉淀入库'}
        confirmLoading={archivingSession}
        okButtonProps={{ disabled: !(archiveKbId || kbs[0]?.id) }}
        onOk={async () => {
          const targetKb = archiveKbId || kbs[0]?.id || ''
          setArchivingSession(true)
          try {
            const res = await apiJSON<{ filename: string; turns: number; chunk_count: number }>(
              `/api/v1/sessions/${encodeURIComponent(activeSessionId)}/archive-to-kb`,
              {
                method: 'POST',
                body: JSON.stringify({ kb_id: targetKb, filename: archiveTitle.trim() }),
              },
            )
            setArchiveSessionOpen(false)
            message.success(`已沉淀「${res.filename}」（共 ${res.turns} 轮对话 · ${res.chunk_count} 个语义切片）`)
          } catch (e: any) {
            message.error('归档失败：' + (e?.message || '请确认知识库访问权限'))
          } finally {
            setArchivingSession(false)
          }
        }}
      >
        <p className="mb-3 text-xs text-[#646A73]">
          将本组对话的全部提问与 AI 回答整理为标准 Markdown 文档，自动切片并向量化，供同部门同事随时检索。
        </p>
        <div className="space-y-3">
          <div>
            <label htmlFor="archive-session-kb" className="mb-1 block text-xs font-medium text-[#1F2329]">
              目标知识库
            </label>
            <Select
              id="archive-session-kb"
              className="w-full"
              value={archiveKbId || kbs[0]?.id || undefined}
              onChange={(v) => setArchiveKbId(v)}
              options={kbs.map((kb) => ({ value: kb.id, label: kb.name }))}
            />
          </div>
          <div>
            <label htmlFor="archive-session-title" className="mb-1 block text-xs font-medium text-[#1F2329]">
              归档文档标题
            </label>
            <Input
              id="archive-session-title"
              value={archiveTitle}
              onChange={(e) => setArchiveTitle(e.target.value)}
              placeholder="例如：2026 Q4 区域经营分析讨论纪要"
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
