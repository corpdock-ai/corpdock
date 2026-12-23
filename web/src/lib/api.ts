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
    | 'compaction'
    | 'artifact'
    | 'message'
    | 'error'
    | 'done'
  content?: string
  metadata?: Record<string, any>
  timestamp?: string
}

export interface AgentAccessConfig {
  public_api_enabled: boolean
  private_vpc_enabled: boolean
  private_endpoint: string
  a2a_enabled: boolean
}

export interface AgentItem {
  id: string
  slug: string
  name: string
  avatar: string
  avatar_color: string
  description: string
  welcome_message: string
  starter_prompts: string[]
  model_provider_id: string
  model_name?: string
  system_prompt: string
  skill_ids: string[]
  connector_ids: string[]
  kb_ids: string[]
  channels: string[]
  sandbox_enabled: boolean
  network_policy: string
  version: string
  publish_scope: string
  access_config: AgentAccessConfig
  allowed_dept_ids: string[]
  enabled: boolean
  updated_at: string
  session_count: number
  enabled_tools?: string[]
  max_iterations?: number
  rag_top_k?: number
  rerank_mode?: string
  enable_hyde?: boolean
  approval_policy?: 'auto_safe' | 'confirm_writes' | 'auto_all' | string
  require_approval_tools?: string[]
  compaction_threshold_pct?: number
  keep_recent_turns?: number
  tool_output_max_chars?: number
  tool_timeout_sec?: number
  enable_loop_guard?: boolean
  temperature?: number
  max_output_tokens?: number
}

export interface RightPathToolSpec {
  id: string
  label: string
  category: string
  risk: 'read' | 'write' | 'exec' | string
  description: string
  requires_sandbox?: boolean
  requires_network?: boolean
}

export interface KBParserTrace {
  processing_error?: string
  requested_engine?: string
  actual_engine?: string
  fallback?: boolean
  fallback_from?: string
  fallback_reason?: string
  duration_ms?: number
  model_version?: string
  batch_id?: string
}

export interface KBDocDetailItem {
  id: string
  kb_id: string
  filename: string
  doc_type: string
  parser_used: string
  parser_trace?: KBParserTrace
  raw_markdown: string
  chunk_count: number
  vector_count: number
  parent_chunk_count?: number
  char_count: number
  summary: string
  headings: string[]
  tags: string[]
  source_url?: string
  source_path?: string
  object_key?: string
  object_size?: number
  storage_provider?: string
  owner_name?: string
  review_due_at?: string
  last_reviewed_at?: string
  status: string
  created_at: string
  images: Array<{
    chunk_id: string
    chunk_index: number
    heading_path: string
    image_url: string
    caption: string
  }>
}

export interface KBDocRevisionItem {
  id: string
  kb_id: string
  doc_id: string
  version_num: number
  content: string
  summary: string
  char_count: number
  edited_by: string
  edited_by_name: string
  change_note: string
  created_at: string
}

export interface AgentVersionItem {
  id: string
  version_tag: string
  traffic_weight: number
  description: string
  model_provider_id: string
  model_name: string
  system_prompt: string
  welcome_message: string
  starter_prompts: string[]
  skill_ids: string[]
  connector_ids: string[]
  kb_ids: string[]
  manifest: Record<string, any>
  published_by: string
  created_at: string
}

export interface AgentMetricsResp {
  agent_id: string
  range?: '24h' | '7d' | '30d'
  kpi: {
    sessions: number
    dau: number
    traces: number
    errors: number
    success_rate_pct?: number
    thumbs_up?: number
    thumbs_down?: number
    satisfaction_pct?: number
    tokens_used: number
    credits_used: number
    est_cny?: number
    ttft_p50_ms: number
    ttft_p90_ms: number
    ttft_p99_ms: number
    duration_p50_ms: number
    duration_p90_ms: number
    duration_p99_ms: number
  }
  runtime_health?: {
    avg_steps_per_turn: number
    max_steps_hits: number
    compaction_count: number
    compaction_saved_tokens: number
    kv_cache_hit_tokens?: number
    kv_cache_hit_pct?: number
    loop_guard_interventions: number
    subagent_delegations: number
    hitl_total: number
    hitl_approved: number
    hitl_rejected: number
    hitl_pending: number
    hitl_skill_count: number
    hitl_builtin_count: number
    hitl_mcp_count: number
  }
  trend: Array<{
    time: string
    sessions: number
    traces: number
    errors: number
    tokens?: number
    credits?: number
    avg_duration_ms?: number
    avg_ttft_ms?: number
    success_rate_pct?: number
  }>
  top_tools: Array<{ name: string; count: number }>
}

