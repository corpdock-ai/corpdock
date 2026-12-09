export interface AgentEvent {
  id?: string
  seq?: number
  type:
    | 'session'
    | 'user'
    | 'thinking'
    | 'tool_call'
    | 'tool_result'
    | 'approval_required'
    | 'artifact'
    | 'message'
    | 'error'
    | 'done'
  content?: string
  metadata?: Record<string, any>
  timestamp?: string
}

export interface AgentItem {
  id: string
  slug: string
  name: string
  avatar: string
  description: string
  welcome_message: string
  starter_prompts: string[]
  model_provider_id: string
  system_prompt: string
  skill_ids: string[]
  connector_ids: string[]
  kb_ids: string[]
  channels: string[]
  sandbox_enabled: boolean
  network_policy: string
  version: string
  allowed_dept_ids: string[]
  enabled: boolean
}

export interface ModelItem {
  id: string
  name: string
  provider_type: string
  base_url: string
  has_api_key: boolean
  masked_api_key: string
  model_id: string
  is_default: boolean
  allowed_dept_ids: string[]
  enabled: boolean
}

export interface SessionItem {
  id: string
  agent_id: string
  agent_name: string
  user_id: string
  channel: string
  title: string
  status: string
  updated_at: string
}

export interface ArtifactItem {
  id: string
  session_id: string
  agent_id: string
  filename: string
  rel_path: string
  mime_type: string
  size_bytes: number
  created_at: string
  download_url: string
}

export interface RuntimeItem {
  id: string
  agent_id: string
  session_id: string
  driver: string
  container_id: string
  workspace_path: string
  status: string
  cpu_limit: number
  memory_mb: number
  last_active_at: string
}

export interface SkillItem {
  id: string
  slug: string
  name: string
  category: string
  version: string
  description: string
  content_md: string
  policy_mode: string
  allowed_dept_ids: string[]
  enabled: boolean
}

export interface ConnectorItem {
  id: string
  slug: string
  name: string
  description: string
  transport: string
  endpoint_url: string
  credential_id: string
  tool_allowlist: string[]
  require_approval_tools: string[]
  enabled: boolean
}

export interface CredentialItem {
  id: string
  name: string
  cred_type: string
  masked_secret: string
  description: string
  allowed_dept_ids: string[]
}

export interface KBItem {
  id: string
  name: string
  description: string
  allowed_dept_ids: string[]
  parser_driver: string
  embedding_driver: string
  embedding_model: string
  embedding_dimensions: number
  doc_count: number
}

export interface DepartmentItem {
  id: string
  name: string
  parent_id: string
}

export interface IMBindingItem {
  id: string
  platform: 'feishu' | 'dingtalk' | 'wecom'
  external_user_id: string
  external_tenant_id: string
}

export interface UserItem {
  id: string
  username: string
  display_name: string
  email: string
  department_id: string
  department_name: string
  role: string
  status: string
  monthly_budget_usd: number
  used_budget_usd: number
  im_bindings: IMBindingItem[]
}

export interface ChannelConfigItem {
  id: string
  platform: 'feishu' | 'dingtalk' | 'wecom'
  name: string
  mode: string
  app_id: string
  has_secret: boolean
  masked_secret: string
  default_agent_id: string
  enabled: boolean
  status: string
}

export interface AutomationItem {
  id: string
  name: string
  agent_id: string
  cron_expr: string
  prompt: string
  push_channels: string[]
  enabled: boolean
  last_status: string
}

export interface AuditLogItem {
  id: string
  actor_user_id: string
  actor_name: string
  channel: string
  action: string
  resource_type: string
  resource_id: string
  detail: Record<string, any>
  ip_addr: string
  created_at: string
}

export async function apiJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json() as Promise<T>
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
