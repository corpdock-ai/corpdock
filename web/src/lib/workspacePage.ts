import type { SettingsSectionId, WorkspaceModulePrefs } from './workspacePrefs.ts'

export type DailyNavId = 'chat' | 'portal' | 'knowledge' | 'wiki' | 'agents' | 'artifacts' | 'automations' | 'toolbox'

interface WorkspacePage {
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
