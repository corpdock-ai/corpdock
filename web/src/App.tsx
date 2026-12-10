import { useEffect, useState } from 'react'
import {
  Activity,
  BookOpen,
  Bot,
  Box,
  Brain,
  Building2,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Cpu,
  Database,
  FileText,
  HardDrive,
  KeyRound,
  Layers,
  LayoutGrid,
  MessageSquare,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Radio,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react'
import {
  AgentItem,
  ChannelConfigItem,
  ConnectorItem,
  DepartmentItem,
  KBItem,
  ModelItem,
  SkillItem,
  apiJSON,
} from './lib/api'
import AgentsWorkbench from './components/AgentsWorkbench'
import AssetsPage from './components/AssetsPage'
import AutomationsPage from './components/AutomationsPage'
import BillingPage from './components/BillingPage'
import ChatWorkbench from './components/ChatWorkbench'
import CommandsMemoryPage from './components/CommandsMemoryPage'
import ConnectorsPage from './components/ConnectorsPage'
import EmbedWidgetView from './components/EmbedWidgetView'
import EmployeePortalPage from './components/EmployeePortalPage'
import EnterprisePage from './components/EnterprisePage'
import KnowledgePage from './components/KnowledgePage'
import ModelsPage from './components/ModelsPage'
import SecurityCenterPage from './components/SecurityCenterPage'
import SkillsPage from './components/SkillsPage'
import StorageCenterPage from './components/StorageCenterPage'
import TracesPage from './components/TracesPage'
import WikiPage from './components/WikiPage'

type NavId =
  | 'portal'
  | 'chat'
  | 'agents'
  | 'skills'
  | 'connectors'
  | 'credentials'
  | 'commands'
  | 'channels'
  | 'automations'
  | 'traces'
  | 'models'
  | 'artifacts'
  | 'runtimes'
  | 'knowledge'
  | 'wiki'
  | 'storage'
  | 'modules'
  | 'org'
  | 'billing'
  | 'security'
  | 'audit'

interface NavGroup {
  id: string
  label: string
  icon: any
  items: Array<{ id: NavId; label: string; icon: any }>
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'build',
    label: '智能体构建',
    icon: Sparkles,
    items: [
      { id: 'agents', label: 'Agents', icon: Bot },
      { id: 'skills', label: '技能', icon: Sparkles },
      { id: 'connectors', label: '连接器', icon: Plug },
      { id: 'credentials', label: '凭证管理', icon: KeyRound },
      { id: 'commands', label: '指令与记忆', icon: Brain },
    ],
  },
  {
    id: 'run',
    label: '智能体运行',
    icon: Activity,
    items: [
      { id: 'channels', label: '渠道接入', icon: Radio },
      { id: 'automations', label: '自动化任务', icon: Clock },
      { id: 'traces', label: '对话记录', icon: MessageSquareText },
    ],
  },
  {
    id: 'manage',
    label: '智能体管理',
    icon: ShieldCheck,
    items: [
      { id: 'models', label: '模型管理', icon: Cpu },
      { id: 'artifacts', label: '产物文件', icon: FileText },
      { id: 'runtimes', label: '沙箱运行时', icon: Box },
      { id: 'knowledge', label: '知识库与图谱', icon: Database },
      { id: 'wiki', label: '企业 Wiki 中心', icon: BookOpen },
      { id: 'storage', label: '对象存储中心', icon: HardDrive },
      { id: 'modules', label: '模块空间', icon: Layers },
    ],
  },
  {
    id: 'enterprise',
    label: '企业内互通',
    icon: Building2,
    items: [
      { id: 'org', label: '组织与三端账号', icon: Users },
      { id: 'billing', label: '计费与积分中心', icon: Coins },
      { id: 'security', label: '安全中心', icon: ShieldCheck },
      { id: 'audit', label: '安全审计日志', icon: FileText },
    ],
  },
]

const NAV_TITLE: Record<NavId, string> = {
  portal: '员工 AI 应用广场',
  chat: '独立对话工作台',
  agents: 'Agents 管理',
  skills: '技能管理',
  connectors: 'MCP 连接器 2.0',
  credentials: '凭证管理',
  commands: '自定义 / 指令与跨会话记忆',
  channels: '渠道接入与网页嵌入',
  automations: '自动化任务与签名 Webhook',
  traces: '对话记录与会话追踪',
  models: '模型管理',
  artifacts: '产物文件中心',
  runtimes: '沙箱运行时',
  knowledge: '企业知识库 · RAG & 知识图谱',
  wiki: '企业 Living Wiki 中心（知识库 + 私有代码仓 DeepWiki）',
  storage: '对象存储中心（RustFS 本地 S3 · 一键切云）',
  modules: '模块空间',
  org: '组织与三端账号',
  billing: '计费与企业积分中心',
  security: '安全中心 · 综合管理',
  audit: '安全审计日志',
}

