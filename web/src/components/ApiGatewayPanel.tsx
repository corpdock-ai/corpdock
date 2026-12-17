import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Statistic,
  Table,
  Tag,
  Tooltip,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  Ban,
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
import { AgentItem, UserItem, apiHeaders, apiJSON } from '../lib/api'
import { buildAPIKeysLedgerCSV } from '../lib/apiKeysExport'
import { PageHeader, Pagination, SearchableSelect, usePagination } from './ui'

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
  expiring_soon?: boolean
  days_until_expiry?: number
}

interface Props {
  agents: AgentItem[]
}

export default function ApiGatewayPanel({ agents }: Props) {
  const { message } = App.useApp()
  const [keys, setKeys] = useState<APIKeyRecord[]>([])
  const [users, setUsers] = useState<UserItem[]>([])
  const [loading, setLoading] = useState(true)

  // New key modal & form
  const [createOpen, setCreateOpen] = useState(false)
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
  const [snippetTab, setSnippetTab] = useState<'curl' | 'stream' | 'python' | 'node' | 'mcp' | 'tools'>('curl')

  // Live playground test
  const [testPrompt, setTestPrompt] = useState('用一句话说明企业报销或当前可用知识范围')
  const [testing, setTesting] = useState(false)
  const [testingMCP, setTestingMCP] = useState(false)
  const [testOutput, setTestOutput] = useState<string>('')

  const baseURL = `${window.location.origin}/v1`
  const mcpURL = `${window.location.origin}/api/v1/mcp`
  const effectiveTestKey = customTestKey.trim() || newlyCreatedKey?.api_key || ''
  const sampleKey = effectiveTestKey || 'cd_sk_your_enterprise_api_key'
  const activeKeyCount = keys.filter((k) => !k.revoked && k.user_status !== 'disabled').length
  const totalCallsCount = keys.reduce((acc, k) => acc + (Number(k.usage_count) || 0), 0)
  const revokedOrDisabledCount = keys.length - activeKeyCount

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
      message.error(e?.message || '加载 API 密钥列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  async function createKey() {
    if (!name.trim()) {
      message.warning('请填写密钥名称（例如：Cursor 研发组 / ERP 自动同步）')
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
      setCreateOpen(false)
      message.success('企业 API Key 已签发（明文仅展示一次，请立即复制保存）')
      await loadAll()
    } catch (e: any) {
      message.error(e?.message || '签发失败')
    } finally {
      setCreating(false)
    }
  }

  async function revokeKey(k: APIKeyRecord) {
    try {
      await apiJSON(`/api/v1/api-keys/${k.id}/revoke`, { method: 'POST' })
      message.success(`密钥「${k.name}」已吊销，外部调用立即失效`)
      await loadAll()
    } catch (err: any) {
      message.error(err?.message || '吊销密钥失败')
    }
  }

  async function deleteKey(k: APIKeyRecord) {
    try {
      await apiJSON(`/api/v1/api-keys/${k.id}`, { method: 'DELETE' })
      message.success(`密钥「${k.name}」已删除`)
      await loadAll()
    } catch (err: any) {
      message.error(err?.message || '删除密钥失败')
    }
  }

  async function runLiveGatewayTest() {
    if (!effectiveTestKey) {
      message.warning('请先签发新密钥，或在下方粘贴已保存的 cd_sk_... 明文密钥')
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
          `[200 OK] 耗时 ${ms}ms${rlText} · Tokens: ${usage.total_tokens ?? 0} · 部门: ${meta.department || '-'} · 工具: ${(meta.tools_used || []).join(', ') || '无'}\n\n${reply}`,
        )
        await loadAll()
      }
    } catch (e: any) {
      setTestOutput(`请求异常: ${e?.message || e}`)
    } finally {
      setTesting(false)
    }
  }

  async function runLiveMCPTest() {
    setTestingMCP(true)
    setTestOutput('正在握手 /api/v1/mcp (JSON-RPC 2.0 initialize + tools/list)...')
    try {
      const t0 = performance.now()
      const authHeaders: Record<string, string> = effectiveTestKey
        ? { 'Content-Type': 'application/json', Authorization: `Bearer ${effectiveTestKey}` }
        : { 'Content-Type': 'application/json', ...apiHeaders() }
      const initRes = await fetch('/api/v1/mcp', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2026-07-28', clientInfo: { name: 'corpdock-web-probe', version: '1.0' } },
        }),
      })
      const initData = await initRes.json().catch(() => ({}))
      if (!initRes.ok || initData.error) {
        setTestOutput(`MCP 握手失败 (HTTP ${initRes.status})：\n${JSON.stringify(initData, null, 2)}`)
        return
      }
      const listRes = await fetch('/api/v1/mcp', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      })
      const listData = await listRes.json().catch(() => ({}))
      const ms = Math.round(performance.now() - t0)
      const tools: Array<{ name: string; description: string }> = listData?.result?.tools || []
      const lines = tools.map((t, i) => `  ${i + 1}. ${t.name} — ${t.description}`)
      setTestOutput(
        `[MCP 200 OK] 协议版本 ${initData?.result?.protocolVersion || '-'} · 耗时 ${ms}ms · 已暴露 ${tools.length} 个企业只读工具（受当前部门 RBAC 隔离）：\n\n${lines.join('\n')}`,
      )
    } catch (e: any) {
      setTestOutput(`MCP 测试异常: ${e?.message || e}`)
    } finally {
      setTestingMCP(false)
    }
  }

  const snippets: Record<'curl' | 'stream' | 'python' | 'node' | 'mcp' | 'tools', string> = {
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
    mcp: `// Cursor / Claude Desktop / WorkBuddy / Antigravity 标准 Streamable HTTP MCP 接入配置 (mcp.json)
{
  "mcpServers": {
    "corpdock-knowledge": {
      "url": "${mcpURL}",
      "headers": {
        "Authorization": "Bearer ${sampleKey}"
      }
    }
  }
}

// 暴露的 5 个企业只读工具（自动继承该 API Key 绑定员工的部门知识库/Wiki/图谱 RBAC 权限）：
// 1. corpdock_list_knowledge_bases  — 列出授权知识库
// 2. corpdock_kb_search             — 混合检索 + 精排 + GraphRAG（支持 kb_ids / doc_ids / tags）
// 3. corpdock_kb_read_document      — 按 doc_id 顺序精读文档切片
// 4. corpdock_wiki_search           — 检索团队 Living Wiki 文档
// 5. corpdock_graph_query           — 1~2 跳知识图谱实体关系查询`,
    tools: `# Cursor / Dify / n8n / LangChain / Cherry Studio 统一接入参数
Base URL : ${baseURL}
API Key  : ${sampleKey}
Model ID : corpdock-default   (或先调用 GET ${baseURL}/models 查看部门可见智能体 agent:xxx)

# LangChain Python 示例：
from langchain_openai import ChatOpenAI
llm = ChatOpenAI(base_url="${baseURL}", api_key="${sampleKey}", model="corpdock-default")
print(llm.invoke("总结当前部门知识库里的核心制度").content)`,
  }

  const columns: ColumnsType<APIKeyRecord> = [
    {
      title: '名称与前缀',
      dataIndex: 'name',
      key: 'name',
      render: (_, k) => (
        <div>
          <div className="font-medium text-[#1F2329]">{k.name}</div>
          <div className="font-mono text-[11px] text-[#8F959E]">{k.key_prefix}</div>
        </div>
      ),
    },
    {
      title: '绑定员工 / 部门',
      key: 'user',
      render: (_, k) => (
        <div>
          <div className="text-[#1F2329]">{k.user_display_name}</div>
          <div className="text-[11px] text-[#8F959E]">{k.department_name}</div>
        </div>
      ),
    },
    {
      title: '路由范围',
      key: 'agent',
      render: (_, k) => (
        <span className="text-xs text-[#4E5969]">
          {k.agent_id ? k.agent_name || k.agent_id : '全部允许的智能体'}
        </span>
      ),
    },
    {
      title: '限流 / 调用',
      key: 'usage',
      render: (_, k) => (
        <span className="font-mono text-xs text-[#4E5969]">
          {k.rate_limit_rpm} RPM · {k.usage_count} 次
        </span>
      ),
    },
    {
      title: '状态',
      key: 'status',
      render: (_, k) => {
        const expired = k.expires_at ? new Date(k.expires_at).getTime() < Date.now() : false
        return (
          <div className="flex flex-wrap items-center gap-1">
            {k.revoked ? (
              <Tag variant="filled" color="error" className="m-0">
                已吊销
              </Tag>
            ) : k.user_status === 'disabled' ? (
              <Tag variant="filled" color="warning" className="m-0">
                员工已停权
              </Tag>
            ) : expired ? (
              <Tag variant="filled" className="m-0">
                已过期
              </Tag>
            ) : (
              <>
                <Tag variant="filled" color="success" className="m-0">
                  生效中
                </Tag>
                {k.expiring_soon && typeof k.days_until_expiry === 'number' && (
                  <Tag variant="filled" color="warning" className="m-0">
                    剩 {k.days_until_expiry} 天到期
                  </Tag>
                )}
              </>
            )}
          </div>
        )
      },
    },
    {
      title: '操作',
      key: 'actions',
      align: 'right',
      width: 140,
      render: (_, k) => (
        <div className="inline-flex items-center gap-1.5">
          {!k.revoked && (
            <Popconfirm
              title="吊销该 API 密钥？"
              description="吊销后外部客户端的调用将立即失效。"
              okText="确认吊销"
              cancelText="取消"
              onConfirm={() => revokeKey(k)}
            >
              <Button size="small" icon={<Ban className="h-3 w-3" />}>
                吊销
              </Button>
            </Popconfirm>
          )}
          <Popconfirm
            title="删除该密钥记录？"
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => deleteKey(k)}
          >
            <Tooltip title="删除记录">
              <Button size="small" danger type="text" icon={<Trash2 className="h-3.5 w-3.5" />} />
            </Tooltip>
          </Popconfirm>
        </div>
      ),
    },
  ]

  return (
    <div className="dock-page">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Code2 className="h-4.5 w-4.5 text-[#0D9468]" />
            <span>API 集成与 OpenAI 兼容网关</span>
          </span>
        }
        subtitle={
          <span>
            签发绑定企业员工身份的 <code className="rounded bg-[#F2F3F5] px-1 py-0.5 font-mono text-[11px] text-[#1F2329]">cd_sk_...</code> 密钥，让 Cursor、Dify、n8n、Python 脚本或企业 ERP 通过标准 OpenAI SDK 调用企坞助手与知识库，并自动执行离职秒停、限流与积分计费。
          </span>
        }
        extra={
          <>
            <Tooltip title="点击复制 OpenAI Base URL">
              <Button
                icon={<Copy className="h-3.5 w-3.5" />}
                onClick={async () => {
                  const ok = await copyTextReliable(baseURL)
                  ok ? message.success('已复制 OpenAI Base URL') : message.error('复制失败，请手动选中复制')
                }}
              >
                <span className="font-mono text-xs">{baseURL}</span>
              </Button>
            </Tooltip>
            <Button
              type="primary"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setCreateOpen(true)}
            >
              签发 API Key
            </Button>
          </>
        }
      />

      {/* Gateway KPI Summary */}
      <Row gutter={[12, 12]}>
        <Col xs={24} sm={8}>
          <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
            <Statistic
              title="生效中企业密钥"
              value={activeKeyCount}
              styles={{ content: { color: '#0B7A56', fontFamily: 'ui-monospace, monospace', fontSize: 20 } }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
            <Statistic
              title="累计 OpenAI 网关调用"
              value={totalCallsCount}
              suffix="次"
              styles={{ content: { fontFamily: 'ui-monospace, monospace', fontSize: 20 } }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
            <Statistic
              title="已吊销 / 离职失效"
              value={revokedOrDisabledCount}
              styles={{ content: { color: '#646A73', fontFamily: 'ui-monospace, monospace', fontSize: 20 } }}
            />
          </Card>
        </Col>
      </Row>

      {/* One-time reveal alert */}
      {newlyCreatedKey && (
        <Alert
          type="success"
          showIcon
          closable
          onClose={() => setNewlyCreatedKey(null)}
          title={`新密钥「${newlyCreatedKey.name}」已签发 —— 请立即复制，关闭后将无法再次查看完整明文`}
          description={
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#C5E6D8] bg-white px-3 py-2">
              <code className="select-all break-all font-mono text-xs text-[#1F2329]">
                {newlyCreatedKey.api_key}
              </code>
              <Button
                type="primary"
                size="small"
                icon={<Copy className="h-3 w-3" />}
                onClick={async () => {
                  const ok = await copyTextReliable(newlyCreatedKey.api_key)
                  ok ? message.success('已复制完整 API Key 到剪贴板') : message.error('复制失败，请手动选中复制')
                }}
              >
                复制完整密钥
              </Button>
            </div>
          }
        />
      )}

      {/* Existing Keys Table */}
      <Card
        size="small"
        variant="outlined"
        className="border-[#EAECEF] shadow-none"
        styles={{ body: { padding: 0 } }}
        title={
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#0D9468]" />
            <span>已签发密钥列表</span>
            <Tag variant="filled" className="m-0 font-mono text-[11px]">
              {keys.length}
            </Tag>
          </div>
        }
        extra={
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-[11px] text-[#8F959E] sm:inline">
              支持 <code className="font-mono text-[#4E5969]">/v1/models</code> ·{' '}
              <code className="font-mono text-[#4E5969]">/v1/chat/completions</code>
            </span>
            {keys.length > 0 && (
              <Button
                size="small"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => {
                  const csv = buildAPIKeysLedgerCSV(keys)
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `corpdock-api-keys-${new Date().toISOString().slice(0, 10)}.csv`
                  a.click()
                  URL.revokeObjectURL(url)
                  message.success(`已导出 ${keys.length} 条脱敏密钥台账 CSV`)
                }}
              >
                导出台账 CSV
              </Button>
            )}
          </div>
        }
      >
        <Table<APIKeyRecord>
          size="small"
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={keysPager.items}
          pagination={false}
          scroll={{ x: 760 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="尚未签发企业 API 密钥。点击右上角「签发 API Key」即可开始通过 OpenAI SDK 调用企坞。"
              />
            ),
          }}
        />
        <Pagination
          total={keysPager.total}
          page={keysPager.page}
          pageSize={keysPager.pageSize}
          onPageChange={keysPager.setPage}
          onPageSizeChange={keysPager.setPageSize}
        />
      </Card>

      {/* Integration Snippets + Live Verification */}
      <Card
        size="small"
        variant="outlined"
        className="border-[#EAECEF] shadow-none"
        title={
          <span className="inline-flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#0D9468]" />
            <span>SDK / cURL 快速接入与实弹验证</span>
          </span>
        }
        extra={
          <Segmented
            size="small"
            value={snippetTab}
            onChange={(val) => setSnippetTab(val as typeof snippetTab)}
            options={[
              { value: 'curl', label: 'cURL' },
              { value: 'stream', label: 'SSE 流式' },
              { value: 'python', label: 'Python' },
              { value: 'node', label: 'Node.js / TS' },
              { value: 'mcp', label: 'MCP Server' },
              { value: 'tools', label: 'Cursor / Dify' },
            ]}
          />
        }
      >
        <div className="relative">
          <pre className="m-0 overflow-x-auto rounded-md bg-[#111827] p-3.5 font-mono text-[11.5px] leading-relaxed text-[#E5E7EB]">
            {snippets[snippetTab]}
          </pre>
          <Button
            size="small"
            icon={<Copy className="h-3 w-3" />}
            onClick={async () => {
              const ok = await copyTextReliable(snippets[snippetTab])
              ok ? message.success('已复制接入代码片段') : message.error('复制失败，请手动选中复制')
            }}
            className="absolute right-2.5 top-2.5"
          >
            复制代码
          </Button>
        </div>

        <Divider className="my-4" />

        <div className="grid gap-2.5 md:grid-cols-12">
          <div className="md:col-span-4">
            <Input.Password
              id="api-gateway-test-key"
              name="api_gateway_test_key"
              autoComplete="new-password"
              value={customTestKey}
              onChange={(e) => setCustomTestKey(e.target.value)}
              placeholder="粘贴已有 cd_sk_... 密钥（刚签发时自动填入）"
              className="font-mono text-xs"
            />
          </div>
          <div className="md:col-span-5">
            <Input
              id="api-gateway-test-prompt"
              name="api_gateway_test_prompt"
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              onPressEnter={runLiveGatewayTest}
              placeholder="输入问题，实弹测试 /v1/chat/completions..."
            />
          </div>
          <div className="md:col-span-3 flex gap-1.5">
            <Button
              block
              loading={testing}
              disabled={!effectiveTestKey}
              icon={<Play className="h-3.5 w-3.5 text-[#0D9468]" />}
              onClick={runLiveGatewayTest}
            >
              {testing ? '调用中...' : '测网关'}
            </Button>
            <Tooltip title="测试内置 MCP Server (/api/v1/mcp) 握手与工具目录">
              <Button
                loading={testingMCP}
                icon={<Code2 className="h-3.5 w-3.5 text-[#0D9468]" />}
                onClick={runLiveMCPTest}
              >
                测 MCP
              </Button>
            </Tooltip>
          </div>
        </div>

        {testOutput && (
          <pre className="mt-3 mb-0 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-[#F8F9FB] p-3 font-mono text-[11.5px] leading-relaxed text-[#1F2329]">
            {testOutput}
          </pre>
        )}
      </Card>

      {/* Create Key Modal */}
      <Modal
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
        width={560}
        title="签发新的企业 API 密钥"
        okText={creating ? '签发中...' : '确认签发'}
        cancelText="取消"
        confirmLoading={creating}
        onOk={createKey}
      >
        <div className="space-y-3.5 pt-2 text-xs">
          <Alert
            type="info"
            showIcon
            title="安全与权限说明"
            description="系统仅存储 SHA-256 哈希，明文绝不落库。若绑定员工被管理员「离职停权」，其名下全部 API Key 将自动失效。"
          />

          <div>
            <label htmlFor="api-key-name" className="mb-1.5 block font-medium text-[#1F2329]">
              密钥名称 *
            </label>
            <Input
              id="api-key-name"
              name="api_key_name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：ERP 审批脚本 / 研发 Cursor"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="api-key-user" className="mb-1.5 block font-medium text-[#1F2329]">
                绑定企业员工（继承部门 RBAC）
              </label>
              <SearchableSelect
                id="api-key-user"
                ariaLabel="选择绑定企业员工"
                className="w-full"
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

            <div>
              <label htmlFor="api-key-agent" className="mb-1.5 block font-medium text-[#1F2329]">
                锁定智能体（可选）
              </label>
              <SearchableSelect
                id="api-key-agent"
                ariaLabel="选择锁定智能体"
                className="w-full"
                allowClear
                clearLabel="调用方自由指定"
                placeholder="调用方自由指定"
                searchPlaceholder="搜索智能体..."
                value={agentId}
                onChange={(val) => setAgentId(val)}
                options={agents.map((a) => ({ value: a.id, label: a.name, sublabel: a.slug }))}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="api-key-rpm" className="mb-1.5 block font-medium text-[#1F2329]">
                RPM 限流（每分钟请求上限）
              </label>
              <InputNumber
                id="api-key-rpm"
                name="api_key_rpm"
                min={1}
                max={600}
                value={rpm}
                onChange={(val) => setRpm(Number(val) || 60)}
                className="w-full"
              />
            </div>
            <div>
              <label htmlFor="api-key-exp" className="mb-1.5 block font-medium text-[#1F2329]">
                有效期（天，0 表示永久）
              </label>
              <InputNumber
                id="api-key-exp"
                name="api_key_exp"
                min={0}
                max={3650}
                value={expiresDays}
                onChange={(val) => setExpiresDays(Number(val) || 0)}
                className="w-full"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-[#646A73]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#0D9468]" />
            <span>支持按部门 RBAC 隔离知识库与工具调用权限。</span>
          </div>
        </div>
      </Modal>
    </div>
  )
}
