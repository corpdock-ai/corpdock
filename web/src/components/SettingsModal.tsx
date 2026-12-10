import { useEffect, useState } from 'react'
import {
  Activity,
  BookOpen,
  Box,
  Brain,
  CheckCircle2,
  Coins,
  Cpu,
  Database,
  FileSearch,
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
import AssetsPage from './AssetsPage'
import BillingPage from './BillingPage'
import CommandsMemoryPage from './CommandsMemoryPage'
import EnterprisePage from './EnterprisePage'
import ModelsPage from './ModelsPage'
import SecurityCenterPage from './SecurityCenterPage'
import StorageCenterPage from './StorageCenterPage'
import TracesPage from './TracesPage'

export interface WorkspaceModulePrefs {
  showPortal: boolean
  showWiki: boolean
  showArtifacts: boolean
  showAutomations: boolean
  showToolbox: boolean
  defaultHome: 'chat' | 'portal' | 'knowledge'
}

export const DEFAULT_WORKSPACE_PREFS: WorkspaceModulePrefs = {
  showPortal: true,
  showWiki: true,
  showArtifacts: true,
  showAutomations: true,
  showToolbox: true,
  defaultHome: 'chat',
}

export type SettingsSectionId =
  | 'general'
  | 'memory'
  | 'credentials'
  | 'org'
  | 'billing'
  | 'security'
  | 'traces_audit'
  | 'models'
  | 'channels'
  | 'vectorstore'
  | 'parser'
  | 'storage'
  | 'sandbox'
  | 'wiki_engine'
  | 'about'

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
  onReloadGlobal: () => void
  onOpenSessionInChat: (sessionId: string, agentId?: string) => void
}

