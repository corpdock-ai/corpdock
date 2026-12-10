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
  FileSearch,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Radio,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import {
  AgentItem,
  DepartmentItem,
  KBItem,
  ModelItem,
  apiJSON,
} from '../lib/api'
const ApiGatewayPanel = lazy(() => import('./ApiGatewayPanel'))
const AssetsPage = lazy(() => import('./AssetsPage'))
const BillingPage = lazy(() => import('./BillingPage'))
const CommandsMemoryPage = lazy(() => import('./CommandsMemoryPage'))
const EnterprisePage = lazy(() => import('./EnterprisePage'))
const ModelsPage = lazy(() => import('./ModelsPage'))
const ParserEngineSettingsPanel = lazy(() => import('./ParserEngineSettingsPanel'))
const SecurityCenterPage = lazy(() => import('./SecurityCenterPage'))
const StorageCenterPage = lazy(() => import('./StorageCenterPage'))
const TracesPage = lazy(() => import('./TracesPage'))
const WebSearchSettingsPanel = lazy(() => import('./WebSearchSettingsPanel'))

function SettingsPanelLoader() {
  return (
    <div className="flex min-h-[260px] items-center justify-center p-8 text-xs text-[#86909C]">
      <span className="inline-flex items-center gap-2 rounded-full border border-[#EAECEF] bg-white px-4 py-2 shadow-2xs">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#047857]" />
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

  // Default Engine Config States
  const [sandboxEnabled, setSandboxEnabled] = useState(true)
  const [sandboxImage, setSandboxImage] = useState('corpdock/sandbox:latest')
  const [sandboxCpu, setSandboxCpu] = useState(0.5)
  const [sandboxMemMB, setSandboxMemMB] = useState(512)
  const [sandboxIdleMins, setSandboxIdleMins] = useState(15)
  const [showRuntimes, setShowRuntimes] = useState(false)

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
      const [mRes, gRes, wRes, dRes, diagRes] = await Promise.all([
        apiJSON<{ modules: Record<string, any> }>('/api/v1/system/modules').catch(() => ({ modules: {} })),
        apiJSON<any>('/api/v1/graph/plugins').catch(() => ({})),
        apiJSON<any>('/api/v1/wiki/plugins').catch(() => ({})),
        apiJSON<{ drivers: Record<string, any> }>('/api/v1/system/drivers').catch(() => ({ drivers: {} })),
        userLvl >= 2
          ? apiJSON<any>('/api/v1/system/diagnostics').catch(() => null)
          : Promise.resolve(null),
      ])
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
    notify('PostgreSQL 17 检索与 2-Hop GraphRAG 默认配置已保存')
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
        className="relative flex h-[92vh] w-[96vw] max-w-[1240px] flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl sm:h-[88vh] sm:w-[95vw] md:flex-row"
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
              <Settings className="h-3.5 w-3.5 text-[#047857]" />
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
                      ? 'border-[#047857] bg-[#E6F4EE] text-[#065F46]'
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

        {/* Left Settings Navigation (Exact WeKnora Clean Grouped Sidebar on >= 768px) */}
        <aside className="hidden w-[224px] shrink-0 flex-col border-r border-[#EAECEF] bg-[#FAFAFA] md:flex">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#EFEFEF] px-5">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Settings className="h-4 w-4 text-[#047857]" />
              设置
            </span>
            <span className="rounded bg-[#E6F4EE] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#065F46]">⌘,</span>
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
                            ? 'bg-[#E6F4EE] font-semibold text-[#065F46]'
                            : 'text-[#4E5969] hover:bg-[#EFEFEF]/70 hover:text-[#1D2129]'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#047857]' : 'text-[#86909C]'}`} />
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
              <div className="max-w-3xl space-y-6 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">常规与工作台模块显示</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    像 WeKnora 一样按需开关左侧日常工作台入口，关闭不用的模块即可让团队界面极致清爽（所有设置和底层引擎始终保留在本设置弹窗中）。
                  </p>
                </div>

                {/* Default Landing View */}
                <div className="rounded-xl border border-[#E5E7EB] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#1D2129]">打开企坞后的默认首屏</div>
                      <div className="mt-0.5 text-[11px] text-[#86909C]">
                        决定员工每天打开控制台时直接进入哪个日常页面
                      </div>
                    </div>
                    <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-xs">
                      {[
                        { id: 'chat', label: '新对话（推荐）' },
                        { id: 'portal', label: '应用广场' },
                        { id: 'knowledge', label: '知识库' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          onClick={() => {
                            onUpdateWorkspacePrefs({ ...workspacePrefs, defaultHome: opt.id as any })
                            notify(`已将默认首屏设为「${opt.label}」`)
                          }}
                          className={`rounded-md px-3 py-1 font-medium transition ${
                            workspacePrefs.defaultHome === opt.id
                              ? 'bg-white text-[#065F46] shadow-2xs'
                              : 'text-[#4E5969]'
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
                  <div className="text-xs font-semibold text-[#1D2129]">左侧日常导航 · 可插拔模块显隐</div>
                  {[
                    { key: 'showPortal', label: '员工应用广场', desc: '展示已发布的企业智能体卡片、精选技能与快捷指令入口' },
                    { key: 'showWiki', label: '企业 Living Wiki 中心', desc: '知识库活文档 Wiki 与私有代码仓 Semble DeepWiki 门户' },
                    { key: 'showArtifacts', label: '产物文件中心', desc: '集中预览与下载沙箱生成的 Excel / HTML / PDF 报告（支持 RustFS 永久归档）' },
                    { key: 'showAutomations', label: '自动化任务', desc: '定时巡检汇总、运行历史追踪与 HMAC 签名 Webhook 推送' },
                    { key: 'showToolbox', label: '工具箱（技能 / MCP / 指令）', desc: '聚合 Skills 2.0 技能包、MCP 连接器与 `/` 自定义指令模板' },
                  ].map((m) => {
                    const checked = (workspacePrefs as any)[m.key]
                    return (
                      <label
                        key={m.key}
                        className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-[#EAECEF] px-4 py-3 transition hover:border-[#047857]/40 hover:bg-[#FAFAFA]"
                      >
                        <div>
                          <div className="text-xs font-semibold text-[#1D2129]">{m.label}</div>
                          <div className="mt-0.5 text-[11px] text-[#86909C]">{m.desc}</div>
                        </div>
                        <input
                          id={`settings-mod-${m.key}`}
                          name={`settings_mod_${m.key}`}
                          type="checkbox"
                          className="h-4 w-4 accent-[#047857]"
                          checked={checked}
                          onChange={(e) => {
                            onUpdateWorkspacePrefs({ ...workspacePrefs, [m.key]: e.target.checked })
                            notify(`${m.label} 已${e.target.checked ? '显示在' : '隐藏于'}左侧日常栏`)
                          }}
                        />
                      </label>
                    )
                  })}
                </div>

                {/* On-Demand Starter Template Restore (Never Auto-Resurrects on Restart) */}
                <div className="rounded-xl border border-[#A7D7C0] bg-[#F2FAF6] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#065F46]">按需恢复企业示例模板</div>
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
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 text-xs font-medium text-white shadow-xs transition hover:bg-[#065F46]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      恢复示例智能体模板
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 2. PERSONAL MEMORY & CREDENTIALS */}
            {section === 'memory' && <CommandsMemoryPage kbs={kbs} initialTab="memories" hideTabs />}
            {section === 'credentials' && (
              <AssetsPage section="credentials" agents={agents} onReloadGlobal={onReloadGlobal} />
            )}

            {/* 3. ENTERPRISE GOVERNANCE */}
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
                      traceAuditTab === 'traces' ? 'bg-[#E6F4EE] text-[#065F46]' : 'text-[#4E5969] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    对话记录与 Span 追踪
                  </button>
                  <button
                    onClick={() => setTraceAuditTab('audit')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                      traceAuditTab === 'audit' ? 'bg-[#E6F4EE] text-[#065F46]' : 'text-[#4E5969] hover:bg-[#F7F8FA]'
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
              <div className="max-w-3xl space-y-5 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">检索、向量与图谱引擎</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    默认内置 <strong>PostgreSQL 17</strong>（pgvector 1024d 向量 + pg_trgm 中文分词 + RRF/MMR + 2-Hop SQL 递归图谱），天然实现部门级 SQL 硬隔离与低内存稳定运行。
                  </p>
                </div>

                {/* Active Default PG17 Card */}
                <div className="flex items-start justify-between gap-3 rounded-xl border border-[#047857]/30 bg-[#E6F4EE]/45 p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F4EE] text-[#065F46]">
                      <Database className="h-5 w-5" />
                    </div>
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
                        pgvector 1024d + pg_trgm 中文混合检索 + 15 类 LLM 实体图谱 + 2-Hop GraphRAG
                      </div>
                    </div>
                  </div>
                </div>

                {/* Default Retrieval & GraphRAG Parameters */}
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
                      <label htmlFor="settings-graph-hops" className="mb-1 block text-[11px] font-medium text-[#4E5969]">GraphRAG 多跳推理深度</label>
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

                  <label
                    htmlFor="settings-graphrag-auto-fuse"
                    className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5"
                  >
                    <div>
                      <div className="text-xs font-medium text-[#1D2129]">混合检索自动融合 GraphRAG 图谱召回</div>
                      <div className="mt-0.5 text-[11px] text-[#86909C]">
                        开启后，知识库混合搜索将自动把 PG17 递归图谱召回结果与向量/关键词 RRF 融合排序
                      </div>
                    </div>
                    <input
                      id="settings-graphrag-auto-fuse"
                      name="graphrag_auto_fuse"
                      type="checkbox"
                      className="h-4 w-4 accent-[#047857]"
                      checked={!!graphPlugins.graphrag_auto_fuse}
                      onChange={(e) => setGraphPlugins({ ...graphPlugins, graphrag_auto_fuse: e.target.checked })}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={saveDefaultGraphConfig}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 text-xs font-medium text-white hover:bg-[#065F46]"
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
              <div className="max-w-3xl space-y-5 p-7">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2129]">沙箱配置</h2>
                    <p className="mt-1 text-xs text-[#86909C]">
                      默认内置断网 <strong>Docker 沙箱 + 离线 Semble</strong> 代码语义检索（大脑在外、沙盒在内、密钥零入箱）。
                    </p>
                  </div>
                  <button
                    onClick={() => setShowRuntimes((v) => !v)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#047857] hover:text-[#065F46]"
                  >
                    <Box className="h-3.5 w-3.5" />
                    {showRuntimes ? '返回默认配置' : '查看实时活跃容器'}
                  </button>
                </div>

                {showRuntimes ? (
                  <AssetsPage section="runtimes" agents={agents} onReloadGlobal={onReloadGlobal} />
                ) : (
                  <>
                    <div className="flex items-start gap-3 rounded-xl border border-[#047857]/30 bg-[#E6F4EE]/45 p-4">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F4EE] text-[#065F46]">
                        <Box className="h-5 w-5" />
                      </div>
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
                      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5">
                        <div>
                          <div className="text-xs font-semibold text-[#1D2129]">允许在隔离沙箱中执行技能与分析脚本</div>
                          <div className="mt-0.5 text-[11px] text-[#86909C]">
                            开启后智能体可在断网容器内运行 Python/Excel 报表脚本及离线 Semble 代码检索
                          </div>
                        </div>
                        <input
                          id="settings-sandbox-enabled"
                          name="settings_sandbox_enabled"
                          type="checkbox"
                          className="h-4 w-4 accent-[#047857]"
                          checked={sandboxEnabled}
                          onChange={(e) => setSandboxEnabled(e.target.checked)}
                        />
                      </label>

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
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 text-xs font-medium text-white hover:bg-[#065F46]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        保存默认配置
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 5E. DEFAULT WIKI ENGINE (CorpDock Built-in Dual-Source Living Wiki) */}
            {section === 'wiki_engine' && (
              <div className="max-w-3xl space-y-5 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">Living Wiki 与代码 DeepWiki 引擎</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    默认内置 <strong>CorpDock 双源 Wiki 引擎</strong>，统一支撑企业知识库活文档与私有代码仓离线 Semble DeepWiki 合成。
                  </p>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-[#047857]/30 bg-[#E6F4EE]/45 p-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E6F4EE] text-[#065F46]">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#1D2129]">CorpDock 双源 Wiki 引擎</span>
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        DEFAULT
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-[#4E5969]">
                      知识库 Living Wiki + 私有代码仓离线 Semble DeepWiki + Mermaid 架构绘图 + [[双向链接]] + Lint 健康诊断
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

                  <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-medium text-[#1D2129]">自动生成 Mermaid 架构图与流程图</div>
                      <div className="mt-0.5 text-[11px] text-[#86909C]">
                        开启后合成知识库活文档与代码 DeepWiki 时自动插入可交互渲染的 Mermaid 图表
                      </div>
                    </div>
                    <input
                      id="settings-wiki-mermaid"
                      name="settings_wiki_mermaid"
                      type="checkbox"
                      className="h-4 w-4 accent-[#047857]"
                      checked={wikiPlugins.auto_mermaid !== false}
                      onChange={(e) => setWikiPlugins({ ...wikiPlugins, auto_mermaid: e.target.checked })}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={saveDefaultWikiConfig}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 text-xs font-medium text-white hover:bg-[#065F46]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存默认配置
                  </button>
                </div>
              </div>
            )}

            {/* 6. PLATFORM VERSION & HEALTH */}
            {section === 'about' && (
              <div className="max-w-3xl space-y-5 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">版本与平台运行状态</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    CorpDock（企坞）面向 100 人以下中小企业的全链路可插拔企业 AI Agent 工作台 · Apache-2.0 开源协议
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-4 text-xs">
                    <div className="text-[#86909C]">当前版本</div>
                    <div className="mt-1 font-mono text-base font-bold text-[#1D2129]">v{health.version || '0.1.74'}</div>
                    <div className="mt-1 text-[11px] text-[#4E5969]">
                      纯右路 Agentic RAG · 33 内置工具 · OpenAI API 网关 · 部门 RBAC 防火墙 · 只读 SQL · 回归评测 · 三端 IM 主动推送
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-4 text-xs">
                    <div className="text-[#86909C]">后端服务健康状态</div>
                    <div className="mt-1 flex items-center gap-2 text-base font-bold text-[#065F46]">
                      <CheckCircle2 className="h-4 w-4" />
                      {health.status === 'ok' ? '6 容器全栈在线' : '检测中'}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#4E5969]">
                      存储：{health.storage_driver || 'rustfs'} · 解析：{health.parser_driver || 'weknora-docreader'}
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border border-[#EAECEF] p-4">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#1D2129]">
                    <span>当前激活的 10 大可插拔 Go 驱动（Registry）</span>
                    <button
                      onClick={loadPluggableStates}
                      className="inline-flex items-center gap-1 text-[11px] font-normal text-[#065F46] hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" />
                      刷新
                    </button>
                  </div>
                  <div className="space-y-1.5 font-mono text-[11px] text-[#4E5969]">
                    {Object.entries(driversInfo).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2 rounded bg-[#F7F8FA] px-2.5 py-1.5">
                        <span className="text-[#86909C]">{k}</span>
                        <span className="truncate font-medium text-[#1D2129]">{String(v)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                {diagInfo && (
                  <div className="rounded-xl border border-[#A7D7C0] bg-[#F2FAF6]/65 p-4 text-xs">
                    <div className="mb-2.5 flex items-center justify-between font-semibold text-[#065F46]">
                      <span>PostgreSQL 17 性能索引与 Go 控制面实时诊断</span>
                      <span className="font-mono text-[10px] font-normal text-[#4E5969]">
                        {diagInfo.go_version} · auth_mode={diagInfo.auth_mode}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <div className="rounded-lg border border-[#EAECEF] bg-white p-2.5">
                        <div className="text-[10px] text-[#86909C]">PG17 活跃索引</div>
                        <div className="mt-0.5 font-mono text-sm font-bold text-[#065F46]">
                          {diagInfo.postgres?.total_indexes ?? '-'} 个
                        </div>
                        <div className="text-[10px] text-[#047857]">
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
                      <div className="mt-3.5 space-y-2 border-t border-[#A7D7C0]/60 pt-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-[#065F46]">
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
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  ck.status === 'pass'
                                    ? 'bg-[#E6F4EE] text-[#065F46]'
                                    : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {ck.status === 'pass' ? '✓ 就绪' : '建议加固'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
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
                        className="shrink-0 rounded-lg border border-[#047857]/40 bg-[#E6F4EE] px-2.5 py-1 text-[11px] font-medium text-[#065F46] hover:bg-[#D1FAE5]"
                      >
                        复制 Prometheus YAML
                      </button>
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
