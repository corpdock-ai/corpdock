import { KnowledgeUploadProvider } from './lib/useKnowledgeUploadQueue'
import { useI18n } from './i18n/I18nProvider'
import { rememberPage, restorePage, type DailyNavId, type ToolboxTab, visibleToolboxTab, type WikiLocation, type KnowledgeLocation, type KnowledgeTab, visibleKnowledgeLocation } from './lib/workspacePage'
import { WorkspaceMark } from './components/ui/WorkspaceMark'
import { useConfirmAction } from './lib/confirmDialog'
import { LayoutGrid, BookOpenText, Library, FolderClosed, Bot, CalendarClock, Blocks, ChevronRight } from 'lucide-react'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  Input,
  Menu,
  type MenuProps,
  Modal,
  Spin,
  Tag,
  Tooltip,
  message,
} from 'antd'
import {
  BookOutlined,
  DeleteOutlined,
  EditOutlined,
  ForkOutlined,
  KeyOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  MessageOutlined,
  PlusOutlined,
  PushpinOutlined,
  QuestionCircleOutlined,
  RobotOutlined,
  SafetyOutlined,
  SearchOutlined,
  SettingOutlined,
  UpOutlined,
} from '@ant-design/icons'
import {
  DEFAULT_WORKSPACE_BRANDING,
  WorkspaceBranding,
  buildWorkspacePageTitle,
} from './lib/brandPresets'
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
import NotificationBell, { useWorkspaceNotifications } from './components/NotificationBell'
import LanguageSwitcher from './components/LanguageSwitcher'
import {
  DEFAULT_WORKSPACE_PREFS,
  SettingsSectionId,
  WorkspaceModulePrefs,
} from './lib/workspacePrefs'
import { useThemeAccent } from './theme/antdTheme'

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
    <div className="flex h-full min-h-[260px] items-center justify-center">
      <Spin description="加载中..." />
    </div>
  )
}

