import { useEffect, useState } from 'react'
import { Bot, Container, Plus, RefreshCw, Shield, Trash2 } from 'lucide-react'
import { AgentItem, ModelItem, RuntimeItem, apiJSON } from '../lib/api'

interface Props {
  agents: AgentItem[]
  models: ModelItem[]
  onReload: () => void
}

export default function AgentsPage({ agents, models, onReload }: Props) {
  const [runtimes, setRuntimes] = useState<RuntimeItem[]>([])
  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [sysPrompt, setSysPrompt] = useState(
    '你是 CorpDock 企业专属智能体，请优先调用授权知识库与隔离沙箱交付结果。',
  )
  const [modelId, setModelId] = useState(models[0]?.id ?? '')
  const [sandboxEnabled, setSandboxEnabled] = useState(true)

  async function loadRuntimes() {
    try {
      const res = await apiJSON<{ items: RuntimeItem[] }>('/api/v1/runtimes')
      setRuntimes(res.items || [])
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadRuntimes()
  }, [])

  async function handleCreate() {
    if (!name.trim()) return
    await apiJSON('/api/v1/agents', {
      method: 'POST',
      body: JSON.stringify({
        name: name.trim(),
        description: desc.trim(),
        system_prompt: sysPrompt,
        model_provider_id: modelId,
        sandbox_enabled: sandboxEnabled,
        channels: ['web', 'feishu', 'dingtalk', 'wecom'],
      }),
    })
    setName('')
    setDesc('')
    setShowCreate(false)
    onReload()
  }

  async function destroyRuntime(id: string) {
    await apiJSON(`/api/v1/runtimes/${id}`, { method: 'DELETE' })
    loadRuntimes()
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">企业智能体与托管运行时 (Managed Agents)</h2>
          <p className="mt-1 text-xs text-zinc-400">
            对齐 WorkBuddy Managed Agents 理念：统一配置 Agent Manifest、模型、Skill、沙箱网络隔离策略，并实时观测云端容器 Runtime。
          </p>
        </div>
        <button
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
        >
          <Plus className="h-4 w-4" />
          创建企业 Agent
        </button>
      </div>

      {showCreate && (
        <div className="rounded-2xl border border-indigo-500/30 bg-zinc-900/90 p-5 space-y-3">
          <div className="text-sm font-medium text-white">新建企业托管智能体</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Agent 名称（如：财务对账数字员工）"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <select
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.model_id})
                </option>
              ))}
            </select>
          </div>
          <input
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="一句话岗位描述"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
          />
          <textarea
            rows={3}
            value={sysPrompt}
            onChange={(e) => setSysPrompt(e.target.value)}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-200"
          />
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={sandboxEnabled}
                onChange={(e) => setSandboxEnabled(e.target.checked)}
              />
              启用隔离 Docker 沙箱（允许写 Python 脚本与生成 Office 产物）
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300"
              >
                取消
              </button>
              <button
                onClick={handleCreate}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white"
              >
                保存并发布
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Agent Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {agents.map((ag) => (
          <div
            key={ag.id}
            className="rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-5 transition hover:border-zinc-700"
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
                  <Bot className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{ag.name}</span>
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                      {ag.version}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-500">{ag.slug}</div>
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  ag.sandbox_enabled
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-sky-500/15 text-sky-300'
                }`}
              >
                {ag.sandbox_enabled ? 'Docker 沙箱已启' : '纯知识库模式'}
              </span>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-zinc-400">{ag.description}</p>
            <div className="mt-4 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-300">
                <Shield className="h-3 w-3 text-emerald-400" />
                出网策略: {ag.network_policy}
              </span>
              {(ag.channels || []).map((c) => (
                <span
                  key={c}
                  className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 uppercase text-zinc-400"
                >
                  {c}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Live Sandbox Runtimes Table */}
      <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Container className="h-4 w-4 text-emerald-400" />
            活跃云端沙箱实例 (Docker Runtimes)
          </div>
          <button
            onClick={loadRuntimes}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className="h-3 w-3" />
            刷新
          </button>
        </div>

        {runtimes.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-500">
            尚无运行中的沙箱容器；去「独立对话工作台」发起一个数据分析任务即可自动拉起隔离容器。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 text-zinc-400">
                <tr>
                  <th className="pb-2.5">Runtime ID</th>
                  <th className="pb-2.5">Session</th>
                  <th className="pb-2.5">容器 ID</th>
                  <th className="pb-2.5">配额限制</th>
                  <th className="pb-2.5">状态</th>
                  <th className="pb-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 text-zinc-300">
                {runtimes.map((rt) => (
                  <tr key={rt.id}>
                    <td className="py-2.5 font-mono">{rt.id}</td>
                    <td className="py-2.5 font-mono text-zinc-400">{rt.session_id}</td>
                    <td className="py-2.5 font-mono text-zinc-400">
                      {rt.container_id ? rt.container_id.slice(0, 12) : '-'}
                    </td>
                    <td className="py-2.5">
                      {rt.cpu_limit}C / {rt.memory_mb}MB
                    </td>
                    <td className="py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] ${
                          rt.status === 'running'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {rt.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      {rt.status === 'running' && (
                        <button
                          onClick={() => destroyRuntime(rt.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3 w-3" />
                          销毁容器
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
