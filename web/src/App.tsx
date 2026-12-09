import { useEffect, useState } from 'react'
import {
  Bot,
  Box,
  Database,
  Layers,
  MessageSquare,
  Settings2,
  ShieldCheck,
} from 'lucide-react'
import { AgentItem, DepartmentItem, ModelItem, apiJSON } from './lib/api'
import ChatWorkbench from './components/ChatWorkbench'
import AgentsPage from './components/AgentsPage'
import AssetsPage from './components/AssetsPage'
import KnowledgePage from './components/KnowledgePage'
import EnterprisePage from './components/EnterprisePage'

type NavKey = 'chat' | 'agents' | 'assets' | 'rag' | 'enterprise'

const navItems: Array<{ id: NavKey; label: string; sub: string; icon: any }> = [
  { id: 'chat', label: '独立对话工作台', sub: '流式思考 · Tool 详情 · 产物', icon: MessageSquare },
  { id: 'agents', label: '托管智能体 (WMA)', sub: 'Agent 配置 · Docker 沙箱', icon: Bot },
  { id: 'assets', label: 'AI 资产与自动化', sub: 'Skill · MCP · 凭据 · 定时', icon: Layers },
  { id: 'rag', label: '部门隔离知识库', sub: 'PG pgvector · 可插拔解析', icon: Database },
  { id: 'enterprise', label: '企业控制台与治理', sub: '模型 · 组织三端 · 模块 · 审计', icon: Settings2 },
]

export default function App() {
  const [activeNav, setActiveNav] = useState<NavKey>('chat')
  const [agents, setAgents] = useState<AgentItem[]>([])
  const [models, setModels] = useState<ModelItem[]>([])
  const [departments, setDepartments] = useState<DepartmentItem[]>([])
  const [drivers, setDrivers] = useState<Record<string, any> | null>(null)
  const [health, setHealth] = useState<string>('checking')

  async function reloadGlobal() {
    try {
      const [h, d, a, m, dept] = await Promise.all([
        apiJSON<{ status: string; database: string }>('/api/v1/health'),
        apiJSON<{ drivers: Record<string, any> }>('/api/v1/system/drivers'),
        apiJSON<{ items: AgentItem[] }>('/api/v1/agents'),
        apiJSON<{ items: ModelItem[] }>('/api/v1/models'),
        apiJSON<{ items: DepartmentItem[] }>('/api/v1/departments'),
      ])
      setHealth(`${h.status} · PG:${h.database}`)
      setDrivers(d.drivers)
      setAgents(a.items || [])
      setModels(m.items || [])
      setDepartments(dept.items || [])
    } catch {
      setHealth('backend offline')
    }
  }

  useEffect(() => {
    reloadGlobal()
  }, [])

  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Enterprise Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950 p-4">
        <div className="mb-6 flex items-center gap-2.5 px-1.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/20">
            <Box className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">CorpDock 企坞</div>
            <div className="text-[11px] text-zinc-400">SMB Enterprise Agent OS</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeNav === item.id
            return (
              <button
                key={item.id}
                onClick={() => setActiveNav(item.id)}
                className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition ${
                  active
                    ? 'bg-zinc-800/90 text-white shadow-sm ring-1 ring-zinc-700/80'
                    : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                }`}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${active ? 'text-indigo-400' : ''}`} />
                <div className="min-w-0">
                  <div className="text-xs font-medium">{item.label}</div>
                  <div className="truncate text-[10px] text-zinc-500">{item.sub}</div>
                </div>
              </button>
            )
          })}
        </nav>

        <div className="mt-4 rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-3 text-[11px]">
          <div className="mb-1.5 flex items-center justify-between font-medium text-emerald-400">
            <span className="flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5" />
              Brain Outside Sandbox
            </span>
          </div>
          <div className="space-y-0.5 font-mono text-[10px] text-zinc-400">
            <div className="truncate">Engine: {drivers?.agent_engine ?? 'eino'}</div>
            <div className="truncate">Sandbox: {drivers?.sandbox_runtime ?? 'docker'}</div>
            <div className="truncate">RAG: {drivers?.knowledge_engine ?? 'pgvector'}</div>
            <div className="truncate text-zinc-500">Status: {health}</div>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex flex-1 flex-col min-w-0 overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-zinc-950/80 px-6 backdrop-blur">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            {navItems.find((i) => i.id === activeNav)?.label}
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-zinc-300">
              飞书 / 钉钉 / 企微 三端融合就绪
            </span>
            <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 font-medium text-indigo-300">
              Apache-2.0 · v0.1.0
            </span>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">
          {activeNav === 'chat' && (
            <ChatWorkbench agents={agents} models={models} onArtifactCreated={reloadGlobal} />
          )}
          {activeNav === 'agents' && (
            <AgentsPage agents={agents} models={models} onReload={reloadGlobal} />
          )}
          {activeNav === 'assets' && <AssetsPage agents={agents} />}
          {activeNav === 'rag' && <KnowledgePage departments={departments} />}
          {activeNav === 'enterprise' && (
            <EnterprisePage
              agents={agents}
              models={models}
              departments={departments}
              onReloadGlobal={reloadGlobal}
            />
          )}
        </div>
      </main>
    </div>
  )
}
