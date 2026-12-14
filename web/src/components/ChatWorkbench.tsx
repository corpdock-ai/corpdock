import { ReactNode, useEffect, useState } from 'react'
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
  currentUserRole,
  headerLeading,
  headerTrailing,
}: Props) {
  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentId || agents[0]?.id || '')
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [sessionSearch, setSessionSearch] = useState('')
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionId || '')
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
  const [sandboxFiles, setSandboxFiles] = useState<
    Array<{ path: string; name: string; group: string; size_bytes: number; modified_at: string }>
  >([])
  const [sandboxTotalBytes, setSandboxTotalBytes] = useState(0)
  const [sandboxLoading, setSandboxLoading] = useState(false)
  const [sandboxCleaning, setSandboxCleaning] = useState(false)

  const loadSandboxFiles = async (sid: string) => {
    if (!sid) {
      setSandboxFiles([])
      setSandboxTotalBytes(0)
      return
    }
    setSandboxLoading(true)
    try {
      const res = await apiJSON<{
        files: Array<{ path: string; name: string; group: string; size_bytes: number; modified_at: string }>
        total_bytes: number
      }>(`/api/v1/sessions/${encodeURIComponent(sid)}/sandbox/files`)
      setSandboxFiles(res.files || [])
      setSandboxTotalBytes(res.total_bytes || 0)
    } catch {
      setSandboxFiles([])
      setSandboxTotalBytes(0)
    } finally {
      setSandboxLoading(false)
    }
  }

  const handleCleanSandbox = async () => {
    if (!activeSessionId || sandboxCleaning) return
    if (!window.confirm('确认清空当前会话沙箱中的临时文件与上传副本？（已保存的产件历史不受影响）')) return
    setSandboxCleaning(true)
    try {
      const res = await apiJSON<{ removed_files: number; freed_bytes: number }>(
        `/api/v1/sessions/${encodeURIComponent(activeSessionId)}/sandbox/files`,
        { method: 'DELETE' }
      )
      setSandboxFiles([])
      setSandboxTotalBytes(0)
      setArchiveToast(`已清理沙箱 ${res.removed_files || 0} 个文件`)
      setTimeout(() => setArchiveToast(''), 3000)
    } catch (e: any) {
      setArchiveToast(`清理失败：${e?.message || '未知错误'}`)
      setTimeout(() => setArchiveToast(''), 3000)
    } finally {
      setSandboxCleaning(false)
    }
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
    } else if (!activeSessionId) {
      setSandboxFiles([])
      setSandboxTotalBytes(0)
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
      if (initialPrompt || initialSkillSlug || initialKbIds?.length) {
        setPrefill({ prompt: initialPrompt, skillSlug: initialSkillSlug, kbIds: initialKbIds })
      }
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

  function exportPrintableHTML() {
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>')
    const blocksHtml = events
      .filter((ev) => (ev.type === 'user' || ev.type === 'message') && ev.content)
      .map((ev) =>
        ev.type === 'user'
          ? `<div class="turn user"><div class="label">提问</div><div class="body">${esc(ev.content || '')}</div></div>`
          : `<div class="turn assistant"><div class="label">${esc(currentAgent?.name || '企坞助手')}</div><div class="body">${esc(ev.content || '')}</div></div>`,
      )
      .join('\n')
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>企坞对话报告 - ${currentAgent?.name || '企坞助手'}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #18181B; background: #F8F9FA; margin: 0; padding: 32px 16px; line-height: 1.7; }
  .sheet { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #E5E7EB; border-radius: 16px; padding: 32px 36px; }
  .head { border-bottom: 1px solid #EAECEF; padding-bottom: 16px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: baseline; }
  .brand { font-size: 18px; font-weight: 700; color: #0D9468; }
  .meta { font-size: 12px; color: #71717A; }
  .turn { margin-bottom: 18px; padding: 14px 18px; border-radius: 12px; }
  .turn.user { background: #F4F5F7; }
  .turn.assistant { background: #F6FBF9; border: 1px solid #D1FAE5; }
  .label { font-size: 12px; font-weight: 600; color: #0B7A56; margin-bottom: 6px; }
  .turn.user .label { color: #52525B; }
  .body { font-size: 14px; word-break: break-word; }
  .foot { margin-top: 28px; padding-top: 12px; border-top: 1px solid #EAECEF; font-size: 11px; color: #A1A1AA; text-align: center; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: none; padding: 0; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div class="brand">企坞 CorpDock · 对话报告</div>
      <div class="meta">${currentAgent?.name || '通用办公助手'} · 导出于 ${new Date().toLocaleString()}</div>
    </div>
    ${blocksHtml || '<p>暂无对话内容</p>'}
    <div class="foot">由企坞 CorpDock 企业级工作台生成 · 支持浏览器直接打印或另存为 PDF</div>
  </div>
</body>
</html>`
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-report-${activeSessionId || new Date().toISOString().slice(0, 10)}.html`
    a.click()
    URL.revokeObjectURL(url)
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
              onClick={() => loadSessions()}
              className="rounded-md p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
              title="刷新"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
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
                setSessionSearch(e.target.value)
                loadSessions(e.target.value)
              }}
              placeholder="搜索历史对话..."
              className="h-8 w-full rounded-lg border border-black/[0.08] bg-white pl-8 pr-2.5 text-xs focus:border-[#0D9468] focus:outline-none"
            />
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
        {/* Single Unified 48px Top Bar */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-black/[0.06] bg-white px-2.5 sm:gap-2 sm:px-5">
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
                  <button
                    type="button"
                    onClick={() => {
                      setShowChatSearch((v) => {
                        if (v) setChatSearchQuery('')
                        return !v
                      })
                    }}
                    className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs transition ${
                      showChatSearch
                        ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                        : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                    }`}
                    title="在当前长会话中快速搜索对话轮次"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">搜会话</span>
                  </button>
                )}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setExportMenuOpen((v) => !v)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-[#52525B] transition hover:bg-black/[0.04] hover:text-[#18181B]"
                    title="导出对话报告"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">导出</span>
                  </button>
                  {exportMenuOpen && (
                    <div className="absolute right-0 top-8 z-30 w-48 rounded-xl border border-black/[0.08] bg-white p-1.5 text-xs shadow-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false)
                          exportPrintableHTML()
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[#18181B] hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                      >
                        <span>精美打印报告</span>
                        <span className="font-mono text-[10px] text-[#8E95A2]">HTML/PDF</span>
                      </button>
                      {activeSessionId && kbs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setExportMenuOpen(false)
                            setArchiveKbId(kbs[0]?.id || '')
                            const curSess = sessions.find((s) => s.id === activeSessionId)
                            setArchiveTitle(curSess?.title || `对话沉淀-${new Date().toISOString().slice(0, 10)}`)
                            setArchiveSessionOpen(true)
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[#0B7A56] hover:bg-[#EEF7F3]"
                        >
                          <span>整组对话入知识库</span>
                          <span className="font-mono text-[10px] text-[#0D9468]">RAG</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false)
                          exportSession('md')
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[#18181B] hover:bg-[#F4F5F7]"
                      >
                        <span>Markdown 文档</span>
                        <span className="font-mono text-[10px] text-[#8E95A2]">.md</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false)
                          exportSession('json')
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[#52525B] hover:bg-[#F4F5F7]"
                      >
                        <span>结构化存档</span>
                        <span className="font-mono text-[10px] text-[#8E95A2]">.json</span>
                      </button>
                      {activeSessionId && (
                        <button
                          type="button"
                          onClick={() => {
                            setExportMenuOpen(false)
                            const qs = new URLSearchParams()
                            if (currentAgent?.id) qs.set('agent_id', currentAgent.id)
                            if (selectedModelId) qs.set('model_provider_id', selectedModelId)
                            downloadWithAuth(
                              `/api/v1/sessions/${encodeURIComponent(activeSessionId)}/debug-bundle${qs.toString() ? `?${qs.toString()}` : ''}`,
                              `corpdock-debug-${activeSessionId}.json`,
                            ).catch(() => {})
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[#52525B] hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                          title="导出严格零密钥的运行排障包（含上下文分布、工具耗时、循环守卫与确认记录）"
                        >
                          <span>运行诊断包</span>
                          <span className="font-mono text-[10px] text-[#0D9468]">零密钥</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {activeSessionId && (
                  <button
                    type="button"
                    onClick={() => setShareOpen(true)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-[#52525B] transition hover:bg-black/[0.04] hover:text-[#18181B]"
                    title="生成只读分享链接"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">分享</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => setShowCapDrawer((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs transition ${
                showCapDrawer
                  ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                  : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
              }`}
              title="查看当前助手可用能力"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">能力</span>
            </button>
            {headerTrailing && (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-black/[0.08]" />
                {headerTrailing}
              </>
            )}
          </div>
        </div>

        {/* In-Conversation Turn Search Strip (Sprint 94) */}
        {showChatSearch && events.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C5E6D8] bg-[#F6FBF9] px-4 py-2 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
              <input
                id="chat-session-turn-search"
                name="chat_session_turn_search"
                type="search"
                aria-label="搜索当前会话内的消息与工具调用"
                autoFocus
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setChatSearchQuery('')
                    setShowChatSearch(false)
                  }
                }}
                placeholder="输入关键词筛选当前长会话轮次（空格分隔支持多词联合查找）..."
                className="h-7 min-w-0 flex-1 rounded-lg border border-[#C5E6D8] bg-white px-2.5 text-xs text-[#18181B] outline-none focus:border-[#0D9468]"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#0B7A56]">
                命中 {chatSearchResult.matchedTurns} / {chatSearchResult.totalTurns} 轮
              </span>
              {chatSearchQuery && (
                <button
                  type="button"
                  onClick={() => setChatSearchQuery('')}
                  className="rounded-md px-2 py-0.5 text-[11px] text-[#52525B] hover:bg-white hover:text-[#18181B]"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                aria-label="关闭会话内搜索"
                onClick={() => {
                  setChatSearchQuery('')
                  setShowChatSearch(false)
                }}
                className="rounded-md p-1 text-[#71717A] hover:bg-white hover:text-[#18181B]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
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
              onSessionChange={(sid) => setActiveSessionId(sid)}
              events={displayedEvents}
              onEventsChange={setEvents}
              kbs={kbs}
              skills={skills}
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
                if (showCapDrawer && activeSessionId) {
                  loadSandboxFiles(activeSessionId)
                }
              }}
            />
          </div>

          {showCapDrawer && (
            <aside className="flex w-80 shrink-0 flex-col border-l border-black/[0.07] bg-[#F8F9FA]">
              <div className="flex items-center justify-between border-b border-black/[0.06] bg-white px-4 py-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
                  <Wrench className="h-3.5 w-3.5 text-[#0D9468]" />
                  助手可用能力 ({activeAgentTools.length})
                </div>
                <button
                  type="button"
                  onClick={() => setShowCapDrawer(false)}
                  aria-label="关闭能力面板"
                  className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
                {/* Active Agent Runtime Guardrails & Quick Slash Commands */}
                {currentAgent && (
                  <div className="space-y-2 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9]/80 p-3">
                    <div className="text-[11px] font-semibold text-[#0B7A56]">当前助手运行守卫</div>
                    <div className="flex flex-wrap gap-1.5 text-[10.5px]">
                      <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[#18181B] ring-1 ring-black/[0.05]">
                        上限 {currentAgent.max_iterations || 12} 轮
                      </span>
                      <span className="rounded-md bg-white px-2 py-0.5 text-[#18181B] ring-1 ring-black/[0.05]">
                        {currentAgent.approval_policy === 'confirm_writes'
                          ? '写入全确认'
                          : currentAgent.approval_policy === 'auto_all'
                            ? '高效全自动'
                            : '智能安全'}
                      </span>
                      <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[#52525B] ring-1 ring-black/[0.05]">
                        {currentAgent.compaction_threshold_pct || 75}% 自动压缩
                      </span>
                      {currentAgent.enable_loop_guard !== false && (
                        <span className="rounded-md bg-[#EEF7F3] px-2 py-0.5 text-[#0B7A56]">
                          防死循环护航
                        </span>
                      )}
                    </div>
                    <div className="border-t border-[#C5E6D8]/70 pt-2">
                      <div className="mb-1 text-[10.5px] text-[#52525B]">快捷对话指令（点按填入）：</div>
                      <div className="flex flex-wrap gap-1">
                        {['/compact', '/uncompact', '/pin ', '/max 20 ', '/plan', '/ask'].map((cmd) => (
                          <button
                            key={cmd}
                            type="button"
                            onClick={() => {
                              setPrefill({ prompt: cmd })
                              setShowCapDrawer(false)
                            }}
                            className="rounded-md border border-[#C5E6D8] bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#0B7A56] transition hover:bg-[#EEF7F3]"
                          >
                            {cmd.trim()}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Mounted KBs & Skills */}
                <div className="space-y-1.5 rounded-xl border border-black/[0.06] bg-white p-3">
                  <div className="text-[11px] font-semibold text-[#52525B]">已关联知识库与技能</div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {(currentAgent?.kb_ids || []).map((kid) => {
                      const k = (kbs || []).find((x) => x.id === kid)
                      return (
                        <span
                          key={kid}
                          className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56]"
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
                          className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] font-medium text-[#3F3F46]"
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          {sk?.name || sid}
                          {sk?.require_approval && (
                            <span className="rounded bg-rose-100 px-1 text-[9px] text-rose-700">需确认</span>
                          )}
                        </span>
                      )
                    })}
                  </div>
                </div>

                {/* Mounted External MCP Connectors (Enterprise vs Personal Auth Status) */}
                {(currentAgent?.connector_ids || []).length > 0 && (
                  <div className="space-y-2 rounded-xl border border-black/[0.06] bg-white p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#52525B]">
                      <Plug className="h-3.5 w-3.5 text-[#0D9468]" />
                      已挂载外部连接器 ({(currentAgent?.connector_ids || []).length})
                    </div>
                    <div className="space-y-1.5">
                      {(currentAgent?.connector_ids || []).map((cid) => {
                        const conn = connectors.find((x) => x.id === cid)
                        const isPersonal = conn?.auth_scope === 'personal'
                        return (
                          <div
                            key={cid}
                            className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.05] bg-[#FAFAFB] px-2.5 py-1.5"
                          >
                            <span className="min-w-0 truncate text-[11px] font-medium text-[#18181B]">
                              {conn?.name || cid}
                            </span>
                            {isPersonal ? (
                              <span
                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                                  conn?.personal_bound
                                    ? 'bg-indigo-50 text-indigo-700'
                                    : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {conn?.personal_bound ? (
                                  <UserCheck className="h-2.5 w-2.5" />
                                ) : (
                                  <KeyRound className="h-2.5 w-2.5" />
                                )}
                                {conn?.personal_bound ? '个人·已授权' : '个人·待绑定'}
                              </span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600">
                                <Building2 className="h-2.5 w-2.5" />
                                企业公共
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Live Sandbox Workspace Files Inspector (Sprint 73) */}
                <div className="space-y-2 rounded-xl border border-black/[0.06] bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#18181B]">
                      <FolderOpen className="h-3.5 w-3.5 text-[#0D9468]" />
                      <span>会话沙箱文件</span>
                      <span className="rounded-full bg-[#F4F5F7] px-1.5 py-0.5 text-[10px] font-normal text-[#71717A]">
                        {sandboxFiles.length} 个 · {formatBytes(sandboxTotalBytes)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => activeSessionId && loadSandboxFiles(activeSessionId)}
                        disabled={!activeSessionId || sandboxLoading}
                        title="刷新沙箱文件列表"
                        className="rounded-md p-1 text-[#71717A] transition hover:bg-black/[0.05] hover:text-[#18181B] disabled:opacity-40"
                      >
                        <RefreshCw className={`h-3 w-3 ${sandboxLoading ? 'animate-spin' : ''}`} />
                      </button>
                      {sandboxFiles.length > 0 && (
                        <button
                          type="button"
                          onClick={handleCleanSandbox}
                          disabled={sandboxCleaning}
                          title="清空当前会话沙箱临时文件"
                          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] text-rose-600 transition hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" />
                          清空
                        </button>
                      )}
                    </div>
                  </div>
                  {!activeSessionId ? (
                    <div className="text-[11px] text-[#8E95A2]">发起对话后可实时查看沙箱中的上传与产件文件。</div>
                  ) : sandboxLoading && sandboxFiles.length === 0 ? (
                    <div className="text-[11px] text-[#8E95A2]">正在读取沙箱目录...</div>
                  ) : sandboxFiles.length === 0 ? (
                    <div className="text-[11px] text-[#8E95A2]">当前沙箱工作区为空（上传附件或生成图表后将显示在此）。</div>
                  ) : (
                    <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
                      {sandboxFiles.map((f) => {
                        const grpLabel =
                          f.group === 'outputs' ? '产件' : f.group === 'uploads' ? '上传' : '临时'
                        const grpCls =
                          f.group === 'outputs'
                            ? 'bg-[#EEF7F3] text-[#0B7A56]'
                            : f.group === 'uploads'
                            ? 'bg-sky-50 text-sky-700'
                            : 'bg-black/[0.05] text-[#52525B]'
                        return (
                          <div
                            key={f.path}
                            className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.05] bg-[#FAFAFB] px-2 py-1.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className={`shrink-0 rounded px-1 py-0.2 text-[9.5px] font-medium ${grpCls}`}>
                                  {grpLabel}
                                </span>
                                <span className="truncate text-[11px] font-medium text-[#18181B]" title={f.path}>
                                  {f.name}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[10px] text-[#8E95A2]">
                                {formatBytes(f.size_bytes)} · {f.path}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                downloadWithAuth(
                                  `/api/v1/sessions/${encodeURIComponent(activeSessionId)}/sandbox/download?path=${encodeURIComponent(f.path)}`,
                                  f.name
                                )
                              }
                              title={`下载 ${f.name}`}
                              className="shrink-0 rounded-md border border-black/[0.08] bg-white p-1 text-[#52525B] transition hover:border-[#0D9468]/40 hover:text-[#0D9468]"
                            >
                              <Download className="h-3 w-3" />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Grouped Active Tools */}
                {Array.from(new Set(activeAgentTools.map((t) => t.category))).map((cat) => (
                  <div key={cat} className="space-y-1.5">
                    <div className="px-1 text-[10.5px] font-semibold text-[#8E95A2]">{cat}</div>
                    {activeAgentTools
                      .filter((t) => t.category === cat)
                      .map((t) => (
                        <div
                          key={t.id}
                          className="rounded-xl border border-black/[0.06] bg-white px-3 py-2"
                        >
                          <div className="font-medium text-[#18181B]">{t.label}</div>
                          <div className="mt-0.5 text-[11px] leading-snug text-[#71717A]">{t.description}</div>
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
        defaultTitle={sessions.find((s) => s.id === activeSessionId)?.title || `${currentAgent?.name || '企坞'} 对话分享`}
        onClose={() => setShareOpen(false)}
      />

      {showShortcuts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setShowShortcuts(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-black/[0.08] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
                <Keyboard className="h-4 w-4 text-[#0D9468]" />
                常用快捷键
              </div>
              <button
                type="button"
                aria-label="关闭快捷键说明"
                onClick={() => setShowShortcuts(false)}
                className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-black/[0.05] px-5 py-2 text-xs">
              {[
                { key: '⌘ K / Ctrl K', desc: '快速搜索和切换页面' },
                { key: '⌘ , / Ctrl ,', desc: '打开系统设置' },
                { key: '@', desc: '引用公司知识库、具体文档或技能' },
                { key: '/compact [重点]', desc: '手动四段式压缩较早对话历史，释放上下文窗口' },
                { key: '/uncompact', desc: '无损撤销最近一次上下文压缩，恢复完整原文' },
                { key: '/pin 规则', desc: '固定本会话回答口径与约束（压缩历史永不丢失）' },
                { key: '/clear', desc: '开启全新空白上下文会话，切换话题不串味' },
                { key: '/max 20 [任务]', desc: '单轮临时放宽自主循环上限（2–30 轮）' },
                { key: '/plan · /ask · /auto', desc: '一键切换只读规划 / 写入确认 / 智能安全模式' },
                { key: '⌘ V / Ctrl V', desc: '直接粘贴截图并让助手解读' },
                { key: 'Enter / Shift+Enter', desc: '发送消息 / 换行' },
                { key: 'Esc', desc: '关闭浮层，或在助手生成中即时停止' },
              ].map((row) => (
                <div key={row.key} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-[#52525B]">{row.desc}</span>
                  <kbd className="shrink-0 rounded-md border border-black/[0.08] bg-[#F8F9FA] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#27272A]">
                    {row.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {archiveToast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl border border-[#C5E6D8] bg-[#EEF7F3] px-4 py-2.5 text-xs font-medium text-[#0B7A56] shadow-lg">
          {archiveToast}
        </div>
      )}

      {archiveSessionOpen && activeSessionId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setArchiveSessionOpen(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl border border-black/[0.08] bg-white p-5 text-xs shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="text-sm font-semibold text-[#18181B]">整组对话沉淀入企业知识库</div>
              <p className="mt-1 text-[11px] text-[#71717A]">
                将本组对话的全部提问与 AI 回答整理为标准 Markdown 文档，自动切片并向量化，供同部门同事随时检索。
              </p>
            </div>
            <div className="space-y-3">
              <div>
                <label htmlFor="archive-session-kb" className="mb-1 block font-medium text-[#52525B]">
                  目标知识库
                </label>
                <select
                  id="archive-session-kb"
                  value={archiveKbId || kbs[0]?.id || ''}
                  onChange={(e) => setArchiveKbId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs text-[#18181B]"
                >
                  {kbs.map((kb) => (
                    <option key={kb.id} value={kb.id}>
                      {kb.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="archive-session-title" className="mb-1 block font-medium text-[#52525B]">
                  归档文档标题
                </label>
                <input
                  id="archive-session-title"
                  value={archiveTitle}
                  onChange={(e) => setArchiveTitle(e.target.value)}
                  placeholder="例如：2026 Q4 区域经营分析讨论纪要"
                  className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-3 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setArchiveSessionOpen(false)}
                className="rounded-lg border border-black/[0.1] px-3.5 py-1.5 text-xs text-[#52525B] hover:bg-[#F4F5F7]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={archivingSession || !(archiveKbId || kbs[0]?.id)}
                onClick={async () => {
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
                    setArchiveToast(`已沉淀「${res.filename}」（共 ${res.turns} 轮对话 · ${res.chunk_count} 个语义切片）`)
                    setTimeout(() => setArchiveToast(''), 4000)
                  } catch (e: any) {
                    setArchiveToast('归档失败：' + (e?.message || '请确认知识库访问权限'))
                    setTimeout(() => setArchiveToast(''), 4000)
                  } finally {
                    setArchivingSession(false)
                  }
                }}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                {archivingSession ? '切片入库中...' : '确认沉淀入库'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
