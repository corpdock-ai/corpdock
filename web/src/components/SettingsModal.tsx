import { Suspense, lazy, useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Input,
  InputNumber,
  Menu,
  type MenuProps,
  Progress,
  Segmented,
  Select,
  Spin,
  Statistic,
  Tabs,
  Tag,
  message,
} from 'antd'
import {
  ApiOutlined,
  AppstoreOutlined,
  ArrowLeftOutlined,
  AuditOutlined,
  BookOutlined,
  CheckCircleOutlined,
  CloudServerOutlined,
  CodeOutlined,
  CompassOutlined,
  ContainerOutlined,
  ControlOutlined,
  DatabaseOutlined,
  DownloadOutlined,
  FileSearchOutlined,
  FundOutlined,
  GlobalOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  LogoutOutlined,
  PayCircleOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SlidersOutlined,
  TeamOutlined,
  UploadOutlined,
} from '@ant-design/icons'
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
import { BrandIcon, PageHeader, Switch, detectChannelBrand } from './ui'
import LanguageSwitcher from './LanguageSwitcher'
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

export { DEFAULT_WORKSPACE_PREFS }
export type { SettingsSectionId, WorkspaceModulePrefs }

function SettingsPanelLoader() {
  return (
    <div className="flex min-h-[300px] items-center justify-center p-10">
      <Spin description="正在加载管理模块..." />
    </div>
  )
}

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
  items: Array<{ id: SettingsSectionId; label: string; icon: React.ReactNode; minRole?: MinRole }>
}> = [
  {
    title: '工作台与个人',
    items: [
      { id: 'general', label: '常规与模块显示', icon: <SlidersOutlined />, minRole: 'member' },
      { id: 'memory', label: '我的长期记忆', icon: <CompassOutlined />, minRole: 'member' },
      { id: 'credentials', label: '凭据保险库', icon: <KeyOutlined />, minRole: 'super_admin' },
    ],
  },
  {
    title: '企业治理',
    items: [
      { id: 'executive', label: '经营驾驶舱', icon: <FundOutlined />, minRole: 'dept_admin' },
      { id: 'org', label: '组织与三端账号', icon: <TeamOutlined />, minRole: 'dept_admin' },
      { id: 'billing', label: '计费与企业积分', icon: <PayCircleOutlined />, minRole: 'dept_admin' },
      { id: 'security', label: '安全与权限策略', icon: <SafetyCertificateOutlined />, minRole: 'dept_admin' },
      { id: 'traces_audit', label: '对话追踪与审计', icon: <AuditOutlined />, minRole: 'dept_admin' },
    ],
  },
  {
    title: '模型服务',
    items: [{ id: 'models', label: '模型管理', icon: <ControlOutlined />, minRole: 'super_admin' }],
  },
  {
    title: '发布与集成',
    items: [
      { id: 'channels', label: 'IM 与网页嵌入', icon: <ApiOutlined />, minRole: 'dept_admin' },
      { id: 'api_gateway', label: 'API 集成 (OpenAI)', icon: <CodeOutlined />, minRole: 'super_admin' },
    ],
  },
  {
    title: '数据与引擎',
    items: [
      { id: 'vectorstore', label: '检索与图谱引擎', icon: <DatabaseOutlined />, minRole: 'super_admin' },
      { id: 'parser', label: '解析引擎', icon: <FileSearchOutlined />, minRole: 'super_admin' },
      { id: 'storage', label: '存储引擎', icon: <CloudServerOutlined />, minRole: 'super_admin' },
      { id: 'sandbox', label: '沙箱配置', icon: <ContainerOutlined />, minRole: 'super_admin' },
      { id: 'web_search', label: '网络搜索', icon: <GlobalOutlined />, minRole: 'super_admin' },
      { id: 'wiki_engine', label: 'Wiki 引擎', icon: <BookOutlined />, minRole: 'super_admin' },
    ],
  },
  {
    title: '平台状态',
    items: [{ id: 'about', label: '版本与系统状态', icon: <InfoCircleOutlined />, minRole: 'member' }],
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
  const [msgApi, msgContextHolder] = message.useMessage()
  const userLvl = roleLevel(currentUserRole)
  const visibleGroups = SETTINGS_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((it) => userLvl >= roleLevel(it.minRole || 'member')),
  })).filter((g) => g.items.length > 0)
  const allowedSectionIds = new Set(visibleGroups.flatMap((g) => g.items.map((it) => it.id)))
  const currentSectionLabel =
    visibleGroups.flatMap((g) => g.items).find((it) => it.id === section)?.label || '系统管理'

  const [traceAuditTab, setTraceAuditTab] = useState<'traces' | 'audit'>('traces')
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
    msgApi.success(msg)
  }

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
      msgApi.error('更新注册策略失败：' + (e?.message || e))
    } finally {
      setSavingAuthCfg(false)
    }
  }

  const submitQuotaRequest = async () => {
    if (!quotaReason.trim() || quotaReason.trim().length < 2) {
      msgApi.warning('请填写至少 2 字的临时提额理由')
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
      msgApi.error('提交失败：' + (e?.message || '未知错误'))
    } finally {
      setQuotaSubmitting(false)
    }
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (document.querySelector('.ant-modal-wrap:not([style*="display: none"]), .ant-drawer-open, .ant-select-open')) return
      onClose()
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
    try {
      await apiJSON('/api/v1/graph/plugins', {
        method: 'PUT',
        body: JSON.stringify({
          ...graphPlugins,
          default_mode: graphPlugins.default_mode || 'llm',
          graphrag_auto_fuse: !!graphPlugins.graphrag_auto_fuse,
          max_hops: Number(graphPlugins.max_hops) || 2,
        }),
      })
      notify('PostgreSQL 17 检索与多跳关联推理默认配置已保存')
      loadPluggableStates()
    } catch (err: any) {
      notify(err?.message || '保存图谱默认配置失败')
    }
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
    try {
      await apiJSON('/api/v1/system/modules', { method: 'PUT', body: JSON.stringify(next) })
      setModulesCfg(next)
      notify('Docker 断网沙箱默认配置已保存')
    } catch (err: any) {
      notify(err?.message || '保存沙箱配置失败')
    }
  }

  async function saveDefaultWikiConfig() {
    const next = {
      ...wikiPlugins,
      provider: 'builtin',
      deepwiki_external_enabled: false,
      default_granularity: wikiPlugins.default_granularity || 'standard',
      auto_mermaid: wikiPlugins.auto_mermaid !== false,
    }
    try {
      await apiJSON('/api/v1/wiki/plugins', { method: 'PUT', body: JSON.stringify(next) })
      setWikiPlugins(next)
      notify('CorpDock 双源 Wiki 默认配置已保存')
    } catch (err: any) {
      notify(err?.message || '保存 Wiki 默认配置失败')
    }
  }

  const menuItems: MenuProps['items'] = visibleGroups.map((grp) => ({
    type: 'group',
    key: grp.title,
    label: grp.title,
    children: grp.items.map((it) => ({
      key: it.id,
      icon: it.icon,
      label: it.label,
    })),
  }))

  return (
    <div className="dock-settings bg-[#F7F8FA] text-[#18181B]" role="dialog" aria-modal="true" aria-label="系统管理">
      {msgContextHolder}

      {/* Settings navigation */}
      <aside className="dock-rail flex w-[244px] shrink-0 flex-col border-r border-black/[0.07]">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#EFEFF2] px-3.5">
          <Button
            type="text"
            size="small"
            autoFocus
            icon={<ArrowLeftOutlined />}
            onClick={onClose}
            className="font-medium text-[#1F2329]"
          >
            返回工作台
          </Button>
          <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
            ⌘,
          </Tag>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto py-2">
          <Menu
            mode="inline"
            selectedKeys={[section]}
            items={menuItems}
            onClick={({ key }) => onChangeSection(key as SettingsSectionId)}
            className="border-r-0"
          />
        </div>
      </aside>

      {/* Settings content */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#F7F8FA]">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#EAECEF] bg-white px-6">
          <div className="flex items-center gap-2 text-[13px]">
            <AppstoreOutlined className="text-[#8F959E]" />
            <span className="text-[#646A73]">系统管理</span>
            <span className="text-[#D1D5DB]">/</span>
            <span className="font-semibold text-[#1F2329]">{currentSectionLabel}</span>
          </div>
          <Button size="small" onClick={onClose}>
            退出管理 (ESC)
          </Button>
        </header>

        <div key={section} className="min-h-0 flex-1 overflow-y-auto">
          <Suspense fallback={<SettingsPanelLoader />}>
            {/* 1. GENERAL & WORKSPACE PREFERENCES */}
            {section === 'general' && (
              <div className="dock-page">
                <PageHeader
                  title="常规与工作台显示"
                  subtitle="查看个人 AI 月度额度与三端绑定状态，按需定制品牌标识与工作台导航。"
                />

                {meSummary && (
                  <Card
                    variant="outlined"
                    size="small"
                    title={
                      <div className="flex items-center gap-2">
                        <span>我的 AI 工作简报与月度额度</span>
                        <Tag color="success" variant="filled" className="m-0 text-[11px]">
                          {meSummary.department_name || '总公司（全员）'}
                        </Tag>
                      </div>
                    }
                    extra={
                      <div className="flex items-center gap-1.5">
                        {onOpenChangePassword && (
                          <Button size="small" icon={<KeyOutlined />} onClick={onOpenChangePassword}>
                            修改密码
                          </Button>
                        )}
                        <Button
                          size="small"
                          icon={<LogoutOutlined />}
                          onClick={async () => {
                            try {
                              await apiJSON('/api/v1/auth/revoke-my-sessions', { method: 'POST' })
                              setAuthToken('')
                              notify('已安全退出全部设备的登录态')
                              onSignedOut?.()
                            } catch (e: any) {
                              msgApi.error('退出设备失败：' + (e?.message || e))
                            }
                          }}
                        >
                          退出所有设备
                        </Button>
                        <Button size="small" type="link" onClick={() => onChangeSection('memory')}>
                          管理记忆
                        </Button>
                      </div>
                    }
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#646A73]">
                        <span>
                          近 30 天共提问 <strong className="text-[#1F2329]">{meSummary.queries_30d}</strong> 次 · 会话{' '}
                          {meSummary.sessions_count} 组 · 长期记忆 {meSummary.memories_count} 条 · 外链{' '}
                          {meSummary.active_shares_count} 条
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#1F2329]">
                            {formatCredits(usdToCredits(meSummary.used_budget_usd))} /{' '}
                            {formatCredits(usdToCredits(meSummary.monthly_budget_usd))} 积分（{meSummary.budget_pct}%）
                          </span>
                          <Button size="small" onClick={() => setQuotaReqOpen((v) => !v)}>
                            {quotaReqOpen ? '收起申请' : '申请临时提额'}
                          </Button>
                        </div>
                      </div>

                      <Progress
                        percent={Math.min(100, Math.max(meSummary.budget_pct, 2))}
                        showInfo={false}
                        strokeColor={meSummary.budget_pct >= 80 ? '#D97706' : '#0D9468'}
                        size="small"
                      />

                      {quotaReqOpen && (
                        <div className="space-y-2.5 rounded-md bg-[#F7F8FA] p-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs text-[#646A73]">申请增加积分：</span>
                            {[10000, 20000, 50000, 100000].map((amt) => (
                              <Button
                                key={amt}
                                size="small"
                                type={quotaAddCredits === amt ? 'primary' : 'default'}
                                onClick={() => setQuotaAddCredits(amt)}
                              >
                                +{formatCredits(amt)}
                              </Button>
                            ))}
                            <InputNumber
                              id="me-quota-add-credits"
                              size="small"
                              min={1000}
                              max={500000}
                              step={1000}
                              value={quotaAddCredits}
                              onChange={(v) => setQuotaAddCredits(Number(v) || 1000)}
                              className="w-28"
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            <Input
                              id="me-quota-reason"
                              value={quotaReason}
                              onChange={(e) => setQuotaReason(e.target.value)}
                              placeholder="填写申请理由（如：本周大客户标书分析与文档整理冲刺）"
                            />
                            <Button type="primary" loading={quotaSubmitting} onClick={submitQuotaRequest}>
                              提交审批
                            </Button>
                          </div>
                        </div>
                      )}

                      {myQuotaReqs.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="text-[#8F959E]">最近提额申请：</span>
                          {myQuotaReqs.slice(0, 2).map((qr) => (
                            <Tag
                              key={qr.id}
                              color={qr.status === 'approved' ? 'success' : qr.status === 'rejected' ? 'error' : 'warning'}
                              variant="filled"
                              className="m-0"
                            >
                              +{qr.requested_add_usd != null ? formatCredits(usdToCredits(qr.requested_add_usd), { withUnit: true }) : '?'} ·{' '}
                              {qr.status === 'approved' ? '已批准' : qr.status === 'rejected' ? '已驳回' : '待审批'}
                            </Tag>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 border-t border-[#EFEFF2] pt-2.5 text-xs">
                        <span className="text-[#646A73]">三端办公群绑定：</span>
                        {[
                          { id: 'feishu', label: '飞书' },
                          { id: 'dingtalk', label: '钉钉' },
                          { id: 'wecom', label: '企业微信' },
                        ].map((ch) => {
                          const ok = !!meSummary.bound_channels?.[ch.id]
                          return (
                            <Tag key={ch.id} color={ok ? 'success' : 'default'} variant="filled" className="m-0 inline-flex items-center gap-1">
                              <BrandIcon brand={detectChannelBrand(ch.id)} size={12} />
                              {ch.label} {ok ? '已绑定' : '未绑定'}
                            </Tag>
                          )
                        })}
                      </div>
                    </div>
                  </Card>
                )}

                {(!currentUserRole || currentUserRole === 'super_admin') && (
                  <Card variant="outlined" size="small" title="登录页自助注册与密码安全策略">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="text-xs text-[#646A73]">
                        强制密码规范：8–32 位且同时包含字母和数字，连续输错 5 次自动锁定 5 分钟。关闭自助注册后仅管理员可在「组织与三端账号」开通新成员。
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className="text-xs font-medium text-[#1F2329]">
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
                  </Card>
                )}

                {(!currentUserRole || currentUserRole === 'super_admin') && (
                  <Card
                    variant="outlined"
                    size="small"
                    title={
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold text-white"
                          style={{ backgroundColor: resolveBrandAccentHex(brandingDraft.accent_preset) }}
                        >
                          {brandingDraft.company_short || 'C'}
                        </span>
                        <span>企业专属品牌与外观定制</span>
                      </div>
                    }
                    extra={
                      <Button size="small" onClick={() => setBrandingDraft(DEFAULT_WORKSPACE_BRANDING)}>
                        恢复默认
                      </Button>
                    }
                  >
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                          <label htmlFor="brand-company-name" className="mb-1 block text-xs text-[#646A73]">
                            企业工作台名称
                          </label>
                          <Input
                            id="brand-company-name"
                            value={brandingDraft.company_name}
                            onChange={(e) => setBrandingDraft((p) => ({ ...p, company_name: e.target.value }))}
                            placeholder="如：星辰科技 AI 平台"
                          />
                        </div>
                        <div>
                          <label htmlFor="brand-company-short" className="mb-1 block text-xs text-[#646A73]">
                            图标简称（1~2 字）
                          </label>
                          <Input
                            id="brand-company-short"
                            maxLength={2}
                            value={brandingDraft.company_short}
                            onChange={(e) => setBrandingDraft((p) => ({ ...p, company_short: e.target.value }))}
                            placeholder="C"
                          />
                        </div>
                        <div>
                          <label htmlFor="brand-subtitle" className="mb-1 block text-xs text-[#646A73]">
                            副标题 / 页签说明
                          </label>
                          <Input
                            id="brand-subtitle"
                            value={brandingDraft.subtitle}
                            onChange={(e) => setBrandingDraft((p) => ({ ...p, subtitle: e.target.value }))}
                            placeholder="企业 AI 办公工作台"
                          />
                        </div>
                      </div>
                      <div>
                        <label htmlFor="brand-welcome-banner" className="mb-1 block text-xs text-[#646A73]">
                          登录页欢迎语（可选）
                        </label>
                        <Input
                          id="brand-welcome-banner"
                          value={brandingDraft.welcome_banner}
                          onChange={(e) => setBrandingDraft((p) => ({ ...p, welcome_banner: e.target.value }))}
                          placeholder="如：欢迎使用星辰科技内部 AI 助手，请使用公司企微/飞书邮箱登录"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-[#646A73]">品牌主题色：</span>
                          {BRAND_ACCENT_PRESETS.map((p) => (
                            <Button
                              key={p.id}
                              size="small"
                              type={brandingDraft.accent_preset === p.id ? 'primary' : 'default'}
                              ghost={brandingDraft.accent_preset === p.id}
                              onClick={() =>
                                setBrandingDraft((prev) => ({ ...prev, accent_preset: p.id, accent_hex: p.hex }))
                              }
                            >
                              <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.hex }} />
                              {p.label}
                            </Button>
                          ))}
                        </div>
                        <Button
                          type="primary"
                          loading={savingBrand}
                          icon={<SaveOutlined />}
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
                              msgApi.error('保存品牌失败：' + (e?.message || '仅超管可修改'))
                            } finally {
                              setSavingBrand(false)
                            }
                          }}
                        >
                          保存品牌设置
                        </Button>
                      </div>
                    </div>
                  </Card>
                )}

                <Card variant="outlined" size="small" title="界面偏好与导航显示">
                  <div className="divide-y divide-[#EFEFF2]">
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
                      <div>
                        <div className="text-[13px] font-medium text-[#1F2329]">界面语言</div>
                        <div className="text-xs text-[#8F959E]">切换工作台显示语言（不影响历史对话与文档原文）</div>
                      </div>
                      <LanguageSwitcher variant="segmented" />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <div className="text-[13px] font-medium text-[#1F2329]">默认首页</div>
                        <div className="text-xs text-[#8F959E]">打开工作台时默认进入的视图</div>
                      </div>
                      <Segmented
                        value={workspacePrefs.defaultHome}
                        onChange={(val) => {
                          onUpdateWorkspacePrefs({ ...workspacePrefs, defaultHome: val as any })
                          notify('已更新默认首页')
                        }}
                        options={[
                          { label: '新对话（推荐）', value: 'chat' },
                          { label: '应用广场', value: 'portal' },
                          { label: '知识库', value: 'knowledge' },
                        ]}
                      />
                    </div>
                    {[
                      { key: 'showPortal', label: '应用广场', desc: '展示团队常用助手、精选技能与快捷模板' },
                      { key: 'showWiki', label: '团队文档', desc: '团队知识沉淀与项目协作文档' },
                      { key: 'showArtifacts', label: '文件中心', desc: '集中查看、预览和下载助手生成的表格、文档与图片' },
                      { key: 'showAutomations', label: '定时任务', desc: '自动定时汇总报表并推送至办公群' },
                      { key: 'showToolbox', label: '工具箱', desc: '管理业务技能、外部系统连接与快捷指令' },
                    ].map((m) => (
                      <div key={m.key} className="flex items-center justify-between gap-4 py-3 last:pb-0">
                        <div>
                          <div className="text-[13px] font-medium text-[#1F2329]">{m.label}</div>
                          <div className="text-xs text-[#8F959E]">{m.desc}</div>
                        </div>
                        <Switch
                          id={`settings-mod-${m.key}`}
                          ariaLabel={`切换左侧栏 ${m.label} 显示`}
                          checked={!!(workspacePrefs as any)[m.key]}
                          onChange={(next) => {
                            onUpdateWorkspacePrefs({ ...workspacePrefs, [m.key]: next })
                            notify(`${m.label} 已${next ? '显示' : '隐藏'}`)
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </Card>

                {userLvl >= 2 && (
                  <Card
                    variant="outlined"
                    size="small"
                    title="全员工作台顶部公告条"
                    extra={
                      <Switch
                        id="settings-ann-enabled"
                        ariaLabel="全员工作台顶部公告条开关"
                        size="sm"
                        checked={announcement.enabled}
                        onChange={(next) => setAnnouncement((p) => ({ ...p, enabled: next }))}
                      />
                    }
                  >
                    <div className="space-y-3">
                      <Input
                        id="settings-ann-message"
                        value={announcement.message}
                        onChange={(e) => setAnnouncement((p) => ({ ...p, message: e.target.value }))}
                        placeholder="例如：2026 年新版差旅报销标准已更新，点击右侧按钮直接查阅制度原文。"
                      />
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <Select
                          value={announcement.level}
                          onChange={(v) => setAnnouncement((p) => ({ ...p, level: v }))}
                          options={[
                            { value: 'info', label: '常规通知（蓝灰）' },
                            { value: 'success', label: '新功能上线（企坞绿）' },
                            { value: 'warning', label: '重要提醒（琥珀橙）' },
                          ]}
                        />
                        <Input
                          value={announcement.link_label}
                          onChange={(e) => setAnnouncement((p) => ({ ...p, link_label: e.target.value }))}
                          placeholder="按钮文案（如：去查看）"
                        />
                        <Select
                          value={announcement.link_target}
                          onChange={(v) => setAnnouncement((p) => ({ ...p, link_target: v }))}
                          options={[
                            { value: '', label: '不带跳转按钮' },
                            { value: 'portal', label: '跳转到：应用广场' },
                            { value: 'knowledge', label: '跳转到：知识库' },
                            { value: 'wiki', label: '跳转到：团队文档' },
                            { value: 'agents', label: '跳转到：助手管理' },
                          ]}
                        />
                      </div>
                      <div className="flex justify-end">
                        <Button
                          type="primary"
                          loading={savingAnn}
                          icon={<SaveOutlined />}
                          onClick={async () => {
                            setSavingAnn(true)
                            try {
                              await apiJSON('/api/v1/workspace/announcement', {
                                method: 'PUT',
                                body: JSON.stringify(announcement),
                              })
                              onReloadGlobal()
                              notify(announcement.enabled ? '全员工作台公告已发布' : '已保存公告配置')
                            } catch (e: any) {
                              msgApi.error('保存公告失败：' + (e?.message || '请稍后重试'))
                            } finally {
                              setSavingAnn(false)
                            }
                          }}
                        >
                          保存公告设置
                        </Button>
                      </div>
                    </div>
                  </Card>
                )}

                {(!currentUserRole || currentUserRole === 'super_admin') && (
                  <Card variant="outlined" size="small">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[13px] font-medium text-[#1F2329]">按需恢复企业示例模板</div>
                        <div className="mt-0.5 text-xs text-[#646A73]">
                          手动删除的智能体/自动化在重启后绝不会自动复活；若需重新体验默认示例，可在此按需恢复（不覆盖已有配置）。
                        </div>
                      </div>
                      <Button
                        icon={<ReloadOutlined />}
                        onClick={async () => {
                          try {
                            const res = await apiJSON<{ message?: string }>('/api/v1/system/seed-demo', {
                              method: 'POST',
                            })
                            onReloadGlobal()
                            notify(res.message || '已按需恢复企业示例模板')
                          } catch (e: any) {
                            msgApi.error('恢复失败：' + (e?.message || e))
                          }
                        }}
                      >
                        恢复示例智能体模板
                      </Button>
                    </div>
                  </Card>
                )}
              </div>
            )}

            {/* 2. MEMORY & CREDENTIALS */}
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
                <div className="border-b border-[#EAECEF] bg-white px-6 pt-1">
                  <Tabs
                    activeKey={traceAuditTab}
                    onChange={(k) => setTraceAuditTab(k as 'traces' | 'audit')}
                    className="mb-0"
                    items={[
                      { key: 'traces', label: '对话记录与调用明细' },
                      { key: 'audit', label: '企业安全审计日志' },
                    ]}
                  />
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

            {/* 5A. VECTORSTORE / GRAPH */}
            {section === 'vectorstore' && (
              <div className="dock-page">
                <PageHeader
                  title="检索、向量与图谱引擎"
                  subtitle="默认内置 PostgreSQL 17（语义向量 + 中文关键词混合检索 + 多跳关联图谱），天然实现部门级权限硬隔离。"
                />
                <Card variant="outlined" size="small">
                  <div className="flex items-center gap-3">
                    <BrandIcon brand="postgresql" size={36} />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#1F2329]">PostgreSQL 17</span>
                        <Tag color="gold" variant="filled" className="m-0 text-[11px]">DEFAULT</Tag>
                        <Tag color={health.database === 'ok' ? 'success' : 'processing'} variant="filled" className="m-0 text-[11px]">
                          {health.database === 'ok' ? '已连接' : '检测中'}
                        </Tag>
                      </div>
                      <div className="mt-0.5 text-xs text-[#646A73]">
                        语义向量 + 中文关键词混合检索 + 15 类企业实体图谱 + 多跳关联推理
                      </div>
                    </div>
                  </div>
                </Card>

                <Card variant="outlined" size="small" title="默认检索与图谱参数配置">
                  <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="settings-graph-mode" className="mb-1 block text-xs text-[#646A73]">
                          知识图谱默认抽取模式
                        </label>
                        <Select
                          id="settings-graph-mode"
                          className="w-full"
                          value={graphPlugins.default_mode || 'llm'}
                          onChange={(v) => setGraphPlugins({ ...graphPlugins, default_mode: v })}
                          options={[
                            { value: 'llm', label: 'LLM 15 类企业实体深度抽取（推荐）' },
                            { value: 'rule', label: '轻量离线规则抽取（零 Token 消耗）' },
                          ]}
                        />
                      </div>
                      <div>
                        <label htmlFor="settings-graph-hops" className="mb-1 block text-xs text-[#646A73]">
                          知识图谱多跳推理深度
                        </label>
                        <Select
                          id="settings-graph-hops"
                          className="w-full"
                          value={Number(graphPlugins.max_hops) || 2}
                          onChange={(v) => setGraphPlugins({ ...graphPlugins, max_hops: Number(v) })}
                          options={[
                            { value: 1, label: '1-Hop（直接关联实体）' },
                            { value: 2, label: '2-Hop（跨实体两跳推理 · 推荐）' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 border-t border-[#EFEFF2] pt-3">
                      <div>
                        <div className="text-[13px] font-medium text-[#1F2329]">混合检索自动融合知识图谱召回</div>
                        <div className="text-xs text-[#8F959E]">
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

                    <div>
                      <Button type="primary" icon={<SaveOutlined />} onClick={saveDefaultGraphConfig}>
                        保存默认配置
                      </Button>
                    </div>
                  </div>
                </Card>
              </div>
            )}

            {section === 'parser' && <ParserEngineSettingsPanel />}
            {section === 'storage' && <StorageCenterPage />}
            {section === 'web_search' && <WebSearchSettingsPanel />}

            {/* 5D. SANDBOX */}
            {section === 'sandbox' && (
              <div className="dock-page">
                <PageHeader
                  title="沙箱配置"
                  subtitle="默认内置断网 Docker 沙箱 + 离线 Semble 代码语义检索（大脑在外、沙盒在内、密钥零入箱）。"
                  extra={
                    <Button icon={<ContainerOutlined />} onClick={() => setShowRuntimes((v) => !v)}>
                      {showRuntimes ? '返回默认配置' : '查看实时活跃容器'}
                    </Button>
                  }
                />

                {showRuntimes ? (
                  <AssetsPage section="runtimes" agents={agents} onReloadGlobal={onReloadGlobal} />
                ) : (
                  <>
                    <Card variant="outlined" size="small">
                      <div className="flex items-center gap-3">
                        <BrandIcon brand="docker" size={36} />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-[#1F2329]">Docker 断网沙箱 + 离线 Semble</span>
                            <Tag color="gold" variant="filled" className="m-0 text-[11px]">DEFAULT</Tag>
                          </div>
                          <div className="mt-0.5 text-xs text-[#646A73]">
                            隔离策略：--network=none · 预装 Python 3.12 + pandas / openpyxl / python-docx / Semble 离线模型
                          </div>
                        </div>
                      </div>
                    </Card>

                    <Card variant="outlined" size="small" title="默认运行参数">
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <div className="text-[13px] font-medium text-[#1F2329]">允许在隔离沙箱中执行技能与分析脚本</div>
                            <div className="text-xs text-[#8F959E]">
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

                        <div className="grid gap-3 border-t border-[#EFEFF2] pt-3 sm:grid-cols-2">
                          <div>
                            <label htmlFor="settings-sandbox-image" className="mb-1 block text-xs text-[#646A73]">默认沙箱镜像</label>
                            <Input
                              id="settings-sandbox-image"
                              value={sandboxImage}
                              onChange={(e) => setSandboxImage(e.target.value)}
                              className="font-mono"
                            />
                          </div>
                          <div>
                            <label htmlFor="settings-sandbox-idle" className="mb-1 block text-xs text-[#646A73]">闲置自动回收（分钟）</label>
                            <InputNumber
                              id="settings-sandbox-idle"
                              min={1}
                              value={sandboxIdleMins}
                              onChange={(v) => setSandboxIdleMins(Number(v) || 15)}
                              className="w-full font-mono"
                            />
                          </div>
                          <div>
                            <label htmlFor="settings-sandbox-cpu" className="mb-1 block text-xs text-[#646A73]">单容器 CPU 上限（核）</label>
                            <InputNumber
                              id="settings-sandbox-cpu"
                              step={0.5}
                              min={0.5}
                              value={sandboxCpu}
                              onChange={(v) => setSandboxCpu(Number(v) || 0.5)}
                              className="w-full font-mono"
                            />
                          </div>
                          <div>
                            <label htmlFor="settings-sandbox-mem" className="mb-1 block text-xs text-[#646A73]">单容器内存上限（MB）</label>
                            <InputNumber
                              id="settings-sandbox-mem"
                              step={128}
                              min={256}
                              value={sandboxMemMB}
                              onChange={(v) => setSandboxMemMB(Number(v) || 512)}
                              className="w-full font-mono"
                            />
                          </div>
                        </div>

                        <div>
                          <Button type="primary" icon={<SaveOutlined />} onClick={saveDefaultSandboxConfig}>
                            保存默认配置
                          </Button>
                        </div>
                      </div>
                    </Card>
                  </>
                )}
              </div>
            )}

            {/* 5E. WIKI ENGINE */}
            {section === 'wiki_engine' && (
              <div className="dock-page">
                <PageHeader
                  title="团队文档与代码 DeepWiki 引擎"
                  subtitle="默认内置 CorpDock 双源 Wiki 引擎，统一支撑企业知识库活文档与私有代码仓离线 Semble DeepWiki 合成。"
                />
                <Card variant="outlined" size="small">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#EEF7F3] text-base text-[#0D9468]">
                      <BookOutlined />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#1F2329]">CorpDock 双源 Wiki 引擎</span>
                        <Tag color="gold" variant="filled" className="m-0 text-[11px]">DEFAULT</Tag>
                      </div>
                      <div className="mt-0.5 text-xs text-[#646A73]">
                        知识库团队文档 + 私有代码仓离线 Semble DeepWiki + Mermaid 架构绘图 + [[双向链接]] + Lint 健康诊断
                      </div>
                    </div>
                  </div>
                </Card>

                <Card variant="outlined" size="small" title="默认 Wiki 合成参数">
                  <div className="space-y-4">
                    <div>
                      <label htmlFor="settings-wiki-granularity" className="mb-1 block text-xs text-[#646A73]">
                        默认文档生成粒度
                      </label>
                      <Select
                        id="settings-wiki-granularity"
                        className="w-full max-w-sm"
                        value={wikiPlugins.default_granularity || 'standard'}
                        onChange={(v) => setWikiPlugins({ ...wikiPlugins, default_granularity: v })}
                        options={[
                          { value: 'concise', label: '精简概览（concise · 省 Token 快速总览）' },
                          { value: 'standard', label: '标准详略（standard · 推荐）' },
                          { value: 'comprehensive', label: '深度全面（comprehensive · 细粒度模块拆解）' },
                        ]}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-4 border-t border-[#EFEFF2] pt-3">
                      <div>
                        <div className="text-[13px] font-medium text-[#1F2329]">自动生成 Mermaid 架构图与流程图</div>
                        <div className="text-xs text-[#8F959E]">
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
                    <div>
                      <Button type="primary" icon={<SaveOutlined />} onClick={saveDefaultWikiConfig}>
                        保存默认配置
                      </Button>
                    </div>
                  </div>
                </Card>
              </div>
            )}

            {/* 6. PLATFORM VERSION & HEALTH */}
            {section === 'about' && (
              <div className="dock-page">
                <PageHeader
                  title="版本与平台运行状态"
                  subtitle="CorpDock（企坞）面向中小企业的全链路可插拔企业 AI 办公工作台 · Apache-2.0 开源协议"
                  extra={
                    <Button
                      icon={<DownloadOutlined />}
                      onClick={() => {
                        const lines = [
                          `CorpDock Version: v${health.version || '0.1.214'}`,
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
                        void copyTextReliable(lines.join('\n')).then((ok) =>
                          notify(ok ? '已复制零密钥排障诊断快照' : '复制失败，请手动选中复制'),
                        )
                      }}
                    >
                      复制排障诊断快照
                    </Button>
                  }
                />

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Card variant="outlined" size="small">
                    <Statistic title="当前版本" value={`v${health.version || '0.1.214'}`} />
                  </Card>
                  <Card variant="outlined" size="small">
                    <Statistic
                      title="服务健康状态"
                      value={health.status === 'ok' ? '全栈在线' : '检测中'}
                      prefix={<CheckCircleOutlined className="text-[#0D9468]" />}
                    />
                  </Card>
                  <Card variant="outlined" size="small">
                    <Statistic
                      title="PG17 活跃索引"
                      value={diagInfo?.postgres?.total_indexes ?? '-'}
                      suffix={diagInfo?.postgres?.hnsw_vector_idx ? 'HNSW 就绪' : ''}
                    />
                  </Card>
                  <Card variant="outlined" size="small">
                    <Statistic
                      title="Go Heap 内存"
                      value={diagInfo ? Number(diagInfo.heap_alloc_mb || 0).toFixed(1) : '-'}
                      suffix="MB"
                    />
                  </Card>
                </div>

                <Card
                  variant="outlined"
                  size="small"
                  title="当前激活的 10 大可插拔 Go 驱动（Registry）"
                  extra={
                    <Button size="small" type="link" icon={<ReloadOutlined />} onClick={loadPluggableStates}>
                      刷新
                    </Button>
                  }
                >
                  <Descriptions size="small" column={{ xs: 1, sm: 2 }} bordered>
                    {Object.entries(driversInfo).map(([k, v]) => {
                      const valStr = Array.isArray(v)
                        ? v.length > 0
                          ? v.join(', ')
                          : 'feishu / dingtalk / wecom (按需启停)'
                        : String(v || '-')
                      return (
                        <Descriptions.Item key={k} label={<span className="font-mono text-xs">{k}</span>}>
                          <span className="font-mono text-xs text-[#1F2329]">{valStr}</span>
                        </Descriptions.Item>
                      )
                    })}
                  </Descriptions>
                </Card>

                {diagInfo && (
                  <Card
                    variant="outlined"
                    size="small"
                    title={`生产就绪度与实时诊断（${diagInfo.readiness_passed ?? 0}/${diagInfo.readiness_total ?? 0} 项已达标）`}
                    extra={
                      <span className="font-mono text-xs text-[#646A73]">
                        {diagInfo.go_version} · auth_mode={diagInfo.auth_mode} · Goroutines: {diagInfo.goroutines ?? '-'}
                      </span>
                    }
                  >
                    {Array.isArray(diagInfo.readiness_checks) && diagInfo.readiness_checks.length > 0 && (
                      <div className="mb-4 grid gap-2 sm:grid-cols-2">
                        {diagInfo.readiness_checks.map((ck: any) => (
                          <div
                            key={ck.id}
                            className="flex items-start justify-between gap-2 rounded-md border border-[#EFEFF2] bg-[#FAFAFB] px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[#1F2329]">{ck.label}</div>
                              <div className="mt-0.5 text-[11px] text-[#8F959E]">{ck.detail}</div>
                            </div>
                            {ck.status === 'pass' ? (
                              <Tag color="success" variant="filled" className="m-0 shrink-0">
                                就绪
                              </Tag>
                            ) : (
                              <Button
                                size="small"
                                type="link"
                                onClick={() => {
                                  const idStr = String(ck.id || '')
                                  if (idStr.includes('im')) onChangeSection('channels')
                                  else if (idStr.includes('model')) onChangeSection('models')
                                  else if (idStr.includes('auth') || idStr.includes('pass')) onChangeSection('org')
                                  else onChangeSection('security')
                                }}
                              >
                                去配置
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <Suspense fallback={null}>
                      <SystemTelemetryPanel
                        onNavigateSection={(sec) => onChangeSection(sec)}
                        appVersion={health.version || '0.1.214'}
                      />
                    </Suspense>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#EFEFF2] pt-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-[#1F2329]">Prometheus / Grafana 运维指标端点</div>
                        <div className="font-mono text-[11px] text-[#646A73]">
                          GET {window.location.origin}/metrics · Go 协程/内存 · PG17 连接池 · HTTP 延迟
                        </div>
                      </div>
                      <Button
                        size="small"
                        onClick={async () => {
                          const yml = `scrape_configs:\n  - job_name: 'corpdock'\n    metrics_path: '/metrics'\n    static_configs:\n      - targets: ['${window.location.host}']`
                          const ok = await copyTextReliable(yml)
                          notify(ok ? '已复制 Prometheus scrape_configs 配置片段' : '复制失败，请手动选中复制')
                        }}
                      >
                        复制 Prometheus YAML
                      </Button>
                    </div>

                    <div className="mt-3 space-y-2.5 border-t border-[#EFEFF2] pt-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-[#1F2329]">企业配置一键容灾备份（零密钥脱敏包）</div>
                          <div className="text-[11px] text-[#646A73]">
                            一键导出或迁移校验组织架构、助手、技能包、团队文档、定时任务与策略 JSON（严格不含密钥）
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center">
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
                                  notify(`备份校验通过：共 ${res.total_items} 项配置（预计新增 ${res.to_create}）`)
                                } catch (err: any) {
                                  msgApi.error('备份校验失败：' + (err?.message || '格式无效'))
                                } finally {
                                  setValidatingBackup(false)
                                }
                              }}
                            />
                            <Button
                              size="small"
                              loading={validatingBackup}
                              icon={<UploadOutlined />}
                              onClick={() => document.getElementById('backup-validate-file')?.click()}
                            >
                              校验备份包
                            </Button>
                          </label>
                          <Button
                            size="small"
                            type="primary"
                            icon={<DownloadOutlined />}
                            onClick={() =>
                              downloadWithAuth(
                                '/api/v1/enterprise/backup/export',
                                `corpdock-config-backup-${new Date().toISOString().slice(0, 10)}.json`,
                              )
                                .then(() => notify('已开始下载企业配置脱敏备份包 (.json)'))
                                .catch((e) => msgApi.error('导出失败：' + (e?.message || '仅限超管操作')))
                            }
                          >
                            导出配置备份 (.json)
                          </Button>
                        </div>
                      </div>

                      {backupCheck && (
                        <Alert
                          type="success"
                          title={`校验通过（源版本 v${backupCheck.source_version} · ${backupCheck.zero_secret_ok ? '零密钥安全' : '含敏感字段'} · 总计 ${backupCheck.total_items} 项）`}
                          description={
                            <div className="mt-2 space-y-2">
                              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                                {backupCheck.resources.map((r) => (
                                  <div key={r.key} className="rounded bg-white px-2 py-1 text-[11px]">
                                    <div className="font-medium text-[#1F2329]">{r.label}</div>
                                    <div className="font-mono text-[#0D9468]">+{r.to_create} / 已有 {r.existing}</div>
                                  </div>
                                ))}
                              </div>
                              {backupRawJson && (
                                <div className="flex justify-end gap-2">
                                  <Button
                                    size="small"
                                    onClick={() => {
                                      setBackupCheck(null)
                                      setBackupRawJson('')
                                    }}
                                  >
                                    关闭预览
                                  </Button>
                                  <Button
                                    size="small"
                                    type="primary"
                                    loading={importingBackup}
                                    disabled={backupCheck.to_create === 0}
                                    onClick={async () => {
                                      setImportingBackup(true)
                                      try {
                                        const res = await apiJSON<{ imported_total: number }>(
                                          '/api/v1/enterprise/backup/import',
                                          { method: 'POST', body: backupRawJson },
                                        )
                                        notify(`安全合并导入完成：补齐 ${res.imported_total} 项缺失配置`)
                                        setBackupCheck(null)
                                        setBackupRawJson('')
                                        onReloadGlobal()
                                      } catch (e: any) {
                                        msgApi.error('导入失败：' + (e?.message || '未知错误'))
                                      } finally {
                                        setImportingBackup(false)
                                      }
                                    }}
                                  >
                                    {backupCheck.to_create === 0
                                      ? '当前配置已全部存在'
                                      : `安全合并导入 ${backupCheck.to_create} 项`}
                                  </Button>
                                </div>
                              )}
                            </div>
                          }
                        />
                      )}
                    </div>
                  </Card>
                )}
              </div>
            )}
          </Suspense>
        </div>
      </div>
    </div>
  )
}
