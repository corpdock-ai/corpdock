import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  Layers,
  Link2,
  MessageSquare,
  Pencil,
  Plus,
  RotateCw,
  Save,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  UserX,
  X,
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
  downloadWithAuth,
  generateStrongPassword,
  validatePasswordStrength,
} from '../lib/api'
import { buildSecurityRadarMarkdown } from '../lib/securityRadarReport'
import { buildOrgRosterCSV } from '../lib/orgRosterExport'
import { creditsToUsd, formatCredits, usdToCredits } from '../lib/credits'
import { paginateItems } from '../lib/pagination'
import {
  ActionMenu,
  BrandIcon,
  Pagination,
  SearchableSelect,
  Switch,
  detectChannelBrand,
} from './ui'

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
  const [pwUserId, setPwUserId] = useState('')
  const [pwInput, setPwInput] = useState('')
  const [channels, setChannels] = useState<ChannelConfigItem[]>([])
  const [embedChannels, setEmbedChannels] = useState<EmbedChannelItem[]>([])
  const [audits, setAudits] = useState<AuditLogItem[]>([])
  const [modules, setModules] = useState<Record<string, any>>({})
  const [toast, setToast] = useState('')
  const [auditKeyword, setAuditKeyword] = useState('')
  const [auditDays, setAuditDays] = useState<0 | 1 | 7 | 30>(0)
  const [auditSecurityOnly, setAuditSecurityOnly] = useState(false)
  const [auditSecurityCount, setAuditSecurityCount] = useState(0)
  const [auditAnomalies, setAuditAnomalies] = useState<{
    risk_level: string
    total_alerts: number
    breakdown: Array<{ action: string; label: string; count: number; severity: string }>
  } | null>(null)
  const [auditRetention, setAuditRetention] = useState<{
    total_logs: number
    logs_30d: number
    retention_days: number
    distinct_actions: number
    top_actors: Array<{ actor: string; count: number }>
  } | null>(null)

  // New Embed channel form
  const [embName, setEmbName] = useState('')
  const [embAgentId, setEmbAgentId] = useState('')
  const [embColor, setEmbColor] = useState('#0D9468')
  const [embTitle, setEmbTitle] = useState('企业 AI 客服助手')
  const [embWelcome, setEmbWelcome] = useState('你好！我是企业智能助手，请问有什么可以帮您？')
  const [embRate, setEmbRate] = useState(30)
  const [codePreviewChannel, setCodePreviewChannel] = useState<EmbedChannelItem | null>(null)

  // Model form
  const [mName, setMName] = useState('')
  const [mBase, setMBase] = useState('https://api.ephone.ai/v1')
  const [mModelId, setMModelId] = useState('deepseek-v4.1-flash')
  const [mKey, setMKey] = useState('')
  const [mInPrice, setMInPrice] = useState('0.14')
  const [mOutPrice, setMOutPrice] = useState('0.28')
  const [testResult, setTestResult] = useState<Record<string, string>>({})

  // IM binding form
  const [bindUser, setBindUser] = useState('user-sales1')
  const [bindPlat, setBindPlat] = useState<'feishu' | 'dingtalk' | 'wecom'>('feishu')
  const [bindExtId, setBindExtId] = useState('')

  // Tri-IM Bridge status & Live Interactive Simulator (v0.1.6 / v0.1.18 Outbound Push)
  const [channelSecrets, setChannelSecrets] = useState<Record<string, string>>({})
  const [channelOutboundURLs, setChannelOutboundURLs] = useState<Record<string, string>>({})
  const [channelOutboundSigns, setChannelOutboundSigns] = useState<Record<string, string>>({})
  const [channelTestRes, setChannelTestRes] = useState<Record<string, { ok: boolean; configured?: boolean; latency_ms?: number; message: string }>>({})
  const [triHealthBusy, setTriHealthBusy] = useState(false)
  const [bcTitle, setBcTitle] = useState('')
  const [bcBody, setBcBody] = useState('')
  const [bcLevel, setBcLevel] = useState<'info' | 'success' | 'warning'>('info')
  const [bcPlats, setBcPlats] = useState<string[]>(['feishu', 'dingtalk', 'wecom'])
  const [bcBusy, setBcBusy] = useState(false)
  const [bcResult, setBcResult] = useState<any>(null)
  const [triHealthRes, setTriHealthRes] = useState<{
    ready_count: number
    total_count: number
    items: Array<{
      platform: string
      label: string
      status: string
      bound_users: number
      missing_items: string[]
    }>
  } | null>(null)
  const [channelTesting, setChannelTesting] = useState<string>('')
  const [longConnBusy, setLongConnBusy] = useState<string>('')
  const [channelSending, setChannelSending] = useState<string>('')
  const [bridgePlatforms, setBridgePlatforms] = useState<any[]>([])
  const [simPlat, setSimPlat] = useState<'feishu' | 'dingtalk' | 'wecom'>('feishu')
  const [simExtId, setSimExtId] = useState('ou_demo_leo_feishu')
  const [simText, setSimText] = useState('查询公司 2026 年北京出差住宿上限和餐补标准')
  const [simRealAgent, setSimRealAgent] = useState(true)
  const [simBusy, setSimBusy] = useState(false)
  const [simResult, setSimResult] = useState<any>(null)
  const [cardDecisionMsg, setCardDecisionMsg] = useState('')

  // Org 2.0: Department creation, Employee onboarding, Inline edit, CSV Roster Import
  const [orgKeyword, setOrgKeyword] = useState('')
  const [newDeptName, setNewDeptName] = useState('')
  const [showAddDept, setShowAddDept] = useState(false)
  const [showAddUser, setShowAddUser] = useState(false)
  const [showOnboardPack, setShowOnboardPack] = useState(false)
  const [obDisplay, setObDisplay] = useState('')
  const [obUsername, setObUsername] = useState('')
  const [obEmail, setObEmail] = useState('')
  const [obDept, setObDept] = useState('dept-root')
  const [obRole, setObRole] = useState<'member' | 'dept_admin'>('member')
  const [obBudget, setObBudget] = useState(20000)
  const [obAutoPw, setObAutoPw] = useState(true)
  const [obFeishuId, setObFeishuId] = useState('')
  const [obDingtalkId, setObDingtalkId] = useState('')
  const [obWecomId, setObWecomId] = useState('')
  const [obBusy, setObBusy] = useState(false)
  const [obResult, setObResult] = useState<{
    display_name: string
    username: string
    department_name: string
    temp_password: string
    authorized_kbs: string[]
    authorized_agents: string[]
    bound_platforms: string[]
    welcome_markdown: string
  } | null>(null)
  const [nuUsername, setNuUsername] = useState('')
  const [nuDisplay, setNuDisplay] = useState('')
  const [nuEmail, setNuEmail] = useState('')
  const [nuDept, setNuDept] = useState('dept-root')
  const [nuRole, setNuRole] = useState<'member' | 'dept_admin' | 'super_admin'>('member')
  const [nuBudget, setNuBudget] = useState(30000)
  const [nuPassword, setNuPassword] = useState('')
  const [editUserId, setEditUserId] = useState('')
  const [editDeptId, setEditDeptId] = useState('')
  const [editRole, setEditRole] = useState('member')
  const [editBudget, setEditBudget] = useState(30000)
  const [orgDeptFilter, setOrgDeptFilter] = useState('')
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([])
  const [orgPage, setOrgPage] = useState(1)
  const [orgPageSize, setOrgPageSize] = useState(10)
  const [auditPage, setAuditPage] = useState(1)
  const [auditPageSize, setAuditPageSize] = useState(15)
  const [activeChannelPlat, setActiveChannelPlat] = useState<string>('')
  const [showImGuide, setShowImGuide] = useState(false)
  const [batchDeptId, setBatchDeptId] = useState('')
  const [batchBudgetStr, setBatchBudgetStr] = useState('')
  const [batchTransferBusy, setBatchTransferBusy] = useState(false)

  const filteredOrgUsers = users.filter((u) => {
    if (orgDeptFilter && u.department_id !== orgDeptFilter) return false
    if (!orgKeyword.trim()) return true
    const kw = orgKeyword.toLowerCase()
    return (
      u.display_name.toLowerCase().includes(kw) ||
      u.username.toLowerCase().includes(kw) ||
      (u.email || '').toLowerCase().includes(kw) ||
      (u.department_name || '').toLowerCase().includes(kw)
    )
  })
  const [showImportCSV, setShowImportCSV] = useState(false)
  const [offboardUser, setOffboardUser] = useState<UserItem | null>(null)
  const [offboardPreview, setOffboardPreview] = useState<{
    sessions_count: number
    artifacts_count: number
    active_shares_count: number
    active_keys_count: number
    im_bindings_count: number
  } | null>(null)
  const [offboardSuccessorId, setOffboardSuccessorId] = useState('')
  const [offboardRevokeShares, setOffboardRevokeShares] = useState(true)
  const [offboardRevokeKeys, setOffboardRevokeKeys] = useState(true)
  const [offboardReason, setOffboardReason] = useState('')
  const [offboardBusy, setOffboardBusy] = useState(false)
  const [offboardReceipt, setOffboardReceipt] = useState<{
    user_name: string
    handover_name?: string
    sessions_transferred: number
    shares_revoked: number
    keys_revoked: number
  } | null>(null)
  const [csvText, setCsvText] = useState('')
  const [csvImporting, setCsvImporting] = useState(false)
  const [csvResult, setCsvResult] = useState<{
    created: number
    updated: number
    departments_created: number
    bindings_created: number
    skipped: number
    errors?: string[]
  } | null>(null)

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function loadEnterpriseData() {
    // Load only the endpoints required by the active section (cuts redundant network calls by ~60% & avoids 403 noise)
    const tasks: Promise<void>[] = []
    if (section === 'org') {
      tasks.push(
        apiJSON<{ items: UserItem[] }>('/api/v1/users')
          .then((u) => setUsers(u.items || []))
          .catch(() => {}),
      )
    }
    if (section === 'channels') {
      tasks.push(
        apiJSON<{ items: ChannelConfigItem[] }>('/api/v1/channels')
          .then((ch) => setChannels(ch.items || []))
          .catch(() => {}),
        apiJSON<{ items: EmbedChannelItem[] }>('/api/v1/embed-channels')
          .then((emb) => setEmbedChannels(emb.items || []))
          .catch(() => setEmbedChannels([])),
        apiJSON<{ platforms: any[] }>('/api/v1/channels/bridge-status')
          .then((br) => setBridgePlatforms(br.platforms || []))
          .catch(() => setBridgePlatforms([])),
      )
    }
    if (section === 'audit') {
      const qs = new URLSearchParams()
      if (auditDays > 0) qs.set('days', String(auditDays))
      if (auditSecurityOnly) qs.set('security_only', '1')
      const suffix = qs.toString() ? `?${qs.toString()}` : ''
      tasks.push(
        apiJSON<{ items: AuditLogItem[]; security_alert_count?: number }>(`/api/v1/audit/logs${suffix}`)
          .then((au) => {
            setAudits(au.items || [])
            setAuditSecurityCount(au.security_alert_count ?? 0)
          })
          .catch(() => {}),
        apiJSON<any>('/api/v1/audit/anomalies')
          .then((an) => setAuditAnomalies(an))
          .catch(() => setAuditAnomalies(null)),
        apiJSON<any>('/api/v1/audit/retention-summary')
          .then((rt) => setAuditRetention(rt))
          .catch(() => setAuditRetention(null)),
      )
    }
    if (section === 'modules') {
      tasks.push(
        apiJSON<{ modules: Record<string, any> }>('/api/v1/system/modules')
          .then((mod) => setModules(mod.modules || {}))
          .catch(() => {}),
      )
    }
    await Promise.all(tasks)
  }

  useEffect(() => {
    loadEnterpriseData().catch(() => {})
  }, [section, auditDays, auditSecurityOnly])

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

  async function saveUserPassword(uid: string) {
    const check = validatePasswordStrength(pwInput)
    if (!check.ok) {
      notify(check.error)
      return
    }
    try {
      await apiJSON('/api/v1/auth/password', {
        method: 'POST',
        body: JSON.stringify({ user_id: uid, new_password: pwInput }),
      })
      setPwUserId('')
      setPwInput('')
      notify('员工登录密码已安全重置，已作废其旧设备登录态并提示下次登录后改密')
      loadEnterpriseData()
    } catch (e: any) {
      notify('重置密码失败：' + (e?.message || e))
    }
  }

  async function revokeUserSessions(u: UserItem) {
    try {
      const res = await apiJSON<{ ok: boolean; token_version?: number; message?: string }>(
        `/api/v1/users/${u.id}/revoke-sessions`,
        { method: 'POST' },
      )
      notify(`已强制踢下线 ${u.display_name}（令牌版本升级至 v${res.token_version ?? 2}，需重新登录）`)
      loadEnterpriseData()
    } catch (e: any) {
      notify('强制踢下线失败：' + (e?.message || e))
    }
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

  async function removeIMBinding(userId: string, bindId: string) {
    await apiJSON(`/api/v1/users/${userId}/im-bindings/${bindId}`, { method: 'DELETE' })
    notify('已解除该 IM 账号绑定')
    loadEnterpriseData()
  }

  async function createDepartment() {
    if (!newDeptName.trim()) return
    try {
      await apiJSON('/api/v1/departments', {
        method: 'POST',
        body: JSON.stringify({ name: newDeptName.trim(), parent_id: 'dept-root' }),
      })
      setNewDeptName('')
      setShowAddDept(false)
      notify('企业部门已创建')
      onReloadGlobal()
    } catch (e: any) {
      notify('创建部门失败：' + (e?.message || e))
    }
  }

  async function deleteDepartment(d: DepartmentItem) {
    if (!confirm(`确定删除部门「${d.name}」？`)) return
    try {
      await apiJSON(`/api/v1/departments/${d.id}`, { method: 'DELETE' })
      notify(`已删除部门「${d.name}」`)
      onReloadGlobal()
    } catch (e: any) {
      notify(e?.message || '删除部门失败')
    }
  }

  async function createUser() {
    if (!nuUsername.trim() || !nuDisplay.trim()) {
      notify('请填写用户名和员工姓名')
      return
    }
    const pwCheck = validatePasswordStrength(nuPassword.trim())
    if (!pwCheck.ok) {
      notify('初始登录密码不符合规范：' + pwCheck.error)
      return
    }
    try {
      await apiJSON('/api/v1/users', {
        method: 'POST',
        body: JSON.stringify({
          username: nuUsername.trim(),
          display_name: nuDisplay.trim(),
          email: nuEmail.trim(),
          department_id: nuDept || 'dept-root',
          role: nuRole,
          monthly_budget_usd: creditsToUsd(nuBudget),
          password: nuPassword.trim(),
        }),
      })
      setShowAddUser(false)
      setNuUsername('')
      setNuDisplay('')
      setNuEmail('')
      setNuPassword('')
      setNuRole('member')
      setNuBudget(30000)
      notify('新员工账号已创建并生效')
      loadEnterpriseData()
      onReloadGlobal()
    } catch (e: any) {
      notify('创建员工失败：' + (e?.message || e))
    }
  }

  async function saveEditUser(uid: string) {
    try {
      await apiJSON(`/api/v1/users/${uid}`, {
        method: 'PATCH',
        body: JSON.stringify({
          department_id: editDeptId,
          role: editRole,
          monthly_budget_usd: creditsToUsd(editBudget),
        }),
      })
      setEditUserId('')
      notify('员工部门、角色与月度积分额度已更新')
      loadEnterpriseData()
      onReloadGlobal()
    } catch (e: any) {
      notify('更新失败：' + (e?.message || e))
    }
  }

  async function deleteUser(u: UserItem) {
    if (!confirm(`确认彻底删除员工「${u.display_name} (${u.username})」？`)) return
    try {
      await apiJSON(`/api/v1/users/${u.id}`, { method: 'DELETE' })
      notify(`已删除员工「${u.display_name}」`)
      loadEnterpriseData()
      onReloadGlobal()
    } catch (e: any) {
      notify(e?.message || '删除员工失败')
    }
  }

  function downloadRosterTemplate() {
    const sample =
      '\uFEFF用户名,姓名,邮箱,部门,角色,月度预算,飞书ID,钉钉ID,企微ID\r\n' +
      'chenming,陈明,chenming@company.cn,研发中心,dept_admin,80,ou_feishu_chen,dt_chen,\r\n' +
      'linlin,林琳,linlin@company.cn,市场增长部,member,30,,,wc_linlin\r\n'
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'corpdock-roster-template.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  async function submitRosterCSV() {
    if (!csvText.trim()) return
    setCsvImporting(true)
    setCsvResult(null)
    try {
      const res = await apiJSON<any>('/api/v1/users/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csv: csvText }),
      })
      setCsvResult(res)
      notify(`花名册导入完成：新增 ${res.created} 人 · 更新 ${res.updated} 人 · 自动建部门 ${res.departments_created} 个`)
      loadEnterpriseData()
      onReloadGlobal()
    } catch (e: any) {
      notify('批量导入失败：' + (e?.message || e))
    } finally {
      setCsvImporting(false)
    }
  }

  async function saveChannel(ch: ChannelConfigItem) {
    const secretVal = (channelSecrets[ch.platform] || '').trim()
    const outURLVal = (channelOutboundURLs[ch.platform] || '').trim()
    const outSignVal = (channelOutboundSigns[ch.platform] || '').trim()
    await apiJSON(`/api/v1/channels/${ch.platform}`, {
      method: 'PUT',
      body: JSON.stringify({
        app_id: ch.app_id,
        app_secret: secretVal,
        outbound_webhook_url: outURLVal,
        outbound_sign_secret: outSignVal,
        default_agent_id: ch.default_agent_id || '',
        version_policy: ch.version_policy || 'follow_latest',
        pinned_version: ch.pinned_version || '',
        enabled: ch.enabled,
      }),
    })
    if (secretVal) {
      setChannelSecrets((p) => ({ ...p, [ch.platform]: '' }))
    }
    if (outURLVal) {
      setChannelOutboundURLs((p) => ({ ...p, [ch.platform]: '' }))
    }
    if (outSignVal) {
      setChannelOutboundSigns((p) => ({ ...p, [ch.platform]: '' }))
    }
    notify(`${ch.name} 通道与群推送配置已加密保存`)
    onReloadGlobal()
    loadEnterpriseData()
  }

  async function sendChannelTestCard(ch: ChannelConfigItem) {
    setChannelSending(ch.platform)
    try {
      const res = await apiJSON<{ ok: boolean; latency_ms: number; message: string }>(
        `/api/v1/channels/${ch.platform}/send-test`,
        {
          method: 'POST',
          body: JSON.stringify({
            outbound_webhook_url: (channelOutboundURLs[ch.platform] || '').trim(),
            outbound_sign_secret: (channelOutboundSigns[ch.platform] || '').trim(),
          }),
        },
      )
      setChannelTestRes((p) => ({ ...p, [ch.platform]: res }))
      notify(res.message)
      loadEnterpriseData().catch(() => {})
    } catch (e: any) {
      setChannelTestRes((p) => ({ ...p, [ch.platform]: { ok: false, message: e?.message || '群卡片推送失败' } }))
    } finally {
      setChannelSending('')
    }
  }

  async function testChannelConnection(ch: ChannelConfigItem) {
    setChannelTesting(ch.platform)
    try {
      const res = await apiJSON<{ ok: boolean; configured: boolean; latency_ms: number; message: string }>(
        `/api/v1/channels/${ch.platform}/test-connection`,
        {
          method: 'POST',
          body: JSON.stringify({
            app_id: ch.app_id,
            app_secret: channelSecrets[ch.platform] || '',
          }),
        },
      )
      setChannelTestRes((p) => ({ ...p, [ch.platform]: res }))
      notify(res.message)
      loadEnterpriseData().catch(() => {})
    } catch (e: any) {
      setChannelTestRes((p) => ({ ...p, [ch.platform]: { ok: false, configured: false, message: e?.message || '连通测试失败' } }))
    } finally {
      setChannelTesting('')
    }
  }

  async function runIMSimulation(opts?: {
    platform?: 'feishu' | 'dingtalk' | 'wecom'
    extId?: string
    text?: string
    testApproval?: boolean
    realAgent?: boolean
  }) {
    const plat = opts?.platform || simPlat
    const ext = opts?.extId !== undefined ? opts.extId : simExtId
    const txt = opts?.text !== undefined ? opts.text : simText
    setSimBusy(true)
    setCardDecisionMsg('')
    try {
      const res = await apiJSON<any>(`/api/v1/channels/${plat}/simulate`, {
        method: 'POST',
        body: JSON.stringify({
          external_user_id: ext.trim(),
          text: txt.trim(),
          run_real_agent: opts?.realAgent !== undefined ? opts.realAgent : simRealAgent,
          test_approval_card: !!opts?.testApproval,
        }),
      })
      setSimResult(res)
      loadEnterpriseData().catch(() => {})
    } catch (e: any) {
      notify('联调失败：' + (e?.message || e))
    } finally {
      setSimBusy(false)
    }
  }

  async function decideSimulatedIMCard(plat: string, approvalId: string, approved: boolean) {
    try {
      const res = await apiJSON<any>(`/api/v1/channels/${plat}/card-callback`, {
        method: 'POST',
        body: JSON.stringify({ approval_id: approvalId, approved }),
      })
      setCardDecisionMsg(res.message || (approved ? '已批准执行' : '已拒绝拦截'))
      loadEnterpriseData().catch(() => {})
    } catch (e: any) {
      setCardDecisionMsg('回调处理失败：' + (e?.message || e))
    }
  }

  const headerMap: Record<EnterpriseSection, { title: string; subtitle: string }> = {
    models: {
      title: '模型管理',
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
              id="ent-model-name"
              name="model_name"
              aria-label="模型名称"
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="名称（如：DeepSeek V4 Flash）"
              className="h-9 rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
            />
            <input
              id="ent-model-base-url"
              name="model_base_url"
              aria-label="模型 Base URL"
              value={mBase}
              onChange={(e) => setMBase(e.target.value)}
              placeholder="Base URL"
              className="h-9 rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs text-[#1D2129]"
            />
            <input
              id="ent-model-id"
              name="model_id"
              aria-label="Model ID"
              value={mModelId}
              onChange={(e) => setMModelId(e.target.value)}
              placeholder="Model ID"
              className="h-9 rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs text-[#1D2129]"
            />
            <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
              <input type="text" name="hidden_username" autoComplete="username" value={mModelId || 'model'} readOnly hidden aria-hidden="true" tabIndex={-1} />
              <input
                id="ent-model-api-key"
                name="model_api_key"
                aria-label="模型 API Key"
                type="password"
                autoComplete="new-password"
                value={mKey}
                onChange={(e) => setMKey(e.target.value)}
                placeholder="API Key (AES加密)"
                className="h-9 rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
              />
            </form>
            <input
              id="ent-model-in-price"
              name="input_price_per_1m"
              aria-label="输入单价 ($ / 1M tokens)"
              type="number"
              step="0.01"
              value={mInPrice}
              onChange={(e) => setMInPrice(e.target.value)}
              placeholder="输入 $/1M"
              title="输入单价 ($ / 1M tokens)"
              className="h-9 rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs text-[#1D2129]"
            />
            <input
              id="ent-model-out-price"
              name="output_price_per_1m"
              aria-label="输出单价 ($ / 1M tokens)"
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
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56]"
            >
              <Plus className="h-3.5 w-3.5" />
              添加模型
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {models.map((m) => (
              <div
                key={m.id}
                className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-white p-5 transition hover:border-[#0D9468]/40"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                      <Cpu className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-[#1D2129]">
                        {m.name}
                        {m.is_default && (
                          <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                            默认
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-[#86909C]">{m.model_id}</div>
                    </div>
                  </div>
                  <button
                    onClick={() => testModel(m.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <Zap className="h-3.5 w-3.5 text-amber-500" />
                    连通测试
                  </button>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-[#F7F8FA] px-3 py-1.5 font-mono text-[11px] text-[#4E5969]">
                  <span className="truncate">{m.base_url}</span>
                  <span className="ml-2 shrink-0 text-[#0B7A56]">
                    ${(m.input_price_per_1m ?? 0.28).toFixed(2)} / ${(m.output_price_per_1m ?? 0.42).toFixed(2)} per 1M
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className={m.has_api_key ? 'font-medium text-emerald-700' : 'text-amber-600'}>
                    {m.has_api_key
                      ? `API Key 已加密托管 (${m.masked_api_key})`
                      : '尚未填入 API Key（当前自动走本地沙箱演示模式）'}
                  </span>
                  {testResult[m.id] && <span className="font-medium text-[#0B7A56]">{testResult[m.id]}</span>}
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
                desc: '默认内置 PostgreSQL 17 语义向量与中文关键词混合检索（部门权限硬隔离），支持按需一键热切外部检索引擎。',
              },
              {
                key: 'doc_parser',
                title: '4. DocParser（文档解析引擎）',
                desc: '内置多格式文档解析服务，支持 PDF/Word/Excel/PPT/图片识别，可按需接入其他解析引擎。',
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
                    <Layers className="h-4 w-4 text-[#0B7A56]" />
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
                            ? 'bg-[#0D9468] text-white shadow-xs'
                            : 'border border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969] hover:border-[#0D9468]/50 hover:text-[#1D2129]'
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-5 py-2.5 text-xs font-medium text-white shadow-xs hover:bg-[#0B7A56]"
          >
            <Save className="h-4 w-4" />
            保存模块空间热插拔配置
          </button>
        </div>
      )}

      {/* ==================== CHANNELS (Spacious Master-Detail Studio) ==================== */}
      {section === 'channels' && (() => {
        const selectedPlat =
          channels.find((c) => c.platform === activeChannelPlat)?.platform ||
          channels[0]?.platform ||
          'feishu'
        const activeIdx = Math.max(
          0,
          channels.findIndex((c) => c.platform === selectedPlat),
        )
        const ch = channels[activeIdx]
        return (
        <div className="space-y-5">
          {/* Top Action Strip + Collapsible 3-Min Setup Guide */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.07] bg-[#F8FAFC] px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#18181B]">三端办公群融合接入</span>
              <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56]">
                飞书 / 钉钉免公网 IP
              </span>
              <span className="hidden text-[11px] text-[#71717A] md:inline">
                点击下方任意平台卡片即可展开清爽双栏配置，无需在窄列里翻找
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowImGuide((v) => !v)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-3 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                {showImGuide ? '收起接入指引' : '查看 3 分钟接入指引'}
              </button>
              <button
                type="button"
                disabled={triHealthBusy}
                onClick={async () => {
                  setTriHealthBusy(true)
                  try {
                    const res = await apiJSON<any>('/api/v1/channels/health-check', { method: 'POST' })
                    setTriHealthRes(res)
                    notify(`三端 IM 巡检完成：${res.ready_count}/${res.total_count} 端已就绪`)
                  } catch (e: any) {
                    notify('三端巡检失败：' + (e?.message || '请稍后重试'))
                  } finally {
                    setTriHealthBusy(false)
                  }
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {triHealthBusy ? '巡检中...' : '一键巡检三端状态'}
              </button>
            </div>
          </div>

          {showImGuide && (
            <div className="grid gap-3 rounded-2xl border border-[#C5E6D8] bg-[#F6FBF9] p-4 text-[11.5px] text-[#3F3F46] md:grid-cols-3">
              <div className="rounded-xl border border-black/[0.06] bg-white p-3.5">
                <div className="flex items-center gap-2 font-semibold text-[#18181B]">
                  <BrandIcon brand="feishu" size={16} />
                  1. 飞书自建应用
                </div>
                <p className="mt-1.5 leading-relaxed text-[#71717A]">
                  飞书开放平台创建企业自建应用 → 开启机器人能力 → 事件订阅选「使用长连接接收事件」→ 填入 App ID / Secret。
                </p>
              </div>
              <div className="rounded-xl border border-black/[0.06] bg-white p-3.5">
                <div className="flex items-center gap-2 font-semibold text-[#18181B]">
                  <BrandIcon brand="dingtalk" size={16} />
                  2. 钉钉企业应用
                </div>
                <p className="mt-1.5 leading-relaxed text-[#71717A]">
                  钉钉开放平台新建内部应用 → 消息接收模式选「Stream 模式」→ 复制 Client ID / Secret 填入即可免公网接入。
                </p>
              </div>
              <div className="rounded-xl border border-black/[0.06] bg-white p-3.5">
                <div className="flex items-center gap-2 font-semibold text-[#18181B]">
                  <BrandIcon brand="wecom" size={16} />
                  3. 企业微信机器人
                </div>
                <p className="mt-1.5 leading-relaxed text-[#71717A]">
                  企微管理后台新建自建应用或群机器人 → 粘贴 Webhook 地址做主动推送与审批卡片，或在下方绑定回调接收群聊提问。
                </p>
              </div>
            </div>
          )}

          {triHealthRes && (
            <div className="grid gap-3 rounded-2xl border border-[#C5E6D8] bg-white p-4 md:grid-cols-3">
              {triHealthRes.items.map((it) => (
                <div key={it.platform} className="flex items-start gap-2.5 rounded-xl bg-[#FAFAFB] p-3 text-[11px]">
                  <BrandIcon brand={detectChannelBrand(it.platform)} size={18} withBadge />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[#18181B]">{it.label}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          it.status === 'ready'
                            ? 'bg-emerald-50 text-emerald-700'
                            : it.status === 'partial'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-[#F2F3F5] text-[#4E5969]'
                        }`}
                      >
                        {it.status === 'ready' ? '已就绪' : it.status === 'partial' ? '部分配置' : '待接入'}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[#71717A]">
                      已绑定 {it.bound_users} 人 · {it.missing_items.length > 0 ? it.missing_items.slice(0, 2).join(' / ') : '核心参数齐全'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 3 Clean Platform Selector Cards with Real Brand Icons */}
          <div className="grid gap-3 md:grid-cols-3">
            {channels.map((item) => {
              const isSelected = item.platform === selectedPlat
              const info = bridgePlatforms.find((b) => b.platform === item.platform)
              const lcState = info?.longconn?.state || 'stopped'
              const isConnected = lcState === 'connected'
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveChannelPlat(item.platform)}
                  className={`flex items-start justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-[#0D9468] bg-[#F6FBF9] ring-2 ring-[#0D9468]/15'
                      : 'border-black/[0.08] bg-white hover:border-black/[0.18]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <BrandIcon brand={detectChannelBrand(item.platform)} size={22} withBadge />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-[#18181B]">{item.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#71717A]">
                        <span>绑定 {info?.bound_count ?? 0} 人</span>
                        <span>·</span>
                        <span>会话 {info?.session_count ?? 0} 次</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                        isConnected
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.enabled
                            ? 'bg-[#EEF7F3] text-[#0B7A56]'
                            : 'bg-[#F2F3F5] text-[#64748B]'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isConnected ? 'bg-emerald-500' : item.enabled ? 'bg-[#0D9468]' : 'bg-[#A1A1AA]'
                        }`}
                      />
                      {isConnected ? '长连接在线' : item.enabled ? '已启用' : '未启用'}
                    </span>
                    <span className="text-[10px] text-[#8E95A2]">
                      {item.platform === 'wecom' ? '智能机器人' : '免公网长连接'}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Spacious 2-Column Single-Platform Configuration Studio */}
          {ch && (
            <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-[0_1px_3px_rgba(16,24,40,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F1F3] bg-[#FAFAFB] px-6 py-4">
                <div className="flex items-center gap-3">
                  <BrandIcon brand={detectChannelBrand(ch.platform)} size={22} withBadge />
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-[#18181B]">{ch.name} 接入配置</h3>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#52525B] border border-black/[0.06]">
                        {ch.platform === 'wecom' ? 'Webhook / 回调模式' : '免公网 IP 长连接'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#71717A]">
                      员工直接在 {ch.name} 群聊或私聊 @助手 即可查知识库、跑表格并审批高危动作。
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 text-xs">
                  <span className="font-medium text-[#52525B]">启用该渠道</span>
                  <Switch
                    id={`ch-${ch.platform}-enabled`}
                    ariaLabel={`启用 ${ch.name} 渠道接入`}
                    checked={ch.enabled}
                    onChange={(nextVal) => {
                      const next = [...channels]
                      next[activeIdx] = { ...ch, enabled: nextVal }
                      setChannels(next)
                    }}
                  />
                </div>
              </div>

              <div className="grid gap-6 p-6 text-xs lg:grid-cols-2">
                {/* Left Column: Core App Credentials & Agent Routing */}
                <div className="space-y-4">
                  <div className="text-xs font-semibold text-[#18181B]">一、应用凭证与默认智能体</div>
                  <div>
                    <label htmlFor={`ch-${ch.platform}-app-id`} className="mb-1.5 block font-medium text-[#4E5969]">
                      App ID / Bot ID
                    </label>
                    <input
                      id={`ch-${ch.platform}-app-id`}
                      name={`ch_${ch.platform}_app_id`}
                      value={ch.app_id}
                      onChange={(e) => {
                        const next = [...channels]
                        next[activeIdx] = { ...ch, app_id: e.target.value }
                        setChannels(next)
                      }}
                      placeholder="cli_a1b2c3... / dingxxxx"
                      className="h-9 w-full rounded-lg border border-black/[0.11] px-3 font-mono text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor={`ch-${ch.platform}-secret`} className="mb-1.5 block font-medium text-[#4E5969]">
                      应用密钥 / 验签密钥（AES-256 加密托管）
                    </label>
                    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                      <input type="text" name="hidden_username" autoComplete="username" value={ch.platform} readOnly hidden aria-hidden="true" tabIndex={-1} />
                      <input
                        id={`ch-${ch.platform}-secret`}
                        name={`ch_${ch.platform}_secret`}
                        type="password"
                        autoComplete="new-password"
                        value={channelSecrets[ch.platform] || ''}
                        onChange={(e) => setChannelSecrets((p) => ({ ...p, [ch.platform]: e.target.value }))}
                        placeholder={ch.has_secret ? `已加密托管 (${ch.masked_secret || '••••'})，留空不修改` : '填入平台 App Secret 或签名密钥'}
                        className="h-9 w-full rounded-lg border border-black/[0.11] px-3 font-mono text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                      />
                    </form>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`ch-${ch.platform}-default-agent`} className="mb-1.5 block font-medium text-[#4E5969]">
                        默认响应智能体
                      </label>
                      <SearchableSelect
                        id={`ch-${ch.platform}-default-agent`}
                        ariaLabel="默认响应智能体"
                        allowClear
                        clearLabel="通用企业智能体 (默认全工具)"
                        placeholder="通用企业智能体 (默认全工具)"
                        searchPlaceholder="搜索智能体..."
                        value={ch.default_agent_id || ''}
                        onChange={(val) => {
                          const next = [...channels]
                          next[activeIdx] = { ...ch, default_agent_id: val }
                          setChannels(next)
                        }}
                        options={agents.map((a) => ({
                          value: a.id,
                          label: a.name,
                          sublabel: a.slug,
                        }))}
                      />
                    </div>
                    <div>
                      <div className="mb-1.5 block font-medium text-[#4E5969]">
                        版本路由策略
                      </div>
                      <SearchableSelect
                        id={`ch-${ch.platform}-version-policy`}
                        ariaLabel="版本路由策略"
                        searchable={false}
                        value={ch.version_policy || 'follow_latest'}
                        onChange={(val) => {
                          const next = [...channels]
                          next[activeIdx] = { ...ch, version_policy: val }
                          setChannels(next)
                        }}
                        options={[
                          { value: 'follow_latest', label: '跟随最新正式版' },
                          { value: 'pinned', label: '锁定固定版本' },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                {/* Right Column: Group Push Webhook + Long Connection + Telemetry */}
                <div className="space-y-4">
                  <div className="text-xs font-semibold text-[#18181B]">二、群机器人推送与实时运行态</div>
                  <div>
                    <label htmlFor={`ch-${ch.platform}-outbound-url`} className="mb-1.5 block font-medium text-[#4E5969]">
                      群机器人主动推送 Webhook（自动化日报 / 审批与告警卡片）
                    </label>
                    <input
                      id={`ch-${ch.platform}-outbound-url`}
                      name={`ch_${ch.platform}_outbound_url`}
                      type="text"
                      autoComplete="off"
                      value={channelOutboundURLs[ch.platform] || ''}
                      onChange={(e) => setChannelOutboundURLs((p) => ({ ...p, [ch.platform]: e.target.value }))}
                      placeholder={
                        ch.has_outbound_webhook
                          ? `已加密托管 (${ch.masked_outbound_webhook || 'https://...'})，留空不修改`
                          : ch.platform === 'feishu'
                            ? 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
                            : ch.platform === 'dingtalk'
                              ? 'https://oapi.dingtalk.com/robot/send?access_token=...'
                              : 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'
                      }
                      className="h-9 w-full rounded-lg border border-black/[0.11] px-3 font-mono text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                    />
                  </div>
                  {ch.platform !== 'wecom' && (
                    <div>
                      <label htmlFor={`ch-${ch.platform}-outbound-sign`} className="mb-1.5 block font-medium text-[#4E5969]">
                        群机器人加签密钥 Sign Secret（可选 · HMAC-SHA256）
                      </label>
                      <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                        <input type="text" name="hidden_username" autoComplete="username" value={`${ch.platform}-sign`} readOnly hidden aria-hidden="true" tabIndex={-1} />
                        <input
                          id={`ch-${ch.platform}-outbound-sign`}
                          name={`ch_${ch.platform}_outbound_sign`}
                          type="password"
                          autoComplete="new-password"
                          value={channelOutboundSigns[ch.platform] || ''}
                          onChange={(e) => setChannelOutboundSigns((p) => ({ ...p, [ch.platform]: e.target.value }))}
                          placeholder={ch.has_outbound_sign ? '已加密托管签名密钥，留空不修改' : '若群机器人开启加签安全设置，填入密钥'}
                          className="h-9 w-full rounded-lg border border-black/[0.11] px-3 font-mono text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                        />
                      </form>
                    </div>
                  )}

                  {/* Callback URL & LongConn Live Panel */}
                  <div className="space-y-2.5 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-[#71717A]">
                      <span>回调地址（Webhook Endpoint）</span>
                      <button
                        type="button"
                        onClick={() => {
                          const u = `${window.location.origin}/api/v1/channels/${ch.platform}/webhook`
                          navigator.clipboard?.writeText(u)
                          notify(`已复制 ${ch.name} Webhook 回调地址`)
                        }}
                        className="inline-flex items-center gap-1 font-medium text-[#0B7A56] hover:underline"
                      >
                        <Copy className="h-3 w-3" />
                        复制地址
                      </button>
                    </div>
                    <div className="truncate rounded-lg border border-black/[0.06] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#3F3F46]">
                      /api/v1/channels/{ch.platform}/webhook
                    </div>

                    {(ch.platform === 'feishu' || ch.platform === 'dingtalk') && (() => {
                      const info = bridgePlatforms.find((p) => p.platform === ch.platform)
                      const lc = info?.longconn
                      const state = lc?.state || 'stopped'
                      const runningLC = state === 'connected' || state === 'connecting' || state === 'backoff'
                      const stateLabel =
                        state === 'connected'
                          ? '长连接已建立'
                          : state === 'connecting'
                            ? '正在握手...'
                            : state === 'backoff'
                              ? `断线重试中 (${lc?.reconnect_count || 0})`
                              : state === 'error'
                                ? '凭证异常'
                                : '长连接未启动'
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/[0.06] bg-white px-3 py-2 text-[11px]">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                state === 'connected'
                                  ? 'bg-emerald-500'
                                  : state === 'error'
                                    ? 'bg-rose-500'
                                    : runningLC
                                      ? 'animate-pulse bg-amber-500'
                                      : 'bg-[#A1A1AA]'
                              }`}
                            />
                            <span className="font-medium text-[#18181B]">{stateLabel}</span>
                            {lc?.endpoint_host && (
                              <span className="font-mono text-[10px] text-[#0B7A56]">{lc.endpoint_host}</span>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={longConnBusy === ch.platform}
                            onClick={async () => {
                              setLongConnBusy(ch.platform)
                              try {
                                if (runningLC) {
                                  await apiJSON(`/api/v1/channels/${ch.platform}/longconn/stop`, { method: 'POST' })
                                  notify(`${ch.name} 免公网长连接已停止`)
                                } else {
                                  await apiJSON(`/api/v1/channels/${ch.platform}/longconn/start`, {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      app_id: ch.app_id,
                                      app_secret: (channelSecrets[ch.platform] || '').trim(),
                                    }),
                                  })
                                  notify(`${ch.name} 免公网长连接已启动，正在与官方网关握手`)
                                }
                                loadEnterpriseData()
                              } catch (e: any) {
                                notify(`${ch.name} 长连接操作失败：` + (e?.message || e))
                              } finally {
                                setLongConnBusy('')
                              }
                            }}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                              runningLC
                                ? 'border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100'
                                : 'border-[#C5E6D8] bg-[#F6FBF9] text-[#0B7A56] hover:bg-[#EEF7F3]'
                            }`}
                          >
                            {longConnBusy === ch.platform ? '处理中...' : runningLC ? '停止长连接' : '启动长连接'}
                          </button>
                        </div>
                      )
                    })()}
                  </div>

                  {channelTestRes[ch.platform] && (
                    <div
                      className={`rounded-xl border px-3 py-2 text-[11.5px] leading-snug ${
                        channelTestRes[ch.platform].ok
                          ? 'border-[#C5E6D8] bg-[#EEF7F3] text-[#0B7A56]'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}
                    >
                      {channelTestRes[ch.platform].message}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F1F3] bg-[#FAFAFB] px-6 py-3.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={channelTesting === ch.platform}
                    onClick={() => testChannelConnection(ch)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3.5 text-xs font-medium text-[#0B7A56] transition hover:bg-[#EEF7F3] disabled:opacity-50"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    {channelTesting === ch.platform ? '检测中...' : '连通真测'}
                  </button>
                  <button
                    type="button"
                    disabled={channelSending === ch.platform}
                    onClick={() => sendChannelTestCard(ch)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3.5 text-xs font-medium text-[#18181B] transition hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {channelSending === ch.platform ? '推送中...' : '推送测试卡片'}
                  </button>
                </div>
                <button
                  onClick={() => saveChannel(ch)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-5 text-xs font-medium text-white shadow-2xs hover:bg-[#0B7A56]"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存 {ch.name} 配置
                </button>
              </div>
            </div>
          )}

          {/* Tri-IM Live Fusion Simulator & Interactive Approval Card Debugger (v0.1.6) */}
          <div className="space-y-4 rounded-xl border border-[#C5E6D8] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                  <Zap className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#1D2129]">
                    三端 IM 融合实时联调台（飞书 · 钉钉 · 企业微信）
                  </h2>
                  <p className="text-[11px] text-[#86909C]">
                    无需先配外网域名，直接实测三端账号映射、离职秒停拦截、部门 SQL 知识库隔离、原生卡片渲染与高危 MCP 审批回调。
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-[#EAECEF] bg-[#F7F8FA] p-0.5 text-xs">
                {(
                  [
                    { id: 'feishu', label: '飞书 Feishu', defId: 'ou_demo_leo_feishu' },
                    { id: 'dingtalk', label: '钉钉 DingTalk', defId: 'staff_demo_leo_dt' },
                    { id: 'wecom', label: '企业微信 WeCom', defId: 'wo_demo_leo_wecom' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSimPlat(p.id)
                      const firstBind = bridgePlatforms.find((b) => b.platform === p.id)?.bindings?.[0]?.external_user_id
                      setSimExtId(firstBind || p.defId)
                      setSimResult(null)
                      setCardDecisionMsg('')
                    }}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      simPlat === p.id ? 'bg-[#0D9468] text-white' : 'text-[#4E5969] hover:text-[#1D2129]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <label htmlFor="im-sim-ext-id" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                  发送人外部账号 ID（可从已绑定列表选或手输测拦截）
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="im-sim-ext-id"
                    name="sim_ext_id"
                    value={simExtId}
                    onChange={(e) => setSimExtId(e.target.value)}
                    placeholder="ou_demo_leo_feishu"
                    className="h-8 flex-1 rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs text-[#1D2129]"
                  />
                  <select
                    id="im-sim-quick-pick"
                    name="sim_quick_pick"
                    aria-label="快捷选择已绑定外部账号"
                    value=""
                    onChange={(e) => e.target.value && setSimExtId(e.target.value)}
                    className="h-8 w-24 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-1.5 text-[11px] text-[#4E5969]"
                  >
                    <option value="">快捷选人</option>
                    {(bridgePlatforms.find((b) => b.platform === simPlat)?.bindings || []).map((b: any) => (
                      <option key={b.id} value={b.external_user_id}>
                        {b.display_name} ({b.status === 'disabled' ? '已停权' : b.department_name})
                      </option>
                    ))}
                    <option value="ext_unknown_guest_999">未绑定外部访客</option>
                  </select>
                </div>
              </div>
              <div className="md:col-span-5">
                <label htmlFor="im-sim-message" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                  模拟在 IM 群/私聊 @企坞 发送的消息
                </label>
                <input
                  id="im-sim-message"
                  name="sim_text"
                  value={simText}
                  onChange={(e) => setSimText(e.target.value)}
                  placeholder="输入员工在飞书/钉钉/企微里问的问题..."
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 text-xs text-[#1D2129]"
                />
              </div>
              <div className="flex items-end gap-2 md:col-span-3">
                <button
                  type="button"
                  disabled={simBusy}
                  onClick={() => runIMSimulation()}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  <Zap className="h-3.5 w-3.5" />
                  {simBusy ? '实弹执行中...' : '发送 IM 消息'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[#86909C]">一键场景：</span>
                <button
                  type="button"
                  disabled={simBusy}
                  onClick={() => {
                    setSimText('查询公司 2026 年北京出差住宿上限和餐补标准')
                    runIMSimulation({ text: '查询公司 2026 年北京出差住宿上限和餐补标准', realAgent: true })
                  }}
                  className="rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                >
                  实弹查差旅制度 (Eino+RAG)
                </button>
                <button
                  type="button"
                  disabled={simBusy}
                  onClick={() =>
                    runIMSimulation({
                      text: '申请将大客户 SKU-2026-PRO 折扣由 9.5 折调整为 8.8 折',
                      testApproval: true,
                    })
                  }
                  className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800 hover:bg-amber-100"
                >
                  模拟发送审批卡片
                </button>
                <button
                  type="button"
                  disabled={simBusy}
                  onClick={() => {
                    setSimExtId('ext_unknown_guest_999')
                    runIMSimulation({ extId: 'ext_unknown_guest_999', text: '查询公司财务机密', realAgent: false })
                  }}
                  className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-700 hover:bg-rose-100"
                >
                  测未绑定账号拦截
                </button>
              </div>
              <label htmlFor="im-sim-real-agent" className="inline-flex cursor-pointer items-center gap-1.5 text-[#4E5969]">
                <input
                  id="im-sim-real-agent"
                  name="sim_real_agent"
                  type="checkbox"
                  checked={simRealAgent}
                  onChange={(e) => setSimRealAgent(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#0D9468]"
                />
                真实调用 Eino 大模型与知识库（关闭则极速干跑）
              </label>
            </div>

            {simResult && (
              <div className="space-y-3 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        simResult.blocked
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-[#EEF7F3] text-[#0B7A56]'
                      }`}
                    >
                      {simResult.blocked ? `安全拦截 (${simResult.block_reason})` : '身份校验与桥接通过'}
                    </span>
                    {simResult.resolved_user?.found && (
                      <span className="text-[#4E5969]">
                        <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px]">
                          {simResult.resolved_user.external_user_id}
                        </code>{' '}
                        → <strong>{simResult.resolved_user.display_name}</strong>（{simResult.resolved_user.department_name}）
                      </span>
                    )}
                    {simResult.session_id && (
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#86909C]">
                        {simResult.session_id}
                      </span>
                    )}
                  </div>
                  {Array.isArray(simResult.tools_used) && simResult.tools_used.length > 0 && (
                    <span className="text-[11px] text-[#0B7A56]">
                      调用工具：{simResult.tools_used.join(' · ')}
                    </span>
                  )}
                </div>

                {/* Native Card Visual Preview */}
                <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xs">
                  <div
                    className={`flex items-center justify-between px-4 py-2 text-xs font-semibold text-white ${
                      simResult.blocked
                        ? 'bg-rose-600'
                        : simResult.approval_card
                          ? 'bg-amber-600'
                          : 'bg-[#0D9468]'
                    }`}
                  >
                    <span>
                      {simResult.approval_card
                        ? `🛡️ ${simResult.platform.toUpperCase()} 交互式审批卡片 · ${simResult.approval_card.Title}`
                        : `CorpDock · ${simResult.platform.toUpperCase()} 原生卡片预览`}
                    </span>
                    <span className="font-mono text-[10px] opacity-85">
                      {simResult.platform === 'feishu'
                        ? 'Card Schema 2.0'
                        : simResult.platform === 'dingtalk'
                          ? 'ActionCard'
                          : 'TemplateCard'}
                    </span>
                  </div>
                  <div className="space-y-2.5 p-4 text-xs leading-relaxed text-[#1D2129] whitespace-pre-wrap">
                    {simResult.approval_card ? (
                      <>
                        <div className="space-y-1 text-[#4E5969]">
                          <div>
                            <strong className="text-[#1D2129]">审批单号：</strong>
                            <code className="font-mono">{simResult.approval_id}</code>
                          </div>
                          <div>
                            <strong className="text-[#1D2129]">触发高危工具：</strong>
                            <code className="font-mono text-amber-700">{simResult.approval_card.ActionName}</code>
                          </div>
                          <div>
                            <strong className="text-[#1D2129]">申请人：</strong>
                            {simResult.approval_card.RequesterID}
                          </div>
                          <div>
                            <strong className="text-[#1D2129]">操作详情：</strong>
                            {simResult.approval_card.Description}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => decideSimulatedIMCard(simResult.platform, simResult.approval_id, true)}
                            className="rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                          >
                            批准执行（模拟 IM 卡片点击）
                          </button>
                          <button
                            type="button"
                            onClick={() => decideSimulatedIMCard(simResult.platform, simResult.approval_id, false)}
                            className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                          >
                            拒绝拦截
                          </button>
                        </div>
                        {cardDecisionMsg && (
                          <div className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-2 text-[11px] font-medium text-[#0B7A56]">
                            {cardDecisionMsg}
                          </div>
                        )}
                      </>
                    ) : (
                      <div>{simResult.reply_text}</div>
                    )}
                  </div>
                </div>

                <details className="rounded-lg border border-[#EAECEF] bg-white px-3 py-2">
                  <summary className="cursor-pointer text-[11px] font-medium text-[#4E5969]">
                    查看平台原生下发卡片 JSON Payload（可直接对接飞书 / 钉钉 / 企微开放平台）
                  </summary>
                  <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-[#1D2129] p-3 font-mono text-[11px] text-emerald-200">
                    {JSON.stringify(simResult.approval_card_payload || simResult.native_card_payload, null, 2)}
                  </pre>
                </details>
              </div>
            )}
          </div>

          {/* Tri-IM Enterprise Announcement Broadcast Console (Sprint 80) */}
          <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                  <Send className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#1D2129]">
                    企业三端办公群一键公告广播
                  </h2>
                  <p className="text-[11px] text-[#86909C]">
                    将公司制度更新、AI 新助手上线或月末额度提醒，一键同步广播到已配置的飞书、钉钉与企业微信群机器人（支持先预演再推送）。
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {[
                  {
                    label: '新制度上线',
                    title: '公司最新制度已入库，支持随时提问查条款',
                    body: '大家好！最新一版《差旅报销与考勤制度》已上传至企业知识库，现在在飞书/钉钉/企微群 @AI 或登录企坞工作台即可直接查原文出处。',
                    level: 'success' as const,
                  },
                  {
                    label: 'AI 全员启用',
                    title: '企坞 AI 办公工作台已向全员开放',
                    body: '团队 AI 助手已就绪！支持查公司制度、总结会议纪要、分析 Excel 报表并导出 Word/PDF。请使用企业账号登录体验，每位同事已分配本月专属额度。',
                    level: 'info' as const,
                  },
                  {
                    label: '月末额度提醒',
                    title: '本月 AI 额度盘点与提额通道提醒',
                    body: '温馨提示：若本月个人 AI 额度接近 80%，可在工作台「设置 → 常规」一键提交临时提额申请，管理员批准后自动生效。',
                    level: 'warning' as const,
                  },
                ].map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => {
                      setBcTitle(tpl.title)
                      setBcBody(tpl.body)
                      setBcLevel(tpl.level)
                    }}
                    className="rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] px-2.5 py-1 font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    模板：{tpl.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-[#F2F3F5] bg-[#FAFAFB] p-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="im-bc-title" className="mb-1 block font-medium text-[#4E5969]">
                    公告标题 *
                  </label>
                  <input
                    id="im-bc-title"
                    name="im_broadcast_title"
                    value={bcTitle}
                    onChange={(e) => setBcTitle(e.target.value)}
                    placeholder="如：2026 Q4 新报销制度已同步至企业 AI 知识库"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1D2129] outline-none focus:border-[#0D9468]"
                  />
                </div>
                <div>
                  <label htmlFor="im-bc-level" className="mb-1 block font-medium text-[#4E5969]">
                    卡片色标
                  </label>
                  <select
                    id="im-bc-level"
                    name="im_broadcast_level"
                    value={bcLevel}
                    onChange={(e) => setBcLevel(e.target.value as any)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                  >
                    <option value="info">普通公告（蓝）</option>
                    <option value="success">上线喜报（绿）</option>
                    <option value="warning">重要提醒（橙）</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="im-bc-body" className="mb-1 block font-medium text-[#4E5969]">
                  公告正文（支持 Markdown）*
                </label>
                <textarea
                  id="im-bc-body"
                  name="im_broadcast_body"
                  rows={3}
                  value={bcBody}
                  onChange={(e) => setBcBody(e.target.value)}
                  placeholder="输入要广播到飞书/钉钉/企微办公群的正文内容..."
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-xs text-[#1D2129] outline-none focus:border-[#0D9468]"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium text-[#4E5969]">目标群渠道：</span>
                  {[
                    { id: 'feishu', label: '飞书群' },
                    { id: 'dingtalk', label: '钉钉群' },
                    { id: 'wecom', label: '企微群' },
                  ].map((ch) => (
                    <label key={ch.id} htmlFor={`im-bc-plat-${ch.id}`} className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        id={`im-bc-plat-${ch.id}`}
                        name={`im_bc_plat_${ch.id}`}
                        type="checkbox"
                        checked={bcPlats.includes(ch.id)}
                        onChange={(e) =>
                          setBcPlats((prev) =>
                            e.target.checked ? [...prev, ch.id] : prev.filter((x) => x !== ch.id),
                          )
                        }
                        className="h-3.5 w-3.5 rounded accent-[#0D9468]"
                      />
                      <span>{ch.label}</span>
                    </label>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={bcBusy || !bcTitle.trim() || !bcBody.trim() || bcPlats.length === 0}
                    onClick={async () => {
                      setBcBusy(true)
                      try {
                        const res = await apiJSON('/api/v1/channels/broadcast', {
                          method: 'POST',
                          body: JSON.stringify({
                            title: bcTitle.trim(),
                            markdown_body: bcBody.trim(),
                            platforms: bcPlats,
                            level: bcLevel,
                            dry_run: true,
                          }),
                        })
                        setBcResult(res)
                      } catch (e: any) {
                        notify('预演失败：' + (e?.message || '请检查超管权限'))
                      } finally {
                        setBcBusy(false)
                      }
                    }}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
                  >
                    预演检查
                  </button>
                  <button
                    type="button"
                    disabled={bcBusy || !bcTitle.trim() || !bcBody.trim() || bcPlats.length === 0}
                    onClick={async () => {
                      if (!window.confirm(`确认向已选的 ${bcPlats.length} 个办公群渠道立即广播公告「${bcTitle.trim()}」？`)) return
                      setBcBusy(true)
                      try {
                        const res = await apiJSON<any>('/api/v1/channels/broadcast', {
                          method: 'POST',
                          body: JSON.stringify({
                            title: bcTitle.trim(),
                            markdown_body: bcBody.trim(),
                            platforms: bcPlats,
                            level: bcLevel,
                            dry_run: false,
                          }),
                        })
                        setBcResult(res)
                        notify(`广播完成：成功 ${res.sent_count || 0}，跳过未配置 ${res.skipped_count || 0}，失败 ${res.failed_count || 0}`)
                      } catch (e: any) {
                        notify('广播失败：' + (e?.message || '未知错误'))
                      } finally {
                        setBcBusy(false)
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3.5 py-1.5 font-medium text-white hover:bg-[#0B7A56] disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {bcBusy ? '推送中...' : '立即广播推送'}
                  </button>
                </div>
              </div>
              {bcResult && (
                <div className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] p-3 text-[11px] text-[#1D2129]">
                  {bcResult.dry_run ? (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-[#0B7A56]">
                        预演结果：{bcResult.ready_count}/{bcResult.total_count} 个渠道已配置出站 Webhook
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(bcResult.platforms || []).map((pl: any) => (
                          <span
                            key={pl.platform}
                            className={`rounded-md px-2 py-0.5 font-medium ${
                              pl.ready ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {pl.label}：{pl.ready ? '✓ 就绪' : '未配出站 Webhook'}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="font-semibold text-[#0B7A56]">
                        推送回执：成功 {bcResult.sent_count} · 未配置跳过 {bcResult.skipped_count} · 失败 {bcResult.failed_count}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(bcResult.results || []).map((r: any) => (
                          <span
                            key={r.platform}
                            className={`rounded-md px-2 py-0.5 font-medium ${
                              r.status === 'success'
                                ? 'bg-emerald-100 text-emerald-800'
                                : r.status === 'skipped'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            {r.platform}: {r.message || r.status}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Web Embed Channels */}
          <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                  <Globe className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#1D2129]">
                    网页嵌入渠道（支持接入内网门户与 OA 页面）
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
                id="embed-channel-name"
                name="embed_name"
                aria-label="网页嵌入渠道名称"
                value={embName}
                onChange={(e) => setEmbName(e.target.value)}
                placeholder="渠道名（如：官网售前助手）"
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5"
              />
              <select
                id="embed-channel-agent"
                name="embed_agent_id"
                aria-label="网页嵌入锁定智能体"
                value={embAgentId}
                onChange={(e) => setEmbAgentId(e.target.value)}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2"
              >
                <option value="">通用全能企业助手（默认）</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                id="embed-channel-title"
                name="embed_title"
                aria-label="挂件标题"
                value={embTitle}
                onChange={(e) => setEmbTitle(e.target.value)}
                placeholder="挂件标题"
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5"
              />
              <input
                id="embed-channel-welcome"
                name="embed_welcome"
                aria-label="挂件欢迎语"
                value={embWelcome}
                onChange={(e) => setEmbWelcome(e.target.value)}
                placeholder="欢迎语"
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5"
              />
              <div className="flex items-center gap-1.5">
                <input
                  id="embed-channel-color"
                  name="embed_color"
                  aria-label="挂件主题色"
                  type="color"
                  value={embColor}
                  onChange={(e) => setEmbColor(e.target.value)}
                  className="h-8 w-10 cursor-pointer rounded border border-[#E5E7EB] bg-white p-0.5"
                />
                <input
                  id="embed-channel-rate"
                  name="embed_rate_limit"
                  aria-label="每分钟限流次数"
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
                  try {
                    await apiJSON('/api/v1/embed-channels', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: embName.trim(),
                        agent_id: embAgentId || '',
                        primary_color: embColor,
                        page_title: embTitle.trim() || embName.trim(),
                        welcome_message: embWelcome.trim(),
                        rate_limit_per_min: embRate,
                      }),
                    })
                    setEmbName('')
                    notify('网页嵌入渠道已创建并生成 em_ 凭证')
                    loadEnterpriseData()
                  } catch (e: any) {
                    notify('创建嵌入渠道失败：' + (e?.message || '未知错误'))
                  }
                }}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-[#0D9468] px-3 font-medium text-white hover:bg-[#0B7A56]"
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
                          style={{ backgroundColor: ec.primary_color || '#0D9468' }}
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
                      锁定智能体：<span className="font-medium text-[#1D2129]">{ec.agent_name || ec.agent_id || '通用全能企业助手'}</span> · 凭证：
                      <code className="ml-1 rounded bg-[#F7F8FA] px-1.5 py-0.5 text-[10px] text-emerald-700">
                        {ec.publish_token}
                      </code>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <a
                        href={previewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
                      >
                        <ExternalLink className="h-3 w-3" />
                        打开独立窗口实测
                      </a>
                      <button
                        onClick={() => setCodePreviewChannel(ec)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1 text-[11px] font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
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
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2 py-1 text-[11px] text-[#4E5969] hover:text-[#0B7A56]"
                      >
                        <RotateCw className="h-3 w-3" />
                        轮换 Token
                      </button>
                      <button
                        type="button"
                        aria-label={`删除嵌入渠道 ${ec.name}`}
                        title={`删除嵌入渠道 ${ec.name}`}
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
              <div className="rounded-xl border border-[#0D9468]/30 bg-[#111827] p-4 text-xs text-slate-200">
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
                      className="inline-flex items-center gap-1 rounded bg-[#0D9468] px-2.5 py-1 text-[11px] text-white"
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
        )
      })()}

      {/* ==================== ORG & 3-IM ==================== */}
      {section === 'org' && (
        <div className="space-y-4">
          {/* Department Hierarchy & Budget Watermark Summary Cards */}
          {departments.length > 0 && (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {departments.map((d) => {
                const members = users.filter((u) => u.department_id === d.id)
                const activeCnt = members.filter((u) => u.status === 'active').length
                const totalBudget = members.reduce((acc, u) => acc + (u.monthly_budget_usd || 0), 0)
                const usedBudget = members.reduce((acc, u) => acc + (u.used_budget_usd || 0), 0)
                const usedPct = totalBudget > 0 ? Math.min(100, Math.round((usedBudget / totalBudget) * 100)) : 0
                const isSelected = orgDeptFilter === d.id
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setOrgDeptFilter(isSelected ? '' : d.id)}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      isSelected
                        ? 'border-[#0D9468] bg-[#F6FBF9] ring-1 ring-[#0D9468]/30'
                        : 'border-[#E5E7EB] bg-white hover:border-[#C5E6D8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[#1D2129]">{d.name}</span>
                      <span className="shrink-0 rounded-full bg-[#F2F3F5] px-2 py-0.5 text-[10px] font-medium text-[#4E5969]">
                        {activeCnt}/{members.length} 人
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[#86909C]">
                      <span className="whitespace-nowrap">月度积分水位</span>
                      <span className="shrink-0 font-mono font-semibold text-[#0B7A56]">{usedPct}%</span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-[#1D2129]">
                      {formatCredits(usdToCredits(usedBudget))} / {formatCredits(usdToCredits(totalBudget))} 积分
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#F2F3F5]">
                      <div
                        className={`h-full rounded-full ${usedPct >= 80 ? 'bg-amber-500' : 'bg-[#0D9468]'}`}
                        style={{ width: `${Math.max(usedPct, members.length > 0 ? 3 : 0)}%` }}
                      />
                    </div>
                  </button>
                )
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#E5E7EB] bg-white p-4">
            <span className="whitespace-nowrap text-xs font-medium text-[#4E5969]">绑定三端 IM 身份：</span>
            <SearchableSelect
              id="org-bind-user"
              ariaLabel="选择要绑定的企业员工"
              size="sm"
              className="w-56"
              value={bindUser}
              onChange={(val) => setBindUser(val)}
              placeholder="搜索并选择员工..."
              searchPlaceholder="搜索姓名、账号或部门..."
              options={users.map((u) => ({
                value: u.id,
                label: u.display_name,
                sublabel: `${u.department_name || '总公司'} · @${u.username}`,
              }))}
            />
            <div className="inline-flex rounded-lg border border-black/[0.09] bg-[#F7F8FA] p-0.5 text-xs">
              {(
                [
                  { id: 'feishu', label: '飞书' },
                  { id: 'dingtalk', label: '钉钉' },
                  { id: 'wecom', label: '企微' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setBindPlat(p.id)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    bindPlat === p.id ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  <BrandIcon brand={p.id} size={13} />
                  {p.label}
                </button>
              ))}
            </div>
            <input
              id="org-bind-ext-id"
              name="bind_external_user_id"
              aria-label="外部 IM 账号 ID"
              value={bindExtId}
              onChange={(e) => setBindExtId(e.target.value)}
              placeholder="外部 open_id / staff_id / userid"
              className="h-8 flex-1 min-w-[200px] rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs text-[#1D2129]"
            />
            <button
              onClick={addIMBinding}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
            >
              <Link2 className="h-3.5 w-3.5" />
              绑定账号
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2F3F5] px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-[#86909C]">企业部门 ({departments.length})：</span>
                {departments.map((d) => (
                  <span
                    key={d.id}
                    className="inline-flex items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-0.5 text-xs text-[#4E5969]"
                  >
                    {d.name}
                    {d.id !== 'dept-root' && (
                      <button
                        type="button"
                        onClick={() => deleteDepartment(d)}
                        title={`删除部门 ${d.name}`}
                        aria-label={`删除部门 ${d.name}`}
                        className="rounded-full text-[#9CA3AF] hover:text-rose-600"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                ))}
                {showAddDept ? (
                  <div className="inline-flex items-center gap-1">
                    <input
                      id="org-new-dept-name"
                      name="new_dept_name"
                      aria-label="新部门名称"
                      autoFocus
                      value={newDeptName}
                      onChange={(e) => setNewDeptName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') createDepartment()
                        if (e.key === 'Escape') setShowAddDept(false)
                      }}
                      placeholder="部门名称（如 研发中心）"
                      className="h-7 w-36 rounded-lg border border-[#0D9468] px-2 text-xs text-[#1D2129] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={createDepartment}
                      className="h-7 rounded-lg bg-[#0D9468] px-2.5 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddDept(false)}
                      className="h-7 rounded-lg border border-[#E5E7EB] px-2 text-[11px] text-[#4E5969]"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAddDept(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#0D9468] bg-[#F6FBF9] px-2.5 py-0.5 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                  >
                    <Plus className="h-3 w-3" />
                    新建部门
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86909C]" />
                  <input
                    id="org-user-search"
                    name="org_keyword"
                    aria-label="搜索员工姓名、邮箱或部门"
                    value={orgKeyword}
                    onChange={(e) => setOrgKeyword(e.target.value)}
                    placeholder="搜索姓名 / 邮箱 / 部门..."
                    className="h-8 w-44 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-7 pr-2 text-xs text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={filteredOrgUsers.length === 0}
                  onClick={() => {
                    const csv = buildOrgRosterCSV(filteredOrgUsers)
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `corpdock-org-roster-${new Date().toISOString().slice(0, 10)}.csv`
                    a.click()
                    URL.revokeObjectURL(url)
                    notify(`已导出 ${filteredOrgUsers.length} 位员工花名册与配额 CSV`)
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出花名册 CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCsvResult(null)
                    setShowImportCSV(true)
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  花名册 CSV 批量导入
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setObDept(departments[0]?.id || 'dept-root')
                    setObDisplay('')
                    setObUsername('')
                    setObEmail('')
                    setObRole('member')
                    setObBudget(20)
                    setObAutoPw(true)
                    setObFeishuId('')
                    setObDingtalkId('')
                    setObWecomId('')
                    setObResult(null)
                    setShowOnboardPack(true)
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#0D9468]/35 bg-[#EEF7F3] px-3 text-xs font-medium text-[#0B7A56] hover:bg-[#DCF1E8]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  入职一键配齐
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNuDept(departments[0]?.id || 'dept-root')
                    setShowAddUser(true)
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56]"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  新增员工
                </button>
              </div>
            </div>
            {selectedUserIds.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C5E6D8] bg-[#F6FBF9] px-5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#0B7A56]">已勾选 {selectedUserIds.length} 位员工</span>
                  <select
                    id="org-batch-dept"
                    name="batch_dept_id"
                    aria-label="批量调岗目标部门"
                    value={batchDeptId}
                    onChange={(e) => setBatchDeptId(e.target.value)}
                    className="h-7 rounded-lg border border-[#C5E6D8] bg-white px-2 text-xs text-[#1D2129]"
                  >
                    <option value="">保持原部门</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        调至：{d.name}
                      </option>
                    ))}
                  </select>
                  <input
                    id="org-batch-budget"
                    name="batch_budget_credits"
                    aria-label="批量调整月度积分额度"
                    type="number"
                    min={0}
                    step={1000}
                    value={batchBudgetStr}
                    onChange={(e) => setBatchBudgetStr(e.target.value)}
                    placeholder="统一月度积分(留空不变)"
                    className="h-7 w-44 rounded-lg border border-[#C5E6D8] bg-white px-2.5 text-xs text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={batchTransferBusy || (!batchDeptId && batchBudgetStr.trim() === '')}
                    onClick={async () => {
                      setBatchTransferBusy(true)
                      try {
                        const payload: any = { user_ids: selectedUserIds }
                        if (batchDeptId) payload.department_id = batchDeptId
                        if (batchBudgetStr.trim() !== '') payload.monthly_budget_usd = creditsToUsd(Number(batchBudgetStr))
                        const res = await apiJSON<{ updated_count: number }>('/api/v1/users/batch-transfer', {
                          method: 'POST',
                          body: JSON.stringify(payload),
                        })
                        notify(`批量组织调整完成：已更新 ${res.updated_count} 位员工`)
                        setSelectedUserIds([])
                        setBatchDeptId('')
                        setBatchBudgetStr('')
                        loadEnterpriseData()
                        onReloadGlobal()
                      } catch (e: any) {
                        notify('批量调整失败：' + (e?.message || e))
                      } finally {
                        setBatchTransferBusy(false)
                      }
                    }}
                    className="rounded-lg bg-[#0D9468] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    {batchTransferBusy ? '执行中...' : '确认批量生效'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedUserIds([])}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] text-[#4E5969]"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
                  <tr>
                    <th className="w-8 px-3 py-3">
                      <input
                        id="org-select-all-users"
                        name="org_select_all_users"
                        aria-label="全选当前列表员工"
                        type="checkbox"
                        checked={
                          filteredOrgUsers.length > 0 &&
                          filteredOrgUsers.every((u) => selectedUserIds.includes(u.id))
                        }
                        onChange={(e) =>
                          setSelectedUserIds(e.target.checked ? filteredOrgUsers.map((u) => u.id) : [])
                        }
                        className="h-3.5 w-3.5 rounded accent-[#0D9468]"
                      />
                    </th>
                    <th className="whitespace-nowrap px-3 py-3 font-medium">员工姓名</th>
                    <th className="whitespace-nowrap px-3 py-3 font-medium">部门 / 角色</th>
                    <th className="whitespace-nowrap px-3 py-3 font-medium">月度额度</th>
                    <th className="whitespace-nowrap px-3 py-3 font-medium">飞书 / 钉钉 / 企微</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-medium">操作与状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F3F5]">
                  {paginateItems(filteredOrgUsers, orgPage, orgPageSize).items.map((u) => {
                      const pct = Math.min(100, (u.used_budget_usd / Math.max(u.monthly_budget_usd, 1)) * 100)
                      const isEditingRow = editUserId === u.id
                      return (
                        <tr key={u.id} className="hover:bg-[#F7F8FA]/80">
                          <td className="px-3 py-3">
                            <input
                              id={`org-chk-${u.id}`}
                              name={`org_chk_${u.id}`}
                              aria-label={`勾选员工 ${u.display_name}`}
                              type="checkbox"
                              checked={selectedUserIds.includes(u.id)}
                              onChange={(e) =>
                                setSelectedUserIds((prev) =>
                                  e.target.checked ? [...prev, u.id] : prev.filter((x) => x !== u.id),
                                )
                              }
                              className="h-3.5 w-3.5 rounded accent-[#0D9468]"
                            />
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-semibold text-[#1D2129]">{u.display_name}</div>
                            <div className="max-w-[165px] truncate text-[11px] text-[#86909C]" title={`@${u.username} ${u.email || ''}`}>
                              @{u.username}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-[#4E5969]">
                            {isEditingRow ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <select
                                  id={`org-edit-dept-${u.id}`}
                                  name="edit_department_id"
                                  aria-label={`编辑 ${u.display_name} 所属部门`}
                                  value={editDeptId}
                                  onChange={(e) => setEditDeptId(e.target.value)}
                                  className="h-7 rounded border border-[#0D9468] bg-white px-1.5 text-[11px]"
                                >
                                  {departments.map((d) => (
                                    <option key={d.id} value={d.id}>
                                      {d.name}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  id={`org-edit-role-${u.id}`}
                                  name="edit_role"
                                  aria-label={`编辑 ${u.display_name} 权限角色`}
                                  value={editRole}
                                  onChange={(e) => setEditRole(e.target.value)}
                                  className="h-7 rounded border border-[#0D9468] bg-white px-1.5 text-[11px]"
                                >
                                  <option value="member">成员</option>
                                  <option value="dept_admin">部门主管</option>
                                  <option value="super_admin">企业超管</option>
                                </select>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="whitespace-nowrap">{u.department_name}</span>
                                <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                                  {u.role === 'super_admin' ? '超管' : u.role === 'dept_admin' ? '主管' : '成员'}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            {isEditingRow ? (
                              <div className="inline-flex items-center gap-1">
                                <input
                                  id={`org-edit-budget-${u.id}`}
                                  name="edit_monthly_budget"
                                  aria-label={`编辑 ${u.display_name} 月度积分上限`}
                                  type="number"
                                  min={0}
                                  step={1000}
                                  value={editBudget}
                                  onChange={(e) => setEditBudget(Number(e.target.value) || 0)}
                                  className="h-7 w-24 rounded border border-[#0D9468] px-2 font-mono text-[11px]"
                                />
                                <span className="text-[11px] text-[#86909C]">积分</span>
                              </div>
                            ) : (
                              <>
                                <div className="font-mono text-[11px] text-[#1D2129]">
                                  {formatCredits(usdToCredits(u.used_budget_usd))} / {formatCredits(usdToCredits(u.monthly_budget_usd))} 积分
                                </div>
                                <div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-[#F2F3F5]">
                                  <div
                                    className="h-full rounded-full bg-[#0D9468]"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex max-w-[180px] flex-wrap gap-1">
                              {(u.im_bindings || []).length === 0 ? (
                                <span className="text-[#86909C]">未绑定</span>
                              ) : (
                                u.im_bindings.map((b) => (
                                  <span
                                    key={b.id}
                                    title={`${b.platform}:${b.external_user_id}`}
                                    className="inline-flex max-w-[186px] items-center gap-1 rounded-md border border-black/[0.08] bg-[#FAFAFB] px-1.5 py-0.5 text-[10.5px] text-[#27272A]"
                                  >
                                    <BrandIcon brand={detectChannelBrand(b.platform)} size={12} />
                                    <span className="truncate font-mono text-[10px]">
                                      {b.external_user_id}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeIMBinding(u.id, b.id)}
                                      title="解除绑定"
                                      aria-label={`解除 ${u.display_name} 的 ${b.platform} 绑定`}
                                      className="text-[#A1A1AA] hover:text-rose-600"
                                    >
                                      <X className="h-2.5 w-2.5" />
                                    </button>
                                  </span>
                                ))
                              )}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {isEditingRow ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => saveEditUser(u.id)}
                                    className="h-7 rounded-md bg-[#0D9468] px-2.5 text-[11px] font-medium text-white"
                                  >
                                    保存
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditUserId('')}
                                    className="h-7 rounded-md border border-[#E5E7EB] px-2 text-[11px] text-[#4E5969]"
                                  >
                                    取消
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditUserId(u.id)
                                    setEditDeptId(u.department_id || 'dept-root')
                                    setEditRole(u.role)
                                    setEditBudget(Math.round(usdToCredits(u.monthly_budget_usd)))
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                                  title="调整部门、角色与月度预算"
                                >
                                  <Pencil className="h-3 w-3" />
                                  编辑
                                </button>
                              )}
                              {pwUserId === u.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                                    <input type="text" name="hidden_username" autoComplete="username" value={u.email || u.id} readOnly hidden aria-hidden="true" tabIndex={-1} />
                                    <input
                                      id={`org-pw-input-${u.id}`}
                                      name="new_password"
                                      aria-label={`为 ${u.display_name} 设置新密码`}
                                      type="password"
                                      autoComplete="new-password"
                                      value={pwInput}
                                      onChange={(e) => setPwInput(e.target.value)}
                                      placeholder="8-32位含字母数字"
                                      className="h-7 w-32 rounded-md border border-[#0D9468] px-2 text-[11px]"
                                    />
                                  </form>
                                  <button
                                    type="button"
                                    onClick={() => saveUserPassword(u.id)}
                                    className="h-7 rounded-md bg-[#0D9468] px-2 text-[10px] font-medium text-white"
                                  >
                                    存
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPwUserId('')
                                      setPwInput('')
                                    }}
                                    className="h-7 rounded-md border border-[#E5E7EB] px-1.5 text-[10px] text-[#4E5969]"
                                  >
                                    取消
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                      u.status === 'active'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-rose-50 text-rose-600'
                                    }`}
                                  >
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${
                                        u.status === 'active' ? 'bg-emerald-500' : 'bg-rose-500'
                                      }`}
                                    />
                                    {u.status === 'active' ? '在职' : '已停权'}
                                  </span>
                                  <ActionMenu
                                    ariaLabel={`更多操作 ${u.display_name}`}
                                    items={[
                                      {
                                        label: (u as any).has_password ? '重置登录密码' : '设置登录密码',
                                        icon: <ShieldCheck className="h-3.5 w-3.5" />,
                                        onClick: () => {
                                          setPwUserId(u.id)
                                          setPwInput('')
                                        },
                                      },
                                      ...(u.status === 'active'
                                        ? [
                                            {
                                              label: '强制踢下线（作废令牌）',
                                              icon: <RotateCw className="h-3.5 w-3.5" />,
                                              onClick: () => revokeUserSessions(u),
                                            },
                                          ]
                                        : []),
                                      ...(u.status === 'active' && u.id !== 'user-admin'
                                        ? [
                                            {
                                              label: '离职停权与资产交接',
                                              icon: <UserX className="h-3.5 w-3.5" />,
                                              onClick: async () => {
                                                setOffboardUser(u)
                                                setOffboardReceipt(null)
                                                setOffboardSuccessorId(
                                                  users.find((x) => x.id !== u.id && x.status === 'active')?.id || '',
                                                )
                                                setOffboardRevokeShares(true)
                                                setOffboardRevokeKeys(true)
                                                setOffboardReason('')
                                                setOffboardPreview(null)
                                                try {
                                                  const pv = await apiJSON<any>(`/api/v1/users/${u.id}/offboard-preview`)
                                                  setOffboardPreview(pv)
                                                } catch {}
                                              },
                                            },
                                          ]
                                        : []),
                                      {
                                        label: u.status === 'active' ? '一键停权（三端秒停）' : '恢复账号权限',
                                        icon: <UserX className="h-3.5 w-3.5" />,
                                        danger: u.status === 'active',
                                        onClick: () => toggleUserStatus(u),
                                      },
                                      ...(u.id !== 'user-admin'
                                        ? [
                                            {
                                              label: '彻底删除员工账号',
                                              icon: <Trash2 className="h-3.5 w-3.5" />,
                                              danger: true,
                                              onClick: () => deleteUser(u),
                                            },
                                          ]
                                        : []),
                                    ]}
                                  />
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
            <Pagination
              total={filteredOrgUsers.length}
              page={paginateItems(filteredOrgUsers, orgPage, orgPageSize).page}
              pageSize={orgPageSize}
              onPageChange={setOrgPage}
              onPageSizeChange={(sz) => {
                setOrgPageSize(sz)
                setOrgPage(1)
              }}
            />
          </div>

          {/* Employee Offboarding & AI Asset Handover Wizard */}
          {offboardUser && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
              <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
                    <UserX className="h-4 w-4 text-rose-600" />
                    员工离职停权与 AI 资产交接
                  </div>
                  <button
                    type="button"
                    aria-label="关闭离职交接弹窗"
                    onClick={() => setOffboardUser(null)}
                    className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {offboardReceipt ? (
                  <div className="space-y-4 p-6 text-xs">
                    <div className="rounded-xl border border-[#C5E6D8] bg-[#EEF7F3] p-4 text-[#0B7A56]">
                      <div className="text-sm font-semibold">已完成「{offboardReceipt.user_name}」的离职停权与资产交接</div>
                      <ul className="mt-2 space-y-1 text-xs">
                        <li>• Web 与飞书/钉钉/企业微信访问权限已瞬时锁定</li>
                        <li>
                          • 历史对话与生成文件交接：{offboardReceipt.sessions_transferred} 组会话
                          {offboardReceipt.handover_name ? ` → 已移交至 ${offboardReceipt.handover_name}` : '（未选择移交）'}
                        </li>
                        <li>• 已自动吊销外部分享链接 {offboardReceipt.shares_revoked} 条、API 密钥 {offboardReceipt.keys_revoked} 把</li>
                        <li>• 全过程已记入不可篡改企业安全审计日志</li>
                      </ul>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setOffboardUser(null)}
                        className="rounded-lg bg-[#0D9468] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
                      >
                        完成关闭
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4 p-5 text-xs">
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-amber-900">
                      <div className="font-semibold">
                        即将离职停权：{offboardUser.display_name}（{offboardUser.department_name || '默认部门'}）
                      </div>
                      <div className="mt-1 text-[11px] text-amber-800">
                        {offboardPreview
                          ? `名下待处理资产：${offboardPreview.sessions_count} 组历史对话 · ${offboardPreview.artifacts_count} 份生成文件 · ${offboardPreview.active_shares_count} 条有效分享 · ${offboardPreview.active_keys_count} 把 API 密钥 · ${offboardPreview.im_bindings_count} 个办公群绑定`
                          : '正在盘点该员工名下的对话、文件与分享资产...'}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 block font-medium text-[#3F3F46]">
                        历史对话与生成文件交接给哪位在职同事（推荐）
                      </div>
                      <SearchableSelect
                        id="offboard-successor"
                        ariaLabel="选择离职资产交接同事"
                        value={offboardSuccessorId}
                        onChange={(val) => setOffboardSuccessorId(val)}
                        placeholder="搜索在职同事姓名或部门..."
                        searchPlaceholder="输入姓名或部门搜索..."
                        options={[
                          { value: '', label: '暂不移交（仅锁定离职员工访问权限）' },
                          ...users
                            .filter((x) => x.id !== offboardUser.id && x.status === 'active')
                            .map((x) => ({
                              value: x.id,
                              label: x.display_name,
                              sublabel: x.department_name || '总公司',
                              keywords: `${x.display_name} ${x.department_name || ''} ${x.email || ''}`,
                            })),
                        ]}
                      />
                    </div>

                    <div className="space-y-2.5 rounded-xl border border-[#EAECEF] bg-[#F8F9FA] p-3.5">
                      <div className="flex items-center justify-between gap-3 text-[#27272A]">
                        <span>自动作废该员工创建的所有外部分享链接（防离职后资料外泄）</span>
                        <Switch
                          id="offboard-revoke-shares"
                          ariaLabel="自动作废外部分享链接"
                          size="sm"
                          checked={offboardRevokeShares}
                          onChange={(next) => setOffboardRevokeShares(next)}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-3 text-[#27272A]">
                        <span>自动吊销该员工名下的所有 API 访问密钥</span>
                        <Switch
                          id="offboard-revoke-keys"
                          ariaLabel="自动吊销 API 访问密钥"
                          size="sm"
                          checked={offboardRevokeKeys}
                          onChange={(next) => setOffboardRevokeKeys(next)}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="offboard-reason" className="mb-1 block font-medium text-[#3F3F46]">
                        离职交接备注（写入安全审计日志，选填）
                      </label>
                      <input
                        id="offboard-reason"
                        name="offboard_reason"
                        value={offboardReason}
                        onChange={(e) => setOffboardReason(e.target.value)}
                        placeholder="如：员工正常离职，客户方案与合同分析记录交接给部门主管"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#18181B]"
                      />
                    </div>

                    <div className="flex justify-end gap-2 border-t border-[#F2F3F5] pt-3">
                      <button
                        type="button"
                        onClick={() => setOffboardUser(null)}
                        className="rounded-lg border border-[#E5E7EB] px-4 py-2 text-xs text-[#4E5969] hover:bg-[#F4F5F7]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={offboardBusy}
                        onClick={async () => {
                          setOffboardBusy(true)
                          try {
                            const res = await apiJSON<any>(`/api/v1/users/${offboardUser.id}/offboard`, {
                              method: 'POST',
                              body: JSON.stringify({
                                handover_user_id: offboardSuccessorId,
                                revoke_shares: offboardRevokeShares,
                                revoke_api_keys: offboardRevokeKeys,
                                reason: offboardReason,
                              }),
                            })
                            setOffboardReceipt(res)
                            notify(`已完成 ${offboardUser.display_name} 离职停权与资产交接`)
                            loadEnterpriseData()
                            onReloadGlobal()
                          } catch (e: any) {
                            notify('离职交接失败：' + (e?.message || '请稍后重试'))
                          } finally {
                            setOffboardBusy(false)
                          }
                        }}
                        className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {offboardBusy ? '执行中...' : '确认停权并完成交接'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* New-Hire 1-Click AI Onboarding Pack Modal */}
          {showOnboardPack && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
              <div className="w-full max-w-xl rounded-2xl bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                    <Sparkles className="h-4 w-4 text-[#0D9468]" />
                    新员工入职一键配齐
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowOnboardPack(false)}
                    aria-label="关闭入职配齐弹窗"
                    className="text-[#86909C] hover:text-[#1D2129]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {!obResult ? (
                  <div className="space-y-3.5 p-5 text-xs">
                    <div className="rounded-xl border border-[#C5E6D8] bg-[#EEF7F3]/60 px-3.5 py-2.5 text-[11px] text-[#0B7A56]">
                      一次表单同时完成：建账号 + 自动生成 12 位初始密码 + 绑部门权限/月度额度 + 绑三端 IM + 自动生成可发给新同事的《AI 入职欢迎包》。
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="ob-display" className="mb-1 block font-medium text-[#4E5969]">
                          员工姓名 *
                        </label>
                        <input
                          id="ob-display"
                          name="ob_display_name"
                          value={obDisplay}
                          onChange={(e) => setObDisplay(e.target.value)}
                          placeholder="例如：林晓明"
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                        />
                      </div>
                      <div>
                        <label htmlFor="ob-username" className="mb-1 block font-medium text-[#4E5969]">
                          登录账号（留空自动生成）
                        </label>
                        <input
                          id="ob-username"
                          name="ob_username"
                          value={obUsername}
                          onChange={(e) => setObUsername(e.target.value)}
                          placeholder="例如：linxm"
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ob-email" className="mb-1 block font-medium text-[#4E5969]">
                          企业邮箱
                        </label>
                        <input
                          id="ob-email"
                          name="ob_email"
                          value={obEmail}
                          onChange={(e) => setObEmail(e.target.value)}
                          placeholder="linxm@company.com"
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                        />
                      </div>
                      <div>
                        <label htmlFor="ob-dept" className="mb-1 block font-medium text-[#4E5969]">
                          所属部门（自动继承对应知识库权限）
                        </label>
                        <select
                          id="ob-dept"
                          name="ob_dept"
                          value={obDept}
                          onChange={(e) => setObDept(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                        >
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="ob-role" className="mb-1 block font-medium text-[#4E5969]">
                          账号角色
                        </label>
                        <select
                          id="ob-role"
                          name="ob_role"
                          value={obRole}
                          onChange={(e) => setObRole(e.target.value as 'member' | 'dept_admin')}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                        >
                          <option value="member">普通员工</option>
                          <option value="dept_admin">部门主管</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="ob-budget" className="mb-1 block font-medium text-[#4E5969]">
                          月度 AI 积分额度上限
                        </label>
                        <input
                          id="ob-budget"
                          name="ob_budget"
                          type="number"
                          min={1000}
                          max={5000000}
                          step={1000}
                          value={obBudget}
                          onChange={(e) => setObBudget(Number(e.target.value) || 20000)}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                        />
                      </div>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2 text-[#1D2129]">
                      <input
                        id="ob-auto-pw"
                        name="ob_auto_pw"
                        type="checkbox"
                        checked={obAutoPw}
                        onChange={(e) => setObAutoPw(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0D9468]"
                      />
                      自动生成 12 位随机初始强密码（展示一次并写入入职欢迎包）
                    </label>
                    <details className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] px-3.5 py-2.5">
                      <summary className="cursor-pointer font-medium text-[#4E5969]">
                        选填：同步绑定飞书 / 钉钉 / 企微员工 ID（开通群聊免登）
                      </summary>
                      <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                        <input
                          id="ob-feishu-id"
                          name="ob_feishu_id"
                          aria-label="飞书 open_id"
                          value={obFeishuId}
                          onChange={(e) => setObFeishuId(e.target.value)}
                          placeholder="飞书 open_id"
                          className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-[11px]"
                        />
                        <input
                          id="ob-dingtalk-id"
                          name="ob_dingtalk_id"
                          aria-label="钉钉 staffId"
                          value={obDingtalkId}
                          onChange={(e) => setObDingtalkId(e.target.value)}
                          placeholder="钉钉 staffId"
                          className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-[11px]"
                        />
                        <input
                          id="ob-wecom-id"
                          name="ob_wecom_id"
                          aria-label="企微 userid"
                          value={obWecomId}
                          onChange={(e) => setObWecomId(e.target.value)}
                          placeholder="企微 userid"
                          className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-[11px]"
                        />
                      </div>
                    </details>
                    <div className="flex justify-end gap-2 border-t border-[#F2F3F5] pt-3">
                      <button
                        type="button"
                        onClick={() => setShowOnboardPack(false)}
                        className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={obBusy || !obDisplay.trim()}
                        onClick={async () => {
                          setObBusy(true)
                          try {
                            const res = await apiJSON<any>('/api/v1/users/onboard', {
                              method: 'POST',
                              body: JSON.stringify({
                                display_name: obDisplay.trim(),
                                username: obUsername.trim(),
                                email: obEmail.trim(),
                                department_id: obDept,
                                role: obRole,
                                monthly_budget_usd: creditsToUsd(obBudget),
                                auto_generate_password: obAutoPw,
                                feishu_open_id: obFeishuId.trim(),
                                dingtalk_user_id: obDingtalkId.trim(),
                                wecom_user_id: obWecomId.trim(),
                                workspace_url: window.location.origin,
                              }),
                            })
                            setObResult(res)
                            loadEnterpriseData()
                            onReloadGlobal()
                          } catch (e: any) {
                            notify('入职配齐失败：' + (e?.message || '请检查账号是否重复'))
                          } finally {
                            setObBusy(false)
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {obBusy ? '配齐中...' : '一键建号并生成欢迎包'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3.5 p-5 text-xs">
                    <div className="rounded-xl border border-[#C5E6D8] bg-[#EEF7F3]/70 p-3.5">
                      <div className="font-semibold text-[#0B7A56]">
                        已为「{obResult.display_name}」(@{obResult.username}) 完成入职配齐！
                      </div>
                      <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-[#4E5969]">
                        <span>部门：{obResult.department_name}</span>
                        <span>· 已开通知识库：{obResult.authorized_kbs?.length || 0} 个</span>
                        <span>· 可用助手：{obResult.authorized_agents?.length || 0} 个</span>
                        {obResult.temp_password && (
                          <span className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-[#0B7A56]">
                            初始密码：{obResult.temp_password}
                          </span>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="font-medium text-[#1D2129]">《新员工 AI 入职欢迎包》（可直接粘贴发给对方）</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(obResult.welcome_markdown || '')
                            notify('已复制《新员工 AI 入职欢迎包》，可直接发送给新同事')
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
                        >
                          <Copy className="h-3 w-3" />
                          一键复制欢迎包
                        </button>
                      </div>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-3 font-mono text-[11px] leading-relaxed text-[#1D2129]">
                        {obResult.welcome_markdown}
                      </pre>
                    </div>
                    <div className="flex justify-end border-t border-[#F2F3F5] pt-3">
                      <button
                        type="button"
                        onClick={() => setShowOnboardPack(false)}
                        className="rounded-lg bg-[#18181B] px-4 py-1.5 text-xs font-medium text-white"
                      >
                        完成关闭
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Add Single Employee Modal */}
          {showAddUser && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                    <UserPlus className="h-4 w-4 text-[#0D9468]" />
                    新增企业员工账号
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddUser(false)}
                    aria-label="关闭新增员工弹窗"
                    className="text-[#86909C] hover:text-[#1D2129]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid gap-3 p-5 text-xs sm:grid-cols-2">
                  <div>
                    <label htmlFor="org-add-username" className="mb-1 block font-medium text-[#4E5969]">
                      登录用户名 *
                    </label>
                    <input
                      id="org-add-username"
                      name="new_user_username"
                      value={nuUsername}
                      onChange={(e) => setNuUsername(e.target.value)}
                      placeholder="如：wangwu"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="org-add-display-name" className="mb-1 block font-medium text-[#4E5969]">
                      员工姓名 *
                    </label>
                    <input
                      id="org-add-display-name"
                      name="new_user_display_name"
                      value={nuDisplay}
                      onChange={(e) => setNuDisplay(e.target.value)}
                      placeholder="如：王五 (研发工程师)"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                    />
                  </div>
                  <div>
                    <label htmlFor="org-add-email" className="mb-1 block font-medium text-[#4E5969]">
                      企业邮箱
                    </label>
                    <input
                      id="org-add-email"
                      name="new_user_email"
                      value={nuEmail}
                      onChange={(e) => setNuEmail(e.target.value)}
                      placeholder="wangwu@company.cn"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                    />
                  </div>
                  <div>
                    <label htmlFor="org-add-dept" className="mb-1 block font-medium text-[#4E5969]">
                      所属部门
                    </label>
                    <select
                      id="org-add-dept"
                      name="new_user_department"
                      value={nuDept}
                      onChange={(e) => setNuDept(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="org-add-role" className="mb-1 block font-medium text-[#4E5969]">
                      权限角色
                    </label>
                    <select
                      id="org-add-role"
                      name="new_user_role"
                      value={nuRole}
                      onChange={(e) => setNuRole(e.target.value as any)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                    >
                      <option value="member">普通员工 (member)</option>
                      <option value="dept_admin">部门主管 (dept_admin)</option>
                      <option value="super_admin">企业超管 (super_admin)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="org-add-budget" className="mb-1 block font-medium text-[#4E5969]">
                      月度积分熔断上限
                    </label>
                    <input
                      id="org-add-budget"
                      name="new_user_budget"
                      type="number"
                      min={0}
                      step={1000}
                      value={nuBudget}
                      onChange={(e) => setNuBudget(Number(e.target.value) || 0)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <div className="mb-1 flex items-center justify-between">
                      <label htmlFor="org-add-password" className="block font-medium text-[#4E5969]">
                        初始登录密码 <span className="text-rose-500">*</span>（8-32 位，需包含字母和数字）
                      </label>
                      <button
                        type="button"
                        onClick={() => setNuPassword(generateStrongPassword(12))}
                        className="rounded-md border border-[#C5E6D8] bg-[#F6FBF9] px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                      >
                        生成强密码
                      </button>
                    </div>
                    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                      <input type="text" name="hidden_username" autoComplete="username" value={nuEmail || 'new-user'} readOnly hidden aria-hidden="true" tabIndex={-1} />
                      <input
                        id="org-add-password"
                        name="new_user_password"
                        type="text"
                        autoComplete="new-password"
                        value={nuPassword}
                        onChange={(e) => setNuPassword(e.target.value)}
                        placeholder="请输入或点击右上角生成 8-32 位含字母和数字的初始密码"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                      />
                    </form>
                  </div>
                </div>
                <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3">
                  <button
                    type="button"
                    onClick={() => setShowAddUser(false)}
                    className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={createUser}
                    className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                  >
                    立即创建员工
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Batch CSV Roster Import Modal */}
          {showImportCSV && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
              <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                    <Upload className="h-4 w-4 text-[#0D9468]" />
                    企业花名册 CSV 批量导入（自动建部门 + 三端 IM 绑定）
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowImportCSV(false)}
                    aria-label="关闭花名册 CSV 导入弹窗"
                    className="text-[#86909C] hover:text-[#1D2129]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-3 p-5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D4E9DF] bg-[#F6FBF9] px-3.5 py-2.5 text-[#0B7A56]">
                    <span>支持中/英表头：用户名、姓名、邮箱、部门、角色、月度预算、飞书ID、钉钉ID、企微ID</span>
                    <button
                      type="button"
                      onClick={downloadRosterTemplate}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#0D9468] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                    >
                      <Download className="h-3 w-3" />
                      下载标准模板 CSV
                    </button>
                  </div>
                  <div>
                    <input
                      id="org-csv-file"
                      name="roster_csv_file"
                      aria-label="选择花名册 CSV 文件"
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (!f) return
                        const reader = new FileReader()
                        reader.onload = () => setCsvText(String(reader.result || ''))
                        reader.readAsText(f, 'utf-8')
                      }}
                      className="block w-full text-xs text-[#4E5969] file:mr-3 file:rounded-lg file:border-0 file:bg-[#EEF7F3] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#0B7A56]"
                    />
                  </div>
                  <textarea
                    id="org-csv-textarea"
                    name="roster_csv_text"
                    aria-label="花名册 CSV 文本内容"
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    rows={7}
                    placeholder={'用户名,姓名,邮箱,部门,角色,月度预算,飞书ID,钉钉ID,企微ID\nchenming,陈明,chenming@company.cn,研发中心,dept_admin,80,ou_xxx,,'}
                    className="w-full rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 font-mono text-[11px] text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                  />
                  {csvResult && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">
                      <div className="font-semibold">
                        导入完成：新增 {csvResult.created} 人 · 更新 {csvResult.updated} 人 · 新建部门 {csvResult.departments_created} 个 · 绑定 IM {csvResult.bindings_created} 条
                      </div>
                      {csvResult.errors && csvResult.errors.length > 0 && (
                        <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-800">
                          {csvResult.errors.slice(0, 5).map((e, i) => (
                            <li key={i}>{e}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3">
                  <button
                    type="button"
                    onClick={() => setShowImportCSV(false)}
                    className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
                  >
                    关闭
                  </button>
                  <button
                    type="button"
                    disabled={csvImporting || !csvText.trim()}
                    onClick={submitRosterCSV}
                    className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    {csvImporting ? '批量导入中...' : '立即导入花名册'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== AUDIT LOGS ==================== */}
      {section === 'audit' && (() => {
        const SEC_SET = new Set([
          'rbac_denied',
          'login_failed',
          'login_rate_limited',
          'upload_blocked_executable',
          'kb_upload_blocked',
          'im_webhook_invalid_signature',
          'im_blocked_unbound',
          'im_blocked_offboarded',
          'api_key_created',
          'api_key_revoked',
          'rollback_agent_version',
          'override_skill_risk',
          'set_user_password',
          'reset_monthly_budgets',
          'user_offboard_handover',
          'revoke_user_sessions',
          'auth_login_failed',
          'auth_login_rate_limited',
          'update_security_center',
        ])
        const ACTION_LABELS: Record<string, string> = {
          rbac_denied: '越权访问拦截',
          login_failed: '登录验证失败',
          login_rate_limited: '登录频率限流',
          upload_blocked_executable: '拦截可执行文件上传',
          kb_upload_blocked: '知识库拦截危险文件',
          im_webhook_invalid_signature: 'IM 验签失败拦截',
          im_blocked_unbound: '未绑定账号拦截',
          im_blocked_offboarded: '已离职员工拦截',
          api_key_created: '签发 API 密钥',
          api_key_revoked: '吊销 API 密钥',
          create_api_key: '签发 API 密钥',
          revoke_api_key: '吊销 API 密钥',
          delete_api_key: '删除 API 密钥',
          upload_storage_object: '上传存储文件',
          delete_storage_object: '删除存储文件',
          update_workspace_announcement: '更新全员公告',
          rollback_agent_version: '助手版本回滚',
          override_skill_risk: '高风险技能特批',
          set_user_password: '重置员工密码',
          reset_monthly_budgets: '重置月度预算',
          user_offboard_handover: '员工离职停权交接',
          user_onboard_pack: '新员工入职一键配齐',
          compare_models_arena: '多模型并排实测对比',
          export_enterprise_backup: '导出企业配置容灾备份',
          import_enterprise_backup: '安全合并导入企业备份',
          export_compliance_report: '签发 AI 安全合规自检报告',
          archive_artifact_to_kb: '沙箱文件一键归档入知识库',
          tri_im_health_check: '三端 IM 连通性一键巡检',
          export_kb_governance_csv: '导出知识库制度治理台账 CSV',
          update_department_budget: '按部门批量调整月度 AI 额度',
          revoke_all_shares: '紧急一键作废全公司外链分享',
          export_compliance_pack: '导出企业合规举证打包 ZIP',
          update_billing_policy: '调整月度额度自动降级经济模型策略',
          batch_download_artifacts: '批量打包下载文件中心产物 ZIP',
          update_security_center: '安全策略调整',
          agent_dispatch: '三端办公群下发',
          executive_report_push: '经营简报推送',
          starter_pack_install: '部门开箱包启用',
          test_im_outbound: 'IM 群推送连通测试',
          approve_request: '审批放行敏感操作',
          reject_request: '驳回敏感操作申请',
          edit_kb_doc_content: '在线编辑知识库正文',
          update_kb_doc_governance: '更新知识库制度复核期',
          auto_tag_kb_doc: '知识库文档智能打标',
          move_kb_documents: '跨知识库移动文档',
          copy_kb_documents: '跨知识库复制文档',
          batch_delete_kb_docs: '批量删除知识库文档',
          revoke_user_sessions: '强制踢下线员工令牌',
          revoke_my_sessions: '自助退出所有设备',
          rollback_kb_doc_revision: '知识库制度版本回滚',
          refresh_kb_doc_url: '同步更新网页导入文档',
          start_im_longconn: '启动免公网 IM 长连接',
          stop_im_longconn: '停止免公网 IM 长连接',
          update_approval_policy: '调整企业高危审批策略',
          batch_approve_approvals: '批量批准敏感操作',
          batch_reject_approvals: '批量拒绝敏感操作',
          archive_session_to_kb: '整组对话沉淀入知识库',
          create_prompt_preset: '新建团队共享提示词模板',
          delete_prompt_preset: '删除团队共享提示词模板',
          update_workspace_branding: '更新企业专属品牌与主题色',
          batch_transfer_users: '员工批量调岗与批量额度调整',
          clean_session_sandbox: '清理会话沙箱文件',
          batch_review_kb_docs: '批量复核知识库制度文档',
          request_quota_topup: '员工提交临时提额申请',
          broadcast_im_announcement: '企业三端办公群一键公告广播',
          batch_delete_artifacts: '批量删除沙箱交付产物',
          batch_delete_sessions: '批量清理历史对话会话',
        }
        const QUICK_FILTERS = [
          { label: '全部记录', kw: '', sec: false },
          { label: '越权拦截', kw: 'rbac_denied', sec: false },
          { label: '离职交接', kw: 'user_offboard_handover', sec: false },
          { label: '三端下发与推送', kw: 'dispatch', sec: false },
          { label: '密钥与安全变更', kw: 'security', sec: false },
        ]
        const buildExportQS = (fmt: 'csv' | 'json') => {
          const qs = new URLSearchParams({ format: fmt })
          if (auditKeyword.trim()) qs.set('q', auditKeyword.trim())
          if (auditDays > 0) qs.set('days', String(auditDays))
          if (auditSecurityOnly) qs.set('security_only', '1')
          return qs.toString()
        }
        return (
        <div className="space-y-4">
          {auditAnomalies && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#1D2129]">近 7 日安全风控雷达</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                    auditAnomalies.risk_level === 'high'
                      ? 'bg-rose-50 text-rose-700'
                      : auditAnomalies.risk_level === 'medium'
                        ? 'bg-amber-50 text-amber-800'
                        : 'bg-[#EEF7F3] text-[#0B7A56]'
                  }`}
                >
                  {auditAnomalies.risk_level === 'high'
                    ? '高关注'
                    : auditAnomalies.risk_level === 'medium'
                      ? '常规留痕'
                      : '低风险稳态'}
                  （{auditAnomalies.total_alerts} 条）
                </span>
                {auditAnomalies.breakdown.slice(0, 6).map((b) => (
                  <button
                    key={b.action}
                    type="button"
                    onClick={() => setAuditKeyword(b.action)}
                    className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition ${
                      auditKeyword === b.action
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : b.severity === 'high'
                          ? 'border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-100'
                          : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#0D9468]'
                    }`}
                  >
                    {b.label} ({b.count})
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                {auditKeyword && (
                  <button
                    type="button"
                    onClick={() => setAuditKeyword('')}
                    className="text-[11px] text-[#0B7A56] hover:underline"
                  >
                    清除筛选
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const md = buildSecurityRadarMarkdown(auditAnomalies)
                    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `corpdock-security-radar-${new Date().toISOString().slice(0, 10)}.md`
                    a.click()
                    URL.revokeObjectURL(url)
                    notify('已导出《近 7 日企业 AI 安全风控周报》Markdown')
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                >
                  <Download className="h-3 w-3" />
                  导出风控周报
                </button>
              </div>
            </div>
          )}
          {auditRetention && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] px-4 py-2 text-[11px] text-[#4E5969]">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  审计台账累计留存：<strong className="font-mono text-[#1D2129]">{auditRetention.total_logs.toLocaleString()}</strong> 条
                </span>
                <span>
                  覆盖周期：<strong className="font-mono text-[#0B7A56]">{auditRetention.retention_days} 天</strong>
                </span>
                <span>
                  近 30 天新增：<strong className="font-mono text-[#1D2129]">{auditRetention.logs_30d.toLocaleString()}</strong> 条（{auditRetention.distinct_actions} 类事件）
                </span>
              </div>
              {auditRetention.top_actors && auditRetention.top_actors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#71717A]">
                  <span>活跃操作人：</span>
                  {auditRetention.top_actors.map((a) => (
                    <span key={a.actor} className="rounded bg-white px-1.5 py-0.5 font-mono text-[#1D2129]">
                      {a.actor} ({a.count})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#86909C]" />
            <input
              id="audit-filter-keyword"
              name="audit_keyword"
              aria-label="搜索审计日志操作人、动作或资源 ID"
              value={auditKeyword}
              onChange={(e) => setAuditKeyword(e.target.value)}
              placeholder="按操作人、动作类型（如 rbac_denied / api_key_created / rollback）或资源 ID 筛选..."
              className="min-w-[200px] flex-1 text-xs text-[#1D2129] placeholder:text-[#86909C] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setAuditSecurityOnly((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition ${
                auditSecurityOnly
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969] hover:border-rose-300 hover:text-rose-700'
              }`}
            >
              <ShieldAlert className="h-3 w-3" />
              仅看安全告警
              {auditSecurityCount > 0 && (
                <span className="rounded-full bg-rose-600 px-1.5 py-0 font-mono text-[10px] text-white">
                  {auditSecurityCount}
                </span>
              )}
            </button>
            <select
              id="audit-filter-days"
              name="audit_days"
              aria-label="按时间窗口筛选审计日志"
              value={auditDays}
              onChange={(e) => setAuditDays(Number(e.target.value) as 0 | 1 | 7 | 30)}
              className="h-7 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2 text-[11px] text-[#1D2129]"
            >
              <option value={0}>全部时间</option>
              <option value={1}>近 24 小时</option>
              <option value={7}>近 7 天</option>
              <option value={30}>近 30 天</option>
            </select>
            <span className="text-[11px] text-[#86909C]">共 {filteredAudits.length} 条</span>
            <button
              type="button"
              onClick={() => {
                downloadWithAuth(
                  `/api/v1/audit/export?${buildExportQS('csv')}`,
                  `corpdock-audit-${new Date().toISOString().slice(0, 10)}.csv`,
                )
                  .then(() => notify('企业审计日志 CSV 已导出（UTF-8 BOM）'))
                  .catch((e) => notify('导出失败：' + e.message))
              }}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-[11px] font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              <Download className="h-3 w-3" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => {
                downloadWithAuth(
                  `/api/v1/audit/export?${buildExportQS('json')}`,
                  `corpdock-audit-${new Date().toISOString().slice(0, 10)}.json`,
                )
                  .then(() => notify('企业审计日志 JSON 已导出'))
                  .catch((e) => notify('导出失败：' + e.message))
              }}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-[11px] font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              <Download className="h-3 w-3" />
              JSON
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[#8E95A2]">快捷筛选：</span>
            {QUICK_FILTERS.map((qf) => {
              const active = auditKeyword === qf.kw && !auditSecurityOnly
              return (
                <button
                  key={qf.label}
                  type="button"
                  onClick={() => {
                    setAuditSecurityOnly(qf.sec)
                    setAuditKeyword(qf.kw)
                  }}
                  className={`rounded-full border px-2.5 py-0.5 font-medium transition ${
                    active
                      ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                      : 'border-black/[0.08] bg-white text-[#52525B] hover:border-black/[0.18]'
                  }`}
                >
                  {qf.label}
                </button>
              )
            })}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between gap-2 border-b border-[#F2F3F5] px-5 py-3 text-xs font-semibold text-[#1D2129]">
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                企业操作审计追踪（精确到秒）
              </span>
              <span className="text-[11px] font-normal text-[#86909C]">
                近 7 天高危安全与权限变更事件：{auditSecurityCount} 条
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
                  <tr>
                    <th className="px-4 py-3 font-medium">时间</th>
                    <th className="px-4 py-3 font-medium">操作人</th>
                    <th className="px-4 py-3 font-medium">来源端</th>
                    <th className="px-4 py-3 font-medium">审计动作</th>
                    <th className="px-4 py-3 font-medium">目标资源</th>
                    <th className="px-4 py-3 font-medium">上下文摘要</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F3F5]">
                  {paginateItems(filteredAudits, auditPage, auditPageSize).items.map((a) => {
                    const isSec = SEC_SET.has(a.action)
                    const detailStr =
                      a.detail && typeof a.detail === 'object' ? JSON.stringify(a.detail) : String(a.detail || '')
                    return (
                    <tr key={a.id} className={`hover:bg-[#F7F8FA]/80 ${isSec ? 'bg-rose-50/35' : ''}`}>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-[#86909C]">
                        {new Date(a.created_at).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-medium text-[#1D2129]">{a.actor_name}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <span className="inline-flex items-center gap-1 rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] uppercase text-[#4E5969]">
                          <BrandIcon brand={detectChannelBrand(a.channel)} size={11} />
                          {a.channel}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-medium">
                        <span
                          title={a.action}
                          className={
                            isSec
                              ? 'rounded-md bg-rose-100 px-2 py-0.5 text-[11px] text-rose-800'
                              : 'rounded-md bg-[#EEF7F3] px-2 py-0.5 text-[11px] text-[#0B7A56]'
                          }
                        >
                          {ACTION_LABELS[a.action] || a.action}
                        </span>
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-2.5 font-mono text-[#4E5969]" title={`${a.resource_type}/${a.resource_id}`}>
                        {a.resource_type}/{a.resource_id}
                      </td>
                      <td className="max-w-[260px] truncate px-4 py-2.5 font-mono text-[10px] text-[#86909C]" title={detailStr}>
                        {detailStr && detailStr !== '{}' ? detailStr : '—'}
                      </td>
                    </tr>
                  )})}
                </tbody>
              </table>
            </div>
            <Pagination
              total={filteredAudits.length}
              page={paginateItems(filteredAudits, auditPage, auditPageSize).page}
              pageSize={auditPageSize}
              onPageChange={setAuditPage}
              onPageSizeChange={(sz) => {
                setAuditPageSize(sz)
                setAuditPage(1)
              }}
              pageSizeOptions={[15, 30, 50]}
            />
          </div>
        </div>
        )
      })()}
    </div>
  )
}
