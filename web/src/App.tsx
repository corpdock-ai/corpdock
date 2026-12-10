import { useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Bot,
  Clock,
  Database,
  FileText,
  GitFork,
  LayoutGrid,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plug,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react'
import {
  AgentItem,
  ChannelConfigItem,
  ConnectorItem,
  DepartmentItem,
  KBItem,
  ModelItem,
  SessionItem,
  SkillItem,
  apiJSON,
} from './lib/api'
import AgentsWorkbench from './components/AgentsWorkbench'
import AssetsPage from './components/AssetsPage'
import AutomationsPage from './components/AutomationsPage'
import ChatWorkbench from './components/ChatWorkbench'
import CommandPaletteModal from './components/CommandPaletteModal'
import EmbedWidgetView from './components/EmbedWidgetView'
import EmployeePortalPage from './components/EmployeePortalPage'
import KnowledgePage from './components/KnowledgePage'
import SettingsModal, {
  DEFAULT_WORKSPACE_PREFS,
  SettingsSectionId,
  WorkspaceModulePrefs,
} from './components/SettingsModal'
import ToolboxPage from './components/ToolboxPage'
import WikiPage from './components/WikiPage'

type DailyNavId =
  | 'chat'
  | 'portal'
  | 'knowledge'
  | 'wiki'
  | 'agents'
  | 'artifacts'
  | 'automations'
  | 'toolbox'

const DAILY_TITLES: Record<DailyNavId, string> = {
  chat: '新对话',
  portal: '应用广场',
  knowledge: '知识库',
  wiki: '企业 Wiki',
  agents: '智能体',
  artifacts: '产物',
  automations: '自动化',
  toolbox: '工具箱',
}

const PREFS_STORAGE_KEY = 'corpdock_workspace_prefs_v12'

function loadLocalPrefs(): WorkspaceModulePrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (raw) {
      return { ...DEFAULT_WORKSPACE_PREFS, ...JSON.parse(raw) }
    }
  } catch {}
  return DEFAULT_WORKSPACE_PREFS
}

