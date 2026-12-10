import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  ExternalLink,
  Globe,
  Layers,
  Link2,
  MessageSquare,
  Plus,
  RotateCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserX,
  Zap,
} from 'lucide-react'
import {
  AgentItem,
  AuditLogItem,
  ChannelConfigItem,
  DepartmentItem,
  EmbedChannelItem,
  ModelItem,
  UserItem,
  apiJSON,
} from '../lib/api'

export type EnterpriseSection = 'models' | 'modules' | 'channels' | 'org' | 'audit'

interface Props {
  section: EnterpriseSection
  agents: AgentItem[]
  models: ModelItem[]
  departments: DepartmentItem[]
  onReloadGlobal: () => void
}

export default function EnterprisePage({ section, agents, models, departments, onReloadGlobal }: Props) {
  const [users, setUsers] = useState<UserItem[]>([])
  const [channels, setChannels] = useState<ChannelConfigItem[]>([])
  const [embedChannels, setEmbedChannels] = useState<EmbedChannelItem[]>([])
  const [audits, setAudits] = useState<AuditLogItem[]>([])
  const [modules, setModules] = useState<Record<string, any>>({})
  const [toast, setToast] = useState('')
  const [auditKeyword, setAuditKeyword] = useState('')

  // New Embed channel form
  const [embName, setEmbName] = useState('')
  const [embAgentId, setEmbAgentId] = useState('')
  const [embColor, setEmbColor] = useState('#165DFF')
  const [embTitle, setEmbTitle] = useState('企业 AI 客服助手')
  const [embWelcome, setEmbWelcome] = useState('你好！我是企业智能助手，请问有什么可以帮您？')
  const [embRate, setEmbRate] = useState(30)
  const [codePreviewChannel, setCodePreviewChannel] = useState<EmbedChannelItem | null>(null)

  // Model form
  const [mName, setMName] = useState('')
  const [mBase, setMBase] = useState('https://api.ephone.ai/v1')
  const [mModelId, setMModelId] = useState('deepseek-v4-flash-0731')
  const [mKey, setMKey] = useState('')
  const [mInPrice, setMInPrice] = useState('0.14')
  const [mOutPrice, setMOutPrice] = useState('0.28')
  const [testResult, setTestResult] = useState<Record<string, string>>({})

  // IM binding form
  const [bindUser, setBindUser] = useState('user-sales1')
  const [bindPlat, setBindPlat] = useState<'feishu' | 'dingtalk' | 'wecom'>('feishu')
  const [bindExtId, setBindExtId] = useState('')

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function loadEnterpriseData() {
    const [u, ch, au, mod, emb] = await Promise.all([
      apiJSON<{ items: UserItem[] }>('/api/v1/users'),
      apiJSON<{ items: ChannelConfigItem[] }>('/api/v1/channels'),
      apiJSON<{ items: AuditLogItem[] }>('/api/v1/audit/logs'),
      apiJSON<{ modules: Record<string, any> }>('/api/v1/system/modules'),
      apiJSON<{ items: EmbedChannelItem[] }>('/api/v1/embed-channels').catch(() => ({ items: [] })),
    ])
    setUsers(u.items || [])
    setChannels(ch.items || [])
    setAudits(au.items || [])
    setModules(mod.modules || {})
    setEmbedChannels(emb.items || [])
  }

  useEffect(() => {
    loadEnterpriseData().catch(() => {})
  }, [section])

  async function addModel() {
    if (!mName.trim() || !mBase.trim() || !mModelId.trim()) return
    await apiJSON('/api/v1/models', {
      method: 'POST',
      body: JSON.stringify({
        name: mName.trim(),
        base_url: mBase.trim(),
        model_id: mModelId.trim(),
        api_key: mKey.trim(),
        input_price_per_1m: parseFloat(mInPrice) || 0.28,
        output_price_per_1m: parseFloat(mOutPrice) || 0.42,
        is_default: true,
      }),
    })
    setMName('')
    setMKey('')
    notify('模型供应方已添加并设为默认')
    onReloadGlobal()
    loadEnterpriseData()
  }

  async function testModel(id: string) {
    setTestResult((p) => ({ ...p, [id]: '连通测试中...' }))
    try {
      const res = await apiJSON<{ ok: boolean; latency_ms?: number; error?: string }>(`/api/v1/models/${id}/test`, {
        method: 'POST',
      })
      setTestResult((p) => ({
        ...p,
        [id]: res.ok ? `连通成功 (${res.latency_ms}ms)` : `失败: ${res.error}`,
      }))
    } catch (e: any) {
      setTestResult((p) => ({ ...p, [id]: `错误: ${e.message}` }))
    }
  }

  async function saveModules() {
    await apiJSON('/api/v1/system/modules', {
      method: 'PUT',
      body: JSON.stringify(modules),
    })
    notify('6 大可插拔模块配置已持久化到 PostgreSQL')
    loadEnterpriseData()
  }

  async function toggleUserStatus(u: UserItem) {
    const next = u.status === 'active' ? 'disabled' : 'active'
    await apiJSON(`/api/v1/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: next }),
    })
    notify(next === 'disabled' ? `${u.display_name} 已一键停权（三端即时生效）` : `${u.display_name} 权限已恢复`)
    loadEnterpriseData()
  }

  async function addIMBinding() {
    if (!bindExtId.trim()) return
    await apiJSON(`/api/v1/users/${bindUser}/im-bindings`, {
      method: 'POST',
      body: JSON.stringify({ platform: bindPlat, external_user_id: bindExtId.trim() }),
    })
    setBindExtId('')
    notify('三端 IM 身份映射已绑定')
    loadEnterpriseData()
  }

  async function saveChannel(ch: ChannelConfigItem) {
    await apiJSON(`/api/v1/channels/${ch.platform}`, {
      method: 'PUT',
      body: JSON.stringify({
        app_id: ch.app_id,
        default_agent_id: ch.default_agent_id || agents[0]?.id,
        version_policy: ch.version_policy || 'follow_latest',
        pinned_version: ch.pinned_version || '',
        enabled: ch.enabled,
      }),
    })
    notify(`${ch.name} 通道配置已保存`)
    onReloadGlobal()
    loadEnterpriseData()
  }

  const headerMap: Record<EnterpriseSection, { title: string; subtitle: string }> = {
    models: {
      title: '模型管理 (BYOK 统一密钥路由)',
      subtitle: '企业集中配置 DeepSeek / 通义千问 / 混元 / OpenAI / 本地 Ollama，API Key 使用 AES-256-GCM 加密托管。',
    },
    modules: {
      title: '模块空间 (6 大核心能力可插拔)',
      subtitle: '不锁死底层厂商：Agent 引擎、隔离沙箱、知识库、文档解析与向量模型均抽象为标准 Go 接口，可按需热切换。',
    },
    channels: {
      title: '渠道接入 (飞书 / 钉钉 / 企业微信三端融合)',
      subtitle: '免公网 IP 长连接接入企业 IM，支持为每条通道指定默认智能体及版本路由策略（跟随最新 / 固定版本）。',
    },
    org: {
      title: '组织架构与三端账号绑定',
      subtitle: '把同一名员工在飞书、钉钉、企微的账号统一映射到企业内部 ID，支持月度预算熔断与离职三端一键秒停。',
    },
    audit: {
      title: '安全审计日志',
      subtitle: '不可篡改记录每一次模型变更、凭据轮换、智能体发布、用户停权与工具调用，满足中小企业内控合规。',
    },
  }

  const meta = headerMap[section]
  const filteredAudits = audits.filter(
    (a) =>
      !auditKeyword.trim() ||
      a.action.toLowerCase().includes(auditKeyword.toLowerCase()) ||
      a.actor_name.toLowerCase().includes(auditKeyword.toLowerCase()) ||
      a.resource_id.toLowerCase().includes(auditKeyword.toLowerCase())
  )

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#1D2129]">{meta.title}</h1>
          <p className="mt-0.5 text-xs text-[#86909C]">{meta.subtitle}</p>
        </div>
        {toast && (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {toast}
          </span>
        )}
      </div>

      {/* ==================== MODELS ==================== */}
      {section === 'models' && (
        <div className="space-y-4">
          <div className="grid gap-2.5 rounded-xl border border-[#E5E7EB] bg-white p-4 sm:grid-cols-7">
            <input
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="名称（如：DeepSeek V4 Flash）"
              className="h-9 rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
            />
            <input
              value={mBase}
              onChange={(e) => setMBase(e.target.value)}
              placeholder="Base URL"
              className="h-9 rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs text-[#1D2129]"
            />
            <input
              value={mModelId}
              onChange={(e) => setMModelId(e.target.value)}
              placeholder="Model ID"
              className="h-9 rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs text-[#1D2129]"
            />
            <input
              type="password"
              value={mKey}
              onChange={(e) => setMKey(e.target.value)}
              placeholder="API Key (AES加密)"
              className="h-9 rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
            />
            <input
              type="number"
              step="0.01"
              value={mInPrice}
              onChange={(e) => setMInPrice(e.target.value)}
              placeholder="输入 $/1M"
              title="输入单价 ($ / 1M tokens)"
              className="h-9 rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs text-[#1D2129]"
            />
            <input
              type="number"
              step="0.01"
              value={mOutPrice}
              onChange={(e) => setMOutPrice(e.target.value)}
              placeholder="输出 $/1M"
              title="输出单价 ($ / 1M tokens)"
              className="h-9 rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs text-[#1D2129]"
            />
            <button
              onClick={addModel}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#165DFF] px-3 text-xs font-medium text-white hover:bg-[#0E42D2]"
            >
              <Plus className="h-3.5 w-3.5" />
              添加模型
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {models.map((m) => (
              <div
                key={m.id}
                className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-white p-5 transition hover:border-[#165DFF]/40"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EDF2FE] text-[#165DFF]">
                      <Cpu className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-[#1D2129]">
                        {m.name}
                        {m.is_default && (
                          <span className="rounded bg-[#EDF2FE] px-1.5 py-0.5 text-[10px] font-medium text-[#165DFF]">
                            默认
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-[#86909C]">{m.model_id}</div>
                    </div>
                  </div>
                  <button
                    onClick={() => testModel(m.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
                  >
                    <Zap className="h-3.5 w-3.5 text-amber-500" />
                    连通测试
                  </button>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-[#F7F8FA] px-3 py-1.5 font-mono text-[11px] text-[#4E5969]">
                  <span className="truncate">{m.base_url}</span>
                  <span className="ml-2 shrink-0 text-[#165DFF]">
                    ${(m.input_price_per_1m ?? 0.28).toFixed(2)} / ${(m.output_price_per_1m ?? 0.42).toFixed(2)} per 1M
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className={m.has_api_key ? 'font-medium text-emerald-700' : 'text-amber-600'}>
                    {m.has_api_key
                      ? `API Key 已加密托管 (${m.masked_api_key})`
                      : '尚未填入 API Key（当前自动走本地沙箱演示模式）'}
                  </span>
                  {testResult[m.id] && <span className="font-medium text-[#165DFF]">{testResult[m.id]}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== MODULES ==================== */}
      {section === 'modules' && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {[
              {
                key: 'agent_engine',
                title: '1. AgentEngine（自主规划循环引擎）',
                desc: '默认内置 CloudWeGo Eino（Go 原生低内存），可扩展对接 Google ADK-Go 或 ACP 外挂容器。',
              },
              {
                key: 'sandbox_runtime',
                title: '2. SandboxRuntime（隔离执行沙箱）',
                desc: '默认轻量 Docker SDK（2C4G 单机可跑），大客户可一键切 OpenSandbox / E2B 云沙箱。',
              },
              {
                key: 'knowledge_engine',
                title: '3. KnowledgeEngine（企业 RAG 引擎）',
                desc: '默认 PostgreSQL 17 pgvector + pg_trgm RRF/MMR + Agentic RAG（SQL 部门硬隔离），已内置真实 RAGFlow REST 适配器可一键热切。',
              },
              {
                key: 'doc_parser',
                title: '4. DocParser（文档解析引擎）',
                desc: '默认独立官方 WeKnora DocReader（MIT 协议 gRPC :50051），支持 Office/PDF/XMind/OCR 与图片自动归档，按需可切 MinerU / Docling。',
              },
              {
                key: 'embedding_provider',
                title: '5. EmbeddingProvider（向量化模型）',
                desc: '支持 BGE-M3 / Qwen / OpenAI / 本地 Ollama 一键热切换，按知识库独立记录维度。',
              },
              {
                key: 'channel_adapter',
                title: '6. ChannelAdapter（三端 IM 连接器）',
                desc: '统一抽象飞书长连接、钉钉 Stream、企业微信回调与独立 Web 工作台，一套大脑多端触达。',
              },
            ].map((item) => {
              const cfg = modules[item.key] || {
                active: item.key === 'channel_adapter' ? 'unified-im-hub' : '',
                options: item.key === 'channel_adapter' ? ['unified-im-hub', 'web-only'] : [],
              }
              return (
                <div key={item.key} className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-5">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-[#165DFF]" />
                    <span className="text-sm font-semibold text-[#1D2129]">{item.title}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#4E5969]">{item.desc}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {(cfg.options || []).map((opt: string) => (
                      <button
                        key={opt}
                        onClick={() =>
                          setModules((prev) => ({
                            ...prev,
                            [item.key]: { ...cfg, active: opt },
                          }))
                        }
                        className={`rounded-lg px-3 py-1.5 font-mono text-xs font-medium transition ${
                          cfg.active === opt
                            ? 'bg-[#165DFF] text-white shadow-xs'
                            : 'border border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969] hover:border-[#165DFF]/50 hover:text-[#1D2129]'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>

          <button
            onClick={saveModules}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#165DFF] px-5 py-2.5 text-xs font-medium text-white shadow-xs hover:bg-[#0E42D2]"
          >
            <Save className="h-4 w-4" />
            保存模块空间热插拔配置
          </button>
        </div>
      )}

      {/* ==================== CHANNELS ==================== */}
      {section === 'channels' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            {channels.map((ch, idx) => (
              <div key={ch.id} className="flex flex-col justify-between space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EDF2FE] text-[#165DFF]">
                        <MessageSquare className="h-4 w-4" />
                      </div>
                      <span className="text-sm font-semibold text-[#1D2129]">{ch.name}</span>
                    </div>
                    <span className="rounded-full bg-[#F2F3F5] px-2 py-0.5 font-mono text-[10px] text-[#4E5969]">
                      {ch.mode}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#86909C]">
                    员工直接在 {ch.name} 群聊或私聊 @数字员工 即可无感调用企业知识库与隔离沙箱，零客户端安装成本。
                  </p>

                  <div className="space-y-2.5 text-xs">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">App ID / Bot ID</label>
                      <input
                        value={ch.app_id}
                        onChange={(e) => {
                          const next = [...channels]
                          next[idx] = { ...ch, app_id: e.target.value }
                          setChannels(next)
                        }}
                        placeholder="cli_a1b2c3... / dingxxxx"
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs text-[#1D2129]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">默认响应智能体</label>
                      <select
                        value={ch.default_agent_id || ''}
                        onChange={(e) => {
                          const next = [...channels]
                          next[idx] = { ...ch, default_agent_id: e.target.value }
                          setChannels(next)
                        }}
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#4E5969]">版本路由策略</label>
                      <select
                        value={ch.version_policy || 'follow_latest'}
                        onChange={(e) => {
                          const next = [...channels]
                          next[idx] = { ...ch, version_policy: e.target.value }
                          setChannels(next)
                        }}
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value="follow_latest">跟随最新正式版本 (follow_latest)</option>
                        <option value="pinned">锁定固定版本 (pinned)</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 pt-1 text-xs font-medium text-[#1D2129]">
                      <input
                        type="checkbox"
                        checked={ch.enabled}
                        onChange={(e) => {
                          const next = [...channels]
                          next[idx] = { ...ch, enabled: e.target.checked }
                          setChannels(next)
                        }}
                        className="h-4 w-4 rounded accent-[#165DFF]"
                      />
                      启用该 IM 渠道接入
                    </label>
                  </div>
                </div>

                <button
                  onClick={() => saveChannel(ch)}
                  className="w-full rounded-lg bg-[#165DFF] py-2 text-xs font-medium text-white hover:bg-[#0E42D2]"
                >
                  保存通道配置
                </button>
              </div>
            ))}
          </div>

          {/* WeKnora-Style Web Embed Channels */}
          <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <Globe className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#1D2129]">
                    网页嵌入渠道 · Web Embed Widget（对标 WeKnora 免登录嵌入）
                  </h2>
                  <p className="text-[11px] text-[#86909C]">
                    一键生成带独立 <code>em_</code> 凭证、服务端锁定智能体与每分钟限流的网页聊天挂件，可直接嵌入企业官网、OA 或内部门户。
                  </p>
                </div>
              </div>
            </div>

            {/* Quick create embed channel */}
            <div className="grid gap-2.5 rounded-xl border border-[#F2F3F5] bg-[#F7F8FA] p-3.5 text-xs sm:grid-cols-6">
              <input
                value={embName}
                onChange={(e) => setEmbName(e.target.value)}
                placeholder="渠道名（如：官网售前助手）"
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5"
              />
              <select
                value={embAgentId || agents[0]?.id || ''}
                onChange={(e) => setEmbAgentId(e.target.value)}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                value={embTitle}
                onChange={(e) => setEmbTitle(e.target.value)}
                placeholder="挂件标题"
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5"
              />
              <input
                value={embWelcome}
                onChange={(e) => setEmbWelcome(e.target.value)}
                placeholder="欢迎语"
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={embColor}
                  onChange={(e) => setEmbColor(e.target.value)}
                  className="h-8 w-10 cursor-pointer rounded border border-[#E5E7EB] bg-white p-0.5"
                />
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={embRate}
                  onChange={(e) => setEmbRate(parseInt(e.target.value, 10) || 30)}
                  title="每分钟限流次数"
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 font-mono"
                />
              </div>
              <button
                onClick={async () => {
                  if (!embName.trim()) return
                  await apiJSON('/api/v1/embed-channels', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: embName.trim(),
                      agent_id: embAgentId || agents[0]?.id || '',
                      primary_color: embColor,
                      page_title: embTitle.trim() || embName.trim(),
                      welcome_message: embWelcome.trim(),
                      rate_limit_per_min: embRate,
                    }),
                  })
                  setEmbName('')
                  notify('网页嵌入渠道已创建并生成 em_ 凭证')
                  loadEnterpriseData()
                }}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-[#165DFF] px-3 font-medium text-white hover:bg-[#0E42D2]"
              >
                <Plus className="h-3.5 w-3.5" />
                新建嵌入渠道
              </button>
            </div>

            {/* Embed channel cards */}
            <div className="grid gap-3 md:grid-cols-2">
              {embedChannels.map((ec) => {
                const previewUrl = `${window.location.origin}/embed/${ec.id}?token=${encodeURIComponent(ec.publish_token)}`
                return (
                  <div key={ec.id} className="space-y-2.5 rounded-xl border border-[#E5E7EB] p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: ec.primary_color || '#165DFF' }}
                        />
                        <span className="font-semibold text-[#1D2129]">{ec.name}</span>
                        <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                          {ec.id}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#86909C]">
                        限流 {ec.rate_limit_per_min}/min · 会话 {ec.total_sessions} · 消息 {ec.total_messages}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#4E5969]">
                      锁定智能体：<span className="font-medium text-[#1D2129]">{ec.agent_name || ec.agent_id}</span> · 凭证：
                      <code className="ml-1 rounded bg-[#F7F8FA] px-1.5 py-0.5 text-[10px] text-emerald-700">
                        {ec.publish_token}
                      </code>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <a
                        href={previewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#165DFF] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0E42D2]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        打开独立窗口实测
                      </a>
                      <button
                        onClick={() => setCodePreviewChannel(ec)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1 text-[11px] font-medium text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF]"
                      >
                        <Code2 className="h-3 w-3" />
                        嵌入代码
                      </button>
                      <button
                        onClick={async () => {
                          await apiJSON(`/api/v1/embed-channels/${ec.id}/rotate-token`, { method: 'POST' })
                          notify('em_ 嵌入凭证已轮换，旧凭证立即失效')
                          loadEnterpriseData()
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2 py-1 text-[11px] text-[#4E5969] hover:text-[#165DFF]"
                      >
                        <RotateCw className="h-3 w-3" />
                        轮换 Token
                      </button>
                      <button
                        onClick={async () => {
                          if (!confirm(`确认删除嵌入渠道「${ec.name}」？`)) return
                          await apiJSON(`/api/v1/embed-channels/${ec.id}`, { method: 'DELETE' })
                          notify('嵌入渠道已删除')
                          loadEnterpriseData()
                        }}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>

            {codePreviewChannel && (
              <div className="rounded-xl border border-[#165DFF]/30 bg-[#111827] p-4 text-xs text-slate-200">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-white">
                    一键复制嵌入代码 · {codePreviewChannel.name}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const snippet = `<iframe src="${window.location.origin}/embed/${codePreviewChannel.id}?token=${codePreviewChannel.publish_token}" width="420" height="640" style="border:none;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,0.12);" allow="clipboard-write"></iframe>`
                        navigator.clipboard.writeText(snippet)
                        notify('iframe 嵌入代码已复制')
                      }}
                      className="inline-flex items-center gap-1 rounded bg-[#165DFF] px-2.5 py-1 text-[11px] text-white"
                    >
                      <Copy className="h-3 w-3" />
                      复制代码
                    </button>
                    <button
                      onClick={() => setCodePreviewChannel(null)}
                      className="rounded bg-white/10 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                    >
                      关闭
                    </button>
                  </div>
                </div>
                <pre className="overflow-x-auto font-mono text-[11px] text-emerald-300">
{`<iframe
  src="${window.location.origin}/embed/${codePreviewChannel.id}?token=${codePreviewChannel.publish_token}"
  width="420" height="640"
  style="border:none;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,0.12);"
></iframe>`}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== ORG & 3-IM ==================== */}
      {section === 'org' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#E5E7EB] bg-white p-4">
            <span className="text-xs font-medium text-[#4E5969]">绑定三端 IM 身份：</span>
            <select
              value={bindUser}
              onChange={(e) => setBindUser(e.target.value)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name} ({u.department_name})
                </option>
              ))}
            </select>
            <select
              value={bindPlat}
              onChange={(e) => setBindPlat(e.target.value as any)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
            >
              <option value="feishu">飞书 (Feishu)</option>
              <option value="dingtalk">钉钉 (DingTalk)</option>
              <option value="wecom">企业微信 (WeCom)</option>
            </select>
            <input
              value={bindExtId}
              onChange={(e) => setBindExtId(e.target.value)}
              placeholder="外部 open_id / staff_id / userid"
              className="h-8 flex-1 min-w-[200px] rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs text-[#1D2129]"
            />
            <button
              onClick={addIMBinding}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white hover:bg-[#0E42D2]"
            >
              <Link2 className="h-3.5 w-3.5" />
              绑定账号
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-[#F2F3F5] px-5 py-3">
              <span className="text-xs font-medium text-[#86909C]">企业部门：</span>
              {departments.map((d) => (
                <span
                  key={d.id}
                  className="rounded-full border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-0.5 text-xs text-[#4E5969]"
                >
                  {d.name}
                </span>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
                  <tr>
                    <th className="px-4 py-3 font-medium">员工姓名</th>
                    <th className="px-4 py-3 font-medium">所属部门 / 角色</th>
                    <th className="px-4 py-3 font-medium">月度额度熔断</th>
                    <th className="px-4 py-3 font-medium">飞书 / 钉钉 / 企微绑定</th>
                    <th className="px-4 py-3 text-right font-medium">状态与离职秒停</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F3F5]">
                  {users.map((u) => {
                    const pct = Math.min(100, (u.used_budget_usd / Math.max(u.monthly_budget_usd, 1)) * 100)
                    return (
                      <tr key={u.id} className="hover:bg-[#F7F8FA]/80">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#1D2129]">{u.display_name}</div>
                          <div className="text-[11px] text-[#86909C]">{u.email}</div>
                        </td>
                        <td className="px-4 py-3 text-[#4E5969]">
                          {u.department_name} ·{' '}
                          <span className="rounded bg-[#EDF2FE] px-1.5 py-0.5 font-mono text-[10px] text-[#165DFF]">
                            {u.role}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-mono text-[11px] text-[#1D2129]">
                            ${u.used_budget_usd.toFixed(2)} / ${u.monthly_budget_usd.toFixed(0)}
                          </div>
                          <div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-[#F2F3F5]">
                            <div
                              className="h-full rounded-full bg-[#165DFF]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {(u.im_bindings || []).length === 0 ? (
                              <span className="text-[#86909C]">未绑定</span>
                            ) : (
                              u.im_bindings.map((b) => (
                                <span
                                  key={b.id}
                                  className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700"
                                >
                                  {b.platform}:{b.external_user_id}
                                </span>
                              ))
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <button
                            onClick={() => toggleUserStatus(u)}
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                              u.status === 'active'
                                ? 'border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100'
                                : 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            <UserX className="h-3 w-3" />
                            {u.status === 'active' ? '正常 · 一键停权' : '已停权 · 点击恢复'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== AUDIT LOGS ==================== */}
      {section === 'audit' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
            <Search className="h-3.5 w-3.5 text-[#86909C]" />
            <input
              value={auditKeyword}
              onChange={(e) => setAuditKeyword(e.target.value)}
              placeholder="按操作人、动作类型（如 rotate_credential / publish_version）或资源 ID 筛选..."
              className="flex-1 text-xs text-[#1D2129] placeholder:text-[#86909C] focus:outline-none"
            />
            <span className="text-[11px] text-[#86909C]">共 {filteredAudits.length} 条记录</span>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center gap-2 border-b border-[#F2F3F5] px-5 py-3 text-xs font-semibold text-[#1D2129]">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              企业操作审计追踪（精确到秒）
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
                  <tr>
                    <th className="px-4 py-3 font-medium">时间</th>
                    <th className="px-4 py-3 font-medium">操作人</th>
                    <th className="px-4 py-3 font-medium">来源端</th>
                    <th className="px-4 py-3 font-medium">审计动作</th>
                    <th className="px-4 py-3 font-medium">目标资源</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F3F5]">
                  {filteredAudits.map((a) => (
                    <tr key={a.id} className="hover:bg-[#F7F8FA]/80">
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#86909C]">
                        {new Date(a.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[#1D2129]">{a.actor_name}</td>
                      <td className="px-4 py-2.5">
                        <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] uppercase text-[#4E5969]">
                          {a.channel}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono font-medium text-[#165DFF]">{a.action}</td>
                      <td className="px-4 py-2.5 font-mono text-[#4E5969]">
                        {a.resource_type}/{a.resource_id}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
