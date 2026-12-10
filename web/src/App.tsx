import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Bot,
  Check,
  ChevronUp,
  Clock,
  Database,
  FileText,
  GitFork,
  KeyRound,
  LayoutGrid,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Plug,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import {
  AgentItem,
  AuthMeResponse,
  AuthPrincipal,
  ChannelConfigItem,
  ConnectorItem,
  DepartmentItem,
  KBItem,
  ModelItem,
  SessionItem,
  SkillItem,
  ApiError,
  apiJSON,
  getAuthToken,
  logoutSession,
  setActiveUserId,
} from './lib/api'
import ChatWorkbench from './components/ChatWorkbench'
import {
  DEFAULT_WORKSPACE_PREFS,
  SettingsSectionId,
  WorkspaceModulePrefs,
} from './lib/workspacePrefs'

const AgentsWorkbench = lazy(() => import('./components/AgentsWorkbench'))
const ApprovalsInboxDrawer = lazy(() => import('./components/ApprovalsInboxDrawer'))
const AssetsPage = lazy(() => import('./components/AssetsPage'))
const AutomationsPage = lazy(() => import('./components/AutomationsPage'))
const CommandPaletteModal = lazy(() => import('./components/CommandPaletteModal'))
const EmbedWidgetView = lazy(() => import('./components/EmbedWidgetView'))
const EmployeePortalPage = lazy(() => import('./components/EmployeePortalPage'))
const KnowledgePage = lazy(() => import('./components/KnowledgePage'))
const LoginModal = lazy(() => import('./components/LoginModal'))
const SettingsModal = lazy(() => import('./components/SettingsModal'))
const ShareSnapshotView = lazy(() => import('./components/ShareSnapshotView'))
const ToolboxPage = lazy(() => import('./components/ToolboxPage'))
const WikiPage = lazy(() => import('./components/WikiPage'))

