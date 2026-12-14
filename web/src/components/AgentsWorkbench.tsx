import { useEffect, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Clock,
  Copy,
  Download,
  Gauge,
  GitBranch,
  GitCompare,
  Globe,
  Hand,
  Info,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  AgentMetricsResp,
  AgentVersionItem,
  ChannelConfigItem,
  ConnectorItem,
  KBItem,
  ModelItem,
  RightPathToolSpec,
  SkillItem,
  apiJSON,
  formatMs,
} from '../lib/api'
import { parseAgentBlueprint, serializeAgentBlueprint } from '../lib/agentBlueprint'
import { paginateItems } from '../lib/pagination'
import {
  ActionMenu,
  BrandIcon,
  Pagination,
  SearchableSelect,
  Switch,
  detectChannelBrand,
  detectModelBrand,
} from './ui'
import type { BrandId } from './ui'
import {
  APPROVAL_POLICY_PRESETS,
  MAX_ITERATION_PRESETS,
  MUTATING_TOOL_OPTIONS,
  RUNTIME_SCENARIO_PRESETS,
  estimateAgentStaticContextBudget,
  estimateApproxTokens,
  formatTokenCount,
  inferModelContextWindow,
} from '../lib/agentRuntime'
import { applyCanaryPreset, computeTrafficSum } from '../lib/traceAnalytics'
import { ENTERPRISE_PROMPT_SNIPPETS, appendGuardrailSnippet } from '../lib/promptGuardrails'
import AgentChatPanel from './AgentChatPanel'
import { computeLineDiff } from '../lib/textDiff'

interface Props {
  agents: AgentItem[]
  models: ModelItem[]
  skills: SkillItem[]
  connectors: ConnectorItem[]
  kbs: KBItem[]
  channels: ChannelConfigItem[]
  currentUserRole?: string
  initialAgentId?: string
  onConsumedInitial?: () => void
  onStartChatWithAgent?: (agentId: string) => void
  onReload: () => void
}

const CHANNEL_LABEL_MAP: Record<string, string> = {
  web: '网页工作台',
  feishu: '飞书',
  dingtalk: '钉钉',
  wecom: '企微',
}

const AVATAR_COLORS = ['#0D9468', '#0EA5E9', '#059669', '#7C3AED', '#F59E0B', '#EC4899']

