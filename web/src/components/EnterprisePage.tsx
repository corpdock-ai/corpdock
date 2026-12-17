import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  Divider,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
  Radio,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  ApiOutlined,
  AppstoreOutlined,
  CheckCircleOutlined,
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  GlobalOutlined,
  KeyOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SearchOutlined,
  SendOutlined,
  ThunderboltOutlined,
  UploadOutlined,
  UserAddOutlined,
  UserDeleteOutlined,
  WarningOutlined,
} from '@ant-design/icons'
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
import {
  ActionMenu,
  BrandIcon,
  FilterToolbar,
  PageHeader,
  SearchableSelect,
  SurfaceCard,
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

export default function EnterprisePage({ section, agents, models, departments, onReloadGlobal }: Props) {
  const [messageApi, contextHolder] = message.useMessage()
  const [users, setUsers] = useState<UserItem[]>([])
  const [pwUserId, setPwUserId] = useState('')
  const [pwInput, setPwInput] = useState('')
  const [channels, setChannels] = useState<ChannelConfigItem[]>([])
  const [embedChannels, setEmbedChannels] = useState<EmbedChannelItem[]>([])
  const [audits, setAudits] = useState<AuditLogItem[]>([])
  const [modules, setModules] = useState<Record<string, any>>({})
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

  // Tri-IM Bridge status & Live Interactive Simulator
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

  // Org 2.0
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
  const [activeChannelPlat, setActiveChannelPlat] = useState<string>('')
  const [showImGuide, setShowImGuide] = useState(false)
  const [batchDeptId, setBatchDeptId] = useState('')
  const [batchBudgetStr, setBatchBudgetStr] = useState('')
  const [batchTransferBusy, setBatchTransferBusy] = useState(false)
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

  function notify(msg: string, type: 'success' | 'warning' | 'error' = 'success') {
    messageApi[type](msg)
  }

  async function loadEnterpriseData() {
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
    if (!mName.trim() || !mBase.trim() || !mModelId.trim()) {
      notify('请完整填写模型名称、Base URL 与 Model ID', 'error')
      return
    }
    try {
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
    } catch (e: any) {
      notify('添加模型失败：' + (e?.message || '请检查配置'), 'error')
    }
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
      notify(check.error, 'warning')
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
      notify('重置密码失败：' + (e?.message || e), 'error')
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
      notify('强制踢下线失败：' + (e?.message || e), 'error')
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
    if (!bindExtId.trim()) {
      notify('请先填写外部 IM 账号 ID（OpenID / UserID）', 'error')
      return
    }
    try {
      await apiJSON(`/api/v1/users/${bindUser}/im-bindings`, {
        method: 'POST',
        body: JSON.stringify({ platform: bindPlat, external_user_id: bindExtId.trim() }),
      })
      setBindExtId('')
      notify('三端 IM 身份映射已绑定')
      loadEnterpriseData()
    } catch (e: any) {
      notify('绑定 IM 账号失败：' + (e?.message || '请稍后重试'), 'error')
    }
  }

  async function removeIMBinding(userId: string, bindId: string) {
    try {
      await apiJSON(`/api/v1/users/${userId}/im-bindings/${bindId}`, { method: 'DELETE' })
      notify('已解除该 IM 账号绑定')
      loadEnterpriseData()
    } catch (e: any) {
      notify('解绑 IM 账号失败：' + (e?.message || '请稍后重试'), 'error')
    }
  }

  async function createDepartment() {
    if (!newDeptName.trim()) {
      notify('请先填写部门名称', 'error')
      return
    }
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
      notify('创建部门失败：' + (e?.message || e), 'error')
    }
  }

  async function deleteDepartment(d: DepartmentItem) {
    try {
      await apiJSON(`/api/v1/departments/${d.id}`, { method: 'DELETE' })
      if (orgDeptFilter === d.id) setOrgDeptFilter('')
      notify(`已删除部门「${d.name}」`)
      onReloadGlobal()
    } catch (e: any) {
      notify(e?.message || '删除部门失败', 'error')
    }
  }

  async function createUser() {
    if (!nuUsername.trim() || !nuDisplay.trim()) {
      notify('请填写用户名和员工姓名', 'warning')
      return
    }
    const pwCheck = validatePasswordStrength(nuPassword.trim())
    if (!pwCheck.ok) {
      notify('初始登录密码不符合规范：' + pwCheck.error, 'warning')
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
      notify('创建员工失败：' + (e?.message || e), 'error')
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
      notify('更新失败：' + (e?.message || e), 'error')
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
      notify(e?.message || '删除员工失败', 'error')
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
    notify('已下载企业员工名册 CSV 模板')
  }

  async function submitRosterCSV() {
    if (!csvText.trim()) {
      notify('请先粘贴或上传花名册 CSV 内容', 'error')
      return
    }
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
      notify('批量导入失败：' + (e?.message || e), 'error')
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
    if (secretVal) setChannelSecrets((p) => ({ ...p, [ch.platform]: '' }))
    if (outURLVal) setChannelOutboundURLs((p) => ({ ...p, [ch.platform]: '' }))
    if (outSignVal) setChannelOutboundSigns((p) => ({ ...p, [ch.platform]: '' }))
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
      notify('联调失败：' + (e?.message || e), 'error')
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
      a.resource_id.toLowerCase().includes(auditKeyword.toLowerCase()),
  )

  const orgColumns: ColumnsType<UserItem> = [
    {
      title: '员工姓名',
      key: 'name',
      width: 165,
      render: (_: any, u) => (
        <div>
          <div className="font-medium text-[#1F2329]">{u.display_name}</div>
          <div className="max-w-[155px] truncate text-[11px] text-[#8F959E]" title={`@${u.username} ${u.email || ''}`}>
            @{u.username}
          </div>
        </div>
      ),
    },
    {
      title: '部门 / 角色',
      key: 'dept_role',
      width: 190,
      render: (_: any, u) => {
        if (editUserId === u.id) {
          return (
            <Space size={4} wrap>
              <Select
                size="small"
                className="w-28"
                value={editDeptId}
                onChange={(v) => setEditDeptId(v)}
                options={departments.map((d) => ({ value: d.id, label: d.name }))}
              />
              <Select
                size="small"
                className="w-24"
                value={editRole}
                onChange={(v) => setEditRole(v)}
                options={[
                  { value: 'member', label: '成员' },
                  { value: 'dept_admin', label: '部门主管' },
                  { value: 'super_admin', label: '企业超管' },
                ]}
              />
            </Space>
          )
        }
        return (
          <Space size={6} wrap>
            <span className="text-xs text-[#4E5969]">{u.department_name}</span>
            <Tag color={u.role === 'super_admin' ? 'gold' : u.role === 'dept_admin' ? 'processing' : 'default'} variant="filled" className="m-0 text-[10.5px]">
              {u.role === 'super_admin' ? '超管' : u.role === 'dept_admin' ? '主管' : '成员'}
            </Tag>
          </Space>
        )
      },
    },
    {
      title: '月度额度',
      key: 'budget',
      width: 175,
      render: (_: any, u) => {
        if (editUserId === u.id) {
          return (
            <Space size={4}>
              <InputNumber
                size="small"
                min={0}
                step={1000}
                className="w-24 font-mono"
                value={editBudget}
                onChange={(v) => setEditBudget(Number(v) || 0)}
              />
              <span className="text-[11px] text-[#8F959E]">积分</span>
            </Space>
          )
        }
        const pct = Math.min(100, Math.round((u.used_budget_usd / Math.max(u.monthly_budget_usd, 1)) * 100))
        return (
          <div>
            <div className="font-mono text-[11px] text-[#1F2329]">
              {formatCredits(usdToCredits(u.used_budget_usd))} / {formatCredits(usdToCredits(u.monthly_budget_usd))}
            </div>
            <div className="mt-0.5 w-24">
              <Progress
                percent={pct}
                size="small"
                showInfo={false}
                strokeColor={pct >= 85 ? '#D97706' : '#0D9468'}
              />
            </div>
          </div>
        )
      },
    },
    {
      title: '飞书 / 钉钉 / 企微',
      key: 'im_bindings',
      render: (_: any, u) => (
        <div className="flex flex-wrap gap-1">
          {(u.im_bindings || []).length === 0 ? (
            <span className="text-xs text-[#8F959E]">未绑定</span>
          ) : (
            u.im_bindings.map((b) => (
              <Tag
                key={b.id}
                closable
                variant="filled"
                className="m-0 inline-flex items-center gap-1 font-mono text-[10.5px]"
                onClose={(e) => {
                  e.preventDefault()
                  removeIMBinding(u.id, b.id)
                }}
              >
                <BrandIcon brand={detectChannelBrand(b.platform)} size={11} />
                <span className="max-w-[110px] truncate">{b.external_user_id}</span>
              </Tag>
            ))
          )}
        </div>
      ),
    },
    {
      title: '操作与状态',
      key: 'actions',
      align: 'right',
      width: 210,
      render: (_: any, u) => {
        const isEditingRow = editUserId === u.id
        if (pwUserId === u.id) {
          return (
            <Space size={4}>
              <Input.Password
                id={`org-pw-input-${u.id}`}
                size="small"
                className="w-32"
                value={pwInput}
                onChange={(e) => setPwInput(e.target.value)}
                placeholder="8-32位字母数字"
              />
              <Button type="primary" size="small" onClick={() => saveUserPassword(u.id)}>
                存
              </Button>
              <Button
                size="small"
                onClick={() => {
                  setPwUserId('')
                  setPwInput('')
                }}
              >
                取消
              </Button>
            </Space>
          )
        }
        return (
          <Space size={6}>
            {isEditingRow ? (
              <>
                <Button type="primary" size="small" onClick={() => saveEditUser(u.id)}>
                  保存
                </Button>
                <Button size="small" onClick={() => setEditUserId('')}>
                  取消
                </Button>
              </>
            ) : (
              <Button
                type="link"
                size="small"
                icon={<EditOutlined />}
                className="px-1"
                onClick={() => {
                  setEditUserId(u.id)
                  setEditDeptId(u.department_id || 'dept-root')
                  setEditRole(u.role)
                  setEditBudget(Math.round(usdToCredits(u.monthly_budget_usd)))
                }}
              >
                编辑
              </Button>
            )}
            <Badge
              status={u.status === 'active' ? 'success' : 'error'}
              text={<span className="text-xs">{u.status === 'active' ? '在职' : '停权'}</span>}
            />
            <ActionMenu
              ariaLabel={`更多操作 ${u.display_name}`}
              items={[
                {
                  label: (u as any).has_password ? '重置登录密码' : '设置登录密码',
                  icon: <KeyOutlined />,
                  onClick: () => {
                    setPwUserId(u.id)
                    setPwInput('')
                  },
                },
                ...(u.status === 'active'
                  ? [
                      {
                        label: '强制踢下线（作废令牌）',
                        icon: <ReloadOutlined />,
                        onClick: () => revokeUserSessions(u),
                      },
                    ]
                  : []),
                ...(u.status === 'active' && u.id !== 'user-admin'
                  ? [
                      {
                        label: '离职停权与资产交接',
                        icon: <UserDeleteOutlined />,
                        onClick: async () => {
                          setOffboardUser(u)
                          setOffboardReceipt(null)
                          setOffboardSuccessorId(users.find((x) => x.id !== u.id && x.status === 'active')?.id || '')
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
                  icon: <UserDeleteOutlined />,
                  danger: u.status === 'active',
                  dividerBefore: true,
                  onClick: () => toggleUserStatus(u),
                },
                ...(u.id !== 'user-admin'
                  ? [
                      {
                        label: '彻底删除员工账号',
                        icon: <DeleteOutlined />,
                        danger: true,
                        onClick: () => deleteUser(u),
                      },
                    ]
                  : []),
              ]}
            />
          </Space>
        )
      },
    },
  ]

  const auditColumns: ColumnsType<AuditLogItem> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 165,
      render: (t: string) => <span className="font-mono text-[11px] text-[#646A73]">{new Date(t).toLocaleString()}</span>,
    },
    {
      title: '操作人',
      dataIndex: 'actor_name',
      width: 130,
      render: (name: string) => <span className="font-medium text-[#1F2329]">{name}</span>,
    },
    {
      title: '来源端',
      dataIndex: 'channel',
      width: 110,
      render: (ch: string) => (
        <Tag variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px] uppercase">
          <BrandIcon brand={detectChannelBrand(ch)} size={11} />
          {ch}
        </Tag>
      ),
    },
    {
      title: '审计动作',
      dataIndex: 'action',
      width: 185,
      render: (act: string) => {
        const isSec = SEC_SET.has(act)
        return (
          <Tooltip title={act}>
            <Tag color={isSec ? 'error' : 'success'} variant="filled" className="m-0">
              {ACTION_LABELS[act] || act}
            </Tag>
          </Tooltip>
        )
      },
    },
    {
      title: '目标资源',
      key: 'resource',
      width: 210,
      ellipsis: true,
      render: (_: any, a) => (
        <span className="font-mono text-xs text-[#4E5969]" title={`${a.resource_type}/${a.resource_id}`}>
          {a.resource_type}/{a.resource_id}
        </span>
      ),
    },
    {
      title: '上下文摘要',
      dataIndex: 'detail',
      ellipsis: true,
      render: (detail: any) => {
        const str = detail && typeof detail === 'object' ? JSON.stringify(detail) : String(detail || '')
        return (
          <span className="font-mono text-[11px] text-[#8F959E]" title={str}>
            {str && str !== '{}' ? str : '—'}
          </span>
        )
      },
    },
  ]

  return (
    <div className="dock-page">
      {contextHolder}

      <PageHeader title={meta.title} subtitle={meta.subtitle} />

      {/* ==================== MODELS ==================== */}
      {section === 'models' && (
        <div className="space-y-4">
          <SurfaceCard title={<span className="text-sm font-semibold text-[#1F2329]">添加模型供应方</span>}>
            <Row gutter={[10, 10]} align="middle">
              <Col xs={24} sm={8} lg={4}>
                <Input
                  id="ent-model-name"
                  name="model_name"
                  aria-label="模型名称"
                  value={mName}
                  onChange={(e) => setMName(e.target.value)}
                  placeholder="名称（如 DeepSeek V4）"
                />
              </Col>
              <Col xs={24} sm={8} lg={5}>
                <Input
                  id="ent-model-base-url"
                  name="model_base_url"
                  aria-label="模型 Base URL"
                  className="font-mono text-xs"
                  value={mBase}
                  onChange={(e) => setMBase(e.target.value)}
                  placeholder="Base URL"
                />
              </Col>
              <Col xs={24} sm={8} lg={4}>
                <Input
                  id="ent-model-id"
                  name="model_id"
                  aria-label="Model ID"
                  className="font-mono text-xs"
                  value={mModelId}
                  onChange={(e) => setMModelId(e.target.value)}
                  placeholder="Model ID"
                />
              </Col>
              <Col xs={24} sm={8} lg={4}>
                <Input.Password
                  id="ent-model-api-key"
                  name="model_api_key"
                  aria-label="模型 API Key"
                  autoComplete="new-password"
                  value={mKey}
                  onChange={(e) => setMKey(e.target.value)}
                  placeholder="API Key (AES加密)"
                />
              </Col>
              <Col xs={12} sm={4} lg={2}>
                <InputNumber
                  id="ent-model-in-price"
                  className="w-full font-mono"
                  step={0.01}
                  min={0}
                  value={parseFloat(mInPrice) || 0}
                  onChange={(v) => setMInPrice(String(v ?? 0))}
                  placeholder="输入$/1M"
                />
              </Col>
              <Col xs={12} sm={4} lg={2}>
                <InputNumber
                  id="ent-model-out-price"
                  className="w-full font-mono"
                  step={0.01}
                  min={0}
                  value={parseFloat(mOutPrice) || 0}
                  onChange={(v) => setMOutPrice(String(v ?? 0))}
                  placeholder="输出$/1M"
                />
              </Col>
              <Col xs={24} sm={8} lg={3}>
                <Button type="primary" block icon={<PlusOutlined />} onClick={addModel}>
                  添加模型
                </Button>
              </Col>
            </Row>
          </SurfaceCard>

          <Row gutter={[16, 16]}>
            {models.map((m) => (
              <Col key={m.id} xs={24} md={12}>
                <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <Space size={10}>
                        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#F3FAF7] text-[#0B7A56]">
                          <ApiOutlined />
                        </div>
                        <div>
                          <Space size={6}>
                            <span className="text-sm font-semibold text-[#1F2329]">{m.name}</span>
                            {m.is_default && (
                              <Tag color="success" variant="filled" className="m-0">
                                默认
                              </Tag>
                            )}
                          </Space>
                          <div className="font-mono text-xs text-[#8F959E]">{m.model_id}</div>
                        </div>
                      </Space>
                      <Button size="small" icon={<ThunderboltOutlined />} onClick={() => testModel(m.id)}>
                        连通测试
                      </Button>
                    </div>

                    <div className="flex items-center justify-between rounded-md bg-[#F8F9FB] px-3 py-2 font-mono text-xs text-[#4E5969]">
                      <span className="truncate">{m.base_url}</span>
                      <span className="ml-2 shrink-0 text-[#0B7A56]">
                        ${(m.input_price_per_1m ?? 0.28).toFixed(2)} / ${(m.output_price_per_1m ?? 0.42).toFixed(2)} per 1M
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className={m.has_api_key ? 'text-[#0B7A56]' : 'text-[#D97706]'}>
                        {m.has_api_key
                          ? `API Key 已加密托管 (${m.masked_api_key})`
                          : '尚未填入 API Key（当前自动走本地沙箱演示模式）'}
                      </span>
                      {testResult[m.id] && <Tag color="processing" variant="filled" className="m-0">{testResult[m.id]}</Tag>}
                    </div>
                  </div>
                </Card>
              </Col>
            ))}
          </Row>
        </div>
      )}

      {/* ==================== MODULES ==================== */}
      {section === 'modules' && (
        <div className="space-y-4">
          <Row gutter={[16, 16]}>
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
                <Col key={item.key} xs={24} md={12}>
                  <SurfaceCard
                    title={
                      <Space size={6}>
                        <AppstoreOutlined className="text-[#0D9468]" />
                        <span className="text-sm font-semibold text-[#1F2329]">{item.title}</span>
                      </Space>
                    }
                    className="h-full"
                  >
                    <p className="mb-3 text-xs leading-relaxed text-[#646A73]">{item.desc}</p>
                    <Radio.Group
                      optionType="button"
                      buttonStyle="solid"
                      size="small"
                      value={cfg.active}
                      onChange={(e) =>
                        setModules((prev) => ({
                          ...prev,
                          [item.key]: { ...cfg, active: e.target.value },
                        }))
                      }
                      options={(cfg.options || []).map((opt: string) => ({
                        value: opt,
                        label: <span className="font-mono text-xs">{opt}</span>,
                      }))}
                    />
                  </SurfaceCard>
                </Col>
              )
            })}
          </Row>

          <div>
            <Button type="primary" icon={<SaveOutlined />} onClick={saveModules}>
              保存模块空间热插拔配置
            </Button>
          </div>
        </div>
      )}

      {/* ==================== CHANNELS (MaxKB Clean Tabbed Studio) ==================== */}
      {section === 'channels' &&
        (() => {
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
            <Tabs
              defaultActiveKey="im-config"
              items={[
                {
                  key: 'im-config',
                  label: '三端 IM 接入配置',
                  children: (
                    <div className="space-y-4">
                      {/* Action Strip */}
                      <SurfaceCard bodyPadding="12px 16px">
                        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                          <Space size={8} wrap>
                            <span className="font-semibold text-[#1F2329]">三端办公群融合接入</span>
                            <Tag color="success" variant="filled" className="m-0">
                              飞书 / 钉钉免公网 IP
                            </Tag>
                            <span className="hidden text-[#646A73] md:inline">
                              选择下方任意平台展开双栏配置，密钥自动 AES-256 加密托管
                            </span>
                          </Space>
                          <Space size={8}>
                            <Button size="small" onClick={() => setShowImGuide((v) => !v)}>
                              {showImGuide ? '收起接入指引' : '3 分钟接入指引'}
                            </Button>
                            <Button
                              size="small"
                              icon={<SafetyCertificateOutlined />}
                              loading={triHealthBusy}
                              onClick={async () => {
                                setTriHealthBusy(true)
                                try {
                                  const res = await apiJSON<any>('/api/v1/channels/health-check', { method: 'POST' })
                                  setTriHealthRes(res)
                                  notify(`三端 IM 巡检完成：${res.ready_count}/${res.total_count} 端已就绪`)
                                } catch (e: any) {
                                  notify('三端巡检失败：' + (e?.message || '请稍后重试'), 'error')
                                } finally {
                                  setTriHealthBusy(false)
                                }
                              }}
                            >
                              一键巡检三端状态
                            </Button>
                          </Space>
                        </div>

                        {showImGuide && (
                          <>
                            <Divider className="my-3" />
                            <Row gutter={[12, 12]} className="text-xs">
                              <Col xs={24} md={8}>
                                <div className="rounded-md bg-[#F8F9FB] p-3">
                                  <Space size={6} className="font-semibold text-[#1F2329]">
                                    <BrandIcon brand="feishu" size={16} />
                                    <span>1. 飞书自建应用</span>
                                  </Space>
                                  <p className="mt-1.5 mb-0 leading-relaxed text-[#646A73]">
                                    飞书开放平台创建企业自建应用 → 开启机器人能力 → 事件订阅选「使用长连接接收事件」→ 填入 App ID / Secret。
                                  </p>
                                </div>
                              </Col>
                              <Col xs={24} md={8}>
                                <div className="rounded-md bg-[#F8F9FB] p-3">
                                  <Space size={6} className="font-semibold text-[#1F2329]">
                                    <BrandIcon brand="dingtalk" size={16} />
                                    <span>2. 钉钉企业应用</span>
                                  </Space>
                                  <p className="mt-1.5 mb-0 leading-relaxed text-[#646A73]">
                                    钉钉开放平台新建内部应用 → 消息接收模式选「Stream 模式」→ 复制 Client ID / Secret 填入即可免公网接入。
                                  </p>
                                </div>
                              </Col>
                              <Col xs={24} md={8}>
                                <div className="rounded-md bg-[#F8F9FB] p-3">
                                  <Space size={6} className="font-semibold text-[#1F2329]">
                                    <BrandIcon brand="wecom" size={16} />
                                    <span>3. 企业微信机器人</span>
                                  </Space>
                                  <p className="mt-1.5 mb-0 leading-relaxed text-[#646A73]">
                                    企微管理后台新建自建应用或群机器人 → 粘贴 Webhook 地址做主动推送与审批卡片，或在下方绑定回调接收群聊提问。
                                  </p>
                                </div>
                              </Col>
                            </Row>
                          </>
                        )}

                        {triHealthRes && (
                          <>
                            <Divider className="my-3" />
                            <Row gutter={[12, 12]}>
                              {triHealthRes.items.map((it) => (
                                <Col key={it.platform} xs={24} md={8}>
                                  <div className="flex items-start gap-2.5 rounded-md bg-[#F8F9FB] p-3 text-xs">
                                    <BrandIcon brand={detectChannelBrand(it.platform)} size={18} withBadge />
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-semibold text-[#1F2329]">{it.label}</span>
                                        <Tag
                                          color={it.status === 'ready' ? 'success' : it.status === 'partial' ? 'warning' : 'default'}
                                          variant="filled"
                                          className="m-0"
                                        >
                                          {it.status === 'ready' ? '已就绪' : it.status === 'partial' ? '部分配置' : '待接入'}
                                        </Tag>
                                      </div>
                                      <div className="text-[11px] text-[#646A73]">
                                        已绑定 {it.bound_users} 人 · {it.missing_items.length > 0 ? it.missing_items.slice(0, 2).join(' / ') : '核心参数齐全'}
                                      </div>
                                    </div>
                                  </div>
                                </Col>
                              ))}
                            </Row>
                          </>
                        )}
                      </SurfaceCard>

                      {/* 3 Platform Selector Cards */}
                      <Row gutter={[12, 12]}>
                        {channels.map((item) => {
                          const isSelected = item.platform === selectedPlat
                          const info = bridgePlatforms.find((b) => b.platform === item.platform)
                          const lcState = info?.longconn?.state || 'stopped'
                          const isConnected = lcState === 'connected'
                          return (
                            <Col key={item.id} xs={24} md={8}>
                              <Card
                                size="small"
                                variant="outlined"
                                hoverable
                                onClick={() => setActiveChannelPlat(item.platform)}
                                className={`shadow-none transition ${
                                  isSelected ? 'border-[#0D9468] bg-[#F3FAF7]' : 'border-[#EAECEF] bg-white'
                                }`}
                                styles={{ body: { padding: 14 } }}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-3">
                                    <BrandIcon brand={detectChannelBrand(item.platform)} size={22} withBadge />
                                    <div className="min-w-0">
                                      <div className="truncate text-sm font-semibold text-[#1F2329]">{item.name}</div>
                                      <div className="mt-0.5 text-xs text-[#646A73]">
                                        绑定 {info?.bound_count ?? 0} 人 · 会话 {info?.session_count ?? 0} 次
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 flex-col items-end gap-1">
                                    <Badge
                                      status={isConnected ? 'success' : item.enabled ? 'processing' : 'default'}
                                      text={
                                        <span className="text-xs">
                                          {isConnected ? '长连接在线' : item.enabled ? '已启用' : '未启用'}
                                        </span>
                                      }
                                    />
                                    <span className="text-[11px] text-[#8F959E]">
                                      {item.platform === 'wecom' ? '智能机器人' : '免公网长连接'}
                                    </span>
                                  </div>
                                </div>
                              </Card>
                            </Col>
                          )
                        })}
                      </Row>

                      {/* Single-Platform Configuration Studio */}
                      {ch && (
                        <SurfaceCard
                          title={
                            <Space size={10}>
                              <BrandIcon brand={detectChannelBrand(ch.platform)} size={20} withBadge />
                              <span>{ch.name} 接入配置</span>
                              <Tag variant="filled" className="m-0 font-normal">
                                {ch.platform === 'wecom' ? 'Webhook / 回调模式' : '免公网 IP 长连接'}
                              </Tag>
                            </Space>
                          }
                          extra={
                            <Space size={8}>
                              <span className="text-xs text-[#4E5969]">启用该渠道</span>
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
                            </Space>
                          }
                        >
                          <Row gutter={[24, 16]} className="text-xs">
                            {/* Left: Core Credentials */}
                            <Col xs={24} lg={12}>
                              <div className="space-y-3.5">
                                <div className="font-semibold text-[#1F2329]">一、应用凭证与默认智能体</div>
                                <div>
                                  <label htmlFor={`ch-${ch.platform}-app-id`} className="mb-1.5 block font-medium text-[#4E5969]">
                                    App ID / Bot ID
                                  </label>
                                  <Input
                                    id={`ch-${ch.platform}-app-id`}
                                    name={`ch_${ch.platform}_app_id`}
                                    className="font-mono"
                                    value={ch.app_id}
                                    onChange={(e) => {
                                      const next = [...channels]
                                      next[activeIdx] = { ...ch, app_id: e.target.value }
                                      setChannels(next)
                                    }}
                                    placeholder="cli_a1b2c3... / dingxxxx"
                                  />
                                </div>
                                <div>
                                  <label htmlFor={`ch-${ch.platform}-secret`} className="mb-1.5 block font-medium text-[#4E5969]">
                                    应用密钥 / 验签密钥（AES-256 加密托管）
                                  </label>
                                  <Input.Password
                                    id={`ch-${ch.platform}-secret`}
                                    name={`ch_${ch.platform}_secret`}
                                    autoComplete="new-password"
                                    className="font-mono"
                                    value={channelSecrets[ch.platform] || ''}
                                    onChange={(e) => setChannelSecrets((p) => ({ ...p, [ch.platform]: e.target.value }))}
                                    placeholder={ch.has_secret ? `已加密托管 (${ch.masked_secret || '••••'})，留空不修改` : '填入平台 App Secret 或签名密钥'}
                                  />
                                </div>
                                <Row gutter={12}>
                                  <Col xs={24} sm={12}>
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
                                  </Col>
                                  <Col xs={24} sm={12}>
                                    <div className="mb-1.5 font-medium text-[#4E5969]">版本路由策略</div>
                                    <Select
                                      id={`ch-${ch.platform}-version-policy`}
                                      className="w-full"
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
                                  </Col>
                                </Row>
                              </div>
                            </Col>

                            {/* Right: Outbound Webhook & LongConn */}
                            <Col xs={24} lg={12}>
                              <div className="space-y-3.5">
                                <div className="font-semibold text-[#1F2329]">二、群机器人推送与实时运行态</div>
                                <div>
                                  <label htmlFor={`ch-${ch.platform}-outbound-url`} className="mb-1.5 block font-medium text-[#4E5969]">
                                    群机器人主动推送 Webhook（自动化日报 / 审批与告警卡片）
                                  </label>
                                  <Input
                                    id={`ch-${ch.platform}-outbound-url`}
                                    name={`ch_${ch.platform}_outbound_url`}
                                    autoComplete="off"
                                    className="font-mono"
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
                                  />
                                </div>
                                {ch.platform !== 'wecom' && (
                                  <div>
                                    <label htmlFor={`ch-${ch.platform}-outbound-sign`} className="mb-1.5 block font-medium text-[#4E5969]">
                                      群机器人加签密钥 Sign Secret（可选 · HMAC-SHA256）
                                    </label>
                                    <Input.Password
                                      id={`ch-${ch.platform}-outbound-sign`}
                                      name={`ch_${ch.platform}_outbound_sign`}
                                      autoComplete="new-password"
                                      className="font-mono"
                                      value={channelOutboundSigns[ch.platform] || ''}
                                      onChange={(e) => setChannelOutboundSigns((p) => ({ ...p, [ch.platform]: e.target.value }))}
                                      placeholder={ch.has_outbound_sign ? '已加密托管签名密钥，留空不修改' : '若群机器人开启加签安全设置，填入密钥'}
                                    />
                                  </div>
                                )}

                                <div className="space-y-2.5 rounded-md bg-[#F8F9FB] p-3">
                                  <div className="flex items-center justify-between text-xs text-[#646A73]">
                                    <span>回调地址（Webhook Endpoint）</span>
                                    <Button
                                      type="link"
                                      size="small"
                                      icon={<CopyOutlined />}
                                      className="h-auto p-0 text-xs"
                                      onClick={async () => {
                                        const u = `${window.location.origin}/api/v1/channels/${ch.platform}/webhook`
                                        const ok = await copyTextReliable(u)
                                        notify(ok ? `已复制 ${ch.name} Webhook 回调地址` : '复制失败，请手动选中复制')
                                      }}
                                    >
                                      复制地址
                                    </Button>
                                  </div>
                                  <div className="truncate rounded bg-white px-2.5 py-1.5 font-mono text-xs text-[#4E5969]">
                                    /api/v1/channels/{ch.platform}/webhook
                                  </div>

                                  {(ch.platform === 'feishu' || ch.platform === 'dingtalk') &&
                                    (() => {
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
                                        <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-3 py-2">
                                          <Space size={8}>
                                            <Badge
                                              status={
                                                state === 'connected'
                                                  ? 'success'
                                                  : state === 'error'
                                                    ? 'error'
                                                    : runningLC
                                                      ? 'processing'
                                                      : 'default'
                                              }
                                              text={<span className="text-xs font-medium">{stateLabel}</span>}
                                            />
                                            {lc?.endpoint_host && (
                                              <span className="font-mono text-[11px] text-[#0B7A56]">{lc.endpoint_host}</span>
                                            )}
                                          </Space>
                                          <Button
                                            size="small"
                                            danger={runningLC}
                                            loading={longConnBusy === ch.platform}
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
                                                notify(`${ch.name} 长连接操作失败：` + (e?.message || e), 'error')
                                              } finally {
                                                setLongConnBusy('')
                                              }
                                            }}
                                          >
                                            {runningLC ? '停止长连接' : '启动长连接'}
                                          </Button>
                                        </div>
                                      )
                                    })()}
                                </div>

                                {channelTestRes[ch.platform] && (
                                  <Alert
                                    type={channelTestRes[ch.platform].ok ? 'success' : 'warning'}
                                    showIcon
                                    title={channelTestRes[ch.platform].message}
                                  />
                                )}
                              </div>
                            </Col>
                          </Row>

                          <Divider className="my-4" />

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Space size={8}>
                              <Button
                                icon={<ThunderboltOutlined />}
                                loading={channelTesting === ch.platform}
                                onClick={() => testChannelConnection(ch)}
                              >
                                连通真测
                              </Button>
                              <Button
                                icon={<SendOutlined />}
                                loading={channelSending === ch.platform}
                                onClick={() => sendChannelTestCard(ch)}
                              >
                                推送测试卡片
                              </Button>
                            </Space>
                            <Button type="primary" icon={<SaveOutlined />} onClick={() => saveChannel(ch)}>
                              保存 {ch.name} 配置
                            </Button>
                          </div>
                        </SurfaceCard>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'im-sim-broadcast',
                  label: '实时联调与群公告广播',
                  children: (
                    <div className="space-y-4">
                      {/* Tri-IM Live Fusion Simulator */}
                      <SurfaceCard
                        title={
                          <Space size={8}>
                            <ThunderboltOutlined className="text-[#0D9468]" />
                            <span className="text-sm font-semibold text-[#1F2329]">
                              三端 IM 融合实时联调台（飞书 · 钉钉 · 企业微信）
                            </span>
                          </Space>
                        }
                        extra={
                          <Segmented
                            size="small"
                            value={simPlat}
                            onChange={(val) => {
                              const pid = val as 'feishu' | 'dingtalk' | 'wecom'
                              setSimPlat(pid)
                              const defaults = {
                                feishu: 'ou_demo_leo_feishu',
                                dingtalk: 'staff_demo_leo_dt',
                                wecom: 'wo_demo_leo_wecom',
                              }
                              const firstBind = bridgePlatforms.find((b) => b.platform === pid)?.bindings?.[0]?.external_user_id
                              setSimExtId(firstBind || defaults[pid])
                              setSimResult(null)
                              setCardDecisionMsg('')
                            }}
                            options={[
                              { value: 'feishu', label: '飞书 Feishu' },
                              { value: 'dingtalk', label: '钉钉 DingTalk' },
                              { value: 'wecom', label: '企业微信 WeCom' },
                            ]}
                          />
                        }
                      >
                        <div className="space-y-3 text-xs">
                          <Row gutter={[12, 12]} align="bottom">
                            <Col xs={24} md={8}>
                              <label htmlFor="im-sim-ext-id" className="mb-1 block font-medium text-[#4E5969]">
                                发送人外部账号 ID
                              </label>
                              <Space.Compact className="w-full">
                                <Input
                                  id="im-sim-ext-id"
                                  className="font-mono"
                                  value={simExtId}
                                  onChange={(e) => setSimExtId(e.target.value)}
                                  placeholder="ou_demo_leo_feishu"
                                />
                                <Select
                                  className="w-32"
                                  placeholder="快捷选人"
                                  value={undefined}
                                  onChange={(v) => v && setSimExtId(v)}
                                  options={[
                                    ...(bridgePlatforms.find((b) => b.platform === simPlat)?.bindings || []).map((b: any) => ({
                                      value: b.external_user_id,
                                      label: `${b.display_name} (${b.status === 'disabled' ? '已停权' : b.department_name})`,
                                    })),
                                    { value: 'ext_unknown_guest_999', label: '未绑定外部访客' },
                                  ]}
                                />
                              </Space.Compact>
                            </Col>
                            <Col xs={24} md={11}>
                              <label htmlFor="im-sim-message" className="mb-1 block font-medium text-[#4E5969]">
                                模拟在 IM 群/私聊 @企坞 发送的消息
                              </label>
                              <Input
                                id="im-sim-message"
                                value={simText}
                                onChange={(e) => setSimText(e.target.value)}
                                placeholder="输入员工在飞书/钉钉/企微里问的问题..."
                              />
                            </Col>
                            <Col xs={24} md={5}>
                              <Button
                                type="primary"
                                block
                                icon={<ThunderboltOutlined />}
                                loading={simBusy}
                                onClick={() => runIMSimulation()}
                              >
                                发送 IM 消息
                              </Button>
                            </Col>
                          </Row>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Space size={6} wrap>
                              <span className="text-[#8F959E]">一键场景：</span>
                              <Button
                                size="small"
                                disabled={simBusy}
                                onClick={() => {
                                  setSimText('查询公司 2026 年北京出差住宿上限和餐补标准')
                                  runIMSimulation({ text: '查询公司 2026 年北京出差住宿上限和餐补标准', realAgent: true })
                                }}
                              >
                                实弹查差旅制度 (Eino+RAG)
                              </Button>
                              <Button
                                size="small"
                                disabled={simBusy}
                                onClick={() =>
                                  runIMSimulation({
                                    text: '申请将大客户 SKU-2026-PRO 折扣由 9.5 折调整为 8.8 折',
                                    testApproval: true,
                                  })
                                }
                              >
                                模拟发送审批卡片
                              </Button>
                              <Button
                                size="small"
                                danger
                                disabled={simBusy}
                                onClick={() => {
                                  setSimExtId('ext_unknown_guest_999')
                                  runIMSimulation({ extId: 'ext_unknown_guest_999', text: '查询公司财务机密', realAgent: false })
                                }}
                              >
                                测未绑定账号拦截
                              </Button>
                            </Space>
                            <Checkbox
                              id="im-sim-real-agent"
                              checked={simRealAgent}
                              onChange={(e) => setSimRealAgent(e.target.checked)}
                            >
                              <span className="text-xs text-[#4E5969]">真实调用 Eino 大模型与知识库（关闭则极速干跑）</span>
                            </Checkbox>
                          </div>

                          {simResult && (
                            <div className="space-y-3 rounded-md bg-[#F8F9FB] p-3.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <Space size={8} wrap>
                                  <Tag color={simResult.blocked ? 'error' : 'success'} variant="filled" className="m-0">
                                    {simResult.blocked ? `安全拦截 (${simResult.block_reason})` : '身份校验与桥接通过'}
                                  </Tag>
                                  {simResult.resolved_user?.found && (
                                    <span className="text-[#4E5969]">
                                      <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">
                                        {simResult.resolved_user.external_user_id}
                                      </code>{' '}
                                      → <strong>{simResult.resolved_user.display_name}</strong>（{simResult.resolved_user.department_name}）
                                    </span>
                                  )}
                                  {simResult.session_id && (
                                    <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                                      {simResult.session_id}
                                    </Tag>
                                  )}
                                </Space>
                                {Array.isArray(simResult.tools_used) && simResult.tools_used.length > 0 && (
                                  <span className="text-[#0B7A56]">调用工具：{simResult.tools_used.join(' · ')}</span>
                                )}
                              </div>

                              {/* Native Card Visual Preview */}
                              <div className="overflow-hidden rounded-md border border-[#EAECEF] bg-white">
                                <div
                                  className={`flex items-center justify-between px-4 py-2 text-xs font-semibold text-white ${
                                    simResult.blocked
                                      ? 'bg-[#CF1322]'
                                      : simResult.approval_card
                                        ? 'bg-[#D97706]'
                                        : 'bg-[#0D9468]'
                                  }`}
                                >
                                  <Space size={6}>
                                    <SafetyCertificateOutlined />
                                    <span>
                                      {simResult.approval_card
                                        ? `${simResult.platform.toUpperCase()} 交互式审批卡片 · ${simResult.approval_card.Title}`
                                        : `CorpDock · ${simResult.platform.toUpperCase()} 原生卡片预览`}
                                    </span>
                                  </Space>
                                  <span className="font-mono text-[11px] opacity-85">
                                    {simResult.platform === 'feishu'
                                      ? 'Card Schema 2.0'
                                      : simResult.platform === 'dingtalk'
                                        ? 'ActionCard'
                                        : 'TemplateCard'}
                                  </span>
                                </div>
                                <div className="space-y-2.5 whitespace-pre-wrap p-4 text-xs leading-relaxed text-[#1F2329]">
                                  {simResult.approval_card ? (
                                    <>
                                      <div className="space-y-1 text-[#4E5969]">
                                        <div>
                                          <strong className="text-[#1F2329]">审批单号：</strong>
                                          <code className="font-mono">{simResult.approval_id}</code>
                                        </div>
                                        <div>
                                          <strong className="text-[#1F2329]">触发高危工具：</strong>
                                          <code className="font-mono text-[#D97706]">{simResult.approval_card.ActionName}</code>
                                        </div>
                                        <div>
                                          <strong className="text-[#1F2329]">申请人：</strong>
                                          {simResult.approval_card.RequesterID}
                                        </div>
                                        <div>
                                          <strong className="text-[#1F2329]">操作详情：</strong>
                                          {simResult.approval_card.Description}
                                        </div>
                                      </div>
                                      <Space size={8} className="pt-1">
                                        <Button
                                          type="primary"
                                          size="small"
                                          onClick={() => decideSimulatedIMCard(simResult.platform, simResult.approval_id, true)}
                                        >
                                          批准执行（模拟 IM 卡片点击）
                                        </Button>
                                        <Button
                                          size="small"
                                          danger
                                          onClick={() => decideSimulatedIMCard(simResult.platform, simResult.approval_id, false)}
                                        >
                                          拒绝拦截
                                        </Button>
                                      </Space>
                                      {cardDecisionMsg && <Alert type="success" showIcon title={cardDecisionMsg} />}
                                    </>
                                  ) : (
                                    <div>{simResult.reply_text}</div>
                                  )}
                                </div>
                              </div>

                              <Collapse
                                size="small"
                                items={[
                                  {
                                    key: 'payload',
                                    label: '查看平台原生下发卡片 JSON Payload（可直接对接飞书 / 钉钉 / 企微开放平台）',
                                    children: (
                                      <pre className="m-0 max-h-56 overflow-auto rounded-md bg-[#1F2329] p-3 font-mono text-[11px] text-[#A7F3D0]">
                                        {JSON.stringify(simResult.approval_card_payload || simResult.native_card_payload, null, 2)}
                                      </pre>
                                    ),
                                  },
                                ]}
                              />
                            </div>
                          )}
                        </div>
                      </SurfaceCard>

                      {/* Tri-IM Enterprise Announcement Broadcast Console */}
                      <SurfaceCard
                        title={
                          <Space size={8}>
                            <SendOutlined className="text-[#0D9468]" />
                            <span className="text-sm font-semibold text-[#1F2329]">企业三端办公群一键公告广播</span>
                          </Space>
                        }
                        extra={
                          <Space size={6} wrap>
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
                              <Button
                                key={tpl.label}
                                size="small"
                                onClick={() => {
                                  setBcTitle(tpl.title)
                                  setBcBody(tpl.body)
                                  setBcLevel(tpl.level)
                                }}
                              >
                                模板：{tpl.label}
                              </Button>
                            ))}
                          </Space>
                        }
                      >
                        <div className="space-y-3 text-xs">
                          <Row gutter={12}>
                            <Col xs={24} sm={16}>
                              <label htmlFor="im-bc-title" className="mb-1 block font-medium text-[#4E5969]">
                                公告标题 *
                              </label>
                              <Input
                                id="im-bc-title"
                                value={bcTitle}
                                onChange={(e) => setBcTitle(e.target.value)}
                                placeholder="如：2026 Q4 新报销制度已同步至企业 AI 知识库"
                              />
                            </Col>
                            <Col xs={24} sm={8}>
                              <label htmlFor="im-bc-level" className="mb-1 block font-medium text-[#4E5969]">
                                卡片色标
                              </label>
                              <Select
                                id="im-bc-level"
                                className="w-full"
                                value={bcLevel}
                                onChange={(v) => setBcLevel(v)}
                                options={[
                                  { value: 'info', label: '普通公告（蓝）' },
                                  { value: 'success', label: '上线喜报（绿）' },
                                  { value: 'warning', label: '重要提醒（橙）' },
                                ]}
                              />
                            </Col>
                          </Row>

                          <div>
                            <label htmlFor="im-bc-body" className="mb-1 block font-medium text-[#4E5969]">
                              公告正文（支持 Markdown）*
                            </label>
                            <Input.TextArea
                              id="im-bc-body"
                              rows={3}
                              value={bcBody}
                              onChange={(e) => setBcBody(e.target.value)}
                              placeholder="输入要广播到飞书/钉钉/企微办公群的正文内容..."
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <Space size={12} wrap>
                              <span className="font-medium text-[#4E5969]">目标群渠道：</span>
                              <Checkbox.Group
                                value={bcPlats}
                                onChange={(vals) => setBcPlats(vals as string[])}
                                options={[
                                  { value: 'feishu', label: '飞书群' },
                                  { value: 'dingtalk', label: '钉钉群' },
                                  { value: 'wecom', label: '企微群' },
                                ]}
                              />
                            </Space>
                            <Space size={8}>
                              <Button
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
                                    notify('预演失败：' + (e?.message || '请检查超管权限'), 'error')
                                  } finally {
                                    setBcBusy(false)
                                  }
                                }}
                              >
                                预演检查
                              </Button>
                              <Popconfirm
                                title={`确认向已选的 ${bcPlats.length} 个办公群渠道立即广播公告？`}
                                okText="立即推送"
                                cancelText="取消"
                                onConfirm={async () => {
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
                                    notify('广播失败：' + (e?.message || '未知错误'), 'error')
                                  } finally {
                                    setBcBusy(false)
                                  }
                                }}
                              >
                                <Button
                                  type="primary"
                                  icon={<SendOutlined />}
                                  loading={bcBusy}
                                  disabled={!bcTitle.trim() || !bcBody.trim() || bcPlats.length === 0}
                                >
                                  立即广播推送
                                </Button>
                              </Popconfirm>
                            </Space>
                          </div>

                          {bcResult && (
                            <Alert
                              type="success"
                              showIcon
                              title={
                                bcResult.dry_run
                                  ? `预演结果：${bcResult.ready_count}/${bcResult.total_count} 个渠道已配置出站 Webhook`
                                  : `推送回执：成功 ${bcResult.sent_count} · 未配置跳过 ${bcResult.skipped_count} · 失败 ${bcResult.failed_count}`
                              }
                              description={
                                <Space size={6} wrap className="mt-1">
                                  {bcResult.dry_run
                                    ? (bcResult.platforms || []).map((pl: any) => (
                                        <Tag key={pl.platform} color={pl.ready ? 'success' : 'warning'} variant="filled" className="m-0">
                                          {pl.label}：{pl.ready ? '就绪' : '未配出站 Webhook'}
                                        </Tag>
                                      ))
                                    : (bcResult.results || []).map((r: any) => (
                                        <Tag
                                          key={r.platform}
                                          color={r.status === 'success' ? 'success' : r.status === 'skipped' ? 'default' : 'error'}
                                          variant="filled"
                                          className="m-0"
                                        >
                                          {r.platform}: {r.message || r.status}
                                        </Tag>
                                      ))}
                                </Space>
                              }
                            />
                          )}
                        </div>
                      </SurfaceCard>
                    </div>
                  ),
                },
                {
                  key: 'web-embed',
                  label: `网页嵌入渠道 (${embedChannels.length})`,
                  children: (
                    <SurfaceCard
                      title={
                        <Space size={8}>
                          <GlobalOutlined className="text-[#0D9468]" />
                          <span className="text-sm font-semibold text-[#1F2329]">网页嵌入渠道（支持接入内网门户与 OA 页面）</span>
                        </Space>
                      }
                    >
                      <div className="space-y-4">
                        <div className="rounded-md bg-[#F8F9FB] p-3">
                          <Row gutter={[10, 10]} align="middle">
                            <Col xs={24} sm={8} lg={4}>
                              <Input
                                id="embed-channel-name"
                                aria-label="网页嵌入渠道名称"
                                value={embName}
                                onChange={(e) => setEmbName(e.target.value)}
                                placeholder="渠道名（如官网售前助手）"
                              />
                            </Col>
                            <Col xs={24} sm={8} lg={4}>
                              <Select
                                id="embed-channel-agent"
                                className="w-full"
                                value={embAgentId}
                                onChange={(v) => setEmbAgentId(v)}
                                options={[
                                  { value: '', label: '通用全能企业助手（默认）' },
                                  ...agents.map((a) => ({ value: a.id, label: a.name })),
                                ]}
                              />
                            </Col>
                            <Col xs={24} sm={8} lg={4}>
                              <Input
                                id="embed-channel-title"
                                aria-label="挂件标题"
                                value={embTitle}
                                onChange={(e) => setEmbTitle(e.target.value)}
                                placeholder="挂件标题"
                              />
                            </Col>
                            <Col xs={24} sm={12} lg={5}>
                              <Input
                                id="embed-channel-welcome"
                                aria-label="挂件欢迎语"
                                value={embWelcome}
                                onChange={(e) => setEmbWelcome(e.target.value)}
                                placeholder="欢迎语"
                              />
                            </Col>
                            <Col xs={12} sm={6} lg={3}>
                              <div className="flex items-center gap-1.5">
                                <input
                                  id="embed-channel-color"
                                  aria-label="挂件主题色"
                                  type="color"
                                  value={embColor}
                                  onChange={(e) => setEmbColor(e.target.value)}
                                  className="h-8 w-10 shrink-0 cursor-pointer rounded border border-[#D9D9D9] bg-white p-0.5"
                                />
                                <InputNumber
                                  id="embed-channel-rate"
                                  className="w-full font-mono"
                                  min={5}
                                  max={300}
                                  value={embRate}
                                  onChange={(v) => setEmbRate(Number(v) || 30)}
                                />
                              </div>
                            </Col>
                            <Col xs={12} sm={6} lg={4}>
                              <Button
                                type="primary"
                                block
                                icon={<PlusOutlined />}
                                onClick={async () => {
                                  if (!embName.trim()) {
                                    notify('请先填写网页嵌入渠道名称', 'error')
                                    document.getElementById('embed-channel-name')?.focus()
                                    return
                                  }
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
                                    notify('创建嵌入渠道失败：' + (e?.message || '未知错误'), 'error')
                                  }
                                }}
                              >
                                新建嵌入渠道
                              </Button>
                            </Col>
                          </Row>
                        </div>

                        {embedChannels.length === 0 ? (
                          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无网页嵌入渠道" />
                        ) : (
                          <Row gutter={[12, 12]}>
                            {embedChannels.map((ec) => {
                              const previewUrl = `${window.location.origin}/embed/${ec.id}?token=${encodeURIComponent(ec.publish_token)}`
                              return (
                                <Col key={ec.id} xs={24} md={12}>
                                  <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none" styles={{ body: { padding: 14 } }}>
                                    <div className="space-y-2.5 text-xs">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <Space size={8}>
                                          <span
                                            className="inline-block h-3 w-3 rounded-full"
                                            style={{ backgroundColor: ec.primary_color || '#0D9468' }}
                                          />
                                          <span className="font-semibold text-[#1F2329]">{ec.name}</span>
                                          <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                                            {ec.id}
                                          </Tag>
                                        </Space>
                                        <span className="text-[11px] text-[#8F959E]">
                                          限流 {ec.rate_limit_per_min}/min · 会话 {ec.total_sessions} · 消息 {ec.total_messages}
                                        </span>
                                      </div>

                                      <div className="text-[11px] text-[#4E5969]">
                                        锁定智能体：<span className="font-medium text-[#1F2329]">{ec.agent_name || ec.agent_id || '通用全能企业助手'}</span>
                                        {' · '}凭证：
                                        <code className="ml-1 rounded bg-[#F8F9FB] px-1.5 py-0.5 text-[#0B7A56]">{ec.publish_token}</code>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-2 pt-1">
                                        <Button size="small" type="primary" ghost icon={<ExportOutlined />} href={previewUrl} target="_blank">
                                          独立窗口实测
                                        </Button>
                                        <Button size="small" icon={<CodeOutlined />} onClick={() => setCodePreviewChannel(ec)}>
                                          嵌入代码
                                        </Button>
                                        <Button
                                          size="small"
                                          icon={<ReloadOutlined />}
                                          onClick={async () => {
                                            try {
                                              await apiJSON(`/api/v1/embed-channels/${ec.id}/rotate-token`, { method: 'POST' })
                                              notify('em_ 嵌入凭证已轮换，旧凭证立即失效')
                                              loadEnterpriseData()
                                            } catch (err: any) {
                                              notify(err?.message || '轮换嵌入凭证失败', 'error')
                                            }
                                          }}
                                        >
                                          轮换 Token
                                        </Button>
                                        <Popconfirm
                                          title={`确认删除嵌入渠道「${ec.name}」？`}
                                          okText="删除"
                                          cancelText="取消"
                                          okButtonProps={{ danger: true }}
                                          onConfirm={async () => {
                                            try {
                                              await apiJSON(`/api/v1/embed-channels/${ec.id}`, { method: 'DELETE' })
                                              notify('嵌入渠道已删除')
                                              loadEnterpriseData()
                                            } catch (err: any) {
                                              notify(err?.message || '删除嵌入渠道失败', 'error')
                                            }
                                          }}
                                        >
                                          <Button
                                            size="small"
                                            danger
                                            type="text"
                                            className="ml-auto"
                                            aria-label={`删除嵌入渠道 ${ec.name}`}
                                            icon={<DeleteOutlined />}
                                          />
                                        </Popconfirm>
                                      </div>
                                    </div>
                                  </Card>
                                </Col>
                              )
                            })}
                          </Row>
                        )}

                        {codePreviewChannel && (
                          <div className="rounded-md bg-[#1F2329] p-4 text-xs text-[#E5E7EB]">
                            <div className="mb-2 flex items-center justify-between">
                              <span className="font-semibold text-white">一键复制嵌入代码 · {codePreviewChannel.name}</span>
                              <Space size={8}>
                                <Button
                                  size="small"
                                  type="primary"
                                  icon={<CopyOutlined />}
                                  onClick={async () => {
                                    const snippet = `<iframe src="${window.location.origin}/embed/${codePreviewChannel.id}?token=${codePreviewChannel.publish_token}" width="420" height="640" style="border:none;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,0.12);" allow="clipboard-write"></iframe>`
                                    const ok = await copyTextReliable(snippet)
                                    notify(ok ? 'iframe 嵌入代码已复制' : '复制失败，请手动选中复制')
                                  }}
                                >
                                  复制代码
                                </Button>
                                <Button size="small" onClick={() => setCodePreviewChannel(null)}>
                                  关闭
                                </Button>
                              </Space>
                            </div>
                            <pre className="m-0 overflow-x-auto font-mono text-[11px] text-[#6EE7B7]">
{`<iframe
  src="${window.location.origin}/embed/${codePreviewChannel.id}?token=${codePreviewChannel.publish_token}"
  width="420" height="640"
  style="border:none;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,0.12);"
></iframe>`}
                            </pre>
                          </div>
                        )}
                      </div>
                    </SurfaceCard>
                  ),
                },
              ]}
            />
          )
        })()}

      {/* ==================== ORG & 3-IM (MaxKB Left Dept Sidebar + Right User Table) ==================== */}
      {section === 'org' && (
        <div className="space-y-4">
          <Row gutter={[16, 16]}>
            {/* Left: Department Tree / Sidebar */}
            <Col xs={24} lg={6}>
              <SurfaceCard
                title={<span className="text-sm font-semibold text-[#1F2329]">企业部门 ({departments.length})</span>}
                extra={
                  !showAddDept ? (
                    <Button size="small" type="link" icon={<PlusOutlined />} className="px-1" onClick={() => setShowAddDept(true)}>
                      新建
                    </Button>
                  ) : null
                }
              >
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setOrgDeptFilter('')}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-md border-0 px-3 py-2 text-left text-xs transition ${
                      orgDeptFilter === '' ? 'bg-[#EEF7F3] font-semibold text-[#0B7A56]' : 'bg-transparent text-[#4E5969] hover:bg-[#F5F6F8]'
                    }`}
                  >
                    <span>全部部门</span>
                    <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                      {users.length} 人
                    </Tag>
                  </button>

                  {departments.map((d) => {
                    const members = users.filter((u) => u.department_id === d.id)
                    const activeCnt = members.filter((u) => u.status === 'active').length
                    const totalBudget = members.reduce((acc, u) => acc + (u.monthly_budget_usd || 0), 0)
                    const usedBudget = members.reduce((acc, u) => acc + (u.used_budget_usd || 0), 0)
                    const usedPct = totalBudget > 0 ? Math.min(100, Math.round((usedBudget / totalBudget) * 100)) : 0
                    const isSelected = orgDeptFilter === d.id
                    return (
                      <div
                        key={d.id}
                        onClick={() => setOrgDeptFilter(isSelected ? '' : d.id)}
                        className={`cursor-pointer rounded-md px-3 py-2 text-xs transition ${
                          isSelected ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'hover:bg-[#F5F6F8]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className={`truncate ${isSelected ? 'font-semibold' : 'font-medium text-[#1F2329]'}`}>{d.name}</span>
                          <Space size={4} onClick={(e) => e.stopPropagation()}>
                            <span className="font-mono text-[11px] text-[#8F959E]">
                              {activeCnt}/{members.length}
                            </span>
                            {d.id !== 'dept-root' && (
                              <Popconfirm
                                title={`确定删除部门「${d.name}」？`}
                                okText="删除"
                                cancelText="取消"
                                okButtonProps={{ danger: true }}
                                onConfirm={() => deleteDepartment(d)}
                              >
                                <Button
                                  type="text"
                                  size="small"
                                  danger
                                  aria-label={`删除部门 ${d.name}`}
                                  icon={<DeleteOutlined className="text-[11px]" />}
                                  className="h-5 w-5 p-0"
                                />
                              </Popconfirm>
                            )}
                          </Space>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10.5px] text-[#8F959E]">
                          <span className="truncate font-mono">
                            {formatCredits(usdToCredits(usedBudget))} / {formatCredits(usdToCredits(totalBudget))}
                          </span>
                          <span className="font-mono">{usedPct}%</span>
                        </div>
                        <Progress
                          percent={members.length > 0 ? Math.max(usedPct, 2) : 0}
                          size="small"
                          showInfo={false}
                          strokeColor={usedPct >= 80 ? '#D97706' : '#0D9468'}
                          className="m-0 leading-none"
                        />
                      </div>
                    )
                  })}

                  {showAddDept && (
                    <div className="space-y-2 rounded-md bg-[#F8F9FB] p-2.5 pt-2">
                      <Input
                        id="org-new-dept-name"
                        size="small"
                        autoFocus
                        value={newDeptName}
                        onChange={(e) => setNewDeptName(e.target.value)}
                        onPressEnter={createDepartment}
                        placeholder="输入新部门名称..."
                      />
                      <Space size={6}>
                        <Button type="primary" size="small" onClick={createDepartment}>
                          保存
                        </Button>
                        <Button size="small" onClick={() => setShowAddDept(false)}>
                          取消
                        </Button>
                      </Space>
                    </div>
                  )}
                </div>
              </SurfaceCard>
            </Col>

            {/* Right: User Table + IM Binding */}
            <Col xs={24} lg={18}>
              <div className="space-y-4">
                <SurfaceCard
                  title={
                    <Input
                      id="org-user-search"
                      aria-label="搜索员工姓名、邮箱或部门"
                      allowClear
                      size="small"
                      prefix={<SearchOutlined className="text-[#8F959E]" />}
                      value={orgKeyword}
                      onChange={(e) => setOrgKeyword(e.target.value)}
                      placeholder="搜索姓名 / 邮箱 / 部门..."
                      className="w-56 font-normal"
                    />
                  }
                  extra={
                    <Space size={8} wrap>
                      <Dropdown
                        menu={{
                          items: [
                            {
                              key: 'export-csv',
                              icon: <DownloadOutlined />,
                              label: '导出花名册 CSV',
                              disabled: filteredOrgUsers.length === 0,
                              onClick: () => {
                                const csv = buildOrgRosterCSV(filteredOrgUsers)
                                const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                                const url = URL.createObjectURL(blob)
                                const a = document.createElement('a')
                                a.href = url
                                a.download = `corpdock-org-roster-${new Date().toISOString().slice(0, 10)}.csv`
                                a.click()
                                URL.revokeObjectURL(url)
                                notify(`已导出 ${filteredOrgUsers.length} 位员工花名册与配额 CSV`)
                              },
                            },
                            {
                              key: 'import-csv',
                              icon: <UploadOutlined />,
                              label: '花名册 CSV 批量导入',
                              onClick: () => {
                                setCsvResult(null)
                                setShowImportCSV(true)
                              },
                            },
                          ],
                        }}
                      >
                        <Button size="small">
                          花名册导入/导出 <DownOutlined className="text-[10px]" />
                        </Button>
                      </Dropdown>
                      <Button
                        size="small"
                        onClick={() => {
                          setObDept(departments[0]?.id || 'dept-root')
                          setObDisplay('')
                          setObUsername('')
                          setObEmail('')
                          setObRole('member')
                          setObBudget(20000)
                          setObAutoPw(true)
                          setObFeishuId('')
                          setObDingtalkId('')
                          setObWecomId('')
                          setObResult(null)
                          setShowOnboardPack(true)
                        }}
                      >
                        入职一键配齐
                      </Button>
                      <Button
                        type="primary"
                        size="small"
                        icon={<UserAddOutlined />}
                        onClick={() => {
                          setNuDept(departments[0]?.id || 'dept-root')
                          setShowAddUser(true)
                        }}
                      >
                        新增员工
                      </Button>
                    </Space>
                  }
                  bodyPadding={0}
                >
                  {selectedUserIds.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F3FAF7] px-4 py-2.5 text-xs">
                      <Space size={8} wrap>
                        <span className="font-semibold text-[#0B7A56]">已勾选 {selectedUserIds.length} 位员工</span>
                        <Select
                          size="small"
                          className="w-36"
                          value={batchDeptId}
                          onChange={(v) => setBatchDeptId(v)}
                          options={[
                            { value: '', label: '保持原部门' },
                            ...departments.map((d) => ({ value: d.id, label: `调至：${d.name}` })),
                          ]}
                        />
                        <InputNumber
                          size="small"
                          min={0}
                          step={1000}
                          className="w-44"
                          value={batchBudgetStr === '' ? null : Number(batchBudgetStr)}
                          onChange={(v) => setBatchBudgetStr(v === null ? '' : String(v))}
                          placeholder="统一月度积分(留空不变)"
                        />
                      </Space>
                      <Space size={8}>
                        <Button
                          type="primary"
                          size="small"
                          loading={batchTransferBusy}
                          disabled={!batchDeptId && batchBudgetStr.trim() === ''}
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
                              notify('批量调整失败：' + (e?.message || e), 'error')
                            } finally {
                              setBatchTransferBusy(false)
                            }
                          }}
                        >
                          确认批量生效
                        </Button>
                        <Button size="small" onClick={() => setSelectedUserIds([])}>
                          取消
                        </Button>
                      </Space>
                    </div>
                  )}

                  <Table<UserItem>
                    rowKey="id"
                    size="small"
                    columns={orgColumns}
                    dataSource={filteredOrgUsers}
                    scroll={{ x: 820 }}
                    rowSelection={{
                      selectedRowKeys: selectedUserIds,
                      onChange: (keys) => setSelectedUserIds(keys as string[]),
                    }}
                    pagination={{
                      pageSize: 10,
                      size: 'small',
                      showSizeChanger: true,
                      pageSizeOptions: ['10', '20', '50'],
                      showTotal: (t) => `共 ${t} 位员工`,
                    }}
                  />
                </SurfaceCard>

                {/* Compact Quick IM Identity Binding Card */}
                <SurfaceCard
                  title={
                    <Space size={6}>
                      <LinkOutlined className="text-[#0D9468]" />
                      <span className="text-xs font-semibold text-[#1F2329]">绑定员工三端 IM 外部身份</span>
                    </Space>
                  }
                  bodyPadding="12px 16px"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <SearchableSelect
                      id="org-bind-user"
                      ariaLabel="选择要绑定的企业员工"
                      size="sm"
                      className="w-52"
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
                    <Segmented
                      size="small"
                      value={bindPlat}
                      onChange={(v) => setBindPlat(v as 'feishu' | 'dingtalk' | 'wecom')}
                      options={[
                        {
                          value: 'feishu',
                          label: (
                            <span className="inline-flex items-center gap-1">
                              <BrandIcon brand="feishu" size={12} />
                              飞书
                            </span>
                          ),
                        },
                        {
                          value: 'dingtalk',
                          label: (
                            <span className="inline-flex items-center gap-1">
                              <BrandIcon brand="dingtalk" size={12} />
                              钉钉
                            </span>
                          ),
                        },
                        {
                          value: 'wecom',
                          label: (
                            <span className="inline-flex items-center gap-1">
                              <BrandIcon brand="wecom" size={12} />
                              企微
                            </span>
                          ),
                        },
                      ]}
                    />
                    <Input
                      id="org-bind-ext-id"
                      aria-label="外部 IM 账号 ID"
                      className="min-w-[180px] flex-1 font-mono text-xs"
                      value={bindExtId}
                      onChange={(e) => setBindExtId(e.target.value)}
                      placeholder="外部 open_id / staff_id / userid"
                    />
                    <Button icon={<LinkOutlined />} onClick={addIMBinding}>
                      绑定账号
                    </Button>
                  </div>
                </SurfaceCard>
              </div>
            </Col>
          </Row>

          {/* Offboarding Modal */}
          <Modal
            open={!!offboardUser}
            destroyOnHidden
            width={540}
            title={
              <Space size={8}>
                <UserDeleteOutlined className="text-[#CF1322]" />
                <span>员工离职停权与 AI 资产交接</span>
              </Space>
            }
            onCancel={() => setOffboardUser(null)}
            footer={
              offboardReceipt ? (
                <Button type="primary" onClick={() => setOffboardUser(null)}>
                  完成关闭
                </Button>
              ) : (
                <Space size={8}>
                  <Button onClick={() => setOffboardUser(null)}>取消</Button>
                  <Button
                    type="primary"
                    danger
                    loading={offboardBusy}
                    onClick={async () => {
                      if (!offboardUser) return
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
                        notify('离职交接失败：' + (e?.message || '请稍后重试'), 'error')
                      } finally {
                        setOffboardBusy(false)
                      }
                    }}
                  >
                    确认停权并完成交接
                  </Button>
                </Space>
              )
            }
          >
            {offboardReceipt ? (
              <Alert
                type="success"
                showIcon
                title={`已完成「${offboardReceipt.user_name}」的离职停权与资产交接`}
                description={
                  <ul className="mt-2 mb-0 list-disc space-y-1 pl-4 text-xs">
                    <li>Web 与飞书/钉钉/企业微信访问权限已瞬时锁定</li>
                    <li>
                      历史对话与生成文件交接：{offboardReceipt.sessions_transferred} 组会话
                      {offboardReceipt.handover_name ? ` → 已移交至 ${offboardReceipt.handover_name}` : '（未选择移交）'}
                    </li>
                    <li>
                      已自动吊销外部分享链接 {offboardReceipt.shares_revoked} 条、API 密钥 {offboardReceipt.keys_revoked} 把
                    </li>
                    <li>全过程已记入不可篡改企业安全审计日志</li>
                  </ul>
                }
              />
            ) : offboardUser ? (
              <div className="space-y-4 pt-2 text-xs">
                <Alert
                  type="warning"
                  showIcon
                  title={`即将离职停权：${offboardUser.display_name}（${offboardUser.department_name || '默认部门'}）`}
                  description={
                    offboardPreview
                      ? `名下待处理资产：${offboardPreview.sessions_count} 组历史对话 · ${offboardPreview.artifacts_count} 份生成文件 · ${offboardPreview.active_shares_count} 条有效分享 · ${offboardPreview.active_keys_count} 把 API 密钥 · ${offboardPreview.im_bindings_count} 个办公群绑定`
                      : '正在盘点该员工名下的对话、文件与分享资产...'
                  }
                />

                <div>
                  <div className="mb-1.5 font-medium text-[#1F2329]">历史对话与生成文件交接给哪位在职同事（推荐）</div>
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

                <div className="space-y-2.5 rounded-md bg-[#F8F9FB] p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span>自动作废该员工创建的所有外部分享链接（防离职后资料外泄）</span>
                    <Switch
                      id="offboard-revoke-shares"
                      ariaLabel="自动作废外部分享链接"
                      size="sm"
                      checked={offboardRevokeShares}
                      onChange={setOffboardRevokeShares}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span>自动吊销该员工名下的所有 API 访问密钥</span>
                    <Switch
                      id="offboard-revoke-keys"
                      ariaLabel="自动吊销 API 访问密钥"
                      size="sm"
                      checked={offboardRevokeKeys}
                      onChange={setOffboardRevokeKeys}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="offboard-reason" className="mb-1.5 block font-medium text-[#1F2329]">
                    离职交接备注（写入安全审计日志，选填）
                  </label>
                  <Input
                    id="offboard-reason"
                    value={offboardReason}
                    onChange={(e) => setOffboardReason(e.target.value)}
                    placeholder="如：员工正常离职，客户方案与合同分析记录交接给部门主管"
                  />
                </div>
              </div>
            ) : null}
          </Modal>

          {/* New-Hire 1-Click Onboarding Pack Modal */}
          <Modal
            open={showOnboardPack}
            destroyOnHidden
            width={580}
            title="新员工入职一键配齐"
            onCancel={() => setShowOnboardPack(false)}
            footer={
              obResult ? (
                <Button type="primary" onClick={() => setShowOnboardPack(false)}>
                  完成关闭
                </Button>
              ) : (
                <Space size={8}>
                  <Button onClick={() => setShowOnboardPack(false)}>取消</Button>
                  <Button
                    type="primary"
                    loading={obBusy}
                    disabled={!obDisplay.trim()}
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
                        notify('入职配齐失败：' + (e?.message || '请检查账号是否重复'), 'error')
                      } finally {
                        setObBusy(false)
                      }
                    }}
                  >
                    一键建号并生成欢迎包
                  </Button>
                </Space>
              )
            }
          >
            {!obResult ? (
              <div className="space-y-3.5 pt-2 text-xs">
                <Alert
                  type="info"
                  showIcon
                  title="一次表单同时完成：建账号 + 自动生成 12 位初始密码 + 绑部门权限/月度额度 + 绑三端 IM + 生成《AI 入职欢迎包》。"
                />
                <Row gutter={[12, 12]}>
                  <Col xs={24} sm={12}>
                    <label htmlFor="ob-display" className="mb-1 block font-medium text-[#4E5969]">
                      员工姓名 *
                    </label>
                    <Input id="ob-display" value={obDisplay} onChange={(e) => setObDisplay(e.target.value)} placeholder="例如：林晓明" />
                  </Col>
                  <Col xs={24} sm={12}>
                    <label htmlFor="ob-username" className="mb-1 block font-medium text-[#4E5969]">
                      登录账号（留空自动生成）
                    </label>
                    <Input id="ob-username" className="font-mono" value={obUsername} onChange={(e) => setObUsername(e.target.value)} placeholder="例如：linxm" />
                  </Col>
                  <Col xs={24} sm={12}>
                    <label htmlFor="ob-email" className="mb-1 block font-medium text-[#4E5969]">
                      企业邮箱
                    </label>
                    <Input id="ob-email" value={obEmail} onChange={(e) => setObEmail(e.target.value)} placeholder="linxm@company.com" />
                  </Col>
                  <Col xs={24} sm={12}>
                    <label htmlFor="ob-dept" className="mb-1 block font-medium text-[#4E5969]">
                      所属部门
                    </label>
                    <Select
                      id="ob-dept"
                      className="w-full"
                      value={obDept}
                      onChange={setObDept}
                      options={departments.map((d) => ({ value: d.id, label: d.name }))}
                    />
                  </Col>
                  <Col xs={24} sm={12}>
                    <label htmlFor="ob-role" className="mb-1 block font-medium text-[#4E5969]">
                      账号角色
                    </label>
                    <Select
                      id="ob-role"
                      className="w-full"
                      value={obRole}
                      onChange={(v) => setObRole(v)}
                      options={[
                        { value: 'member', label: '普通员工' },
                        { value: 'dept_admin', label: '部门主管' },
                      ]}
                    />
                  </Col>
                  <Col xs={24} sm={12}>
                    <label htmlFor="ob-budget" className="mb-1 block font-medium text-[#4E5969]">
                      月度 AI 积分额度上限
                    </label>
                    <InputNumber
                      id="ob-budget"
                      className="w-full font-mono"
                      min={1000}
                      max={5000000}
                      step={1000}
                      value={obBudget}
                      onChange={(v) => setObBudget(Number(v) || 20000)}
                    />
                  </Col>
                </Row>

                <Checkbox id="ob-auto-pw" checked={obAutoPw} onChange={(e) => setObAutoPw(e.target.checked)}>
                  自动生成 12 位随机初始强密码（展示一次并写入入职欢迎包）
                </Checkbox>

                <Collapse
                  size="small"
                  items={[
                    {
                      key: 'im',
                      label: '选填：同步绑定飞书 / 钉钉 / 企微员工 ID（开通群聊免登）',
                      children: (
                        <Row gutter={8}>
                          <Col span={8}>
                            <Input size="small" className="font-mono" value={obFeishuId} onChange={(e) => setObFeishuId(e.target.value)} placeholder="飞书 open_id" />
                          </Col>
                          <Col span={8}>
                            <Input size="small" className="font-mono" value={obDingtalkId} onChange={(e) => setObDingtalkId(e.target.value)} placeholder="钉钉 staffId" />
                          </Col>
                          <Col span={8}>
                            <Input size="small" className="font-mono" value={obWecomId} onChange={(e) => setObWecomId(e.target.value)} placeholder="企微 userid" />
                          </Col>
                        </Row>
                      ),
                    },
                  ]}
                />
              </div>
            ) : (
              <div className="space-y-3.5 pt-2 text-xs">
                <Alert
                  type="success"
                  showIcon
                  title={`已为「${obResult.display_name}」(@${obResult.username}) 完成入职配齐`}
                  description={
                    <Space size={8} wrap>
                      <span>部门：{obResult.department_name}</span>
                      <span>· 已开通知识库：{obResult.authorized_kbs?.length || 0} 个</span>
                      <span>· 可用助手：{obResult.authorized_agents?.length || 0} 个</span>
                      {obResult.temp_password && (
                        <Tag color="success" variant="filled" className="m-0 font-mono">
                          初始密码：{obResult.temp_password}
                        </Tag>
                      )}
                    </Space>
                  }
                />
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-medium text-[#1F2329]">《新员工 AI 入职欢迎包》（可直接粘贴发给对方）</span>
                    <Button
                      size="small"
                      icon={<CopyOutlined />}
                      onClick={async () => {
                        const ok = await copyTextReliable(obResult.welcome_markdown || '')
                        notify(ok ? '已复制《新员工 AI 入职欢迎包》，可直接发送给新同事' : '复制失败，请手动选中复制')
                      }}
                    >
                      一键复制欢迎包
                    </Button>
                  </div>
                  <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-[#F8F9FB] p-3 font-mono text-[11px] leading-relaxed text-[#1F2329]">
                    {obResult.welcome_markdown}
                  </pre>
                </div>
              </div>
            )}
          </Modal>

          {/* Add Single Employee Modal */}
          <Modal
            open={showAddUser}
            destroyOnHidden
            width={520}
            title="新增企业员工账号"
            onCancel={() => setShowAddUser(false)}
            onOk={createUser}
            okText="立即创建员工"
            cancelText="取消"
          >
            <Row gutter={[12, 12]} className="pt-2 text-xs">
              <Col xs={24} sm={12}>
                <label htmlFor="org-add-username" className="mb-1 block font-medium text-[#4E5969]">
                  登录用户名 *
                </label>
                <Input id="org-add-username" className="font-mono" value={nuUsername} onChange={(e) => setNuUsername(e.target.value)} placeholder="如：wangwu" />
              </Col>
              <Col xs={24} sm={12}>
                <label htmlFor="org-add-display-name" className="mb-1 block font-medium text-[#4E5969]">
                  员工姓名 *
                </label>
                <Input id="org-add-display-name" value={nuDisplay} onChange={(e) => setNuDisplay(e.target.value)} placeholder="如：王五 (研发工程师)" />
              </Col>
              <Col xs={24} sm={12}>
                <label htmlFor="org-add-email" className="mb-1 block font-medium text-[#4E5969]">
                  企业邮箱
                </label>
                <Input id="org-add-email" value={nuEmail} onChange={(e) => setNuEmail(e.target.value)} placeholder="wangwu@company.cn" />
              </Col>
              <Col xs={24} sm={12}>
                <label htmlFor="org-add-dept" className="mb-1 block font-medium text-[#4E5969]">
                  所属部门
                </label>
                <Select
                  id="org-add-dept"
                  className="w-full"
                  value={nuDept}
                  onChange={setNuDept}
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                />
              </Col>
              <Col xs={24} sm={12}>
                <label htmlFor="org-add-role" className="mb-1 block font-medium text-[#4E5969]">
                  权限角色
                </label>
                <Select
                  id="org-add-role"
                  className="w-full"
                  value={nuRole}
                  onChange={(v) => setNuRole(v)}
                  options={[
                    { value: 'member', label: '普通员工 (member)' },
                    { value: 'dept_admin', label: '部门主管 (dept_admin)' },
                    { value: 'super_admin', label: '企业超管 (super_admin)' },
                  ]}
                />
              </Col>
              <Col xs={24} sm={12}>
                <label htmlFor="org-add-budget" className="mb-1 block font-medium text-[#4E5969]">
                  月度积分熔断上限
                </label>
                <InputNumber
                  id="org-add-budget"
                  className="w-full font-mono"
                  min={0}
                  step={1000}
                  value={nuBudget}
                  onChange={(v) => setNuBudget(Number(v) || 0)}
                />
              </Col>
              <Col span={24}>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="org-add-password" className="font-medium text-[#4E5969]">
                    初始登录密码 *（8-32 位，需包含字母和数字）
                  </label>
                  <Button type="link" size="small" className="h-auto p-0 text-xs" onClick={() => setNuPassword(generateStrongPassword(12))}>
                    生成强密码
                  </Button>
                </div>
                <Input
                  id="org-add-password"
                  autoComplete="new-password"
                  className="font-mono"
                  value={nuPassword}
                  onChange={(e) => setNuPassword(e.target.value)}
                  placeholder="请输入或点击右上角生成 8-32 位含字母和数字的初始密码"
                />
              </Col>
            </Row>
          </Modal>

          {/* Batch CSV Roster Import Modal */}
          <Modal
            open={showImportCSV}
            destroyOnHidden
            width={640}
            title="企业花名册 CSV 批量导入（自动建部门 + 三端 IM 绑定）"
            onCancel={() => setShowImportCSV(false)}
            onOk={submitRosterCSV}
            confirmLoading={csvImporting}
            okText="立即导入花名册"
            cancelText="关闭"
            okButtonProps={{ disabled: !csvText.trim() }}
          >
            <div className="space-y-3 pt-2 text-xs">
              <Alert
                type="info"
                showIcon
                title="支持中/英表头：用户名、姓名、邮箱、部门、角色、月度预算、飞书ID、钉钉ID、企微ID"
                action={
                  <Button size="small" icon={<DownloadOutlined />} onClick={downloadRosterTemplate}>
                    下载模板 CSV
                  </Button>
                }
              />
              <input
                id="org-csv-file"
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
                className="block w-full text-xs text-[#4E5969] file:mr-3 file:rounded-md file:border-0 file:bg-[#EEF7F3] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#0B7A56]"
              />
              <Input.TextArea
                id="org-csv-textarea"
                rows={7}
                className="font-mono text-xs"
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={'用户名,姓名,邮箱,部门,角色,月度预算,飞书ID,钉钉ID,企微ID\nchenming,陈明,chenming@company.cn,研发中心,dept_admin,80,ou_xxx,,'}
              />
              {csvResult && (
                <Alert
                  type="success"
                  showIcon
                  title={`导入完成：新增 ${csvResult.created} 人 · 更新 ${csvResult.updated} 人 · 新建部门 ${csvResult.departments_created} 个 · 绑定 IM ${csvResult.bindings_created} 条`}
                  description={
                    csvResult.errors && csvResult.errors.length > 0 ? (
                      <ul className="mt-1 mb-0 list-disc pl-4 text-xs text-[#D97706]">
                        {csvResult.errors.slice(0, 5).map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ul>
                    ) : undefined
                  }
                />
              )}
            </div>
          </Modal>
        </div>
      )}

      {/* ==================== AUDIT LOGS ==================== */}
      {section === 'audit' &&
        (() => {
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
              {(auditAnomalies || auditRetention) && (
                <SurfaceCard bodyPadding="12px 16px">
                  <div className="space-y-2.5 text-xs">
                    {auditAnomalies && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Space size={6} wrap>
                          <span className="font-semibold text-[#1F2329]">近 7 日安全风控雷达</span>
                          <Tag
                            color={
                              auditAnomalies.risk_level === 'high'
                                ? 'error'
                                : auditAnomalies.risk_level === 'medium'
                                  ? 'warning'
                                  : 'success'
                            }
                            variant="filled"
                            className="m-0"
                          >
                            {auditAnomalies.risk_level === 'high'
                              ? '高关注'
                              : auditAnomalies.risk_level === 'medium'
                                ? '常规留痕'
                                : '低风险稳态'}
                            （{auditAnomalies.total_alerts} 条）
                          </Tag>
                          {auditAnomalies.breakdown.slice(0, 6).map((b) => (
                            <Button
                              key={b.action}
                              size="small"
                              type={auditKeyword === b.action ? 'primary' : 'default'}
                              ghost={auditKeyword === b.action}
                              danger={b.severity === 'high' && auditKeyword !== b.action}
                              onClick={() => setAuditKeyword(b.action)}
                            >
                              {b.label} ({b.count})
                            </Button>
                          ))}
                        </Space>
                        <Space size={8}>
                          {auditKeyword && (
                            <Button size="small" type="link" onClick={() => setAuditKeyword('')}>
                              清除筛选
                            </Button>
                          )}
                          <Button
                            size="small"
                            icon={<DownloadOutlined />}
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
                          >
                            导出风控周报
                          </Button>
                        </Space>
                      </div>
                    )}

                    {auditAnomalies && auditRetention && <Divider className="my-2" />}

                    {auditRetention && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#646A73]">
                        <Space size={16} wrap>
                          <span>
                            审计台账累计留存：<strong className="font-mono text-[#1F2329]">{auditRetention.total_logs.toLocaleString()}</strong> 条
                          </span>
                          <span>
                            覆盖周期：<strong className="font-mono text-[#0B7A56]">{auditRetention.retention_days} 天</strong>
                          </span>
                          <span>
                            近 30 天新增：<strong className="font-mono text-[#1F2329]">{auditRetention.logs_30d.toLocaleString()}</strong> 条（{auditRetention.distinct_actions} 类事件）
                          </span>
                        </Space>
                        {auditRetention.top_actors && auditRetention.top_actors.length > 0 && (
                          <Space size={4} wrap>
                            <span>活跃操作人：</span>
                            {auditRetention.top_actors.map((a) => (
                              <Tag key={a.actor} variant="filled" className="m-0 font-mono text-[10.5px]">
                                {a.actor} ({a.count})
                              </Tag>
                            ))}
                          </Space>
                        )}
                      </div>
                    )}
                  </div>
                </SurfaceCard>
              )}

              <FilterToolbar
                left={
                  <>
                    <Input
                      id="audit-filter-keyword"
                      aria-label="搜索审计日志操作人、动作或资源 ID"
                      allowClear
                      prefix={<SearchOutlined className="text-[#8F959E]" />}
                      value={auditKeyword}
                      onChange={(e) => setAuditKeyword(e.target.value)}
                      placeholder="按操作人、动作类型或资源 ID 筛选..."
                      className="w-72"
                    />
                    <Badge count={auditSecurityCount} size="small" overflowCount={99}>
                      <Button
                        danger={auditSecurityOnly}
                        type={auditSecurityOnly ? 'primary' : 'default'}
                        ghost={auditSecurityOnly}
                        icon={<WarningOutlined />}
                        onClick={() => setAuditSecurityOnly((v) => !v)}
                      >
                        仅看安全告警
                      </Button>
                    </Badge>
                    <Select
                      id="audit-filter-days"
                      className="w-28"
                      value={auditDays}
                      onChange={(v) => setAuditDays(v)}
                      options={[
                        { value: 0, label: '全部时间' },
                        { value: 1, label: '近 24 小时' },
                        { value: 7, label: '近 7 天' },
                        { value: 30, label: '近 30 天' },
                      ]}
                    />
                  </>
                }
                right={
                  <>
                    <span className="text-xs text-[#8F959E]">共 {filteredAudits.length} 条</span>
                    <Dropdown
                      menu={{
                        items: [
                          {
                            key: 'csv',
                            icon: <DownloadOutlined />,
                            label: '导出审计日志 CSV',
                            onClick: () =>
                              downloadWithAuth(
                                `/api/v1/audit/export?${buildExportQS('csv')}`,
                                `corpdock-audit-${new Date().toISOString().slice(0, 10)}.csv`,
                              )
                                .then(() => notify('企业审计日志 CSV 已导出（UTF-8 BOM）'))
                                .catch((e) => notify('导出失败：' + e.message, 'error')),
                          },
                          {
                            key: 'json',
                            icon: <DownloadOutlined />,
                            label: '导出审计日志 JSON',
                            onClick: () =>
                              downloadWithAuth(
                                `/api/v1/audit/export?${buildExportQS('json')}`,
                                `corpdock-audit-${new Date().toISOString().slice(0, 10)}.json`,
                              )
                                .then(() => notify('企业审计日志 JSON 已导出'))
                                .catch((e) => notify('导出失败：' + e.message, 'error')),
                          },
                        ],
                      }}
                    >
                      <Button icon={<DownloadOutlined />}>
                        导出日志 <DownOutlined className="text-[10px]" />
                      </Button>
                    </Dropdown>
                  </>
                }
              />

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[#8F959E]">快捷筛选：</span>
                {QUICK_FILTERS.map((qf) => {
                  const active = auditKeyword === qf.kw && !auditSecurityOnly
                  return (
                    <Button
                      key={qf.label}
                      size="small"
                      type={active ? 'primary' : 'default'}
                      ghost={active}
                      onClick={() => {
                        setAuditSecurityOnly(qf.sec)
                        setAuditKeyword(qf.kw)
                      }}
                    >
                      {qf.label}
                    </Button>
                  )
                })}
              </div>

              <SurfaceCard
                title={
                  <Space size={6}>
                    <CheckCircleOutlined className="text-[#0D9468]" />
                    <span className="text-sm font-semibold text-[#1F2329]">企业操作审计追踪（精确到秒）</span>
                  </Space>
                }
                extra={<span className="text-xs text-[#8F959E]">近 7 天高危安全与权限变更事件：{auditSecurityCount} 条</span>}
                bodyPadding={0}
              >
                <Table<AuditLogItem>
                  rowKey="id"
                  size="small"
                  columns={auditColumns}
                  dataSource={filteredAudits}
                  scroll={{ x: 860 }}
                  rowClassName={(record) => (SEC_SET.has(record.action) ? 'bg-[#FFF5F5]' : '')}
                  pagination={{
                    pageSize: 15,
                    size: 'small',
                    showSizeChanger: true,
                    pageSizeOptions: ['15', '30', '50'],
                    showTotal: (t) => `共 ${t} 条记录`,
                  }}
                />
              </SurfaceCard>
            </div>
          )
        })()}
    </div>
  )
}