function PageLoader() {
  return (
    <div className="flex h-full min-h-[240px] items-center justify-center text-xs text-[#86909C]">
      <span className="inline-flex items-center gap-2 rounded-full border border-[#EAECEF] bg-white px-4 py-2 shadow-2xs">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#047857]" />
        正在按需加载模块...
      </span>
    </div>
  )
}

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
  // Standalone Read-Only Shared Report Route (/share/<token>)
  const sharePathMatch = window.location.pathname.match(/^\/share\/([^/]+)$/)
  if (sharePathMatch?.[1]) {
    return (
      <Suspense fallback={<PageLoader />}>
        <ShareSnapshotView token={decodeURIComponent(sharePathMatch[1])} />
      </Suspense>
    )
  }

  // Standalone WeKnora-style Web Embed Widget Route (/embed/<channelId>?token=em_...)
  const embedPathMatch = window.location.pathname.match(/^\/embed\/([^/]+)$/)
  const urlParams = new URLSearchParams(window.location.search)
  const embedChannelId = embedPathMatch?.[1] || urlParams.get('embed') || ''
  if (embedChannelId) {
    return (
      <Suspense fallback={<PageLoader />}>
        <EmbedWidgetView channelId={embedChannelId} initialToken={urlParams.get('token') || ''} />
      </Suspense>
    )
  }

  const [workspacePrefs, setWorkspacePrefs] = useState<WorkspaceModulePrefs>(loadLocalPrefs)
  const [nav, setNav] = useState<DailyNavId>(() => loadLocalPrefs().defaultHome || 'chat')
  const [collapsed, setCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('general')
  const [cmdkOpen, setCmdkOpen] = useState(false)
  const [approvalsOpen, setApprovalsOpen] = useState(false)
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0)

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
  const [personaNonce, setPersonaNonce] = useState(0)
  const [renamingSid, setRenamingSid] = useState('')
  const [renameDraft, setRenameDraft] = useState('')
  const [currentUser, setCurrentUser] = useState<AuthPrincipal | null>(null)
  const [switchableUsers, setSwitchableUsers] = useState<AuthPrincipal[]>([])
  const [personaOpen, setPersonaOpen] = useState(false)
  const [authDisabledMsg, setAuthDisabledMsg] = useState('')
  const [authRequired, setAuthRequired] = useState(false)
  const [loginModalOpen, setLoginModalOpen] = useState(false)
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
    setAuthDisabledMsg('')
    try {
      let me: AuthMeResponse | null = null
      try {
        me = await apiJSON<AuthMeResponse>('/api/v1/auth/me')
        setAuthRequired(false)
      } catch (err: any) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthRequired(true)
          setCurrentUser(null)
          const h = await apiJSON<any>('/api/v1/health').catch(() => ({ status: 'ok' }))
          setHealth(h)
          return
        }
        if (err instanceof ApiError && err.status === 403 && err.code === 'user_disabled') {
          setAuthDisabledMsg(err.message)
          setAgents([])
          setKbs([])
          setSessions([])
          return
        }
      }
      if (me?.user) {
        setCurrentUser(me.user)
        setSwitchableUsers(me.switchable_users || [])
        if (me.user.status === 'disabled') {
          setAuthDisabledMsg(`当前身份「${me.user.display_name}」已被离职停权，所有业务接口已按企业策略拦截（HTTP 403）。`)
          setAgents([])
          setKbs([])
          setSessions([])
          return
        }
      }
      const [h, ag, mo, sk, co, kb, ch, dp, ss, ap] = await Promise.all([
        apiJSON<any>('/api/v1/health'),
        apiJSON<{ items: AgentItem[] }>('/api/v1/agents'),
        apiJSON<{ items: ModelItem[] }>('/api/v1/models'),
        apiJSON<{ items: SkillItem[] }>('/api/v1/skills'),
        apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors'),
        apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases'),
        apiJSON<{ items: ChannelConfigItem[] }>('/api/v1/channels'),
        apiJSON<{ items: DepartmentItem[] }>('/api/v1/departments'),
        apiJSON<{ items: SessionItem[] }>('/api/v1/sessions'),
        apiJSON<{ items: any[]; pending_count?: number }>('/api/v1/approvals?status=pending').catch(() => ({ items: [], pending_count: 0 })),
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
      setPendingApprovalsCount(typeof ap.pending_count === 'number' ? ap.pending_count : (ap.items || []).length)
    } catch {
      setHealth({ status: 'offline' })
    }
  }

  function handleSwitchPersona(uid: string) {
    setActiveUserId(uid === 'user-admin' ? '' : uid)
    setPersonaOpen(false)
    setActiveSidebarSessionId('')
    setJumpChatCtx(null)
    setNewChatNonce((n) => n + 1)
    setPersonaNonce((n) => n + 1)
    loadGlobal()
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
    setMobileNavOpen(false)
    setSettingsSection(sec)
    setSettingsOpen(true)
  }

  function startNewChat() {
    setMobileNavOpen(false)
    setActiveSidebarSessionId('')
    setJumpChatCtx(null)
    setNewChatNonce((n) => n + 1)
    setNav('chat')
  }

  function openRecentSession(s: SessionItem) {
    setMobileNavOpen(false)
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

  async function saveSidebarRename(sid: string) {
    const next = renameDraft.trim()
    setRenamingSid('')
    if (!next) return
    await apiJSON(`/api/v1/sessions/${sid}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: next }),
    }).catch(() => {})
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
      {/* Mobile Off-Canvas Drawer Backdrop (< 768px) */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/35 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* ==================== ULTRA-CLEAN WEKNORA-STYLE DAILY SIDEBAR ==================== */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex shrink-0 flex-col border-r border-[#EBECEF] bg-[#FAFAFA] transition-all duration-200 md:static md:z-auto md:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0 w-[260px] shadow-2xl md:shadow-none' : '-translate-x-full'
        } ${collapsed ? 'md:w-[60px]' : 'md:w-[240px]'}`}
      >
        {/* Top Brand + Quick ⌘K Search & Collapse Icons */}
        <div className="flex h-13 shrink-0 items-center justify-between px-3">
          {(!collapsed || mobileNavOpen) && (
            <button
              onClick={startNewChat}
              className="flex items-center gap-2 rounded-lg px-1 py-1 text-left transition hover:bg-[#EFEFEF]/60"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#047857] text-xs font-bold text-white shadow-xs">
                C
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-[14px] font-bold tracking-tight text-[#1D2129]">CorpDock</span>
                <span className="rounded bg-[#E6F4EE] px-1.5 py-0 text-[9px] font-semibold text-[#065F46]">
                  企业版
                </span>
              </div>
            </button>
          )}
          <div className={`flex items-center gap-0.5 ${collapsed ? 'md:mx-auto md:flex-col md:gap-1' : ''}`}>
            {(!collapsed || mobileNavOpen) && (
              <button
                onClick={() => {
                  setMobileNavOpen(false)
                  setCmdkOpen(true)
                }}
                title="快捷命令与搜索 (⌘K)"
                className="rounded-lg p-1.5 text-[#6B7280] transition hover:bg-[#EFEFEF] hover:text-[#1D2129]"
              >
                <Search className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={() => setMobileNavOpen(false)}
              aria-label="关闭导航抽屉"
              className="rounded-lg p-1.5 text-[#6B7280] transition hover:bg-[#EFEFEF] hover:text-[#1D2129] md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
            <button
              onClick={() => setCollapsed((v) => !v)}
              title={collapsed ? '展开侧边栏' : '收起侧边栏'}
              className="hidden rounded-lg p-1.5 text-[#6B7280] transition hover:bg-[#EFEFEF] hover:text-[#1D2129] md:inline-flex"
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
                  setMobileNavOpen(false)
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
                    ? 'bg-[#E6F4EE] font-semibold text-[#065F46]'
                    : 'text-[#374151] hover:bg-[#EFEFEF]/80 hover:text-[#1D2129]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[#047857]' : 'text-[#6B7280] group-hover:text-[#1D2129]'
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
                  const isRenaming = renamingSid === s.id
                  return (
                    <div
                      key={s.id}
                      onClick={() => !isRenaming && openRecentSession(s)}
                      className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-xs transition ${
                        isAct
                          ? 'bg-[#E6F4EE] font-medium text-[#065F46]'
                          : 'text-[#4E5969] hover:bg-[#EFEFEF]/80 hover:text-[#1D2129]'
                      }`}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        {s.pinned ? (
                          <Pin className="h-3 w-3 shrink-0 text-amber-500" />
                        ) : s.parent_session_id ? (
                          <GitFork className="h-3 w-3 shrink-0 text-[#047857]" />
                        ) : (
                          <MessageSquare className="h-3 w-3 shrink-0 opacity-60" />
                        )}
                        {isRenaming ? (
                          <input
                            id="sidebar-session-rename"
                            name="session_rename"
                            autoFocus
                            value={renameDraft}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => saveSidebarRename(s.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                saveSidebarRename(s.id)
                              } else if (e.key === 'Escape') {
                                setRenamingSid('')
                              }
                            }}
                            aria-label="重命名会话标题"
                            className="h-6 min-w-0 flex-1 rounded border border-[#047857] bg-white px-1.5 text-xs text-[#1D2129] focus:outline-none"
                          />
                        ) : (
                          <span
                            className="truncate"
                            onDoubleClick={(e) => {
                              e.stopPropagation()
                              setRenamingSid(s.id)
                              setRenameDraft(s.title || '')
                            }}
                            title={`${s.title || '未命名对话'}（双击可重命名）`}
                          >
                            {s.title || '未命名对话'}
                          </span>
                        )}
                      </span>
                      {!isRenaming && (
                        <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setRenamingSid(s.id)
                              setRenameDraft(s.title || '')
                            }}
                            className="rounded p-0.5 text-[#86909C] hover:bg-white hover:text-[#065F46]"
                            title="重命名"
                          >
                            <Pencil className="h-2.5 w-2.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => togglePinSession(e, s)}
                            className="rounded p-0.5 hover:bg-white"
                            title={s.pinned ? '取消置顶' : '置顶'}
                          >
                            <Pin className={`h-2.5 w-2.5 ${s.pinned ? 'text-amber-500' : 'text-[#86909C]'}`} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => deleteSidebarSession(e, s)}
                            className="rounded p-0.5 text-rose-500 hover:bg-white"
                            title="删除"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        )}

        {/* Bottom Single Anchor: Interactive Enterprise Identity / Dept RBAC Switcher + Settings Trigger */}
        <div className="relative mt-auto border-t border-[#EFEFEF] p-2.5">
          {personaOpen && switchableUsers.length > 0 && (
            <div className="absolute right-2.5 bottom-14 left-2.5 z-50 rounded-xl border border-[#E5E7EB] bg-white p-2 shadow-xl">
              <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold tracking-wide text-[#86909C]">
                <span>切换体验身份 · 实时验证部门隔离</span>
                <ShieldCheck className="h-3 w-3 text-[#047857]" />
              </div>
              <div className="mt-1 space-y-1">
                {switchableUsers.map((u) => {
                  const active = (currentUser?.user_id || 'user-admin') === u.user_id
                  const roleLabel =
                    u.role === 'super_admin' ? '企业超管' : u.role === 'dept_admin' ? '部门主管' : '普通员工'
                  return (
                    <button
                      key={u.user_id}
                      type="button"
                      onClick={() => handleSwitchPersona(u.user_id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                        active ? 'bg-[#E6F4EE] text-[#065F46]' : 'hover:bg-[#F7F8FA] text-[#1D2129]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <div
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white ${
                            u.status === 'disabled'
                              ? 'bg-rose-500'
                              : u.role === 'super_admin'
                                ? 'bg-[#047857]'
                                : 'bg-slate-600'
                          }`}
                        >
                          {(u.display_name || u.username || 'U').slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0 leading-tight">
                          <div className="truncate text-[11px] font-semibold">{u.display_name}</div>
                          <div className="truncate text-[10px] text-[#86909C]">
                            {u.department_name} · {roleLabel}
                            {u.status === 'disabled' ? ' · 已停权' : ''}
                          </div>
                        </div>
                      </div>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-[#047857]" />}
                    </button>
                  )
                })}
              </div>
              <div className="mt-1.5 border-t border-[#F2F3F5] pt-1.5">
                {getAuthToken() ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await logoutSession()
                      setPersonaOpen(false)
                      setPersonaNonce((n) => n + 1)
                      loadGlobal()
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    退出当前 JWT 登录态
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPersonaOpen(false)
                      setLoginModalOpen(true)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] font-medium text-[#065F46] hover:bg-[#E6F4EE]"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    使用企业账号签发 JWT 登录
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-1.5 rounded-xl px-2 py-1.5 transition hover:bg-[#EFEFEF]/80">
            <button
              type="button"
              onClick={() =>
                switchableUsers.length > 0 ? setPersonaOpen((v) => !v) : openSettings('general')
              }
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              title="切换体验员工身份（实时验证部门级 SQL 隔离与离职停权）"
            >
              <div
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ${
                  currentUser?.status === 'disabled'
                    ? 'bg-rose-600'
                    : currentUser && currentUser.role !== 'super_admin'
                      ? 'bg-amber-600'
                      : 'bg-[#047857]'
                }`}
              >
                {(currentUser?.display_name || 'L').slice(0, 1).toUpperCase()}
              </div>
              {!collapsed && (
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-center gap-1 truncate text-xs font-semibold text-[#1D2129]">
                    <span className="truncate">{currentUser?.display_name || 'Leo'}</span>
                    {switchableUsers.length > 0 && (
                      <ChevronUp
                        className={`h-3 w-3 shrink-0 text-[#86909C] transition ${personaOpen ? 'rotate-180' : ''}`}
                      />
                    )}
                  </div>
                  <div className="truncate text-[10px] text-[#86909C]">
                    {currentUser
                      ? `${currentUser.department_name} · ${currentUser.role === 'super_admin' ? '超管' : currentUser.role === 'dept_admin' ? '主管' : '员工'}${currentUser.auth_source === 'jwt' ? ' · JWT' : ''}`
                      : '企业超管 · 设置'}
                  </div>
                </div>
              )}
            </button>
            {!collapsed && (
              <button
                onClick={() => openSettings('models')}
                title="系统设置与可插拔引擎 (⌘,)"
                className="rounded-lg p-1.5 text-[#6B7280] transition hover:bg-white hover:text-[#065F46]"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* ==================== RIGHT CLEAN WORKSPACE CANVAS ==================== */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#FAFAFA]">
        {/* Minimalist Top Bar (Clean & Mobile-Adaptive) */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#EAECEF] bg-white px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <button
              type="button"
              aria-label="打开导航菜单"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#EAECEF] bg-white text-[#374151] hover:border-[#047857] hover:text-[#065F46] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="truncate font-semibold text-[#1D2129]">{DAILY_TITLES[nav]}</span>
            {nav === 'knowledge' && (
              <span className="hidden truncate text-[11px] text-[#86909C] lg:inline">
                · 支持多模态文档、父子分块、VLM 视觉识图与 2-Hop 知识图谱
              </span>
            )}
            {nav === 'wiki' && (
              <span className="hidden truncate text-[11px] text-[#86909C] lg:inline">
                · 知识库活文档 + 私有代码仓离线 Semble DeepWiki
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 text-xs">
            <button
              onClick={() => setCmdkOpen(true)}
              className="hidden h-7 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-[#FAFAFA] px-2.5 text-[11px] text-[#6B7280] transition hover:border-[#047857]/50 hover:text-[#1D2129] sm:inline-flex"
            >
              <Search className="h-3 w-3" />
              <span>快捷跳转</span>
              <kbd className="rounded bg-white px-1 font-mono text-[9px] text-[#9CA3AF]">⌘K</kbd>
            </button>

            <button
              onClick={() => openSettings('about')}
              className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2 sm:px-2.5 text-[11px] font-medium transition ${
                health.status === 'ok'
                  ? 'border-[#A7D7C0] bg-[#E6F4EE] text-[#065F46] hover:bg-[#D1EAE0]'
                  : 'border-amber-200 bg-amber-50 text-amber-700'
              }`}
              title="查看 6 容器健康状态与 10 大可插拔驱动"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  health.status === 'ok' ? 'bg-[#047857]' : 'bg-amber-500'
                }`}
              />
              <span className="hidden lg:inline">
                {health.status === 'ok' ? 'PG17 · RustFS · DocReader · 沙箱在线' : '服务检测中'}
              </span>
              <span className="lg:hidden">{health.status === 'ok' ? '在线' : '检测'}</span>
            </button>

            {(!currentUser || currentUser.role === 'super_admin' || currentUser.role === 'dept_admin') && (
              <button
                type="button"
                onClick={() => setApprovalsOpen(true)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 sm:px-2.5 text-[11px] font-medium transition ${
                  pendingApprovalsCount > 0
                    ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                    : 'border-[#EAECEF] bg-white text-[#374151] hover:border-[#047857] hover:text-[#065F46]'
                }`}
                title="查看与审批高危工具 HITL 请求"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">高危审批</span>
                {pendingApprovalsCount > 0 && (
                  <span className="rounded-full bg-amber-600 px-1.5 py-0 text-[10px] font-semibold text-white">
                    {pendingApprovalsCount}
                  </span>
                )}
              </button>
            )}

            <button
              onClick={() => openSettings('general')}
              aria-label="系统设置"
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-2 sm:px-2.5 text-[11px] font-medium text-[#374151] transition hover:border-[#047857] hover:text-[#065F46]"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">系统设置</span>
            </button>
          </div>
        </header>

        {/* Non-Admin Department RBAC Preview Banner / Offboarding Enforcement Alert */}
        {authDisabledMsg && (
          <div className="flex items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-5 py-2 text-xs text-rose-800">
            <span className="font-medium">{authDisabledMsg}</span>
            <button
              type="button"
              onClick={() => handleSwitchPersona('user-admin')}
              className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
            >
              切回企业超管
            </button>
          </div>
        )}
        {!authDisabledMsg && currentUser && currentUser.role !== 'super_admin' && (
          <div className="flex items-center justify-between gap-3 border-b border-[#A7D7C0] bg-[#E6F4EE]/75 px-5 py-1.5 text-[11px] text-[#065F46]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#047857]" />
              <span>
                当前以 <strong>{currentUser.display_name}</strong>（{currentUser.department_name}）视角运行 ·
                知识库、Living Wiki、智能体与会话历史已按 SQL 部门边界实时隔离
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleSwitchPersona('user-admin')}
              className="shrink-0 rounded-md border border-[#A7D7C0] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#065F46] hover:bg-[#F2FAF6]"
            >
              切回超管视角
            </button>
          </div>
        )}

        {/* Main Workspace Canvas */}
        <main key={personaNonce} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <Suspense fallback={<PageLoader />}>
          {nav === 'chat' && (
            <ChatWorkbench
              agents={agents}
              models={models}
              kbs={kbs}
              skills={skills}
              currentUserRole={currentUser?.role}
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
            <KnowledgePage
              models={models}
              departments={departments}
              currentUserRole={currentUser?.role}
              onReloadGlobal={loadGlobal}
            />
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
            <ToolboxPage
              departments={departments}
              kbs={kbs}
              currentUserRole={currentUser?.role}
              onReloadGlobal={loadGlobal}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* ==================== WEKNORA-STYLE CENTERED SETTINGS MODAL ==================== */}
      {(authRequired || loginModalOpen) && (
        <Suspense fallback={null}>
          <LoginModal
            open={authRequired || loginModalOpen}
            requiredMode={authRequired}
            onClose={() => setLoginModalOpen(false)}
            onLoggedIn={() => {
              setAuthRequired(false)
              setLoginModalOpen(false)
              setPersonaNonce((n) => n + 1)
              loadGlobal()
            }}
          />
        </Suspense>
      )}

      {approvalsOpen && (
        <Suspense fallback={null}>
          <ApprovalsInboxDrawer
            open={approvalsOpen}
            onClose={() => setApprovalsOpen(false)}
            onUpdatedCount={setPendingApprovalsCount}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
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
            currentUserRole={currentUser?.role}
            onReloadGlobal={loadGlobal}
            onOpenSessionInChat={(sessionId, agentId) => {
              setActiveSidebarSessionId(sessionId)
              setJumpChatCtx({ sessionId, agentId })
              setNav('chat')
            }}
          />
        </Suspense>
      )}

      {/* ==================== GLOBAL ⌘K COMMAND PALETTE ==================== */}
      {cmdkOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
    </div>
  )
}