export interface TraceSpan {
  id: string
  kind: 'USER' | 'SYSTEM' | 'LLM' | 'TOOL' | 'MCP' | 'APPROVAL' | string
  name: string
  start_ms: number
  duration_ms: number
  status: string
  input: string
  output: string
  model?: string
  prompt_tokens?: number
  completion_tokens?: number
  cached_tokens?: number
  total_tokens?: number
}

export interface TraceItem {
  id: string
  session_id: string
  agent_id: string
  agent_name: string
  agent_color?: string
  version_tag?: string
  model_id?: string
  user_id: string
  channel: string
  input_text: string
  output_text: string
  status: string
  duration_ms: number
  first_token_ms: number
  prompt_tokens?: number
  completion_tokens?: number
  cached_tokens?: number
  tokens_used: number
  has_approval?: boolean
  has_subagent?: boolean
  has_compaction?: boolean
  cost_usd?: number
  cost_credits: number
  feedback_rating?: 'up' | 'down' | '' | string
  feedback_note?: string
  spans?: TraceSpan[]
  created_at: string
}

export interface CitationItem {
  index: number
  chunk_id: string
  document_id: string
  kb_id: string
  kb_name: string
  title: string
  heading_path: string
  content: string
  neighbor?: string
  score: number
  rerank_score?: number
  match_type: string
  chunk_type?: string
  image_url?: string
  parent_resolved?: boolean
}

export interface ModelFailoverChannel {
  id: string
  label: string
  mode: 'inline' | 'model_ref'
  base_url?: string
  api_key?: string
  has_api_key?: boolean
  masked_api_key?: string
  model_id?: string
  ref_model_id?: string
  ref_model_name?: string
  ref_model_code?: string
  ref_base_url?: string
  ref_enabled?: boolean
  enabled: boolean
}

export interface ModelFailoverConfig {
  enabled: boolean
  failure_threshold: number
  cooldown_seconds: number
  channels: ModelFailoverChannel[]
}

export interface ModelChannelCircuitState {
  channel_id: string
  label: string
  model_id: string
  base_url: string
  is_primary: boolean
  state: 'closed' | 'open' | 'half_open'
  consecutive_failures: number
  total_failures: number
  total_successes: number
  cooldown_remaining_sec: number
  last_error?: string
  last_failure_at?: string
  last_success_at?: string
}

export interface ModelFailoverRuntime {
  multi_channel_active: boolean
  active_channel_id: string
  active_channel_label: string
  tripped_count: number
  channel_states: ModelChannelCircuitState[]
}

export interface ModelItem {
  id: string
  name: string
  provider_type: string
  model_type?: 'chat' | 'embedding' | 'rerank' | 'vlm' | 'audio' | 'image'
  source?: 'builtin' | 'custom'
  base_url: string
  has_api_key: boolean
  masked_api_key: string
  model_id: string
  dimensions?: number
  description?: string
  capabilities?: {
    supports_vision?: boolean
    supports_thinking?: boolean
    max_context_tokens?: number
    max_output_tokens?: number
  }
  visible_channels?: string[]
  sort_order?: number
  is_default: boolean
  input_price_per_1m?: number
  output_price_per_1m?: number
  cached_input_price_per_1m?: number
  allowed_dept_ids: string[]
  enabled: boolean
  failover_config?: ModelFailoverConfig
  failover_runtime?: ModelFailoverRuntime
}

