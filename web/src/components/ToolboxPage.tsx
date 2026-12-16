import { useState } from 'react'
import { Segmented } from 'antd'
import { Database, FlaskConical, Plug, Puzzle, Terminal } from 'lucide-react'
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

  const tabItems = [
    {
      key: 'skills',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Puzzle className="h-3.5 w-3.5" />
          业务技能
        </span>
      ),
      adminOnly: false,
    },
    {
      key: 'connectors',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Plug className="h-3.5 w-3.5" />
          外部连接
        </span>
      ),
      adminOnly: false,
    },
    {
      key: 'datasources',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Database className="h-3.5 w-3.5" />
          数据查询
        </span>
      ),
      adminOnly: false,
    },
    {
      key: 'evals',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <FlaskConical className="h-3.5 w-3.5" />
          效果评测
        </span>
      ),
      adminOnly: true,
    },
    {
      key: 'commands',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Terminal className="h-3.5 w-3.5" />
          常用指令
        </span>
      ),
      adminOnly: false,
    },
  ]
    .filter((item) => !item.adminOnly || isAdmin)
    .map(({ key, label }) => ({ key, label }))

  return (
    <div className="flex h-full flex-col bg-[#F7F8FA]">
      <div className="dock-tools overflow-x-auto border-b border-black/[0.07] bg-white px-7 py-3">
        <Segmented
          value={effectiveTab}
          onChange={(key) => setTab(key as typeof tab)}
          options={tabItems.map(({ key, label }) => ({ value: key, label }))}
        />
      </div>

      <div key={effectiveTab} className="min-h-0 flex-1 overflow-y-auto">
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
