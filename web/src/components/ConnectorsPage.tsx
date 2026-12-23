import { useEffect, useState } from 'react'
import { useConfirmAction } from '../lib/confirmDialog'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Space,
  Statistic,
  Steps,
  Table,
  Tabs,
  Tag,
  Tooltip as AntTooltip,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  Activity,
  BarChart3,
  Building2,
  ExternalLink,
  KeyRound,
  Lock,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  Wifi,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ConnectorItem, CredentialItem, DepartmentItem, UserItem, apiJSON } from '../lib/api'
import { CONNECTOR_TEMPLATES, ConnectorTemplate } from '../lib/connectorTemplates'
import PolicyManagerPanel from './PolicyManagerPanel'
import { BrandIcon, FilterToolbar, PageHeader, Pagination, SurfaceCard, Switch, usePagination } from './ui'

interface Props {
  departments: DepartmentItem[]
  currentUserRole?: string
  onReloadGlobal: () => void
}

type ConnTab = 'list' | 'policies' | 'stats' | 'approvals'

interface ApprovalItem {
  id: string
  session_id: string
  agent_id: string
  user_id: string
  connector_id: string
  connector_name: string
  tool_name: string
  tool_args: string
  status: string
  tool_output: string
  created_at: string
}

const AUTH_LABELS: Record<string, string> = {
  none: '无认证 (None)',
  api_key: 'API Key',
  bearer: 'Bearer Token',
  oauth2: 'OAuth 2.0 (托管凭据)',
  custom_header: '自定义 Header',
}

