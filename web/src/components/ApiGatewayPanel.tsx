import { useEffect, useState } from 'react'
import {
  Ban,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  KeyRound,
  Play,
  Plus,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react'
import { AgentItem, UserItem, apiJSON } from '../lib/api'
import { buildAPIKeysLedgerCSV } from '../lib/apiKeysExport'
import { Pagination, SearchableSelect, usePagination } from './ui'

interface APIKeyRecord {
  id: string
  name: string
  key_prefix: string
  user_id: string
  user_display_name: string
  department_name: string
  user_status: string
  agent_id: string
  agent_name: string
  rate_limit_rpm: number
  usage_count: number
  last_used_at?: string | null
  expires_at?: string | null
  revoked: boolean
  created_at: string
}

interface Props {
  agents: AgentItem[]
}

export default function ApiGatewayPanel({ agents }: Props) {
  const [keys, setKeys] = useState<APIKeyRecord[]>([])
  const [users, setUsers] = useState<UserItem[]>([])
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState('')

  // New key form
  const [name, setName] = useState('')
  const [userId, setUserId] = useState('user-admin')
  const [agentId, setAgentId] = useState('')
  const [rpm, setRpm] = useState(60)
  const [expiresDays, setExpiresDays] = useState(90)
  const [creating, setCreating] = useState(false)
  const keysPager = usePagination(keys, 10)

  // Shown ONCE immediately after creation
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<{ name: string; api_key: string; key_prefix: string } | null>(null)
  const [customTestKey, setCustomTestKey] = useState('')
  const [snippetTab, setSnippetTab] = useState<'curl' | 'stream' | 'python' | 'node' | 'tools'>('curl')

  // Live playground test
  const [testPrompt, setTestPrompt] = useState('用一句话说明企业报销或当前可用知识范围')
  const [testing, setTesting] = useState(false)
  const [testOutput, setTestOutput] = useState<string>('')

  const baseURL = `${window.location.origin}/v1`
  const effectiveTestKey = customTestKey.trim() || newlyCreatedKey?.api_key || ''
  const sampleKey = effectiveTestKey || 'cd_sk_your_enterprise_api_key'
  const activeKeyCount = keys.filter((k) => !k.revoked && k.user_status !== 'disabled').length
  const totalCallsCount = keys.reduce((acc, k) => acc + (Number(k.usage_count) || 0), 0)
  const revokedOrDisabledCount = keys.length - activeKeyCount

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3200)
  }

  async function loadAll() {
    setLoading(true)
    try {
      const [kRes, uRes] = await Promise.all([
        apiJSON<{ items: APIKeyRecord[] }>('/api/v1/api-keys'),
        apiJSON<{ items: UserItem[] }>('/api/v1/users').catch(() => ({ items: [] })),
      ])
      setKeys(kRes.items || [])
      setUsers(uRes.items || [])
    } catch (e: any) {
      notify(e?.message || '加载 API 密钥列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  async function createKey() {
    if (!name.trim()) {
      notify('请填写密钥名称（例如：Cursor 研发组 / ERP 自动同步）')
      return
    }
    setCreating(true)
    try {
      const res = await apiJSON<{ id: string; name: string; api_key: string; key_prefix: string }>('/api/v1/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          user_id: userId,
          agent_id: agentId,
          rate_limit_rpm: rpm,
          expires_days: expiresDays,
        }),
      })
      setNewlyCreatedKey({ name: res.name, api_key: res.api_key, key_prefix: res.key_prefix })
      setCustomTestKey(res.api_key)
      setName('')
      notify('企业 API Key 已签发（明文仅展示一次，请立即复制保存）')
      await loadAll()
    } catch (e: any) {
      notify(e?.message || '签发失败')
    } finally {
      setCreating(false)
    }
  }

  async function revokeKey(k: APIKeyRecord) {
    await apiJSON(`/api/v1/api-keys/${k.id}/revoke`, { method: 'POST' })
    notify(`密钥「${k.name}」已吊销，外部调用立即失效`)
    await loadAll()
  }

  async function deleteKey(k: APIKeyRecord) {
    await apiJSON(`/api/v1/api-keys/${k.id}`, { method: 'DELETE' })
    notify(`密钥「${k.name}」已删除`)
    await loadAll()
  }

  async function runLiveGatewayTest() {
    if (!effectiveTestKey) {
      notify('请先在上方签发新密钥，或在下方粘贴已保存的 cd_sk_... 明文密钥')
      return
    }
    setTesting(true)
    setTestOutput('正在请求 /v1/chat/completions ...')
    try {
      const t0 = performance.now()
      const res = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${effectiveTestKey}`,
        },
        body: JSON.stringify({
          model: 'corpdock-default',
          stream: false,
          messages: [{ role: 'user', content: testPrompt }],
        }),
      })
      const data = await res.json()
      const ms = Math.round(performance.now() - t0)
      const rlLimit = res.headers.get('X-RateLimit-Limit-Requests')
      const rlRem = res.headers.get('X-RateLimit-Remaining-Requests')
      const rlText = rlLimit ? ` · 限流余量 ${rlRem}/${rlLimit} RPM` : ''
      if (!res.ok) {
        setTestOutput(`HTTP ${res.status} 错误${rlText}：\n${JSON.stringify(data, null, 2)}`)
      } else {
        const reply = data?.choices?.[0]?.message?.content || ''
        const meta = data?.corpdock_meta || {}
        const usage = data?.usage || {}
        setTestOutput(
          `✅ 200 OK · 耗时 ${ms}ms${rlText} · Tokens: ${usage.total_tokens ?? 0} · 部门: ${meta.department || '-'} · 工具: ${(meta.tools_used || []).join(', ') || '无'}\n\n${reply}`,
        )
        await loadAll()
      }
    } catch (e: any) {
      setTestOutput(`请求异常: ${e?.message || e}`)
    } finally {
      setTesting(false)
    }
  }

  const snippets: Record<'curl' | 'stream' | 'python' | 'node' | 'tools', string> = {
    curl: `curl ${baseURL}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${sampleKey}" \\
  -d '{
    "model": "corpdock-default",
    "messages": [{"role": "user", "content": "查询公司 2026 年一线城市出差住宿上限"}]
  }'`,
    stream: `curl -N ${baseURL}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${sampleKey}" \\
  -d '{
    "model": "corpdock-default",
    "stream": true,
    "stream_options": {"include_usage": true},
    "messages": [{"role": "user", "content": "总结公司采购与差旅报销核心规定"}]
  }'`,
    python: `from openai import OpenAI

client = OpenAI(
    base_url="${baseURL}",
    api_key="${sampleKey}",
)

resp = client.chat.completions.create(
    model="corpdock-default",  # 或指定 "agent:<智能体ID>"
    messages=[{"role": "user", "content": "帮我查一下北京出差住宿和餐补标准"}],
)
print(resp.choices[0].message.content)`,
    node: `import OpenAI from 'openai'

const client = new OpenAI({
  baseURL: '${baseURL}',
  apiKey: '${sampleKey}',
})

const stream = await client.chat.completions.create({
  model: 'corpdock-default', // 或指定 'agent:<智能体ID>'
  stream: true,
  messages: [{ role: 'user', content: '核查本月出差报销和采购审批阈值' }],
})

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '')
}`,
    tools: `# Cursor / Dify / n8n / LangChain / Cherry Studio 统一接入参数
Base URL : ${baseURL}
API Key  : ${sampleKey}
Model ID : corpdock-default   (或先调用 GET ${baseURL}/models 查看部门可见智能体 agent:xxx)

# LangChain Python 示例：
from langchain_openai import ChatOpenAI
llm = ChatOpenAI(base_url="${baseURL}", api_key="${sampleKey}", model="corpdock-default")
print(llm.invoke("总结当前部门知识库里的核心制度").content)`,
  }

  return (
    <div className="w-full space-y-5 p-7">
      {toast && (
        <div className="fixed right-6 top-6 z-50 flex items-center gap-2 rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] px-4 py-2 text-xs font-medium text-[#0B7A56] shadow-md">
          <CheckCircle2 className="h-4 w-4" />
          {toast}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3 pr-10">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-[#1D2129]">
            <Code2 className="h-5 w-5 text-[#0D9468]" />
            API 集成与 OpenAI 兼容网关
          </h2>
          <p className="mt-1 text-xs text-[#86909C]">
            签发绑定企业员工身份的 <code className="rounded bg-[#F4F5F7] px-1 py-0.5 font-mono text-[11px] text-[#1D2129]">cd_sk_...</code> 密钥，让 Cursor、Dify、n8n、Python 脚本或企业 ERP 通过标准 OpenAI SDK 直接调用企坞助手、部门隔离知识库与 34 项工具，并自动执行离职秒停、频率限流与积分计费。
          </p>
        </div>
        <div className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-1.5 text-right">
          <div className="text-[10px] font-medium text-[#0B7A56]">OpenAI Base URL</div>
          <div className="flex items-center gap-1.5 font-mono text-xs text-[#1D2129]">
            <span>{baseURL}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(baseURL)
                notify('已复制 OpenAI Base URL')
              }}
              className="rounded p-0.5 text-[#0B7A56] hover:bg-[#EEF7F3]"
              title="复制 Base URL"
            >
              <Copy className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Gateway KPI Summary */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-[#EAECEF] bg-white px-4 py-3">
          <div className="text-[11px] text-[#86909C]">生效中企业密钥</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#0B7A56]">{activeKeyCount}</div>
        </div>
        <div className="rounded-xl border border-[#EAECEF] bg-white px-4 py-3">
          <div className="text-[11px] text-[#86909C]">累计 OpenAI 网关调用</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#1D2129]">{totalCallsCount.toLocaleString()} 次</div>
        </div>
        <div className="rounded-xl border border-[#EAECEF] bg-white px-4 py-3">
          <div className="text-[11px] text-[#86909C]">已吊销 / 离职失效</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#4E5969]">{revokedOrDisabledCount}</div>
        </div>
      </div>

      {/* Create Key Form */}
      <div className="space-y-3 rounded-xl border border-[#EAECEF] bg-white p-5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#1D2129]">
          <KeyRound className="h-4 w-4 text-[#0D9468]" />
          签发新的企业 API 密钥（仅存储 SHA-256 哈希，明文绝不落库）
        </div>
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label htmlFor="api-key-name" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
              密钥名称 *
            </label>
            <input
              id="api-key-name"
              name="api_key_name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：ERP 审批脚本 / 研发 Cursor"
              className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 text-xs text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-3">
            <label htmlFor="api-key-user" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
              绑定企业员工（继承部门 RBAC）
            </label>
            <SearchableSelect
              id="api-key-user"
              ariaLabel="选择绑定企业员工"
              size="sm"
              value={userId}
              onChange={(val) => setUserId(val)}
              placeholder="选择员工..."
              searchPlaceholder="搜索姓名、部门..."
              options={
                users.length === 0
                  ? [{ value: 'user-admin', label: 'Leo (企业超管)' }]
                  : users.map((u) => ({
                      value: u.id,
                      label: u.display_name,
                      sublabel: u.department_name || '全员',
                    }))
              }
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="api-key-agent" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
              锁定智能体（可选）
            </label>
            <SearchableSelect
              id="api-key-agent"
              ariaLabel="选择锁定智能体"
              size="sm"
              allowClear
              clearLabel="调用方自由指定"
              placeholder="调用方自由指定"
              searchPlaceholder="搜索智能体..."
              value={agentId}
              onChange={(val) => setAgentId(val)}
              options={agents.map((a) => ({ value: a.id, label: a.name, sublabel: a.slug }))}
            />
          </div>
          <div className="md:col-span-1">
            <label htmlFor="api-key-rpm" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
              RPM 限流
            </label>
            <input
              id="api-key-rpm"
              name="api_key_rpm"
              type="number"
              min={1}
              max={600}
              value={rpm}
              onChange={(e) => setRpm(Number(e.target.value) || 60)}
              className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2 text-xs text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="api-key-exp" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
              有效期（天，0=永久）
            </label>
            <input
              id="api-key-exp"
              name="api_key_exp"
              type="number"
              min={0}
              max={3650}
              value={expiresDays}
              onChange={(e) => setExpiresDays(Number(e.target.value) || 0)}
              className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2 text-xs text-[#1D2129]"
            />
          </div>
        </div>
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1.5 text-[11px] text-[#86909C]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#0D9468]" />
            若绑定员工被管理员「离职停权」，其名下全部 API Key 将自动失效。
          </div>
          <button
            type="button"
            disabled={creating}
            onClick={createKey}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {creating ? '签发中...' : '签发 API Key'}
          </button>
        </div>

        {/* One-time reveal banner */}
        {newlyCreatedKey && (
          <div className="rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#0B7A56]">
                新密钥「{newlyCreatedKey.name}」已签发 —— 请立即复制，关闭后将无法再次查看完整明文！
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(newlyCreatedKey.api_key)
                  notify('已复制完整 API Key 到剪贴板')
                }}
                className="inline-flex items-center gap-1 rounded-md bg-[#0D9468] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
              >
                <Copy className="h-3 w-3" />
                复制完整密钥
              </button>
            </div>
            <div className="mt-2 select-all break-all rounded-md border border-[#C5E6D8] bg-white px-3 py-1.5 font-mono text-xs text-[#1D2129]">
              {newlyCreatedKey.api_key}
            </div>
          </div>
        )}
      </div>

      {/* Existing Keys Table */}
      <div className="overflow-hidden rounded-xl border border-[#EAECEF] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] px-5 py-3">
          <div className="flex items-center gap-2.5">
            <div className="text-xs font-semibold text-[#1D2129]">已签发密钥列表（{keys.length}）</div>
            {keys.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const csv = buildAPIKeysLedgerCSV(keys)
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `corpdock-api-keys-${new Date().toISOString().slice(0, 10)}.csv`
                  a.click()
                  URL.revokeObjectURL(url)
                  notify(`已导出 ${keys.length} 条脱敏密钥台账 CSV`)
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-[#F6FBF9] px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                <Download className="h-3 w-3" />
                导出台账 CSV
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[#86909C]">
            <span>支持</span>
            <code className="rounded bg-[#F4F5F7] px-1.5 py-0.5 font-mono text-[10.5px] text-[#4E5969]">/v1/models</code>
            <span>·</span>
            <code className="rounded bg-[#F4F5F7] px-1.5 py-0.5 font-mono text-[10.5px] text-[#4E5969]">/v1/chat/completions</code>
            <span>（含 SSE 流式）</span>
          </div>
        </div>
        {loading ? (
          <div className="p-6 text-center text-xs text-[#86909C]">加载中...</div>
        ) : keys.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#86909C]">
            尚未签发企业 API 密钥。点击上方「签发 API Key」即可开始通过 OpenAI SDK 调用企坞。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#EAECEF] bg-[#F7F8FA] text-[11px] text-[#4E5969]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">名称与前缀</th>
                  <th className="px-4 py-2.5 font-medium">绑定员工 / 部门</th>
                  <th className="px-4 py-2.5 font-medium">路由范围</th>
                  <th className="px-4 py-2.5 font-medium">限流 / 调用</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F5]">
                {keysPager.items.map((k) => {
                  const expired = k.expires_at ? new Date(k.expires_at).getTime() < Date.now() : false
                  return (
                    <tr key={k.id} className="hover:bg-[#FAFAFB]">
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-[#1D2129]">{k.name}</div>
                        <div className="font-mono text-[11px] text-[#86909C]">{k.key_prefix}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="text-[#1D2129]">{k.user_display_name}</div>
                        <div className="text-[11px] text-[#86909C]">{k.department_name}</div>
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#4E5969]">
                        {k.agent_id ? k.agent_name || k.agent_id : '全部允许的智能体'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#4E5969]">
                        {k.rate_limit_rpm} RPM · {k.usage_count} 次
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {k.revoked ? (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-700">已吊销</span>
                          ) : k.user_status === 'disabled' ? (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">员工已停权</span>
                          ) : expired ? (
                            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600">已过期</span>
                          ) : (
                            <>
                              <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">生效中</span>
                              {(k as any).expiring_soon && typeof (k as any).days_until_expiry === 'number' && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                                  剩 {(k as any).days_until_expiry} 天到期
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {!k.revoked && (
                            <button
                              type="button"
                              onClick={() => revokeKey(k)}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                              title="吊销密钥"
                            >
                              <Ban className="h-3 w-3" />
                              吊销
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteKey(k)}
                            className="inline-flex items-center rounded-md border border-[#E5E7EB] p-1 text-[#86909C] hover:border-red-200 hover:text-red-600"
                            title="删除记录"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <Pagination
              total={keysPager.total}
              page={keysPager.page}
              pageSize={keysPager.pageSize}
              onPageChange={keysPager.setPage}
              onPageSizeChange={keysPager.setPageSize}
            />
          </div>
        )}
      </div>

      {/* Integration Snippets + Live Verification */}
      <div className="space-y-3 rounded-xl border border-[#EAECEF] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#1D2129]">
            <Terminal className="h-4 w-4 text-[#0D9468]" />
            SDK / curl 快速接入示例
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#EAECEF] bg-[#F7F8FA] p-0.5 text-[11px]">
            {(
              [
                { id: 'curl', label: 'cURL' },
                { id: 'stream', label: 'SSE 流式' },
                { id: 'python', label: 'Python' },
                { id: 'node', label: 'Node.js / TS' },
                { id: 'tools', label: 'Cursor / Dify / LangChain' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSnippetTab(t.id)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  snippetTab === t.id ? 'bg-[#0D9468] text-white' : 'text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="relative">
          <pre className="overflow-x-auto rounded-lg border border-[#EAECEF] bg-[#111827] p-3.5 font-mono text-[11px] leading-relaxed text-[#E5E7EB]">
            {snippets[snippetTab]}
          </pre>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(snippets[snippetTab])
              notify('已复制接入代码片段')
            }}
            className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[10px] font-medium text-white hover:bg-white/20"
          >
            <Copy className="h-3 w-3" />
            复制代码
          </button>
        </div>

        {/* Live Test Bar */}
        <div className="grid gap-2 pt-1 md:grid-cols-12">
          <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
            <input type="text" name="hidden_username" autoComplete="username" value="api-gateway-key" readOnly hidden aria-hidden="true" tabIndex={-1} />
            <input
              id="api-gateway-test-key"
              name="api_gateway_test_key"
              type="password"
              autoComplete="new-password"
              value={customTestKey}
              onChange={(e) => setCustomTestKey(e.target.value)}
              placeholder="粘贴已有 cd_sk_... 密钥（刚签发时自动填入）"
              className="h-8 rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs text-[#1D2129] md:col-span-4"
            />
          </form>
          <input
            id="api-gateway-test-prompt"
            name="api_gateway_test_prompt"
            value={testPrompt}
            onChange={(e) => setTestPrompt(e.target.value)}
            placeholder="输入问题，实弹测试 /v1/chat/completions..."
            className="h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs text-[#1D2129] md:col-span-5"
          />
          <button
            type="button"
            disabled={testing || !effectiveTestKey}
            onClick={runLiveGatewayTest}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3] disabled:opacity-50 md:col-span-3"
          >
            <Play className="h-3.5 w-3.5" />
            {testing ? '实弹调用中...' : '实弹验证网关'}
          </button>
        </div>
        {testOutput && (
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#EAECEF] bg-[#F7F8FA] p-3 font-mono text-[11px] text-[#1D2129]">
            {testOutput}
          </pre>
        )}
      </div>
    </div>
  )
}
