import { useEffect, useState } from 'react'
import {
  Clock,
  Download,
  FileText,
  KeyRound,
  Plug,
  Plus,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import {
  AgentItem,
  ArtifactItem,
  AutomationItem,
  ConnectorItem,
  CredentialItem,
  SkillItem,
  apiJSON,
  formatBytes,
} from '../lib/api'

interface Props {
  agents: AgentItem[]
}

export default function AssetsPage({ agents }: Props) {
  const [tab, setTab] = useState<'skills' | 'connectors' | 'credentials' | 'artifacts' | 'automations'>('skills')
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [connectors, setConnectors] = useState<ConnectorItem[]>([])
  const [credentials, setCredentials] = useState<CredentialItem[]>([])
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([])
  const [automations, setAutomations] = useState<AutomationItem[]>([])

  // Quick creation forms
  const [skillName, setSkillName] = useState('')
  const [skillCat, setSkillCat] = useState('财务分析')
  const [skillMD, setSkillMD] = useState('')

  const [credName, setCredName] = useState('')
  const [credSecret, setCredSecret] = useState('')

  const [connName, setConnName] = useState('')
  const [connURL, setConnURL] = useState('')

  const [autoName, setAutoName] = useState('')
  const [autoCron, setAutoCron] = useState('0 9 * * 1-5')
  const [autoPrompt, setAutoPrompt] = useState('')

  async function refreshAll() {
    const [sk, co, cr, ar, au] = await Promise.all([
      apiJSON<{ items: SkillItem[] }>('/api/v1/skills'),
      apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors'),
      apiJSON<{ items: CredentialItem[] }>('/api/v1/credentials'),
      apiJSON<{ items: ArtifactItem[] }>('/api/v1/artifacts'),
      apiJSON<{ items: AutomationItem[] }>('/api/v1/automations'),
    ])
    setSkills(sk.items || [])
    setConnectors(co.items || [])
    setCredentials(cr.items || [])
    setArtifacts(ar.items || [])
    setAutomations(au.items || [])
  }

  useEffect(() => {
    refreshAll().catch(() => {})
  }, [])

  async function addSkill() {
    if (!skillName.trim()) return
    await apiJSON('/api/v1/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: skillName.trim(),
        category: skillCat,
        description: skillName.trim(),
        content_md: skillMD || `# Skill: ${skillName}\n\n执行标准 SOP 说明...`,
      }),
    })
    setSkillName('')
    setSkillMD('')
    refreshAll()
  }

  async function addCredential() {
    if (!credName.trim() || !credSecret.trim()) return
    await apiJSON('/api/v1/credentials', {
      method: 'POST',
      body: JSON.stringify({ name: credName.trim(), secret_value: credSecret.trim(), cred_type: 'api_key' }),
    })
    setCredName('')
    setCredSecret('')
    refreshAll()
  }

  async function addConnector() {
    if (!connName.trim()) return
    await apiJSON('/api/v1/connectors', {
      method: 'POST',
      body: JSON.stringify({
        name: connName.trim(),
        endpoint_url: connURL.trim() || 'http://localhost:9090/mcp',
        tool_allowlist: ['read_data', 'write_data'],
        require_approval_tools: ['write_data'],
      }),
    })
    setConnName('')
    setConnURL('')
    refreshAll()
  }

  async function addAutomation() {
    if (!autoName.trim() || !autoPrompt.trim()) return
    await apiJSON('/api/v1/automations', {
      method: 'POST',
      body: JSON.stringify({
        name: autoName.trim(),
        agent_id: agents[0]?.id ?? '',
        cron_expr: autoCron,
        prompt: autoPrompt.trim(),
        push_channels: ['web', 'feishu', 'dingtalk', 'wecom'],
      }),
    })
    setAutoName('')
    setAutoPrompt('')
    refreshAll()
  }

  const tabs = [
    { id: 'skills', label: `企业 Skills (${skills.length})`, icon: Sparkles },
    { id: 'connectors', label: `MCP 连接器 (${connectors.length})`, icon: Plug },
    { id: 'credentials', label: `AES 凭据库 (${credentials.length})`, icon: KeyRound },
    { id: 'artifacts', label: `产物文件 (${artifacts.length})`, icon: FileText },
    { id: 'automations', label: `定时任务 (${automations.length})`, icon: Clock },
  ] as const

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div>
        <h2 className="text-lg font-semibold text-white">AI 企业资产与自动化中心</h2>
        <p className="mt-1 text-xs text-zinc-400">
          统一沉淀企业私有 SKILL.md、MCP 外部连接器（支持写操作审批拦截）、AES-256-GCM 凭据保险库、沙箱产物文件与定时推送任务。
        </p>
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

      {tab === 'skills' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
            <div className="text-xs font-medium text-zinc-300">上传企业自定义 Skill (兼容标准 SKILL.md)</div>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder="Skill 名称（如：合同风控审查）"
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <input
                value={skillCat}
                onChange={(e) => setSkillCat(e.target.value)}
                placeholder="分类"
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <button
                onClick={addSkill}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" />
                发布到企业库
              </button>
            </div>
            <textarea
              rows={2}
              value={skillMD}
              onChange={(e) => setSkillMD(e.target.value)}
              placeholder="# Skill 指令内容 (Markdown)..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-xs text-zinc-200"
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {skills.map((s) => (
              <div key={s.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-white text-sm">{s.name}</span>
                  <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] text-indigo-300">
                    {s.category} · {s.policy_mode}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-400">{s.description}</p>
                <pre className="mt-3 max-h-28 overflow-auto rounded-lg bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-400">
                  {s.content_md}
                </pre>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'connectors' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <input
              value={connName}
              onChange={(e) => setConnName(e.target.value)}
              placeholder="连接器名称（如：金蝶云星空 MCP）"
              className="flex-1 min-w-[200px] rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <input
              value={connURL}
              onChange={(e) => setConnURL(e.target.value)}
              placeholder="MCP Server URL (http://...)"
              className="flex-1 min-w-[220px] rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              onClick={addConnector}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
            >
              新建 MCP 连接器
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {connectors.map((c) => (
              <div key={c.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-white text-sm">{c.name}</span>
                  <span className="font-mono text-[10px] text-zinc-400">{c.transport}</span>
                </div>
                <div className="font-mono text-xs text-indigo-300">{c.endpoint_url}</div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(c.require_approval_tools || []).map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300"
                    >
                      <ShieldAlert className="h-3 w-3" />
                      高危审批: {t}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'credentials' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <input
              value={credName}
              onChange={(e) => setCredName(e.target.value)}
              placeholder="凭据名称（如：ERP 生产 Token）"
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <input
              type="password"
              value={credSecret}
              onChange={(e) => setCredSecret(e.target.value)}
              placeholder="密钥明文（落库前自动 AES-256-GCM 加密）"
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              onClick={addCredential}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white"
            >
              加密入库
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {credentials.length === 0 ? (
              <div className="col-span-2 py-8 text-center text-xs text-zinc-500">
                暂未存入企业凭据；存入后仅展示脱敏掩码，沙箱容器永不可见明文。
              </div>
            ) : (
              credentials.map((cr) => (
                <div key={cr.id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-white text-sm">{cr.name}</span>
                    <span className="font-mono text-xs text-emerald-400">{cr.masked_secret}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-zinc-500">
                    类型: {cr.cred_type} · AES-256-GCM 加密托管
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'artifacts' && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          {artifacts.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              尚无沙箱交付产物；去「独立对话工作台」点击预设问题生成 Q4 销售 Excel/HTML 报告后将在此集中归档。
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/80">
              {artifacts.map((a) => (
                <div key={a.id} className="flex items-center justify-between py-3">
                  <div>
                    <div className="text-sm font-medium text-zinc-100">{a.filename}</div>
                    <div className="text-[11px] text-zinc-500">
                      Session: {a.session_id} · {formatBytes(a.size_bytes)} · {a.mime_type}
                    </div>
                  </div>
                  <a
                    href={a.download_url}
                    download={a.filename}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载文件
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'automations' && (
        <div className="space-y-4">
          <div className="grid gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:grid-cols-4">
            <input
              value={autoName}
              onChange={(e) => setAutoName(e.target.value)}
              placeholder="定时任务名"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <input
              value={autoCron}
              onChange={(e) => setAutoCron(e.target.value)}
              placeholder="Cron (0 9 * * 1-5)"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-white"
            />
            <input
              value={autoPrompt}
              onChange={(e) => setAutoPrompt(e.target.value)}
              placeholder="执行提示词（跑完推三端 IM）"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              onClick={addAutomation}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white"
            >
              添加定时任务
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {automations.map((au) => (
              <div key={au.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-white text-sm">{au.name}</span>
                  <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                    {au.cron_expr}
                  </span>
                </div>
                <p className="mt-2 text-xs text-zinc-400">{au.prompt}</p>
                <div className="mt-3 flex gap-1.5">
                  {(au.push_channels || []).map((c) => (
                    <span
                      key={c}
                      className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] uppercase text-zinc-400"
                    >
                      推送: {c}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
