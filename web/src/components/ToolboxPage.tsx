import { useState } from 'react'
import { Database, FlaskConical, Plug, Sparkles, Terminal } from 'lucide-react'
import { DepartmentItem, KBItem, SkillItem } from '../lib/api'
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
  onTrySkill?: (skill: SkillItem) => void
}

export default function ToolboxPage({
  departments,
  kbs,
  initialTab = 'skills',
  currentUserRole,
  onReloadGlobal,
  onTrySkill,
}: Props) {
  const isAdmin = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [tab, setTab] = useState<'skills' | 'connectors' | 'datasources' | 'evals' | 'commands'>(
    !isAdmin && initialTab === 'evals' ? 'skills' : initialTab,
  )
  const effectiveTab = !isAdmin && tab === 'evals' ? 'skills' : tab

  return (
    <div className="flex h-full flex-col">
      {/* Raycast-Style Segmented Sub-Nav Bar (DESIGN_SYSTEM.md §4.8) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] bg-white px-6 py-2.5 sm:px-8">
        <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-[#F4F5F7] p-1">
          {[
            { id: 'skills', label: '业务技能', icon: Sparkles, adminOnly: false },
            { id: 'connectors', label: '外部连接', icon: Plug, adminOnly: false },
            { id: 'datasources', label: '数据查询', icon: Database, adminOnly: false },
            { id: 'evals', label: '效果评测', icon: FlaskConical, adminOnly: true },
            { id: 'commands', label: '常用指令', icon: Terminal, adminOnly: false },
          ]
            .filter((item) => !item.adminOnly || isAdmin)
            .map((item) => {
            const Icon = item.icon
            const active = effectiveTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium transition ${
                  active
                    ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#6B7280] hover:text-[#18181B]'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#0D9468]' : ''}`} />
                {item.label}
              </button>
            )
          })}
        </div>
        <span className="hidden text-[12px] text-[#8E95A2] lg:inline">
          企业业务技能、MCP 连接器、只读数据查询与团队指令统一工作台
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {effectiveTab === 'skills' && (
          <SkillsPage
            departments={departments}
            currentUserRole={currentUserRole}
            onReloadGlobal={onReloadGlobal}
            onTrySkill={onTrySkill}
          />
        )}
        {effectiveTab === 'connectors' && (
          <ConnectorsPage
            departments={departments}
            currentUserRole={currentUserRole}
            onReloadGlobal={onReloadGlobal}
          />
        )}
        {effectiveTab === 'datasources' && (
          <DataSourcesPanel departments={departments} currentUserRole={currentUserRole} />
        )}
        {effectiveTab === 'evals' && isAdmin && <EvalWorkbench />}
        {effectiveTab === 'commands' && (
          <CommandsMemoryPage kbs={kbs} initialTab="commands" hideTabs currentUserRole={currentUserRole} />
        )}
      </div>
    </div>
  )
}