export default function AgentsWorkbench({
  agents,
  models,
  skills,
  connectors,
  kbs,
  channels,
  currentUserRole,
  initialAgentId,
  onConsumedInitial,
  onStartChatWithAgent,
  onReload,
}: Props) {
  const canManageAgents = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [agentViewMode, setAgentViewMode] = useState<'grid' | 'list'>('grid')
  const [dispatchChannels, setDispatchChannels] = useState<string[]>(['feishu', 'dingtalk', 'wecom'])
  const [dispatchNote, setDispatchNote] = useState('')
  const [dispatchBusy, setDispatchBusy] = useState(false)
  const [dispatchResult, setDispatchResult] = useState<{
    sent_count: number
    announcement_markdown: string
    results: Array<{ platform: string; platform_label: string; status: string; detail: string }>
  } | null>(null)
  const [dispatchCopied, setDispatchCopied] = useState(false)

  useEffect(() => {
    if (initialAgentId && agents.some((a) => a.id === initialAgentId)) {
      setSelectedId(initialAgentId)
      onConsumedInitial?.()
    }
  }, [initialAgentId, agents])
  const [search, setSearch] = useState('')
  const [agentPage, setAgentPage] = useState(1)
  const [agentPageSize, setAgentPageSize] = useState(10)
  const [agentScopeTab, setAgentScopeTab] = useState<'all' | 'fav' | 'company' | 'dept'>('all')
  const [agentSortBy, setAgentSortBy] = useState<'recent' | 'sessions' | 'name'>('recent')
  const [favAgentIds, setFavAgentIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('corpdock_fav_agents_v1')
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showAiDraftModal, setShowAiDraftModal] = useState(false)
  const [aiDraftPrompt, setAiDraftPrompt] = useState('')
  const [aiDrafting, setAiDrafting] = useState(false)
  const [aiCreating, setAiCreating] = useState(false)
  const [aiDraftResult, setAiDraftResult] = useState<{
    name: string
    description: string
    system_prompt: string
    welcome_message: string
    starter_prompts: string[]
    avatar_color: string
    kb_ids: string[]
    skill_ids: string[]
    enabled_tools: string[]
    sandbox_enabled: boolean
    source?: string
  } | null>(null)
  const [copiedId, setCopiedId] = useState('')

  function toggleFavAgent(id: string) {
    setFavAgentIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      try {
        localStorage.setItem('corpdock_fav_agents_v1', JSON.stringify(next))
      } catch {}
      return next
    })
  }

  async function generateAgentDraft() {
    const desc = aiDraftPrompt.trim()
    if (desc.length < 4 || aiDrafting) return
    setAiDrafting(true)
    try {
      const res = await apiJSON<any>('/api/v1/agents/draft', {
        method: 'POST',
        body: JSON.stringify({ description: desc }),
      })
      setAiDraftResult(res)
    } catch (e: any) {
      flash('生成配置失败：' + (e?.message || '请稍后重试'))
    } finally {
      setAiDrafting(false)
    }
  }

  async function confirmCreateFromDraft() {
    if (!aiDraftResult || !aiDraftResult.name.trim() || aiCreating) return
    setAiCreating(true)
    try {
      const created = await apiJSON<{ id: string }>('/api/v1/agents', {
        method: 'POST',
        body: JSON.stringify({
          name: aiDraftResult.name.trim(),
          avatar_color: aiDraftResult.avatar_color || '#0D9468',
          description: aiDraftResult.description,
          system_prompt: aiDraftResult.system_prompt,
          welcome_message: aiDraftResult.welcome_message,
          starter_prompts: aiDraftResult.starter_prompts || [],
          kb_ids: aiDraftResult.kb_ids || [],
          skill_ids: aiDraftResult.skill_ids || [],
          enabled_tools: aiDraftResult.enabled_tools || [],
          sandbox_enabled: aiDraftResult.sandbox_enabled,
          channels: ['web'],
          publish_scope: 'all',
        }),
      })
      setShowAiDraftModal(false)
      setAiDraftPrompt('')
      setAiDraftResult(null)
      onReload()
      if (created?.id) setSelectedId(created.id)
      flash(`已通过 AI 创建助手「${aiDraftResult.name.trim()}」`)
    } catch (e: any) {
      flash('创建失败：' + (e?.message || '请检查权限或重试'))
    } finally {
      setAiCreating(false)
    }
  }

  // Create Modal state
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState('#0D9468')
  const [newDesc, setNewDesc] = useState('')
  const [bindEnterprise, setBindEnterprise] = useState(true)

  // Detail View state
  const [detailTab, setDetailTab] = useState<'config' | 'versions' | 'channels' | 'access' | 'monitor'>('config')
  const [configSubTab, setConfigSubTab] = useState<'basic' | 'caps' | 'tools' | 'runtime' | 'sandbox'>('basic')

  // Editable agent form
  const selectedAgent = agents.find((a) => a.id === selectedId) || null
  const [toolCatalog, setToolCatalog] = useState<RightPathToolSpec[]>([])
  const [editModelId, setEditModelId] = useState('')
  const [editPrompt, setEditPrompt] = useState('')
  const [editWelcome, setEditWelcome] = useState('')
  const [editStarters, setEditStarters] = useState('')
  const [editSkills, setEditSkills] = useState<string[]>([])
  const [editConns, setEditConns] = useState<string[]>([])
  const [editKBs, setEditKBs] = useState<string[]>([])
  const [editChannels, setEditChannels] = useState<string[]>([])
  const [editEnabledTools, setEditEnabledTools] = useState<string[]>([])
  const [toolSearch, setToolSearch] = useState('')
  const [editMaxIter, setEditMaxIter] = useState(12)
  const [editApprovalPolicy, setEditApprovalPolicy] = useState<'auto_safe' | 'confirm_writes' | 'auto_all'>('auto_safe')
  const [editRequireApprovalTools, setEditRequireApprovalTools] = useState<string[]>([])
  const [editCompactionThreshold, setEditCompactionThreshold] = useState(75)
  const [editKeepRecentTurns, setEditKeepRecentTurns] = useState(4)
  const [editToolOutputMaxChars, setEditToolOutputMaxChars] = useState(6000)
  const [editToolTimeoutSec, setEditToolTimeoutSec] = useState(60)
  const [editEnableLoopGuard, setEditEnableLoopGuard] = useState(true)
  const [editTemperature, setEditTemperature] = useState(0.3)
  const [editMaxOutputTokens, setEditMaxOutputTokens] = useState(4096)
  const [editRAGTopK, setEditRAGTopK] = useState(6)
  const [editRerankMode, setEditRerankMode] = useState('auto')
  const [editEnableHyDE, setEditEnableHyDE] = useState(false)
  const [editSandbox, setEditSandbox] = useState(true)
  const [editNetPolicy, setEditNetPolicy] = useState('none')
  const [editPublishScope, setEditPublishScope] = useState('all')
  const [editAccess, setEditAccess] = useState({
    public_api_enabled: true,
    private_vpc_enabled: false,
    private_endpoint: '',
    a2a_enabled: true,
  })
  const [toast, setToast] = useState('')

  // Debug Chat right-pane state
  const [debugSessionId, setDebugSessionId] = useState('')
  const [debugEvents, setDebugEvents] = useState<AgentEvent[]>([])

  // Versions & Metrics state
  const [versions, setVersions] = useState<AgentVersionItem[]>([])
  const [showNewVerModal, setShowNewVerModal] = useState(false)
  const [newVerDesc, setNewVerDesc] = useState('')
  const [showTrafficModal, setShowTrafficModal] = useState(false)
  const [trafficWeights, setTrafficWeights] = useState<Record<string, number>>({})
  const [diffVersion, setDiffVersion] = useState<AgentVersionItem | null>(null)
  const [diffCompareId, setDiffCompareId] = useState<string>('current')
  const [diffTab, setDiffTab] = useState<'prompt' | 'manifest'>('prompt')
  const [diffOnlyChanges, setDiffOnlyChanges] = useState(false)
  const [rollingBackVer, setRollingBackVer] = useState(false)
  const [metrics, setMetrics] = useState<AgentMetricsResp | null>(null)
  const [monitorCategory, setMonitorCategory] = useState<'traffic' | 'cost' | 'latency' | 'quality'>('traffic')
  const [monitorRange, setMonitorRange] = useState<'24h' | '7d' | '30d'>('24h')
  const [agentCardJSON, setAgentCardJSON] = useState<string>('')

  function flash(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 2500)
  }

  useEffect(() => {
    apiJSON<{ items: RightPathToolSpec[] }>('/api/v1/tools/catalog')
      .then((res) => setToolCatalog(res.items || []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!selectedAgent) return
    setEditModelId(selectedAgent.model_provider_id || models[0]?.id || '')
    setEditPrompt(selectedAgent.system_prompt || '')
    setEditWelcome(selectedAgent.welcome_message || '')
    setEditStarters((selectedAgent.starter_prompts || []).join('\n'))
    setEditSkills(selectedAgent.skill_ids || [])
    setEditConns(selectedAgent.connector_ids || [])
    setEditKBs(selectedAgent.kb_ids || [])
    setEditChannels(selectedAgent.channels || ['web'])
    setEditEnabledTools(selectedAgent.enabled_tools || [])
    setEditMaxIter(selectedAgent.max_iterations || 12)
    setEditApprovalPolicy((selectedAgent.approval_policy as any) || 'auto_safe')
    setEditRequireApprovalTools(selectedAgent.require_approval_tools || [])
    setEditCompactionThreshold(selectedAgent.compaction_threshold_pct || 75)
    setEditKeepRecentTurns(selectedAgent.keep_recent_turns || 4)
    setEditToolOutputMaxChars(selectedAgent.tool_output_max_chars || 6000)
    setEditToolTimeoutSec(selectedAgent.tool_timeout_sec || 60)
    setEditEnableLoopGuard(selectedAgent.enable_loop_guard !== false)
    setEditTemperature(typeof selectedAgent.temperature === 'number' ? selectedAgent.temperature : 0.3)
    setEditMaxOutputTokens(selectedAgent.max_output_tokens || 4096)
    setEditRAGTopK(selectedAgent.rag_top_k || 6)
    setEditRerankMode(selectedAgent.rerank_mode || 'auto')
    setEditEnableHyDE(!!selectedAgent.enable_hyde)
    setEditSandbox(selectedAgent.sandbox_enabled)
    setEditNetPolicy(selectedAgent.network_policy || 'none')
    setEditPublishScope(selectedAgent.publish_scope || 'all')
    setEditAccess(
      selectedAgent.access_config || {
        public_api_enabled: true,
        private_vpc_enabled: false,
        private_endpoint: '',
        a2a_enabled: true,
      },
    )
    setDebugSessionId('')
    setDebugEvents([])
    loadDetailData(selectedAgent.id)
  }, [selectedId])

  async function loadDetailData(aid: string, rangeOverride?: '24h' | '7d' | '30d') {
    const rng = rangeOverride || monitorRange
    try {
      const [v, m] = await Promise.all([
        apiJSON<{ items: AgentVersionItem[] }>(`/api/v1/agents/${aid}/versions`),
        apiJSON<AgentMetricsResp>(`/api/v1/agents/${aid}/metrics?range=${rng}`),
      ])
      setVersions(v.items || [])
      setMetrics(m)
      const w: Record<string, number> = {}
      for (const item of v.items || []) w[item.id] = item.traffic_weight
      setTrafficWeights(w)
      try {
        const card = await apiJSON<any>(`/api/v1/agents/${aid}/agent-card.json`)
        setAgentCardJSON(JSON.stringify(card, null, 2))
      } catch {
        setAgentCardJSON('// A2A 发现开关已关闭')
      }
    } catch {
      // ignore
    }
  }

  async function handleCreateAgent() {
    if (!newName.trim()) return
    const res = await apiJSON<{ id: string }>('/api/v1/agents', {
      method: 'POST',
      body: JSON.stringify({
        name: newName.trim(),
        description: newDesc.trim(),
        model_provider_id: models[0]?.id || '',
        system_prompt: `你是 ${newName.trim()}，负责高效解决团队业务问题，善用企业知识库与隔离沙箱交付可直接验收的成果。`,
        welcome_message: `您好，我是 ${newName.trim()}，请问需要处理什么任务？`,
        sandbox_enabled: true,
        channels: ['web', 'feishu', 'dingtalk', 'wecom'],
      }),
    })
    setShowCreateModal(false)
    setNewName('')
    setNewDesc('')
    onReload()
    setSelectedId(res.id)
    setDetailTab('config')
    flash('Agent 创建成功，已进入双栏配置台')
  }

  async function handleSaveConfig() {
    if (!selectedAgent) return
    const starters = editStarters
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    await apiJSON(`/api/v1/agents/${selectedAgent.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: selectedAgent.name,
        description: selectedAgent.description,
        welcome_message: editWelcome,
        starter_prompts: starters,
        system_prompt: editPrompt,
        model_provider_id: editModelId,
        sandbox_enabled: editSandbox,
        network_policy: editNetPolicy,
        enabled: true,
        skill_ids: editSkills,
        connector_ids: editConns,
        kb_ids: editKBs,
        channels: editChannels,
        enabled_tools: editEnabledTools,
        max_iterations: editMaxIter,
        approval_policy: editApprovalPolicy,
        require_approval_tools: editRequireApprovalTools,
        compaction_threshold_pct: editCompactionThreshold,
        keep_recent_turns: editKeepRecentTurns,
        tool_output_max_chars: editToolOutputMaxChars,
        tool_timeout_sec: editToolTimeoutSec,
        enable_loop_guard: editEnableLoopGuard,
        temperature: editTemperature,
        max_output_tokens: editMaxOutputTokens,
        rag_top_k: editRAGTopK,
        rerank_mode: editRerankMode,
        enable_hyde: editEnableHyDE,
      }),
    })
    onReload()
    flash('助手配置、运行与人工确认策略及上下文参数已保存并实时生效')
  }

  async function handlePublishVersion() {
    if (!selectedAgent) return
    await handleSaveConfig()
    await apiJSON(`/api/v1/agents/${selectedAgent.id}/versions`, {
      method: 'POST',
      body: JSON.stringify({
        description: newVerDesc.trim() || '发布迭代版本快照',
        set_active_main: true,
      }),
    })
    setShowNewVerModal(false)
    setNewVerDesc('')
    onReload()
    loadDetailData(selectedAgent.id)
    flash('新版本已发布并自动切换为 100% 主流版本')
  }

  async function handleRollbackVersion(ver: AgentVersionItem) {
    if (!selectedAgent) return
    if (!window.confirm(`确认将智能体回滚到版本 ${ver.version_tag} 并自动切换 100% 流量？`)) return
    setRollingBackVer(true)
    try {
      await apiJSON(`/api/v1/agents/${selectedAgent.id}/versions/${ver.id}/rollback`, {
        method: 'POST',
      })
      setDiffVersion(null)
      onReload()
      await loadDetailData(selectedAgent.id)
      flash(`已回滚至版本 ${ver.version_tag} 并切流 100%`)
    } catch (e: any) {
      flash(`回滚失败: ${e?.message || '未知错误'}`)
    } finally {
      setRollingBackVer(false)
    }
  }

  async function handleSaveTraffic() {
    if (!selectedAgent) return
    try {
      await apiJSON(`/api/v1/agents/${selectedAgent.id}/traffic`, {
        method: 'PUT',
        body: JSON.stringify({ weights: trafficWeights }),
      })
      setShowTrafficModal(false)
      loadDetailData(selectedAgent.id)
      flash('灰度流量路由比例已更新')
    } catch (e: any) {
      flash(`保存失败: ${e.message}`)
    }
  }

  async function handleSaveAccess() {
    if (!selectedAgent) return
    await apiJSON(`/api/v1/agents/${selectedAgent.id}/access`, {
      method: 'PUT',
      body: JSON.stringify(editAccess),
    })
    loadDetailData(selectedAgent.id)
    flash('接入配置与 A2A 状态已更新')
  }

  async function handleSavePublishScope(scope: string) {
    if (!selectedAgent) return
    setEditPublishScope(scope)
    await apiJSON(`/api/v1/agents/${selectedAgent.id}/publish-scope`, {
      method: 'PUT',
      body: JSON.stringify({ publish_scope: scope, allowed_dept_ids: ['dept-root'] }),
    })
    onReload()
    flash('企业下发可见范围已更新')
  }

  async function handleClone(id: string) {
    await apiJSON(`/api/v1/agents/${id}/clone`, { method: 'POST' })
    onReload()
    flash('已复制 Agent 副本')
  }

  async function handleDelete(id: string) {
    await apiJSON(`/api/v1/agents/${id}`, { method: 'DELETE' })
    if (selectedId === id) setSelectedId(null)
    onReload()
    flash('已删除 Agent')
  }

  function copyText(text: string) {
    navigator.clipboard?.writeText(text)
    setCopiedId(text)
    setTimeout(() => setCopiedId(''), 1500)
  }

  function toggleItem(arr: string[], id: string, setter: (v: string[]) => void) {
    setter(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id])
  }

  // ==================== LIST VIEW ====================
  if (!selectedAgent) {
    const companyCount = agents.filter((a) => a.publish_scope === 'all' || (a.allowed_dept_ids || []).includes('dept-root')).length
    const deptCount = agents.length - companyCount
    const favCount = agents.filter((a) => favAgentIds.includes(a.id)).length
    const filtered = agents
      .filter((a) => {
        if (agentScopeTab === 'fav' && !favAgentIds.includes(a.id)) return false
        if (agentScopeTab === 'company' && !(a.publish_scope === 'all' || (a.allowed_dept_ids || []).includes('dept-root'))) return false
        if (agentScopeTab === 'dept' && (a.publish_scope === 'all' || (a.allowed_dept_ids || []).includes('dept-root'))) return false
        if (!search.trim()) return true
        const q = search.toLowerCase()
        return a.name.toLowerCase().includes(q) || (a.description || '').toLowerCase().includes(q) || a.id.toLowerCase().includes(q)
      })
      .sort((a, b) => {
        if (agentSortBy === 'sessions') return (b.session_count || 0) - (a.session_count || 0)
        if (agentSortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN')
        const fa = favAgentIds.includes(a.id) ? 1 : 0
        const fb = favAgentIds.includes(b.id) ? 1 : 0
        if (fa !== fb) return fb - fa
        return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()
      })
    return (
      <div className="mx-auto w-full max-w-[1440px] space-y-6 px-6 py-6 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]">助手管理</h1>
            <p className="text-[13px] text-[#71717A]">
              为不同部门和业务场景创建专属助手，绑定知识库、技能和办公群渠道。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {toast && (
              <span className="rounded-xl bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
                {toast}
              </span>
            )}
            <input
              id="agent-blueprint-import-input"
              name="agent_blueprint_file"
              type="file"
              accept=".json"
              aria-label="导入助手蓝图 JSON 文件"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                try {
                  const raw = await file.text()
                  const parsed = parseAgentBlueprint(raw)
                  if (!parsed.ok) {
                    flash('导入失败：' + parsed.error)
                    return
                  }
                  await apiJSON('/api/v1/agents', {
                    method: 'POST',
                    body: JSON.stringify({
                      ...parsed.payload,
                      enabled_tools: parsed.payload.allowed_tools || [],
                      max_iterations: parsed.payload.max_steps || 12,
                      allowed_dept_ids: ['dept-root'],
                    }),
                  })
                  onReload()
                  flash(`已从蓝图导入助手「${parsed.payload.name}」（零密钥安全导入）`)
                } catch (err: any) {
                  flash('导入蓝图失败：' + (err?.message || '请确认权限'))
                }
              }}
            />
            {canManageAgents && (
              <>
                <button
                  type="button"
                  onClick={() => document.getElementById('agent-blueprint-import-input')?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB]"
                  title="导入零密钥助手蓝图 JSON 快速复用提示词与工具配置"
                >
                  <Upload className="h-3.5 w-3.5" />
                  导入蓝图
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiDraftResult(null)
                    setShowAiDraftModal(true)
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#18181B] shadow-2xs transition hover:border-[#0D9468]/45 hover:bg-[#F6FBF9] hover:text-[#0B7A56]"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
                  一句话创建助手
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#0A7C57]"
                >
                  <Plus className="h-4 w-4" />
                  新建助手
                </button>
              </>
            )}
          </div>
        </div>

        {/* Filter Tabs, Search, Sort & Grid/List Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-[#F4F5F7] p-1 text-[12.5px]">
            {[
              { id: 'all' as const, label: '全部', count: agents.length },
              { id: 'fav' as const, label: '收藏', count: favCount },
              { id: 'company' as const, label: '全员可用', count: companyCount },
              { id: 'dept' as const, label: '部门专属', count: deptCount },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setAgentScopeTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition ${
                  agentScopeTab === t.id
                    ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#6B7280] hover:text-[#18181B]'
                }`}
              >
                <span>{t.label}</span>
                <span className="text-[11px] opacity-65">{t.count}</span>
              </button>
            ))}
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                id="agent-search-input"
                name="agent_search"
                aria-label="搜索助手名称或简介"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索助手名称或简介..."
                className="h-9 w-full rounded-xl border border-black/[0.08] bg-white pl-8.5 pr-3 text-[12.5px] text-[#18181B] outline-none shadow-2xs transition focus:border-[#0D9468] sm:w-56"
              />
            </div>
            <select
              id="agent-list-sort"
              name="agent_list_sort"
              aria-label="助手排序方式"
              value={agentSortBy}
              onChange={(e) => setAgentSortBy(e.target.value as any)}
              className="h-9 rounded-xl border border-black/[0.08] bg-white px-3 text-[12.5px] text-[#52525B] outline-none shadow-2xs focus:border-[#0D9468]"
            >
              <option value="recent">排序 · 最近更新</option>
              <option value="sessions">排序 · 对话最多</option>
              <option value="name">排序 · 按名称</option>
            </select>
            <div className="inline-flex h-9 items-center rounded-xl bg-[#F4F5F7] p-1">
              <button
                type="button"
                onClick={() => setAgentViewMode('grid')}
                title="卡片视图"
                aria-label="卡片视图"
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                  agentViewMode === 'grid'
                    ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setAgentViewMode('list')}
                title="列表视图"
                aria-label="列表视图"
                className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                  agentViewMode === 'list'
                    ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={onReload}
              title="刷新助手列表"
              aria-label="刷新助手列表"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/[0.08] bg-white text-[#52525B] shadow-2xs transition hover:bg-[#FAFAFB] hover:text-[#18181B]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Dify Studio × LobeChat Tactile 3-Column Card Grid (Default) OR Crisp Table */}
        {agentViewMode === 'grid' ? (
          filtered.length === 0 ? (
            <div className="cd-card px-6 py-14 text-center">
              <div className="mx-auto max-w-md space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF7F3] text-[#0B7A56]">
                  <Bot className="h-5 w-5" />
                </div>
                <div className="text-[15px] font-semibold text-[#18181B]">
                  {search.trim() ? '未搜索到匹配的智能体' : '尚未创建自定义企业智能体'}
                </div>
                <p className="text-[12.5px] leading-relaxed text-[#71717A]">
                  {search.trim()
                    ? '请尝试调整搜索关键词，或清空筛选查看全部托管智能体。'
                    : '在「新对话」中可直接使用内置通用企业智能体；也可以按岗位创建专属智能体，或按需一键恢复示例模板。'}
                </p>
                {!search.trim() && (
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateModal(true)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#0A7C57]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      创建全新智能体
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiJSON('/api/v1/system/seed-demo', { method: 'POST' })
                          onReload()
                          flash('已按需恢复 2 个企业示例智能体与自动化模板')
                        } catch (e: any) {
                          flash('恢复失败：' + (e?.message || e))
                        }
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-4 text-[13px] font-medium text-[#18181B] transition hover:bg-[#FAFAFB]"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
                      恢复示例模板
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {paginateItems(filtered, agentPage, agentPageSize).items.map((ag) => {
                  const isFav = favAgentIds.includes(ag.id)
                  const avatarBg = ag.avatar_color || '#0D9468'
                  const scopeLabel =
                    ag.publish_scope === 'all'
                      ? '全员可见'
                      : ag.publish_scope === 'none'
                        ? '仅自测'
                        : '指定部门'
                  return (
                    <div
                      key={ag.id}
                      onClick={() => {
                        setSelectedId(ag.id)
                        setDetailTab('config')
                      }}
                      className="cd-card-interactive group flex cursor-pointer flex-col justify-between p-5"
                    >
                      <div className="space-y-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <div
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[15px] font-bold text-white shadow-xs"
                              style={{ background: `linear-gradient(135deg, ${avatarBg}, ${avatarBg}dd)` }}
                            >
                              {ag.name.slice(0, 1)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <h3 className="truncate text-[14.5px] font-semibold text-[#18181B] transition-colors group-hover:text-[#0B7A56]">
                                  {ag.name}
                                </h3>
                                <span className="shrink-0 rounded-md bg-[#F4F5F7] px-1.5 py-0.5 font-mono text-[10px] text-[#71717A]">
                                  {ag.version}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[#8E95A2]">
                                <BrandIcon brand={detectModelBrand(ag.model_name)} size={13} />
                                <span className="truncate">{ag.model_name || '默认模型'}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => toggleFavAgent(ag.id)}
                              title={isFav ? '取消收藏' : '收藏助手'}
                              aria-label={isFav ? `取消收藏 ${ag.name}` : `收藏 ${ag.name}`}
                              className={`rounded-lg p-1.5 transition ${
                                isFav ? 'text-amber-500' : 'text-[#C4C7CE] hover:bg-[#F4F5F7] hover:text-amber-500'
                              }`}
                            >
                              <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                            </button>
                            <ActionMenu
                              ariaLabel={`更多操作 ${ag.name}`}
                              items={[
                                {
                                  label: '导出零密钥蓝图',
                                  icon: <Download className="h-3.5 w-3.5" />,
                                  onClick: () => {
                                    const bp = serializeAgentBlueprint({
                                      ...ag,
                                      allowed_tools: ag.enabled_tools || [],
                                      max_steps: ag.max_iterations,
                                    })
                                    const blob = new Blob([JSON.stringify(bp, null, 2)], { type: 'application/json;charset=utf-8' })
                                    const url = URL.createObjectURL(blob)
                                    const a = document.createElement('a')
                                    a.href = url
                                    a.download = `${ag.slug || ag.id}.corpdock-agent.json`
                                    a.click()
                                    URL.revokeObjectURL(url)
                                    flash(`已导出零密钥助手蓝图「${ag.name}」`)
                                  },
                                },
                                {
                                  label: '复制助手',
                                  icon: <Copy className="h-3.5 w-3.5" />,
                                  onClick: () => handleClone(ag.id),
                                },
                                {
                                  label: '删除助手',
                                  icon: <Trash2 className="h-3.5 w-3.5" />,
                                  danger: true,
                                  onClick: () => handleDelete(ag.id),
                                },
                              ]}
                            />
                          </div>
                        </div>

                        <p className="line-clamp-2 min-h-[38px] text-[12.5px] leading-relaxed text-[#52525B]">
                          {ag.description || '企业专属智能体，支持知识库检索、技能编排与办公群下发。'}
                        </p>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="rounded-md bg-[#EEF7F3] px-2 py-0.5 font-medium text-[#0B7A56]">
                            {scopeLabel}
                          </span>
                          {ag.sandbox_enabled && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                              <BrandIcon brand="docker" size={11} />
                              沙箱隔离
                            </span>
                          )}
                          {(ag.channels || []).slice(0, 2).map((ch) => (
                            <span
                              key={ch}
                              className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]"
                            >
                              <BrandIcon brand={detectChannelBrand(ch)} size={11} />
                              {CHANNEL_LABEL_MAP[ch.toLowerCase()] || ch}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div
                        className="mt-4 flex items-center justify-between border-t border-black/[0.05] pt-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-[11.5px] tabular-nums text-[#8E95A2]">
                          已服务 <strong className="font-semibold text-[#52525B]">{ag.session_count ?? 0}</strong> 次对话
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(ag.id)
                              setDetailTab('config')
                            }}
                            className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-[#52525B] transition hover:bg-[#F4F5F7] hover:text-[#18181B]"
                          >
                            编排配置
                          </button>
                          {onStartChatWithAgent && (
                            <button
                              type="button"
                              onClick={() => onStartChatWithAgent(ag.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#F4F5F7] px-2.5 py-1 text-[12px] font-medium text-[#18181B] transition group-hover:bg-[#0D9468] group-hover:text-white"
                            >
                              对话
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
              {filtered.length > agentPageSize && (
                <div className="pt-1">
                  <Pagination
                    total={filtered.length}
                    page={paginateItems(filtered, agentPage, agentPageSize).page}
                    pageSize={agentPageSize}
                    onPageChange={setAgentPage}
                    onPageSizeChange={(sz) => {
                      setAgentPageSize(sz)
                      setAgentPage(1)
                    }}
                  />
                </div>
              )}
            </>
          )
        ) : (
        /* Crisp Enterprise Table */
        <div className="cd-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.07] bg-[#F8F9FA] text-[#71717A]">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">助手名称</th>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">模型与版本</th>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">已接入渠道</th>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">发布范围</th>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">对话数</th>
                  <th className="hidden whitespace-nowrap px-4 py-3 font-medium 2xl:table-cell">更新时间</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center">
                      <div className="mx-auto max-w-md space-y-3">
                        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF7F3] text-[#0B7A56]">
                          <Bot className="h-5 w-5" />
                        </div>
                        <div className="text-sm font-semibold text-[#1D2129]">
                          {search.trim() ? '未搜索到匹配的智能体' : '尚未创建自定义企业智能体'}
                        </div>
                        <p className="text-xs leading-relaxed text-[#86909C]">
                          {search.trim()
                            ? '请尝试调整搜索关键词，或清空筛选查看全部托管智能体。'
                            : '在「新对话」中可直接使用内置通用企业智能体（全 33 工具就绪）；也可以按岗位创建专属智能体，或按需一键恢复 2 个企业示例模板。'}
                        </p>
                        {!search.trim() && (
                          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                            <button
                              onClick={() => setShowCreateModal(true)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-[#0B7A56]"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              创建全新智能体
                            </button>
                            <button
                              onClick={async () => {
                                try {
                                  await apiJSON('/api/v1/system/seed-demo', { method: 'POST' })
                                  onReload()
                                  flash('已按需恢复 2 个企业示例智能体与自动化模板')
                                } catch (e: any) {
                                  flash('恢复失败：' + (e?.message || e))
                                }
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3.5 py-2 text-xs font-medium text-[#0B7A56] transition hover:bg-[#EEF7F3]"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              恢复示例模板
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                paginateItems(filtered, agentPage, agentPageSize).items.map((ag) => (
                  <tr key={ag.id} className="group transition hover:bg-[#F8F9FA]">
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => toggleFavAgent(ag.id)}
                          title={favAgentIds.includes(ag.id) ? '取消收藏' : '收藏助手'}
                          aria-label={favAgentIds.includes(ag.id) ? `取消收藏 ${ag.name}` : `收藏 ${ag.name}`}
                          className={`shrink-0 rounded p-1 transition ${
                            favAgentIds.includes(ag.id)
                              ? 'text-amber-500'
                              : 'text-[#D4D4D8] hover:text-amber-500'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${favAgentIds.includes(ag.id) ? 'fill-current' : ''}`} />
                        </button>
                        <div
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white"
                          style={{ backgroundColor: ag.avatar_color || '#0D9468' }}
                        >
                          {ag.name.slice(0, 1)}
                        </div>
                        <div className="min-w-0">
                          <button
                            onClick={() => {
                              setSelectedId(ag.id)
                              setDetailTab('config')
                            }}
                            className="max-w-[180px] truncate font-semibold text-[#18181B] hover:text-[#0B7A56] hover:underline"
                          >
                            {ag.name}
                          </button>
                          <div className="mt-0.5 flex items-center gap-1 whitespace-nowrap font-mono text-[10.5px] text-[#8E95A2]">
                            <span className="max-w-[140px] truncate">{ag.slug || ag.id}</span>
                            <button
                              onClick={() => copyText(ag.id)}
                              className="hover:text-[#0B7A56]"
                              title="复制 ID"
                            >
                              {copiedId === ag.id ? (
                                <Check className="h-3 w-3 text-[#0D9468]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1.5 text-[#1D2129]">
                        <BrandIcon brand={detectModelBrand(ag.model_name)} size={14} />
                        <span className="max-w-[150px] truncate font-medium">{ag.model_name || '默认模型'}</span>
                      </div>
                      <span className="mt-1 inline-block rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#0B7A56]">
                        {ag.version}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                            ag.sandbox_enabled
                              ? 'bg-[#EEF7F3] text-[#0B7A56]'
                              : 'bg-[#F2F3F5] text-[#4E5969]'
                          }`}
                        >
                          {ag.sandbox_enabled && <BrandIcon brand="docker" size={11} />}
                          {ag.sandbox_enabled ? '沙箱隔离' : '纯知识库'}
                        </span>
                        <span
                          className="whitespace-nowrap rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]"
                          title={`单次最大自主循环 ${ag.max_iterations || 12} 轮 · 自动压缩阈值 ${ag.compaction_threshold_pct || 75}%`}
                        >
                          {`${ag.max_iterations || 12} 轮`}
                        </span>
                        {ag.approval_policy === 'confirm_writes' && (
                          <span className="whitespace-nowrap rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                            写入确认
                          </span>
                        )}
                        {(ag.channels || []).slice(0, 3).map((ch) => (
                          <span
                            key={ch}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-[#E5E7EB] bg-[#F8FAFC] px-1.5 py-0.5 text-[10px] text-[#4E5969]"
                          >
                            <BrandIcon brand={detectChannelBrand(ch)} size={11} />
                            {CHANNEL_LABEL_MAP[ch.toLowerCase()] || ch}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="inline-block whitespace-nowrap rounded-full bg-[#EEF7F3] px-2.5 py-0.5 text-[10.5px] font-medium text-[#0B7A56]">
                        {ag.publish_scope === 'all'
                          ? '全员可见'
                          : ag.publish_scope === 'none'
                            ? '仅自测'
                            : '指定部门'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-medium tabular-nums text-[#0B7A56]">
                      {`${ag.session_count ?? 0} 个`}
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3.5 font-mono text-[11px] text-[#86909C] 2xl:table-cell">
                      {ag.updated_at ? new Date(ag.updated_at).toLocaleString() : '-'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs">
                        {onStartChatWithAgent && (
                          <button
                            type="button"
                            onClick={() => onStartChatWithAgent(ag.id)}
                            className="rounded-lg bg-[#F4F5F7] px-2.5 py-1 text-[11.5px] font-medium text-[#18181B] transition hover:bg-[#0D9468] hover:text-white"
                          >
                            对话
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(ag.id)
                            setDetailTab('config')
                          }}
                          className="rounded-lg border border-black/[0.09] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#3F3F46] transition hover:border-black/[0.16] hover:bg-[#FAFAFB]"
                        >
                          配置
                        </button>
                        <ActionMenu
                          ariaLabel={`更多操作 ${ag.name}`}
                          items={[
                            {
                              label: '导出零密钥蓝图',
                              icon: <Download className="h-3.5 w-3.5" />,
                              onClick: () => {
                                const bp = serializeAgentBlueprint({
                                  ...ag,
                                  allowed_tools: ag.enabled_tools || [],
                                  max_steps: ag.max_iterations,
                                })
                                const blob = new Blob([JSON.stringify(bp, null, 2)], { type: 'application/json;charset=utf-8' })
                                const url = URL.createObjectURL(blob)
                                const a = document.createElement('a')
                                a.href = url
                                a.download = `${ag.slug || ag.id}.corpdock-agent.json`
                                a.click()
                                URL.revokeObjectURL(url)
                                flash(`已导出零密钥助手蓝图「${ag.name}」`)
                              },
                            },
                            {
                              label: '复制助手',
                              icon: <Copy className="h-3.5 w-3.5" />,
                              onClick: () => handleClone(ag.id),
                            },
                            {
                              label: '删除助手',
                              icon: <Trash2 className="h-3.5 w-3.5" />,
                              danger: true,
                              onClick: () => handleDelete(ag.id),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
          <Pagination
            total={filtered.length}
            page={paginateItems(filtered, agentPage, agentPageSize).page}
            pageSize={agentPageSize}
            onPageChange={setAgentPage}
            onPageSizeChange={(sz) => {
              setAgentPageSize(sz)
              setAgentPage(1)
            }}
          />
        </div>
        )}

        {/* AI Natural-Language Agent Builder Modal */}
        {showAiDraftModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
            <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-[#18181B]">一句话创建专属助手</h3>
                    <p className="text-[11px] text-[#71717A]">说说它要帮哪个部门干什么，系统自动配好提示词、知识库和示例问题</p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="关闭一句话创建助手"
                  onClick={() => setShowAiDraftModal(false)}
                  className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
                <div>
                  <label htmlFor="ag-ai-desc" className="mb-1.5 block font-medium text-[#18181B]">
                    描述你想创建的助手
                  </label>
                  <textarea
                    id="ag-ai-desc"
                    name="agent_ai_description"
                    rows={3}
                    value={aiDraftPrompt}
                    onChange={(e) => setAiDraftPrompt(e.target.value)}
                    placeholder="例如：帮销售部建一个合同与报价审查助手，能查公司最新报价规范和采购制度，发现风险条款直接标红提醒..."
                    className="w-full rounded-xl border border-black/[0.12] p-3 text-xs leading-relaxed text-[#18181B] outline-none focus:border-[#0D9468]"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        '财务报销审核与差旅标准答疑助手',
                        '销售合同审查与客户方案起草助手',
                        '人事入职与考勤请假答疑助手',
                        '月度经营 Excel 数据分析与制图助手',
                      ].map((tpl) => (
                        <button
                          key={tpl}
                          type="button"
                          onClick={() => setAiDraftPrompt(tpl)}
                          className="rounded-full bg-[#F4F5F7] px-2.5 py-1 text-[11px] text-[#52525B] transition hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                        >
                          {tpl}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={aiDraftPrompt.trim().length < 4 || aiDrafting}
                      onClick={generateAgentDraft}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#0A7C57] disabled:opacity-50"
                    >
                      {aiDrafting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      {aiDrafting ? '正在生成...' : '生成配置'}
                    </button>
                  </div>
                </div>

                {aiDraftResult && (
                  <div className="space-y-3 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#0B7A56]">已生成助手草案（可直接微调）</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10.5px] text-[#71717A]">
                        {aiDraftResult.source === 'llm' ? '模型智能规划' : '行业模板匹配'}
                      </span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="ag-draft-name" className="mb-1 block text-[11px] font-medium text-[#52525B]">
                          助手名称
                        </label>
                        <input
                          id="ag-draft-name"
                          name="agent_draft_name"
                          value={aiDraftResult.name}
                          onChange={(e) => setAiDraftResult({ ...aiDraftResult, name: e.target.value })}
                          className="h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs text-[#18181B]"
                        />
                      </div>
                      <div>
                        <label htmlFor="ag-draft-desc" className="mb-1 block text-[11px] font-medium text-[#52525B]">
                          简介
                        </label>
                        <input
                          id="ag-draft-desc"
                          name="agent_draft_desc"
                          value={aiDraftResult.description}
                          onChange={(e) => setAiDraftResult({ ...aiDraftResult, description: e.target.value })}
                          className="h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs text-[#18181B]"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="ag-draft-prompt" className="mb-1 block text-[11px] font-medium text-[#52525B]">
                        角色指令
                      </label>
                      <textarea
                        id="ag-draft-prompt"
                        name="agent_draft_prompt"
                        rows={3}
                        value={aiDraftResult.system_prompt}
                        onChange={(e) => setAiDraftResult({ ...aiDraftResult, system_prompt: e.target.value })}
                        className="w-full rounded-lg border border-black/[0.1] bg-white p-2.5 text-xs leading-relaxed text-[#18181B]"
                      />
                    </div>
                    {aiDraftResult.kb_ids?.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#52525B]">
                        <span className="font-medium">自动关联知识库：</span>
                        {aiDraftResult.kb_ids.map((kid) => (
                          <span key={kid} className="rounded-full bg-white px-2 py-0.5 text-[#0B7A56] shadow-2xs">
                            {kbs.find((k) => k.id === kid)?.name || kid}
                          </span>
                        ))}
                      </div>
                    )}
                    {aiDraftResult.starter_prompts?.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-[#52525B]">推荐开场提问：</div>
                        <div className="flex flex-wrap gap-1.5">
                          {aiDraftResult.starter_prompts.map((sp, i) => (
                            <span key={i} className="rounded-lg bg-white px-2.5 py-1 text-[11px] text-[#3F3F46] shadow-2xs">
                              {sp}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-black/[0.06] px-6 py-3.5">
                <button
                  type="button"
                  onClick={() => setShowAiDraftModal(false)}
                  className="rounded-lg border border-black/[0.1] bg-white px-4 py-1.5 text-xs text-[#52525B] hover:bg-[#F4F5F7]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={!aiDraftResult || aiCreating}
                  onClick={confirmCreateFromDraft}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0A7C57] disabled:opacity-40"
                >
                  {aiCreating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  确认创建并进入配置
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Create Agent Modal (Matches Screenshot 1!) */}
        {showCreateModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-lg rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-2xl">
              <div className="mb-5 flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#1D2129]">创建 Agent</h3>
                <button
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4 text-xs">
                <div>
                  <label htmlFor="ag-new-name" className="mb-1.5 block font-medium text-[#1D2129]">
                    名称 <span className="text-[#F53F3F]">*</span>
                  </label>
                  <input
                    id="ag-new-name"
                    name="agent_new_name"
                    maxLength={20}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="例如：销售助手 / 财务对账专家"
                    className="w-full rounded-lg border border-[#D9DEE8] px-3 py-2 text-sm text-[#1D2129] outline-none focus:border-[#0D9468]"
                  />
                  <div className="mt-1 text-right text-[11px] text-[#86909C]">
                    {newName.length} / 20
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 block font-medium text-[#1D2129]">头像与品牌色</div>
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-11 w-11 items-center justify-center rounded-xl text-base font-bold text-white"
                      style={{ backgroundColor: newColor }}
                    >
                      {(newName || 'A').slice(0, 1)}
                    </div>
                    <div className="flex gap-2">
                      {AVATAR_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`选择品牌色 ${c}`}
                          onClick={() => setNewColor(c)}
                          className={`h-6 w-6 rounded-full transition ${
                            newColor === c ? 'ring-2 ring-offset-2 ring-[#0D9468]' : ''
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
                <div>
                  <label htmlFor="ag-new-desc" className="mb-1.5 block font-medium text-[#1D2129]">描述</label>
                  <textarea
                    id="ag-new-desc"
                    name="agent_new_desc"
                    rows={3}
                    maxLength={200}
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="请输入 Agent 岗位职责描述"
                    className="w-full rounded-lg border border-[#D9DEE8] p-3 text-xs text-[#1D2129] outline-none focus:border-[#0D9468]"
                  />
                  <div className="mt-1 text-right text-[11px] text-[#86909C]">
                    {newDesc.length} / 200
                  </div>
                </div>
                <label className="flex cursor-pointer items-center justify-between rounded-lg bg-[#F8FAFC] px-3.5 py-2.5">
                  <div>
                    <div className="font-medium text-[#1D2129]">绑定当前企业组织</div>
                    <div className="text-[11px] text-[#86909C]">
                      绑定后可引用企业模型、部门知识库、私有 Skill 并下发至三端 IM
                    </div>
                  </div>
                  <input
                    id="ag-bind-enterprise"
                    name="agent_bind_enterprise"
                    type="checkbox"
                    checked={bindEnterprise}
                    onChange={(e) => setBindEnterprise(e.target.checked)}
                    className="h-4 w-4 accent-[#0D9468]"
                  />
                </label>
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-[#D9DEE8] bg-white px-4 py-2 text-xs font-medium text-[#4E5969] hover:bg-[#F2F3F5]"
                >
                  取消
                </button>
                <button
                  onClick={handleCreateAgent}
                  className="rounded-lg bg-[#0D9468] px-5 py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
                >
                  确定创建
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ==================== DETAIL 5-TAB WORKBENCH (Screenshots 2, 3, 6!) ====================
  const kpi = metrics?.kpi
  const maxToolCount = Math.max(1, ...(metrics?.top_tools || []).map((t) => t.count))

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA]">
      {/* Unified Compact Header + Tabs (saves vertical space so Config + Debug never cramp) */}
      <div className="shrink-0 border-b border-[#E5E7EB] bg-white px-6 pt-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setSelectedId(null)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/[0.08] bg-[#FAFAFB] text-[#52525B] transition hover:border-[#0D9468] hover:text-[#0B7A56]"
              title="返回助手列表"
              aria-label="返回助手列表"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
              style={{ backgroundColor: selectedAgent.avatar_color || '#0D9468' }}
            >
              {selectedAgent.name.slice(0, 1)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-semibold text-[#18181B]">{selectedAgent.name}</span>
                <span className="rounded-md bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#0B7A56]">
                  {selectedAgent.version}
                </span>
                <span className="hidden font-mono text-[11px] text-[#8E95A2] sm:inline">
                  {selectedAgent.id} · {selectedAgent.session_count} 会话
                </span>
              </div>
              {selectedAgent.description && (
                <div className="mt-0.5 max-w-xl truncate text-[11.5px] text-[#71717A]">{selectedAgent.description}</div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {toast && (
              <span className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-1 text-xs font-medium text-[#0B7A56]">
                {toast}
              </span>
            )}
            {canManageAgents && (
              <>
                <select
                  id="ag-publish-scope"
                  name="agent_publish_scope"
                  aria-label="企业下发可见范围"
                  value={editPublishScope}
                  onChange={(e) => handleSavePublishScope(e.target.value)}
                  className="h-8 rounded-lg border border-[#D9DEE8] bg-white px-2.5 text-xs text-[#1D2129]"
                >
                  <option value="all">企业下发：全员可见</option>
                  <option value="specific_depts">企业下发：指定部门可见</option>
                  <option value="none">企业下发：仅管理员调试</option>
                </select>
                <button
                  onClick={() => setShowNewVerModal(true)}
                  className="h-8 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                >
                  发布新版本
                </button>
              </>
            )}
          </div>
        </div>

        {/* 5 Crisp Underline Tabs */}
        <div className="flex gap-6 text-xs font-medium">
          {[
            { id: 'config', label: 'Agent 配置' },
            { id: 'versions', label: `版本管理 (${versions.length})` },
            { id: 'channels', label: '渠道配置' },
            { id: 'access', label: '接入配置' },
            { id: 'monitor', label: '数据监控' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setDetailTab(t.id as any)
                if (t.id === 'monitor' || t.id === 'versions') loadDetailData(selectedAgent.id)
              }}
              className={`border-b-2 pb-2.5 transition ${
                detailTab === t.id
                  ? 'border-[#0D9468] text-[#0B7A56]'
                  : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: Agent 配置 (Spacious Scrollable Left Form + Sticky Footer + Right Live Debug Chat) */}
      {detailTab === 'config' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-5 lg:grid-cols-12">
          {/* Left Config Column */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:col-span-7">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] px-5 py-3">
              <div className="inline-flex flex-wrap rounded-lg border border-[#EAECEF] bg-[#F7F8FA] p-0.5 text-xs">
                {[
                  { id: 'basic', label: '基础配置' },
                  { id: 'caps', label: '技能与知识库' },
                  { id: 'tools', label: `内置工具 (${editEnabledTools.length === 0 ? '全放行' : editEnabledTools.length})` },
                  { id: 'runtime', label: '运行与上下文' },
                  { id: 'sandbox', label: '网络与沙箱' },
                ].map((st) => (
                  <button
                    key={st.id}
                    onClick={() => setConfigSubTab(st.id as any)}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      configSubTab === st.id
                        ? 'bg-white text-[#0B7A56] shadow-2xs'
                        : 'text-[#4E5969] hover:text-[#1D2129]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <span className="rounded border border-[#E5E7EB] bg-[#FAFAFB] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
                {selectedAgent.version}
              </span>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            {configSubTab === 'basic' && (
              <div className="space-y-5 text-xs">
                <div>
                  <label htmlFor="ag-edit-model" className="mb-1.5 block font-medium text-[#4E5969]">对话大模型</label>
                  <SearchableSelect
                    id="ag-edit-model"
                    ariaLabel="选择对话大模型"
                    value={editModelId}
                    onChange={(val) => setEditModelId(val)}
                    placeholder="请选择大模型..."
                    searchPlaceholder="搜索模型名称或模型 ID..."
                    options={models.map((m) => ({
                      value: m.id,
                      label: m.name,
                      sublabel: m.model_id,
                      badge: m.has_api_key ? '已配 Key' : '本地闭环',
                      icon: <BrandIcon brand={detectModelBrand(m.name, m.model_id, m.base_url)} size={15} />,
                    }))}
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="ag-edit-prompt" className="block font-medium text-[#4E5969]">
                      提示词（System Prompt）
                    </label>
                    <span className="font-mono text-[10.5px] text-[#86909C]">
                      {editPrompt.length} 字 · ~{formatTokenCount(estimateApproxTokens(editPrompt))} tok
                    </span>
                  </div>
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-[#86909C]">快捷插入企业规范：</span>
                    {ENTERPRISE_PROMPT_SNIPPETS.map((sp) => {
                      const alreadyIn = editPrompt.includes(sp.snippet)
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => {
                            const res = appendGuardrailSnippet(editPrompt, sp.snippet)
                            if (res.added) {
                              setEditPrompt(res.text)
                              flash(`已插入「${sp.label}」企业规范`)
                            } else {
                              flash(`提示词中已包含「${sp.label}」规范`)
                            }
                          }}
                          className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition ${
                            alreadyIn
                              ? 'border-[#C5E6D8] bg-[#EEF7F3] text-[#0B7A56]'
                              : 'border-[#E5E7EB] bg-[#F8F9FA] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]'
                          }`}
                        >
                          {alreadyIn ? '✓ ' : '+ '}
                          {sp.label}
                        </button>
                      )
                    })}
                  </div>
                  <textarea
                    id="ag-edit-prompt"
                    name="agent_system_prompt"
                    rows={6}
                    value={editPrompt}
                    onChange={(e) => setEditPrompt(e.target.value)}
                    className="w-full rounded-lg border border-[#D9DEE8] p-3 text-xs leading-relaxed text-[#1D2129] outline-none focus:border-[#0D9468]"
                  />
                  <div className="mt-1 text-[11px] text-[#86909C]">
                    定义 Agent 的角色、行为规范、引用约束与产物输出路径（`/workspace/outputs/`）
                  </div>
                </div>
                <div>
                  <label htmlFor="ag-edit-welcome" className="mb-1.5 block font-medium text-[#4E5969]">欢迎语</label>
                  <textarea
                    id="ag-edit-welcome"
                    name="agent_welcome_message"
                    rows={2}
                    value={editWelcome}
                    onChange={(e) => setEditWelcome(e.target.value)}
                    className="w-full rounded-lg border border-[#D9DEE8] p-2.5 text-xs text-[#1D2129] outline-none focus:border-[#0D9468]"
                  />
                </div>
                <div>
                  <label htmlFor="ag-edit-starters" className="mb-1.5 block font-medium text-[#4E5969]">
                    预设问题（每行一条，显示在员工对话开屏）
                  </label>
                  <textarea
                    id="ag-edit-starters"
                    name="agent_starter_prompts"
                    rows={3}
                    value={editStarters}
                    onChange={(e) => setEditStarters(e.target.value)}
                    className="w-full rounded-lg border border-[#D9DEE8] p-2.5 text-xs text-[#1D2129] outline-none focus:border-[#0D9468]"
                  />
                </div>
              </div>
            )}

            {configSubTab === 'caps' && (
              <div className="space-y-5 text-xs">
                <div>
                  <div className="mb-2 font-semibold text-[#1D2129]">挂载企业技能 (Skills)</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {skills.map((s) => (
                      <label
                        key={s.id}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition ${
                          editSkills.includes(s.id)
                            ? 'border-[#0D9468] bg-[#F6FBF9]'
                            : 'border-[#E5E7EB] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <input
                          id={`ag-skill-${s.id}`}
                          name={`agent_skill_${s.id}`}
                          type="checkbox"
                          checked={editSkills.includes(s.id)}
                          onChange={() => toggleItem(editSkills, s.id, setEditSkills)}
                          className="mt-0.5 accent-[#0D9468]"
                        />
                        <div>
                          <div className="font-medium text-[#1D2129]">{s.name}</div>
                          <div className="mt-0.5 text-[11px] text-[#86909C]">{s.category}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-2 font-semibold text-[#1D2129]">挂载外部连接器 (MCP Connectors)</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {connectors.map((c) => (
                      <label
                        key={c.id}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition ${
                          editConns.includes(c.id)
                            ? 'border-[#0D9468] bg-[#F6FBF9]'
                            : 'border-[#E5E7EB] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <input
                          id={`ag-conn-${c.id}`}
                          name={`agent_conn_${c.id}`}
                          type="checkbox"
                          checked={editConns.includes(c.id)}
                          onChange={() => toggleItem(editConns, c.id, setEditConns)}
                          className="mt-0.5 accent-[#0D9468]"
                        />
                        <div>
                          <div className="font-medium text-[#1D2129]">{c.name}</div>
                          <div className="mt-0.5 font-mono text-[10px] text-[#86909C]">
                            {c.endpoint_url}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-2 font-semibold text-[#1D2129]">挂载部门知识库 (Agentic RAG)</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {kbs.map((kb) => (
                      <label
                        key={kb.id}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition ${
                          editKBs.includes(kb.id)
                            ? 'border-[#0D9468] bg-[#F6FBF9]'
                            : 'border-[#E5E7EB] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <input
                          id={`ag-kb-${kb.id}`}
                          name={`agent_kb_${kb.id}`}
                          type="checkbox"
                          checked={editKBs.includes(kb.id)}
                          onChange={() => toggleItem(editKBs, kb.id, setEditKBs)}
                          className="mt-0.5 accent-[#0D9468]"
                        />
                        <div>
                          <div className="font-medium text-[#1D2129]">{kb.name}</div>
                          <div className="mt-0.5 text-[11px] text-[#86909C]">
                            {kb.doc_count} 篇 · Parser: {kb.parser_driver}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {configSubTab === 'tools' && (
              <div className="space-y-4 text-xs">
                {/* Per-Agent ReAct & RAG Tuning Strip */}
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="font-semibold text-[#1D2129]">右路 ReAct 循环与专属 Agentic RAG 调优</span>
                    <span className="rounded bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                      纯右路自主调度
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="ag-max-iter" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                        最大自主步数（2–30）
                      </label>
                      <input
                        id="ag-max-iter"
                        name="agent_max_iter"
                        type="number"
                        min={2}
                        max={30}
                        value={editMaxIter}
                        onChange={(e) => setEditMaxIter(Math.min(30, Math.max(2, Number(e.target.value) || 12)))}
                        className="h-8 w-full rounded-lg border border-[#EAECEF] bg-white px-2.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="ag-rag-topk" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                        单次知识库召回 TopK
                      </label>
                      <input
                        id="ag-rag-topk"
                        name="agent_rag_topk"
                        type="number"
                        min={1}
                        max={20}
                        value={editRAGTopK}
                        onChange={(e) => setEditRAGTopK(Math.min(20, Math.max(1, Number(e.target.value) || 6)))}
                        className="h-8 w-full rounded-lg border border-[#EAECEF] bg-white px-2.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="ag-rerank-mode" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                        默认精排 Rerank 模式
                      </label>
                      <select
                        id="ag-rerank-mode"
                        name="agent_rerank_mode"
                        value={editRerankMode}
                        onChange={(e) => setEditRerankMode(e.target.value)}
                        className="h-8 w-full rounded-lg border border-[#EAECEF] bg-white px-2 text-xs"
                      >
                        <option value="auto">自动择优 (auto)</option>
                        <option value="remote">外部 Rerank API</option>
                        <option value="llm">零边车 LLM 精排</option>
                        <option value="local">本地零延迟精排</option>
                        <option value="off">关闭精排</option>
                      </select>
                    </div>
                  </div>
                  <label className="mt-3 flex cursor-pointer items-center justify-between rounded-lg border border-[#EAECEF] bg-white px-3 py-2">
                    <div>
                      <div className="font-medium text-[#1D2129]">检索默认开启 HyDE 假设答案增强</div>
                      <div className="text-[11px] text-[#86909C]">
                        适合短问题/口语提问场景，先生成假设段落再双路向量检索
                      </div>
                    </div>
                    <input
                      id="ag-enable-hyde"
                      name="agent_enable_hyde"
                      type="checkbox"
                      checked={editEnableHyDE}
                      onChange={(e) => setEditEnableHyDE(e.target.checked)}
                      className="h-4 w-4 accent-[#0D9468]"
                    />
                  </label>
                </div>

                {/* Quick Policy Presets */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#1D2129]">
                      内置 {toolCatalog.length || 35} 工具白名单控制（{editEnabledTools.length === 0 ? '当前全量放行' : `已精确勾选 ${editEnabledTools.length} 项`}）
                    </div>
                    <div className="text-[11px] text-[#86909C]">
                      留空代表全部放行；一旦勾选，后端 Eino 与执行层将双重强拦截未授权内置工具
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditEnabledTools([])}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                        editEnabledTools.length === 0
                          ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                          : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-[#0D9468]'
                      }`}
                    >
                      全量放行
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditEnabledTools([
                          'kb_search',
                          'kb_graph_query',
                          'kb_list_docs',
                          'kb_read_doc',
                          'kb_grep_chunks',
                          'kb_chunk_snippet',
                          'wiki_search',
                          'wiki_read_page',
                          'memory_search',
                          'memory_save',
                          'todo_write',
                        ])
                      }
                      className="rounded-lg border border-[#EAECEF] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      模板：纯合规只读问答
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditEnabledTools([
                          'kb_search',
                          'kb_list_docs',
                          'kb_grep_chunks',
                          'data_analysis',
                          'sandbox_bash',
                          'sandbox_write_file',
                          'sandbox_read_file',
                          'sandbox_list_outputs',
                          'todo_write',
                          'skill_read_file',
                        ])
                      }
                      className="rounded-lg border border-[#EAECEF] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      模板：沙箱数据分析
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditEnabledTools([
                          'kb_search',
                          'kb_read_doc',
                          'wiki_search',
                          'generate_image',
                          'skill_read_file',
                          'todo_write',
                        ])
                      }
                      className="rounded-lg border border-pink-200 bg-pink-50/70 px-2.5 py-1 text-[11px] font-medium text-pink-700 hover:border-pink-400"
                    >
                      模板：内容生产含生图
                    </button>
                  </div>
                </div>

                {/* Tool Search Bar */}
                <div>
                  <input
                    type="text"
                    value={toolSearch}
                    onChange={(e) => setToolSearch(e.target.value)}
                    placeholder="按工具名称、ID 或描述筛选（如：generate_image、生图、wiki、sandbox）..."
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 text-xs text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                  />
                </div>

                {/* Grouped Tool Matrix */}
                {Array.from(new Set(toolCatalog.map((t) => t.category))).map((cat) => {
                  const tq = toolSearch.trim().toLowerCase()
                  const catTools = toolCatalog.filter(
                    (t) =>
                      t.category === cat &&
                      (!tq ||
                        t.id.toLowerCase().includes(tq) ||
                        t.label.toLowerCase().includes(tq) ||
                        t.description.toLowerCase().includes(tq)),
                  )
                  if (catTools.length === 0) return null
                  const isAllGlobal = editEnabledTools.length === 0
                  const allCatChecked = isAllGlobal || catTools.every((t) => editEnabledTools.includes(t.id))
                  return (
                    <div key={cat} className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[#6B7280]">
                          {cat}（{catTools.length}）
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const catIDs = catTools.map((t) => t.id)
                            if (allCatChecked) {
                              const base = isAllGlobal ? toolCatalog.map((x) => x.id) : editEnabledTools
                              const next = base.filter((id) => !catIDs.includes(id))
                              setEditEnabledTools(next.length === 0 ? ['kb_search'] : next)
                            } else {
                              setEditEnabledTools(Array.from(new Set([...editEnabledTools, ...catIDs])))
                            }
                          }}
                          className="text-[10.5px] font-medium text-[#0B7A56] hover:underline"
                        >
                          {allCatChecked ? '取消本组' : '全选本组'}
                        </button>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {catTools.map((t) => {
                          const isAll = editEnabledTools.length === 0
                          const checked = isAll || editEnabledTools.includes(t.id)
                          return (
                            <label
                              key={t.id}
                              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${
                                checked
                                  ? 'border-[#C5E6D8] bg-[#F6FBF9]'
                                  : 'border-[#EAECEF] bg-white opacity-70 hover:opacity-100'
                              }`}
                            >
                              <input
                                id={`ag-tool-${t.id}`}
                                name={`agent_tool_${t.id}`}
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  if (isAll) {
                                    // Transition from allow-all to explicit list minus this one
                                    setEditEnabledTools(toolCatalog.map((x) => x.id).filter((id) => id !== t.id))
                                  } else if (editEnabledTools.includes(t.id)) {
                                    const next = editEnabledTools.filter((id) => id !== t.id)
                                    setEditEnabledTools(next.length === 0 ? ['kb_search'] : next)
                                  } else {
                                    setEditEnabledTools([...editEnabledTools, t.id])
                                  }
                                }}
                                className="mt-0.5 accent-[#0D9468]"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="truncate font-medium text-[#1D2129]">{t.label}</span>
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                      t.risk === 'exec'
                                        ? 'bg-amber-50 text-amber-700'
                                        : t.risk === 'write'
                                          ? 'bg-indigo-50 text-indigo-700'
                                          : 'bg-[#EEF7F3] text-[#0B7A56]'
                                    }`}
                                  >
                                    {t.risk === 'exec' ? '沙箱执行' : t.risk === 'write' ? '写入' : '只读'}
                                  </span>
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-[#86909C]">{t.id}</div>
                                <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#4E5969]">
                                  {t.description}
                                </div>
                              </div>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {configSubTab === 'runtime' && (
              <div className="space-y-4 text-xs">
                {/* 0. Live Static Context Prefix & KV-Cache Budget Simulator */}
                {(() => {
                  const activeModel =
                    models.find((m) => m.id === editModelId) ||
                    models.find((m) => (!m.model_type || m.model_type === 'chat') && m.is_default) ||
                    models[0]
                  const mountedSkillMDs = skills
                    .filter((sk) => editSkills.includes(sk.id))
                    .map((sk) => sk.content_md || '')
                  const budget = estimateAgentStaticContextBudget({
                    systemPrompt: editPrompt,
                    mountedSkillContents: mountedSkillMDs,
                    maxContextTokens:
                      activeModel?.capabilities?.max_context_tokens || inferModelContextWindow(activeModel?.model_id),
                    compactionThresholdPct: editCompactionThreshold,
                  })
                  const badgeCls =
                    budget.tone === 'rose'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : budget.tone === 'amber'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-[#EEF7F3] text-[#0B7A56] border-[#C5E6D8]'
                  const barCls =
                    budget.tone === 'rose'
                      ? 'bg-rose-500'
                      : budget.tone === 'amber'
                        ? 'bg-amber-500'
                        : 'bg-[#0D9468]'
                  return (
                    <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9]/80 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                          <span>静态前缀上下文预算预估（KV-Cache 复用层）</span>
                          <span className={`rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-medium ${badgeCls}`}>
                            占窗口 {budget.staticPct}%
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-[#4E5969]">
                          静态 ~{formatTokenCount(budget.totalStaticTokens)} / {formatTokenCount(budget.maxContextTokens)} tok
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
                        <div
                          className={`h-full rounded-full transition-all ${barCls}`}
                          style={{ width: `${Math.max(2, Math.min(100, budget.staticPct))}%` }}
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4E5969]">
                        <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px]">
                          <span>提示词 ~{formatTokenCount(budget.promptTokens)}</span>
                          <span>已挂 {mountedSkillMDs.length} 项技能 ~{formatTokenCount(budget.skillsTokens)}</span>
                          <span>安全与路由 ~{formatTokenCount(budget.guardrailTokens)}</span>
                          <span className="text-[#0B7A56]">
                            压缩前可用对话 ~{formatTokenCount(budget.availableForHistoryTokens)}
                          </span>
                        </div>
                      </div>
                      <div className="mt-1 text-[10.5px] text-[#71717A]">{budget.verdict}</div>
                    </div>
                  )
                })()}

                {/* 0.5. One-Click Enterprise Runtime Scenario Presets */}
                <div className="rounded-xl border border-[#EAECEF] bg-white p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#1D2129]">一键应用企业场景策略（免逐项调参）</span>
                    <span className="text-[10.5px] text-[#86909C]">点击自动填充循环、确认、压缩与温度参数</span>
                  </div>
                  <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                    {RUNTIME_SCENARIO_PRESETS.map((preset) => {
                      const active =
                        editMaxIter === preset.maxIterations &&
                        editApprovalPolicy === preset.approvalPolicy &&
                        editCompactionThreshold === preset.compactionThresholdPct
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setEditMaxIter(preset.maxIterations)
                            setEditApprovalPolicy(preset.approvalPolicy)
                            setEditCompactionThreshold(preset.compactionThresholdPct)
                            setEditKeepRecentTurns(preset.keepRecentTurns)
                            setEditEnableLoopGuard(preset.enableLoopGuard)
                            setEditTemperature(preset.temperature)
                            setEditMaxOutputTokens(preset.maxOutputTokens)
                            flash(`已应用「${preset.label}」运行策略（记得点击右上角保存生效）`)
                          }}
                          className={`rounded-xl border p-2.5 text-left transition ${
                            active
                              ? 'border-[#0D9468] bg-[#EEF7F3]/75'
                              : 'border-[#EAECEF] bg-[#FAFAFB] hover:border-[#0D9468]/45 hover:bg-white'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="whitespace-nowrap font-semibold text-[#1D2129]">{preset.label}</div>
                            <span className="inline-block rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56] ring-1 ring-black/[0.04]">
                              {preset.badge}
                            </span>
                          </div>
                          <div className="mt-1.5 text-[10.5px] leading-relaxed text-[#52525B]">{preset.desc}</div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* 1. Max Iterations & Continuation */}
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                      <Gauge className="h-4 w-4 text-[#0D9468]" />
                      <span>最大自主循环轮数</span>
                    </div>
                    <span className="rounded-full bg-[#EEF7F3] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0B7A56]">
                      当前上限：{editMaxIter} 轮
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#86909C]">
                    控制单次对话中助手最多可连续思考并调用工具的轮次。达到上限不会报错中断，而是自动总结阶段性成果并在对话内提供「一键继续 +5 轮」按钮。
                  </p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-4">
                    {MAX_ITERATION_PRESETS.map((p) => {
                      const active = editMaxIter === p.value
                      return (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => setEditMaxIter(p.value)}
                          className={`rounded-xl border p-2.5 text-left transition ${
                            active
                              ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                              : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-[#0D9468]/50'
                          }`}
                        >
                          <div className="font-semibold">{p.label}</div>
                          <div className="mt-0.5 text-[10.5px] opacity-80">{p.desc}</div>
                        </button>
                      )
                    })}
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <input
                      id="ag-runtime-max-iter-slider"
                      name="agent_runtime_max_iter"
                      aria-label="最大自主循环轮数滑块"
                      type="range"
                      min={2}
                      max={30}
                      step={1}
                      value={editMaxIter}
                      onChange={(e) => setEditMaxIter(Number(e.target.value))}
                      className="h-1.5 flex-1 cursor-pointer accent-[#0D9468]"
                    />
                    <span className="w-12 text-right font-mono text-xs font-semibold text-[#1D2129]">
                      {editMaxIter} 轮
                    </span>
                  </div>
                </div>

                {/* 2. Human-in-the-Loop (HITL) Confirmation Policy */}
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-4">
                  <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                    <Hand className="h-4 w-4 text-amber-600" />
                    <span>人工确认策略 (Human-in-the-Loop)</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#86909C]">
                    决定助手执行变更操作前何时暂停并弹出对话内确认卡（支持「同意并继续 / 本会话免确认 / 拒绝并给建议」）。在技能中心勾选「需人工确认」的技能始终优先暂停。
                  </p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {APPROVAL_POLICY_PRESETS.map((pol) => {
                      const active = editApprovalPolicy === pol.id
                      return (
                        <button
                          key={pol.id}
                          type="button"
                          onClick={() => setEditApprovalPolicy(pol.id as any)}
                          className={`rounded-xl border p-3 text-left transition ${
                            active
                              ? 'border-[#0D9468] bg-[#EEF7F3]'
                              : 'border-[#EAECEF] bg-white hover:border-[#0D9468]/50'
                          }`}
                        >
                          <div className={`font-semibold ${active ? 'text-[#0B7A56]' : 'text-[#1D2129]'}`}>
                            {pol.label}
                          </div>
                          <div className="mt-1 text-[10.5px] leading-relaxed text-[#4E5969]">
                            {pol.desc}
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  <div className="mt-3 border-t border-[#EAECEF] pt-3">
                    <div className="mb-1.5 font-medium text-[#1D2129]">
                      指定必须人工确认的内置工具（可选 · 已选 {editRequireApprovalTools.length} 项）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {MUTATING_TOOL_OPTIONS.map((t) => {
                        const checked = editRequireApprovalTools.includes(t.id)
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() =>
                              setEditRequireApprovalTools(
                                checked
                                  ? editRequireApprovalTools.filter((x) => x !== t.id)
                                  : [...editRequireApprovalTools, t.id],
                              )
                            }
                            title={t.desc}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                              checked
                                ? 'border-amber-400 bg-amber-50 font-medium text-amber-900'
                                : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-amber-300'
                            }`}
                          >
                            <span>{t.label}</span>
                            <span className="font-mono text-[9.5px] opacity-65">{t.id}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>

                {/* 3. Loop Guard & Tool Protections */}
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-4">
                  <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                    <ShieldCheck className="h-4 w-4 text-[#0D9468]" />
                    <span>防死循环守卫与单步执行保护</span>
                  </div>
                  <label className="mt-2.5 flex cursor-pointer items-center justify-between rounded-xl border border-[#EAECEF] bg-white px-3.5 py-2.5">
                    <div>
                      <div className="font-medium text-[#1D2129]">开启智能循环守卫（推荐）</div>
                      <div className="text-[11px] text-[#86909C]">
                        自动检测完全相同参数反复调用或连续报错，先注入策略切换提示，多次无效后自动熔断，防止空烧 Token
                      </div>
                    </div>
                    <input
                      id="ag-enable-loop-guard"
                      name="agent_enable_loop_guard"
                      type="checkbox"
                      checked={editEnableLoopGuard}
                      onChange={(e) => setEditEnableLoopGuard(e.target.checked)}
                      className="h-4 w-4 accent-[#0D9468]"
                    />
                  </label>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="ag-tool-timeout" className="mb-1 flex items-center gap-1 text-[11px] font-medium text-[#4E5969]">
                        <Clock className="h-3 w-3" />
                        单次工具调用超时（秒）
                      </label>
                      <select
                        id="ag-tool-timeout"
                        name="agent_tool_timeout"
                        value={editToolTimeoutSec}
                        onChange={(e) => setEditToolTimeoutSec(Number(e.target.value))}
                        className="h-8 w-full rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value={30}>30 秒（快速响应）</option>
                        <option value={60}>60 秒（标准推荐）</option>
                        <option value={120}>120 秒（大表格/复杂脚本）</option>
                        <option value={180}>180 秒（深度数据处理）</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ag-tool-max-chars" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                        单次工具输出截断上限（防撑爆上下文）
                      </label>
                      <select
                        id="ag-tool-max-chars"
                        name="agent_tool_max_chars"
                        value={editToolOutputMaxChars}
                        onChange={(e) => setEditToolOutputMaxChars(Number(e.target.value))}
                        className="h-8 w-full rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value={3000}>3,000 字符（极简省 Token）</option>
                        <option value={6000}>6,000 字符（标准平衡推荐）</option>
                        <option value={12000}>12,000 字符（长文档与代码阅读）</option>
                        <option value={20000}>20,000 字符（大上下文模型专用）</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* 4. 3-Tier Context Window Compaction */}
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                      <Archive className="h-4 w-4 text-indigo-600" />
                      <span>上下文窗口超限管理（三层渐进压缩）</span>
                    </div>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-indigo-700">
                      达到 {editCompactionThreshold}% 自动压缩 · 保留近 {editKeepRecentTurns} 轮
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#86909C]">
                    参考业界长程 Agent 最佳实践：1）超大工具输出先折叠截断；2）达到阈值时自动把较早对话提炼为「核心目标 / 关键决策 / 产物文件 / 待办事项」四段式记忆检查点；3）员工也可随时输入 <code className="rounded bg-white px-1">/compact</code> 手动整理。
                  </p>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#4E5969]">
                        <label htmlFor="ag-compaction-threshold">自动压缩触发阈值</label>
                        <span className="font-mono font-semibold text-[#0B7A56]">{editCompactionThreshold}%</span>
                      </div>
                      <input
                        id="ag-compaction-threshold"
                        name="agent_compaction_threshold"
                        type="range"
                        min={55}
                        max={90}
                        step={5}
                        value={editCompactionThreshold}
                        onChange={(e) => setEditCompactionThreshold(Number(e.target.value))}
                        className="h-1.5 w-full cursor-pointer accent-[#0D9468]"
                      />
                      <div className="mt-1 flex justify-between text-[10px] text-[#86909C]">
                        <span>55%（更省钱）</span>
                        <span>75%（推荐）</span>
                        <span>90%（最大化原文）</span>
                      </div>
                    </div>
                    <div>
                      <div className="mb-1.5 text-[11px] font-medium text-[#4E5969]">
                        压缩时完整保留的近期对话轮次
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[2, 4, 6, 8, 12].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => setEditKeepRecentTurns(n)}
                            className={`rounded-lg border px-3 py-1 font-mono text-xs transition ${
                              editKeepRecentTurns === n
                                ? 'border-[#0D9468] bg-[#EEF7F3] font-semibold text-[#0B7A56]'
                                : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-[#0D9468]/50'
                            }`}
                          >
                            {n} 轮
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 5. LLM Generation Style & Automatic Model Failover */}
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                      <Sparkles className="h-4 w-4 text-[#0D9468]" />
                      <span>回答严谨度与自动容灾</span>
                    </div>
                    <span className="rounded-full bg-[#EEF7F3] px-2.5 py-0.5 text-[10.5px] font-medium text-[#0B7A56]">
                      多模型池故障转移已就绪
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#86909C]">
                    调节模型生成温度（越低越严谨、越少自由发挥）与单次最大输出长度；当主模型临时限流或超时失败时，系统自动切换至模型池中下一个可用对话模型续跑。
                  </p>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[#4E5969]">
                        <label htmlFor="ag-temperature">温度 Temperature</label>
                        <span className="font-mono font-semibold text-[#0B7A56]">{editTemperature.toFixed(1)}</span>
                      </div>
                      <div className="mb-2 flex gap-1.5">
                        {[
                          { v: 0.1, label: '严谨合规 0.1' },
                          { v: 0.3, label: '均衡办公 0.3' },
                          { v: 0.7, label: '创意策划 0.7' },
                        ].map((tp) => (
                          <button
                            key={tp.v}
                            type="button"
                            onClick={() => setEditTemperature(tp.v)}
                            className={`rounded-md border px-2 py-0.5 text-[10.5px] transition ${
                              Math.abs(editTemperature - tp.v) < 0.05
                                ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                                : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-[#0D9468]/50'
                            }`}
                          >
                            {tp.label}
                          </button>
                        ))}
                      </div>
                      <input
                        id="ag-temperature"
                        name="agent_temperature"
                        type="range"
                        min={0}
                        max={1.2}
                        step={0.1}
                        value={editTemperature}
                        onChange={(e) => setEditTemperature(Number(e.target.value))}
                        className="h-1.5 w-full cursor-pointer accent-[#0D9468]"
                      />
                    </div>
                    <div>
                      <label htmlFor="ag-max-output-tokens" className="mb-1.5 block text-[11px] font-medium text-[#4E5969]">
                        单次回复最大输出长度 (Max Tokens)
                      </label>
                      <select
                        id="ag-max-output-tokens"
                        name="agent_max_output_tokens"
                        value={editMaxOutputTokens}
                        onChange={(e) => setEditMaxOutputTokens(Number(e.target.value))}
                        className="h-8 w-full rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs text-[#1D2129]"
                      >
                        <option value={2048}>2,048 tokens（精简问答）</option>
                        <option value={4096}>4,096 tokens（标准办公推荐）</option>
                        <option value={8192}>8,192 tokens（长报告与方案起草）</option>
                        <option value={16384}>16,384 tokens（超长 HTML/代码生成）</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {configSubTab === 'sandbox' && (
              <div className="space-y-4 text-xs">
                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] p-4">
                  <div>
                    <div className="font-semibold text-[#1D2129]">启用云端隔离沙箱 (Docker Runtime)</div>
                    <div className="mt-0.5 text-[#86909C]">
                      Brain Outside Sandbox：仅代码执行与 Office 产物生成进入隔离容器，API Key 与凭据零入箱
                    </div>
                  </div>
                  <input
                    id="ag-edit-sandbox"
                    name="agent_sandbox_enabled"
                    type="checkbox"
                    checked={editSandbox}
                    onChange={(e) => setEditSandbox(e.target.checked)}
                    className="h-4 w-4 accent-[#0D9468]"
                  />
                </label>
                <div>
                  <label htmlFor="ag-edit-net-policy" className="mb-1.5 block font-medium text-[#4E5969]">沙箱网络出访策略</label>
                  <select
                    id="ag-edit-net-policy"
                    name="agent_net_policy"
                    value={editNetPolicy}
                    onChange={(e) => setEditNetPolicy(e.target.value)}
                    className="w-full rounded-lg border border-[#D9DEE8] bg-white px-3 py-2 text-xs text-[#1D2129]"
                  >
                    <option value="none">完全断网（none · 最安全推荐）</option>
                    <option value="allowlist">企业域名白名单（allowlist）</option>
                    <option value="public">允许公网访问（public）</option>
                  </select>
                </div>
              </div>
            )}
            </div>

            {canManageAgents ? (
              <div className="flex shrink-0 items-center justify-between gap-2.5 border-t border-[#F1F5F9] bg-[#FAFAFB]/95 px-5 py-3">
                <div className="flex items-center gap-2.5">
                  <button
                    onClick={handleSaveConfig}
                    className="rounded-lg bg-[#0D9468] px-5 py-2 text-xs font-medium text-white shadow-2xs hover:bg-[#0B7A56]"
                  >
                    保存配置
                  </button>
                  <button
                    onClick={() => setShowNewVerModal(true)}
                    className="rounded-lg border border-[#EAECEF] bg-white px-4 py-2 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    保存并发布新版本
                  </button>
                </div>
                <span className="hidden text-[11px] text-[#8E95A2] sm:inline">修改后可在右侧实时测试效果</span>
              </div>
            ) : (
              <div className="shrink-0 border-t border-[#F1F5F9] bg-[#FAFAFB]/95 px-5 py-3 text-[11px] text-[#86909C]">
                当前为普通员工只读视角，可在右侧实时体验「效果测试」；如需调整运行参数或发布版本请联系部门/企业管理员。
              </div>
            )}
          </div>

          {/* Right Live Debug Chat Column */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:col-span-5">
            <AgentChatPanel
              agent={selectedAgent}
              modelProviderId={editModelId}
              currentUserRole={currentUserRole}
              sessionId={debugSessionId}
              onSessionChange={setDebugSessionId}
              events={debugEvents}
              onEventsChange={setDebugEvents}
              onCompleted={() => loadDetailData(selectedAgent.id)}
              compact
              headerTitle="效果测试"
            />
          </div>
        </div>
      )}

      {/* TAB 2: 版本管理 (Exact Screenshot 6!) */}
      {detailTab === 'versions' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto w-full max-w-[1440px] space-y-4">
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setShowNewVerModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                <Plus className="h-3.5 w-3.5" />
                创建版本
              </button>
              <button
                onClick={() => setShowTrafficModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9DEE8] bg-white px-4 py-2 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Sliders className="h-3.5 w-3.5" />
                配置流量路由
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F8FAFC] text-[#4E5969]">
                  <tr>
                    <th className="px-4 py-3 font-medium">版本</th>
                    <th className="px-4 py-3 font-medium">流量路由比例</th>
                    <th className="px-4 py-3 font-medium">版本说明</th>
                    <th className="px-4 py-3 font-medium">发布人</th>
                    <th className="px-4 py-3 font-medium">模型</th>
                    <th className="px-4 py-3 font-medium">发布时间</th>
                    <th className="px-4 py-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {versions.map((v) => (
                    <tr key={v.id} className="hover:bg-[#F9FAFB]">
                      <td className="px-4 py-3.5">
                        <span className="rounded bg-[#EEF7F3] px-2 py-0.5 font-mono font-medium text-[#0B7A56]">
                          {v.version_tag}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono font-semibold text-[#0B7A56]">
                        {v.traffic_weight > 0 ? `${v.traffic_weight}%` : '-'}
                      </td>
                      <td className="px-4 py-3.5 text-[#1D2129]">
                        <div>{v.description || '—'}</div>
                        {v.manifest?.runtime_config && (
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-[#71717A]">
                            <span className="rounded bg-[#F4F5F7] px-1.5 py-0.5 font-mono">
                              {v.manifest.runtime_config.max_iterations || 12} 轮
                            </span>
                            <span className="rounded bg-[#F4F5F7] px-1.5 py-0.5">
                              {v.manifest.runtime_config.approval_policy === 'confirm_writes'
                                ? '写入确认'
                                : v.manifest.runtime_config.approval_policy === 'auto_all'
                                  ? '高效全自动'
                                  : '智能安全'}
                            </span>
                            <span className="rounded bg-[#F4F5F7] px-1.5 py-0.5 font-mono">
                              {v.manifest.runtime_config.compaction_threshold_pct || 75}% 压缩
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-[#4E5969]">{v.published_by}</td>
                      <td className="px-4 py-3.5 text-[#4E5969]">{v.model_name}</td>
                      <td className="px-4 py-3.5 font-mono text-[11px] text-[#86909C]">
                        {new Date(v.created_at).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right">
                        <div className="inline-flex gap-3 whitespace-nowrap">
                          <button
                            onClick={() => {
                              setDiffCompareId('current')
                              setDiffTab('prompt')
                              setDiffOnlyChanges(false)
                              setDiffVersion(v)
                            }}
                            className="whitespace-nowrap text-[#0B7A56] hover:underline"
                          >
                            Diff 对比 / Manifest
                          </button>
                          {v.traffic_weight < 100 && (
                            <button
                              disabled={rollingBackVer}
                              onClick={() => handleRollbackVersion(v)}
                              className="whitespace-nowrap text-indigo-600 hover:underline disabled:opacity-50"
                            >
                              回滚切流
                            </button>
                          )}
                          {v.traffic_weight === 0 && (
                            <button
                              onClick={async () => {
                                await apiJSON(`/api/v1/agents/${selectedAgent.id}/versions/${v.id}`, {
                                  method: 'DELETE',
                                })
                                loadDetailData(selectedAgent.id)
                              }}
                              className="whitespace-nowrap text-[#F53F3F] hover:underline"
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: 渠道配置与一键下发 */}
      {detailTab === 'channels' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto w-full max-w-[1440px] space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              {[
                { key: 'web', title: '独立网页工作台', desc: '员工可直接脱离办公软件，在浏览器随时访问此助手' },
                { key: 'feishu', title: '飞书群与私聊', desc: '在飞书群聊或私聊中 @此助手 即可直接处理工作' },
                { key: 'dingtalk', title: '钉钉群与工作台', desc: '在钉钉群聊与工作台免公网配置直接触发' },
                { key: 'wecom', title: '企业微信机器人', desc: '支持企业微信流式回复与审批卡片确认' },
              ].map((ch) => {
                const enabled = editChannels.includes(ch.key)
                const chCfg = channels.find((c) => c.platform === ch.key)
                return (
                  <div
                    key={ch.key}
                    className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <BrandIcon brand={ch.key as BrandId} size={20} withBadge />
                        <div>
                          <div className="text-sm font-semibold text-[#1D2129]">{ch.title}</div>
                          <div className="mt-1 text-xs text-[#86909C]">{ch.desc}</div>
                        </div>
                      </div>
                      <Switch
                        id={`ag-channel-${ch.key}`}
                        ariaLabel={`绑定${ch.title}`}
                        checked={enabled}
                        onChange={() => toggleItem(editChannels, ch.key, setEditChannels)}
                      />
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-[#F1F5F9] pt-3 text-[11px] text-[#4E5969]">
                      <span>版本策略：{chCfg?.version_policy === 'pinned' ? '指定版本' : '跟随最新版本'}</span>
                      <span className={enabled ? 'font-medium text-[#0D9468]' : 'text-[#86909C]'}>
                        {enabled ? '● 已绑定渠道' : '○ 未启用'}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
            <button
              type="button"
              onClick={handleSaveConfig}
              className="rounded-lg bg-[#0D9468] px-5 py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
            >
              保存渠道绑定
            </button>

            {/* Multi-IM One-Click Dispatch & Launch Announcement Center */}
            <div className="space-y-4 rounded-2xl border border-[#E5E7EB] bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
                    <Send className="h-4 w-4 text-[#0D9468]" />
                    三端办公群一键下发通知
                  </div>
                  <p className="mt-0.5 text-xs text-[#71717A]">
                    助手配置好后，一键生成上线通知卡片并同步推送到飞书、钉钉、企业微信群，或直接复制发群。
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'feishu', label: '飞书群' },
                    { id: 'dingtalk', label: '钉钉群' },
                    { id: 'wecom', label: '企微群' },
                  ].map((im) => {
                    const active = dispatchChannels.includes(im.id)
                    return (
                      <button
                        key={im.id}
                        type="button"
                        onClick={() =>
                          setDispatchChannels((prev) =>
                            prev.includes(im.id) ? prev.filter((x) => x !== im.id) : [...prev, im.id],
                          )
                        }
                        className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition ${
                          active
                            ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                            : 'border-[#E5E7EB] bg-white text-[#52525B] hover:bg-[#F8F9FA]'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {im.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <label htmlFor="ag-dispatch-note" className="mb-1 block text-xs font-medium text-[#4E5969]">
                  附加通知说明（选填）
                </label>
                <input
                  id="ag-dispatch-note"
                  name="agent_dispatch_note"
                  value={dispatchNote}
                  onChange={(e) => setDispatchNote(e.target.value)}
                  placeholder="例如：即日起差旅报销和审批问题可直接 @此助手 查询，支持自动附制度原文。"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={dispatchBusy || dispatchChannels.length === 0}
                  onClick={async () => {
                    setDispatchBusy(true)
                    try {
                      const res = await apiJSON<any>(`/api/v1/agents/${selectedAgent.id}/dispatch`, {
                        method: 'POST',
                        body: JSON.stringify({
                          channels: dispatchChannels,
                          custom_note: dispatchNote,
                          base_url: window.location.origin,
                          dry_run: true,
                        }),
                      })
                      setDispatchResult(res)
                      flash('已生成三端上线通知卡片预览')
                    } catch (e: any) {
                      flash('生成失败：' + (e?.message || '请稍后重试'))
                    } finally {
                      setDispatchBusy(false)
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D9468]/40 bg-[#EEF7F3] px-3.5 py-2 text-xs font-medium text-[#0B7A56] hover:bg-[#DFF2E9] disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  生成通知卡片预览
                </button>
                <button
                  type="button"
                  disabled={dispatchBusy || dispatchChannels.length === 0}
                  onClick={async () => {
                    setDispatchBusy(true)
                    try {
                      const res = await apiJSON<any>(`/api/v1/agents/${selectedAgent.id}/dispatch`, {
                        method: 'POST',
                        body: JSON.stringify({
                          channels: dispatchChannels,
                          custom_note: dispatchNote,
                          base_url: window.location.origin,
                          dry_run: false,
                        }),
                      })
                      setDispatchResult(res)
                      flash(
                        res.sent_count > 0
                          ? `已成功推送到 ${res.sent_count} 个办公群`
                          : '已完成推送检测，未配置群机器人的渠道可直接复制下方卡片发群',
                      )
                    } catch (e: any) {
                      flash('下发失败：' + (e?.message || '请检查权限'))
                    } finally {
                      setDispatchBusy(false)
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  {dispatchBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  一键推送到已配群
                </button>
              </div>

              {dispatchResult && (
                <div className="space-y-3 rounded-xl border border-[#EAECEF] bg-[#F8F9FA] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(dispatchResult.results || []).map((r) => (
                        <span
                          key={r.platform}
                          title={r.detail}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            r.status === 'sent'
                              ? 'bg-[#EEF7F3] text-[#0B7A56]'
                              : r.status === 'failed'
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-white text-[#52525B] border border-black/[0.08]'
                          }`}
                        >
                          {r.platform_label}：{r.status === 'sent' ? '已推送' : r.status === 'unconfigured' ? '待配群机器人' : r.status === 'failed' ? '推送失败' : '卡片就绪'}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(dispatchResult.announcement_markdown)
                        setDispatchCopied(true)
                        setTimeout(() => setDispatchCopied(false), 2000)
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-2.5 py-1 text-[11px] font-medium text-[#27272A] hover:bg-[#F4F5F7]"
                    >
                      {dispatchCopied ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
                      {dispatchCopied ? '已复制' : '复制通知文案'}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap rounded-lg border border-black/[0.06] bg-white p-3 font-sans text-xs leading-relaxed text-[#27272A]">
                    {dispatchResult.announcement_markdown}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: 接入配置 */}
      {detailTab === 'access' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto w-full max-w-[1440px] space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-[#1D2129]">公网 / 标准 SSE 访问</div>
                  <div className="mt-0.5 text-[#86909C]">
                    开启后允许业务系统通过标准 SSE 接口调用此 Agent（关闭后立即拒绝外部请求）
                  </div>
                </div>
                <input
                  id="ag-access-public"
                  name="agent_access_public"
                  aria-label="开启公网标准 SSE 访问"
                  type="checkbox"
                  checked={editAccess.public_api_enabled}
                  onChange={(e) =>
                    setEditAccess((p) => ({ ...p, public_api_enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0D9468]"
                />
              </div>
              <div className="rounded-lg bg-[#F8FAFC] p-3 font-mono text-[11px] text-[#1D2129]">
                POST /api/v1/chat/stream — {`{"agent_id":"${selectedAgent.id}","prompt":"..."}`}
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-[#1D2129]">内网私有链接访问 (VPC / LAN)</div>
                  <div className="mt-0.5 text-[#86909C]">
                    限定仅通过企业内网网关地址访问，数据不出局域网
                  </div>
                </div>
                <input
                  id="ag-access-private-vpc"
                  name="agent_access_private_vpc"
                  aria-label="开启内网私有链接访问"
                  type="checkbox"
                  checked={editAccess.private_vpc_enabled}
                  onChange={(e) =>
                    setEditAccess((p) => ({ ...p, private_vpc_enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0D9468]"
                />
              </div>
              <input
                id="ag-access-private-endpoint"
                name="agent_access_private_endpoint"
                aria-label="内网访问地址"
                value={editAccess.private_endpoint}
                onChange={(e) =>
                  setEditAccess((p) => ({ ...p, private_endpoint: e.target.value }))
                }
                placeholder="内网访问地址，例如：http://10.0.12.8:8080/api/v1"
                className="w-full rounded-lg border border-[#D9DEE8] px-3 py-2 font-mono text-xs text-[#1D2129]"
              />
            </div>

            <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-[#0B7A56]" />
                  <div>
                    <div className="text-sm font-semibold text-[#1D2129]">A2A 协同发现开关 (Agent Card)</div>
                    <div className="mt-0.5 text-[#86909C]">
                      对外暴露标准 Agent Card 供其他企业智能体路由协同调用
                    </div>
                  </div>
                </div>
                <input
                  id="ag-access-a2a"
                  name="agent_access_a2a"
                  aria-label="开启 A2A 协同发现开关"
                  type="checkbox"
                  checked={editAccess.a2a_enabled}
                  onChange={(e) =>
                    setEditAccess((p) => ({ ...p, a2a_enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0D9468]"
                />
              </div>
              <pre className="max-h-48 overflow-auto rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-3 font-mono text-[11px] text-[#1D2129]">
                {agentCardJSON}
              </pre>
            </div>

            <button
              onClick={handleSaveAccess}
              className="rounded-lg bg-[#0D9468] px-5 py-2 text-xs font-medium text-white hover:bg-[#0B7A56]"
            >
              保存接入配置
            </button>
          </div>
        </div>
      )}

      {/* TAB 5: 数据监控 / 实时监控 (Exact Screenshot 3!) */}
      {detailTab === 'monitor' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto w-full max-w-[1440px] space-y-5">
            {/* Top Category Pills & Refresh */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'traffic', label: '用户流量', dot: 'bg-[#0D9468]' },
                  { id: 'cost', label: '积分消耗', dot: 'bg-[#0B7A56]' },
                  { id: 'latency', label: '性能耗时', dot: 'bg-[#7C3AED]' },
                  { id: 'quality', label: '质量状态', dot: 'bg-[#F59E0B]' },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setMonitorCategory(p.id as any)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      monitorCategory === p.id
                        ? 'bg-[#0D9468] text-white shadow-sm'
                        : 'border border-[#E5E7EB] bg-white text-[#4E5969] hover:text-[#1D2129]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        monitorCategory === p.id ? 'bg-white' : p.dot
                      }`}
                    />
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-[11px]">
                  {(
                    [
                      { id: '24h', label: '近 24 小时' },
                      { id: '7d', label: '近 7 天' },
                      { id: '30d', label: '近 30 天' },
                    ] as const
                  ).map((rng) => (
                    <button
                      key={rng.id}
                      type="button"
                      onClick={() => {
                        setMonitorRange(rng.id)
                        loadDetailData(selectedAgent.id, rng.id)
                      }}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        monitorRange === rng.id
                          ? 'bg-white text-[#0B7A56] shadow-2xs'
                          : 'text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      {rng.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!metrics?.trend?.length}
                  onClick={() => {
                    const rows = (metrics?.trend || []).map((t) =>
                      [
                        t.time,
                        t.sessions,
                        t.traces,
                        t.errors,
                        t.tokens ?? 0,
                        (t.credits ?? 0).toFixed(2),
                        t.avg_duration_ms ?? 0,
                        t.avg_ttft_ms ?? 0,
                        t.success_rate_pct ?? 100,
                      ].join(','),
                    )
                    const csv =
                      '\uFEFF时段,会话数,对话量,异常数,Token消耗,积分消耗,平均耗时(ms),首Token(ms),成功率(%)\r\n' +
                      rows.join('\r\n') +
                      '\r\n'
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `corpdock-agent-${selectedAgent.slug || selectedAgent.id}-${monitorRange}.csv`
                    a.click()
                    URL.revokeObjectURL(url)
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出 CSV
                </button>
                <button
                  type="button"
                  onClick={() => loadDetailData(selectedAgent.id, monitorRange)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs text-[#4E5969] hover:text-[#0B7A56]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  刷新
                </button>
              </div>
            </div>

            {/* 5 Crisp KPI Cards */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className={`rounded-xl border bg-white p-4 transition ${monitorCategory === 'traffic' ? 'border-[#0D9468] ring-1 ring-[#0D9468]/20' : 'border-[#E5E7EB]'}`}>
                <div className="text-xs text-[#86909C]">会话数 / 活跃用户</div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-[#1D2129]">{kpi?.sessions ?? 0}</span>
                  <span className="text-xs text-[#86909C]">{kpi?.dau ?? 0} DAU</span>
                </div>
              </div>
              <div className={`rounded-xl border bg-white p-4 transition ${monitorCategory === 'quality' ? 'border-[#F59E0B] ring-1 ring-amber-400/25' : 'border-[#E5E7EB]'}`}>
                <div className="text-xs text-[#86909C]">成功率 / 满意度</div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-bold text-[#0B7A56]">{(kpi?.success_rate_pct ?? 100).toFixed(1)}%</span>
                  <span className="text-xs text-[#86909C]">👍 {kpi?.thumbs_up ?? 0} / 👎 {kpi?.thumbs_down ?? 0}</span>
                </div>
              </div>
              <div className={`rounded-xl border bg-white p-4 transition ${monitorCategory === 'cost' ? 'border-[#0B7A56] ring-1 ring-[#0D9468]/25' : 'border-[#E5E7EB]'}`}>
                <div className="text-xs text-[#86909C]">累计消耗积分</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-[#0B7A56]">{(kpi?.credits_used ?? 0).toFixed(2)}</span>
                  <span className="text-xs text-[#86909C]">积分</span>
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-[#86909C]">
                  {(kpi?.tokens_used ?? 0).toLocaleString()} tokens
                </div>
              </div>
              <div className={`rounded-xl border bg-white p-4 transition ${monitorCategory === 'latency' ? 'border-[#7C3AED] ring-1 ring-violet-500/25' : 'border-[#E5E7EB]'}`}>
                <div className="text-xs text-[#86909C]">首 Token 耗时 P50/P90/P99</div>
                <div className="mt-2 font-mono text-sm font-bold text-[#0EA5E9]">
                  {formatMs(kpi?.ttft_p50_ms ?? 0)} / {formatMs(kpi?.ttft_p90_ms ?? 0)} /{' '}
                  {formatMs(kpi?.ttft_p99_ms ?? 0)}
                </div>
              </div>
              <div className={`rounded-xl border bg-white p-4 transition ${monitorCategory === 'latency' ? 'border-[#7C3AED] ring-1 ring-violet-500/25' : 'border-[#E5E7EB]'}`}>
                <div className="text-xs text-[#86909C]">单次对话耗时 P50/P90/P99</div>
                <div className="mt-2 font-mono text-sm font-bold text-[#0B7A56]">
                  {formatMs(kpi?.duration_p50_ms ?? 0)} / {formatMs(kpi?.duration_p90_ms ?? 0)} /{' '}
                  {formatMs(kpi?.duration_p99_ms ?? 0)}
                </div>
              </div>
            </div>

            {/* Agent Runtime Experience Telemetry Strip (Loop Depth · HITL · Context Compaction · Loop Guard) */}
            {metrics?.runtime_health && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3.5 text-xs">
                  <div className="flex items-center justify-between text-[#86909C]">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <Gauge className="h-3.5 w-3.5 text-[#0D9468]" />
                      平均自主循环深度
                    </span>
                    <span className="font-mono text-[10.5px] text-[#0B7A56]">上限 {selectedAgent.max_iterations || 12} 轮</span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-bold text-[#1D2129]">
                      {metrics.runtime_health.avg_steps_per_turn.toFixed(1)} 轮
                    </span>
                    <span className="text-[11px] text-[#86909C]">
                      触顶 {metrics.runtime_health.max_steps_hits} 次 · 子专家 {metrics.runtime_health.subagent_delegations} 次
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3.5 text-xs">
                  <div className="flex items-center justify-between text-[#86909C]">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <Hand className="h-3.5 w-3.5 text-amber-600" />
                      人工确认 (HITL)
                    </span>
                    <span className="text-[10.5px] text-[#4E5969]">
                      技能 {metrics.runtime_health.hitl_skill_count} · 写入 {metrics.runtime_health.hitl_builtin_count} · MCP {metrics.runtime_health.hitl_mcp_count}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-bold text-[#1D2129]">
                      {metrics.runtime_health.hitl_total} 次
                    </span>
                    <span className="text-[11px] text-[#86909C]">
                      批准 {metrics.runtime_health.hitl_approved} / 拒绝 {metrics.runtime_health.hitl_rejected} / 待处理 {metrics.runtime_health.hitl_pending}
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3.5 text-xs">
                  <div className="flex items-center justify-between text-[#86909C]">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <Archive className="h-3.5 w-3.5 text-indigo-600" />
                      上下文压缩与缓存
                    </span>
                    <span className="font-mono text-[10.5px] text-indigo-700">
                      {Number(metrics.runtime_health.kv_cache_hit_pct || 0) > 0
                        ? `⚡ 缓存 ${metrics.runtime_health.kv_cache_hit_pct}%`
                        : `阈值 ${selectedAgent.compaction_threshold_pct || 75}%`}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-bold text-[#1D2129]">
                      {metrics.runtime_health.compaction_count} 次
                    </span>
                    <span className="text-[11px] text-[#86909C]">
                      省 {formatTokenCount(metrics.runtime_health.compaction_saved_tokens)} tok
                      {Number(metrics.runtime_health.kv_cache_hit_tokens || 0) > 0
                        ? ` · 命中 ${formatTokenCount(metrics.runtime_health.kv_cache_hit_tokens || 0)}`
                        : ''}
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-[#EAECEF] bg-[#FAFAFB] p-3.5 text-xs">
                  <div className="flex items-center justify-between text-[#86909C]">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#0D9468]" />
                      防死循环守卫干预
                    </span>
                    <span className="text-[10.5px] text-[#0B7A56]">
                      {selectedAgent.enable_loop_guard === false ? '未开启' : '实时护航中'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-bold text-[#1D2129]">
                      {metrics.runtime_health.loop_guard_interventions} 次
                    </span>
                    <span className="text-[11px] text-[#86909C]">
                      {metrics.runtime_health.loop_guard_interventions === 0
                        ? '本周期零死循环空转'
                        : '已自动介入纠偏省 Token'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Trend Charts — Dynamically Driven by Active Monitor Category Pill */}
            {(() => {
              const chartMeta = {
                traffic: {
                  leftTitle: '会话量趋势 (Session)',
                  leftKey: 'sessions',
                  leftName: '活跃 Session',
                  leftColor: '#059669',
                  rightTitle: '对话请求量趋势 (Trace)',
                  rightKey: 'traces',
                  rightName: '对话量',
                  rightColor: '#0284C7',
                },
                cost: {
                  leftTitle: 'Token 消耗趋势',
                  leftKey: 'tokens',
                  leftName: 'Token 数',
                  leftColor: '#0D9468',
                  rightTitle: '企业积分消耗趋势',
                  rightKey: 'credits',
                  rightName: '消耗积分',
                  rightColor: '#D97706',
                },
                latency: {
                  leftTitle: '单次回答平均耗时 (ms)',
                  leftKey: 'avg_duration_ms',
                  leftName: '平均耗时(ms)',
                  leftColor: '#7C3AED',
                  rightTitle: '首 Token 响应耗时 (TTFT ms)',
                  rightKey: 'avg_ttft_ms',
                  rightName: '首字延迟(ms)',
                  rightColor: '#0EA5E9',
                },
                quality: {
                  leftTitle: '回答成功率趋势 (%)',
                  leftKey: 'success_rate_pct',
                  leftName: '成功率(%)',
                  leftColor: '#059669',
                  rightTitle: '运行异常与报错数 (Error)',
                  rightKey: 'errors',
                  rightName: '异常次数',
                  rightColor: '#E11D48',
                },
              }[monitorCategory]

              return (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
                    <div className="mb-4 text-sm font-semibold text-[#1D2129]">{chartMeta.leftTitle}</div>
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={metrics?.trend || []}>
                          <defs>
                            <linearGradient id="leftMonitorGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={chartMeta.leftColor} stopOpacity={0.28} />
                              <stop offset="95%" stopColor={chartMeta.leftColor} stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                          <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#86909C' }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#86909C' }} />
                          <Tooltip />
                          <Area
                            type="monotone"
                            dataKey={chartMeta.leftKey}
                            name={chartMeta.leftName}
                            stroke={chartMeta.leftColor}
                            strokeWidth={2}
                            fill="url(#leftMonitorGrad)"
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
                    <div className="mb-4 text-sm font-semibold text-[#1D2129]">{chartMeta.rightTitle}</div>
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={metrics?.trend || []}>
                          <defs>
                            <linearGradient id="rightMonitorGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={chartMeta.rightColor} stopOpacity={0.28} />
                              <stop offset="95%" stopColor={chartMeta.rightColor} stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                          <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#86909C' }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#86909C' }} />
                          <Tooltip />
                          <Area
                            type="monotone"
                            dataKey={chartMeta.rightKey}
                            name={chartMeta.rightName}
                            stroke={chartMeta.rightColor}
                            strokeWidth={2}
                            fill="url(#rightMonitorGrad)"
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              )
            })()}

            {/* Top 10 Tools Distribution Bar Card */}
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
              <div className="mb-4 flex items-center justify-between">
                <span className="text-sm font-semibold text-[#1D2129]">工具调用次数分布 (Top10 工具)</span>
                <span className="text-xs text-[#86909C]">实时聚合自 PostgreSQL session_events</span>
              </div>
              {(metrics?.top_tools || []).length === 0 ? (
                <div className="py-8 text-center text-xs text-[#86909C]">
                  暂无工具调用记录，去「Agent 配置 → 效果测试」跑一次沙箱任务即可实时看到工具分布。
                </div>
              ) : (
                <div className="space-y-3">
                  {(metrics?.top_tools || []).map((t, i) => {
                    const colors = ['#0D9468', '#0D9488', '#0284C7', '#7C3AED', '#D97706']
                    const pct = Math.round((t.count / maxToolCount) * 100)
                    return (
                      <div key={t.name} className="flex items-center gap-3 text-xs">
                        <div className="w-40 truncate text-right font-mono text-[#4E5969]">
                          {t.name}
                        </div>
                        <div className="h-5 flex-1 overflow-hidden rounded bg-[#F2F3F5]">
                          <div
                            className="h-full rounded transition-all"
                            style={{
                              width: `${Math.max(8, pct)}%`,
                              backgroundColor: colors[i % colors.length],
                            }}
                          />
                        </div>
                        <div className="w-16 font-mono font-semibold text-[#1D2129]">
                          {t.count} 次
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Publish New Version */}
      {showNewVerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-[#1D2129]">发布新版本快照 (Manifest v2.0)</h3>
            <p className="mt-1 text-xs text-[#86909C]">
              将当前模型、System Prompt、Skills、连接器与知识库冻结为不可变版本快照，并切换为 100% 主流版本。
            </p>
            <textarea
              id="ag-new-ver-desc"
              name="agent_new_ver_desc"
              aria-label="新版本变更说明"
              rows={3}
              value={newVerDesc}
              onChange={(e) => setNewVerDesc(e.target.value)}
              placeholder="输入本次版本变更说明，例如：优化销售报表提示词并新增财务合规 Skill"
              className="mt-4 w-full rounded-lg border border-[#D9DEE8] p-3 text-xs text-[#1D2129] outline-none focus:border-[#0D9468]"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setShowNewVerModal(false)}
                className="rounded-lg border border-[#D9DEE8] px-4 py-2 text-xs text-[#4E5969]"
              >
                取消
              </button>
              <button
                onClick={handlePublishVersion}
                className="rounded-lg bg-[#0D9468] px-4 py-2 text-xs font-medium text-white"
              >
                确认发布
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Canary Traffic Routing */}
      {showTrafficModal && (() => {
        const totalPct = computeTrafficSum(trafficWeights)
        const palette = ['#0D9468', '#4F46E5', '#D97706', '#64748B']
        const verIds = versions.map((v) => v.id)
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-[#1D2129]">配置灰度流量路由</h3>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                    totalPct === 100
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  合计 {totalPct}% {totalPct === 100 ? '✓' : '≠ 100%'}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#86909C]">设置各版本的线上流量占比，所有版本之和必须等于 100%。</p>

              {/* Stacked Traffic Bar */}
              <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-[#F2F3F5]">
                {versions.map((v, idx) => {
                  const pct = Math.max(0, Number(trafficWeights[v.id] ?? 0))
                  if (pct <= 0) return null
                  return (
                    <div
                      key={v.id}
                      style={{ width: `${Math.min(100, pct)}%`, backgroundColor: palette[idx % palette.length] }}
                      title={`${v.version_tag}: ${pct}%`}
                      className="h-full transition-all"
                    />
                  )
                })}
              </div>

              {/* 1-Click Canary Presets */}
              {versions.length >= 2 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-[#71717A]">快捷灰度：</span>
                  {[
                    { label: '10% 灰度', pct: 10 },
                    { label: '30% 放量', pct: 30 },
                    { label: '50% A/B 均分', pct: 50 },
                    { label: '100% 全量最新', pct: 100 },
                  ].map((pr) => (
                    <button
                      key={pr.pct}
                      type="button"
                      onClick={() => setTrafficWeights(applyCanaryPreset(verIds, pr.pct))}
                      className="rounded-md border border-[#E5E7EB] bg-[#F8F9FA] px-2 py-0.5 font-medium text-[#3F3F46] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-4 space-y-3">
                {versions.map((v, idx) => (
                  <div key={v.id} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: palette[idx % palette.length] }}
                        />
                        <span className="font-mono font-semibold text-[#0B7A56]">{v.version_tag}</span>
                        {idx === 0 && (
                          <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[10px] text-[#0B7A56]">最新</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          id={`ag-traffic-${v.id}`}
                          name={`agent_traffic_${v.id}`}
                          aria-label={`版本 ${v.version_tag} 流量权重百分比`}
                          type="number"
                          min={0}
                          max={100}
                          value={trafficWeights[v.id] ?? 0}
                          onChange={(e) =>
                            setTrafficWeights((p) => ({ ...p, [v.id]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))
                          }
                          className="w-20 rounded-lg border border-[#D9DEE8] px-2.5 py-1 text-right font-mono"
                        />
                        <span>%</span>
                      </div>
                    </div>
                    <input
                      id={`ag-traffic-slider-${v.id}`}
                      name={`agent_traffic_slider_${v.id}`}
                      aria-label={`拖动调整 ${v.version_tag} 流量占比`}
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={trafficWeights[v.id] ?? 0}
                      onChange={(e) =>
                        setTrafficWeights((p) => ({ ...p, [v.id]: Number(e.target.value) }))
                      }
                      className="h-1.5 w-full cursor-pointer accent-[#0D9468]"
                    />
                  </div>
                ))}
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTrafficModal(false)}
                  className="rounded-lg border border-[#D9DEE8] px-4 py-2 text-xs text-[#4E5969]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={totalPct !== 100}
                  onClick={handleSaveTraffic}
                  className="rounded-lg bg-[#0D9468] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-40"
                >
                  保存路由
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Modal: Manifest v2.0 & Prompt LCS Line Diff + 1-Click Rollback */}
      {diffVersion && selectedAgent && (() => {
        const compareTarget =
          diffCompareId === 'current'
            ? {
                label: '当前编辑态 / 最新运行配置',
                prompt: editPrompt,
                manifest: {
                  version: '2.0',
                  system_prompt: editPrompt,
                  skills: editSkills.map((id) => ({ type: 'skill', id, version: 'latest' })),
                  mcp_servers: editConns.map((id) => ({ id })),
                  metadata: { welcome_message: editWelcome },
                },
              }
            : (() => {
                const other = versions.find((v) => v.id === diffCompareId)
                return {
                  label: other ? `版本 ${other.version_tag}` : '当前编辑态',
                  prompt: other?.system_prompt ?? editPrompt,
                  manifest: other?.manifest ?? {},
                }
              })()
        const oldText =
          diffTab === 'prompt'
            ? diffVersion.system_prompt || ''
            : JSON.stringify(diffVersion.manifest || {}, null, 2)
        const newText =
          diffTab === 'prompt'
            ? compareTarget.prompt || ''
            : JSON.stringify(compareTarget.manifest || {}, null, 2)
        const diff = computeLineDiff(oldText, newText)
        const visibleRows = diffOnlyChanges ? diff.rows.filter((r) => r.kind !== 'same') : diff.rows

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
            <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                    <GitCompare className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1D2129]">
                      版本 {diffVersion.version_tag} 行级差异对比（LCS Diff）
                    </div>
                    <div className="text-[11px] text-[#86909C]">
                      基准快照 {diffVersion.version_tag} → 目标 {compareTarget.label}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                    +{diff.added}
                  </span>
                  <span className="rounded-md bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-700">
                    -{diff.removed}
                  </span>
                  <button
                    type="button"
                    disabled={rollingBackVer}
                    onClick={() => handleRollbackVersion(diffVersion)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {rollingBackVer ? '回滚中...' : `回滚并切流 100% 到 ${diffVersion.version_tag}`}
                  </button>
                  <button
                    type="button"
                    aria-label="关闭差异对比弹窗"
                    onClick={() => setDiffVersion(null)}
                    className="rounded-lg p-1 text-[#86909C] hover:bg-[#F3F4F6] hover:text-[#1D2129]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Controls Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F3F5] bg-[#F8FAFC] px-5 py-2.5 text-xs">
                <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => setDiffTab('prompt')}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      diffTab === 'prompt' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#4E5969]'
                    }`}
                  >
                    System Prompt 差异
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiffTab('manifest')}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      diffTab === 'manifest' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#4E5969]'
                    }`}
                  >
                    Manifest v2.0 JSON 差异
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[#4E5969]">
                    <span>对比目标：</span>
                    <select
                      id="ag-diff-compare"
                      name="agent_diff_compare"
                      value={diffCompareId}
                      onChange={(e) => setDiffCompareId(e.target.value)}
                      className="h-7 rounded-md border border-[#E5E7EB] bg-white px-2 text-xs text-[#1D2129]"
                    >
                      <option value="current">当前编辑态 / 最新运行配置</option>
                      {versions
                        .filter((v) => v.id !== diffVersion.id)
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            版本 {v.version_tag} ({v.traffic_weight}%)
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#4E5969]">
                    <input
                      id="ag-diff-only-changes"
                      name="agent_diff_only_changes"
                      type="checkbox"
                      checked={diffOnlyChanges}
                      onChange={(e) => setDiffOnlyChanges(e.target.checked)}
                      className="accent-[#0D9468]"
                    />
                    仅显示变更行
                  </label>
                </div>
              </div>

              {/* Unified LCS Line Diff View */}
              <div className="flex-1 overflow-auto bg-[#FCFCFD] font-mono text-[11px] leading-relaxed">
                {visibleRows.length === 0 ? (
                  <div className="py-16 text-center font-sans text-xs text-[#86909C]">
                    该维度下两版本内容完全一致，无行级差异。
                  </div>
                ) : (
                  <table className="w-full border-collapse">
                    <tbody>
                      {visibleRows.map((row, idx) => (
                        <tr
                          key={idx}
                          className={
                            row.kind === 'add'
                              ? 'bg-emerald-50/80 text-emerald-950'
                              : row.kind === 'del'
                                ? 'bg-rose-50/80 text-rose-950'
                                : 'text-[#4E5969]'
                          }
                        >
                          <td className="w-10 select-none border-r border-[#EAECEF] px-2 py-0.5 text-right text-[10px] text-[#9CA3AF]">
                            {row.oldLine ?? ''}
                          </td>
                          <td className="w-10 select-none border-r border-[#EAECEF] px-2 py-0.5 text-right text-[10px] text-[#9CA3AF]">
                            {row.newLine ?? ''}
                          </td>
                          <td className="w-6 select-none px-1.5 py-0.5 text-center font-bold">
                            {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}
                          </td>
                          <td className="whitespace-pre-wrap break-all px-2 py-0.5">{row.text || ' '}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