export default function App() {
  // Standalone WeKnora-style Web Embed Widget Route (/embed/<channelId>?token=em_...)
  const embedPathMatch = window.location.pathname.match(/^\/embed\/([^/]+)$/)
  const urlParams = new URLSearchParams(window.location.search)
  const embedChannelId = embedPathMatch?.[1] || urlParams.get('embed') || ''
  if (embedChannelId) {
    return <EmbedWidgetView channelId={embedChannelId} initialToken={urlParams.get('token') || ''} />
  }

  const [nav, setNav] = useState<NavId>('agents')
  const [collapsed, setCollapsed] = useState(false)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    build: true,
    run: true,
    manage: true,
    enterprise: true,
  })

  // Shared enterprise state
  const [agents, setAgents] = useState<AgentItem[]>([])
  const [models, setModels] = useState<ModelItem[]>([])
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [connectors, setConnectors] = useState<ConnectorItem[]>([])
  const [kbs, setKbs] = useState<KBItem[]>([])
  const [channels, setChannels] = useState<ChannelConfigItem[]>([])
  const [departments, setDepartments] = useState<DepartmentItem[]>([])
  const [health, setHealth] = useState<{ status: string; sandbox?: string; version?: string }>({
    status: 'checking',
  })

  // Cross-page navigation context
  const [jumpTraceSession, setJumpTraceSession] = useState<string>('')
  const [jumpChatCtx, setJumpChatCtx] = useState<{
    sessionId?: string
    agentId?: string
    prompt?: string
    skillSlug?: string
    kbIds?: string[]
  } | null>(null)

  async function loadGlobal() {
    try {
      const [h, a, m, s, c, k, ch, d] = await Promise.all([
        apiJSON<any>('/api/v1/health'),
        apiJSON<{ items: AgentItem[] }>('/api/v1/agents'),
        apiJSON<{ items: ModelItem[] }>('/api/v1/models'),
        apiJSON<{ items: SkillItem[] }>('/api/v1/skills'),
        apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors'),
        apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases'),
        apiJSON<{ items: ChannelConfigItem[] }>('/api/v1/channels'),
        apiJSON<{ items: DepartmentItem[] }>('/api/v1/departments'),
      ])
      setHealth(h)
      setAgents(a.items || [])
      setModels(m.items || [])
      setSkills(s.items || [])
      setConnectors(c.items || [])
      setKbs(k.items || [])
      setChannels(ch.items || [])
      setDepartments(d.items || [])
    } catch {
      setHealth({ status: 'offline' })
    }
  }

  useEffect(() => {
    loadGlobal()
  }, [])

  function toggleGroup(id: string) {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F5F7FA] text-[#1D2129]">
      {/* Left Collapsible Grouped Sidebar (WorkBuddy Managed Agents Style) */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#E5E7EB] bg-white transition-all duration-200 ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        {/* Brand Header */}
        <div className="flex h-14 items-center gap-2.5 border-b border-[#F2F3F5] px-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#165DFF] text-sm font-bold text-white shadow-xs">
            C
          </div>
          {!collapsed && (
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold text-[#1D2129]">CorpDock 企坞</div>
              <div className="truncate text-[10px] font-medium text-[#86909C]">Managed Agents</div>
            </div>
          )}
        </div>

        {/* Employee Portal + Standalone Chat Shortcuts */}
        <div className="space-y-1.5 px-2.5 pt-3 pb-2">
          <button
            onClick={() => setNav('portal')}
            title="员工 AI 应用广场"
            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
              nav === 'portal'
                ? 'bg-[#165DFF] text-white shadow-xs'
                : 'border border-[#E5E7EB] bg-[#F7F8FA] text-[#1D2129] hover:border-[#165DFF]/40 hover:bg-[#EDF2FE]/50 hover:text-[#165DFF]'
            }`}
          >
            <LayoutGrid className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate">员工应用广场</span>}
          </button>
          <button
            onClick={() => setNav('chat')}
            title="独立对话工作台"
            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
              nav === 'chat'
                ? 'bg-[#165DFF] text-white shadow-xs'
                : 'border border-[#E5E7EB] bg-[#F7F8FA] text-[#1D2129] hover:border-[#165DFF]/40 hover:bg-[#EDF2FE]/50 hover:text-[#165DFF]'
            }`}
          >
            <MessageSquare className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="truncate">独立对话工作台</span>}
          </button>
        </div>

        {/* Collapsible Navigation Groups */}
        <nav className="flex-1 space-y-1.5 overflow-y-auto px-2.5 py-1.5">
          {NAV_GROUPS.map((group) => {
            const GroupIcon = group.icon
            const isOpen = openGroups[group.id]
            return (
              <div key={group.id}>
                {!collapsed && (
                  <button
                    onClick={() => toggleGroup(group.id)}
                    className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-semibold text-[#1D2129] hover:bg-[#F7F8FA]"
                  >
                    <span className="flex items-center gap-2">
                      <GroupIcon className="h-3.5 w-3.5 text-[#86909C]" />
                      {group.label}
                    </span>
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-[#86909C]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-[#86909C]" />
                    )}
                  </button>
                )}

                {(collapsed || isOpen) && (
                  <div className={collapsed ? 'space-y-1' : 'ml-3.5 mt-0.5 space-y-0.5 border-l border-[#E5E7EB] pl-2'}>
                    {group.items.map((item) => {
                      const Icon = item.icon
                      const active = nav === item.id
                      return (
                        <button
                          key={item.id}
                          onClick={() => setNav(item.id)}
                          title={item.label}
                          className={`relative flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition ${
                            active
                              ? 'bg-[#EDF2FE] font-medium text-[#165DFF]'
                              : 'text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]'
                          }`}
                        >
                          {active && !collapsed && (
                            <span className="absolute -left-[9px] top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-[#165DFF]" />
                          )}
                          <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#165DFF]' : 'text-[#86909C]'}`} />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        {/* Bottom Collapse Toggle */}
        <div className="border-t border-[#F2F3F5] p-2.5">
          <button
            onClick={() => setCollapsed((v) => !v)}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]"
          >
            {collapsed ? (
              <PanelLeftOpen className="mx-auto h-4 w-4 text-[#86909C]" />
            ) : (
              <>
                <PanelLeftClose className="h-4 w-4 text-[#86909C]" />
                <span>收起导航</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Right Main Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Crisp White Top Header Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-6">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#86909C]">企坞企业控制台</span>
            <span className="text-[#D1D5DB]">/</span>
            <span className="font-semibold text-[#1D2129]">{NAV_TITLE[nav]}</span>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                health.status === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-amber-200 bg-amber-50 text-amber-700'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  health.status === 'ok' ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {health.status === 'ok' ? 'PG17 + RustFS + Docker 沙箱在线' : '后端连接检测中'}
            </span>
            <span className="hidden rounded-full border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1 font-mono text-[11px] text-[#4E5969] sm:inline-block">
              v1.1.0 · Apache-2.0
            </span>
          </div>
        </header>

        {/* Scrollable Content View */}
        <main className="min-h-0 flex-1 overflow-y-auto">
          {nav === 'portal' && (
            <EmployeePortalPage
              agents={agents}
              skills={skills}
              kbs={kbs}
              departments={departments}
              onLaunchChat={(opts) => {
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

          {nav === 'chat' && (
            <ChatWorkbench
              agents={agents}
              models={models}
              kbs={kbs}
              skills={skills}
              initialSessionId={jumpChatCtx?.sessionId}
              initialAgentId={jumpChatCtx?.agentId}
              initialPrompt={jumpChatCtx?.prompt}
              initialSkillSlug={jumpChatCtx?.skillSlug}
              initialKbIds={jumpChatCtx?.kbIds}
              onClearInitial={() => setJumpChatCtx(null)}
              onArtifactsUpdated={loadGlobal}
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
              onReload={loadGlobal}
            />
          )}

          {nav === 'skills' && <SkillsPage departments={departments} onReloadGlobal={loadGlobal} />}

          {nav === 'connectors' && <ConnectorsPage departments={departments} onReloadGlobal={loadGlobal} />}

          {nav === 'commands' && <CommandsMemoryPage kbs={kbs} />}

          {nav === 'automations' && (
            <AutomationsPage
              agents={agents}
              onJumpToSessionTrace={(sid) => {
                setJumpTraceSession(sid)
                setNav('traces')
              }}
            />
          )}

          {(nav === 'credentials' || nav === 'artifacts' || nav === 'runtimes') && (
            <AssetsPage
              section={nav}
              agents={agents}
              onReloadGlobal={loadGlobal}
              onJumpToSessionTrace={(sid) => {
                setJumpTraceSession(sid)
                setNav('traces')
              }}
            />
          )}

          {nav === 'traces' && (
            <TracesPage
              agents={agents}
              initialSessionId={jumpTraceSession}
              onClearInitialSession={() => setJumpTraceSession('')}
              onOpenSessionInChat={(sessionId, agentId) => {
                setJumpChatCtx({ sessionId, agentId })
                setNav('chat')
              }}
            />
          )}

          {nav === 'knowledge' && (
            <KnowledgePage departments={departments} onReloadGlobal={loadGlobal} />
          )}

          {nav === 'wiki' && <WikiPage kbs={kbs} onReloadGlobal={loadGlobal} />}

          {nav === 'storage' && <StorageCenterPage />}

          {nav === 'models' && (
            <ModelsPage models={models} departments={departments} onReloadGlobal={loadGlobal} />
          )}

          {nav === 'security' && <SecurityCenterPage />}

          {nav === 'billing' && <BillingPage />}

          {(nav === 'modules' ||
            nav === 'channels' ||
            nav === 'org' ||
            nav === 'audit') && (
            <EnterprisePage
              section={nav}
              agents={agents}
              models={models}
              departments={departments}
              onReloadGlobal={loadGlobal}
            />
          )}
        </main>
      </div>
    </div>
  )
}
