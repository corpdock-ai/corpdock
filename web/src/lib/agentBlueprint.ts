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
    max_steps?: number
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
  max_steps?: number
}): AgentBlueprintV1 {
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
      max_steps: typeof ag.max_steps === 'number' && ag.max_steps > 0 ? ag.max_steps : 12,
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
      max_steps: maxSteps,
    },
  }
}