export interface SessionItem {
  id: string
  agent_id: string
  agent_name: string
  user_id: string
  channel: string
  title: string
  status: string
  pinned?: boolean
  parent_session_id?: string
  permission_mode?: string
  has_pinned_rules?: boolean
  pending_approvals?: number
  created_at: string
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
  category_id?: string
  source?: 'builtin' | 'custom' | 'skillhub' | 'suite'
  version: string
  author?: string
  description: string
  content_md: string
  manifest_yaml?: string
  policy_mode: string
  allowed_dept_ids: string[]
  allowed_user_ids?: string[]
  scan_status?: 'builtin_exempt' | 'scanning' | 'passed' | 'blocked'
  scan_risk_level?: 'low' | 'medium' | 'high'
  scan_report?: any
  scan_override_by?: string
  is_featured?: boolean
  featured_order?: number
  file_count?: number
  bound_agent_count?: number
  invoke_count?: number
  require_approval?: boolean
  approval_prompt?: string
  enabled: boolean
  updated_at: string
}

export interface ConnectorItem {
  id: string
  slug: string
  name: string
  source?: string
  description: string
  transport: string
  endpoint_url: string
  auth_type?: string
  auth_scope?: 'enterprise' | 'personal'
  owner_user_id?: string
  personal_bound?: boolean
  personal_masked_token?: string
  personal_account_label?: string
  auth_config?: Record<string, any>
  homepage_url?: string
  custom_headers?: Record<string, any>
  timeout_sec?: number
  credential_id: string
  tool_allowlist: string[]
  require_approval_tools: string[]
  discovered_tools?: Array<{ name: string; description: string; inputSchema?: Record<string, any> }>
  allowed_dept_ids?: string[]
  allowed_user_ids?: string[]
  gateway_route?: string
  invoke_count?: number
  last_status?: string
  last_error?: string
  last_synced_at?: string | null
  enabled: boolean
}

export interface BillingSummaryResp {
  wallet: {
    id: string
    name: string
    balance_credits: number
    total_recharged_credits: number
    total_consumed_credits: number
    credits_per_usd: number
    low_balance_alert: number
  }
  totals: {
    prompt_tokens: number
    completion_tokens: number
    cached_tokens?: number
    cache_hit_pct?: number
    total_tokens: number
    cost_usd: number
    credits_consumed: number
  }
  by_user: Array<{
    user_id: string
    display_name: string
    department_name: string
    monthly_budget_usd: number
    used_budget_usd: number
    total_tokens: number
    credits_used: number
  }>
  by_department?: Array<{
    department_id: string
    department_name: string
    member_count: number
    monthly_budget_usd: number
    used_budget_usd: number
    total_tokens: number
    credits_used: number
  }>
  by_model: Array<{
    model_id: string
    calls: number
    prompt_tokens: number
    completion_tokens: number
    cost_usd: number
    credits_used: number
  }>
  daily_trend?: Array<{
    day: string
    calls: number
    total_tokens: number
    cost_usd: number
    credits_used: number
  }>
  ledger: Array<{
    id: string
    tx_type: 'consumption' | 'recharge'
    trace_id: string
    session_id: string
    user_id: string
    user_name: string
    agent_id: string
    model_id: string
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
    cost_usd: number
    credits_delta: number
    balance_after: number
    note: string
    created_at: string
  }>
}

export interface ObservabilitySettings {
  otlp_enabled: boolean
  otlp_endpoint: string
  otlp_service_name: string
  langfuse_enabled: boolean
  langfuse_host: string
  langfuse_public_key: string
  langfuse_secret_key: string
}

export interface CredentialItem {
  id: string
  name: string
  cred_type: string
  masked_secret: string
  description: string
  allowed_dept_ids: string[]
  status: string
  rotated_at: string
}

