import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_WORKSPACE_BRANDING,
  WorkspaceBranding,
  buildWorkspacePageTitle,
} from './lib/brandPresets'
import {
  BookOpen,
  Bot,
  ChevronUp,
  Clock,
  Database,
  FileText,
  GitFork,
  HelpCircle,
  KeyRound,
  Keyboard,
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
  AUTH_EXPIRED_EVENT,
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
  clearAuthSession,
  getAuthToken,
  logoutSession,
} from './lib/api'
import ChatWorkbench from './components/ChatWorkbench'
import NotificationBell from './components/NotificationBell'
import LanguageSwitcher from './components/LanguageSwitcher'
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
const LoginPage = lazy(() => import('./components/LoginPage'))
const ChangePasswordModal = lazy(() => import('./components/ChangePasswordModal'))
const OnboardingTourModal = lazy(() => import('./components/OnboardingTourModal'))
const PlatformCopilotDrawer = lazy(() => import('./components/PlatformCopilotDrawer'))
const SettingsModal = lazy(() => import('./components/SettingsModal'))
const ShareSnapshotView = lazy(() => import('./components/ShareSnapshotView'))
const ToolboxPage = lazy(() => import('./components/ToolboxPage'))
const WikiPage = lazy(() => import('./components/WikiPage'))