const SETTINGS_GROUPS: Array<{
  title: string
  items: Array<{ id: SettingsSectionId; label: string; icon: any }>
}> = [
  {
    title: '工作台与个人',
    items: [
      { id: 'general', label: '常规与模块显示', icon: Sliders },
      { id: 'memory', label: '我的长期记忆', icon: Brain },
      { id: 'credentials', label: '凭据保险库', icon: KeyRound },
    ],
  },
  {
    title: '企业治理',
    items: [
      { id: 'org', label: '组织与三端账号', icon: Users },
      { id: 'billing', label: '计费与企业积分', icon: Coins },
      { id: 'security', label: '安全与权限策略', icon: ShieldCheck },
      { id: 'traces_audit', label: '对话追踪与审计', icon: Activity },
    ],
  },
  {
    title: '模型',
    items: [{ id: 'models', label: '模型管理', icon: Cpu }],
  },
  {
    title: '发布与集成',
    items: [{ id: 'channels', label: 'IM 与网页嵌入', icon: Radio }],
  },
  {
    title: '数据与扩展',
    items: [
      { id: 'vectorstore', label: '检索与图谱引擎', icon: Database },
      { id: 'parser', label: '文档解析引擎', icon: FileSearch },
      { id: 'storage', label: '存储引擎', icon: HardDrive },
      { id: 'sandbox', label: '沙箱配置', icon: Box },
      { id: 'wiki_engine', label: 'Wiki 引擎', icon: BookOpen },
    ],
  },
  {
    title: '平台',
    items: [{ id: 'about', label: '版本与系统状态', icon: Info }],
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
  onReloadGlobal,
  onOpenSessionInChat,
}: Props) {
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

  // Default Engine Config States
  const [sandboxEnabled, setSandboxEnabled] = useState(true)
  const [sandboxImage, setSandboxImage] = useState('corpdock/sandbox:latest')
  const [sandboxCpu, setSandboxCpu] = useState(0.5)
  const [sandboxMemMB, setSandboxMemMB] = useState(512)
  const [sandboxIdleMins, setSandboxIdleMins] = useState(15)
  const [showRuntimes, setShowRuntimes] = useState(false)
  const [parserEndpoint, setParserEndpoint] = useState('docreader:50051')
  const [parserInfo, setParserInfo] = useState<any>(null)
  const [testingParser, setTestingParser] = useState(false)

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
      const [mRes, gRes, wRes, dRes, pRes] = await Promise.all([
        apiJSON<{ modules: Record<string, any> }>('/api/v1/system/modules').catch(() => ({ modules: {} })),
        apiJSON<any>('/api/v1/graph/plugins').catch(() => ({})),
        apiJSON<any>('/api/v1/wiki/plugins').catch(() => ({})),
        apiJSON<{ drivers: Record<string, any> }>('/api/v1/system/drivers').catch(() => ({ drivers: {} })),
        apiJSON<{ driver?: string; info?: any }>('/api/v1/parser/info').catch(() => ({ info: null })),
      ])
      const mods: Record<string, any> = mRes.modules || {}
      setModulesCfg(mods)
      setParserEndpoint(mods.doc_parser?.endpoint || 'docreader:50051')
      setParserInfo(pRes?.info || null)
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
    } catch {}
  }

  async function testDocParserConnection() {
    setTestingParser(true)
    try {
      const res = await apiJSON<any>('/api/v1/parser/test', {
        method: 'POST',
        body: JSON.stringify({ endpoint: parserEndpoint }),
      })
      setParserInfo(res)
      if (res?.ok) {
        notify(`WeKnora DocReader 在线（${res.version || 'ready'} · ${res.latency_ms}ms）`)
      } else {
        notify(`探测失败：${res?.error || '无法连接 gRPC 服务'}`)
      }
    } catch (e: any) {
      notify(`探测异常：${e?.message || '请求失败'}`)
    } finally {
      setTestingParser(false)
    }
  }

  useEffect(() => {
    if (open) {
      loadPluggableStates()
    }
  }, [open, section])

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

  async function saveDocParser(endpoint: string) {
    const next = {
      ...modulesCfg,
      doc_parser: {
        ...(modulesCfg.doc_parser || {}),
        active: 'weknora-docreader',
        endpoint: endpoint.trim() || 'docreader:50051',
        options: ['weknora-docreader'],
      },
    }
    await apiJSON('/api/v1/system/modules', { method: 'PUT', body: JSON.stringify(next) })
    setModulesCfg(next)
    notify('WeKnora DocReader 端点配置已保存')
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
        className="relative flex h-[88vh] w-[95vw] max-w-[1240px] overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {toast && (
          <div className="fixed right-8 bottom-8 z-[60] inline-flex items-center gap-1.5 rounded-xl bg-[#1D2129] px-4 py-2.5 text-xs text-white shadow-lg">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            {toast}
          </div>
        )}

        {/* Left Settings Navigation (Exact WeKnora Clean Grouped Sidebar) */}
        <aside className="flex w-[224px] shrink-0 flex-col border-r border-[#E5E7EB] bg-[#FAFAFA]">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#EFEFEF] px-5">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Settings className="h-4 w-4 text-[#165DFF]" />
              设置
            </span>
            <span className="rounded bg-[#EDF2FE] px-1.5 py-0.5 font-mono text-[10px] text-[#165DFF]">⌘,</span>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3.5">
            {SETTINGS_GROUPS.map((grp) => (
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
                            ? 'bg-[#EDF2FE] font-semibold text-[#165DFF]'
                            : 'text-[#4E5969] hover:bg-[#EFEFEF]/70 hover:text-[#1D2129]'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#165DFF]' : 'text-[#86909C]'}`} />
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
            onClick={onClose}
            className="absolute top-3.5 right-4 z-10 rounded-lg p-1.5 text-[#86909C] transition hover:bg-[#F2F3F5] hover:text-[#1D2129]"
            title="关闭设置 (ESC)"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="min-h-0 flex-1 overflow-y-auto">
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
                              ? 'bg-white text-[#165DFF] shadow-2xs'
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
                        className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] px-4 py-3 transition hover:border-[#165DFF]/40 hover:bg-[#FAFAFA]"
                      >
                        <div>
                          <div className="text-xs font-semibold text-[#1D2129]">{m.label}</div>
                          <div className="mt-0.5 text-[11px] text-[#86909C]">{m.desc}</div>
                        </div>
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[#165DFF]"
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
                      traceAuditTab === 'traces' ? 'bg-[#EDF2FE] text-[#165DFF]' : 'text-[#4E5969] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    对话记录与 Span 追踪
                  </button>
                  <button
                    onClick={() => setTraceAuditTab('audit')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                      traceAuditTab === 'audit' ? 'bg-[#EDF2FE] text-[#165DFF]' : 'text-[#4E5969] hover:bg-[#F7F8FA]'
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
                <div className="flex items-start justify-between gap-3 rounded-xl border border-[#165DFF]/30 bg-[#EDF2FE]/40 p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FE] text-[#165DFF]">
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
                      <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">知识图谱默认抽取模式</label>
                      <select
                        value={graphPlugins.default_mode || 'llm'}
                        onChange={(e) => setGraphPlugins({ ...graphPlugins, default_mode: e.target.value })}
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value="llm">LLM 15 类企业实体深度抽取（推荐）</option>
                        <option value="rule">轻量离线规则抽取（零 Token 消耗）</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">GraphRAG 多跳推理深度</label>
                      <select
                        value={Number(graphPlugins.max_hops) || 2}
                        onChange={(e) => setGraphPlugins({ ...graphPlugins, max_hops: Number(e.target.value) })}
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value={1}>1-Hop（直接关联实体）</option>
                        <option value={2}>2-Hop（跨实体两跳推理 · 推荐）</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-medium text-[#1D2129]">混合检索自动融合 GraphRAG 图谱召回</div>
                      <div className="mt-0.5 text-[11px] text-[#86909C]">
                        开启后，知识库混合搜索将自动把 PG17 递归图谱召回结果与向量/关键词 RRF 融合排序
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#165DFF]"
                      checked={!!graphPlugins.graphrag_auto_fuse}
                      onChange={(e) => setGraphPlugins({ ...graphPlugins, graphrag_auto_fuse: e.target.checked })}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={saveDefaultGraphConfig}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white hover:bg-[#0E42D2]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存默认配置
                  </button>
                </div>
              </div>
            )}

            {/* 5B. DEFAULT DOCUMENT PARSER ENGINE (Official Standalone WeKnora DocReader MIT gRPC) */}
            {section === 'parser' && (
              <div className="max-w-3xl space-y-5 p-7">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2129]">文档解析引擎</h2>
                    <p className="mt-1 text-xs text-[#86909C]">
                      默认内置腾讯开源 MIT 协议独立镜像 <strong>WeKnora DocReader (gRPC :50051)</strong>，支持 PDF / Word / Excel / PPT / XMind / EPUB / 图片 OCR，抽取图片自动归档至对象存储。
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={testingParser}
                    onClick={testDocParserConnection}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${testingParser ? 'animate-spin' : ''}`} />
                    {testingParser ? '探测中...' : '探测连通性'}
                  </button>
                </div>

                {/* Active Default WeKnora DocReader Card + Live Status */}
                <div
                  className={`rounded-xl border p-4 text-xs ${
                    parserInfo?.ok
                      ? 'border-emerald-200 bg-emerald-50/50 text-emerald-950'
                      : 'border-amber-200 bg-amber-50/60 text-amber-950'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#165DFF] shadow-2xs">
                        <FileSearch className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#1D2129]">WeKnora DocReader (MIT 独立镜像)</span>
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            DEFAULT
                          </span>
                          <span className="inline-flex items-center gap-1 font-medium">
                            <span className={`h-1.5 w-1.5 rounded-full ${parserInfo?.ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                            {parserInfo?.ok ? `WeKnora DocReader 在线 · ${parserInfo.endpoint}` : '未连通'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[#4E5969]">
                          PDF / Office / XMind / EPUB / 图片 OCR · gRPC 流式传输 · 内嵌图片直存 RustFS
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      {parserInfo?.version && (
                        <span className="rounded bg-white px-2 py-0.5 text-[#1D2129]">{parserInfo.version}</span>
                      )}
                      {typeof parserInfo?.latency_ms === 'number' && (
                        <span className="text-[#4E5969]">{parserInfo.latency_ms} ms</span>
                      )}
                    </div>
                  </div>
                  {parserInfo?.ok && Array.isArray(parserInfo.engines) && parserInfo.engines.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {parserInfo.engines.map((eng: any) => (
                        <span
                          key={eng.name}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${
                            eng.available
                              ? 'border-emerald-200 bg-white text-emerald-800'
                              : 'border-gray-200 bg-white/60 text-gray-500'
                          }`}
                          title={eng.unavailable_reason || eng.description || ''}
                        >
                          <span className="font-mono font-semibold">{eng.name}</span>
                          {Array.isArray(eng.file_types) && eng.file_types.length > 0 && (
                            <span className="text-[10px] text-[#86909C]">
                              ({eng.file_types.slice(0, 8).join(', ')}
                              {eng.file_types.length > 8 ? ` +${eng.file_types.length - 8}` : ''})
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  ) : (
                    parserInfo?.error && (
                      <div className="mt-2 font-mono text-[11px] text-amber-800">{parserInfo.error}</div>
                    )
                  )}
                </div>

                {/* Default DocReader Endpoint Config */}
                <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-5">
                  <div className="text-xs font-semibold text-[#1D2129]">默认 gRPC 服务配置</div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">gRPC 服务端点地址</label>
                    <input
                      value={parserEndpoint}
                      onChange={(e) => setParserEndpoint(e.target.value)}
                      placeholder="docreader:50051"
                      className="h-8 w-full max-w-md rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                    />
                  </div>
                  <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900">
                    上游镜像一键升级（无需改代码，自动跟进最新格式与 OCR 优化）：
                    <code className="ml-1 rounded bg-white px-1.5 py-0.5 font-mono text-[10px]">
                      docker compose pull docreader && docker compose up -d docreader
                    </code>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => saveDocParser(parserEndpoint)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white hover:bg-[#0E42D2]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      保存默认配置
                    </button>
                    <button
                      type="button"
                      disabled={testingParser}
                      onClick={testDocParserConnection}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
                    >
                      测试 gRPC 连接
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 5C. DEFAULT OBJECT STORAGE ENGINE (Direct RustFS / S3 Configuration & Browser) */}
            {section === 'storage' && <StorageCenterPage />}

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
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF]"
                  >
                    <Box className="h-3.5 w-3.5" />
                    {showRuntimes ? '返回默认配置' : '查看实时活跃容器'}
                  </button>
                </div>

                {showRuntimes ? (
                  <AssetsPage section="runtimes" agents={agents} onReloadGlobal={onReloadGlobal} />
                ) : (
                  <>
                    <div className="flex items-start gap-3 rounded-xl border border-[#165DFF]/30 bg-[#EDF2FE]/40 p-4">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FE] text-[#165DFF]">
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
                          type="checkbox"
                          className="h-4 w-4 accent-[#165DFF]"
                          checked={sandboxEnabled}
                          onChange={(e) => setSandboxEnabled(e.target.checked)}
                        />
                      </label>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">默认沙箱镜像</label>
                          <input
                            value={sandboxImage}
                            onChange={(e) => setSandboxImage(e.target.value)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">闲置自动回收（分钟）</label>
                          <input
                            type="number"
                            min={1}
                            value={sandboxIdleMins}
                            onChange={(e) => setSandboxIdleMins(Number(e.target.value) || 15)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">单容器 CPU 上限（核）</label>
                          <input
                            type="number"
                            step="0.5"
                            min={0.5}
                            value={sandboxCpu}
                            onChange={(e) => setSandboxCpu(Number(e.target.value) || 0.5)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">单容器内存上限（MB）</label>
                          <input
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
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white hover:bg-[#0E42D2]"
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

                <div className="flex items-start gap-3 rounded-xl border border-[#165DFF]/30 bg-[#EDF2FE]/40 p-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FE] text-[#165DFF]">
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
                    <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">默认文档生成粒度</label>
                    <select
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
                      type="checkbox"
                      className="h-4 w-4 accent-[#165DFF]"
                      checked={wikiPlugins.auto_mermaid !== false}
                      onChange={(e) => setWikiPlugins({ ...wikiPlugins, auto_mermaid: e.target.checked })}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={saveDefaultWikiConfig}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white hover:bg-[#0E42D2]"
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
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-xs">
                    <div className="text-[#86909C]">当前版本</div>
                    <div className="mt-1 font-mono text-base font-bold text-[#1D2129]">v1.3.0</div>
                    <div className="mt-1 text-[11px] text-[#4E5969]">
                      逐字真流式 SSE + 独立 WeKnora DocReader (MIT gRPC)
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-xs">
                    <div className="text-[#86909C]">后端服务健康状态</div>
                    <div className="mt-1 flex items-center gap-2 text-base font-bold text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      {health.status === 'ok' ? '5 容器全栈在线' : '检测中'}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#4E5969]">
                      存储：{health.storage_driver || 'rustfs'} · 解析：{health.parser_driver || 'weknora-docreader'}
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E7EB] p-4">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#1D2129]">
                    <span>当前激活的 7 大可插拔 Go 驱动（Registry）</span>
                    <button
                      onClick={loadPluggableStates}
                      className="inline-flex items-center gap-1 text-[11px] font-normal text-[#165DFF]"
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
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
