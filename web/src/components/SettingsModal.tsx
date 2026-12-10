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
  Plus,
  Radio,
  RefreshCw,
  Save,
  Server,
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
  formatBytes,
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

  // Pluggable Engine States
  const [modulesCfg, setModulesCfg] = useState<Record<string, any>>({})
  const [ragPlugins, setRagPlugins] = useState<any>({})
  const [graphPlugins, setGraphPlugins] = useState<any>({})
  const [wikiPlugins, setWikiPlugins] = useState<any>({})
  const [storageSummary, setStorageSummary] = useState<any>(null)
  const [driversInfo, setDriversInfo] = useState<Record<string, any>>({})

  // Inline Add / Expand drawers inside WeKnora-style card views
  const [addEnginePanel, setAddEnginePanel] = useState<string>('')
  const [showFullStorage, setShowFullStorage] = useState(false)
  const [sandboxFilter, setSandboxFilter] = useState<'all' | 'docker' | 'e2b' | 'opensandbox'>('all')
  const [sandboxEnabled, setSandboxEnabled] = useState(true)
  const [showRuntimes, setShowRuntimes] = useState(false)
  const [parserEndpoint, setParserEndpoint] = useState('docreader:50051')
  const [parserChoice, setParserChoice] = useState('weknora-docreader')
  const [parserInfo, setParserInfo] = useState<any>(null)
  const [testingParser, setTestingParser] = useState(false)
  const [testMsg, setTestMsg] = useState('')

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
      const [mRes, rRes, gRes, wRes, sRes, dRes, pRes] = await Promise.all([
        apiJSON<{ modules: Record<string, any> }>('/api/v1/system/modules').catch(() => ({ modules: {} })),
        apiJSON<any>('/api/v1/rag/plugins').catch(() => ({})),
        apiJSON<any>('/api/v1/graph/plugins').catch(() => ({})),
        apiJSON<any>('/api/v1/wiki/plugins').catch(() => ({})),
        apiJSON<any>('/api/v1/storage/settings').catch(() => null),
        apiJSON<{ drivers: Record<string, any> }>('/api/v1/system/drivers').catch(() => ({ drivers: {} })),
        apiJSON<{ driver?: string; info?: any }>('/api/v1/parser/info').catch(() => ({ info: null })),
      ])
      const mods: Record<string, any> = mRes.modules || {}
      setModulesCfg(mods)
      const activeParser = mods.doc_parser?.active
      setParserChoice(activeParser && activeParser !== 'markitdown' ? activeParser : 'weknora-docreader')
      setParserEndpoint(mods.doc_parser?.endpoint || 'docreader:50051')
      setParserInfo(pRes?.info || null)
      setRagPlugins(rRes || {})
      setGraphPlugins(gRes || {})
      setWikiPlugins(wRes || {})
      setStorageSummary(sRes)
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
      setAddEnginePanel('')
      setTestMsg('')
      loadPluggableStates()
    }
  }, [open, section])

  if (!open) return null

  async function saveDocParser(driver: string, endpoint: string) {
    const next = {
      ...modulesCfg,
      doc_parser: {
        ...(modulesCfg.doc_parser || {}),
        active: driver,
        endpoint,
        options: ['weknora-docreader', 'mineru', 'docling'],
      },
    }
    await apiJSON('/api/v1/system/modules', { method: 'PUT', body: JSON.stringify(next) })
    setModulesCfg(next)
    setParserChoice(driver)
    setAddEnginePanel('')
    notify(`文档解析引擎已切换为 ${driver}`)
  }

  async function saveVectorOrGraphEngine(kind: 'lightrag' | 'ragflow' | 'rerank') {
    if (kind === 'lightrag') {
      await apiJSON('/api/v1/graph/plugins', {
        method: 'PUT',
        body: JSON.stringify({ ...graphPlugins, lightrag_enabled: true }),
      })
      notify('已启用并保存 HKUDS/LightRAG 外部图谱引擎')
    } else if (kind === 'ragflow') {
      await apiJSON('/api/v1/rag/plugins', {
        method: 'PUT',
        body: JSON.stringify({ ...ragPlugins, ragflow_enabled: true }),
      })
      notify('已启用并保存外部 RAGFlow 检索引擎')
    } else if (kind === 'rerank') {
      await apiJSON('/api/v1/rag/plugins', {
        method: 'PUT',
        body: JSON.stringify({ ...ragPlugins, rerank_enabled: true }),
      })
      notify('已启用并保存外部 Rerank 精排模型')
    }
    setAddEnginePanel('')
    loadPluggableStates()
  }

  async function saveWikiPlugin(externalEnabled: boolean, baseUrl: string) {
    const next = { ...wikiPlugins, deepwiki_external_enabled: externalEnabled, deepwiki_base_url: baseUrl }
    await apiJSON('/api/v1/wiki/plugins', { method: 'PUT', body: JSON.stringify(next) })
    setWikiPlugins(next)
    setAddEnginePanel('')
    notify('Wiki 引擎配置已保存')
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
                          setShowFullStorage(false)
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

            {/* 5A. PLUGGABLE VECTOR / RETRIEVAL & GRAPH ENGINES (WeKnora Card Paradigm!) */}
            {section === 'vectorstore' && (
              <div className="max-w-4xl space-y-5 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">检索、向量与图谱引擎</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    注册和管理用于知识库搜索的向量数据库、2-Hop GraphRAG 图谱引擎及外部精排插件。默认开箱即用 PG17，按需插拔 LightRAG / RAGFlow / Rerank。
                  </p>
                </div>

                <div className="text-xs font-semibold text-[#1D2129]">已配置引擎实例</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {/* Active Default PG17 Card */}
                  <div className="flex items-start gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA]/80 p-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FE] text-[#165DFF]">
                      <Database className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#1D2129]">PostgreSQL 17</span>
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          DEFAULT
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#86909C]">pgvector 1024d + pg_trgm + 2-Hop GraphRAG</div>
                    </div>
                  </div>

                  {graphPlugins.lightrag_enabled && (
                    <div className="flex items-start justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#1D2129]">HKUDS / LightRAG</span>
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                            已启用
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#4E5969]">{graphPlugins.lightrag_base_url}</div>
                      </div>
                      <button
                        onClick={() => setAddEnginePanel('lightrag')}
                        className="text-xs text-[#165DFF] hover:underline"
                      >
                        配置
                      </button>
                    </div>
                  )}

                  {ragPlugins.ragflow_enabled && (
                    <div className="flex items-start justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/40 p-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#1D2129]">RAGFlow 外部检索</span>
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                            已启用
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#4E5969]">{ragPlugins.ragflow_base_url}</div>
                      </div>
                      <button
                        onClick={() => setAddEnginePanel('ragflow')}
                        className="text-xs text-[#165DFF] hover:underline"
                      >
                        配置
                      </button>
                    </div>
                  )}

                  {ragPlugins.rerank_enabled && (
                    <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#1D2129]">外部 Rerank 精排</span>
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                            已启用
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#4E5969]">{ragPlugins.rerank_model}</div>
                      </div>
                      <button
                        onClick={() => setAddEnginePanel('rerank')}
                        className="text-xs text-[#165DFF] hover:underline"
                      >
                        配置
                      </button>
                    </div>
                  )}

                  {/* Dashed "+ Add Engine" Card (WeKnora signature UX) */}
                  <button
                    type="button"
                    onClick={() => setAddEnginePanel(addEnginePanel ? '' : 'picker')}
                    className="flex min-h-[78px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#D1D5DB] bg-white p-4 text-xs font-medium text-[#4E5969] transition hover:border-[#165DFF] hover:bg-[#EDF2FE]/30 hover:text-[#165DFF]"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-50 text-emerald-600">
                      <Plus className="h-4 w-4" />
                    </span>
                    添加 / 配置外部引擎（LightRAG · RAGFlow · Rerank）
                  </button>
                </div>

                {addEnginePanel && (
                  <div className="space-y-4 rounded-xl border border-[#165DFF]/25 bg-[#F7F8FA] p-4">
                    <div className="flex flex-wrap gap-2">
                      {[
                        { id: 'lightrag', label: 'HKUDS / LightRAG (图谱)' },
                        { id: 'ragflow', label: 'RAGFlow (企业外接库)' },
                        { id: 'rerank', label: 'BGE-Reranker (重排 API)' },
                      ].map((t) => (
                        <button
                          key={t.id}
                          onClick={() => setAddEnginePanel(t.id)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                            addEnginePanel === t.id || (addEnginePanel === 'picker' && t.id === 'lightrag')
                              ? 'bg-[#165DFF] text-white'
                              : 'border border-[#E5E7EB] bg-white text-[#4E5969]'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    {(addEnginePanel === 'lightrag' || addEnginePanel === 'picker') && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">LightRAG Server URL</label>
                          <input
                            value={graphPlugins.lightrag_base_url || ''}
                            onChange={(e) => setGraphPlugins({ ...graphPlugins, lightrag_base_url: e.target.value })}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                            placeholder="http://lightrag:9621"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">API Key（可选）</label>
                          <input
                            type="password"
                            value={graphPlugins.lightrag_api_key || ''}
                            onChange={(e) => setGraphPlugins({ ...graphPlugins, lightrag_api_key: e.target.value })}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div className="flex items-center gap-2 sm:col-span-2">
                          <button
                            onClick={() => saveVectorOrGraphEngine('lightrag')}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white"
                          >
                            <Save className="h-3.5 w-3.5" />
                            启用并保存 LightRAG
                          </button>
                          <span className="font-mono text-[10px] text-[#86909C]">
                            旁路启动：docker compose -f docker-compose.yml -f docker-compose.lightrag.yml up -d
                          </span>
                        </div>
                      </div>
                    )}

                    {addEnginePanel === 'ragflow' && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">RAGFlow Endpoint</label>
                          <input
                            value={ragPlugins.ragflow_base_url || ''}
                            onChange={(e) => setRagPlugins({ ...ragPlugins, ragflow_base_url: e.target.value })}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">RAGFlow API Key</label>
                          <input
                            type="password"
                            value={ragPlugins.ragflow_api_key || ''}
                            onChange={(e) => setRagPlugins({ ...ragPlugins, ragflow_api_key: e.target.value })}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <button
                            onClick={() => saveVectorOrGraphEngine('ragflow')}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white"
                          >
                            <Save className="h-3.5 w-3.5" />
                            启用并保存 RAGFlow
                          </button>
                        </div>
                      </div>
                    )}

                    {addEnginePanel === 'rerank' && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">Rerank API URL</label>
                          <input
                            value={ragPlugins.rerank_base_url || ''}
                            onChange={(e) => setRagPlugins({ ...ragPlugins, rerank_base_url: e.target.value })}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">Model ID</label>
                          <input
                            value={ragPlugins.rerank_model || ''}
                            onChange={(e) => setRagPlugins({ ...ragPlugins, rerank_model: e.target.value })}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <button
                            onClick={() => saveVectorOrGraphEngine('rerank')}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white"
                          >
                            <Save className="h-3.5 w-3.5" />
                            启用并保存 Reranker
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 5B. PLUGGABLE DOCUMENT PARSER ENGINE (Official Standalone WeKnora DocReader MIT + MinerU + Docling) */}
            {section === 'parser' && (
              <div className="max-w-4xl space-y-5 p-7">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2129]">文档解析引擎</h2>
                    <p className="mt-1 text-xs text-[#86909C]">
                      全量接入腾讯开源 MIT 协议独立镜像 <strong>WeKnora DocReader (gRPC :50051)</strong>，零 Python 维护负担，支持 PDF / Word / Excel / PPT / XMind / EPUB / 图片 OCR，提取图片自动归档至 RustFS / 云端 OSS。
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

                {/* Live WeKnora DocReader gRPC Status Banner */}
                <div
                  className={`rounded-xl border px-4 py-3 text-xs ${
                    parserInfo?.ok
                      ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                      : 'border-amber-200 bg-amber-50/70 text-amber-900'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold">
                      <span
                        className={`h-2 w-2 rounded-full ${parserInfo?.ok ? 'bg-emerald-500' : 'bg-amber-500'}`}
                      />
                      <span>
                        {parserInfo?.ok
                          ? `WeKnora DocReader 在线 · ${parserInfo.endpoint}`
                          : `WeKnora DocReader 暂未连通（${parserInfo?.endpoint || parserEndpoint}）`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      {parserInfo?.version && (
                        <span className="rounded bg-white/80 px-2 py-0.5 text-[#1D2129]">{parserInfo.version}</span>
                      )}
                      {typeof parserInfo?.latency_ms === 'number' && (
                        <span className="text-[#4E5969]">{parserInfo.latency_ms} ms</span>
                      )}
                    </div>
                  </div>
                  {parserInfo?.ok && Array.isArray(parserInfo.engines) && parserInfo.engines.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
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
                      <div className="mt-1 font-mono text-[11px] text-amber-800">{parserInfo.error}</div>
                    )
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  {[
                    {
                      id: 'weknora-docreader',
                      name: 'WeKnora DocReader (MIT 官方镜像)',
                      sub: '内置默认 · PDF/Office/XMind/OCR · gRPC :50051 · 图片直存 RustFS',
                      endpointHint: 'docreader:50051',
                    },
                    {
                      id: 'mineru',
                      name: 'MinerU (外接 GPU 版面恢复)',
                      sub: '超复杂双栏学术论文与公式扫描件外接 HTTP 端点',
                      endpointHint: 'http://mineru:8000',
                    },
                    {
                      id: 'docling',
                      name: 'Docling (IBM 外接解析)',
                      sub: '可选外接 IBM Docling 企业表格结构提取服务',
                      endpointHint: 'http://docling:5001',
                    },
                  ].map((p) => {
                    const isActive = parserChoice === p.id
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setParserChoice(p.id)
                          setParserEndpoint(p.endpointHint)
                          setAddEnginePanel(p.id)
                        }}
                        className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
                          isActive
                            ? 'border-[#165DFF] bg-[#EDF2FE]/50'
                            : 'border-[#E5E7EB] bg-white hover:border-[#165DFF]/40 hover:bg-[#FAFAFA]'
                        }`}
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EDF2FE] text-[#165DFF]">
                          <FileSearch className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-[#1D2129]">{p.name}</span>
                            {isActive && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                DEFAULT
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[11px] text-[#86909C]">{p.sub}</div>
                        </div>
                      </button>
                    )
                  })}
                </div>

                <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">已选解析引擎</label>
                      <input
                        value={parserChoice}
                        readOnly
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">服务端点地址（gRPC 或 HTTP）</label>
                      <input
                        value={parserEndpoint}
                        onChange={(e) => setParserEndpoint(e.target.value)}
                        placeholder="docreader:50051 或 http://mineru:8000"
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900">
                    上游镜像一键升级（无需改一行代码，自动紧跟腾讯 WeKnora DocReader 新格式与 OCR 优化）：
                    <code className="ml-1 rounded bg-white px-1.5 py-0.5 font-mono text-[10px]">
                      docker compose pull docreader && docker compose up -d docreader
                    </code>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <button
                      onClick={() => saveDocParser(parserChoice, parserEndpoint)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white hover:bg-[#0E42D2]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      设为默认解析引擎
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

            {/* 5C. PLUGGABLE OBJECT STORAGE ENGINE (WeKnora Card Summary -> Expand Full RustFS/S3/OSS Manager) */}
            {section === 'storage' && (
              <div>
                {!showFullStorage ? (
                  <div className="max-w-4xl space-y-5 p-7">
                    <div>
                      <h2 className="text-lg font-semibold text-[#1D2129]">存储引擎</h2>
                      <p className="mt-1 text-xs text-[#86909C]">
                        管理知识库原文件、沙箱交付产物、技能 ZIP 与私有代码仓包使用的对象存储实例；支持一键热切换并无痛迁移至阿里云 OSS / 腾讯云 COS / AWS S3。
                      </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setShowFullStorage(true)}
                        className="flex items-start justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4 text-left transition hover:border-[#165DFF]"
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FE] text-[#165DFF]">
                            <Server className="h-5 w-5" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-[#1D2129]">
                                {storageSummary?.settings?.provider === 'rustfs'
                                  ? 'RustFS (内置本地 S3)'
                                  : storageSummary?.settings?.provider || 'RustFS'}
                              </span>
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                默认
                              </span>
                            </div>
                            <div className="mt-0.5 text-xs text-[#86909C]">
                              {storageSummary?.active_driver || 'rustfs (rustfs:9000/corpdock)'} ·{' '}
                              {storageSummary?.stats?.total_objects ?? 0} 个对象（
                              {formatBytes(storageSummary?.stats?.total_bytes ?? 0)}）
                            </div>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowFullStorage(true)}
                        className="flex min-h-[82px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#D1D5DB] bg-white p-4 text-xs font-medium text-[#4E5969] transition hover:border-[#165DFF] hover:bg-[#EDF2FE]/30 hover:text-[#165DFF]"
                      >
                        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-50 text-emerald-600">
                          <Plus className="h-4 w-4" />
                        </span>
                        添加云存储实例 / 一键迁云 / 浏览对象桶
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between border-b border-[#F2F3F5] px-6 py-2.5 text-xs">
                      <button
                        onClick={() => setShowFullStorage(false)}
                        className="font-medium text-[#165DFF] hover:underline"
                      >
                        ← 返回存储引擎卡片总览
                      </button>
                    </div>
                    <StorageCenterPage />
                  </div>
                )}
              </div>
            )}

            {/* 5D. PLUGGABLE SANDBOX CONFIG (Exact WeKnora Sandbox Layout!) */}
            {section === 'sandbox' && (
              <div className="max-w-4xl space-y-5 p-7">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1D2129]">沙箱配置</h2>
                    <p className="mt-1 text-xs text-[#86909C]">
                      配置智能体运行代码脚本与 Semble 离线语义代码检索的隔离环境（大脑在外、沙盒在内、密钥零入箱）。
                    </p>
                  </div>
                  <button
                    onClick={() => setShowRuntimes((v) => !v)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF]"
                  >
                    <Box className="h-3.5 w-3.5" />
                    {showRuntimes ? '返回沙箱卡片' : '查看实时活跃容器'}
                  </button>
                </div>

                {showRuntimes ? (
                  <AssetsPage section="runtimes" agents={agents} onReloadGlobal={onReloadGlobal} />
                ) : (
                  <>
                    <div className="flex items-center justify-between rounded-xl border border-[#E5E7EB] px-4 py-3.5">
                      <div>
                        <div className="text-xs font-semibold text-[#1D2129]">允许在隔离沙箱中执行技能与分析脚本</div>
                        <div className="mt-0.5 text-[11px] text-[#86909C]">
                          开启后智能体可在断网 Docker 沙箱运行 Python/Excel 报表脚本及离线 MinishLab Semble 代码搜索
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[#165DFF]"
                        checked={sandboxEnabled}
                        onChange={(e) => {
                          setSandboxEnabled(e.target.checked)
                          notify(e.target.checked ? '已开启沙箱执行能力' : '已暂停沙箱脚本执行')
                        }}
                      />
                    </div>

                    <div className="flex items-center gap-4 border-b border-[#F2F3F5] pb-2 text-xs">
                      {[
                        { id: 'all', label: '全部', cnt: 1 },
                        { id: 'docker', label: 'Docker + Semble', cnt: 1 },
                        { id: 'e2b', label: 'E2B', cnt: 0 },
                        { id: 'opensandbox', label: 'OpenSandbox', cnt: 0 },
                      ].map((f) => (
                        <button
                          key={f.id}
                          onClick={() => setSandboxFilter(f.id as any)}
                          className={`inline-flex items-center gap-1.5 border-b-2 pb-1.5 font-medium transition ${
                            sandboxFilter === f.id
                              ? 'border-[#165DFF] text-[#165DFF]'
                              : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
                          }`}
                        >
                          {f.label}
                          <span className="rounded-full bg-[#F2F3F5] px-1.5 py-0 text-[10px]">{f.cnt}</span>
                        </button>
                      ))}
                    </div>

                    {(sandboxFilter === 'all' || sandboxFilter === 'docker') ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA]/80 p-4">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold text-[#1D2129]">Docker 断网沙箱 + 离线 Semble</span>
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                              默认
                            </span>
                          </div>
                          <div className="mt-1.5 space-y-1 font-mono text-[11px] text-[#4E5969]">
                            <div>镜像：corpdock/sandbox:latest</div>
                            <div>隔离：--network=none · 闲置 15 分钟自动回收</div>
                            <div>内置：Python 3.12 + pandas/openpyxl + Semble v0.9</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSandboxFilter('e2b')}
                          className="flex min-h-[108px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#D1D5DB] bg-white p-4 text-xs font-medium text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
                        >
                          <Plus className="h-4 w-4 text-emerald-600" />
                          接入远程云沙箱（E2B / OpenSandbox）
                        </button>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-dashed border-[#E5E7EB] py-12 text-center text-xs text-[#86909C]">
                        暂未配置 {sandboxFilter.toUpperCase()} 远程沙箱实例；当前默认使用本机 Docker + Semble 离线断网沙箱（零云端费用）。
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* 5E. PLUGGABLE WIKI ENGINE */}
            {section === 'wiki_engine' && (
              <div className="max-w-4xl space-y-5 p-7">
                <div>
                  <h2 className="text-lg font-semibold text-[#1D2129]">Living Wiki 与代码 DeepWiki 引擎</h2>
                  <p className="mt-1 text-xs text-[#86909C]">
                    管理企业知识库活文档与私有代码仓 DeepWiki 合成引擎，支持外接独立部署的 DeepWiki-Open 服务。
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex items-start gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA]/80 p-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FE] text-[#165DFF]">
                      <Sparkles className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#1D2129]">CorpDock 双源 Wiki 引擎</span>
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          默认
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#86909C]">
                        WeKnora 活文档规范 + 离线 Semble 代码分析 + Mermaid 自动绘图 + Lint 诊断
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAddEnginePanel(addEnginePanel === 'deepwiki' ? '' : 'deepwiki')}
                    className="flex min-h-[82px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#D1D5DB] bg-white p-4 text-xs font-medium text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
                  >
                    <Plus className="h-4 w-4 text-emerald-600" />
                    {wikiPlugins.deepwiki_external_enabled ? '管理已接入 DeepWiki-Open' : '接入外部 DeepWiki-Open 服务'}
                  </button>
                </div>

                {addEnginePanel === 'deepwiki' && (
                  <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1D2129]">
                      <input
                        type="checkbox"
                        checked={!!wikiPlugins.deepwiki_external_enabled}
                        onChange={(e) =>
                          setWikiPlugins({ ...wikiPlugins, deepwiki_external_enabled: e.target.checked })
                        }
                      />
                      启用外部 DeepWiki-Open / OpenDeepWiki 服务
                    </label>
                    <input
                      value={wikiPlugins.deepwiki_base_url || ''}
                      onChange={(e) => setWikiPlugins({ ...wikiPlugins, deepwiki_base_url: e.target.value })}
                      placeholder="http://127.0.0.1:8001"
                      className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                    />
                    <button
                      onClick={() =>
                        saveWikiPlugin(!!wikiPlugins.deepwiki_external_enabled, wikiPlugins.deepwiki_base_url || '')
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white"
                    >
                      <Save className="h-3.5 w-3.5" />
                      保存 Wiki 引擎配置
                    </button>
                  </div>
                )}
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
                {testMsg && <div className="text-xs text-[#4E5969]">{testMsg}</div>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