function PageLoader() {
  return (
    <div className="flex h-full min-h-[240px] items-center justify-center text-xs text-[#8E95A2]">
      <span className="inline-flex items-center gap-2 rounded-full border border-black/[0.08] bg-white px-4 py-2 shadow-2xs">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#0D9468]" />
        加载中...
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
  wiki: '团队文档',
  agents: '助手管理',
  artifacts: '文件',
  automations: '定时任务',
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

  // Standalone Web Embed Widget Route (/embed/<channelId>?token=em_...)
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
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [copilotOpen, setCopilotOpen] = useState(false)
  const [jumpTarget, setJumpTarget] = useState<{ kbId?: string; agentId?: string; wikiPageId?: string } | null>(null)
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
  const [sidebarSessionQuery, setSidebarSessionQuery] = useState('')
  const [sidebarSessionLimit, setSidebarSessionLimit] = useState(15)
  const [sidebarOnlyPinned, setSidebarOnlyPinned] = useState(false)
  const [sidebarManageMode, setSidebarManageMode] = useState(false)
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([])
  const [batchDeletingSessions, setBatchDeletingSessions] = useState(false)
  const [currentUser, setCurrentUser] = useState<AuthPrincipal | null>(null)
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [changePwOpen, setChangePwOpen] = useState(false)
  const [authDisabledMsg, setAuthDisabledMsg] = useState('')
  const [announcement, setAnnouncement] = useState<{
    enabled: boolean
    message: string
    level: 'info' | 'success' | 'warning'
    link_label?: string
    link_target?: string
    updated_at?: string
  } | null>(null)
  const [branding, setBranding] = useState<WorkspaceBranding>(DEFAULT_WORKSPACE_BRANDING)
  const [dismissedAnnKey, setDismissedAnnKey] = useState(() => {
    try {
      return localStorage.getItem('corpdock_dismissed_ann_v1') || ''
    } catch {
      return ''
    }
  })
  const [authChecking, setAuthChecking] = useState(true)
  const [authRequired, setAuthRequired] = useState(false)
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
      // Avoid noisy 401 console error on initial unauthenticated visit when auth_mode=required
      if (!getAuthToken()) {
        const [cfg, h, br] = await Promise.all([
          apiJSON<{ auth_mode?: string }>('/api/v1/auth/config').catch(() => null),
          apiJSON<any>('/api/v1/health').catch(() => ({ status: 'ok' })),
          apiJSON<WorkspaceBranding>('/api/v1/workspace/branding').catch(() => null),
        ])
        setHealth(h)
        if (br) {
          setBranding({ ...DEFAULT_WORKSPACE_BRANDING, ...br })
          document.title = buildWorkspacePageTitle(br)
        }
        if (!cfg || (cfg.auth_mode || 'required').toLowerCase() === 'required') {
          setAuthRequired(true)
          setCurrentUser(null)
          return
        }
      }
      let me: AuthMeResponse | null = null
      try {
        me = await apiJSON<AuthMeResponse>('/api/v1/auth/me')
        setAuthRequired(false)
      } catch (err: any) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthRequired(true)
          setCurrentUser(null)
          const [h, br] = await Promise.all([
            apiJSON<any>('/api/v1/health').catch(() => ({ status: 'ok' })),
            apiJSON<WorkspaceBranding>('/api/v1/workspace/branding').catch(() => null),
          ])
          setHealth(h)
          if (br) {
            setBranding({ ...DEFAULT_WORKSPACE_BRANDING, ...br })
            document.title = buildWorkspacePageTitle(br)
          }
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
        if (me.user.status === 'disabled') {
          setAuthDisabledMsg(`当前账号「${me.user.display_name}」已被离职停权，所有业务接口已按企业策略拦截（HTTP 403）。`)
          setAgents([])
          setKbs([])
          setSessions([])
          return
        }
      }
      const [h, ag, mo, sk, co, kb, ch, dp, ss, ap, ann, br] = await Promise.all([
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
        apiJSON<any>('/api/v1/workspace/announcement').catch(() => null),
        apiJSON<WorkspaceBranding>('/api/v1/workspace/branding').catch(() => null),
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
      if (ann) setAnnouncement(ann)
      if (br) {
        setBranding({ ...DEFAULT_WORKSPACE_BRANDING, ...br })
        document.title = buildWorkspacePageTitle(br)
      }
    } catch {
      setHealth({ status: 'offline' })
    } finally {
      setAuthChecking(false)
    }
  }

  async function handleSignOut() {
    await logoutSession()
    setAccountMenuOpen(false)
    setSettingsOpen(false)
    setChangePwOpen(false)
    setCurrentUser(null)
    setAuthRequired(true)
    setAgents([])
    setModels([])
    setSkills([])
    setConnectors([])
    setKbs([])
    setSessions([])
    setActiveSidebarSessionId('')
    setJumpChatCtx(null)
    setPersonaNonce((n) => n + 1)
  }

  async function handleSignOutAllDevices() {
    try {
      await apiJSON('/api/v1/auth/revoke-my-sessions', { method: 'POST' })
    } catch {}
    clearAuthSession()
    await handleSignOut()
  }

  useEffect(() => {
    loadGlobal()
    const onExpired = () => {
      setCurrentUser(null)
      setAuthRequired(true)
      setSettingsOpen(false)
      setAccountMenuOpen(false)
    }
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired)
  }, [])

  // Global Keyboard Shortcuts: ⌘K (Command Palette), ⌘, (Settings Modal), ⌘/ (Shortcuts Cheat Sheet)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdkOpen((v) => !v)
      } else if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault()
        setSettingsOpen(true)
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault()
        setShortcutsOpen((v) => !v)
      } else if (e.key === 'Escape' && shortcutsOpen) {
        setShortcutsOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [shortcutsOpen])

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

  const dailyNavGroups = useMemo(() => {
    const workspaceItems: Array<{ id: DailyNavId; label: string; icon: any }> = []
    if (workspacePrefs.showPortal) {
      workspaceItems.push({ id: 'portal', label: '应用广场', icon: LayoutGrid })
    }
    workspaceItems.push({ id: 'knowledge', label: '知识库', icon: Database })
    if (workspacePrefs.showWiki) {
      workspaceItems.push({ id: 'wiki', label: '团队文档', icon: BookOpen })
    }
    if (workspacePrefs.showArtifacts) {
      workspaceItems.push({ id: 'artifacts', label: '文件', icon: FileText })
    }

    const buildItems: Array<{ id: DailyNavId; label: string; icon: any }> = [
      { id: 'agents', label: '助手管理', icon: Bot },
    ]
    if (workspacePrefs.showAutomations) {
      buildItems.push({ id: 'automations', label: '定时任务', icon: Clock })
    }
    if (workspacePrefs.showToolbox) {
      buildItems.push({ id: 'toolbox', label: '工具箱', icon: Wrench })
    }
    return [
      { id: 'workspace', label: '工作台', items: workspaceItems },
      { id: 'build', label: '构建与自动化', items: buildItems },
    ].filter((g) => g.items.length > 0)
  }, [workspacePrefs])

  if (authChecking) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#F5F7F9]">
        <div className="inline-flex items-center gap-2.5 rounded-full border border-black/[0.08] bg-white px-5 py-2.5 text-xs font-medium text-[#52525B] shadow-xs">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#0D9468]" />
          正在检查登录状态...
        </div>
      </div>
    )
  }

  if (authRequired || !currentUser) {
    return (
      <Suspense
        fallback={
          <div className="flex h-screen w-screen items-center justify-center bg-[#F5F7F9] text-xs text-[#71717A]">
            正在加载登录页...
          </div>
        }
      >
        <LoginPage
          branding={branding}
          onLoggedIn={(user) => {
            setCurrentUser(user)
            setAuthRequired(false)
            setPersonaNonce((n) => n + 1)
            loadGlobal()
          }}
        />
      </Suspense>
    )
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-[#18181B]">
      {/* Mobile Off-Canvas Drawer Backdrop (< 768px) */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/35 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* ==================== SERENE GROUPED SIDEBAR (DESIGN_SYSTEM.md §4.1) ==================== */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex shrink-0 flex-col border-r border-black/[0.06] bg-[#FAFAFB] transition-all duration-200 md:static md:z-auto md:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0 w-[264px] shadow-2xl md:shadow-none' : '-translate-x-full'
        } ${collapsed ? 'md:w-[62px]' : 'md:w-[244px]'}`}
      >
        {/* Top Brand + Quick ⌘K Search & Collapse Icons */}
        <div className="flex h-13 shrink-0 items-center justify-between px-3">
          {(!collapsed || mobileNavOpen) && (
            <button
              onClick={startNewChat}
              className="flex min-w-0 items-center gap-2 rounded-lg px-1 py-1 text-left transition hover:bg-black/[0.04]"
            >
              <div
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-xs"
                style={{ backgroundColor: branding.accent_hex || '#0D9468' }}
              >
                {branding.company_short || 'C'}
              </div>
              <span className="truncate whitespace-nowrap text-[13.5px] font-semibold tracking-tight text-[#18181B]">
                {branding.company_name || '企坞 CorpDock'}
              </span>
            </button>
          )}
          <div className={`flex items-center gap-0.5 ${collapsed ? 'md:mx-auto md:flex-col md:gap-1' : ''}`}>
            {(!collapsed || mobileNavOpen) && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false)
                    setCopilotOpen((v) => !v)
                  }}
                  aria-label="企坞小助手"
                  title="企坞小助手（结合当前页面答疑）"
                  className={`rounded-lg p-1 transition ${
                    copilotOpen
                      ? 'bg-[#EEF7F3] text-[#0D9468]'
                      : 'text-[#71717A] hover:bg-black/[0.05] hover:text-[#0D9468]'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false)
                    setCmdkOpen(true)
                  }}
                  aria-label="全局搜索"
                  title="搜索 (⌘K)"
                  className="rounded-lg p-1 text-[#71717A] transition hover:bg-black/[0.05] hover:text-[#18181B]"
                >
                  <Search className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <button
              onClick={() => setMobileNavOpen(false)}
              aria-label="关闭导航菜单"
              className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-black/[0.05] hover:text-[#18181B] md:hidden"
            >
              <X className="h-4 w-4" />
            </button>
            <button
              onClick={() => setCollapsed((v) => !v)}
              title={collapsed ? '展开侧边栏' : '收起侧边栏'}
              className="hidden rounded-lg p-1 text-[#71717A] transition hover:bg-black/[0.05] hover:text-[#18181B] md:inline-flex"
            >
              {collapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Primary New Chat Action + Grouped Linear/Notion Navigation */}
        <div className="px-2.5 pt-1 pb-2">
          <button
            type="button"
            onClick={() => {
              setMobileNavOpen(false)
              startNewChat()
            }}
            title="新对话"
            className={`group flex w-full items-center rounded-xl border px-2.5 py-2 text-[13px] font-medium transition ${
              collapsed && !mobileNavOpen ? 'justify-center' : 'justify-between gap-2'
            } ${
              nav === 'chat' && !activeSidebarSessionId
                ? 'border-[#0D9468]/35 bg-[#EEF7F3] text-[#0B7A56] shadow-[0_1px_2px_rgba(13,148,104,0.08)]'
                : 'border-black/[0.08] bg-white text-[#18181B] shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:border-[#0D9468]/40 hover:text-[#0B7A56]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <SquarePen
                className={`h-4 w-4 shrink-0 ${
                  nav === 'chat' && !activeSidebarSessionId
                    ? 'text-[#0D9468]'
                    : 'text-[#52525B] group-hover:text-[#0D9468]'
                }`}
              />
              {(!collapsed || mobileNavOpen) && <span className="truncate">新对话</span>}
            </span>
            {(!collapsed || mobileNavOpen) && (
              <kbd className="rounded-md bg-[#F4F5F7] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[#8E95A2] group-hover:bg-white">
                ⌘K
              </kbd>
            )}
          </button>
        </div>

        <nav className="space-y-3 px-2.5 pb-2.5">
          {dailyNavGroups.map((group) => (
            <div key={group.id} className="space-y-0.5">
              {(!collapsed || mobileNavOpen) && (
                <div className="px-2.5 pt-0.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[#9CA3AF]">
                  {group.label}
                </div>
              )}
              {group.items.map((item) => {
                const Icon = item.icon
                const active = nav === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false)
                      setActiveSidebarSessionId('')
                      setNav(item.id)
                    }}
                    title={item.label}
                    className={`group flex w-full items-center rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                      collapsed && !mobileNavOpen ? 'justify-center' : 'gap-2.5'
                    } ${
                      active
                        ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                        : 'text-[#4B5563] hover:bg-black/[0.04] hover:text-[#18181B]'
                    }`}
                  >
                    <Icon
                      className={`h-[15px] w-[15px] shrink-0 transition ${
                        active ? 'text-[#0D9468]' : 'text-[#8E95A2] group-hover:text-[#18181B]'
                      }`}
                    />
                    {(!collapsed || mobileNavOpen) && <span className="truncate">{item.label}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        {/* Recent Conversations Grouped by Time (置顶 / 今天 / 近 7 天 / 更早) */}
        {!collapsed && (
          <div className="flex min-h-0 flex-1 flex-col border-t border-black/[0.06] px-2.5 pt-2.5">
            <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium text-[#8E95A2]">
              <div className="flex items-center gap-1.5">
                <span>最近对话</span>
                <span className="text-[10.5px] opacity-80">{sessions.length}</span>
              </div>
              {sessions.length > 0 && (
                <div className="flex items-center gap-1">
                  {sessions.some((s) => s.pinned) && (
                    <button
                      type="button"
                      onClick={() => setSidebarOnlyPinned((v) => !v)}
                      className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                        sidebarOnlyPinned
                          ? 'bg-amber-100/80 font-semibold text-amber-800'
                          : 'text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]'
                      }`}
                    >
                      仅置顶
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarManageMode((v) => !v)
                      setSelectedSessionIds([])
                    }}
                    className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                      sidebarManageMode
                        ? 'bg-[#EEF7F3] font-semibold text-[#0B7A56]'
                        : 'text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]'
                    }`}
                  >
                    {sidebarManageMode ? '完成' : '整理'}
                  </button>
                </div>
              )}
            </div>
            {sidebarManageMode && (
              <div className="mb-2 flex items-center justify-between gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2 py-1.5 text-[10.5px]">
                <span className="font-medium text-[#0B7A56]">已选 {selectedSessionIds.length} 组</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={selectedSessionIds.length === 0 || batchDeletingSessions}
                    onClick={async () => {
                      if (!window.confirm(`确认批量删除已勾选的 ${selectedSessionIds.length} 组对话及其临时沙箱文件？`)) return
                      setBatchDeletingSessions(true)
                      try {
                        await apiJSON('/api/v1/sessions/batch-delete', {
                          method: 'POST',
                          body: JSON.stringify({ session_ids: selectedSessionIds }),
                        })
                        if (selectedSessionIds.includes(activeSidebarSessionId)) {
                          setActiveSidebarSessionId('')
                          setNewChatNonce((n) => n + 1)
                        }
                        setSelectedSessionIds([])
                        setSidebarManageMode(false)
                        loadSessions()
                      } catch {} finally {
                        setBatchDeletingSessions(false)
                      }
                    }}
                    className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-rose-700 disabled:opacity-40"
                  >
                    {batchDeletingSessions ? '删除中' : '批量删除'}
                  </button>
                </div>
              </div>
            )}
            {sessions.length > 5 && (
              <div className="relative mb-2 px-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3 w-3 -translate-y-1/2 text-[#A1A1AA]" />
                <input
                  id="sidebar-session-filter"
                  name="sidebar_session_filter"
                  aria-label="筛选最近对话"
                  value={sidebarSessionQuery}
                  onChange={(e) => setSidebarSessionQuery(e.target.value)}
                  placeholder="筛选历史对话..."
                  className="h-7 w-full rounded-lg border border-black/[0.07] bg-white pl-7 pr-6 text-[11.5px] text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#0D9468] focus:outline-none"
                />
                {sidebarSessionQuery && (
                  <button
                    type="button"
                    aria-label="清空对话筛选"
                    onClick={() => setSidebarSessionQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A1A1AA] hover:text-[#18181B]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
            <div className="flex-1 space-y-2 overflow-y-auto pr-0.5 pb-2">
              {sessions.length === 0 ? (
                <div className="px-2 py-6 text-center text-[11px] text-[#A1A1AA]">暂无对话</div>
              ) : (
                (() => {
                  const kw = sidebarSessionQuery.trim().toLowerCase()
                  const baseList = sidebarOnlyPinned ? sessions.filter((s) => s.pinned) : sessions
                  const matched = kw
                    ? baseList.filter(
                        (s) =>
                          (s.title || '').toLowerCase().includes(kw) ||
                          (s.agent_name || '').toLowerCase().includes(kw),
                      )
                    : baseList
                  if (matched.length === 0) {
                    return <div className="px-2 py-6 text-center text-[11px] text-[#A1A1AA]">没有匹配的对话</div>
                  }
                  const now = Date.now()
                  const startOfToday = new Date()
                  startOfToday.setHours(0, 0, 0, 0)
                  const todayMs = startOfToday.getTime()
                  const sevenDaysMs = now - 7 * 86400 * 1000
                  const groups: Array<{ label: string; items: SessionItem[] }> = [
                    { label: '置顶', items: [] },
                    { label: '今天', items: [] },
                    { label: '近 7 天', items: [] },
                    { label: '更早', items: [] },
                  ]
                  for (const s of matched.slice(0, sidebarSessionLimit)) {
                    if (s.pinned) {
                      groups[0].items.push(s)
                      continue
                    }
                    const ts = new Date(s.updated_at || s.created_at).getTime() || 0
                    if (ts >= todayMs) groups[1].items.push(s)
                    else if (ts >= sevenDaysMs) groups[2].items.push(s)
                    else groups[3].items.push(s)
                  }
                  const hasMore = matched.length > sidebarSessionLimit
                  return (
                    <>
                      {groups
                        .filter((g) => g.items.length > 0)
                        .map((g) => (
                          <div key={g.label} className="space-y-0.5">
                            <div className="px-2 pt-1 pb-0.5 text-[10px] font-medium text-[#A1A1AA]">
                              {g.label}
                            </div>
                            {g.items.map((s) => {
                              const isAct = nav === 'chat' && activeSidebarSessionId === s.id
                              const isRenaming = renamingSid === s.id
                              return (
                                <div
                                  key={s.id}
                                  onClick={() => {
                                    if (sidebarManageMode) {
                                      setSelectedSessionIds((prev) =>
                                        prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id],
                                      )
                                      return
                                    }
                                    if (!isRenaming) openRecentSession(s)
                                  }}
                                  className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-[12.5px] transition ${
                                    isAct
                                      ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                                      : 'text-[#52525B] hover:bg-black/[0.045] hover:text-[#18181B]'
                                  }`}
                                >
                                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                    {sidebarManageMode && (
                                      <input
                                        id={`sb-sess-chk-${s.id}`}
                                        name={`sb_sess_chk_${s.id}`}
                                        type="checkbox"
                                        aria-label={`选择对话 ${s.title || s.id}`}
                                        checked={selectedSessionIds.includes(s.id)}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) =>
                                          setSelectedSessionIds((prev) =>
                                            e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                                          )
                                        }
                                        className="h-3.5 w-3.5 shrink-0 rounded accent-[#0D9468]"
                                      />
                                    )}
                                    {s.pinned ? (
                                      <Pin className="h-3 w-3 shrink-0 text-amber-500" />
                                    ) : s.parent_session_id ? (
                                      <GitFork className="h-3 w-3 shrink-0 text-[#0D9468]" />
                                    ) : (
                                      <MessageSquare className="h-3 w-3 shrink-0 opacity-55" />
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
                                        aria-label="重命名对话标题"
                                        className="h-6 min-w-0 flex-1 rounded border border-[#0D9468] bg-white px-1.5 text-xs text-[#18181B] focus:outline-none"
                                      />
                                    ) : (
                                      <span
                                        data-i18n-ignore="true"
                                        className="truncate"
                                        onDoubleClick={(e) => {
                                          e.stopPropagation()
                                          setRenamingSid(s.id)
                                          setRenameDraft(s.title || '')
                                        }}
                                        title={`${s.title || '新对话'}（双击重命名）`}
                                      >
                                        {s.title || '新对话'}
                                      </span>
                                    )}
                                  </span>
                                  {!isRenaming && (Number(s.pending_approvals || 0) > 0 || s.has_pinned_rules) && (
                                    <span className="flex shrink-0 items-center gap-1 group-hover:hidden">
                                      {Number(s.pending_approvals || 0) > 0 && (
                                        <span
                                          className="rounded bg-amber-100 px-1 py-0.2 text-[9.5px] font-medium text-amber-800"
                                          title={`该会话有 ${s.pending_approvals} 项操作正等待人工确认`}
                                        >
                                          待确认
                                        </span>
                                      )}
                                      {s.has_pinned_rules && (
                                        <span
                                          className="rounded bg-[#EEF7F3] px-1 py-0.2 text-[9.5px] font-medium text-[#0B7A56]"
                                          title="该会话已设置 /pin 固定工作规则"
                                        >
                                          规则
                                        </span>
                                      )}
                                    </span>
                                  )}
                                  {!isRenaming && (
                                    <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setRenamingSid(s.id)
                                          setRenameDraft(s.title || '')
                                        }}
                                        className="rounded p-0.5 text-[#8E95A2] hover:bg-white hover:text-[#18181B]"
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
                                        <Pin className={`h-2.5 w-2.5 ${s.pinned ? 'text-amber-500' : 'text-[#8E95A2]'}`} />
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
                            })}
                          </div>
                        ))}
                      {(hasMore || sidebarSessionLimit > 15) && (
                        <div className="px-1 pt-1">
                          {hasMore ? (
                            <button
                              type="button"
                              onClick={() => setSidebarSessionLimit((prev) => prev + 20)}
                              className="w-full rounded-lg border border-black/[0.06] bg-white px-2 py-1 text-[11px] font-medium text-[#52525B] transition hover:border-[#0D9468]/40 hover:text-[#0B7A56]"
                            >
                              {`展开更多对话 (${Math.min(sidebarSessionLimit, matched.length)} / ${matched.length})`}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSidebarSessionLimit(15)}
                              className="w-full rounded-lg border border-black/[0.06] bg-white px-2 py-1 text-[11px] font-medium text-[#8E95A2] transition hover:text-[#18181B]"
                            >
                              收起至最近 15 条
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )
                })()
              )}
            </div>
          </div>
        )}

        {/* Bottom Personal Account Menu + Settings (No Account Switcher) */}
        <div className="relative mt-auto border-t border-black/[0.06] p-2.5">
          {accountMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-[105]"
                onClick={() => setAccountMenuOpen(false)}
              />
              <div className="absolute bottom-14 left-2.5 z-[110] w-[228px] rounded-xl border border-black/[0.08] bg-white p-2 shadow-xl">
                <div className="border-b border-black/[0.06] px-2.5 py-2">
                  <div className="truncate text-xs font-semibold text-[#18181B]">
                    {currentUser.display_name || currentUser.username}
                  </div>
                  <div className="mt-0.5 truncate text-[10.5px] text-[#8E95A2]">
                    {currentUser.email || `@${currentUser.username}`}
                  </div>
                  <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                    <ShieldCheck className="h-3 w-3" />
                    {currentUser.department_name} ·{' '}
                    {currentUser.role === 'super_admin'
                      ? '超级管理员'
                      : currentUser.role === 'dept_admin'
                        ? '部门主管'
                        : '企业成员'}
                  </div>
                </div>
                <div className="mt-1.5 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false)
                      setChangePwOpen(true)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#27272A] transition hover:bg-[#F4F5F7]"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#71717A]" />
                    修改登录密码
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false)
                      openSettings('general')
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#27272A] transition hover:bg-[#F4F5F7]"
                  >
                    <Settings className="h-3.5 w-3.5 text-[#71717A]" />
                    系统与工作台设置
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false)
                      setShortcutsOpen(true)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#27272A] transition hover:bg-[#F4F5F7]"
                  >
                    <Keyboard className="h-3.5 w-3.5 text-[#71717A]" />
                    快捷键速查 (⌘/)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false)
                      setOnboardingOpen(true)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-[#27272A] transition hover:bg-[#F4F5F7]"
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-[#71717A]" />
                    使用指引
                  </button>
                </div>
                <div className="mt-1.5 space-y-0.5 border-t border-black/[0.06] pt-1.5">
                  <button
                    type="button"
                    onClick={handleSignOutAllDevices}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium text-[#52525B] transition hover:bg-[#F4F5F7] hover:text-[#18181B]"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 text-[#8E95A2]" />
                    退出所有设备
                  </button>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-rose-600 transition hover:bg-rose-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    退出登录
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Compact Bottom-Left Utility Strip (Language, Shortcuts, Guide) */}
          {(!collapsed || mobileNavOpen) && (
            <div className="mb-1.5 flex items-center justify-between gap-1 px-1">
              <LanguageSwitcher variant="compact" direction="up" align="left" />
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  aria-label="快捷键速查"
                  title="快捷键速查 (⌘/)"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#71717A] transition hover:bg-black/[0.045] hover:text-[#18181B]"
                >
                  <Keyboard className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setOnboardingOpen(true)}
                  aria-label="新手指引"
                  title="查看 4 步使用指引"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#71717A] transition hover:bg-black/[0.045] hover:text-[#18181B]"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-1.5 rounded-xl px-2 py-1.5 transition hover:bg-black/[0.045]">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              title="个人账号与安全"
            >
              <div
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ${
                  currentUser.status === 'disabled'
                    ? 'bg-rose-600'
                    : currentUser.role !== 'super_admin'
                      ? 'bg-[#52525B]'
                      : 'bg-[#0D9468]'
                }`}
              >
                {(currentUser.display_name || currentUser.username || 'U').slice(0, 1).toUpperCase()}
              </div>
              {!collapsed && (
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-center gap-1 truncate text-xs font-medium text-[#18181B]">
                    <span className="truncate">{currentUser.display_name || currentUser.username}</span>
                    <ChevronUp
                      className={`h-3 w-3 shrink-0 text-[#A1A1AA] transition ${accountMenuOpen ? 'rotate-180' : ''}`}
                    />
                  </div>
                  <div className="truncate text-[10.5px] text-[#8E95A2]">
                    {currentUser.department_name} ·{' '}
                    {currentUser.role === 'super_admin'
                      ? '管理员'
                      : currentUser.role === 'dept_admin'
                        ? '主管'
                        : '员工'}
                  </div>
                </div>
              )}
            </button>
            {!collapsed && (
              <button
                onClick={() => openSettings('general')}
                title="设置 (⌘,)"
                className="rounded-lg p-1.5 text-[#71717A] transition hover:bg-white hover:text-[#18181B]"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* ==================== RIGHT CLEAN WORKSPACE CANVAS ==================== */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        {/* Single Top Bar for Non-Chat Pages (Chat merges into ONE 48px row inside ChatWorkbench) */}
        {nav !== 'chat' && (
          <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] bg-white px-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2 text-[13.5px]">
              <button
                type="button"
                aria-label="打开导航菜单"
                onClick={() => setMobileNavOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/[0.08] bg-white text-[#3F3F46] hover:bg-[#F4F5F7] md:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <span className="truncate font-semibold text-[#18181B]">{DAILY_TITLES[nav]}</span>
            </div>

            <div className="flex shrink-0 items-center gap-1 text-xs">
              {health.status !== 'ok' && (
                <button
                  onClick={() => openSettings('about')}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 text-[11px] font-medium text-amber-700"
                  title="查看服务状态"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  连接中
                </button>
              )}

              <NotificationBell
                refreshSignal={personaNonce + pendingApprovalsCount}
                onNavigate={(targetNav) => {
                  if (targetNav === 'approvals') {
                    setApprovalsOpen(true)
                  } else if (targetNav === 'executive') {
                    openSettings('executive')
                  } else if (targetNav === 'credentials') {
                    openSettings('credentials')
                  } else if (targetNav === 'api_gateway') {
                    openSettings('api_gateway')
                  } else if (targetNav === 'models') {
                    openSettings('models')
                  } else if (targetNav === 'automations' || targetNav === 'knowledge') {
                    setActiveSidebarSessionId('')
                    setNav(targetNav as DailyNavId)
                  }
                }}
              />

              {(!currentUser || currentUser.role === 'super_admin' || currentUser.role === 'dept_admin') && (
                <button
                  type="button"
                  onClick={() => setApprovalsOpen(true)}
                  className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12px] font-medium transition ${
                    pendingApprovalsCount > 0
                      ? 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'text-[#52525B] hover:bg-black/[0.045] hover:text-[#18181B]'
                  }`}
                  title="查看待确认操作"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">待审批</span>
                  {pendingApprovalsCount > 0 && (
                    <span className="rounded-full bg-amber-600 px-1.5 py-0 text-[10px] font-semibold text-white">
                      {pendingApprovalsCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          </header>
        )}

        {/* Workspace Announcement Banner */}
        {announcement?.enabled &&
          announcement.message &&
          dismissedAnnKey !== (announcement.updated_at || announcement.message) && (
            <div
              className={`flex items-center justify-between gap-3 border-b px-5 py-1.5 text-[11.5px] ${
                announcement.level === 'warning'
                  ? 'border-amber-200 bg-amber-50/90 text-amber-900'
                  : announcement.level === 'success'
                    ? 'border-[#C5E6D8] bg-[#EEF7F3] text-[#0B7A56]'
                    : 'border-black/[0.06] bg-[#F8F9FA] text-[#3F3F46]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-medium">{announcement.message}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {announcement.link_target && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSidebarSessionId('')
                      setNav(announcement.link_target as DailyNavId)
                    }}
                    className="rounded-md border border-current/25 bg-white/80 px-2 py-0.5 text-[11px] font-medium hover:bg-white"
                  >
                    {announcement.link_label || '去查看'}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="关闭公告条"
                  onClick={() => {
                    const key = announcement.updated_at || announcement.message
                    setDismissedAnnKey(key)
                    try {
                      localStorage.setItem('corpdock_dismissed_ann_v1', key)
                    } catch {}
                  }}
                  className="rounded p-0.5 opacity-65 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

        {/* Offboarding Alert / Initial Password Rotation Reminder */}
        {authDisabledMsg && (
          <div className="flex items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-5 py-2 text-xs text-rose-800">
            <span className="font-medium">{authDisabledMsg}</span>
            <button
              type="button"
              onClick={handleSignOut}
              className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
            >
              退出登录
            </button>
          </div>
        )}
        {!authDisabledMsg && currentUser?.must_change_password && (
          <div className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50/90 px-5 py-1.5 text-[11.5px] text-amber-900">
            <div className="flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>当前账号正在使用系统初始/重置密码，建议立即修改为个人专属密码以保障账号安全</span>
            </div>
            <button
              type="button"
              onClick={() => setChangePwOpen(true)}
              className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-0.5 text-[11px] font-medium text-white transition hover:bg-amber-700"
            >
              立即修改密码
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
              headerLeading={
                <button
                  type="button"
                  aria-label="打开导航菜单"
                  onClick={() => setMobileNavOpen(true)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/[0.08] bg-white text-[#3F3F46] hover:bg-[#F4F5F7] md:hidden"
                >
                  <Menu className="h-4 w-4" />
                </button>
              }
              headerTrailing={
                <div className="flex shrink-0 items-center gap-1 text-xs">
                  {health.status !== 'ok' && (
                    <button
                      onClick={() => openSettings('about')}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 text-[11px] font-medium text-amber-700"
                      title="查看服务状态"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      连接中
                    </button>
                  )}
                  <NotificationBell
                    refreshSignal={personaNonce + pendingApprovalsCount}
                    onNavigate={(targetNav) => {
                      if (targetNav === 'approvals') {
                        setApprovalsOpen(true)
                      } else if (targetNav === 'executive') {
                        openSettings('executive')
                      } else if (targetNav === 'credentials') {
                        openSettings('credentials')
                      } else if (targetNav === 'api_gateway') {
                        openSettings('api_gateway')
                      } else if (targetNav === 'models') {
                        openSettings('models')
                      } else if (targetNav === 'automations' || targetNav === 'knowledge') {
                        setActiveSidebarSessionId('')
                        setNav(targetNav as DailyNavId)
                      }
                    }}
                  />
                  {(!currentUser || currentUser.role === 'super_admin' || currentUser.role === 'dept_admin') && (
                    <button
                      type="button"
                      onClick={() => setApprovalsOpen(true)}
                      className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12px] font-medium transition ${
                        pendingApprovalsCount > 0
                          ? 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                          : 'text-[#52525B] hover:bg-black/[0.045] hover:text-[#18181B]'
                      }`}
                      title="查看待确认操作"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span className="hidden xl:inline">待审批</span>
                      {pendingApprovalsCount > 0 && (
                        <span className="rounded-full bg-amber-600 px-1.5 py-0 text-[10px] font-semibold text-white">
                          {pendingApprovalsCount}
                        </span>
                      )}
                    </button>
                  )}
                </div>
              }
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
              currentUserRole={currentUser?.role}
              onOpenExecutive={() => openSettings('executive')}
              onOpenQuotaSettings={() => openSettings('general')}
              onReloadGlobal={loadGlobal}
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
              initialKbId={jumpTarget?.kbId}
              onConsumedInitial={() => setJumpTarget(null)}
              onReloadGlobal={loadGlobal}
            />
          )}

          {nav === 'wiki' && (
            <WikiPage
              kbs={kbs}
              initialPageId={jumpTarget?.wikiPageId}
              onConsumedInitial={() => setJumpTarget(null)}
              onAskAboutPage={(_title, prompt) => {
                setActiveSidebarSessionId('')
                setJumpChatCtx({ prompt })
                setNav('chat')
              }}
              onReloadGlobal={loadGlobal}
            />
          )}

          {nav === 'agents' && (
            <AgentsWorkbench
              agents={agents}
              models={models}
              skills={skills}
              connectors={connectors}
              kbs={kbs}
              channels={channels}
              currentUserRole={currentUser?.role}
              initialAgentId={jumpTarget?.agentId}
              onConsumedInitial={() => setJumpTarget(null)}
              onStartChatWithAgent={(agentId) => {
                setActiveSidebarSessionId('')
                setJumpChatCtx({ agentId })
                setNav('chat')
              }}
              onReload={loadGlobal}
            />
          )}

          {nav === 'artifacts' && (
            <AssetsPage
              section="artifacts"
              agents={agents}
              onReloadGlobal={loadGlobal}
              onJumpToSessionTrace={() => openSettings('traces_audit')}
              onOpenSession={(sid) => {
                setActiveSidebarSessionId(sid)
                setJumpChatCtx({ sessionId: sid })
                setNav('chat')
              }}
              onAnalyzeArtifact={(art, prompt) => {
                if (art.session_id) setActiveSidebarSessionId(art.session_id)
                setJumpChatCtx({ sessionId: art.session_id || undefined, prompt })
                setNav('chat')
              }}
            />
          )}

          {nav === 'automations' && (
            <AutomationsPage
              agents={agents}
              currentUserRole={currentUser?.role}
              onJumpToSessionTrace={() => openSettings('traces_audit')}
            />
          )}

          {nav === 'toolbox' && (
            <ToolboxPage
              departments={departments}
              kbs={kbs}
              currentUserRole={currentUser?.role}
              onReloadGlobal={loadGlobal}
              onTrySkill={(sk) => {
                setActiveSidebarSessionId('')
                setJumpChatCtx({
                  skillSlug: sk.slug,
                  prompt: `请按照企业技能「${sk.name}」(@${sk.slug}) 的规范执行一次示例演示。`,
                })
                setNav('chat')
              }}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* ==================== CHANGE PASSWORD MODAL ==================== */}
      {changePwOpen && (
        <Suspense fallback={null}>
          <ChangePasswordModal
            open={changePwOpen}
            username={currentUser.username}
            mustChangePassword={currentUser.must_change_password}
            onClose={() => setChangePwOpen(false)}
            onChanged={() => {
              setCurrentUser((prev) => (prev ? { ...prev, must_change_password: false } : prev))
              loadGlobal()
            }}
          />
        </Suspense>
      )}

      {copilotOpen && (
        <Suspense fallback={null}>
          <PlatformCopilotDrawer
            open={copilotOpen}
            currentNav={nav}
            kbs={kbs}
            skills={skills}
            currentUserRole={currentUser?.role}
            onClose={() => setCopilotOpen(false)}
            onNavigateDaily={(target) => {
              setActiveSidebarSessionId('')
              setNav(target as DailyNavId)
            }}
            onOpenSettings={(sec) => openSettings(sec as SettingsSectionId)}
          />
        </Suspense>
      )}

      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingTourModal
            open={onboardingOpen}
            onClose={() => setOnboardingOpen(false)}
            onNavigate={(target) => {
              setActiveSidebarSessionId('')
              setNav(target)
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
            onOpenChangePassword={() => {
              setSettingsOpen(false)
              setChangePwOpen(true)
            }}
            onSignedOut={handleSignOut}
            onOpenSessionInChat={(sessionId, agentId) => {
              setActiveSidebarSessionId(sessionId)
              setJumpChatCtx({ sessionId, agentId })
              setNav('chat')
            }}
          />
        </Suspense>
      )}

      {/* ==================== KEYBOARD SHORTCUTS CHEAT SHEET (⌘/) ==================== */}
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-black/[0.08] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-[#0D9468]" />
                <h3 className="text-sm font-semibold text-[#18181B]">快捷键与高效操作速查</h3>
              </div>
              <button
                type="button"
                aria-label="关闭快捷键速查"
                onClick={() => setShortcutsOpen(false)}
                className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.05] hover:text-[#18181B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2 text-xs">
              {[
                { keys: '⌘ K', desc: '全局搜索对话、知识库、文档与设置' },
                { keys: '⌘ ,', desc: '打开企业系统设置中心' },
                { keys: '⌘ /', desc: '打开 / 关闭本快捷键速查卡' },
                { keys: 'Enter', desc: '发送消息（中文输入法选词不误发）' },
                { keys: 'Shift + Enter', desc: '在对话输入框中插入换行' },
                { keys: '@ 资料', desc: '引用指定部门知识库、文档或技能' },
                { keys: '/ 指令', desc: '快速呼出团队标准提示词指令' },
                { keys: '拖拽 / 粘贴', desc: '直接拖入 PDF/Excel 或粘贴截图提问' },
              ].map((item) => (
                <div
                  key={item.keys}
                  className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.06] bg-[#FAFAFB] px-3 py-2.5"
                >
                  <span className="text-[#3F3F46]">{item.desc}</span>
                  <kbd className="shrink-0 rounded-md border border-black/[0.1] bg-white px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#18181B] shadow-2xs">
                    {item.keys}
                  </kbd>
                </div>
              ))}
            </div>
            <div className="mt-4 border-t border-black/[0.06] pt-3">
              <div className="mb-2 text-[11px] font-semibold text-[#52525B]">
                智能体运行与上下文控制指令（对话与三端 IM 通用）
              </div>
              <div className="grid gap-2 sm:grid-cols-2 text-[11.5px]">
                {[
                  { keys: '/compact', desc: '手动四段式压缩较早历史，腾出窗口' },
                  { keys: '/uncompact', desc: '无损撤销最近一次压缩，恢复完整原文' },
                  { keys: '/pin 规则', desc: '固定本会话长期规则（压缩永不丢失）' },
                  { keys: '/max 20', desc: '单轮临时放宽自主最大执行步数' },
                  { keys: '/plan · /ask', desc: '切换只读规划模式或写入前必确认' },
                  { keys: 'Esc', desc: '随时中断正在流式执行的任务' },
                ].map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#C5E6D8]/70 bg-[#F6FBF9] px-2.5 py-2"
                  >
                    <span className="text-[#3F3F46]">{item.desc}</span>
                    <kbd className="shrink-0 rounded-md border border-[#C5E6D8] bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B7A56]">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-black/[0.06] pt-3 text-[11px] text-[#8E95A2]">
              <span>Windows / Linux 用户请将 ⌘ 替换为 Ctrl</span>
              <button
                type="button"
                onClick={() => {
                  setShortcutsOpen(false)
                  setOnboardingOpen(true)
                }}
                className="font-medium text-[#0B7A56] hover:underline"
              >
                查看 4 步新手指引 →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== GLOBAL ⌘K COMMAND PALETTE ==================== */}
      {cmdkOpen && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            open={cmdkOpen}
            onClose={() => setCmdkOpen(false)}
            sessions={sessions}
            currentUserRole={currentUser?.role}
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
            onOpenApprovals={() => setApprovalsOpen(true)}
            onJumpResource={(hit) => {
              setActiveSidebarSessionId('')
              if (hit.kind === 'kb_doc') {
                const kbId = String(hit.meta?.kb_id || '')
                setJumpTarget(kbId ? { kbId } : null)
                setNav('knowledge')
              } else if (hit.kind === 'agent') {
                setJumpTarget({ agentId: hit.id })
                setNav('agents')
              } else if (hit.kind === 'wiki_page') {
                setJumpTarget({ wikiPageId: hit.id })
                setNav('wiki')
              } else if (hit.kind === 'skill') {
                setNav('toolbox')
              } else if (hit.kind === 'artifact') {
                setNav('artifacts')
              } else if (hit.kind === 'prompt_preset') {
                const prompt = String(hit.meta?.prompt || '')
                setJumpChatCtx(prompt ? { prompt } : null)
                setNav('chat')
              }
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
