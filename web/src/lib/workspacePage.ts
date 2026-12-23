import type { SettingsSectionId, WorkspaceModulePrefs } from './workspacePrefs.ts'

export type DailyNavId = 'chat' | 'portal' | 'knowledge' | 'wiki' | 'agents' | 'artifacts' | 'automations' | 'toolbox'

const kbTabs = ['docs', 'wiki', 'graph', 'images', 'faq', 'search', 'settings', 'plugins'] as const
export type KnowledgeTab = typeof kbTabs[number]
export const documentPageSizes = [15, 30, 60]
export interface KnowledgeLocation {
  id: string
  tab: KnowledgeTab
  pagination?: { page: number; pageSize: number }
}

export function visibleKnowledgeLocation(location: KnowledgeLocation | undefined, libraries: {id: string}[]) {
  if (!location || !libraries.some(kb => kb.id === location.id)) return
  const result: KnowledgeLocation = { id: location.id, tab: kbTabs.find(tab => tab === location.tab) ?? 'docs' }
  const pagination = location.pagination
  if (pagination && Number.isSafeInteger(pagination.page) && pagination.page > 0 && documentPageSizes.includes(pagination.pageSize)) {
    result.pagination = { page: pagination.page, pageSize: pagination.pageSize }
  }
  return result
}

export interface WikiLocation {
  spaceId: string
  pageId?: string
}

const toolboxTabs = ['skills', 'connectors', 'datasources', 'evals', 'commands'] as const
export type ToolboxTab = typeof toolboxTabs[number]

export function visibleToolboxTab(tab: string | undefined, role?: string): ToolboxTab {
  if (tab === 'evals' && role !== 'super_admin' && role !== 'dept_admin') return 'skills'
  return toolboxTabs.find(id => id === tab) ?? 'skills'
}

interface WorkspacePage {
  toolboxTab?: ToolboxTab
  wiki?: WikiLocation
  knowledge?: KnowledgeLocation
  userId: string
  nav: DailyNavId
  section?: SettingsSectionId
  sessionId?: string
}

export function restorePage(type: string | undefined, page: WorkspacePage | undefined,
  user: { user_id: string; role: string }, prefs: WorkspaceModulePrefs) {
  if (type !== 'reload' || !page || page.userId !== user.user_id) return
  const admin = ['super_admin', 'dept_admin'].includes(user.role)
  const visible: Record<DailyNavId, boolean> = {
    chat: true, knowledge: true, portal: prefs.showPortal, wiki: prefs.showWiki,
    agents: admin, artifacts: prefs.showArtifacts, automations: admin && prefs.showAutomations,
    toolbox: prefs.showToolbox,
  }
  if (visible[page.nav] === true) return page
}

export function rememberPage(page: WorkspacePage) {
  try {
    history.replaceState({ ...history.state, corpDockPage: page }, '')
  } catch {
    // Browsers can restrict history updates. Navigation still works without them.
  }
}
