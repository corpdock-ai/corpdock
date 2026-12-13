export interface AgentBlueprintV1 {
  format: 'corpdock-agent-blueprint-v1'
  exported_at: string
  zero_secret: true
  agent: {
    name: string
    description: string
    system_prompt: string
    sandbox_enabled: boolean
    avatar_color?: string
    starter_prompts?: string[]
    allowed_tools?: string[]
    temperature?: number
    max_output_tokens?: number
    max_steps?: number
    approval_policy?: 'auto_safe' | 'confirm_writes' | 'auto_all'
    require_approval_tools?: string[]
    compaction_threshold_pct?: number
    keep_recent_turns?: number
    tool_output_max_chars?: number
    tool_timeout_sec?: number
    enable_loop_guard?: boolean
  }
}

export function serializeAgentBlueprint(ag: {
  name: string
  description?: string
  system_prompt?: string
  sandbox_enabled?: boolean
  avatar_color?: string
  starter_prompts?: string[]
  allowed_tools?: string[]
  temperature?: number
  max_output_tokens?: number
  max_steps?: number
  approval_policy?: string
  require_approval_tools?: string[]
  compaction_threshold_pct?: number
  keep_recent_turns?: number
  tool_output_max_chars?: number
  tool_timeout_sec?: number
  enable_loop_guard?: boolean
}): AgentBlueprintV1 {
  const policy =
    ag.approval_policy === 'confirm_writes' || ag.approval_policy === 'auto_all'
      ? ag.approval_policy
      : 'auto_safe'
  return {
    format: 'corpdock-agent-blueprint-v1',
    exported_at: new Date().toISOString(),
    zero_secret: true,
    agent: {
      name: String(ag.name || '未命名助手').trim(),
      description: String(ag.description || '').trim(),
      system_prompt: String(ag.system_prompt || '').trim(),
      sandbox_enabled: Boolean(ag.sandbox_enabled),
      avatar_color: ag.avatar_color || '#0D9468',
      starter_prompts: Array.isArray(ag.starter_prompts) ? ag.starter_prompts.filter(Boolean).slice(0, 8) : [],
      allowed_tools: Array.isArray(ag.allowed_tools) ? ag.allowed_tools.filter(Boolean) : [],
      temperature: typeof ag.temperature === 'number' ? ag.temperature : 0.3,
      max_output_tokens:
        typeof ag.max_output_tokens === 'number' && ag.max_output_tokens >= 512 && ag.max_output_tokens <= 32768
          ? Math.round(ag.max_output_tokens)
          : 4096,
      max_steps: typeof ag.max_steps === 'number' && ag.max_steps > 0 ? Math.min(30, Math.max(2, Math.round(ag.max_steps))) : 12,
      approval_policy: policy,
      require_approval_tools: Array.isArray(ag.require_approval_tools)
        ? ag.require_approval_tools.filter(Boolean)
        : [],
      compaction_threshold_pct:
        typeof ag.compaction_threshold_pct === 'number' && ag.compaction_threshold_pct >= 50 && ag.compaction_threshold_pct <= 95
          ? Math.round(ag.compaction_threshold_pct)
          : 75,
      keep_recent_turns:
        typeof ag.keep_recent_turns === 'number' && ag.keep_recent_turns >= 2 && ag.keep_recent_turns <= 20
          ? Math.round(ag.keep_recent_turns)
          : 4,
      tool_output_max_chars:
        typeof ag.tool_output_max_chars === 'number' && ag.tool_output_max_chars >= 1000 && ag.tool_output_max_chars <= 50000
          ? Math.round(ag.tool_output_max_chars)
          : 6000,
      tool_timeout_sec:
        typeof ag.tool_timeout_sec === 'number' && ag.tool_timeout_sec >= 10 && ag.tool_timeout_sec <= 300
          ? Math.round(ag.tool_timeout_sec)
          : 60,
      enable_loop_guard: ag.enable_loop_guard !== false,
    },
  }
}

export function parseAgentBlueprint(rawText: string):
  | { ok: true; payload: AgentBlueprintV1['agent'] }
  | { ok: false; error: string } {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: '蓝图文件内容为空' }
  }
  let parsed: any
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return { ok: false, error: '文件不是合法的 JSON 格式' }
  }
  const src = parsed?.agent && typeof parsed.agent === 'object' ? parsed.agent : parsed
  const name = typeof src?.name === 'string' ? src.name.trim() : ''
  if (!name) {
    return { ok: false, error: '蓝图缺少必填字段 agent.name（助手名称）' }
  }
  const prompt = typeof src?.system_prompt === 'string' ? src.system_prompt.trim() : ''
  if (!prompt) {
    return { ok: false, error: '蓝图缺少必填字段 agent.system_prompt（角色提示词）' }
  }
  const temp = typeof src?.temperature === 'number' && src.temperature >= 0 && src.temperature <= 2 ? src.temperature : 0.3
  const maxSteps = typeof src?.max_steps === 'number' && src.max_steps >= 1 && src.max_steps <= 30 ? Math.round(src.max_steps) : 12
  return {
    ok: true,
    payload: {
      name: name.slice(0, 64),
      description: typeof src?.description === 'string' ? src.description.trim().slice(0, 300) : '',
      system_prompt: prompt,
      sandbox_enabled: Boolean(src?.sandbox_enabled),
      avatar_color: typeof src?.avatar_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.avatar_color) ? src.avatar_color : '#0D9468',
      starter_prompts: Array.isArray(src?.starter_prompts)
        ? src.starter_prompts.filter((x: any) => typeof x === 'string' && x.trim()).slice(0, 8)
        : [],
      allowed_tools: Array.isArray(src?.allowed_tools)
        ? src.allowed_tools.filter((x: any) => typeof x === 'string' && x.trim())
        : [],
      temperature: temp,
      max_output_tokens:
        typeof src?.max_output_tokens === 'number' && src.max_output_tokens >= 512 && src.max_output_tokens <= 32768
          ? Math.round(src.max_output_tokens)
          : 4096,
      max_steps: maxSteps,
      approval_policy:
        src?.approval_policy === 'confirm_writes' || src?.approval_policy === 'auto_all'
          ? src.approval_policy
          : 'auto_safe',
      require_approval_tools: Array.isArray(src?.require_approval_tools)
        ? src.require_approval_tools.filter((x: any) => typeof x === 'string' && x.trim())
        : [],
      compaction_threshold_pct:
        typeof src?.compaction_threshold_pct === 'number' && src.compaction_threshold_pct >= 50 && src.compaction_threshold_pct <= 95
          ? Math.round(src.compaction_threshold_pct)
          : 75,
      keep_recent_turns:
        typeof src?.keep_recent_turns === 'number' && src.keep_recent_turns >= 2 && src.keep_recent_turns <= 20
          ? Math.round(src.keep_recent_turns)
          : 4,
      tool_output_max_chars:
        typeof src?.tool_output_max_chars === 'number' && src.tool_output_max_chars >= 1000 && src.tool_output_max_chars <= 50000
          ? Math.round(src.tool_output_max_chars)
          : 6000,
      tool_timeout_sec:
        typeof src?.tool_timeout_sec === 'number' && src.tool_timeout_sec >= 10 && src.tool_timeout_sec <= 300
          ? Math.round(src.tool_timeout_sec)
          : 60,
      enable_loop_guard: src?.enable_loop_guard !== false,
    },
  }
}