const DAILY_TITLES: Record<DailyNavId, string> = {
  chat: '新对话',
  portal: '应用广场',
  knowledge: '知识库',
  wiki: '团队文档',
  agents: '助手管理',
  artifacts: '文件中心',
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
  const confirmAction = useConfirmAction()
  const { t } = useI18n()
  const { setAccentHex } = useThemeAccent()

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
  const [toolboxTab, setToolboxTab] = useState<ToolboxTab>('skills')
  const [wikiLocation, setWikiLocation] = useState<WikiLocation>()
  const [knowledgeLocation, setKnowledgeLocation] = useState<KnowledgeLocation>()
  const [jumpTarget, setJumpTarget] = useState<{
    kbId?: string
    kbTab?: KnowledgeTab
    kbPagination?: KnowledgeLocation['pagination']
    focusDocId?: string
    docId?: string
    highlightQuery?: string
    agentId?: string
    wikiPageId?: string
    wikiSpaceId?: string
  } | null>(null)
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0)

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
  const notificationFeed = useWorkspaceNotifications(currentUser?.user_id, personaNonce + pendingApprovalsCount, kbs)
  const [changePwOpen, setChangePwOpen] = useState(false)
  const [pwBannerDismissed, setPwBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('corpdock_pw_banner_dismissed') === '1'
    } catch {
      return false
    }
  })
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

  useEffect(() => {
    if (branding?.accent_hex) {
      setAccentHex(branding.accent_hex)
    }
  }, [branding?.accent_hex, setAccentHex])

  async function loadSessions() {
    try {
      const sRes = await apiJSON<{ items: SessionItem[] }>('/api/v1/sessions')
      setSessions(sRes.items || [])
    } catch {}
  }

  const pendingReload = useRef(true)
  useEffect(() => {
    if (authChecking || authRequired || !currentUser || currentUser.status === 'disabled') return
    rememberPage({
      userId: currentUser.user_id, nav,
      toolboxTab: nav === 'toolbox' ? visibleToolboxTab(toolboxTab, currentUser.role) : undefined,
      wiki: nav === 'wiki' ? wikiLocation : undefined,
      knowledge: nav === 'knowledge' ? knowledgeLocation : undefined,
      section: settingsOpen ? settingsSection : undefined,
      sessionId: nav === 'chat' ? activeSidebarSessionId : undefined,
    })
  }, [authChecking, authRequired, currentUser, nav, settingsOpen, settingsSection, activeSidebarSessionId, knowledgeLocation, wikiLocation, toolboxTab])

  async function loadGlobal() {
    setAuthDisabledMsg('')
    try {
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
      const [hRes, agRes, moRes, skRes, coRes, kbRes, chRes, dpRes, ssRes, apRes, annRes, brRes] =
        await Promise.allSettled([
          apiJSON<any>('/api/v1/health'),
          apiJSON<{ items: AgentItem[] }>('/api/v1/agents'),
          apiJSON<{ items: ModelItem[] }>('/api/v1/models'),
          apiJSON<{ items: SkillItem[] }>('/api/v1/skills'),
          apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors'),
          apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases'),
          apiJSON<{ items: ChannelConfigItem[] }>('/api/v1/channels'),
          apiJSON<{ items: DepartmentItem[] }>('/api/v1/departments'),
          apiJSON<{ items: SessionItem[] }>('/api/v1/sessions'),
          apiJSON<{ items: any[]; pending_count?: number }>('/api/v1/approvals?status=pending'),
          apiJSON<any>('/api/v1/workspace/announcement'),
          apiJSON<WorkspaceBranding>('/api/v1/workspace/branding'),
        ])
      // Only mark offline if /api/v1/health itself failed; secondary APIs degrade gracefully without locking the UI!
      if (hRes.status === 'fulfilled') {
        setHealth(hRes.value)
      } else {
        setHealth({ status: 'offline' })
      }
      if (agRes.status === 'fulfilled') setAgents(agRes.value.items || [])
      if (moRes.status === 'fulfilled') setModels(moRes.value.items || [])
      if (skRes.status === 'fulfilled') setSkills(skRes.value.items || [])
      if (coRes.status === 'fulfilled') setConnectors(coRes.value.items || [])
      if (kbRes.status === 'fulfilled') setKbs(kbRes.value.items || [])
      if (chRes.status === 'fulfilled') setChannels(chRes.value.items || [])
      if (dpRes.status === 'fulfilled') setDepartments(dpRes.value.items || [])
      if (ssRes.status === 'fulfilled') setSessions(ssRes.value.items || [])
      if (pendingReload.current && me?.user) {
        pendingReload.current = false
        const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
        const page = restorePage(navigation?.type, history.state?.corpDockPage, me.user, workspacePrefs)
        if (page) {
          setNav(page.nav)
          if (page.nav === 'toolbox') setToolboxTab(visibleToolboxTab(page.toolboxTab, me.user.role))
          if (page.nav === 'wiki' && page.wiki?.spaceId) {
            setWikiLocation(page.wiki)
            setJumpTarget({ wikiSpaceId: page.wiki.spaceId, wikiPageId: page.wiki.pageId })
          }
          if (page.nav === 'knowledge' && kbRes.status === 'fulfilled') {
            const location = visibleKnowledgeLocation(page.knowledge, kbRes.value.items || [])
            if (location) {
              setKnowledgeLocation(location)
              setJumpTarget({ kbId: location.id, kbTab: location.tab, kbPagination: location.pagination })
            }
          }
          if (page.nav === 'chat' && page.sessionId && ssRes.status === 'fulfilled') {
            const session = ssRes.value.items?.find(item => item.id === page.sessionId)
            if (session) openRecentSession(session)
          }
          if (typeof page.section === 'string') openSettings(page.section)
        }
      }
      if (apRes.status === 'fulfilled') {
        const ap = apRes.value
        setPendingApprovalsCount(typeof ap.pending_count === 'number' ? ap.pending_count : (ap.items || []).length)
      }
      if (annRes.status === 'fulfilled' && annRes.value) setAnnouncement(annRes.value)
      if (brRes.status === 'fulfilled' && brRes.value) {
        const br = brRes.value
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
    }
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired)
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdkOpen((v) => !v)
      } else if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault()
        setSettingsOpen(true)
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault()
        setShortcutsOpen((v) => !v)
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

  function navigateNotification(target: string, resourceId?: string, jobType?: string, documentId?: string) {
    if (target === 'approvals') return setApprovalsOpen(true)
    if (target === 'executive' || target === 'credentials' || target === 'api_gateway' || target === 'models') {
      return openSettings(target)
    }
    if (target === 'knowledge' || target === 'automations' || target === 'wiki' || target === 'benchmarks') {
      setActiveSidebarSessionId('')
      const graph = jobType === 'graph_extract' || jobType === 'graph_build'
      setJumpTarget(target === 'knowledge' && resourceId
        ? { kbId: resourceId, kbTab: graph ? 'graph' : 'docs', focusDocId: documentId }
        : target === 'wiki' && resourceId ? { wikiSpaceId: resourceId } : null)
      if (target === 'benchmarks') setToolboxTab('evals')
      setNav(target === 'benchmarks' ? 'toolbox' : target)
    }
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
    try {
      await apiJSON(`/api/v1/sessions/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ pinned: !s.pinned }),
      })
      message.success(s.pinned ? '已取消置顶' : '已置顶会话')
      loadSessions()
    } catch (err: any) {
      message.error(err?.message || '置顶状态更新失败')
    }
  }

  const savingSidebarRenameRef = useRef(false)
  async function saveSidebarRename(sid: string) {
    if (savingSidebarRenameRef.current) return
    const next = renameDraft.trim()
    setRenamingSid('')
    if (!next) return
    savingSidebarRenameRef.current = true
    try {
      await apiJSON(`/api/v1/sessions/${sid}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: next }),
      })
      message.success('已重命名会话')
      loadSessions()
    } catch (err: any) {
      message.error(err?.message || '重命名会话失败')
    } finally {
      savingSidebarRenameRef.current = false
    }
  }

  async function deleteSidebarSession(e: React.MouseEvent, s: SessionItem) {
    e.stopPropagation()
    const ok = await confirmAction({ title: `确认删除会话「${s.title || s.id}」？` })
    if (!ok) return
    try {
      await apiJSON(`/api/v1/sessions/${s.id}`, { method: 'DELETE' })
      if (activeSidebarSessionId === s.id) startNewChat()
      message.success('已删除会话')
      loadSessions()
    } catch (err: any) {
      message.error(err?.message || '删除会话失败')
    }
  }

  const navMenuItems: MenuProps['items'] = useMemo(() => {
    const workspaceChildren: MenuProps['items'] = []
    if (workspacePrefs.showPortal) {
      workspaceChildren.push({ key: 'portal', icon: <LayoutGrid size={17} strokeWidth={1.8} />, label: '应用广场' })
    }
    workspaceChildren.push({ key: 'knowledge', icon: <Library size={17} strokeWidth={1.8} />, label: '知识库' })
    if (workspacePrefs.showWiki) {
      workspaceChildren.push({ key: 'wiki', icon: <BookOpenText size={17} strokeWidth={1.8} />, label: '团队文档' })
    }
    if (workspacePrefs.showArtifacts) {
      workspaceChildren.push({ key: 'artifacts', icon: <FolderClosed size={17} strokeWidth={1.8} />, label: '文件中心' })
    }

    const buildChildren: MenuProps['items'] = [
      { key: 'agents', icon: <Bot size={17} strokeWidth={1.8} />, label: '助手管理' },
    ]
    if (workspacePrefs.showAutomations) {
      buildChildren.push({ key: 'automations', icon: <CalendarClock size={17} strokeWidth={1.8} />, label: '定时任务' })
    }
    if (workspacePrefs.showToolbox) {
      buildChildren.push({ key: 'toolbox', icon: <Blocks size={17} strokeWidth={1.8} />, label: '工具箱' })
    }

    if (collapsed && !mobileNavOpen) {
      return [...workspaceChildren, ...buildChildren]
    }
    return [
      { type: 'group', key: 'grp-workspace', label: '工作台', children: workspaceChildren },
      { type: 'group', key: 'grp-build', label: '构建与自动化', children: buildChildren },
    ]
  }, [workspacePrefs, collapsed, mobileNavOpen])

  if (authChecking) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#F7F8FA]">
        <Spin description="正在检查登录状态..." />
      </div>
    )
  }

  if (authRequired || !currentUser) {
    return (
      <Suspense fallback={<div className="flex h-screen w-screen items-center justify-center bg-[#F7F8FA]"><Spin /></div>}>
        <LoginPage
          branding={branding}
          onLoggedIn={(user) => {
            pendingReload.current = false
            setCurrentUser(user)
            setAuthRequired(false)
            setPersonaNonce((n) => n + 1)
            loadGlobal()
          }}
        />
      </Suspense>
    )
  }

  const isAdmin = !currentUser || currentUser.role === 'super_admin' || currentUser.role === 'dept_admin'

  const accountMenuItems: MenuProps['items'] = [
    {
      key: 'profile',
      disabled: true,
      label: (
        <div className="py-0.5">
          <div className="text-xs font-semibold text-[#1F2329]">
            {currentUser.display_name || currentUser.username}
          </div>
          <div className="text-[11px] text-[#8F959E]">
            {currentUser.department_name} ·{' '}
            {currentUser.role === 'super_admin'
              ? '超级管理员'
              : currentUser.role === 'dept_admin'
                ? '部门主管'
                : '企业成员'}
          </div>
        </div>
      ),
    },
    { type: 'divider' },
    {
      key: 'change-pw',
      icon: <KeyOutlined />,
      label: '修改登录密码',
      onClick: () => setChangePwOpen(true),
    },
    {
      key: 'settings',
      icon: <SettingOutlined />,
      label: '系统与工作台设置',
      onClick: () => openSettings('general'),
    },
    {
      key: 'shortcuts',
      icon: <QuestionCircleOutlined />,
      label: '快捷键速查 (⌘/)',
      onClick: () => setShortcutsOpen(true),
    },
    {
      key: 'onboarding',
      icon: <BookOutlined />,
      label: '使用指引',
      onClick: () => setOnboardingOpen(true),
    },
    { type: 'divider' },
    {
      key: 'signout-all',
      icon: <SafetyOutlined />,
      label: '退出所有设备',
      onClick: handleSignOutAllDevices,
    },
    {
      key: 'signout',
      icon: <LogoutOutlined />,
      danger: true,
      label: '退出登录',
      onClick: handleSignOut,
    },
  ]

  const renderSidebarBody = (isDrawer = false) => {
    const isNarrow = collapsed && !isDrawer
    return (
      <div className="dock-rail flex h-full flex-col">
        {/* Top Brand Row */}
        <div className="flex h-15 shrink-0 items-center justify-between px-3.5">
          {!isNarrow && (
            <button
              type="button"
              onClick={startNewChat}
              className="flex min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left"
            >
              <WorkspaceMark branding={branding} />
              <span className="truncate text-[14px] font-semibold tracking-tight text-[#1F2329]">
                {branding.company_name || '企坞 CorpDock'}
              </span>
            </button>
          )}
          <div className={`flex items-center gap-0.5 ${isNarrow ? 'mx-auto' : ''}`}>
            {!isNarrow && (
              <Tooltip title="全局搜索 (⌘K)">
                <Button
                  size="small"
                  type="text"
                  aria-label="全局搜索"
                  icon={<SearchOutlined />}
                  onClick={() => {
                    setMobileNavOpen(false)
                    setCmdkOpen(true)
                  }}
                />
              </Tooltip>
            )}
            {!isDrawer && (
              <Tooltip title={collapsed ? '展开侧边栏' : '收起侧边栏'}>
                <Button
                  size="small"
                  type="text"
                  aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
                  icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                  onClick={() => setCollapsed((v) => !v)}
                />
              </Tooltip>
            )}
          </div>
        </div>

        {/* Primary New Chat Action */}
        <div className="px-3 pt-1 pb-1.5">
          <Button
            type="default"
            block
            icon={<PlusOutlined />}
            onClick={startNewChat}
            className={isNarrow ? 'px-0' : 'flex items-center justify-between'}
          >
            {!isNarrow && (
              <span className="flex-1 text-left">新对话</span>
            )}
          </Button>
        </div>

        {/* AntD Grouped Navigation Menu */}
        <div className="shrink-0 pb-3">
          <Menu
            mode="inline"
            inlineCollapsed={isNarrow}
            selectedKeys={nav === 'chat' ? [] : [nav]}
            items={navMenuItems}
            onClick={({ key }) => {
              setMobileNavOpen(false)
              setActiveSidebarSessionId('')
              setNav(key as DailyNavId)
            }}
            className="border-r-0"
          />
        </div>

        {/* Recent Conversations */}
        {!isNarrow && (
          <div className="flex min-h-0 flex-1 flex-col border-t border-[#EFEFF2] px-2.5 pt-2.5">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] text-[#8F959E]">
              <span>最近对话 ({sessions.length})</span>
              {sessions.length > 0 && (
                <div className="flex items-center gap-1">
                  {sessions.some((s) => s.pinned) && (
                    <Button
                      size="small"
                      type={sidebarOnlyPinned ? 'link' : 'text'}
                      className="h-5 px-1 text-[11px]"
                      onClick={() => setSidebarOnlyPinned((v) => !v)}
                    >
                      仅置顶
                    </Button>
                  )}
                  <Button
                    size="small"
                    type={sidebarManageMode ? 'link' : 'text'}
                    className="h-5 px-1 text-[11px]"
                    onClick={() => {
                      setSidebarManageMode((v) => !v)
                      setSelectedSessionIds([])
                    }}
                  >
                    {sidebarManageMode ? '完成' : '整理'}
                  </Button>
                </div>
              )}
            </div>

            {sidebarManageMode && (
              <div className="mb-2 flex items-center justify-between rounded-md bg-[#EEF7F3] px-2 py-1 text-[11px]">
                <span className="font-medium text-[#0B7A56]">已选 {selectedSessionIds.length} 组</span>
                <Button
                  size="small"
                  danger
                  type="primary"
                  loading={batchDeletingSessions}
                  disabled={selectedSessionIds.length === 0}
                  className="h-5 px-2 text-[11px]"
                  onClick={async () => {
                    const ok = await confirmAction({
                      title: `确认批量删除已勾选的 ${selectedSessionIds.length} 组对话及其临时沙箱文件？`,
                    })
                    if (!ok) return
                    setBatchDeletingSessions(true)
                    try {
                      const count = selectedSessionIds.length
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
                      message.success(`已批量删除 ${count} 组会话`)
                      loadSessions()
                    } catch (err: any) {
                      message.error(err?.message || '批量删除会话失败')
                    } finally {
                      setBatchDeletingSessions(false)
                    }
                  }}
                >
                  批量删除
                </Button>
              </div>
            )}

            {sessions.length > 5 && (
              <div className="mb-2">
                <Input
                  id="sidebar-session-filter"
                  size="small"
                  allowClear
                  prefix={<SearchOutlined className="text-[#8F959E]" />}
                  value={sidebarSessionQuery}
                  onChange={(e) => setSidebarSessionQuery(e.target.value)}
                  placeholder="筛选历史对话..."
                />
              </div>
            )}

            <div className="flex-1 space-y-2 overflow-y-auto pb-2">
              {sessions.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#8F959E]">暂无对话</div>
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
                    return <div className="py-6 text-center text-xs text-[#8F959E]">没有匹配的对话</div>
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
                            <div className="px-1.5 pt-1 pb-0.5 text-[10.5px] font-medium text-[#8F959E]">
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
                                  className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded-md px-2 py-1.5 text-[12.5px] transition ${
                                    isAct
                                      ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                                      : 'text-[#4E5969] hover:bg-[#F2F3F5] hover:text-[#1F2329]'
                                  }`}
                                >
                                  <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                    {sidebarManageMode && (
                                      <Checkbox
                                        checked={selectedSessionIds.includes(s.id)}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) =>
                                          setSelectedSessionIds((prev) =>
                                            e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                                          )
                                        }
                                      />
                                    )}
                                    {s.pinned ? (
                                      <PushpinOutlined className="shrink-0 text-[11px] text-[#D97706]" />
                                    ) : s.parent_session_id ? (
                                      <ForkOutlined className="shrink-0 text-[11px] text-[#0D9468]" />
                                    ) : (
                                      <MessageOutlined className="shrink-0 text-[11px] opacity-55" />
                                    )}
                                    {isRenaming ? (
                                      <Input
                                        size="small"
                                        autoFocus
                                        value={renameDraft}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={(e) => setRenameDraft(e.target.value)}
                                        onBlur={() => saveSidebarRename(s.id)}
                                        onKeyDown={(e) => {
                                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                                          if (e.key === 'Enter') {
                                            e.preventDefault()
                                            saveSidebarRename(s.id)
                                          } else if (e.key === 'Escape') {
                                            setRenamingSid('')
                                          }
                                        }}
                                        className="h-5 text-xs"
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
                                        <Tag color="warning" variant="filled" className="m-0 px-1 text-[10px] leading-4">
                                          待确认
                                        </Tag>
                                      )}
                                      {s.has_pinned_rules && (
                                        <Tag color="success" variant="filled" className="m-0 px-1 text-[10px] leading-4">
                                          规则
                                        </Tag>
                                      )}
                                    </span>
                                  )}
                                  {!isRenaming && (
                                    <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                                      <EditOutlined
                                        className="rounded p-0.5 text-[11px] text-[#8F959E] hover:bg-white hover:text-[#1F2329]"
                                        title="重命名"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setRenamingSid(s.id)
                                          setRenameDraft(s.title || '')
                                        }}
                                      />
                                      <PushpinOutlined
                                        className={`rounded p-0.5 text-[11px] hover:bg-white ${s.pinned ? 'text-[#D97706]' : 'text-[#8F959E]'}`}
                                        title={s.pinned ? '取消置顶' : '置顶'}
                                        onClick={(e) => togglePinSession(e, s)}
                                      />
                                      <DeleteOutlined
                                        className="rounded p-0.5 text-[11px] text-[#DC2626] hover:bg-white"
                                        title="删除"
                                        onClick={(e) => deleteSidebarSession(e, s)}
                                      />
                                    </span>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        ))}
                      {(hasMore || sidebarSessionLimit > 15) && (
                        <Button
                          size="small"
                          block
                          type="dashed"
                          onClick={() => setSidebarSessionLimit((prev) => (hasMore ? prev + 20 : 15))}
                        >
                          {hasMore ? `展开更多 (${Math.min(sidebarSessionLimit, matched.length)} / ${matched.length})` : '收起至最近 15 条'}
                        </Button>
                      )}
                    </>
                  )
                })()
              )}
            </div>
          </div>
        )}

        {/* Bottom Admin Entry + Account Bar */}
        <div className="mt-auto border-t border-[#EFEFF2] p-2.5">
          {!isNarrow && (
            <div className="mb-1.5 flex items-center justify-between gap-1">
              <LanguageSwitcher variant="compact" direction="up" align="left" />
              <div className="flex items-center gap-0.5">
                <Tooltip title="企坞小助手（页面答疑）">
                  <Button
                    size="small"
                    type={copilotOpen ? 'primary' : 'text'}
                    ghost={copilotOpen}
                    aria-label="企坞小助手"
                    icon={<RobotOutlined />}
                    onClick={() => {
                      setMobileNavOpen(false)
                      setCopilotOpen((v) => !v)
                    }}
                  />
                </Tooltip>
                <Tooltip title="快捷键速查 (⌘/)">
                  <Button
                    size="small"
                    type="text"
                    aria-label="快捷键速查"
                    icon={<QuestionCircleOutlined />}
                    onClick={() => setShortcutsOpen(true)}
                  />
                </Tooltip>
                <Tooltip title="4 步使用指引">
                  <Button
                    size="small"
                    type="text"
                    aria-label="新手指引"
                    icon={<BookOutlined />}
                    onClick={() => setOnboardingOpen(true)}
                  />
                </Tooltip>
              </div>
            </div>
          )}

          <Dropdown menu={{ items: accountMenuItems }} trigger={['click']} placement="topLeft">
            <div className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 transition hover:bg-[#F2F3F5]">
              <div className="flex min-w-0 items-center gap-2">
                <Avatar
                  size={28}
                  style={{
                    backgroundColor:
                      currentUser.status === 'disabled'
                        ? '#DC2626'
                        : currentUser.role !== 'super_admin'
                          ? '#4E5969'
                          : branding.accent_hex || '#0D9468',
                    fontSize: 12,
                  }}
                >
                  {(currentUser.display_name || currentUser.username || 'U').slice(0, 1).toUpperCase()}
                </Avatar>
                {!isNarrow && (
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-xs font-medium text-[#1F2329]">
                      {currentUser.display_name || currentUser.username}
                    </div>
                    <div className="truncate text-[11px] text-[#8F959E]">
                      {currentUser.department_name} ·{' '}
                      {currentUser.role === 'super_admin'
                        ? '管理员'
                        : currentUser.role === 'dept_admin'
                          ? '主管'
                          : '员工'}
                    </div>
                  </div>
                )}
              </div>
              {!isNarrow && <UpOutlined className="text-[10px] text-[#8F959E]" />}
            </div>
          </Dropdown>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F7F8FA] text-[#1F2329]">
      {notificationFeed.holder}
      {/* Desktop Left Sidebar */}
      <aside
        inert={settingsOpen}
        className={`hidden shrink-0 border-r border-[#EAECEF] bg-white transition-all duration-150 md:block ${
          collapsed ? 'w-[64px]' : 'w-[244px]'
        }`}
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile Drawer Navigation */}
      <Drawer
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        placement="left"
        size={264}
        closable={false}
        styles={{ body: { padding: 0 } }}
      >
        {renderSidebarBody(true)}
      </Drawer>

      {/* Right Workspace Area */}
      <div inert={settingsOpen} className={`flex min-w-0 flex-1 flex-col ${nav === 'chat' || nav === 'wiki' ? 'bg-white' : 'bg-[#F7F8FA]'}`}>
        {/* Workspace breadcrumb */}
        {nav !== 'chat' && (
          <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-black/[0.07] bg-white px-7">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                size="small"
                type="text"
                icon={<MenuOutlined />}
                aria-label="打开导航菜单"
                className="md:hidden"
                onClick={() => setMobileNavOpen(true)}
              />
              <span className="text-[#737986]">
                {['agents', 'automations', 'toolbox'].includes(nav) ? '构建与自动化' : '工作台'}
              </span>
              <ChevronRight size={14} className="text-[#A4AAB3]" />
              <span className="truncate font-medium">{DAILY_TITLES[nav]}</span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {health.status !== 'ok' && (
                <Tag color="warning" className="m-0 cursor-pointer" onClick={() => openSettings('about')}>
                  服务连接中
                </Tag>
              )}

              <NotificationBell
                feed={notificationFeed}
                onNavigate={navigateNotification}
              />

              {isAdmin && (
                <Badge count={pendingApprovalsCount} size="small" offset={[-2, 2]}>
                  <Button size="small" type="text" icon={<SafetyOutlined />} onClick={() => setApprovalsOpen(true)}>
                    <span className="hidden sm:inline">待审批</span>
                  </Button>
                </Badge>
              )}

              <Button
                size="small"
                type="text"
                icon={<SettingOutlined />}
                onClick={() => openSettings(isAdmin ? 'executive' : 'general')}
              >
                <span className="hidden sm:inline">系统管理</span>
              </Button>
            </div>
          </header>
        )}

        {/* Workspace Announcement Banner */}
        {announcement?.enabled &&
          announcement.message &&
          dismissedAnnKey !== (announcement.updated_at || announcement.message) && (
            <Alert
              banner
              closable
              type={announcement.level === 'warning' ? 'warning' : announcement.level === 'success' ? 'success' : 'info'}
              title={announcement.message}
              action={
                announcement.link_target ? (
                  <Button
                    size="small"
                    type="link"
                    onClick={() => {
                      setActiveSidebarSessionId('')
                      setNav(announcement.link_target as DailyNavId)
                    }}
                  >
                    {announcement.link_label || '去查看'}
                  </Button>
                ) : undefined
              }
              onClose={() => {
                const key = announcement.updated_at || announcement.message
                setDismissedAnnKey(key)
                try {
                  localStorage.setItem('corpdock_dismissed_ann_v1', key)
                } catch {}
              }}
            />
          )}

        {authDisabledMsg && (
          <Alert
            banner
            type="error"
            title={authDisabledMsg}
            action={
              <Button size="small" danger type="primary" onClick={handleSignOut}>
                退出登录
              </Button>
            }
          />
        )}

        {!authDisabledMsg && currentUser?.must_change_password && !pwBannerDismissed && (
          <Alert
            banner
            closable
            type="warning"
            className="py-1.5 text-[12.5px]"
            title={t('pw.banner')}
            onClose={() => {
              setPwBannerDismissed(true)
              try {
                sessionStorage.setItem('corpdock_pw_banner_dismissed', '1')
              } catch {}
            }}
            action={
              <Button size="small" onClick={() => setChangePwOpen(true)}>
                {t('pw.change')}
              </Button>
            }
          />
        )}

        {/* Main Workspace Canvas */}
        <main data-workspace={nav} key={personaNonce} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <KnowledgeUploadProvider key={currentUser.user_id}>
            <Suspense fallback={<PageLoader />}>
            {nav === 'chat' && (
              <ChatWorkbench
                agents={agents}
                models={models}
                kbs={kbs}
                skills={skills}
                currentUserId={currentUser?.user_id || ''}
                currentUserRole={currentUser?.role}
                hideSidebar
                newSessionNonce={newChatNonce}
                headerLeading={
                  <Button
                    size="small"
                    type="text"
                    icon={<MenuOutlined />}
                    aria-label="打开导航菜单"
                    className="md:hidden"
                    onClick={() => setMobileNavOpen(true)}
                  />
                }
                headerTrailing={
                  <div className="flex shrink-0 items-center gap-1">
                    {health.status !== 'ok' && (
                      <Tag color="warning" className="m-0 cursor-pointer" onClick={() => openSettings('about')}>
                        连接中
                      </Tag>
                    )}
                    <NotificationBell
                      feed={notificationFeed}
                      onNavigate={navigateNotification}
                    />
                    {isAdmin && (
                      <Badge count={pendingApprovalsCount} size="small" offset={[-2, 2]}>
                        <Button size="small" type="text" icon={<SafetyOutlined />} onClick={() => setApprovalsOpen(true)}>
                          <span className="hidden xl:inline">待审批</span>
                        </Button>
                      </Badge>
                    )}
                    <Button
                      size="small"
                      type="text"
                      icon={<SettingOutlined />}
                      onClick={() => openSettings(isAdmin ? 'executive' : 'general')}
                    >
                      <span className="hidden xl:inline">系统管理</span>
                    </Button>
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
                initialKbTab={jumpTarget?.kbTab}
                initialPagination={jumpTarget?.kbPagination}
                initialFocusDocId={jumpTarget?.focusDocId}
                onLocationChange={setKnowledgeLocation}
                initialDocId={jumpTarget?.docId}
                initialHighlightQuery={jumpTarget?.highlightQuery}
                onConsumedInitial={() => setJumpTarget(null)}
                onReloadGlobal={loadGlobal}
              />
            )}

            {nav === 'wiki' && (
              <WikiPage
                kbs={kbs}
                initialSpaceId={jumpTarget?.wikiSpaceId}
                initialPageId={jumpTarget?.wikiPageId}
                onLocationChange={setWikiLocation}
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
                currentUserId={currentUser?.user_id || ''}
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
                tab={toolboxTab}
                onTabChange={setToolboxTab}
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
          </KnowledgeUploadProvider>
        </main>
      </div>

      {/* Modals & Drawers */}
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
            currentUserId={currentUser?.user_id || ''}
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

      {/* Keyboard Shortcuts Cheat Sheet (⌘/) */}
      <Modal
        open={shortcutsOpen}
        onCancel={() => setShortcutsOpen(false)}
        width={560}
        title="快捷键与高效操作速查"
        footer={
          <div className="flex items-center justify-between text-xs text-[#8F959E]">
            <span>Windows / Linux 请将 ⌘ 替换为 Ctrl</span>
            <Button
              type="link"
              size="small"
              onClick={() => {
                setShortcutsOpen(false)
                setOnboardingOpen(true)
              }}
            >
              查看 4 步新手指引
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2 text-xs">
            {[
              { keys: '⌘ K', desc: '全局搜索对话、知识库、文档与设置' },
              { keys: '⌘ ,', desc: '打开企业系统管理后台' },
              { keys: '⌘ /', desc: '打开 / 关闭本快捷键速查' },
              { keys: 'Enter', desc: '发送消息（输入法选词不误发）' },
              { keys: 'Shift + Enter', desc: '在对话输入框中插入换行' },
              { keys: '@ 资料', desc: '引用指定部门知识库、文档或技能' },
              { keys: '/ 指令', desc: '快速呼出团队标准提示词指令' },
              { keys: '拖拽 / 粘贴', desc: '直接拖入 PDF/Excel 或粘贴截图提问' },
            ].map((item) => (
              <div
                key={item.keys}
                className="flex items-center justify-between gap-2.5 rounded-md border border-[#EFEFF2] bg-[#FAFAFB] px-3 py-2"
              >
                <span className="text-[#4E5969]">{item.desc}</span>
                <kbd className="shrink-0 rounded border border-[#E2E5EA] bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#1F2329] shadow-[0_1px_0_rgba(15,23,42,0.04)]">
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>

          <div className="border-t border-[#EFEFF2] pt-3">
            <div className="mb-2 text-xs font-medium text-[#646A73]">
              智能体运行与上下文控制指令（Web 与三端 IM 通用）
            </div>
            <div className="grid gap-2 sm:grid-cols-2 text-xs">
              {[
                { keys: '/compact', desc: '手动四段式压缩较早历史，腾出窗口' },
                { keys: '/uncompact', desc: '无损撤销最近一次压缩，恢复完整原文' },
                { keys: '/pin 规则', desc: '固定本会话长期规则（压缩永不丢失）' },
                { keys: '/max 20', desc: '单轮临时放宽自主最大执行步数' },
                { keys: '/ask · /plan · /confirm', desc: '切换纯问答只读、规划模式或写入前必确认' },
                { keys: 'Esc', desc: '随时中断正在流式执行的任务' },
              ].map((item) => (
                <div
                  key={item.keys}
                  className="flex items-center justify-between gap-2.5 rounded-md border border-[#EFEFF2] bg-[#FAFAFB] px-3 py-2"
                >
                  <span className="text-[#4E5969]">{item.desc}</span>
                  <kbd className="shrink-0 rounded border border-[#E2E5EA] bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#1F2329] shadow-[0_1px_0_rgba(15,23,42,0.04)]">
                    {item.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Global ⌘K Command Palette */}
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
                const docId = String(hit.meta?.doc_id || hit.id || '')
                const highlightQuery = String(hit.meta?.query || '')
                setJumpTarget(kbId ? { kbId, docId: docId || undefined, highlightQuery: highlightQuery || undefined } : null)
                setNav('knowledge')
              } else if (hit.kind === 'agent') {
                setJumpTarget({ agentId: hit.id })
                setNav('agents')
              } else if (hit.kind === 'wiki_page') {
                setJumpTarget({ wikiPageId: hit.id, wikiSpaceId: String(hit.meta?.space_id || '') })
                setNav('wiki')
              } else if (hit.kind === 'skill') {
                setToolboxTab('skills')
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
