import { useEffect, useState } from 'react'
import {
  Activity,
  Cpu,
  Layers,
  Link2,
  MessageSquare,
  Plus,
  Save,
  ShieldCheck,
  UserX,
  Users,
  Zap,
} from 'lucide-react'
import {
  AgentItem,
  AuditLogItem,
  ChannelConfigItem,
  DepartmentItem,
  ModelItem,
  UserItem,
  apiJSON,
} from '../lib/api'

interface Props {
  agents: AgentItem[]
  models: ModelItem[]
  departments: DepartmentItem[]
  onReloadGlobal: () => void
}

export default function EnterprisePage({ agents, models, departments, onReloadGlobal }: Props) {
  const [tab, setTab] = useState<'models' | 'modules' | 'org' | 'channels' | 'audit'>('models')
  const [users, setUsers] = useState<UserItem[]>([])
  const [channels, setChannels] = useState<ChannelConfigItem[]>([])
  const [audits, setAudits] = useState<AuditLogItem[]>([])
  const [modules, setModules] = useState<Record<string, any>>({})
  const [saveNotice, setSaveNotice] = useState('')

  // Add/Edit Model
  const [mName, setMName] = useState('')
  const [mBase, setMBase] = useState('https://api.deepseek.com/v1')
  const [mModelId, setMModelId] = useState('deepseek-chat')
  const [mKey, setMKey] = useState('')
  const [testResult, setTestResult] = useState<Record<string, string>>({})

  // Quick add IM binding
  const [bindUser, setBindUser] = useState('user-sales1')
  const [bindPlat, setBindPlat] = useState<'feishu' | 'dingtalk' | 'wecom'>('feishu')
  const [bindExtId, setBindExtId] = useState('')

  async function loadEnterpriseData() {
    const [u, ch, au, mod] = await Promise.all([
      apiJSON<{ items: UserItem[] }>('/api/v1/users'),
      apiJSON<{ items: ChannelConfigItem[] }>('/api/v1/channels'),
      apiJSON<{ items: AuditLogItem[] }>('/api/v1/audit/logs'),
      apiJSON<{ modules: Record<string, any> }>('/api/v1/system/modules'),
    ])
    setUsers(u.items || [])
    setChannels(ch.items || [])
    setAudits(au.items || [])
    setModules(mod.modules || {})
  }

  useEffect(() => {
    loadEnterpriseData().catch(() => {})
  }, [])

  async function addModel() {
    if (!mName.trim() || !mBase.trim() || !mModelId.trim()) return
    await apiJSON('/api/v1/models', {
      method: 'POST',
      body: JSON.stringify({
        name: mName.trim(),
        base_url: mBase.trim(),
        model_id: mModelId.trim(),
        api_key: mKey.trim(),
        is_default: true,
      }),
    })
    setMName('')
    setMKey('')
    onReloadGlobal()
    loadEnterpriseData()
  }

  async function testModel(id: string) {
    setTestResult((p) => ({ ...p, [id]: '测试连通中...' }))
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
    setSaveNotice('模块空间配置已持久化到 PostgreSQL！')
    setTimeout(() => setSaveNotice(''), 3000)
    loadEnterpriseData()
  }

  async function toggleUserStatus(u: UserItem) {
    const next = u.status === 'active' ? 'disabled' : 'active'
    await apiJSON(`/api/v1/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: next }),
    })
    loadEnterpriseData()
  }

  async function addIMBinding() {
    if (!bindExtId.trim()) return
    await apiJSON(`/api/v1/users/${bindUser}/im-bindings`, {
      method: 'POST',
      body: JSON.stringify({ platform: bindPlat, external_user_id: bindExtId.trim() }),
    })
    setBindExtId('')
    loadEnterpriseData()
  }

  async function saveChannel(ch: ChannelConfigItem) {
    await apiJSON(`/api/v1/channels/${ch.platform}`, {
      method: 'PUT',
      body: JSON.stringify({
        app_id: ch.app_id,
        default_agent_id: ch.default_agent_id || agents[0]?.id,
        enabled: ch.enabled,
      }),
    })
    setSaveNotice(`${ch.name} 配置已保存`)
    setTimeout(() => setSaveNotice(''), 2500)
    loadEnterpriseData()
  }

  const tabs = [
    { id: 'models', label: '模型管理 (BYOK)', icon: Cpu },
    { id: 'modules', label: '模块空间 (6大可插拔)', icon: Layers },
    { id: 'org', label: '组织与三端账号绑定', icon: Users },
    { id: 'channels', label: '飞书/钉钉/企微长连接', icon: MessageSquare },
    { id: 'audit', label: `安全审计日志 (${audits.length})`, icon: Activity },
  ] as const

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">企业控制台与可插拔治理中心</h2>
          <p className="mt-1 text-xs text-zinc-400">
            专为 100 人以下小公司设计：统一 BYOK 加密密钥、6 大模块热插拔、跨飞书/钉钉/企微统一账号与离职一键停权、全链路操作审计。
          </p>
        </div>
        {saveNotice && (
          <span className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-300">
            {saveNotice}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-zinc-800 pb-3">
        {tabs.map((t) => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'border border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          )
        })}
      </div>

      {tab === 'models' && (
        <div className="space-y-4">
          <div className="grid gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:grid-cols-5">
            <input
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="名称（如：公司 DeepSeek）"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <input
              value={mBase}
              onChange={(e) => setMBase(e.target.value)}
              placeholder="Base URL"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white"
            />
            <input
              value={mModelId}
              onChange={(e) => setMModelId(e.target.value)}
              placeholder="Model ID"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white"
            />
            <input
              type="password"
              value={mKey}
              onChange={(e) => setMKey(e.target.value)}
              placeholder="API Key (AES加密)"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              onClick={addModel}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              添加并设为默认
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {models.map((m) => (
              <div key={m.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-white text-sm">
                    {m.name} {m.is_default && <span className="ml-1 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">默认</span>}
                  </div>
                  <button
                    onClick={() => testModel(m.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-200 hover:border-indigo-500"
                  >
                    <Zap className="h-3 w-3 text-amber-400" />
                    连通测试
                  </button>
                </div>
                <div className="font-mono text-[11px] text-zinc-400">
                  {m.model_id} · {m.base_url}
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className={m.has_api_key ? 'text-emerald-400' : 'text-amber-400'}>
                    {m.has_api_key ? `API Key 已加密托管 (${m.masked_api_key})` : '尚未填入 API Key（当前走本地沙箱演示模式）'}
                  </span>
                  {testResult[m.id] && <span className="text-indigo-300">{testResult[m.id]}</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'modules' && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {[
              { key: 'agent_engine', title: '1. AgentEngine（自主规划循环）', desc: '默认 CloudWeGo Eino，可切换 ADK-Go 或 ACP 外挂容器' },
              { key: 'sandbox_runtime', title: '2. SandboxRuntime（隔离执行沙箱）', desc: '默认轻量 Docker SDK，大客户可一键切 OpenSandbox / E2B' },
              { key: 'knowledge_engine', title: '3. KnowledgeEngine（企业 RAG 引擎）', desc: '默认 PG pgvector SQL 部门硬隔离，可切换 LightRAG / RAGFlow' },
              { key: 'doc_parser', title: '4. DocParser（文档解析引擎）', desc: '默认 MarkItDown（免 GPU），扫描件可热切 MinerU / Docling' },
              { key: 'embedding_provider', title: '5. EmbeddingProvider（向量化模型）', desc: '支持 BGE-M3 / Qwen / OpenAI / Ollama 一键切换' },
            ].map((item) => {
              const cfg = modules[item.key] || { active: '', options: [] }
              return (
                <div key={item.key} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2.5">
                  <div className="text-sm font-semibold text-white">{item.title}</div>
                  <div className="text-xs text-zinc-400">{item.desc}</div>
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
                        className={`rounded-lg px-3 py-1.5 font-mono text-xs transition ${
                          cfg.active === opt
                            ? 'bg-indigo-600 text-white'
                            : 'border border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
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
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-medium text-white hover:bg-emerald-500"
          >
            <Save className="h-4 w-4" />
            保存模块空间热插拔配置
          </button>
        </div>
      )}

      {tab === 'org' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <span className="text-xs text-zinc-400">绑定三端 IM 身份：</span>
            <select
              value={bindUser}
              onChange={(e) => setBindUser(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name}
                </option>
              ))}
            </select>
            <select
              value={bindPlat}
              onChange={(e) => setBindPlat(e.target.value as any)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="feishu">飞书 (Feishu)</option>
              <option value="dingtalk">钉钉 (DingTalk)</option>
              <option value="wecom">企业微信 (WeCom)</option>
            </select>
            <input
              value={bindExtId}
              onChange={(e) => setBindExtId(e.target.value)}
              placeholder="外部 open_id / staff_id / userid"
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-white"
            />
            <button
              onClick={addIMBinding}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white"
            >
              <Link2 className="h-3.5 w-3.5" />
              绑定账号
            </button>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 overflow-x-auto">
            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              {departments.map((d) => (
                <span key={d.id} className="rounded-full border border-zinc-800 bg-zinc-950 px-3 py-1 text-zinc-300">
                  {d.name}
                </span>
              ))}
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 text-zinc-400">
                <tr>
                  <th className="pb-2.5">员工</th>
                  <th className="pb-2.5">部门 / 角色</th>
                  <th className="pb-2.5">月度预算熔断</th>
                  <th className="pb-2.5">三端 IM 统一绑定</th>
                  <th className="pb-2.5 text-right">离职一键停权</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3">
                      <div className="font-medium text-white">{u.display_name}</div>
                      <div className="text-[11px] text-zinc-500">{u.email}</div>
                    </td>
                    <td className="py-3 text-zinc-300">
                      {u.department_name} · <span className="font-mono text-[10px] text-indigo-300">{u.role}</span>
                    </td>
                    <td className="py-3 font-mono text-zinc-300">
                      ${u.used_budget_usd.toFixed(2)} / ${u.monthly_budget_usd.toFixed(0)}
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-1">
                        {(u.im_bindings || []).length === 0 ? (
                          <span className="text-zinc-600">未绑定</span>
                        ) : (
                          u.im_bindings.map((b) => (
                            <span
                              key={b.id}
                              className="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                            >
                              {b.platform}:{b.external_user_id}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="py-3 text-right">
                      <button
                        onClick={() => toggleUserStatus(u)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                          u.status === 'active'
                            ? 'border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                            : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        }`}
                      >
                        <UserX className="h-3 w-3" />
                        {u.status === 'active' ? '正常 · 点击停权' : '已停权 · 点击恢复'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'channels' && (
        <div className="grid gap-4 md:grid-cols-3">
          {channels.map((ch, idx) => (
            <div key={ch.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-white text-sm">{ch.name}</div>
                <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] text-indigo-300">
                  {ch.mode}
                </span>
              </div>
              <div className="text-[11px] text-zinc-400">
                免公网 IP WebSocket 长连接模式 · 员工直接在聊天窗 @数字员工 无感使用
              </div>
              <input
                value={ch.app_id}
                onChange={(e) => {
                  const next = [...channels]
                  next[idx] = { ...ch, app_id: e.target.value }
                  setChannels(next)
                }}
                placeholder="填写 App ID / Bot ID"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white"
              />
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={ch.enabled}
                  onChange={(e) => {
                    const next = [...channels]
                    next[idx] = { ...ch, enabled: e.target.checked }
                    setChannels(next)
                  }}
                />
                启用该通道长连接
              </label>
              <button
                onClick={() => saveChannel(ch)}
                className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                保存通道配置
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'audit' && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 overflow-x-auto">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            企业操作审计追踪（精确到秒）
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-800 text-zinc-400">
              <tr>
                <th className="pb-2">时间</th>
                <th className="pb-2">操作人</th>
                <th className="pb-2">端</th>
                <th className="pb-2">动作</th>
                <th className="pb-2">目标资源</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70 text-zinc-300">
              {audits.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 font-mono text-[11px] text-zinc-400">
                    {new Date(a.created_at).toLocaleString()}
                  </td>
                  <td className="py-2">{a.actor_name}</td>
                  <td className="py-2 uppercase text-zinc-400">{a.channel}</td>
                  <td className="py-2 font-mono text-indigo-300">{a.action}</td>
                  <td className="py-2 font-mono text-zinc-400">
                    {a.resource_type}/{a.resource_id}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
