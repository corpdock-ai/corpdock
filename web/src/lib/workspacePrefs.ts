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
  | 'executive'
  | 'org'
  | 'billing'
  | 'security'
  | 'traces_audit'
  | 'models'
  | 'channels'
  | 'api_gateway'
  | 'vectorstore'
  | 'parser'
  | 'storage'
  | 'sandbox'
  | 'wiki_engine'
  | 'web_search'
  | 'about'