export default function ConnectorsPage({ departments, currentUserRole, onReloadGlobal }: Props) {
  const confirmAction = useConfirmAction()
  const isAdminRole = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [tab, setTab] = useState<ConnTab>('list')
  const [connectors, setConnectors] = useState<ConnectorItem[]>([])
  const [credentials, setCredentials] = useState<CredentialItem[]>([])
  const [users, setUsers] = useState<UserItem[]>([])
  const [approvals, setApprovals] = useState<ApprovalItem[]>([])
  const [stats, setStats] = useState<any>(null)
  const [keyword, setKeyword] = useState('')
  const [scopeFilter, setScopeFilter] = useState<'all' | 'enterprise' | 'personal'>('all')
  const [toast, setToast] = useState('')
  const [syncingId, setSyncingId] = useState('')
  const [probing, setProbing] = useState(false)
  const [probeResult, setProbeResult] = useState<{
    ok: boolean
    server?: string
    count?: number
    latency_ms?: number
    error?: string
    tools?: Array<{ name: string; description?: string }>
  } | null>(null)

  // 3-step creation/edit wizard
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1)
  const [editingId, setEditingId] = useState('')
  const [fName, setFName] = useState('')
  const [fSlug, setFSlug] = useState('')
  const [fSource, setFSource] = useState('custom')
  const [fDesc, setFDesc] = useState('')
  const [fHomepage, setFHomepage] = useState('')
  const [fTransport, setFTransport] = useState('streamable_http')
  const [fEndpoint, setFEndpoint] = useState('')
  const [fAuthType, setFAuthType] = useState('none')
  const [fAuthScope, setFAuthScope] = useState<'enterprise' | 'personal'>('enterprise')
  const [fIsPrivate, setFIsPrivate] = useState(false)
  const [fCredId, setFCredId] = useState('')
  const [fTimeout, setFTimeout] = useState(30)
  const [fAllowlist, setFAllowlist] = useState('')
  const [fApprovalTools, setFApprovalTools] = useState('')
  const [fAllowedDepts, setFAllowedDepts] = useState<string[]>(['dept-root'])
  const [fEnabled, setFEnabled] = useState(true)

  // Live tool call modal
  const [testConn, setTestConn] = useState<ConnectorItem | null>(null)
  const [testToolName, setTestToolName] = useState('')
  const [testToolArgs, setTestToolArgs] = useState('{}')
  const [testToolOut, setTestToolOut] = useState('')
  const [callingTool, setCallingTool] = useState(false)

  // Personal MCP credential binding modal
  const [bindConn, setBindConn] = useState<ConnectorItem | null>(null)
  const [bindToken, setBindToken] = useState('')
  const [bindLabel, setBindLabel] = useState('')
  const [savingBind, setSavingBind] = useState(false)

  const [sweepingFleet, setSweepingFleet] = useState(false)
  const [fleetSweep, setFleetSweep] = useState<{
    total_checked: number
    healthy_count: number
    degraded_count: number
    avg_latency_ms: number
    items: Array<{ id: string; name: string; ok: boolean; tool_count: number; latency_ms: number; error?: string }>
  } | null>(null)

  async function runFleetHealthSweep() {
    setSweepingFleet(true)
    try {
      const res = await apiJSON<any>('/api/v1/connectors/health-sweep', { method: 'POST' })
      setFleetSweep(res)
      notify(`集群巡检完成：在线 ${res.healthy_count} / ${res.total_checked}，异常 ${res.degraded_count}`)
      loadAll()
    } catch (e: any) {
      notify('集群巡检失败：' + (e?.message || '仅管理员可执行'))
    } finally {
      setSweepingFleet(false)
    }
  }

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  async function loadAll() {
    const isSuperAdmin = !currentUserRole || currentUserRole === 'super_admin'
    const [c, cr, ap, us] = await Promise.all([
      apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors'),
      isSuperAdmin
        ? apiJSON<{ items: CredentialItem[] }>('/api/v1/credentials').catch(() => ({ items: [] }))
        : Promise.resolve({ items: [] as CredentialItem[] }),
      apiJSON<{ items: ApprovalItem[] }>('/api/v1/approvals').catch(() => ({ items: [] })),
      apiJSON<{ items: UserItem[] }>('/api/v1/users').catch(() => ({ items: [] })),
    ])
    setConnectors(c.items || [])
    setCredentials(cr.items || [])
    setApprovals(ap.items || [])
    setUsers(us.items || [])
  }

  async function loadStats() {
    const s = await apiJSON<any>('/api/v1/connectors/stats')
    setStats(s)
  }

  useEffect(() => {
    loadAll().catch(() => {})
  }, [])

  useEffect(() => {
    if (tab === 'stats') loadStats().catch(() => {})
  }, [tab])

  function openCreateWizard() {
    setEditingId('')
    setWizardStep(1)
    setFName('')
    setFSlug('')
    setFSource('custom')
    setFDesc('')
    setFHomepage('')
    setFTransport('streamable_http')
    setFEndpoint('')
    setFAuthType('none')
    setFAuthScope('enterprise')
    setFIsPrivate(false)
    setFCredId('')
    setFTimeout(30)
    setFAllowlist('')
    setFApprovalTools('')
    setFAllowedDepts(['dept-root'])
    setFEnabled(true)
    setProbeResult(null)
    setWizardOpen(true)
  }

  function openWizardFromTemplate(tpl: ConnectorTemplate) {
    setEditingId('')
    setWizardStep(2)
    setFName(tpl.name)
    setFSlug(tpl.slug)
    setFSource('hub')
    setFDesc(tpl.description)
    setFHomepage(tpl.homepage_url)
    setFTransport(tpl.transport)
    setFEndpoint(tpl.endpoint_url)
    setFAuthType(tpl.auth_type)
    setFAuthScope('enterprise')
    setFIsPrivate(false)
    setFCredId('')
    setFTimeout(30)
    setFAllowlist(tpl.tool_allowlist.join(', '))
    setFApprovalTools(tpl.require_approval_tools.join(', '))
    setFAllowedDepts(['dept-root'])
    setFEnabled(true)
    setProbeResult(null)
    setWizardOpen(true)
    notify(`已载入「${tpl.name}」预设，请确认内网端点并点击探测连通`)
  }

  async function probeEndpoint() {
    if (!fEndpoint.trim()) {
      notify('请先填写 MCP 服务端点 URL')
      return
    }
    setProbing(true)
    setProbeResult(null)
    try {
      const res = await apiJSON<{
        ok: boolean
        server?: string
        count?: number
        latency_ms?: number
        error?: string
        tools?: Array<{ name: string; description?: string }>
      }>('/api/v1/connectors/probe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint_url: fEndpoint.trim(),
          credential_id: fCredId,
          timeout_sec: Math.min(20, Math.max(3, fTimeout || 8)),
        }),
      })
      setProbeResult(res)
    } catch (e: any) {
      setProbeResult({ ok: false, error: e?.message || '探测请求失败' })
    } finally {
      setProbing(false)
    }
  }

  function openEditWizard(c: ConnectorItem) {
    setEditingId(c.id)
    setWizardStep(1)
    setFName(c.name)
    setFSlug(c.slug)
    setFSource(c.source || 'custom')
    setFDesc(c.description || '')
    setFHomepage(c.homepage_url || '')
    setFTransport(c.transport || 'streamable_http')
    setFEndpoint(c.endpoint_url || '')
    setFAuthType(c.auth_type || 'none')
    setFAuthScope(c.auth_scope === 'personal' ? 'personal' : 'enterprise')
    setFIsPrivate(Boolean(c.owner_user_id))
    setFCredId(c.credential_id || '')
    setFTimeout(c.timeout_sec || 30)
    setFAllowlist((c.tool_allowlist || []).join(', '))
    setFApprovalTools((c.require_approval_tools || []).join(', '))
    setFAllowedDepts(c.allowed_dept_ids?.length ? c.allowed_dept_ids : ['dept-root'])
    setFEnabled(c.enabled)
    setProbeResult(null)
    setWizardOpen(true)
  }

  async function saveConnector() {
    if (!fName.trim() || !fEndpoint.trim()) {
      notify('请填写连接器名称与 MCP 服务端点 URL')
      return
    }
    const splitCSV = (v: string) =>
      v
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean)
    const payload = {
      name: fName.trim(),
      slug: fSlug.trim(),
      source: fSource,
      description: fDesc.trim(),
      homepage_url: fHomepage.trim(),
      transport: fTransport,
      endpoint_url: fEndpoint.trim(),
      auth_type: fAuthScope === 'personal' && fAuthType === 'none' ? 'bearer' : fAuthType,
      auth_scope: fAuthScope,
      is_private: fAuthScope === 'personal' ? fIsPrivate : false,
      credential_id: fAuthScope === 'personal' ? '' : fCredId,
      timeout_sec: fTimeout,
      tool_allowlist: splitCSV(fAllowlist),
      require_approval_tools: splitCSV(fApprovalTools),
      allowed_dept_ids: fAllowedDepts,
      enabled: fEnabled,
    }
    try {
      if (editingId) {
        await apiJSON(`/api/v1/connectors/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        notify('连接器配置已更新')
      } else {
        await apiJSON('/api/v1/connectors', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        notify('企业连接器已创建并注册网关路由')
      }
      setWizardOpen(false)
      loadAll()
      onReloadGlobal()
    } catch (err: any) {
      notify('保存连接器失败：' + (err?.message || '请检查端点地址与权限'))
    }
  }

  async function deleteConnector(c: ConnectorItem) {
    if (!(await confirmAction({ title: `确认删除连接器「${c.name}」？` }))) return
    try {
      await apiJSON(`/api/v1/connectors/${c.id}`, { method: 'DELETE' })
      notify('连接器已删除')
      loadAll()
      onReloadGlobal()
    } catch (err: any) {
      notify(err?.message || '删除连接器失败')
    }
  }

  async function toggleEnabled(c: ConnectorItem) {
    try {
      await apiJSON(`/api/v1/connectors/${c.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !c.enabled }),
      })
      notify(c.enabled ? `已停用连接器「${c.name}」` : `已启用连接器「${c.name}」`)
      loadAll()
      onReloadGlobal()
    } catch (err: any) {
      notify(err?.message || '切换连接器状态失败')
    }
  }

  async function syncConnector(c: ConnectorItem) {
    setSyncingId(c.id)
    try {
      const res = await apiJSON<{ ok: boolean; count?: number; server?: string; latency_ms?: number; error?: string }>(
        `/api/v1/connectors/${c.id}/sync`,
        { method: 'POST' },
      )
      notify(
        res.ok
          ? `已同步 ${res.server || c.name}：发现 ${res.count ?? 0} 个实时 MCP 工具（${res.latency_ms ?? 0}ms）`
          : `同步失败：${res.error}`,
      )
      loadAll()
    } catch (e: any) {
      notify(`同步请求被拒绝：${e?.message || '请检查端点合规性'}`)
    } finally {
      setSyncingId('')
    }
  }

  async function callConnectorTool() {
    if (!testConn || !testToolName) return
    setCallingTool(true)
    setTestToolOut('')
    try {
      let parsed: Record<string, any> = {}
      try {
        parsed = JSON.parse(testToolArgs || '{}')
      } catch {
        setTestToolOut('参数 JSON 格式不正确')
        return
      }
      const res = await apiJSON<{ ok: boolean; output?: string; error?: string }>(
        `/api/v1/connectors/${testConn.id}/call`,
        { method: 'POST', body: JSON.stringify({ tool_name: testToolName, arguments: parsed }) },
      )
      setTestToolOut(res.ok ? res.output || '(无输出)' : `调用失败: ${res.error || ''}\n${res.output || ''}`)
    } finally {
      setCallingTool(false)
    }
  }

  async function resolveApproval(id: string, approved: boolean) {
    try {
      await apiJSON(`/api/v1/approvals/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ approved }),
      })
      notify(approved ? '已批准高危 MCP 工具执行' : '已拒绝该高危操作请求')
      loadAll()
    } catch (err: any) {
      notify(err?.message || '处理审批请求失败')
    }
  }

  async function savePersonalBinding() {
    if (!bindConn) return
    if (!bindToken.trim()) {
      notify('请填写您的个人 Token / API Key')
      return
    }
    setSavingBind(true)
    try {
      await apiJSON(`/api/v1/connectors/${bindConn.id}/personal-credential`, {
        method: 'PUT',
        body: JSON.stringify({
          token: bindToken.trim(),
          account_label: bindLabel.trim(),
        }),
      })
      notify(`已加密保存「${bindConn.name}」的个人授权凭证（仅本人可见可用）`)
      setBindConn(null)
      setBindToken('')
      setBindLabel('')
      loadAll()
    } catch (e: any) {
      notify('保存个人凭证失败：' + (e?.message || '请检查输入'))
    } finally {
      setSavingBind(false)
    }
  }

  async function removePersonalBinding(c: ConnectorItem) {
    if (
      !(await confirmAction({
        title: `确认解绑「${c.name}」的个人授权凭证？`,
        content: '解绑后您的智能体将无法以您的身份调用该服务。',
      }))
    )
      return
    setSavingBind(true)
    try {
      await apiJSON(`/api/v1/connectors/${c.id}/personal-credential`, { method: 'DELETE' })
      notify(`已解绑「${c.name}」的个人授权凭证`)
      setBindConn(null)
      setBindToken('')
      setBindLabel('')
      loadAll()
    } catch (e: any) {
      notify('解绑失败：' + (e?.message || ''))
    } finally {
      setSavingBind(false)
    }
  }

  const enterpriseCount = connectors.filter((c) => (c.auth_scope || 'enterprise') !== 'personal').length
  const personalCount = connectors.filter((c) => c.auth_scope === 'personal').length
  const filtered = connectors.filter((c) => {
    const scope = c.auth_scope === 'personal' ? 'personal' : 'enterprise'
    if (scopeFilter !== 'all' && scope !== scopeFilter) return false
    if (!keyword.trim()) return true
    const q = keyword.toLowerCase()
    return (
      c.name.toLowerCase().includes(q) ||
      c.slug.toLowerCase().includes(q) ||
      c.endpoint_url.toLowerCase().includes(q)
    )
  })
  const connectorsPager = usePagination(filtered, 8)
  const pendingCount = approvals.filter((a) => a.status === 'pending').length
  const slugPreview =
    fSlug.trim() ||
    `enterprise_${fName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'custom_mcp'}`

  const tabItems = [
    {
      key: 'list',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Plug className="h-3.5 w-3.5" />
          连接器列表 ({connectors.length})
        </span>
      ),
      visible: true,
    },
    {
      key: 'policies',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5" />
          可见策略与权限查询
        </span>
      ),
      visible: isAdminRole,
    },
    {
      key: 'stats',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <BarChart3 className="h-3.5 w-3.5" />
          调用统计
        </span>
      ),
      visible: isAdminRole,
    },
    {
      key: 'approvals',
      label: (
        <span className="inline-flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5" />
          <span>高危审批队列</span>
          {pendingCount > 0 && <Badge count={pendingCount} size="small" />}
        </span>
      ),
      visible: isAdminRole,
    },
  ]
    .filter((t) => t.visible)
    .map(({ key, label }) => ({ key, label }))

  const approvalColumns: ColumnsType<ApprovalItem> = [
    {
      title: '高危工具 & 连接器',
      key: 'tool',
      render: (_, ap) => (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-[#1F2329]">{ap.tool_name}</span>
            <Tag variant="filled" className="m-0 text-[11px]">
              {ap.connector_name || ap.connector_id}
            </Tag>
          </div>
          <div className="max-w-xl truncate font-mono text-[11px] text-[#646A73]">参数：{ap.tool_args}</div>
          {ap.tool_output && (
            <div className="max-w-xl truncate text-[11px] text-[#8F959E]">执行结果：{ap.tool_output}</div>
          )}
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (status: string) => (
        <Tag
          variant="filled"
          color={status === 'pending' ? 'gold' : status === 'approved' ? 'success' : 'error'}
          className="m-0 text-[11px]"
        >
          {status === 'pending' ? '待审批' : status === 'approved' ? '已批准' : '已拒绝'}
        </Tag>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 180,
      align: 'right',
      render: (_, ap) =>
        ap.status === 'pending' ? (
          <Space size={6}>
            <Button size="small" type="primary" onClick={() => resolveApproval(ap.id, true)}>
              批准执行
            </Button>
            <Button size="small" danger onClick={() => resolveApproval(ap.id, false)}>
              拒绝
            </Button>
          </Space>
        ) : (
          <span className="text-xs text-[#8F959E]">已处理</span>
        ),
    },
  ]

  return (
    <div className="dock-page">
      <PageHeader
        className="mb-0"
        title="连接器管理"
        subtitle="企业外部系统 MCP 网关：支持 Streamable HTTP / SSE 协议、凭据保险库加密注入与高危写操作人工审批拦截。"
        extra={
          <>
            {isAdminRole && (
              <Button
                loading={sweepingFleet}
                disabled={connectors.length === 0}
                icon={<Activity className="h-3.5 w-3.5 text-[#0D9468]" />}
                onClick={runFleetHealthSweep}
              >
                {sweepingFleet ? '正在并发巡检...' : '一键巡检连接器'}
              </Button>
            )}
            <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openCreateWizard}>
              新建连接器
            </Button>
          </>
        }
      />

      {toast && (
        <Alert
          type={toast.includes('失败') || toast.includes('拒绝') ? 'error' : 'success'}
          showIcon
          closable
          onClose={() => setToast('')}
          title={toast}
        />
      )}

      {/* Fleet Health Sweep Banner */}
      {fleetSweep && (
        <SurfaceCard
          title={
            <Space size={8} wrap>
              <span>
                MCP 连接器集群巡检结果：在线 {fleetSweep.healthy_count} / {fleetSweep.total_checked}
              </span>
              {fleetSweep.degraded_count > 0 && (
                <Tag variant="filled" color="error" className="m-0 text-[11px]">
                  异常 {fleetSweep.degraded_count} 个
                </Tag>
              )}
              <span className="font-mono text-xs font-normal text-[#8F959E]">
                平均耗时 {fleetSweep.avg_latency_ms}ms
              </span>
            </Space>
          }
          extra={
            <Button size="small" type="text" onClick={() => setFleetSweep(null)}>
              关闭
            </Button>
          }
        >
          {fleetSweep.items.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {fleetSweep.items.map((it) => (
                <AntTooltip key={it.id} title={it.error || `${it.tool_count} 个工具可用`}>
                  <Tag
                    variant="filled"
                    color={it.ok ? 'success' : 'error'}
                    className="m-0 inline-flex items-center gap-1.5 py-0.5 text-xs"
                  >
                    <span className="font-medium">{it.name}</span>
                    <span className="font-mono text-[10.5px] opacity-80">
                      {it.ok ? `${it.tool_count} 工具 · ${it.latency_ms}ms` : '连接异常'}
                    </span>
                  </Tag>
                </AntTooltip>
              ))}
            </div>
          )}
        </SurfaceCard>
      )}

      {/* Tabs */}
      <Tabs activeKey={tab} onChange={(k) => setTab(k as ConnTab)} items={tabItems} />

      {/* TAB 1: LIST */}
      {tab === 'list' && (
        <div className="space-y-4">
          <FilterToolbar
            className="mb-0"
            left={
              <Segmented
                size="small"
                value={scopeFilter}
                onChange={(val) => setScopeFilter(val as typeof scopeFilter)}
                options={[
                  { value: 'all', label: `全部 (${connectors.length})` },
                  { value: 'enterprise', label: `企业公共 (${enterpriseCount})` },
                  { value: 'personal', label: `个人授权 (${personalCount})` },
                ]}
              />
            }
            right={
              <Input
                id="conn-search-keyword"
                name="conn_search_keyword"
                aria-label="搜索连接器名称、Slug 或 MCP 端点"
                allowClear
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                placeholder="搜索名称 / slug / MCP 端点..."
                className="w-64"
              />
            }
          />

          {filtered.length === 0 ? (
            <SurfaceCard
              title={
                <span className="inline-flex items-center gap-1.5 text-[#0D9468]">
                  <Sparkles className="h-4 w-4" />
                  中小企业高频 MCP 连接器模板库（一键载入含高危审批护栏）
                </span>
              }
              extra={
                <Button size="small" icon={<Plus className="h-3.5 w-3.5" />} onClick={openCreateWizard}>
                  空白自定义创建
                </Button>
              }
            >
              <p className="mb-4 mt-0 text-xs text-[#646A73]">
                点选下方模板自动填充白名单与高危写操作审批清单，只需替换内网端点并绑定加密凭据即可上线。
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {CONNECTOR_TEMPLATES.map((tpl) => (
                  <div
                    key={tpl.id}
                    onClick={() => openWizardFromTemplate(tpl)}
                    className="dock-tile group flex cursor-pointer flex-col justify-between rounded-2xl border border-black/[0.08] bg-white p-5 hover:bg-[#F6FBF9]"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#1F2329] group-hover:text-[#0D9468]">
                          {tpl.name}
                        </span>
                        <Tag variant="filled" color="success" className="m-0 text-[10.5px]">
                          {tpl.badge}
                        </Tag>
                      </div>
                      <p className="mt-1.5 mb-0 line-clamp-2 text-xs leading-relaxed text-[#646A73]">
                        {tpl.description}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-[#EAECEF] pt-2 text-[11px] text-[#8F959E]">
                      <span>{tpl.tool_allowlist.length} 个推荐工具</span>
                      <span className="text-amber-700">{tpl.require_approval_tools.length} 项高危审批</span>
                    </div>
                  </div>
                ))}
              </div>
            </SurfaceCard>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                {connectorsPager.items.map((c) => {
                  const tools = c.discovered_tools || []
                  const statusOnline = c.last_status === 'online' || c.last_status === 'connected'
                  return (
                    <Card
                      key={c.id}
                      variant="outlined"
                      className="h-full border-[#EAECEF]"
                      styles={{
                        body: {
                          padding: 16,
                          height: '100%',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                        },
                      }}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-start gap-2.5">
                            <BrandIcon brand="mcp" size={18} withBadge className="mt-0.5" />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h3 className="m-0 text-[14px] font-semibold text-[#1F2329]">{c.name}</h3>
                                <Tag
                                  variant="filled"
                                  color={
                                    statusOnline
                                      ? 'success'
                                      : c.last_status === 'offline' || c.last_status === 'error'
                                        ? 'error'
                                        : 'default'
                                  }
                                  className="m-0 text-[10.5px]"
                                >
                                  {statusOnline
                                    ? '在线已同步'
                                    : c.last_status === 'offline' || c.last_status === 'error'
                                      ? '离线异常'
                                      : '待同步'}
                                </Tag>
                                {c.auth_scope === 'personal' ? (
                                  <Tag
                                    variant="filled"
                                    color={c.personal_bound ? 'geekblue' : 'gold'}
                                    className="m-0 inline-flex items-center gap-1 text-[10.5px]"
                                  >
                                    {c.personal_bound ? (
                                      <UserCheck className="h-2.5 w-2.5" />
                                    ) : (
                                      <KeyRound className="h-2.5 w-2.5" />
                                    )}
                                    {c.personal_bound
                                      ? `个人授权·已绑定${c.personal_account_label ? ` (${c.personal_account_label})` : ''}`
                                      : '个人授权·待绑定'}
                                  </Tag>
                                ) : (
                                  <Tag variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px]">
                                    <Building2 className="h-2.5 w-2.5" />
                                    企业公共
                                  </Tag>
                                )}
                                {c.owner_user_id && (
                                  <Tag variant="filled" color="purple" className="m-0 inline-flex items-center gap-1 text-[10.5px]">
                                    <Lock className="h-2.5 w-2.5" />
                                    仅本人私有
                                  </Tag>
                                )}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-[#8F959E]">{c.slug}</div>
                              <p className="mt-1.5 mb-0 text-xs leading-relaxed text-[#646A73]">
                                {c.description || '企业级 MCP 外部业务连接器'}
                              </p>
                              {(c.last_status === 'offline' || c.last_status === 'error') && c.last_error && (
                                <div className="mt-2">
                                  <Alert
                                    type="error"
                                    title={
                                      <span className="line-clamp-2 font-mono text-[11px]">
                                        最近异常：{c.last_error}
                                      </span>
                                    }
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className={`text-xs font-medium ${c.enabled ? 'text-[#0D9468]' : 'text-[#8F959E]'}`}>
                              {c.enabled ? '已启用' : '已停用'}
                            </span>
                            {(isAdminRole || Boolean(c.owner_user_id)) && (
                              <Switch
                                size="sm"
                                checked={c.enabled}
                                onChange={() => toggleEnabled(c)}
                                ariaLabel={`切换连接器 ${c.name} 启用状态`}
                              />
                            )}
                          </div>
                        </div>

                        {/* Gateway route & metadata */}
                        <div className="space-y-1 rounded-md bg-[#F8F9FB] p-3 font-mono text-[11px] text-[#4E5969]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate">端点：{c.endpoint_url}</span>
                            <Tag variant="filled" color="success" className="m-0 shrink-0 font-mono text-[10px]">
                              {c.transport}
                            </Tag>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#8F959E]">
                            <span>网关路由：{c.gateway_route || `/gateway/mcp/${c.slug}`}</span>
                            <span>
                              认证：{AUTH_LABELS[c.auth_type || 'none'] || c.auth_type} · 超时 {c.timeout_sec || 30}s · 累计{' '}
                              {c.invoke_count ?? 0} 次
                            </span>
                          </div>
                        </div>

                        {/* Tool chips */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tools.length > 0 ? (
                            tools.slice(0, 8).map((t) => {
                              const needAppr = (c.require_approval_tools || []).includes(t.name)
                              return (
                                <Tag
                                  key={t.name}
                                  variant="filled"
                                  color={needAppr ? 'gold' : undefined}
                                  className="m-0 inline-flex items-center gap-1 font-mono text-[10.5px]"
                                >
                                  {needAppr && <ShieldAlert className="h-2.5 w-2.5" />}
                                  {t.name}
                                </Tag>
                              )
                            })
                          ) : (
                            <span className="text-[11px] text-[#8F959E]">
                              白名单：{(c.tool_allowlist || []).join(', ') || '全部放行'} · 高危审批：
                              {(c.require_approval_tools || []).join(', ') || '无'}
                            </span>
                          )}
                          {tools.length > 8 && (
                            <span className="text-[11px] text-[#8F959E]">+{tools.length - 8} 个工具</span>
                          )}
                        </div>
                      </div>

                      {/* Action bar */}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F2F5] pt-3">
                        <Space size={6} wrap>
                          {c.auth_scope === 'personal' && (
                            <Button
                              size="small"
                              type={c.personal_bound ? 'default' : 'primary'}
                              ghost={!c.personal_bound}
                              icon={<KeyRound className="h-3 w-3" />}
                              onClick={() => {
                                setBindConn(c)
                                setBindToken('')
                                setBindLabel(c.personal_account_label || '')
                              }}
                            >
                              {c.personal_bound ? '更新个人凭证' : '绑定个人凭证'}
                            </Button>
                          )}
                          <Button
                            size="small"
                            loading={syncingId === c.id}
                            icon={<RefreshCw className="h-3 w-3" />}
                            onClick={() => syncConnector(c)}
                          >
                            发现工具
                          </Button>
                          <Button
                            size="small"
                            icon={<Play className="h-3 w-3 text-[#0D9468]" />}
                            onClick={() => {
                              setTestConn(c)
                              const firstTool = c.discovered_tools?.[0]?.name || c.tool_allowlist?.[0] || ''
                              setTestToolName(firstTool)
                              setTestToolArgs('{}')
                              setTestToolOut('')
                            }}
                          >
                            在线试调
                          </Button>
                          {c.homepage_url && (
                            <Button
                              size="small"
                              type="link"
                              href={c.homepage_url}
                              target="_blank"
                              rel="noreferrer"
                              icon={<ExternalLink className="h-3 w-3" />}
                            >
                              文档
                            </Button>
                          )}
                        </Space>
                        {(isAdminRole || Boolean(c.owner_user_id)) && (
                          <Space size={4}>
                            <Button
                              size="small"
                              icon={<Pencil className="h-3 w-3" />}
                              onClick={() => openEditWizard(c)}
                            >
                              配置
                            </Button>
                            <AntTooltip title="删除连接器">
                              <Button
                                size="small"
                                type="text"
                                danger
                                aria-label={`删除连接器 ${c.name}`}
                                icon={<Trash2 className="h-3.5 w-3.5" />}
                                onClick={() => deleteConnector(c)}
                              />
                            </AntTooltip>
                          </Space>
                        )}
                      </div>
                    </Card>
                  )
                })}
              </div>
              {connectorsPager.total > connectorsPager.pageSize && (
                <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
                  <Pagination
                    total={connectorsPager.total}
                    page={connectorsPager.page}
                    pageSize={connectorsPager.pageSize}
                    onPageChange={connectorsPager.setPage}
                    onPageSizeChange={connectorsPager.setPageSize}
                    pageSizeOptions={[8, 16, 32]}
                  />
                </Card>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: POLICY ENGINE */}
      {tab === 'policies' && (
        <PolicyManagerPanel
          resourceType="connector"
          resourceLabel="连接器"
          resources={connectors.map((c) => ({ id: c.id, name: `${c.name} (${c.slug})`, enabled: c.enabled }))}
          departments={departments}
          users={users}
        />
      )}

      {/* TAB 3: USAGE STATS */}
      {tab === 'stats' && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Card variant="outlined" className="border-[#EAECEF]">
              <Statistic title="已接入连接器" value={connectors.length} />
            </Card>
            <Card variant="outlined" className="border-[#EAECEF]">
              <Statistic
                title="近 30 天 MCP 工具总调用"
                value={stats?.total_calls ?? 0}
                styles={{ content: { color: '#0D9468' } }}
              />
            </Card>
            <Card variant="outlined" className="border-[#EAECEF]">
              <Statistic
                title="活跃调用成员数"
                value={(stats?.items || []).reduce((acc: number, it: any) => acc + (it.active_users || 0), 0)}
                styles={{ content: { color: '#059669' } }}
              />
            </Card>
          </div>

          <SurfaceCard
            title={
              <span className="inline-flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#0D9468]" />
                连接器调用排行与平均延迟
              </span>
            }
          >
            {stats?.items?.length > 0 ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.items}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F0F2F5" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <RechartsTooltip />
                    <Bar dataKey="call_count" name="调用次数" fill="#0D9468" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="avg_duration_ms" name="平均耗时(ms)" fill="#059669" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <Empty description="暂无 MCP 工具调用记录；在对话工作台触发任意外部连接器后将自动汇总。" />
            )}
          </SurfaceCard>
        </div>
      )}

      {/* TAB 4: HITL APPROVALS */}
      {tab === 'approvals' && (
        <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
          <Table
            rowKey="id"
            columns={approvalColumns}
            dataSource={approvals}
            size="middle"
            pagination={approvals.length > 10 ? { pageSize: 10 } : false}
            locale={{ emptyText: <Empty description="当前没有待审批的高危写入操作。" /> }}
          />
        </Card>
      )}

      {/* 3-STEP WIZARD MODAL */}
      <Modal
        open={wizardOpen}
        onCancel={() => setWizardOpen(false)}
        title={editingId ? '编辑 MCP 连接器' : '三步向导新建企业连接器'}
        width={680}
        destroyOnHidden
        footer={
          <div className="flex items-center justify-between">
            <Button
              onClick={() => (wizardStep > 1 ? setWizardStep((wizardStep - 1) as 1 | 2 | 3) : setWizardOpen(false))}
            >
              {wizardStep > 1 ? '上一步' : '取消'}
            </Button>
            {wizardStep < 3 ? (
              <Button type="primary" onClick={() => setWizardStep((wizardStep + 1) as 1 | 2 | 3)}>
                下一步
              </Button>
            ) : (
              <Button type="primary" onClick={saveConnector}>
                {editingId ? '保存修改' : '确认创建连接器'}
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-4 pt-2 text-xs">
          <Steps
            size="small"
            current={wizardStep - 1}
            onChange={(idx) => setWizardStep((idx + 1) as 1 | 2 | 3)}
            items={[
              { title: '基本信息' },
              { title: '端点与认证网关' },
              { title: '工具白名单与审批' },
            ]}
          />

          {wizardStep === 1 && (
            <div className="space-y-3.5 pt-1">
              {!editingId && (
                <div className="rounded-md bg-[#F8F9FB] p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-[#0D9468]">
                    <Sparkles className="h-3.5 w-3.5" />
                    从企业精选模板快速预填（可选）
                  </div>
                  <Space size={6} wrap>
                    {CONNECTOR_TEMPLATES.map((tpl) => (
                      <Button key={tpl.id} size="small" onClick={() => openWizardFromTemplate(tpl)}>
                        {tpl.name}
                      </Button>
                    ))}
                  </Space>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="conn-f-name" className="mb-1 block font-medium text-[#4E5969]">
                    连接器名称 *
                  </label>
                  <Input
                    id="conn-f-name"
                    name="conn_name"
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    placeholder="如：金蝶 ERP 订单查询"
                  />
                </div>
                <div>
                  <label htmlFor="conn-f-slug" className="mb-1 block font-medium text-[#4E5969]">
                    唯一标识 Slug（自动加 enterprise_ 前缀）
                  </label>
                  <Input
                    id="conn-f-slug"
                    name="conn_slug"
                    value={fSlug}
                    onChange={(e) => setFSlug(e.target.value)}
                    placeholder="enterprise_erp_orders"
                    className="font-mono"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="conn-f-source" className="mb-1 block font-medium text-[#4E5969]">
                    来源分类
                  </label>
                  <Select
                    id="conn-f-source"
                    value={fSource}
                    onChange={setFSource}
                    className="w-full"
                    options={[
                      { value: 'custom', label: '企业自定义 (custom)' },
                      { value: 'builtin', label: '内置官方 (builtin)' },
                      { value: 'hub', label: 'MCP Hub 广场 (hub)' },
                    ]}
                  />
                </div>
                <div>
                  <label htmlFor="conn-f-homepage" className="mb-1 block font-medium text-[#4E5969]">
                    文档主页 URL（可选）
                  </label>
                  <Input
                    id="conn-f-homepage"
                    name="conn_homepage"
                    value={fHomepage}
                    onChange={(e) => setFHomepage(e.target.value)}
                    placeholder="https://docs.example.com/mcp"
                    className="font-mono"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="conn-f-desc" className="mb-1 block font-medium text-[#4E5969]">
                  功能描述
                </label>
                <Input.TextArea
                  id="conn-f-desc"
                  name="conn_desc"
                  value={fDesc}
                  onChange={(e) => setFDesc(e.target.value)}
                  rows={3}
                  placeholder="说明该 MCP 服务提供的核心查询或业务写入能力..."
                />
              </div>
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-3.5 pt-1">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="conn-f-transport" className="mb-1 block font-medium text-[#4E5969]">
                    传输协议
                  </label>
                  <Select
                    id="conn-f-transport"
                    value={fTransport}
                    onChange={setFTransport}
                    className="w-full"
                    options={[
                      { value: 'streamable_http', label: 'Streamable HTTP (推荐)' },
                      { value: 'sse', label: 'SSE' },
                    ]}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="conn-f-endpoint" className="mb-1 block font-medium text-[#4E5969]">
                    MCP 服务端点 URL *
                  </label>
                  <Input
                    id="conn-f-endpoint"
                    name="conn_endpoint"
                    value={fEndpoint}
                    onChange={(e) => setFEndpoint(e.target.value)}
                    placeholder="https://mcp.company.internal/mcp"
                    className="font-mono"
                  />
                </div>
              </div>

              {/* Auth Scope */}
              <div className="rounded-md bg-[#F8F9FB] p-3">
                <div className="mb-2 text-xs font-semibold text-[#1F2329]">授权模式（企业公共 vs 个人独立）</div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFAuthScope('enterprise')
                      setFIsPrivate(false)
                    }}
                    className={`flex items-start gap-2 rounded-md border p-2.5 text-left transition ${
                      fAuthScope === 'enterprise'
                        ? 'border-[#0D9468] bg-[#EDF7F3] text-[#0B7A56]'
                        : 'border-[#EAECEF] bg-white text-[#4E5969]'
                    }`}
                  >
                    <Building2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold">企业公共授权</div>
                      <div className="mt-0.5 text-[11px] opacity-80">
                        统一使用企业级托管凭据，按部门 RBAC 共享（适合 ERP、工单、公共查询）。
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFAuthScope('personal')
                      if (fAuthType === 'none') setFAuthType('bearer')
                    }}
                    className={`flex items-start gap-2 rounded-md border p-2.5 text-left transition ${
                      fAuthScope === 'personal'
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                        : 'border-[#EAECEF] bg-white text-[#4E5969]'
                    }`}
                  >
                    <UserCheck className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold">个人独立授权</div>
                      <div className="mt-0.5 text-[11px] opacity-80">
                        每位成员独立加密绑定个人 Token，调用时严格按人隔离（适合邮件、日历、个人文档）。
                      </div>
                    </div>
                  </button>
                </div>
                {fAuthScope === 'personal' && (
                  <div className="mt-2.5">
                    <Checkbox checked={fIsPrivate} onChange={(e) => setFIsPrivate(e.target.checked)}>
                      <span className="text-xs text-[#4E5969]">
                        仅设为「本人私有连接器」（不向其他同事展示此连接器入口）
                      </span>
                    </Checkbox>
                  </div>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="conn-f-auth" className="mb-1 block font-medium text-[#4E5969]">
                    认证方式
                  </label>
                  <Select
                    id="conn-f-auth"
                    value={fAuthType}
                    onChange={setFAuthType}
                    className="w-full"
                    options={[
                      { value: 'none', label: '无认证' },
                      { value: 'bearer', label: 'Bearer Token' },
                      { value: 'api_key', label: 'API Key' },
                      { value: 'oauth2', label: 'OAuth 2.0' },
                    ]}
                  />
                </div>
                <div>
                  <label htmlFor="conn-f-cred" className="mb-1 block font-medium text-[#4E5969]">
                    {fAuthScope === 'personal' ? '个人独立凭证模式' : '绑定企业托管凭据'}
                  </label>
                  {fAuthScope === 'personal' ? (
                    <div className="flex h-8 items-center rounded-md bg-indigo-50 px-2.5 text-[11px] text-indigo-700">
                      由每位成员独立绑定个人 Token
                    </div>
                  ) : (
                    <Select
                      id="conn-f-cred"
                      value={fCredId}
                      onChange={setFCredId}
                      className="w-full"
                      options={[
                        { value: '', label: '不绑定凭据' },
                        ...credentials.map((cr) => ({
                          value: cr.id,
                          label: `${cr.name} (${cr.cred_type})`,
                        })),
                      ]}
                    />
                  )}
                </div>
                <div>
                  <label htmlFor="conn-f-timeout" className="mb-1 block font-medium text-[#4E5969]">
                    请求超时 (秒)
                  </label>
                  <InputNumber
                    id="conn-f-timeout"
                    min={5}
                    max={120}
                    value={fTimeout}
                    onChange={(v) => setFTimeout(Number(v) || 30)}
                    className="w-full font-mono"
                  />
                </div>
              </div>

              <div className="rounded-md bg-[#EDF7F3] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#0B7A56]">企业网关代理路由预览</div>
                  <Button
                    size="small"
                    loading={probing}
                    disabled={!fEndpoint.trim()}
                    icon={<Wifi className="h-3 w-3" />}
                    onClick={probeEndpoint}
                  >
                    {probing ? '正在探测 MCP 握手...' : '探测端点连通'}
                  </Button>
                </div>
                <div className="mt-1 font-mono text-[11px] text-[#4E5969]">
                  POST /gateway/mcp/{slugPreview} → {fEndpoint || 'https://...'}
                </div>
                <div className="mt-0.5 text-[11px] text-[#646A73]">
                  沙箱容器与员工终端永不接触真实 Token，所有 MCP 流量经企坞控制面验权、记录耗时并注入凭据（已启用 SSRF 安全护栏）。
                </div>
                {probeResult && (
                  <div className="mt-2.5">
                    {probeResult.ok ? (
                      <Alert
                        type="success"
                        showIcon
                        title={
                          <div className="space-y-1.5 text-xs">
                            <div className="flex items-center justify-between font-medium">
                              <span>
                                握手成功 · {probeResult.server || 'MCP Server'}（发现 {probeResult.count ?? 0} 个工具）
                              </span>
                              <span className="font-mono text-[11px]">{probeResult.latency_ms ?? 0} ms</span>
                            </div>
                            {probeResult.tools && probeResult.tools.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {probeResult.tools.slice(0, 8).map((t) => (
                                  <Tag key={t.name} variant="filled" color="success" className="m-0 font-mono text-[10.5px]">
                                    {t.name}
                                  </Tag>
                                ))}
                              </div>
                            )}
                          </div>
                        }
                      />
                    ) : (
                      <Alert
                        type="error"
                        showIcon
                        title={
                          <span className="font-mono text-xs">
                            探测未通过（{probeResult.latency_ms ?? 0}ms）：{probeResult.error}
                          </span>
                        }
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {wizardStep === 3 && (
            <div className="space-y-3.5 pt-1">
              <div>
                <label htmlFor="conn-f-allowlist" className="mb-1 block font-medium text-[#4E5969]">
                  允许调用的工具白名单（英文逗号分隔；留空表示允许全部已发现工具）
                </label>
                <Input
                  id="conn-f-allowlist"
                  name="conn_allowlist"
                  value={fAllowlist}
                  onChange={(e) => setFAllowlist(e.target.value)}
                  placeholder="query_orders, update_price, create_invoice"
                  className="font-mono"
                />
              </div>
              <div>
                <label htmlFor="conn-f-approval-tools" className="mb-1 block font-medium text-[#4E5969]">
                  高危写入工具（需主管审批后执行，英文逗号分隔）
                </label>
                <Input
                  id="conn-f-approval-tools"
                  name="conn_approval_tools"
                  value={fApprovalTools}
                  onChange={(e) => setFApprovalTools(e.target.value)}
                  placeholder="update_price, delete_record"
                  className="font-mono"
                />
              </div>
              <div>
                <div className="mb-1 block font-medium text-[#4E5969]">基础可见部门范围</div>
                <Select
                  mode="multiple"
                  value={fAllowedDepts}
                  onChange={setFAllowedDepts}
                  placeholder="选择可见部门"
                  className="w-full"
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                />
              </div>
              <Checkbox id="conn-f-enabled" checked={fEnabled} onChange={(e) => setFEnabled(e.target.checked)}>
                <span className="text-xs font-medium text-[#1F2329]">保存后立即启用连接器</span>
              </Checkbox>
            </div>
          )}
        </div>
      </Modal>

      {/* PERSONAL CREDENTIAL BIND MODAL */}
      <Modal
        open={!!bindConn}
        onCancel={() => setBindConn(null)}
        title={
          <span className="inline-flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-indigo-600" />
            <span>绑定个人 MCP 凭证 · {bindConn?.name}</span>
          </span>
        }
        okText={savingBind ? '加密保存中...' : '加密保存个人凭证'}
        cancelText="取消"
        onOk={savePersonalBinding}
        confirmLoading={savingBind}
        okButtonProps={{ disabled: !bindToken.trim() }}
        width={480}
        destroyOnHidden
      >
        {bindConn && (
          <div className="space-y-3.5 pt-2 text-xs">
            <Alert
              type="info"
              showIcon
              title={
                <span className="text-xs">
                  凭证将使用 AES-256-GCM 独立加密存入您的个人保险库（按 <code className="font-mono">user_id + connector_id</code> 隔离），仅本人可见可用。
                </span>
              }
            />
            {bindConn.personal_bound && bindConn.personal_masked_token && (
              <div className="flex items-center justify-between rounded-md bg-[#F8F9FB] px-3 py-2 text-xs text-[#4E5969]">
                <span>当前已绑定：{bindConn.personal_masked_token}</span>
                <Button
                  size="small"
                  type="link"
                  danger
                  disabled={savingBind}
                  onClick={() => removePersonalBinding(bindConn)}
                >
                  解绑凭证
                </Button>
              </div>
            )}
            <div>
              <label htmlFor="personal-bind-label" className="mb-1 block font-medium text-[#4E5969]">
                个人账号备注（可选，如工作邮箱或账号名）
              </label>
              <Input
                id="personal-bind-label"
                name="personal_bind_label"
                autoComplete="off"
                value={bindLabel}
                onChange={(e) => setBindLabel(e.target.value)}
                placeholder="例如：leo@company.com"
              />
            </div>
            <div>
              <label htmlFor="personal-bind-token" className="mb-1 block font-medium text-[#4E5969]">
                个人 Access Token / API Key *
              </label>
              <Input.Password
                id="personal-bind-token"
                name="personal_bind_token"
                autoComplete="new-password"
                value={bindToken}
                onChange={(e) => setBindToken(e.target.value)}
                placeholder={bindConn.personal_bound ? '输入新 Token 以覆盖更新' : '粘贴您的 Personal Access Token'}
                className="font-mono"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* LIVE TOOL TEST MODAL */}
      <Modal
        open={!!testConn}
        onCancel={() => setTestConn(null)}
        title={`在线试调 MCP 工具 · ${testConn?.name || ''}`}
        okText={callingTool ? '调用中...' : '发送 MCP JSON-RPC 请求'}
        cancelText="关闭"
        onOk={callConnectorTool}
        confirmLoading={callingTool}
        width={600}
        destroyOnHidden
      >
        <div className="space-y-3 pt-2 text-xs">
          <div>
            <label htmlFor="conn-test-tool-name" className="mb-1 block font-medium text-[#4E5969]">
              工具名
            </label>
            <Input
              id="conn-test-tool-name"
              name="test_tool_name"
              value={testToolName}
              onChange={(e) => setTestToolName(e.target.value)}
              className="font-mono"
            />
          </div>
          <div>
            <label htmlFor="conn-test-tool-args" className="mb-1 block font-medium text-[#4E5969]">
              JSON 参数
            </label>
            <Input.TextArea
              id="conn-test-tool-args"
              name="test_tool_args"
              value={testToolArgs}
              onChange={(e) => setTestToolArgs(e.target.value)}
              rows={4}
              className="font-mono"
            />
          </div>
          {testToolOut && (
            <pre className="m-0 max-h-48 overflow-auto rounded-md bg-[#111827] p-3 font-mono text-[11px] text-emerald-300">
              {testToolOut}
            </pre>
          )}
        </div>
      </Modal>
    </div>
  )
}
