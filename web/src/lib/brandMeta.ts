export type BrandId =
  | 'feishu'
  | 'dingtalk'
  | 'wecom'
  | 'web'
  | 'openai'
  | 'deepseek'
  | 'anthropic'
  | 'qwen'
  | 'gemini'
  | 'ollama'
  | 'zhipu'
  | 'moonshot'
  | 'volcengine'
  | 'minimax'
  | 'siliconflow'
  | 'postgresql'
  | 'docker'
  | 's3'
  | 'rustfs'
  | 'searxng'
  | 'mcp'
  | 'custom'

export function detectModelBrand(name?: string, modelId?: string, baseUrl?: string): BrandId {
  const hay = `${name || ''} ${modelId || ''} ${baseUrl || ''}`.toLowerCase()
  if (hay.includes('deepseek')) return 'deepseek'
  if (hay.includes('claude') || hay.includes('anthropic')) return 'anthropic'
  if (hay.includes('qwen') || hay.includes('dashscope') || hay.includes('tongyi')) return 'qwen'
  if (hay.includes('gemini') || hay.includes('google')) return 'gemini'
  if (hay.includes('ollama') || hay.includes(':11434')) return 'ollama'
  if (hay.includes('glm') || hay.includes('zhipu') || hay.includes('bigmodel')) return 'zhipu'
  if (hay.includes('kimi') || hay.includes('moonshot')) return 'moonshot'
  if (hay.includes('doubao') || hay.includes('volc') || hay.includes('ark.cn')) return 'volcengine'
  if (hay.includes('minimax') || hay.includes('abab')) return 'minimax'
  if (hay.includes('siliconflow')) return 'siliconflow'
  if (
    hay.includes('gpt') ||
    hay.includes('openai') ||
    hay.includes('whisper') ||
    hay.includes('text-embedding') ||
    hay.includes('o1') ||
    hay.includes('o3')
  ) {
    return 'openai'
  }
  return 'custom'
}

export function detectChannelBrand(channel?: string): BrandId {
  const c = (channel || '').toLowerCase()
  if (c.includes('feishu') || c.includes('lark') || c.includes('飞书')) return 'feishu'
  if (c.includes('dingtalk') || c.includes('钉钉')) return 'dingtalk'
  if (c.includes('wecom') || c.includes('wxwork') || c.includes('企微') || c.includes('企业微信')) return 'wecom'
  if (c.includes('openai') || c.includes('api')) return 'openai'
  return 'web'
}

export const BRAND_META: Record<BrandId, { label: string; bg: string; fg: string; border: string }> = {
  feishu: { label: '飞书', bg: '#EBF5FF', fg: '#1456F0', border: '#BFDBFE' },
  dingtalk: { label: '钉钉', bg: '#EEF6FF', fg: '#007FFF', border: '#BAE6FD' },
  wecom: { label: '企业微信', bg: '#ECFDF5', fg: '#07C160', border: '#A7F3D0' },
  web: { label: '网页工作台', bg: '#F4F4F5', fg: '#3F3F46', border: '#E4E4E7' },
  deepseek: { label: 'DeepSeek', bg: '#EEF2FF', fg: '#4D6BFE', border: '#C7D2FE' },
  openai: { label: 'OpenAI', bg: '#F4F4F5', fg: '#18181B', border: '#D4D4D8' },
  anthropic: { label: 'Claude', bg: '#FEF3E7', fg: '#D97757', border: '#FDE68A' },
  qwen: { label: '通义千问', bg: '#F3EEFF', fg: '#615CED', border: '#DDD6FE' },
  gemini: { label: 'Gemini', bg: '#EFF6FF', fg: '#2563EB', border: '#BFDBFE' },
  ollama: { label: 'Ollama', bg: '#F8FAFC', fg: '#0F172A', border: '#CBD5E1' },
  zhipu: { label: '智谱 GLM', bg: '#EEF2FF', fg: '#3B5BFF', border: '#C7D2FE' },
  moonshot: { label: 'Kimi', bg: '#F4F4F5', fg: '#111827', border: '#D4D4D8' },
  volcengine: { label: '火山豆包', bg: '#EFF6FF', fg: '#1664FF', border: '#BFDBFE' },
  minimax: { label: 'MiniMax', bg: '#FDF2F8', fg: '#DB2777', border: '#FBCFE8' },
  siliconflow: { label: '硅基流动', bg: '#F5F3FF', fg: '#7C3AED', border: '#DDD6FE' },
  postgresql: { label: 'PostgreSQL', bg: '#EFF6FF', fg: '#336791', border: '#BFDBFE' },
  docker: { label: 'Docker', bg: '#EFF8FF', fg: '#0DB7ED', border: '#BAE6FD' },
  s3: { label: 'S3 / OSS', bg: '#FFF7ED', fg: '#EA580C', border: '#FED7AA' },
  rustfs: { label: 'RustFS', bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' },
  searxng: { label: 'SearXNG', bg: '#ECFDF5', fg: '#0D9468', border: '#A7F3D0' },
  mcp: { label: 'MCP', bg: '#F5F3FF', fg: '#6D28D9', border: '#DDD6FE' },
  custom: { label: '模型服务', bg: '#F4F4F5', fg: '#52525B', border: '#E4E4E7' },
}