export interface KBItem {
  id: string
  name: string
  description: string
  kb_type?: 'document' | 'faq' | string
  allowed_dept_ids: string[]
  parser_driver: string
  embedding_driver: string
  embedding_model: string
  embedding_dimensions: number
  chunk_size?: number
  chunk_overlap?: number
  retrieval_mode?: string
  vector_weight?: number
  keyword_weight?: number
  similarity_threshold?: number
  rerank_enabled?: boolean
  mmr_enabled?: boolean
  mmr_lambda?: number
  faq_score_boost?: number
  external_dataset_id?: string
  index_rag?: boolean
  index_wiki?: boolean
  embedding_model_id?: string
  llm_model_id?: string
  rerank_model_id?: string
  vlm_model_id?: string
  asr_model_id?: string
  parser_engine_rules?: Array<{ group: string; extensions: string[]; engine: string }>
  chunking_config?: {
    strategy?: 'auto' | 'heading' | 'heuristic' | 'fixed' | string
    chunk_size?: number
    chunk_overlap?: number
    separators?: string[]
    enable_parent_child?: boolean
    parent_chunk_size?: number
    child_chunk_size?: number
    preserve_tables?: boolean
    enable_context_prefix?: boolean
  }
  image_processing_config?: {
    enabled?: boolean
    pipeline?: 'smart_vlm_ocr' | 'vlm_caption' | 'ocr_only' | string
    vlm_model_id?: string
    custom_prompt?: string
    max_images_per_doc?: number
  }
  audio_processing_config?: {
    enabled?: boolean
    asr_model_id?: string
    language?: string
    prompt?: string
  }
  graph_config?: {
    enabled?: boolean
    auto_extract_on_upload?: boolean
    mode?: 'llm' | 'rule' | string
    entity_types?: string[]
    relation_types?: string[]
    custom_instructions?: string
    max_hops?: number
    auto_fuse?: boolean
  }
  advanced_config?: {
    enable_question_gen?: boolean
    question_count?: number
    question_instructions?: string
    enable_hyde?: boolean
    enable_query_expansion?: boolean
    enable_parent_resolve?: boolean
    enable_neighbor_expand?: boolean
    rerank_mode?: 'auto' | 'remote' | 'llm' | 'local' | 'off' | string
    rerank_threshold?: number
    wiki_boost_factor?: number
  }
  doc_count: number
  chunk_count?: number
  vector_count?: number
  vector_eligible_count?: number
  missing_vector_count?: number
  parent_chunk_count?: number
  entity_count?: number
}

export interface ParserCatalogItem {
  id: string
  badge: string
  badge_color: string
  display_name: string
  description: string
  file_types: string[]
  available: boolean
  unavailable_reason?: string
  configurable: boolean
  config_fields?: string[]
}

export interface KBDocItem {
  id: string
  kb_id: string
  filename: string
  doc_type: string
  parser_used: string
  parser_trace?: KBParserTrace
  chunk_count: number
  vector_eligible_count?: number
  missing_vector_count?: number
  vector_count: number
  parent_chunk_count?: number
  char_count: number
  summary: string
  headings: string[]
  tags?: string[]
  source_url?: string
  source_path?: string
  custom_separator?: string
  object_key?: string
  object_size?: number
  storage_provider?: string
  owner_name?: string
  review_due_at?: string
  last_reviewed_at?: string
  status: string
  created_at: string
}

export interface KBChunkItem {
  id: string
  kb_id: string
  doc_id: string
  chunk_index: number
  heading_path: string
  chunk_type?: 'text' | 'parent' | 'child' | 'image' | 'question' | 'faq' | 'wiki_page' | string
  parent_chunk_id?: string
  image_url?: string
  context_header?: string
  content: string
  char_count: number
  has_vector: boolean
  enabled: boolean
  created_at: string
}

export interface RankedHitItem {
  chunk_id: string
  document_id: string
  kb_id: string
  kb_name: string
  title: string
  heading_path: string
  content: string
  doc_type: string
  chunk_type?: string
  image_url?: string
  parent_resolved?: boolean
  vector_score: number
  keyword_score: number
  rrf_score: number
  rerank_score: number
  score: number
  match_type: string
  faq_boosted: boolean
  chunk_index?: number
  neighbor_context?: string
}

export interface FAQEntryItem {
  id: string
  kb_id: string
  doc_id: string
  standard_question: string
  similar_questions: string[]
  negative_questions: string[]
  answers: string[]
  answer_strategy: 'all' | 'random' | string
  tag_name: string
  is_recommended: boolean
  enabled: boolean
  content_hash: string
  has_vector: boolean
  created_at: string
}

