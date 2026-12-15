import { Suspense, lazy, useEffect, useState } from 'react'
import {
  Activity,
  BookOpen,
  Box,
  Brain,
  CheckCircle2,
  Code2,
  Coins,
  Cpu,
  Database,
  Download,
  FileSearch,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  LogOut,
  Radio,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from 'lucide-react'
import {
  AgentItem,
  DepartmentItem,
  KBItem,
  ModelItem,
  apiJSON,
  downloadWithAuth,
  setAuthToken,
} from '../lib/api'
import { creditsToUsd, formatCredits, usdToCredits } from '../lib/credits'
import { BrandIcon, Switch, detectChannelBrand } from './ui'
import LanguageSwitcher from './LanguageSwitcher'
const ApiGatewayPanel = lazy(() => import('./ApiGatewayPanel'))
const AssetsPage = lazy(() => import('./AssetsPage'))
const BillingPage = lazy(() => import('./BillingPage'))
const CommandsMemoryPage = lazy(() => import('./CommandsMemoryPage'))
const EnterprisePage = lazy(() => import('./EnterprisePage'))
const ExecutiveDashboardPage = lazy(() => import('./ExecutiveDashboardPage'))
const ModelsPage = lazy(() => import('./ModelsPage'))
const ParserEngineSettingsPanel = lazy(() => import('./ParserEngineSettingsPanel'))
const SecurityCenterPage = lazy(() => import('./SecurityCenterPage'))
const StorageCenterPage = lazy(() => import('./StorageCenterPage'))
const SystemTelemetryPanel = lazy(() => import('./SystemTelemetryPanel'))
const TracesPage = lazy(() => import('./TracesPage'))
const WebSearchSettingsPanel = lazy(() => import('./WebSearchSettingsPanel'))

function SettingsPanelLoader() {
  return (
    <div className="flex min-h-[260px] items-center justify-center p-8 text-xs text-[#86909C]">
      <span className="inline-flex items-center gap-2 rounded-full border border-[#EAECEF] bg-white px-4 py-2 shadow-2xs">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#0D9468]" />
        正在按需加载设置面板...
      </span>
    </div>
  )
}

import {
  DEFAULT_WORKSPACE_PREFS,
  SettingsSectionId,
  WorkspaceModulePrefs,
} from '../lib/workspacePrefs'
import {
  BRAND_ACCENT_PRESETS,
  DEFAULT_WORKSPACE_BRANDING,
  WorkspaceBranding,
  resolveBrandAccentHex,
} from '../lib/brandPresets'
export { DEFAULT_WORKSPACE_PREFS }
export type { SettingsSectionId, WorkspaceModulePrefs }

interface Props {
  open: boolean
  section: SettingsSectionId
  onChangeSection: (s: SettingsSectionId) => void
  onClose: () => void
  workspacePrefs: WorkspaceModulePrefs
  onUpdateWorkspacePrefs: (next: WorkspaceModulePrefs) => void
  agents: AgentItem[]
  models: ModelItem[]
  kbs: KBItem[]
  departments: DepartmentItem[]
  health: {
    status: string
    version?: string
    storage_driver?: string
    object_storage?: string
    parser_driver?: string
    database?: string
  }
  currentUserRole?: string
  onReloadGlobal: () => void
  onOpenSessionInChat: (sessionId: string, agentId?: string) => void
  onOpenChangePassword?: () => void
  onSignedOut?: () => void
}

type MinRole = 'member' | 'dept_admin' | 'super_admin'

function roleLevel(role?: string): number {
  if (!role || role === 'super_admin') return 3
  if (role === 'dept_admin') return 2
  return 1
}

const SETTINGS_GROUPS: Array<{
  title: string
  items: Array<{ id: SettingsSectionId; label: string; icon: any; minRole?: MinRole }>
}> = [
  {
    title: '工作台与个人',
    items: [
      { id: 'general', label: '常规与模块显示', icon: Sliders, minRole: 'member' },
      { id: 'memory', label: '我的长期记忆', icon: Brain, minRole: 'member' },
      { id: 'credentials', label: '凭据保险库', icon: KeyRound, minRole: 'super_admin' },
    ],
  },
  {
    title: '企业治理',
    items: [
      { id: 'executive', label: '经营驾驶舱', icon: TrendingUp, minRole: 'dept_admin' },
      { id: 'org', label: '组织与三端账号', icon: Users, minRole: 'dept_admin' },
      { id: 'billing', label: '计费与企业积分', icon: Coins, minRole: 'dept_admin' },
      { id: 'security', label: '安全与权限策略', icon: ShieldCheck, minRole: 'dept_admin' },
      { id: 'traces_audit', label: '对话追踪与审计', icon: Activity, minRole: 'dept_admin' },
    ],
  },
  {
    title: '模型',
    items: [{ id: 'models', label: '模型管理', icon: Cpu, minRole: 'super_admin' }],
  },
  {
    title: '发布与集成',
    items: [
      { id: 'channels', label: 'IM 与网页嵌入', icon: Radio, minRole: 'dept_admin' },
      { id: 'api_gateway', label: 'API 集成 (OpenAI)', icon: Code2, minRole: 'super_admin' },
    ],
  },
  {
    title: '数据与扩展',
    items: [
      { id: 'vectorstore', label: '检索与图谱引擎', icon: Database, minRole: 'super_admin' },
      { id: 'parser', label: '解析引擎', icon: FileSearch, minRole: 'super_admin' },
      { id: 'storage', label: '存储引擎', icon: HardDrive, minRole: 'super_admin' },
      { id: 'sandbox', label: '沙箱配置', icon: Box, minRole: 'super_admin' },
      { id: 'web_search', label: '网络搜索', icon: Globe, minRole: 'super_admin' },
      { id: 'wiki_engine', label: 'Wiki 引擎', icon: BookOpen, minRole: 'super_admin' },
    ],
  },
  {
    title: '平台',
    items: [{ id: 'about', label: '版本与系统状态', icon: Info, minRole: 'member' }],
  },
]

export default function SettingsModal({
  open,
  section,
  onChangeSection,
  onClose,
  workspacePrefs,
  onUpdateWorkspacePrefs,
  agents,
  models,
  kbs,
  departments,
  health,
  currentUserRole,
  onReloadGlobal,
  onOpenSessionInChat,
  onOpenChangePassword,
  onSignedOut,
}: Props) {
  const userLvl = roleLevel(currentUserRole)
  const visibleGroups = SETTINGS_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((it) => userLvl >= roleLevel(it.minRole || 'member')),
  })).filter((g) => g.items.length > 0)
  const allowedSectionIds = new Set(visibleGroups.flatMap((g) => g.items.map((it) => it.id)))
  const [toast, setToast] = useState('')
  const [traceAuditTab, setTraceAuditTab] = useState<'traces' | 'audit'>('traces')

  // Default Built-in Engine States
  const [modulesCfg, setModulesCfg] = useState<Record<string, any>>({})
  const [graphPlugins, setGraphPlugins] = useState<any>({
    default_mode: 'llm',
    graphrag_auto_fuse: true,
    max_hops: 2,
  })
  const [wikiPlugins, setWikiPlugins] = useState<any>({
    provider: 'builtin',
    default_granularity: 'standard',
    auto_mermaid: true,
  })
  const [driversInfo, setDriversInfo] = useState<Record<string, any>>({})
  const [diagInfo, setDiagInfo] = useState<any>(null)
  const [meSummary, setMeSummary] = useState<{
    display_name: string
    department_name: string
    role: string
    monthly_budget_usd: number
    used_budget_usd: number
    budget_pct: number
    queries_30d: number
    tokens_30d: number
    credits_30d: number
    sessions_count: number
    memories_count: number
    active_shares_count: number
    bound_channels: Record<string, boolean>
  } | null>(null)
  const [quotaReqOpen, setQuotaReqOpen] = useState(false)
  const [quotaAddCredits, setQuotaAddCredits] = useState(20000)
  const [quotaReason, setQuotaReason] = useState('')
  const [quotaSubmitting, setQuotaSubmitting] = useState(false)
  const [myQuotaReqs, setMyQuotaReqs] = useState<
    Array<{ id: string; status: string; requested_add_usd?: number; reason?: string; output?: string; created_at: string }>
  >([])
  const [allowSelfRegister, setAllowSelfRegister] = useState<boolean>(true)
  const [savingAuthCfg, setSavingAuthCfg] = useState(false)

  const loadMyQuotaReqs = () => {
    apiJSON<{ items: Array<{ id: string; status: string; requested_add_usd?: number; reason?: string; output?: string; created_at: string }> }>('/api/v1/me/quota-requests')
      .then((res) => setMyQuotaReqs(res.items || []))
      .catch(() => {})
  }

  useEffect(() => {
    if (open && section === 'general') {
      loadMyQuotaReqs()
      apiJSON<{ allow_registration?: boolean }>('/api/v1/auth/config')
        .then((cfg) => {
          if (typeof cfg.allow_registration === 'boolean') setAllowSelfRegister(cfg.allow_registration)
        })
        .catch(() => {})
    }
  }, [open, section])

  const toggleSelfRegistration = async (next: boolean) => {
    setSavingAuthCfg(true)
    try {
      await apiJSON('/api/v1/auth/config', {
        method: 'PUT',
        body: JSON.stringify({ allow_registration: next }),
      })
      setAllowSelfRegister(next)
      notify(next ? '已开启登录页新成员自助注册' : '已关闭自助注册，仅限管理员在组织架构中开通账号')
    } catch (e: any) {
      notify('更新注册策略失败：' + (e?.message || e))
    } finally {
      setSavingAuthCfg(false)
    }
  }

  const submitQuotaRequest = async () => {
    if (!quotaReason.trim() || quotaReason.trim().length < 2) {
      notify('请填写至少 2 字的临时提额理由')
      return
    }
    setQuotaSubmitting(true)
    try {
      const credits = Number(quotaAddCredits) || 20000
      await apiJSON('/api/v1/me/quota-request', {
        method: 'POST',
        body: JSON.stringify({
          add_usd: creditsToUsd(credits),
          add_credits: credits,
          reason: quotaReason.trim(),
        }),
      })
      notify(`已提交 +${formatCredits(credits, { withUnit: true })} 临时提额申请，管理员批准后自动生效`)
      setQuotaReqOpen(false)
      setQuotaReason('')
      loadMyQuotaReqs()
    } catch (e: any) {
      notify('提交失败：' + (e?.message || '未知错误'))
    } finally {
      setQuotaSubmitting(false)
    }
  }
  const [backupCheck, setBackupCheck] = useState<{
    source_version: string
    exported_at: string
    zero_secret_ok: boolean
    total_items: number
    to_create: number
    existing_skip: number
    resources: Array<{ key: string; label: string; total: number; to_create: number; existing: number }>
  } | null>(null)
  const [validatingBackup, setValidatingBackup] = useState(false)
  const [backupRawJson, setBackupRawJson] = useState('')
  const [importingBackup, setImportingBackup] = useState(false)

  // Default Engine Config States
  const [sandboxEnabled, setSandboxEnabled] = useState(true)
  const [sandboxImage, setSandboxImage] = useState('corpdock/sandbox:latest')
  const [sandboxCpu, setSandboxCpu] = useState(0.5)
  const [sandboxMemMB, setSandboxMemMB] = useState(512)
  const [sandboxIdleMins, setSandboxIdleMins] = useState(15)
  const [showRuntimes, setShowRuntimes] = useState(false)
  const [announcement, setAnnouncement] = useState({
    enabled: false,
    message: '',
    level: 'info' as 'info' | 'success' | 'warning',
    link_label: '',
    link_target: '',
  })
  const [savingAnn, setSavingAnn] = useState(false)
  const [brandingDraft, setBrandingDraft] = useState<WorkspaceBranding>(DEFAULT_WORKSPACE_BRANDING)
  const [savingBrand, setSavingBrand] = useState(false)

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  async function loadPluggableStates() {
    try {
      const [mRes, gRes, wRes, dRes, diagRes, annRes, brRes] = await Promise.all([
        apiJSON<{ modules: Record<string, any> }>('/api/v1/system/modules').catch(() => ({ modules: {} })),
        apiJSON<any>('/api/v1/graph/plugins').catch(() => ({})),
        apiJSON<any>('/api/v1/wiki/plugins').catch(() => ({})),
        apiJSON<{ drivers: Record<string, any> }>('/api/v1/system/drivers').catch(() => ({ drivers: {} })),
        userLvl >= 2
          ? apiJSON<any>('/api/v1/system/diagnostics').catch(() => null)
          : Promise.resolve(null),
        apiJSON<any>('/api/v1/workspace/announcement').catch(() => null),
        apiJSON<WorkspaceBranding>('/api/v1/workspace/branding').catch(() => null),
      ])
      if (brRes) setBrandingDraft({ ...DEFAULT_WORKSPACE_BRANDING, ...brRes })
      if (annRes) {
        setAnnouncement({
          enabled: !!annRes.enabled,
          message: annRes.message || '',
          level: annRes.level || 'info',
          link_label: annRes.link_label || '',
          link_target: annRes.link_target || '',
        })
      }
      const mods: Record<string, any> = mRes.modules || {}
      setModulesCfg(mods)
      if (mods.sandbox_runtime) {
        if (typeof mods.sandbox_runtime.enabled === 'boolean') setSandboxEnabled(mods.sandbox_runtime.enabled)
        if (mods.sandbox_runtime.image) setSandboxImage(mods.sandbox_runtime.image)
        if (typeof mods.sandbox_runtime.cpu_limit === 'number') setSandboxCpu(mods.sandbox_runtime.cpu_limit)
        if (typeof mods.sandbox_runtime.memory_mb === 'number') setSandboxMemMB(mods.sandbox_runtime.memory_mb)
        if (typeof mods.sandbox_runtime.idle_minutes === 'number') setSandboxIdleMins(mods.sandbox_runtime.idle_minutes)
      }
      setGraphPlugins({
        default_mode: 'llm',
        graphrag_auto_fuse: true,
        max_hops: 2,
        ...(gRes || {}),
      })
      setWikiPlugins({
        provider: 'builtin',
        default_granularity: 'standard',
        auto_mermaid: true,
        ...(wRes || {}),
      })
      setDriversInfo(dRes.drivers || {})
      setDiagInfo(diagRes)
    } catch {}
  }

  useEffect(() => {
    if (open) {
      if (!allowedSectionIds.has(section)) {
        onChangeSection('general')
      }
      loadPluggableStates()
      apiJSON<any>('/api/v1/me/summary')
        .then((res) => {
          if (res && res.user_id) setMeSummary(res)
        })
        .catch(() => {})
    }
  }, [open, currentUserRole])

  if (!open) return null

  async function saveDefaultGraphConfig() {
    await apiJSON('/api/v1/graph/plugins', {
      method: 'PUT',
      body: JSON.stringify({
        ...graphPlugins,
        default_mode: graphPlugins.default_mode || 'llm',
        graphrag_auto_fuse: !!graphPlugins.graphrag_auto_fuse,
        max_hops: Number(graphPlugins.max_hops) || 2,
      }),
    })
    notify('PostgreSQL 17 检索与 多跳关联推理 默认配置已保存')
    loadPluggableStates()
  }

  async function saveDefaultSandboxConfig() {
    const next = {
      ...modulesCfg,
      sandbox_runtime: {
        ...(modulesCfg.sandbox_runtime || {}),
        active: 'docker',
        enabled: sandboxEnabled,
        image: sandboxImage.trim() || 'corpdock/sandbox:latest',
        cpu_limit: Number(sandboxCpu) || 0.5,
        memory_mb: Number(sandboxMemMB) || 512,
        idle_minutes: Number(sandboxIdleMins) || 15,
        options: ['docker'],
      },
    }
    await apiJSON('/api/v1/system/modules', { method: 'PUT', body: JSON.stringify(next) })
    setModulesCfg(next)
    notify('Docker 断网沙箱默认配置已保存')
  }

  async function saveDefaultWikiConfig() {
    const next = {
      ...wikiPlugins,
      provider: 'builtin',
      deepwiki_external_enabled: false,
      default_granularity: wikiPlugins.default_granularity || 'standard',
      auto_mermaid: wikiPlugins.auto_mermaid !== false,
    }
    await apiJSON('/api/v1/wiki/plugins', { method: 'PUT', body: JSON.stringify(next) })
    setWikiPlugins(next)
    notify('CorpDock 双源 Wiki 默认配置已保存')
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="relative flex h-[92vh] w-[96vw] max-w-[1380px] flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl sm:h-[90vh] sm:w-[95vw] md:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        {toast && (
          <div className="fixed right-8 bottom-8 z-[60] inline-flex items-center gap-1.5 rounded-xl bg-[#1D2129] px-4 py-2.5 text-xs text-white shadow-lg">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            {toast}
          </div>
        )}

        {/* Mobile Horizontal Scrollable Settings Strip (< 768px) */}
        <div className="flex shrink-0 flex-col border-b border-[#EAECEF] bg-[#FAFAFA] md:hidden">
          <div className="flex h-11 items-center justify-between px-4">
            <span className="flex items-center gap-2 text-xs font-semibold text-[#1D2129]">
              <Settings className="h-3.5 w-3.5 text-[#0D9468]" />
              系统设置
            </span>
            <button
              type="button"
              aria-label="关闭设置"
              onClick={onClose}
              className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex gap-1.5 overflow-x-auto px-3 pb-2.5">
            {visibleGroups.flatMap((g) => g.items).map((it) => {
              const Icon = it.icon
              const active = section === it.id
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => onChangeSection(it.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                      : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {it.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Left Settings Navigation (Clean Grouped Sidebar on >= 768px) */}
        <aside className="hidden w-[224px] shrink-0 flex-col border-r border-[#EAECEF] bg-[#FAFAFA] md:flex">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#EFEFEF] px-5">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Settings className="h-4 w-4 text-[#0D9468]" />
              设置
            </span>
            <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#0B7A56]">⌘,</span>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3.5">
            {visibleGroups.map((grp) => (
              <div key={grp.title}>
                <div className="mb-1 px-2.5 text-[11px] font-medium text-[#86909C]">{grp.title}</div>
                <div className="space-y-0.5">
                  {grp.items.map((it) => {
                    const Icon = it.icon
                    const active = section === it.id
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          onChangeSection(it.id)
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                          active
                            ? 'bg-[#EEF7F3] font-semibold text-[#0B7A56]'
                            : 'text-[#4E5969] hover:bg-[#EFEFEF]/70 hover:text-[#1D2129]'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#0D9468]' : 'text-[#86909C]'}`} />
                        <span className="truncate">{it.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        {/* Right Settings Content Pane */}
        <div className="flex min-w-0 flex-1 flex-col bg-white">
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="absolute top-3.5 right-4 z-10 hidden rounded-lg p-1.5 text-[#86909C] transition hover:bg-[#F2F3F5] hover:text-[#1D2129] md:inline-flex"
            title="关闭设置 (ESC)"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <Suspense fallback={<SettingsPanelLoader />}>
            {/* 1. GENERAL & WORKSPACE MODULE VISIBILITY TOGGLES */}
            {section === 'general' && (
              <div className="w-full space-y-6 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#18181B]">常规与工作台显示</h2>
                  <p className="mt-1 text-xs text-[#71717A]">
                    查看个人 AI 月度额度与绑定状态，按需开启或隐藏左侧导航入口。
                  </p>
                </div>

                {/* Personal AI Self-Service Usage & Monthly Quota Card (visible to all roles) */}
                {meSummary && (
                  <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#18181B]">
                          <span>我的 AI 工作简报与月度额度</span>
                          <span className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] shadow-2xs">
                            {meSummary.department_name || '总公司（全员）'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#52525B]">
                          近 30 天共提问 <strong>{meSummary.queries_30d}</strong> 次 · 历史会话 {meSummary.sessions_count} 组 · 长期记忆 {meSummary.memories_count} 条 · 生效外链 {meSummary.active_shares_count} 条
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {onOpenChangePassword && (
                          <button
                            type="button"
                            onClick={onOpenChangePassword}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                          >
                            <KeyRound className="h-3 w-3" />
                            修改密码
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiJSON('/api/v1/auth/revoke-my-sessions', { method: 'POST' })
                              setAuthToken('')
                              notify('已安全退出全部设备的登录态')
                              onSignedOut?.()
                            } catch (e: any) {
                              notify('退出设备失败：' + (e?.message || e))
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"
                          title="立即作废当前账号在所有浏览器和终端的已登录令牌"
                        >
                          <LogOut className="h-3 w-3" />
                          退出所有设备
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeSection('memory')}
                          className="rounded-lg border border-[#C5E6D8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                        >
                          管理我的记忆 →
                        </button>
                      </div>
                    </div>
                    <div className="mt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-[#4E5969]">本月个人 AI 额度使用进度</span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#18181B]">
                            {formatCredits(usdToCredits(meSummary.used_budget_usd))} / {formatCredits(usdToCredits(meSummary.monthly_budget_usd))} 积分（{meSummary.budget_pct}%）
                          </span>
                          <button
                            type="button"
                            onClick={() => setQuotaReqOpen((v) => !v)}
                            className="rounded-md border border-[#0D9468]/35 bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] transition hover:bg-[#EEF7F3]"
                          >
                            {quotaReqOpen ? '收起申请' : '+ 申请临时提额'}
                          </button>
                        </div>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-white">
                        <div
                          className={`h-full rounded-full transition-all ${
                            meSummary.budget_pct >= 80 ? 'bg-amber-500' : 'bg-[#0D9468]'
                          }`}
                          style={{ width: `${Math.max(meSummary.budget_pct, 2)}%` }}
                        />
                      </div>
                      {quotaReqOpen && (
                        <div className="mt-2.5 space-y-2 rounded-lg border border-[#C5E6D8] bg-white p-3 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-[#4E5969]">申请增加积分：</span>
                            {[10000, 20000, 50000, 100000].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => setQuotaAddCredits(amt)}
                                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                                  quotaAddCredits === amt
                                    ? 'bg-[#0D9468] text-white'
                                    : 'border border-black/[0.08] bg-[#F8F9FA] text-[#3F3F46] hover:border-[#0D9468]/50'
                                }`}
                              >
                                +{formatCredits(amt)}
                              </button>
                            ))}
                            <input
                              id="me-quota-add-credits"
                              name="quota_add_credits"
                              aria-label="自定义提额积分"
                              type="number"
                              min={1000}
                              max={500000}
                              step={1000}
                              value={quotaAddCredits}
                              onChange={(e) => setQuotaAddCredits(Number(e.target.value) || 1000)}
                              className="h-6 w-24 rounded border border-black/[0.1] px-1.5 font-mono text-[11px] text-[#18181B]"
                            />
                            <span className="text-[10.5px] text-[#71717A]">积分</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              id="me-quota-reason"
                              name="quota_reason"
                              aria-label="临时提额理由"
                              value={quotaReason}
                              onChange={(e) => setQuotaReason(e.target.value)}
                              placeholder="填写申请理由（如：本周大客户标书分析与文档整理冲刺）"
                              className="h-8 flex-1 rounded-lg border border-black/[0.1] px-2.5 text-[11.5px] text-[#18181B] outline-none focus:border-[#0D9468]"
                            />
                            <button
                              type="button"
                              disabled={quotaSubmitting}
                              onClick={submitQuotaRequest}
                              className="h-8 shrink-0 rounded-lg bg-[#0D9468] px-3 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                            >
                              {quotaSubmitting ? '提交中...' : '提交审批'}
                            </button>
                          </div>
                        </div>
                      )}
                      {myQuotaReqs.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                          <span className="text-[#71717A]">最近提额申请：</span>
                          {myQuotaReqs.slice(0, 2).map((qr) => (
                            <span
                              key={qr.id}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                                qr.status === 'approved'
                                  ? 'bg-emerald-100/80 text-emerald-800'
                                  : qr.status === 'rejected'
                                  ? 'bg-rose-100/80 text-rose-700'
                                  : 'bg-amber-100/80 text-amber-800'
                              }`}
                            >
                              +{qr.requested_add_usd != null ? formatCredits(usdToCredits(qr.requested_add_usd), { withUnit: true }) : '?'} ·{' '}
                              {qr.status === 'approved' ? '已批准生效' : qr.status === 'rejected' ? '已驳回' : '待管理员审批'}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-[#71717A]">三端办公群绑定：</span>
                      {[
                        { id: 'feishu', label: '飞书' },
                        { id: 'dingtalk', label: '钉钉' },
                        { id: 'wecom', label: '企业微信' },
                      ].map((ch) => {
                        const ok = !!meSummary.bound_channels?.[ch.id]
                        return (
                          <span
                            key={ch.id}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
                              ok
                                ? 'border-emerald-200/80 bg-emerald-50 text-emerald-800'
                                : 'border-black/[0.06] bg-white/90 text-[#86909C]'
                            }`}
                          >
                            <BrandIcon brand={detectChannelBrand(ch.id)} size={12} />
                            {ch.label} {ok ? '✓ 已绑定' : '未绑定'}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Enterprise Auth & Self-Registration Policy (Super Admin) */}
                {(!currentUserRole || currentUserRole === 'super_admin') && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] bg-white p-4 text-xs">
                    <div>
                      <div className="flex items-center gap-2 font-semibold text-[#18181B]">
                        <ShieldCheck className="h-4 w-4 text-[#0D9468]" />
                        <span>登录页自助注册与密码安全策略</span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#71717A]">
                        强制密码规范：8–32 位且同时包含字母和数字，连续输错 5 次自动锁定 5 分钟。关闭自助注册后仅管理员可在「组织与三端账号」开通新成员。
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-[11px] font-medium text-[#52525B]">
                        {allowSelfRegister ? '允许自助注册' : '仅管理员开通'}
                      </span>
                      <Switch
                        checked={allowSelfRegister}
                        disabled={savingAuthCfg}
                        onChange={(v) => toggleSelfRegistration(v)}
                        ariaLabel="允许新成员在登录页自助注册"
                      />
                    </div>
                  </div>
                )}

                {/* Enterprise Custom Brand Identity (Super Admin) */}
                {(!currentUserRole || currentUserRole === 'super_admin') && (
                  <div className="space-y-3 rounded-xl border border-black/[0.08] bg-white p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-2xs"
                          style={{ backgroundColor: resolveBrandAccentHex(brandingDraft.accent_preset) }}
                        >
                          {brandingDraft.company_short || 'C'}
                        </div>
                        <div>
                          <div className="font-semibold text-[#18181B]">企业专属品牌与外观定制</div>
                          <div className="text-[11px] text-[#71717A]">
                            定制自己公司的名称、Logo 简称、登录页欢迎语与品牌主题色（全员生效）
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBrandingDraft(DEFAULT_WORKSPACE_BRANDING)}
                        className="rounded-lg border border-black/[0.08] px-2.5 py-1 text-[11px] text-[#52525B] hover:bg-[#F4F5F7]"
                      >
                        恢复默认
                      </button>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-3">
                      <div>
                        <label htmlFor="brand-company-name" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                          企业工作台名称
                        </label>
                        <input
                          id="brand-company-name"
                          name="brand_company_name"
                          value={brandingDraft.company_name}
                          onChange={(e) => setBrandingDraft((p) => ({ ...p, company_name: e.target.value }))}
                          placeholder="如：星辰科技 AI 平台"
                          className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="brand-company-short" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                          图标简称（1~2 字）
                        </label>
                        <input
                          id="brand-company-short"
                          name="brand_company_short"
                          maxLength={2}
                          value={brandingDraft.company_short}
                          onChange={(e) => setBrandingDraft((p) => ({ ...p, company_short: e.target.value }))}
                          placeholder="C"
                          className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="brand-subtitle" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                          副标题 / 页签说明
                        </label>
                        <input
                          id="brand-subtitle"
                          name="brand_subtitle"
                          value={brandingDraft.subtitle}
                          onChange={(e) => setBrandingDraft((p) => ({ ...p, subtitle: e.target.value }))}
                          placeholder="企业 AI 办公工作台"
                          className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="brand-welcome-banner" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                        登录页欢迎语（可选）
                      </label>
                      <input
                        id="brand-welcome-banner"
                        name="brand_welcome_banner"
                        value={brandingDraft.welcome_banner}
                        onChange={(e) => setBrandingDraft((p) => ({ ...p, welcome_banner: e.target.value }))}
                        placeholder="如：欢迎使用星辰科技内部 AI 助手，请使用公司企微/飞书邮箱登录"
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[#4E5969]">品牌主题色：</span>
                        {BRAND_ACCENT_PRESETS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() =>
                              setBrandingDraft((prev) => ({ ...prev, accent_preset: p.id, accent_hex: p.hex }))
                            }
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                              brandingDraft.accent_preset === p.id
                                ? 'border-[#18181B] bg-[#F4F5F7] text-[#18181B]'
                                : 'border-[#E5E7EB] bg-white text-[#52525B] hover:bg-[#FAFAFA]'
                            }`}
                          >
                            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.hex }} />
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={savingBrand}
                        onClick={async () => {
                          setSavingBrand(true)
                          try {
                            const saved = await apiJSON<WorkspaceBranding>('/api/v1/workspace/branding', {
                              method: 'PUT',
                              body: JSON.stringify(brandingDraft),
                            })
                            setBrandingDraft(saved)
                            notify(`已保存企业品牌「${saved.company_name}」，全员页面即时生效`)
                            onReloadGlobal()
                          } catch (e: any) {
                            notify('保存品牌失败：' + (e?.message || '仅超管可修改'))
                          } finally {
                            setSavingBrand(false)
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                      >
                        <Save className="h-3 w-3" />
                        {savingBrand ? '保存中...' : '保存品牌设置'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Interface Language Selector (zh-CN / en / ja) */}
                <div className="rounded-xl border border-black/[0.08] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#18181B]">界面语言</div>
                      <div className="mt-0.5 text-[11px] text-[#71717A]">
                        切换工作台显示语言（实时生效，不影响历史对话与知识库文档原文）
                      </div>
                    </div>
                    <LanguageSwitcher variant="segmented" />
                  </div>
                </div>

                {/* Default Landing View */}
                <div className="rounded-xl border border-black/[0.08] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#18181B]">默认首页</div>
                      <div className="mt-0.5 text-[11px] text-[#71717A]">
                        打开企坞时默认进入的页面
                      </div>
                    </div>
                    <div className="inline-flex rounded-lg border border-black/[0.08] bg-[#F8F9FA] p-0.5 text-xs">
                      {[
                        { id: 'chat', label: '新对话（推荐）' },
                        { id: 'portal', label: '应用广场' },
                        { id: 'knowledge', label: '知识库' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          onClick={() => {
                            onUpdateWorkspacePrefs({ ...workspacePrefs, defaultHome: opt.id as any })
                            notify(`已将默认首页设为「${opt.label}」`)
                          }}
                          className={`rounded-md px-3 py-1 font-medium transition ${
                            workspacePrefs.defaultHome === opt.id
                              ? 'bg-white text-[#0B7A56] shadow-2xs'
                              : 'text-[#52525B]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Pluggable Sidebar Module Switches */}
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-[#18181B]">侧边栏入口显示</div>
                  {[
                    { key: 'showPortal', label: '应用广场', desc: '展示团队常用助手、精选技能与快捷模板' },
                    { key: 'showWiki', label: '团队文档', desc: '团队知识沉淀与项目协作文档' },
                    { key: 'showArtifacts', label: '文件', desc: '集中查看、预览和下载助手生成的表格、文档与图片' },
                    { key: 'showAutomations', label: '定时任务', desc: '自动定时汇总报表并推送至办公群' },
                    { key: 'showToolbox', label: '工具箱', desc: '管理业务技能、外部系统连接与快捷指令' },
                  ].map((m) => {
                    const checked = !!(workspacePrefs as any)[m.key]
                    return (
                      <div
                        key={m.key}
                        className="flex items-center justify-between gap-4 rounded-xl border border-[#EAECEF] bg-white px-4 py-3.5 transition hover:border-[#0D9468]/40 hover:bg-[#FAFAFA]"
                      >
                        <div>
                          <div className="text-xs font-semibold text-[#1D2129]">{m.label}</div>
                          <div className="mt-0.5 text-[11px] text-[#86909C]">{m.desc}</div>
                        </div>
                        <Switch
                          id={`settings-mod-${m.key}`}
                          ariaLabel={`切换左侧栏 ${m.label} 显示`}
                          checked={checked}
                          onChange={(next) => {
                            onUpdateWorkspacePrefs({ ...workspacePrefs, [m.key]: next })
                            notify(`${m.label} 已${next ? '显示在' : '隐藏于'}左侧日常栏`)
                          }}
                        />
                      </div>
                    )
                  })}
                </div>

                {/* Enterprise Workspace Announcement Banner Editor (Admin Only) */}
                {userLvl >= 2 && (
                  <div className="space-y-3 rounded-xl border border-black/[0.08] bg-white p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#18181B]">全员工作台顶部公告条</div>
                        <div className="mt-0.5 text-[11px] text-[#71717A]">
                          发布制度变更、新助手上线或行政通知，全公司员工登录工作台即刻可见。
                        </div>
                      </div>
                      <div className="inline-flex items-center gap-2 font-medium text-[#27272A]">
                        <span className={announcement.enabled ? 'text-[#0B7A56]' : 'text-[#86909C]'}>
                          {announcement.enabled ? '已开启' : '未开启'}
                        </span>
                        <Switch
                          id="settings-ann-enabled"
                          ariaLabel="全员工作台顶部公告条开关"
                          size="sm"
                          checked={announcement.enabled}
                          onChange={(next) => setAnnouncement((p) => ({ ...p, enabled: next }))}
                        />
                      </div>
                    </div>
                    <input
                      id="settings-ann-message"
                      name="settings_ann_message"
                      aria-label="全员公告正文"
                      value={announcement.message}
                      onChange={(e) => setAnnouncement((p) => ({ ...p, message: e.target.value }))}
                      placeholder="例如：2026 年新版差旅报销标准已更新，点击右侧按钮直接查阅制度原文。"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                    />
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <select
                        id="settings-ann-level"
                        name="settings_ann_level"
                        aria-label="公告样式级别"
                        value={announcement.level}
                        onChange={(e) => setAnnouncement((p) => ({ ...p, level: e.target.value as any }))}
                        className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                      >
                        <option value="info">常规通知（淡灰）</option>
                        <option value="success">新功能上线（企坞绿）</option>
                        <option value="warning">重要提醒（琥珀橙）</option>
                      </select>
                      <input
                        id="settings-ann-link-label"
                        name="settings_ann_link_label"
                        aria-label="跳转按钮文案"
                        value={announcement.link_label}
                        onChange={(e) => setAnnouncement((p) => ({ ...p, link_label: e.target.value }))}
                        placeholder="按钮文案（如：去查看）"
                        className="h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                      />
                      <select
                        id="settings-ann-link-target"
                        name="settings_ann_link_target"
                        aria-label="公告跳转目标页"
                        value={announcement.link_target}
                        onChange={(e) => setAnnouncement((p) => ({ ...p, link_target: e.target.value }))}
                        className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                      >
                        <option value="">不带跳转按钮</option>
                        <option value="portal">跳转到：应用广场</option>
                        <option value="knowledge">跳转到：知识库</option>
                        <option value="wiki">跳转到：团队文档</option>
                        <option value="agents">跳转到：助手管理</option>
                      </select>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingAnn}
                        onClick={async () => {
                          setSavingAnn(true)
                          try {
                            await apiJSON('/api/v1/workspace/announcement', {
                              method: 'PUT',
                              body: JSON.stringify(announcement),
                            })
                            onReloadGlobal()
                            notify(announcement.enabled ? '全员工作台公告已发布' : '已保存公告配置（未开启展示）')
                          } catch (e: any) {
                            notify('保存公告失败：' + (e?.message || '请稍后重试'))
                          } finally {
                            setSavingAnn(false)
                          }
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingAnn ? '保存中...' : '保存公告设置'}
                      </button>
                    </div>
                  </div>
                )}

                {/* On-Demand Starter Template Restore (Super Admin Only · Never Auto-Resurrects on Restart) */}
                {(!currentUserRole || currentUserRole === 'super_admin') && (
                <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#0B7A56]">按需恢复企业示例模板</div>
                      <div className="mt-0.5 text-[11px] text-[#4E5969]">
                        手动删除的智能体/自动化在重启后绝不会自动复活；若需重新体验默认示例，可在此按需恢复（不会覆盖已有配置）。
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiJSON<{ message?: string }>('/api/v1/system/seed-demo', { method: 'POST' })
                          onReloadGlobal()
                          notify(res.message || '已按需恢复企业示例模板')
                        } catch (e: any) {
                          notify('恢复失败：' + (e?.message || e))
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white shadow-xs transition hover:bg-[#0B7A56]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      恢复示例智能体模板
                    </button>
                  </div>
                </div>
                )}
              </div>
            )}

            {/* 2. PERSONAL MEMORY & CREDENTIALS */}
            {section === 'memory' && <CommandsMemoryPage kbs={kbs} initialTab="memories" hideTabs />}
            {section === 'credentials' && (
              <AssetsPage section="credentials" agents={agents} onReloadGlobal={onReloadGlobal} />
            )}

            {/* 3. ENTERPRISE GOVERNANCE */}
            {section === 'executive' && (
              <ExecutiveDashboardPage
                kbs={kbs}
                modelsCount={models.length}
                onJumpSection={(sec) => onChangeSection(sec as SettingsSectionId)}
              />
            )}
            {section === 'org' && (
              <EnterprisePage section="org" agents={agents} models={models} departments={departments} onReloadGlobal={onReloadGlobal} />
            )}
            {section === 'billing' && <BillingPage />}
            {section === 'security' && <SecurityCenterPage />}
            {section === 'traces_audit' && (
              <div className="flex h-full flex-col">
                <div className="flex items-center gap-2 border-b border-[#E5E7EB] px-6 py-3">
                  <button
                    onClick={() => setTraceAuditTab('traces')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                      traceAuditTab === 'traces' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#4E5969] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    对话记录与调用明细
                  </button>
                  <button
                    onClick={() => setTraceAuditTab('audit')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                      traceAuditTab === 'audit' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#4E5969] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    企业安全审计日志
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {traceAuditTab === 'traces' ? (
                    <TracesPage
                      agents={agents}
                      onOpenSessionInChat={(sid, aid) => {
                        onClose()
                        onOpenSessionInChat(sid, aid)
                      }}
                    />
                  ) : (
                    <EnterprisePage section="audit" agents={agents} models={models} departments={departments} onReloadGlobal={onReloadGlobal} />
                  )}
                </div>
              </div>
            )}

            {/* 4. MODELS & CHANNELS */}
            {section === 'models' && (
              <ModelsPage models={models} departments={departments} onReloadGlobal={onReloadGlobal} />
            )}
            {section === 'channels' && (
              <EnterprisePage section="channels" agents={agents} models={models} departments={departments} onReloadGlobal={onReloadGlobal} />
            )}
            {section === 'api_gateway' && <ApiGatewayPanel agents={agents} />}

            {/* 5A. DEFAULT VECTOR / RETRIEVAL & GRAPH ENGINE (PostgreSQL 17 Built-in) */}
            {section === 'vectorstore' && (
              <div className="w-full space-y-5 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">检索、向量与图谱引擎</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    默认内置 <strong>PostgreSQL 17</strong>（语义向量 + 中文关键词混合检索 + 多跳关联图谱），天然实现部门级权限硬隔离与单机低内存稳定运行。
                  </p>
                </div>

                {/* Active Default PG17 Card */}
                <div className="flex items-start justify-between gap-3 rounded-xl border border-[#0D9468]/30 bg-[#EEF7F3]/45 p-4">
                  <div className="flex items-start gap-3">
                    <BrandIcon brand="postgresql" size={40} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#1D2129]">PostgreSQL 17</span>
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          DEFAULT
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          {health.database === 'ok' ? '已连接' : '检测中'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#4E5969]">
                        语义向量 + 中文关键词混合检索 + 15 类企业实体图谱 + 多跳关联推理
                      </div>
                    </div>
                  </div>
                </div>

                {/* Default Retrieval & 知识图谱 Parameters */}
                <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-5">
                  <div className="text-xs font-semibold text-[#1D2129]">默认检索与图谱参数配置</div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="settings-graph-mode" className="mb-1 block text-[11px] font-medium text-[#4E5969]">知识图谱默认抽取模式</label>
                      <select
                        id="settings-graph-mode"
                        name="settings_graph_mode"
                        value={graphPlugins.default_mode || 'llm'}
                        onChange={(e) => setGraphPlugins({ ...graphPlugins, default_mode: e.target.value })}
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value="llm">LLM 15 类企业实体深度抽取（推荐）</option>
                        <option value="rule">轻量离线规则抽取（零 Token 消耗）</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="settings-graph-hops" className="mb-1 block text-[11px] font-medium text-[#4E5969]">知识图谱 多跳推理深度</label>
                      <select
                        id="settings-graph-hops"
                        name="settings_graph_hops"
                        value={Number(graphPlugins.max_hops) || 2}
                        onChange={(e) => setGraphPlugins({ ...graphPlugins, max_hops: Number(e.target.value) })}
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value={1}>1-Hop（直接关联实体）</option>
                        <option value={2}>2-Hop（跨实体两跳推理 · 推荐）</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3">
                    <div>
                      <div className="text-xs font-medium text-[#1D2129]">混合检索自动融合 知识图谱 图谱召回</div>
                      <div className="mt-0.5 text-[11px] text-[#86909C]">
                        开启后，知识库混合搜索将自动把 PG17 递归图谱召回结果与向量/关键词 RRF 融合排序
                      </div>
                    </div>
                    <Switch
                      id="settings-graphrag-auto-fuse"
                      ariaLabel="混合检索自动融合知识图谱召回"
                      checked={!!graphPlugins.graphrag_auto_fuse}
                      onChange={(next) => setGraphPlugins({ ...graphPlugins, graphrag_auto_fuse: next })}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={saveDefaultGraphConfig}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存默认配置
                  </button>
                </div>
              </div>
            )}

            {/* 5B. PARSER ENGINES MATRIX (Screenshot 2: 8-Engine Cards + Slide-over Config Drawer) */}
            {section === 'parser' && <ParserEngineSettingsPanel />}

            {/* 5C. DEFAULT OBJECT STORAGE ENGINE (Direct RustFS / S3 Configuration & Browser) */}
            {section === 'storage' && <StorageCenterPage />}

            {/* 5D-WEB. PLUGGABLE WEB SEARCH ENGINES (DuckDuckGo / Bocha / Tavily / Brave / SearXNG) */}
            {section === 'web_search' && <WebSearchSettingsPanel />}

            {/* 5D. DEFAULT SANDBOX CONFIG (Docker + Offline Semble Built-in) */}
            {section === 'sandbox' && (
              <div className="w-full space-y-5 p-7">
                <div className="flex items-center justify-between gap-3 pr-10">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2129]">沙箱配置</h2>
                    <p className="mt-1 text-xs text-[#86909C]">
                      默认内置断网 <strong>Docker 沙箱 + 离线 Semble</strong> 代码语义检索（大脑在外、沙盒在内、密钥零入箱）。
                    </p>
                  </div>
                  <button
                    onClick={() => setShowRuntimes((v) => !v)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <Box className="h-3.5 w-3.5" />
                    {showRuntimes ? '返回默认配置' : '查看实时活跃容器'}
                  </button>
                </div>

                {showRuntimes ? (
                  <AssetsPage section="runtimes" agents={agents} onReloadGlobal={onReloadGlobal} />
                ) : (
                  <>
                    <div className="flex items-start gap-3 rounded-xl border border-[#0D9468]/30 bg-[#EEF7F3]/45 p-4">
                      <BrandIcon brand="docker" size={40} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#1D2129]">Docker 断网沙箱 + 离线 Semble</span>
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            DEFAULT
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-[#4E5969]">
                          隔离策略：--network=none · 预装 Python 3.12 + pandas / openpyxl / python-docx / Semble 离线模型
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-5">
                      <div className="flex items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3">
                        <div>
                          <div className="text-xs font-semibold text-[#1D2129]">允许在隔离沙箱中执行技能与分析脚本</div>
                          <div className="mt-0.5 text-[11px] text-[#86909C]">
                            开启后智能体可在断网容器内运行 Python/Excel 报表脚本及离线 Semble 代码检索
                          </div>
                        </div>
                        <Switch
                          id="settings-sandbox-enabled"
                          ariaLabel="允许在隔离沙箱中执行技能与分析脚本"
                          checked={sandboxEnabled}
                          onChange={(next) => setSandboxEnabled(next)}
                        />
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor="settings-sandbox-image" className="mb-1 block text-[11px] font-medium text-[#4E5969]">默认沙箱镜像</label>
                          <input
                            id="settings-sandbox-image"
                            name="settings_sandbox_image"
                            value={sandboxImage}
                            onChange={(e) => setSandboxImage(e.target.value)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="settings-sandbox-idle" className="mb-1 block text-[11px] font-medium text-[#4E5969]">闲置自动回收（分钟）</label>
                          <input
                            id="settings-sandbox-idle"
                            name="settings_sandbox_idle"
                            type="number"
                            min={1}
                            value={sandboxIdleMins}
                            onChange={(e) => setSandboxIdleMins(Number(e.target.value) || 15)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="settings-sandbox-cpu" className="mb-1 block text-[11px] font-medium text-[#4E5969]">单容器 CPU 上限（核）</label>
                          <input
                            id="settings-sandbox-cpu"
                            name="settings_sandbox_cpu"
                            type="number"
                            step="0.5"
                            min={0.5}
                            value={sandboxCpu}
                            onChange={(e) => setSandboxCpu(Number(e.target.value) || 0.5)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="settings-sandbox-mem" className="mb-1 block text-[11px] font-medium text-[#4E5969]">单容器内存上限（MB）</label>
                          <input
                            id="settings-sandbox-mem"
                            name="settings_sandbox_mem"
                            type="number"
                            step={128}
                            min={256}
                            value={sandboxMemMB}
                            onChange={(e) => setSandboxMemMB(Number(e.target.value) || 512)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={saveDefaultSandboxConfig}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        保存默认配置
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 5E. DEFAULT WIKI ENGINE (CorpDock Built-in Dual-Source 团队文档) */}
            {section === 'wiki_engine' && (
              <div className="w-full space-y-5 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">团队文档 与代码 DeepWiki 引擎</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    默认内置 <strong>CorpDock 双源 Wiki 引擎</strong>，统一支撑企业知识库活文档与私有代码仓离线 Semble DeepWiki 合成。
                  </p>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-[#0D9468]/30 bg-[#EEF7F3]/45 p-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0B7A56]">
                    <BookOpen className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#1D2129]">CorpDock 双源 Wiki 引擎</span>
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        DEFAULT
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-[#4E5969]">
                      知识库 团队文档 + 私有代码仓离线 Semble DeepWiki + Mermaid 架构绘图 + [[双向链接]] + Lint 健康诊断
                    </div>
                  </div>
                </div>

                <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-5">
                  <div className="text-xs font-semibold text-[#1D2129]">默认 Wiki 合成参数</div>
                  <div>
                    <label htmlFor="settings-wiki-granularity" className="mb-1 block text-[11px] font-medium text-[#4E5969]">默认文档生成粒度</label>
                    <select
                      id="settings-wiki-granularity"
                      name="settings_wiki_granularity"
                      value={wikiPlugins.default_granularity || 'standard'}
                      onChange={(e) => setWikiPlugins({ ...wikiPlugins, default_granularity: e.target.value })}
                      className="h-8 w-full max-w-xs rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                    >
                      <option value="concise">精简概览（concise · 省 Token 快速总览）</option>
                      <option value="standard">标准详略（standard · 推荐）</option>
                      <option value="comprehensive">深度全面（comprehensive · 细粒度模块拆解）</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3">
                    <div>
                      <div className="text-xs font-medium text-[#1D2129]">自动生成 Mermaid 架构图与流程图</div>
                      <div className="mt-0.5 text-[11px] text-[#86909C]">
                        开启后合成知识库活文档与代码 DeepWiki 时自动插入可交互渲染的 Mermaid 图表
                      </div>
                    </div>
                    <Switch
                      id="settings-wiki-mermaid"
                      ariaLabel="自动生成 Mermaid 架构图与流程图"
                      checked={wikiPlugins.auto_mermaid !== false}
                      onChange={(next) => setWikiPlugins({ ...wikiPlugins, auto_mermaid: next })}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={saveDefaultWikiConfig}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存默认配置
                  </button>
                </div>
              </div>
            )}

            {/* 6. PLATFORM VERSION & HEALTH */}
            {section === 'about' && (
              <div className="w-full space-y-5 p-7">
                <div className="flex flex-wrap items-start justify-between gap-3 pr-10">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2129]">版本与平台运行状态</h2>
                    <p className="mt-1 text-xs text-[#86909C]">
                      CorpDock（企坞）面向 100 人以下中小企业的全链路可插拔企业 AI 办公工作台 · Apache-2.0 开源协议
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const lines = [
                        `CorpDock Version: v${health.version || '0.1.213'}`,
                        `Status: ${health.status || 'unknown'} | Storage: ${health.storage_driver || 'rustfs'} | Parser: ${health.parser_driver || 'docreader-grpc'}`,
                        diagInfo
                          ? `Go Runtime: ${diagInfo.go_version || '-'} | Goroutines: ${diagInfo.goroutines ?? '-'} | Heap: ${Number(diagInfo.heap_alloc_mb || 0).toFixed(2)} MiB | Auth: ${diagInfo.auth_mode || '-'}`
                          : 'Go Runtime: (diagnostics unavailable)',
                        diagInfo?.postgres
                          ? `PostgreSQL 17: size=${diagInfo.postgres.database_size || '-'} | indexes=${diagInfo.postgres.total_indexes ?? '-'} | HNSW=${diagInfo.postgres.hnsw_vector_idx ? 'ready' : 'pending'}`
                          : '',
                        `Active Drivers (${Object.keys(driversInfo || {}).length}): ${Object.entries(driversInfo || {}).map(([k, v]) => `${k}=${v}`).join('; ')}`,
                        `Readiness: ${diagInfo ? `${diagInfo.readiness_passed}/${diagInfo.readiness_total}` : '-'} (zero-secret diagnostic snapshot)`,
                      ].filter(Boolean)
                      navigator.clipboard?.writeText(lines.join('\n'))
                      notify('已复制零密钥排障诊断快照（可直接贴入 GitHub Issue）')
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    复制排障诊断快照
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-4 text-xs">
                    <div className="text-[#86909C]">当前版本</div>
                    <div className="mt-1 font-mono text-base font-bold text-[#18181B]">v{health.version || '0.1.213'}</div>
                    <div className="mt-1 text-[11px] text-[#71717A]">
                      企业私有部署 AI 办公工作台 · 飞书 / 钉钉 / 企微融合 · 部门权限隔离
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-4 text-xs">
                    <div className="text-[#86909C]">后端服务健康状态</div>
                    <div className="mt-1 flex items-center gap-2 text-base font-bold text-[#0B7A56]">
                      <CheckCircle2 className="h-4 w-4" />
                      {health.status === 'ok' ? '6 容器全栈在线' : '检测中'}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#4E5969]">
                      存储：{health.storage_driver || 'rustfs'} · 解析：独立多格式解析引擎
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border border-[#EAECEF] p-4">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#1D2129]">
                    <span>当前激活的 10 大可插拔 Go 驱动（Registry）</span>
                    <button
                      onClick={loadPluggableStates}
                      className="inline-flex items-center gap-1 text-[11px] font-normal text-[#0B7A56] hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" />
                      刷新
                    </button>
                  </div>
                  <div className="space-y-1.5 font-mono text-[11px] text-[#4E5969]">
                    {Object.entries(driversInfo).map(([k, v]) => {
                      const valStr = Array.isArray(v)
                        ? v.length > 0
                          ? v.join(', ')
                          : 'feishu / dingtalk / wecom (按需启停)'
                        : String(v || '-')
                      return (
                        <div key={k} className="flex justify-between gap-2 rounded bg-[#F7F8FA] px-2.5 py-1.5">
                          <span className="text-[#86909C]">{k}</span>
                          <span className="truncate font-medium text-[#1D2129]" title={valStr}>
                            {valStr}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
                {diagInfo && (
                  <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9]/65 p-4 text-xs">
                    <div className="mb-2.5 flex items-center justify-between font-semibold text-[#0B7A56]">
                      <span>PostgreSQL 17 性能索引与 Go 控制面实时诊断</span>
                      <span className="font-mono text-[10px] font-normal text-[#4E5969]">
                        {diagInfo.go_version} · auth_mode={diagInfo.auth_mode}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <div className="rounded-lg border border-[#EAECEF] bg-white p-2.5">
                        <div className="text-[10px] text-[#86909C]">PG17 活跃索引</div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-[#0B7A56]">
                          {diagInfo.postgres?.total_indexes ?? '-'} 个
                        </div>
                        <div className="text-[10px] text-[#0D9468]">
                          {diagInfo.postgres?.hnsw_vector_idx ? 'HNSW 向量索引已就绪' : '待建 HNSW'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#EAECEF] bg-white p-2.5">
                        <div className="text-[10px] text-[#86909C]">数据库磁盘体积</div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-[#1D2129]">
                          {diagInfo.postgres?.database_size || '-'}
                        </div>
                        <div className="text-[10px] text-[#86909C]">
                          连接池 {diagInfo.postgres?.pool_acquired ?? 0}/{diagInfo.postgres?.pool_total ?? 0}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#EAECEF] bg-white p-2.5">
                        <div className="text-[10px] text-[#86909C]">Go Heap 内存</div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-[#1D2129]">
                          {Number(diagInfo.heap_alloc_mb || 0).toFixed(1)} MB
                        </div>
                        <div className="text-[10px] text-[#86909C]">
                          Goroutines: {diagInfo.goroutines ?? '-'}
                        </div>
                      </div>
                      <div className="rounded-lg border border-[#EAECEF] bg-white p-2.5">
                        <div className="text-[10px] text-[#86909C]">RunHub 后台任务</div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-[#1D2129]">
                          {diagInfo.active_bg_runs ?? 0} 运行中
                        </div>
                        <div className="text-[10px] text-[#86909C]">
                          切片 {diagInfo.postgres?.table_counts?.kb_chunks ?? 0} · 会话 {diagInfo.postgres?.table_counts?.sessions ?? 0}
                        </div>
                      </div>
                    </div>

                    {/* Production Readiness & Security Posture Scorecard (v0.1.28) */}
                    {Array.isArray(diagInfo.readiness_checks) && diagInfo.readiness_checks.length > 0 && (
                      <div className="mt-3.5 space-y-2 border-t border-[#C5E6D8]/60 pt-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[#0B7A56]">
                          <span>生产就绪度与安全体检（{diagInfo.readiness_passed}/{diagInfo.readiness_total} 项已达标）</span>
                          <span className="font-mono text-[10px] font-normal text-[#4E5969]">一键灾备：make backup</span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {diagInfo.readiness_checks.map((ck: any) => (
                            <div
                              key={ck.id}
                              className="flex items-start justify-between gap-2 rounded-lg border border-[#EAECEF] bg-white px-3 py-2"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-[#1D2129]">{ck.label}</div>
                                <div className="mt-0.5 text-[10px] leading-snug text-[#86909C]">{ck.detail}</div>
                              </div>
                              {ck.status === 'pass' ? (
                                <span className="shrink-0 rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                                  ✓ 就绪
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const idStr = String(ck.id || '')
                                    if (idStr.includes('im')) onChangeSection('channels')
                                    else if (idStr.includes('model')) onChangeSection('models')
                                    else if (idStr.includes('auth') || idStr.includes('pass')) onChangeSection('org')
                                    else onChangeSection('security')
                                  }}
                                  className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-medium text-amber-800 transition hover:bg-amber-100"
                                >
                                  去配置 →
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* Live Zero-Grafana System Observability & Performance Telemetry Dashboard */}
                    <Suspense fallback={null}>
                      <SystemTelemetryPanel
                        onNavigateSection={(sec) => onChangeSection(sec)}
                        appVersion={health.version || '0.1.213'}
                      />
                    </Suspense>

                    {/* Prometheus / OpenMetrics Endpoint Strip (v0.1.32) */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAECEF] bg-white px-3.5 py-2.5 text-[11px]">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#1D2129]">Prometheus / Grafana 运维指标端点</div>
                        <div className="mt-0.5 font-mono text-[10px] text-[#4E5969]">
                          GET {window.location.origin}/metrics · Go 协程/堆内存 · PG17 连接池 · HTTP 延迟 · 三端 IM 防重与积分池余额
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const yml = `scrape_configs:\n  - job_name: 'corpdock'\n    metrics_path: '/metrics'\n    static_configs:\n      - targets: ['${window.location.host}']`
                          navigator.clipboard?.writeText(yml)
                          notify('已复制 Prometheus scrape_configs 配置片段')
                        }}
                        className="shrink-0 rounded-lg border border-[#0D9468]/40 bg-[#EEF7F3] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#D1FAE5]"
                      >
                        复制 Prometheus YAML
                      </button>
                    </div>
                    {/* Enterprise Zero-Secret Disaster Recovery Backup Export & Dry-Run Validator */}
                    <div className="mt-2.5 space-y-2.5 rounded-lg border border-[#EAECEF] bg-white px-3.5 py-2.5 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1D2129]">企业配置一键容灾备份（零密钥脱敏包）</div>
                          <div className="mt-0.5 text-[10px] text-[#4E5969]">
                            一键导出或迁移校验组织架构、助手、技能包、团队文档、定时任务与策略 JSON（严格不含任何密码与 API Key）
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#0D9468]/40 bg-[#EEF7F3] px-2.5 py-1.5 text-[11px] font-medium text-[#0B7A56] hover:bg-[#DCF1E8]">
                            <input
                              id="backup-validate-file"
                              name="backup_validate_file"
                              type="file"
                              accept=".json,application/json"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                if (!file) return
                                setValidatingBackup(true)
                                try {
                                  const txt = await file.text()
                                  setBackupRawJson(txt)
                                  const res = await apiJSON<any>('/api/v1/enterprise/backup/validate', {
                                    method: 'POST',
                                    body: txt,
                                  })
                                  setBackupCheck(res)
                                  notify(`备份校验通过：共 ${res.total_items} 项配置（预计新增 ${res.to_create}，已存在跳过 ${res.existing_skip}）`)
                                } catch (err: any) {
                                  notify('备份包校验失败：' + (err?.message || '格式无效'))
                                } finally {
                                  setValidatingBackup(false)
                                }
                              }}
                            />
                            {validatingBackup ? '校验中...' : '校验备份包'}
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              downloadWithAuth(
                                '/api/v1/enterprise/backup/export',
                                `corpdock-config-backup-${new Date().toISOString().slice(0, 10)}.json`,
                              )
                                .then(() => notify('已开始下载企业配置脱敏备份包 (.json)'))
                                .catch((e) => notify('导出失败：' + (e?.message || '仅限企业超级管理员操作')))
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
                          >
                            <Download className="h-3 w-3" />
                            导出配置备份 (.json)
                          </button>
                        </div>
                      </div>
                      {backupCheck && (
                        <div className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] p-2.5 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-[#0B7A56]">
                            <span>
                              校验通过（源版本 v{backupCheck.source_version} · {backupCheck.zero_secret_ok ? '零密钥安全' : '含敏感字段'}）
                            </span>
                            <span className="font-mono text-[10px] text-[#4E5969]">
                              总计 {backupCheck.total_items} 项 · 新增 {backupCheck.to_create} · 已存在 {backupCheck.existing_skip}
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                            {backupCheck.resources.map((r) => (
                              <div key={r.key} className="rounded bg-white px-2 py-1 text-[10px] text-[#4E5969]">
                                <div className="font-medium text-[#1D2129]">{r.label}</div>
                                <div className="font-mono text-[#0B7A56]">
                                  +{r.to_create} / 已有 {r.existing}
                                </div>
                              </div>
                            ))}
                          </div>
                          {backupRawJson && (
                            <div className="mt-2.5 flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setBackupCheck(null)
                                  setBackupRawJson('')
                                }}
                                className="rounded-md border border-[#EAECEF] bg-white px-2.5 py-1 text-[10px] text-[#4E5969]"
                              >
                                关闭预览
                              </button>
                              <button
                                type="button"
                                disabled={importingBackup || backupCheck.to_create === 0}
                                onClick={async () => {
                                  setImportingBackup(true)
                                  try {
                                    const res = await apiJSON<{ imported_total: number }>('/api/v1/enterprise/backup/import', {
                                      method: 'POST',
                                      body: backupRawJson,
                                    })
                                    notify(`安全合并导入完成：补齐 ${res.imported_total} 项缺失配置（已存在项全部保留）`)
                                    setBackupCheck(null)
                                    setBackupRawJson('')
                                    onReloadGlobal()
                                  } catch (e: any) {
                                    notify('导入失败：' + (e?.message || '未知错误'))
                                  } finally {
                                    setImportingBackup(false)
                                  }
                                }}
                                className="rounded-md bg-[#0D9468] px-3 py-1 text-[10px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                              >
                                {importingBackup
                                  ? '安全导入中...'
                                  : backupCheck.to_create === 0
                                    ? '当前配置已全部存在'
                                    : `安全合并导入 ${backupCheck.to_create} 项缺失配置`}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            </Suspense>
          </div>
        </div>
      </div>
    </div>
  )
}
