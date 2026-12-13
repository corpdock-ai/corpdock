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
      {/* Crisp Top Sub-Nav Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] bg-white px-6 py-3">
        <div>
          <div className="text-sm font-semibold text-[#18181B]">工具箱</div>
          <div className="mt-0.5 text-xs text-[#71717A]">
            管理业务技能、外部系统连接、数据查询与团队常用指令。
          </div>
        </div>
        <div className="inline-flex flex-wrap rounded-xl border border-black/[0.07] bg-[#F8F9FA] p-1">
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
                onClick={() => setTab(item.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-white text-[#0B7A56] shadow-2xs'
                    : 'text-[#52525B] hover:text-[#18181B]'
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