export interface RAGPluginsConfig {
  rerank_enabled: boolean
  rerank_base_url: string
  rerank_model: string
  rerank_has_key: boolean
  rerank_masked_key: string
  ragflow_enabled: boolean
  ragflow_base_url: string
  ragflow_has_key: boolean
  ragflow_masked_key: string
  ragflow_default_dataset_id: string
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
  has_outbound_webhook?: boolean
  masked_outbound_webhook?: string
  has_outbound_sign?: boolean
  default_agent_id: string
  version_policy: string
  pinned_version: string
  enabled: boolean
  status: string
}

export interface WebhookTargetItem {
  id?: string
  name: string
  url: string
  secret?: string
  events: string[]
  enabled: boolean
}

export interface AutomationItem {
  id: string
  name: string
  agent_id: string
  cron_expr: string
  schedule_preset?: string
  prompt: string
  push_channels: string[]
  webhook_targets?: WebhookTargetItem[]
  enabled: boolean
  last_status: string
  last_run_at?: string | null
  next_run_at?: string | null
  run_count?: number
}

export interface AutomationRunItem {
  id: string
  automation_id: string
  agent_id: string
  session_id: string
  trace_id: string
  trigger_type: string
  status: string
  duration_ms: number
  result_summary: string
  error_msg: string
  webhook_status: string
  webhook_detail: Array<{
    target_name?: string
    url?: string
    status_code?: number
    ok?: boolean
    duration_ms?: number
    error?: string
  }>
  created_at: string
  finished_at?: string | null
}

export interface CustomCommandItem {
  id: string
  name: string
  description: string
  prompt_template: string
  kb_ids: string[]
  include_files: boolean
  enabled: boolean
  updated_at: string
}

export interface UserMemoryItem {
  id: string
  user_id: string
  category: 'profile' | 'preference' | 'fact' | 'todo' | 'interest' | string
  content: string
  status: 'active' | 'pending' | 'rejected' | string
  source: 'manual' | 'auto' | 'imported' | string
  created_at: string
  updated_at: string
}

export interface EmbedChannelItem {
  id: string
  name: string
  agent_id: string
  agent_name?: string
  publish_token: string
  allowed_origins: string[]
  primary_color: string
  page_title: string
  welcome_message: string
  widget_position: string
  rate_limit_per_min: number
  enabled: boolean
  total_sessions: number
  total_messages: number
  created_at: string
}

export interface KGEntityItem {
  id: string
  kb_id: string
  doc_id: string
  name: string
  entity_type: string
  description: string
  aliases?: string[]
  weight?: number
  source_chunk_ids?: string[]
  extraction_mode?: string
  degree?: number
}

export interface KGRelationItem {
  id: string
  kb_id: string
  doc_id: string
  source_entity: string
  relation: string
  target_entity: string
  evidence: string
  weight?: number
  extraction_mode?: string
}

export interface GraphPathEdgeItem {
  hop: number
  source_entity: string
  relation: string
  target_entity: string
  evidence: string
  weight: number
}

export interface StorageProviderPresetItem {
  id: string
  name: string
  category: string
  license_or_vendor: string
  default_endpoint: string
  default_region: string
  default_use_ssl: boolean
  force_path_style: boolean
  description: string
}

export interface StorageObjectItem {
  key: string
  size: number
  content_type: string
  etag?: string
  last_modified: string
  provider?: string
}

export interface WikiSpaceItem {
  id: string
  name: string
  slug: string
  description: string
  source_type: 'kb' | 'code' | 'manual' | string
  kb_id: string
  code_repo_name: string
  code_object_key: string
  granularity: string
  auto_generate: boolean
  status: string
  progress_note: string
  page_count: number
  last_generated_at?: string | null
  allowed_dept_ids: string[]
  created_at: string
  updated_at: string
}

