import { useEffect, useState } from 'react'
import {
  Activity,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  KeyRound,
  Lock,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  Wifi,
  X,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ConnectorItem, CredentialItem, DepartmentItem, UserItem, apiJSON } from '../lib/api'
import { CONNECTOR_TEMPLATES, ConnectorTemplate } from '../lib/connectorTemplates'
import PolicyManagerPanel from './PolicyManagerPanel'
import { BrandIcon, Pagination, Switch, usePagination } from './ui'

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
  }

  async function deleteConnector(c: ConnectorItem) {
    if (!confirm(`确认删除连接器「${c.name}」？`)) return
    await apiJSON(`/api/v1/connectors/${c.id}`, { method: 'DELETE' })
    notify('连接器已删除')
    loadAll()
    onReloadGlobal()
  }

  async function toggleEnabled(c: ConnectorItem) {
    await apiJSON(`/api/v1/connectors/${c.id}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: !c.enabled }),
    })
    loadAll()
    onReloadGlobal()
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
    await apiJSON(`/api/v1/approvals/${id}/decision`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    })
    notify(approved ? '已批准高危 MCP 工具执行' : '已拒绝该高危操作请求')
    loadAll()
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
    if (!confirm(`确认解绑「${c.name}」的个人授权凭证？解绑后您的智能体将无法以您的身份调用该服务。`)) return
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

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 px-6 py-6 sm:px-8">
      {/* Header (Raycast Store — DESIGN_SYSTEM.md §4.8) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]">连接器管理</h1>
          <p className="text-[13px] text-[#71717A]">
            企业外部系统 MCP 网关：支持 Streamable HTTP / SSE 协议、凭据保险库加密注入与高危写操作人工审批拦截。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          {isAdminRole && (
            <button
              type="button"
              disabled={sweepingFleet || connectors.length === 0}
              onClick={runFleetHealthSweep}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB] disabled:opacity-45"
            >
              <Activity className={`h-3.5 w-3.5 text-[#0D9468] ${sweepingFleet ? 'animate-pulse' : ''}`} />
              {sweepingFleet ? '正在并发巡检...' : '一键巡检连接器'}
            </button>
          )}
          <button
            type="button"
            onClick={openCreateWizard}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#0A7C57]"
          >
            <Plus className="h-4 w-4" />
            新建连接器
          </button>
        </div>
      </div>

      {/* Fleet Health Sweep Banner (Milestone Sprint 100) */}
      {fleetSweep && (
        <div
          className={`rounded-xl border p-4 text-xs ${
            fleetSweep.degraded_count === 0
              ? 'border-[#C5E6D8] bg-[#F6FBF9]'
              : 'border-amber-200 bg-amber-50/70'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#1D2129]">
                MCP 连接器集群巡检结果：在线 {fleetSweep.healthy_count} / {fleetSweep.total_checked}
              </span>
              {fleetSweep.degraded_count > 0 && (
                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10.5px] font-medium text-rose-700">
                  异常 {fleetSweep.degraded_count} 个
                </span>
              )}
              <span className="font-mono text-[11px] text-[#71717A]">平均耗时 {fleetSweep.avg_latency_ms}ms</span>
            </div>
            <button
              type="button"
              aria-label="关闭巡检结果"
              onClick={() => setFleetSweep(null)}
              className="rounded-md p-1 text-[#71717A] hover:bg-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {fleetSweep.items.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {fleetSweep.items.map((it) => (
                <div
                  key={it.id}
                  title={it.error || `${it.tool_count} 个工具可用`}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] ${
                    it.ok
                      ? 'border-[#C5E6D8] bg-white text-[#0B7A56]'
                      : 'border-rose-200 bg-white text-rose-700'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${it.ok ? 'bg-[#0D9468]' : 'bg-rose-500'}`} />
                  <span className="font-medium">{it.name}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {it.ok ? `${it.tool_count} 工具 · ${it.latency_ms}ms` : '连接异常'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB]">
        <div className="flex gap-1">
          {[
            { id: 'list' as ConnTab, label: `连接器列表 (${connectors.length})`, icon: Plug, visible: true },
            { id: 'policies' as ConnTab, label: '可见策略与权限查询', icon: ShieldCheck, visible: isAdminRole },
            { id: 'stats' as ConnTab, label: '调用统计', icon: BarChart3, visible: isAdminRole },
            {
              id: 'approvals' as ConnTab,
              label: `高危审批队列${pendingCount > 0 ? ` (${pendingCount})` : ''}`,
              icon: ShieldAlert,
              visible: isAdminRole,
            },
          ]
            .filter((t) => t.visible)
            .map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-medium transition ${
                  active
                    ? 'border-[#0D9468] text-[#0B7A56]'
                    : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            )
          })}
        </div>
        {tab === 'list' && (
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-[11px]">
              {(
                [
                  { id: 'all', label: `全部 (${connectors.length})` },
                  { id: 'enterprise', label: `企业公共 (${enterpriseCount})` },
                  { id: 'personal', label: `个人授权 (${personalCount})` },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScopeFilter(item.id)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    scopeFilter === item.id
                      ? 'bg-white text-[#0B7A56] shadow-2xs'
                      : 'text-[#4E5969] hover:text-[#1D2129]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <input
              id="conn-search-keyword"
              name="conn_search_keyword"
              aria-label="搜索连接器名称、Slug 或 MCP 端点"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索名称 / slug / MCP 端点..."
              className="h-8 w-56 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1D2129]"
            />
          </div>
        )}
      </div>

      {/* TAB 1: LIST */}
      {tab === 'list' && (
        <div className="grid gap-4 lg:grid-cols-2">
          {connectorsPager.items.map((c) => {
            const tools = c.discovered_tools || []
            const statusOnline = c.last_status === 'online' || c.last_status === 'connected'
            return (
              <div
                key={c.id}
                className="cd-card-interactive flex flex-col justify-between space-y-3.5 p-5"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <BrandIcon brand="mcp" size={18} withBadge className="mt-0.5" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-[#1D2129]">{c.name}</h3>
                          <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]">
                            {c.slug}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              statusOnline
                                ? 'bg-emerald-50 text-emerald-700'
                                : c.last_status === 'offline' || c.last_status === 'error'
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {statusOnline
                              ? '在线已同步'
                              : c.last_status === 'offline' || c.last_status === 'error'
                                ? '离线异常'
                                : '待同步'}
                          </span>
                          {c.auth_scope === 'personal' ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                c.personal_bound
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {c.personal_bound ? (
                                <UserCheck className="h-2.5 w-2.5" />
                              ) : (
                                <KeyRound className="h-2.5 w-2.5" />
                              )}
                              {c.personal_bound
                                ? `个人授权·已绑定${c.personal_account_label ? ` (${c.personal_account_label})` : ''}`
                                : '个人授权·待绑定'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                              <Building2 className="h-2.5 w-2.5" />
                              企业公共授权
                            </span>
                          )}
                          {c.owner_user_id && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-purple-50 px-2 py-0.5 text-[10px] font-medium text-purple-700">
                              <Lock className="h-2.5 w-2.5" />
                              仅本人私有
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-[#4E5969]">{c.description || '企业级 MCP 外部业务连接器'}</p>
                        {(c.last_status === 'offline' || c.last_status === 'error') && c.last_error && (
                          <div className="mt-1.5 rounded-md border border-rose-200 bg-rose-50/70 px-2.5 py-1 font-mono text-[10px] text-rose-700 line-clamp-2">
                            最近异常：{c.last_error}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`text-[11px] font-medium ${c.enabled ? 'text-[#0B7A56]' : 'text-[#8E95A2]'}`}>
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

                  {/* Gateway route & metadata (borderless subtle block) */}
                  <div className="space-y-1 rounded-xl bg-[#F7F8FA] p-3 font-mono text-[11px] text-[#52525B]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">端点：{c.endpoint_url}</span>
                      <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] text-[#0B7A56]">
                        {c.transport}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#86909C]">
                      <span>网关路由：{c.gateway_route || `/gateway/mcp/${c.slug}`}</span>
                      <span>
                        认证：{AUTH_LABELS[c.auth_type || 'none'] || c.auth_type} · 超时 {c.timeout_sec || 30}s · 累计{' '}
                        {c.invoke_count ?? 0} 次
                      </span>
                    </div>
                  </div>

                  {/* Tool chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {tools.length > 0 ? (
                      tools.slice(0, 8).map((t) => {
                        const needAppr = (c.require_approval_tools || []).includes(t.name)
                        return (
                          <span
                            key={t.name}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                              needAppr
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                            }`}
                          >
                            {needAppr && <ShieldAlert className="h-2.5 w-2.5 text-amber-600" />}
                            {t.name}
                          </span>
                        )
                      })
                    ) : (
                      <span className="text-[11px] text-[#86909C]">
                        白名单：{(c.tool_allowlist || []).join(', ') || '全部放行'} · 高危审批：
                        {(c.require_approval_tools || []).join(', ') || '无'}
                      </span>
                    )}
                    {tools.length > 8 && (
                      <span className="text-[10px] text-[#86909C]">+{tools.length - 8} 个工具</span>
                    )}
                  </div>
                </div>

                {/* Action bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F3F5] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.auth_scope === 'personal' && (
                      <button
                        type="button"
                        onClick={() => {
                          setBindConn(c)
                          setBindToken('')
                          setBindLabel(c.personal_account_label || '')
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                          c.personal_bound
                            ? 'border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100/70'
                            : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        }`}
                      >
                        <KeyRound className="h-3 w-3" />
                        {c.personal_bound ? '更新个人凭证' : '绑定个人凭证'}
                      </button>
                    )}
                    <button
                      onClick={() => syncConnector(c)}
                      disabled={syncingId === c.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${syncingId === c.id ? 'animate-spin' : ''}`} />
                      发现工具
                    </button>
                    <button
                      onClick={() => {
                        setTestConn(c)
                        const firstTool = c.discovered_tools?.[0]?.name || c.tool_allowlist?.[0] || ''
                        setTestToolName(firstTool)
                        setTestToolArgs('{}')
                        setTestToolOut('')
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      <Play className="h-3 w-3" />
                      在线试调
                    </button>
                    {c.homepage_url && (
                      <a
                        href={c.homepage_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2 py-1.5 text-[11px] text-[#4E5969] hover:text-[#0B7A56]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        文档
                      </a>
                    )}
                  </div>
                  {(isAdminRole || Boolean(c.owner_user_id)) && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => openEditWizard(c)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 text-[11px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      <Pencil className="h-3 w-3" />
                      配置
                    </button>
                    <button
                      type="button"
                      aria-label={`删除连接器 ${c.name}`}
                      title="删除连接器"
                      onClick={() => deleteConnector(c)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1.5 text-[11px] text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  )}
                </div>
              </div>
            )
          })}
          {connectorsPager.total > connectorsPager.pageSize && (
            <div className="col-span-full overflow-hidden rounded-xl border border-black/[0.07] bg-white">
              <Pagination
                total={connectorsPager.total}
                page={connectorsPager.page}
                pageSize={connectorsPager.pageSize}
                onPageChange={connectorsPager.setPage}
                onPageSizeChange={connectorsPager.setPageSize}
                pageSizeOptions={[8, 16, 32]}
              />
            </div>
          )}
          {filtered.length === 0 && (
            <div className="col-span-2 rounded-2xl border border-dashed border-[#C5E6D8] bg-[#F6FBF9]/50 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B7A56]">
                    <Sparkles className="h-4 w-4 text-[#0D9468]" />
                    中小企业高频 MCP 连接器模板库（一键载入含高危审批护栏）
                  </div>
                  <p className="mt-0.5 text-xs text-[#4E5969]">
                    点选下方模板自动填充白名单与高危写操作审批清单，只需替换内网端点并绑定加密凭据即可上线。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateWizard}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#0D9468] bg-white px-3 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  空白自定义创建
                </button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {CONNECTOR_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => openWizardFromTemplate(tpl)}
                    className="group flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-4 text-left transition hover:border-[#0D9468] hover:shadow-xs"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#1D2129] group-hover:text-[#0B7A56]">
                          {tpl.name}
                        </span>
                        <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                          {tpl.badge}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#4E5969]">
                        {tpl.description}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-[#F2F3F5] pt-2 text-[10px] text-[#86909C]">
                      <span>{tpl.tool_allowlist.length} 个推荐工具</span>
                      <span className="text-amber-700">{tpl.require_approval_tools.length} 项高危审批</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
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
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="text-xs text-[#86909C]">已接入连接器</div>
              <div className="mt-1 text-2xl font-bold text-[#1D2129]">{connectors.length}</div>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="text-xs text-[#86909C]">近 30 天 MCP 工具总调用</div>
              <div className="mt-1 text-2xl font-bold text-[#0B7A56]">{stats?.total_calls ?? 0}</div>
            </div>
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="text-xs text-[#86909C]">活跃调用成员数</div>
              <div className="mt-1 text-2xl font-bold text-emerald-600">
                {(stats?.items || []).reduce((acc: number, it: any) => acc + (it.active_users || 0), 0)}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Activity className="h-4 w-4 text-[#0B7A56]" />
              连接器调用排行与平均延迟
            </div>
            {stats?.items?.length > 0 ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.items}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F2F3F5" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="call_count" name="调用次数" fill="#0D9468" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="avg_duration_ms" name="平均耗时(ms)" fill="#059669" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[#86909C]">
                暂无 MCP 工具调用记录；在对话工作台触发任意外部连接器后将自动汇总。
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: HITL APPROVALS */}
      {tab === 'approvals' && (
        <div className="space-y-3">
          {approvals.map((ap) => (
            <div
              key={ap.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#1D2129]">{ap.tool_name}</span>
                  <span className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                    {ap.connector_name || ap.connector_id}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      ap.status === 'pending'
                        ? 'bg-amber-50 text-amber-700'
                        : ap.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {ap.status === 'pending' ? '待审批' : ap.status === 'approved' ? '已批准' : '已拒绝'}
                  </span>
                </div>
                <div className="truncate font-mono text-[11px] text-[#4E5969]">参数：{ap.tool_args}</div>
                {ap.tool_output && (
                  <div className="truncate text-[11px] text-[#86909C]">执行结果：{ap.tool_output}</div>
                )}
              </div>
              {ap.status === 'pending' && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => resolveApproval(ap.id, true)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                  >
                    批准执行
                  </button>
                  <button
                    onClick={() => resolveApproval(ap.id, false)}
                    className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    拒绝
                  </button>
                </div>
              )}
            </div>
          ))}
          {approvals.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white py-12 text-center text-xs text-[#86909C]">
              当前没有待审批的高危写入操作。
            </div>
          )}
        </div>
      )}

      {/* 3-STEP WIZARD MODAL */}
      {wizardOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold text-[#1D2129]">
                  {editingId ? '编辑 MCP 连接器' : '三步向导新建企业连接器'}
                </h2>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-[#86909C]">
                  {[
                    { n: 1 as const, t: '1. 基本信息' },
                    { n: 2 as const, t: '2. 端点与认证网关' },
                    { n: 3 as const, t: '3. 工具白名单与审批' },
                  ].map((s, idx) => (
                    <span key={s.n} className="inline-flex items-center gap-1">
                      <button
                        onClick={() => setWizardStep(s.n)}
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          wizardStep === s.n ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#86909C]'
                        }`}
                      >
                        {s.t}
                      </button>
                      {idx < 2 && <ChevronRight className="h-3 w-3" />}
                    </span>
                  ))}
                </div>
              </div>
              <button type="button" aria-label="关闭连接器配置弹窗" title="关闭" onClick={() => setWizardOpen(false)} className="text-[#86909C] hover:text-[#1D2129]">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs">
              {wizardStep === 1 && (
                <>
                  {!editingId && (
                    <div className="rounded-xl border border-[#D4E9DF] bg-[#F6FBF9]/65 p-3">
                      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#0B7A56]">
                        <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
                        从企业精选模板快速预填（可选）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {CONNECTOR_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => openWizardFromTemplate(tpl)}
                            className="rounded-lg border border-[#C5E6D8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                          >
                            {tpl.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="conn-f-name" className="mb-1 block font-medium text-[#4E5969]">连接器名称 *</label>
                      <input
                        id="conn-f-name"
                        name="conn_name"
                        value={fName}
                        onChange={(e) => setFName(e.target.value)}
                        placeholder="如：金蝶 ERP 订单查询"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                      />
                    </div>
                    <div>
                      <label htmlFor="conn-f-slug" className="mb-1 block font-medium text-[#4E5969]">唯一标识 Slug（自动加 enterprise_ 前缀）</label>
                      <input
                        id="conn-f-slug"
                        name="conn_slug"
                        value={fSlug}
                        onChange={(e) => setFSlug(e.target.value)}
                        placeholder="enterprise_erp_orders"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="conn-f-source" className="mb-1 block font-medium text-[#4E5969]">来源分类</label>
                      <select
                        id="conn-f-source"
                        name="conn_source"
                        value={fSource}
                        onChange={(e) => setFSource(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3"
                      >
                        <option value="custom">企业自定义 (custom)</option>
                        <option value="builtin">内置官方 (builtin)</option>
                        <option value="hub">MCP Hub 广场 (hub)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="conn-f-homepage" className="mb-1 block font-medium text-[#4E5969]">文档主页 URL（可选）</label>
                      <input
                        id="conn-f-homepage"
                        name="conn_homepage"
                        value={fHomepage}
                        onChange={(e) => setFHomepage(e.target.value)}
                        placeholder="https://docs.example.com/mcp"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="conn-f-desc" className="mb-1 block font-medium text-[#4E5969]">功能描述</label>
                    <textarea
                      id="conn-f-desc"
                      name="conn_desc"
                      value={fDesc}
                      onChange={(e) => setFDesc(e.target.value)}
                      rows={3}
                      placeholder="说明该 MCP 服务提供的核心查询或业务写入能力..."
                      className="w-full rounded-lg border border-[#E5E7EB] p-3"
                    />
                  </div>
                </>
              )}

              {wizardStep === 2 && (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="conn-f-transport" className="mb-1 block font-medium text-[#4E5969]">传输协议</label>
                      <select
                        id="conn-f-transport"
                        name="conn_transport"
                        value={fTransport}
                        onChange={(e) => setFTransport(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3"
                      >
                        <option value="streamable_http">Streamable HTTP (推荐)</option>
                        <option value="sse">SSE</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="conn-f-endpoint" className="mb-1 block font-medium text-[#4E5969]">MCP 服务端点 URL *</label>
                      <input
                        id="conn-f-endpoint"
                        name="conn_endpoint"
                        value={fEndpoint}
                        onChange={(e) => setFEndpoint(e.target.value)}
                        placeholder="https://mcp.company.internal/mcp"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                      />
                    </div>
                  </div>
                  {/* Auth Scope: Enterprise Shared vs Personal Per-User */}
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3">
                    <div className="mb-2 text-[11px] font-semibold text-[#1D2129]">授权模式（企业公共 vs 个人独立）</div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFAuthScope('enterprise')
                          setFIsPrivate(false)
                        }}
                        className={`flex items-start gap-2 rounded-lg border p-2.5 text-left transition ${
                          fAuthScope === 'enterprise'
                            ? 'border-[#0D9468] bg-[#EEF7F3]/70 text-[#0B7A56]'
                            : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-black/[0.16]'
                        }`}
                      >
                        <Building2 className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold">企业公共授权</div>
                          <div className="mt-0.5 text-[10.5px] opacity-80">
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
                        className={`flex items-start gap-2 rounded-lg border p-2.5 text-left transition ${
                          fAuthScope === 'personal'
                            ? 'border-indigo-500 bg-indigo-50/70 text-indigo-800'
                            : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-black/[0.16]'
                        }`}
                      >
                        <UserCheck className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold">个人独立授权</div>
                          <div className="mt-0.5 text-[10.5px] opacity-80">
                            每位成员独立加密绑定个人 Token，调用时严格按人隔离（适合邮件、日历、个人文档）。
                          </div>
                        </div>
                      </button>
                    </div>
                    {fAuthScope === 'personal' && (
                      <label className="mt-2.5 flex items-center gap-2 text-[11px] text-[#4E5969]">
                        <input
                          type="checkbox"
                          checked={fIsPrivate}
                          onChange={(e) => setFIsPrivate(e.target.checked)}
                          className="h-3.5 w-3.5 accent-indigo-600"
                        />
                        <span>仅设为「本人私有连接器」（不向其他同事展示此连接器入口）</span>
                      </label>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="conn-f-auth" className="mb-1 block font-medium text-[#4E5969]">认证方式</label>
                      <select
                        id="conn-f-auth"
                        name="conn_auth_type"
                        value={fAuthType}
                        onChange={(e) => setFAuthType(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3"
                      >
                        <option value="none">无认证</option>
                        <option value="bearer">Bearer Token</option>
                        <option value="api_key">API Key</option>
                        <option value="oauth2">OAuth 2.0</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="conn-f-cred" className="mb-1 block font-medium text-[#4E5969]">
                        {fAuthScope === 'personal' ? '个人独立凭证模式' : '绑定企业托管凭据（AES-256-GCM）'}
                      </label>
                      {fAuthScope === 'personal' ? (
                        <div className="flex h-9 items-center rounded-lg border border-indigo-200 bg-indigo-50/50 px-3 text-[11px] text-indigo-700">
                          由每位成员在卡片上独立绑定个人 Token
                        </div>
                      ) : (
                        <select
                          id="conn-f-cred"
                          name="conn_cred_id"
                          value={fCredId}
                          onChange={(e) => setFCredId(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3"
                        >
                          <option value="">不绑定凭据</option>
                          {credentials.map((cr) => (
                            <option key={cr.id} value={cr.id}>
                              {cr.name} ({cr.cred_type})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div>
                      <label htmlFor="conn-f-timeout" className="mb-1 block font-medium text-[#4E5969]">请求超时 (秒)</label>
                      <input
                        id="conn-f-timeout"
                        name="conn_timeout"
                        type="number"
                        min={5}
                        max={120}
                        value={fTimeout}
                        onChange={(e) => setFTimeout(parseInt(e.target.value, 10) || 30)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                      />
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#D4E9DF] bg-[#F6FBF9] p-3 text-[11px] text-[#1D2129]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-[#0B7A56]">企业网关代理路由预览</div>
                      <button
                        type="button"
                        disabled={probing || !fEndpoint.trim()}
                        onClick={probeEndpoint}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#0D9468] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3] disabled:opacity-50"
                      >
                        <Wifi className={`h-3 w-3 ${probing ? 'animate-pulse' : ''}`} />
                        {probing ? '正在探测 MCP 握手...' : '探测端点连通'}
                      </button>
                    </div>
                    <div className="mt-1 font-mono text-[#4E5969]">
                      POST /gateway/mcp/{slugPreview} → {fEndpoint || 'https://...'}
                    </div>
                    <div className="mt-0.5 text-[#86909C]">
                      沙箱容器与员工终端永不接触真实 Token，所有 MCP 流量经企坞控制面验权、记录耗时并注入凭据（已启用 SSRF 安全护栏）。
                    </div>
                    {probeResult && (
                      <div
                        className={`mt-2.5 rounded-lg border p-2.5 text-[11px] ${
                          probeResult.ok
                            ? 'border-emerald-200 bg-white text-emerald-800'
                            : 'border-rose-200 bg-rose-50 text-rose-700'
                        }`}
                      >
                        {probeResult.ok ? (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between font-semibold">
                              <span>
                                握手成功 · {probeResult.server || 'MCP Server'}（发现 {probeResult.count ?? 0} 个工具）
                              </span>
                              <span className="font-mono text-[10px] text-[#0B7A56]">
                                {probeResult.latency_ms ?? 0} ms
                              </span>
                            </div>
                            {probeResult.tools && probeResult.tools.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {probeResult.tools.slice(0, 8).map((t) => (
                                  <span
                                    key={t.name}
                                    className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px]"
                                  >
                                    {t.name}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="font-mono">
                            探测未通过（{probeResult.latency_ms ?? 0}ms）：{probeResult.error}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

              {wizardStep === 3 && (
                <>
                  <div>
                    <label htmlFor="conn-f-allowlist" className="mb-1 block font-medium text-[#4E5969]">
                      允许调用的工具白名单（英文逗号分隔；留空表示允许全部已发现工具）
                    </label>
                    <input
                      id="conn-f-allowlist"
                      name="conn_allowlist"
                      value={fAllowlist}
                      onChange={(e) => setFAllowlist(e.target.value)}
                      placeholder="query_orders, update_price, create_invoice"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="conn-f-approval-tools" className="mb-1 block font-medium text-[#4E5969]">
                      高危写入工具（需主管审批后执行，英文逗号分隔）
                    </label>
                    <input
                      id="conn-f-approval-tools"
                      name="conn_approval_tools"
                      value={fApprovalTools}
                      onChange={(e) => setFApprovalTools(e.target.value)}
                      placeholder="update_price, delete_record"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                  <div>
                    <div className="mb-1.5 block font-medium text-[#4E5969]">基础可见部门范围</div>
                    <div className="flex flex-wrap gap-2">
                      {departments.map((d) => {
                        const checked = fAllowedDepts.includes(d.id)
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() =>
                              setFAllowedDepts((prev) =>
                                prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                              )
                            }
                            className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                              checked
                                ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                                : 'border-[#E5E7EB] text-[#4E5969]'
                            }`}
                          >
                            {d.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <label className="flex items-center gap-2 pt-1 font-medium text-[#1D2129]">
                    <input
                      id="conn-f-enabled"
                      name="conn_enabled"
                      type="checkbox"
                      checked={fEnabled}
                      onChange={(e) => setFEnabled(e.target.checked)}
                      className="h-4 w-4 accent-[#0D9468]"
                    />
                    保存后立即启用连接器
                  </label>
                </>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[#E5E7EB] px-6 py-3.5">
              <button
                onClick={() => (wizardStep > 1 ? setWizardStep((wizardStep - 1) as 1 | 2 | 3) : setWizardOpen(false))}
                className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969] hover:bg-[#F7F8FA]"
              >
                {wizardStep > 1 ? '上一步' : '取消'}
              </button>
              {wizardStep < 3 ? (
                <button
                  onClick={() => setWizardStep((wizardStep + 1) as 1 | 2 | 3)}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                >
                  下一步
                </button>
              ) : (
                <button
                  onClick={saveConnector}
                  className="rounded-lg bg-[#0D9468] px-5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                >
                  {editingId ? '保存修改' : '确认创建连接器'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PERSONAL CREDENTIAL BIND MODAL */}
      {bindConn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-semibold text-[#1D2129]">绑定个人 MCP 凭证 · {bindConn.name}</h3>
              </div>
              <button
                type="button"
                aria-label="关闭个人凭证弹窗"
                onClick={() => setBindConn(null)}
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3.5 p-5 text-xs">
              <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 p-3 text-[11px] leading-relaxed text-indigo-900">
                凭证将使用 AES-256-GCM 独立加密存入您的个人保险库（按 <code className="font-mono">user_id + connector_id</code> 隔离），仅在您本人触发智能体或在线试调时动态注入，管理员及其他同事均不可见、不可复用。
              </div>
              {bindConn.personal_bound && bindConn.personal_masked_token && (
                <div className="flex items-center justify-between rounded-lg bg-[#F7F8FA] px-3 py-2 text-[11px] text-[#4E5969]">
                  <span>当前已绑定：{bindConn.personal_masked_token}</span>
                  <button
                    type="button"
                    disabled={savingBind}
                    onClick={() => removePersonalBinding(bindConn)}
                    className="font-medium text-rose-600 hover:underline disabled:opacity-50"
                  >
                    解绑凭证
                  </button>
                </div>
              )}
              <div>
                <label htmlFor="personal-bind-label" className="mb-1 block font-medium text-[#4E5969]">
                  个人账号备注（可选，如工作邮箱或账号名）
                </label>
                <input
                  id="personal-bind-label"
                  name="personal_bind_label"
                  autoComplete="off"
                  value={bindLabel}
                  onChange={(e) => setBindLabel(e.target.value)}
                  placeholder="例如：leo@company.com"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                />
              </div>
              <div>
                <label htmlFor="personal-bind-token" className="mb-1 block font-medium text-[#4E5969]">
                  个人 Access Token / API Key *
                </label>
                <input
                  id="personal-bind-token"
                  name="personal_bind_token"
                  type="password"
                  autoComplete="new-password"
                  value={bindToken}
                  onChange={(e) => setBindToken(e.target.value)}
                  placeholder={bindConn.personal_bound ? '输入新 Token 以覆盖更新' : '粘贴您的 Personal Access Token'}
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3">
              <button
                type="button"
                onClick={() => setBindConn(null)}
                className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={savePersonalBinding}
                disabled={savingBind || !bindToken.trim()}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {savingBind ? '加密保存中...' : '加密保存个人凭证'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LIVE TOOL TEST MODAL */}
      {testConn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[#1D2129]">在线试调 MCP 工具 · {testConn.name}</h3>
              <button type="button" aria-label="关闭 MCP 试调弹窗" onClick={() => setTestConn(null)} className="text-[#86909C] hover:text-[#1D2129]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div>
                <label htmlFor="conn-test-tool-name" className="mb-1 block font-medium text-[#4E5969]">工具名</label>
                <input
                  id="conn-test-tool-name"
                  name="test_tool_name"
                  value={testToolName}
                  onChange={(e) => setTestToolName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                />
              </div>
              <div>
                <label htmlFor="conn-test-tool-args" className="mb-1 block font-medium text-[#4E5969]">JSON 参数</label>
                <textarea
                  id="conn-test-tool-args"
                  name="test_tool_args"
                  value={testToolArgs}
                  onChange={(e) => setTestToolArgs(e.target.value)}
                  rows={4}
                  className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono"
                />
              </div>
              {testToolOut && (
                <pre className="max-h-48 overflow-auto rounded-lg bg-[#111827] p-3 font-mono text-[11px] text-emerald-300">
                  {testToolOut}
                </pre>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3">
              <button onClick={() => setTestConn(null)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                关闭
              </button>
              <button
                onClick={callConnectorTool}
                disabled={callingTool}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                {callingTool ? '调用中...' : '发送 MCP JSON-RPC 请求'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
