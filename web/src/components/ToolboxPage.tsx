import { useState } from 'react'
import { Database, FlaskConical, Plug, Sparkles, Terminal } from 'lucide-react'
import { DepartmentItem, KBItem } from '../lib/api'
import CommandsMemoryPage from './CommandsMemoryPage'
import ConnectorsPage from './ConnectorsPage'
import DataSourcesPanel from './DataSourcesPanel'
import EvalWorkbench from './EvalWorkbench'
import SkillsPage from './SkillsPage'

interface Props {
  departments: DepartmentItem[]
  kbs: KBItem[]
  initialTab?: 'skills' | 'connectors' | 'datasources' | 'evals' | 'commands'
  currentUserRole?: string
  onReloadGlobal: () => void
}

export default function ToolboxPage({
  departments,
  kbs,
  initialTab = 'skills',
  currentUserRole,
  onReloadGlobal,
}: Props) {
  const [tab, setTab] = useState<'skills' | 'connectors' | 'datasources' | 'evals' | 'commands'>(initialTab)

  return (
    <div className="flex h-full flex-col">
      {/* Crisp Top Sub-Nav Bar (WeKnora Toolbox style) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-6 py-3">
        <div>
          <div className="text-sm font-semibold text-[#1D2129]">工具箱 · 扩展能力中心</div>
          <div className="mt-0.5 text-[11px] text-[#86909C]">
            统一管理企业技能包（Skills 2.0）、外部 MCP 连接器、只读 SQL 业务库、质量回归评测（Evals）与快捷 `/` 指令
          </div>
        </div>
        <div className="inline-flex flex-wrap rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-1">
          {[
            { id: 'skills', label: '企业技能 2.0', icon: Sparkles },
            { id: 'connectors', label: 'MCP 连接器', icon: Plug },
            { id: 'datasources', label: '只读数据库 (SQL)', icon: Database },
            { id: 'evals', label: '质量评测 Evals', icon: FlaskConical },
            { id: 'commands', label: '快捷 / 指令', icon: Terminal },
          ].map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-white text-[#065F46] shadow-2xs'
                    : 'text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'skills' && <SkillsPage departments={departments} onReloadGlobal={onReloadGlobal} />}
        {tab === 'connectors' && (
          <ConnectorsPage
            departments={departments}
            currentUserRole={currentUserRole}
            onReloadGlobal={onReloadGlobal}
          />
        )}
        {tab === 'datasources' && <DataSourcesPanel departments={departments} />}
        {tab === 'evals' && <EvalWorkbench />}
        {tab === 'commands' && <CommandsMemoryPage kbs={kbs} initialTab="commands" hideTabs />}
      </div>
    </div>
  )
}