export default function App() {
  // Standalone WeKnora-style Web Embed Widget Route (/embed/<channelId>?token=em_...)
  const embedPathMatch = window.location.pathname.match(/^\/embed\/([^/]+)$/)
  const urlParams = new URLSearchParams(window.location.search)
  const embedChannelId = embedPathMatch?.[1] || urlParams.get('embed') || ''
  if (embedChannelId) {
    return <EmbedWidgetView channelId={embedChannelId} initialToken={urlParams.get('token') || ''} />
  }

  const [workspacePrefs, setWorkspacePrefs] = useState<WorkspaceModulePrefs>(loadLocalPrefs)
  const [nav, setNav] = useState<DailyNavId>(() => loadLocalPrefs().defaultHome || 'chat')
  const [collapsed, setCollapsed] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('general')
  const [cmdkOpen, setCmdkOpen] = useState(false)

  // Shared enterprise state
  const [agents, setAgents] = useState<AgentItem[]>([])
  const [models, setModels] = useState<ModelItem[]>([])
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [connectors, setConnectors] = useState<ConnectorItem[]>([])
  const [kbs, setKbs] = useState<KBItem[]>([])
  const [channels, setChannels] = useState<ChannelConfigItem[]>([])
  const [departments, setDepartments] = useState<DepartmentItem[]>([])
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [activeSidebarSessionId, setActiveSidebarSessionId] = useState('')
  const [newChatNonce, setNewChatNonce] = useState(0)
  const [health, setHealth] = useState<{
    status: string
    version?: string
    storage_driver?: string
    object_storage?: string
    database?: string
  }>({ status: 'checking' })

  const [jumpChatCtx, setJumpChatCtx] = useState<{
    sessionId?: string
    agentId?: string
    prompt?: string
    skillSlug?: string
    kbIds?: string[]
  } | null>(null)

  async function loadSessions() {
    try {
      const sRes = await apiJSON<{ items: SessionItem[] }>('/api/v1/sessions')
      setSessions(sRes.items || [])
    } catch {}
  }

  async function loadGlobal() {
    try {
      const [h, ag, mo, sk, co, kb, ch, dp, ss] = await Promise.all([
        apiJSON<any>('/api/v1/health'),
        apiJSON<{ items: AgentItem[] }>('/api/v1/agents'),
        apiJSON<{ items: ModelItem[] }>('/api/v1/models'),
        apiJSON<{ items: SkillItem[] }>('/api/v1/skills'),
        apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors'),
        apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases'),
        apiJSON<{ items: ChannelConfigItem[] }>('/api/v1/channels'),
        apiJSON<{ items: DepartmentItem[] }>('/api/v1/departments'),
        apiJSON<{ items: SessionItem[] }>('/api/v1/sessions'),
      ])
      setHealth(h)
      setAgents(ag.items || [])
      setModels(mo.items || [])
      setSkills(sk.items || [])
      setConnectors(co.items || [])
      setKbs(kb.items || [])
      setChannels(ch.items || [])
      setDepartments(dp.items || [])
      setSessions(ss.items || [])
    } catch {
      setHealth({ status: 'offline' })
    }
  }

  useEffect(() => {
    loadGlobal()
  }, [])

  // Global Keyboard Shortcuts: ⌘K (Command Palette) & ⌘, (Settings Modal)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdkOpen((v) => !v)
      } else if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault()
        setSettingsOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function updatePrefs(next: WorkspaceModulePrefs) {
    setWorkspacePrefs(next)
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next))
    } catch {}
  }

  function openSettings(sec: SettingsSectionId = 'general') {
    setSettingsSection(sec)
    setSettingsOpen(true)
  }

  function startNewChat() {
    setActiveSidebarSessionId('')
    setJumpChatCtx(null)
    setNewChatNonce((n) => n + 1)
    setNav('chat')
  }

  function openRecentSession(s: SessionItem) {
    setActiveSidebarSessionId(s.id)
    setJumpChatCtx({ sessionId: s.id, agentId: s.agent_id })
    setNav('chat')
  }

  async function togglePinSession(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    await apiJSON(`/api/v1/sessions/${s.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: !s.pinned }),
    })
    loadSessions()
  }

  async function deleteSidebarSession(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    if (!confirm(`确认删除会话「${s.title || s.id}」？`)) return
    await apiJSON(`/api/v1/sessions/${s.id}`, { method: 'DELETE' })
    if (activeSidebarSessionId === s.id) startNewChat()
    loadSessions()
  }

  const dailyNavItems = useMemo(() => {
    const list: Array<{ id: DailyNavId; label: string; icon: any; isToolbox?: boolean }> = [
      { id: 'chat', label: '新对话', icon: SquarePen },
    ]
    if (workspacePrefs.showPortal) {
      list.push({ id: 'portal', label: '应用广场', icon: LayoutGrid })
    }
    list.push({ id: 'knowledge', label: '知识库', icon: Database })
    if (workspacePrefs.showWiki) {
      list.push({ id: 'wiki', label: '企业 Wiki', icon: BookOpen })
    }
    list.push({ id: 'agents', label: '智能体', icon: Bot })
    if (workspacePrefs.showArtifacts) {
      list.push({ id: 'artifacts', label: '产物', icon: FileText })
    }
    if (workspacePrefs.showAutomations) {
      list.push({ id: 'automations', label: '自动化', icon: Clock })
    }
    if (workspacePrefs.showToolbox) {
      list.push({ id: 'toolbox', label: '工具箱', icon: Wrench, isToolbox: true })
    }
    return list
  }, [workspacePrefs])

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-[#1D2129]">
      {/* ==================== ULTRA-CLEAN WEKNORA-STYLE DAILY SIDEBAR ==================== */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#EBECEF] bg-[#FAFAFA] transition-all duration-200 ${
          collapsed ? 'w-[60px]' : 'w-[240px]'
        }`}
      >
        {/* Top Brand + Quick ⌘K Search & Collapse Icons */}
        <div className="flex h-13 shrink-0 items-center justify-between px-3">
          {!collapsed && (
            <button
              onClick={startNewChat}
              className="flex items-center gap-2 rounded-lg px-1 py-1 text-left transition hover:bg-[#EFEFEF]/60"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#07C160] text-xs font-bold text-white shadow-xs">
                C
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-[14px] font-bold tracking-tight text-[#1D2129]">CorpDock</span>
                <span className="rounded bg-[#E8F8EE] px-1.5 py-0 text-[9px] font-semibold text-[#059669]">
                  企业版
                </span>
              </div>
            </button>
          )}
          <div className={`flex items-center gap-0.5 ${collapsed ? 'mx-auto flex-col gap-1' : ''}`}>
            {!collapsed && (
              <button
                onClick={() => setCmdkOpen(true)}
                title="快捷命令与搜索 (⌘K)"
                className="rounded-lg p-1.5 text-[#6B7280] transition hover:bg-[#EFEFEF] hover:text-[#1D2129]"
              >
                <Search className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={() => setCollapsed((v) => !v)}
              title={collapsed ? '展开侧边栏' : '收起侧边栏'}
              className="rounded-lg p-1.5 text-[#6B7280] transition hover:bg-[#EFEFEF] hover:text-[#1D2129]"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Minimalist Daily Workspace Links (No Ops Clutter!) */}
        <nav className="space-y-0.5 px-2.5 pt-1 pb-2">
          {dailyNavItems.map((item) => {
            const Icon = item.icon
            const active = nav === item.id && (item.id !== 'chat' || !activeSidebarSessionId)
            return (
              <button
                key={item.id}
                onClick={() => {
                  if (item.id === 'chat') {
                    startNewChat()
                  } else {
                    setActiveSidebarSessionId('')
                    setNav(item.id)
                  }
                }}
                title={item.label}
                className={`group flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] transition ${
                  active
                    ? 'bg-[#E8F8EE] font-semibold text-[#059669]'
                    : 'text-[#374151] hover:bg-[#EFEFEF]/80 hover:text-[#1D2129]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[#07C160]' : 'text-[#6B7280] group-hover:text-[#1D2129]'
                    }`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {/* WeKnora-style tiny sub-capability icons on the Toolbox row */}
                {!collapsed && item.isToolbox && (
                  <span className="flex items-center gap-0.5 text-[#9CA3AF]">
                    <span className="rounded bg-white p-0.5 shadow-2xs">
                      <Sparkles className="h-2.5 w-2.5" />
                    </span>
                    <span className="rounded bg-white p-0.5 shadow-2xs">
                      <Plug className="h-2.5 w-2.5" />
                    </span>
                    <span className="rounded bg-white p-0.5 shadow-2xs">
                      <Terminal className="h-2.5 w-2.5" />
                    </span>
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        {/* Recent Conversations Stream (Direct ChatGPT / WeKnora Access) */}
        {!collapsed && (
          <div className="flex min-h-0 flex-1 flex-col border-t border-[#EFEFEF] px-2.5 pt-2.5">
            <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium text-[#86909C]">
              <span>最近对话</span>
              <span className="font-mono text-[10px]">{sessions.length}</span>
            </div>
            <div className="flex-1 space-y-0.5 overflow-y-auto pr-0.5 pb-2">
              {sessions.length === 0 ? (
                <div className="px-2 py-6 text-center text-[11px] text-[#9CA3AF]">暂无对话</div>
              ) : (
                sessions.slice(0, 20).map((s) => {
                  const isAct = nav === 'chat' && activeSidebarSessionId === s.id
                  return (
                    <div
                      key={s.id}
                      onClick={() => openRecentSession(s)}
                      className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-xs transition ${
                        isAct
                          ? 'bg-[#E8F8EE] font-medium text-[#059669]'
                          : 'text-[#4E5969] hover:bg-[#EFEFEF]/80 hover:text-[#1D2129]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {s.pinned ? (
                          <Pin className="h-3 w-3 shrink-0 text-amber-500" />
                        ) : s.parent_session_id ? (
                          <GitFork className="h-3 w-3 shrink-0 text-indigo-500" />
                        ) : (
                          <MessageSquare className="h-3 w-3 shrink-0 opacity-60" />
                        )}
                        <span className="truncate">{s.title || '未命名对话'}</span>
                      </span>
                      <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                        <button
                          onClick={(e) => togglePinSession(e, s)}
                          className="rounded p-0.5 hover:bg-white"
                          title={s.pinned ? '取消置顶' : '置顶'}
                        >
                          <Pin className={`h-2.5 w-2.5 ${s.pinned ? 'text-amber-500' : 'text-[#86909C]'}`} />
                        </button>
                        <button
                          onClick={(e) => deleteSidebarSession(e, s)}
                          className="rounded p-0.5 text-rose-500 hover:bg-white"
                          title="删除"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        )}

        {/* Bottom Single Anchor: User Profile + Settings Modal Trigger */}
        <div className="mt-auto border-t border-[#EFEFEF] p-2.5">
          <div className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition hover:bg-[#EFEFEF]/80">
            <button
              onClick={() => openSettings('general')}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              title="打开系统设置中心 (⌘,)"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-semibold text-white">
                L
              </div>
              {!collapsed && (
                <div className="min-w-0 leading-tight">
                  <div className="truncate text-xs font-semibold text-[#1D2129]">Leo</div>
                  <div className="truncate text-[10px] text-[#86909C]">企业超管 · 设置</div>
                </div>
              )}
            </button>
            {!collapsed && (
              <button
                onClick={() => openSettings('models')}
                title="系统设置与可插拔引擎 (⌘,)"
                className="rounded-lg p-1.5 text-[#6B7280] transition hover:bg-white hover:text-[#059669]"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* ==================== RIGHT CLEAN WORKSPACE CANVAS ==================== */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#FAFAFA]">
        {/* Minimalist Top Bar (Clean & Unobtrusive) */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#EAECEF] bg-white px-5">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-[#1D2129]">{DAILY_TITLES[nav]}</span>
            {nav === 'knowledge' && (
              <span className="hidden text-[11px] text-[#86909C] sm:inline">
                · 支持多模态文档、父子分块、VLM 视觉识图与 2-Hop 知识图谱
              </span>
            )}
            {nav === 'wiki' && (
              <span className="hidden text-[11px] text-[#86909C] sm:inline">
                · 知识库活文档 + 私有代码仓离线 Semble DeepWiki
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              onClick={() => setCmdkOpen(true)}
              className="hidden h-7 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-[#FAFAFA] px-2.5 text-[11px] text-[#6B7280] transition hover:border-[#07C160]/50 hover:text-[#1D2129] sm:inline-flex"
            >
              <Search className="h-3 w-3" />
              <span>快捷跳转</span>
              <kbd className="rounded bg-white px-1 font-mono text-[9px] text-[#9CA3AF]">⌘K</kbd>
            </button>

            <button
              onClick={() => openSettings('about')}
              className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition ${
                health.status === 'ok'
                  ? 'border-[#C2ECD3] bg-[#E8F8EE] text-[#059669] hover:bg-[#D8F3E2]'
                  : 'border-amber-200 bg-amber-50 text-amber-700'
              }`}
              title="查看 5 容器健康状态与 10 大可插拔驱动"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  health.status === 'ok' ? 'bg-[#07C160]' : 'bg-amber-500'
                }`}
              />
              {health.status === 'ok' ? 'PG17 · RustFS · DocReader · 沙箱在线' : '服务检测中'}
            </button>

            <button
              onClick={() => openSettings('general')}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-2.5 text-[11px] font-medium text-[#374151] transition hover:border-[#07C160] hover:text-[#059669]"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>系统设置</span>
            </button>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="min-h-0 flex-1 overflow-y-auto">
          {nav === 'chat' && (
            <ChatWorkbench
              agents={agents}
              models={models}
              kbs={kbs}
              skills={skills}
              hideSidebar
              newSessionNonce={newChatNonce}
              initialSessionId={jumpChatCtx?.sessionId}
              initialAgentId={jumpChatCtx?.agentId}
              initialPrompt={jumpChatCtx?.prompt}
              initialSkillSlug={jumpChatCtx?.skillSlug}
              initialKbIds={jumpChatCtx?.kbIds}
              onClearInitial={() => setJumpChatCtx(null)}
              onArtifactsUpdated={loadGlobal}
              onSessionsChanged={loadSessions}
            />
          )}

          {nav === 'portal' && (
            <EmployeePortalPage
              agents={agents}
              skills={skills}
              kbs={kbs}
              departments={departments}
              onLaunchChat={(opts) => {
                setActiveSidebarSessionId('')
                setJumpChatCtx({
                  agentId: opts.agentId,
                  prompt: opts.prompt,
                  skillSlug: opts.skillSlug,
                  kbIds: opts.kbIds,
                })
                setNav('chat')
              }}
            />
          )}

          {nav === 'knowledge' && (
            <KnowledgePage models={models} departments={departments} onReloadGlobal={loadGlobal} />
          )}

          {nav === 'wiki' && <WikiPage kbs={kbs} onReloadGlobal={loadGlobal} />}

          {nav === 'agents' && (
            <AgentsWorkbench
              agents={agents}
              models={models}
              skills={skills}
              connectors={connectors}
              kbs={kbs}
              channels={channels}
              onReload={loadGlobal}
            />
          )}

          {nav === 'artifacts' && (
            <AssetsPage
              section="artifacts"
              agents={agents}
              onReloadGlobal={loadGlobal}
              onJumpToSessionTrace={() => openSettings('traces_audit')}
            />
          )}

          {nav === 'automations' && (
            <AutomationsPage
              agents={agents}
              onJumpToSessionTrace={() => openSettings('traces_audit')}
            />
          )}

          {nav === 'toolbox' && (
            <ToolboxPage departments={departments} kbs={kbs} onReloadGlobal={loadGlobal} />
          )}
        </main>
      </div>

      {/* ==================== WEKNORA-STYLE CENTERED SETTINGS MODAL ==================== */}
      <SettingsModal
        open={settingsOpen}
        section={settingsSection}
        onChangeSection={setSettingsSection}
        onClose={() => setSettingsOpen(false)}
        workspacePrefs={workspacePrefs}
        onUpdateWorkspacePrefs={updatePrefs}
        agents={agents}
        models={models}
        kbs={kbs}
        departments={departments}
        health={health}
        onReloadGlobal={loadGlobal}
        onOpenSessionInChat={(sessionId, agentId) => {
          setActiveSidebarSessionId(sessionId)
          setJumpChatCtx({ sessionId, agentId })
          setNav('chat')
        }}
      />

      {/* ==================== GLOBAL ⌘K COMMAND PALETTE ==================== */}
      <CommandPaletteModal
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        sessions={sessions}
        onNavigateDaily={(id) => {
          if (id === 'chat') {
            startNewChat()
          } else {
            setActiveSidebarSessionId('')
            setNav(id as DailyNavId)
          }
        }}
        onOpenSettings={(sec) => openSettings(sec as SettingsSectionId)}
        onOpenSession={openRecentSession}
      />
    </div>
  )
}