export interface WikiPageItem {
  id: string
  space_id: string
  slug: string
  parent_slug: string
  title: string
  page_type: string
  summary: string
  content_md: string
  mermaid_count: number
  source_refs: Array<{ doc_id?: string; filename: string; line?: string; excerpt: string }>
  outbound_links: string[]
  backlinks?: Array<{ page_id: string; slug: string; title: string; page_type: string }>
  is_human_edited: boolean
  last_edit_source: string
  last_editor: string
  revision: number
  sort_order: number
  created_at: string
  updated_at: string
}

export interface WikiRevisionItem {
  id: string
  page_id: string
  space_id: string
  revision: number
  title: string
  summary: string
  content_md: string
  edit_source: string
  editor: string
  created_at: string
}

export interface WikiLintReportItem {
  space_id: string
  health_score: number
  total_pages: number
  total_links: number
  broken_links: number
  orphan_pages: number
  mermaid_diagrams: number
  issues: Array<{
    severity: 'error' | 'warning' | 'info' | string
    kind: string
    page_id?: string
    page_title?: string
    target?: string
    message: string
  }>
  checked_at: string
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

export interface AuthPrincipal {
  user_id: string
  username: string
  display_name: string
  email: string
  role: 'super_admin' | 'dept_admin' | 'member' | string
  department_id: string
  department_name: string
  dept_chain?: string[]
  status: 'active' | 'disabled' | string
  monthly_budget_usd: number
  used_budget_usd: number
  has_password?: boolean
  must_change_password?: boolean
  last_login_at?: string
  token_version?: number
  auth_source?: string
}

export interface AuthMeResponse {
  auth_mode: string
  allow_registration?: boolean
  user: AuthPrincipal
}

export interface AuthConfigResponse {
  auth_mode: string
  allow_registration: boolean
  has_users: boolean
  password_policy: {
    min_length: number
    max_length: number
    require_letter: boolean
    require_number: boolean
    description: string
  }
}

export interface PasswordValidationResult {
  ok: boolean
  lengthOk: boolean
  hasLetter: boolean
  hasNumber: boolean
  noSpace: boolean
  score: 0 | 1 | 2 | 3
  label: string
  error: string
}

export function validatePasswordStrength(password: string): PasswordValidationResult {
  const lengthOk = password.length >= 8 && password.length <= 32
  const hasLetter = /[a-zA-Z]/.test(password)
  const hasNumber = /[0-9]/.test(password)
  const noSpace = !/\s/.test(password)
  const hasUpper = /[A-Z]/.test(password)
  const hasLower = /[a-z]/.test(password)
  const hasSymbol = /[^a-zA-Z0-9\s]/.test(password)

  const ok = lengthOk && hasLetter && hasNumber && noSpace
  let score: 0 | 1 | 2 | 3 = 0
  if (password.length > 0) {
    if (!ok) {
      score = 1
    } else if (password.length >= 12 && ((hasUpper && hasLower) || hasSymbol)) {
      score = 3
    } else {
      score = 2
    }
  }
  const label = score === 0 ? '' : score === 1 ? '较弱' : score === 2 ? '中等' : '强'
  let error = ''
  if (!password) error = '请输入密码'
  else if (!noSpace) error = '密码不能包含空格'
  else if (!lengthOk) error = '密码长度需为 8-32 位字符'
  else if (!hasLetter || !hasNumber) error = '密码必须同时包含字母和数字'
  return { ok, lengthOk, hasLetter, hasNumber, noSpace, score, label, error }
}

export function generateStrongPassword(length = 12): string {
  const uppers = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lowers = 'abcdefghijkmnopqrstuvwxyz'
  const digits = '23456789'
  const symbols = '@#$%&*'
  const all = uppers + lowers + digits + symbols
  const pick = (pool: string) => {
    const arr = new Uint32Array(1)
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(arr)
      return pool[arr[0] % pool.length]
    }
    return pool[Math.floor(Math.random() * pool.length)]
  }
  const chars = [pick(uppers), pick(lowers), pick(digits), pick(symbols)]
  while (chars.length < Math.max(8, length)) {
    chars.push(pick(all))
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

const AUTH_TOKEN_KEY = 'corpdock_auth_token'
const AUTH_REFRESH_TOKEN_KEY = 'corpdock_refresh_token'
export const AUTH_EXPIRED_EVENT = 'corpdock:auth-expired'

export function getAuthToken(): string {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setAuthToken(tok: string): void {
  try {
    if (tok) localStorage.setItem(AUTH_TOKEN_KEY, tok)
    else localStorage.removeItem(AUTH_TOKEN_KEY)
  } catch {}
}

export function getRefreshToken(): string {
  try {
    return localStorage.getItem(AUTH_REFRESH_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setRefreshToken(tok: string): void {
  try {
    if (tok) localStorage.setItem(AUTH_REFRESH_TOKEN_KEY, tok)
    else localStorage.removeItem(AUTH_REFRESH_TOKEN_KEY)
  } catch {}
}

export function clearAuthSession(): void {
  setAuthToken('')
  setRefreshToken('')
  try {
    localStorage.removeItem('corpdock_active_user_id')
  } catch {}
}

export function apiHeaders(extra?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {}
  const tok = getAuthToken()
  if (tok) out['Authorization'] = `Bearer ${tok}`
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((v, k) => {
        out[k] = v
      })
    } else if (Array.isArray(extra)) {
      for (const [k, v] of extra) out[k] = v
    } else {
      Object.assign(out, extra)
    }
  }
  return out
}

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

let refreshInFlight: Promise<boolean> | null = null

async function tryRefreshAuthToken(): Promise<boolean> {
  const refreshTok = getRefreshToken()
  if (!refreshTok) return false
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = (async () => {
    try {
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshTok }),
      })
      if (!res.ok) {
        clearAuthSession()
        return false
      }
      const data = await res.json()
      if (data?.token) {
        setAuthToken(data.token)
        if (data.refresh_token) setRefreshToken(data.refresh_token)
        return true
      }
      clearAuthSession()
      return false
    } catch {
      return false
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch('/api/v1/auth/logout', { method: 'POST', headers: apiHeaders() })
  } catch {}
  clearAuthSession()
}

function isAuthEndpoint(url: string): boolean {
  return (
    url.startsWith('/api/v1/auth/login') ||
    url.startsWith('/api/v1/auth/register') ||
    url.startsWith('/api/v1/auth/refresh') ||
    url.startsWith('/api/v1/auth/password')
  )
}

export async function apiJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const doFetch = () => {
    const headers = apiHeaders({
      'Content-Type': 'application/json',
      ...((init?.headers as Record<string, string>) ?? {}),
    })
    return fetch(url, { ...init, headers })
  }
  let res = await doFetch()
  if (res.status === 401 && !isAuthEndpoint(url) && getRefreshToken()) {
    const refreshed = await tryRefreshAuthToken()
    if (refreshed) {
      res = await doFetch()
    }
  }
  if (!res.ok) {
    const text = await res.text()
    let msg = text || `HTTP ${res.status}`
    let code: string | undefined
    try {
      const parsed = JSON.parse(text)
      if (parsed?.error) msg = String(parsed.error)
      if (parsed?.code) code = String(parsed.code)
    } catch {}
    if (res.status === 401 && !isAuthEndpoint(url)) {
      clearAuthSession()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { code, message: msg } }))
      }
    }
    throw new ApiError(res.status, msg, code)
  }
  return res.json() as Promise<T>
}

export interface XLSXSheetPreview {
  name: string
  rows: string[][]
  total_rows: number
  truncated?: boolean
}

export async function fetchBlobUrlWithAuth(url: string): Promise<string> {
  const res = await fetch(url, { headers: apiHeaders() })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  const blob = await res.blob()
  return URL.createObjectURL(blob)
}

export async function fetchTextWithAuth(url: string): Promise<string> {
  const res = await fetch(url, { headers: apiHeaders() })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  const buf = await res.arrayBuffer()
  return new TextDecoder('utf-8').decode(buf)
}

export async function downloadWithAuth(url: string, fallbackFilename: string): Promise<void> {
  const res = await fetch(url, { headers: apiHeaders() })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  const blob = await res.blob()
  const objUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = objUrl
  a.download = fallbackFilename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(objUrl)
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatMs(ms: number): string {
  if (!ms) return '0ms'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(2)}s`
}
