import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  App as AntApp,
  Badge,
  Button,
  Card,
  Checkbox,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Progress,
  Segmented,
  Select,
  Slider,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip as AntTooltip,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Download,
  Gauge,
  GitCompare,
  Globe,
  Hand,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Zap,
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
  FilterToolbar,
  PageHeader,
  Pagination,
  SearchableSelect,
  SurfaceCard,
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
  currentUserId: string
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
  currentUserId,
  currentUserRole,
  initialAgentId,
  onConsumedInitial,
  onStartChatWithAgent,
  onReload,
}: Props) {
  const { modal } = AntApp.useApp()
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
    if (!newName.trim()) {
      flash('请先填写助手名称')
      return
    }
    try {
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
    } catch (e: any) {
      flash('创建助手失败：' + (e?.message || '请稍后重试'))
    }
  }

  async function handleSaveConfig() {
    if (!selectedAgent) return
    const starters = editStarters
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    try {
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
    } catch (err: any) {
      flash('保存助手配置失败：' + (err?.message || '请检查字段或权限后重试'))
    }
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

  function handleRollbackVersion(ver: AgentVersionItem) {
    if (!selectedAgent) return
    modal.confirm({
      title: `确认回滚至版本 ${ver.version_tag}？`,
      content: '回滚后将自动切换 100% 线上流量到该版本。',
      okText: '确认回滚',
      cancelText: '取消',
      onOk: async () => {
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
      },
    })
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
    try {
      await apiJSON(`/api/v1/agents/${id}/clone`, { method: 'POST' })
      onReload()
      flash('已复制 Agent 副本')
    } catch (err: any) {
      flash(err?.message || '复制 Agent 失败')
    }
  }

  async function handleDelete(id: string) {
    try {
      await apiJSON(`/api/v1/agents/${id}`, { method: 'DELETE' })
      if (selectedId === id) setSelectedId(null)
      onReload()
      flash('已删除 Agent')
    } catch (err: any) {
      flash(err?.message || '删除 Agent 失败')
    }
  }

  function copyText(text: string) {
    void copyTextReliable(text).then((ok) => {
      if (ok) {
        setCopiedId(text)
        setTimeout(() => setCopiedId(''), 1500)
      }
    })
  }

  function toggleItem(arr: string[], id: string, setter: (v: string[]) => void) {
    setter(arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id])
  }

  function exportBlueprint(ag: AgentItem) {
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
  }

  async function seedDemoAgents() {
    try {
      await apiJSON('/api/v1/system/seed-demo', { method: 'POST' })
      onReload()
      flash('已按需恢复 2 个企业示例智能体与自动化模板')
    } catch (e: any) {
      flash('恢复失败：' + (e?.message || e))
    }
  }

  // ==================== LIST VIEW ====================
  if (!selectedAgent) {
    const companyCount = agents.filter(
      (a) => a.publish_scope === 'all' || (a.allowed_dept_ids || []).includes('dept-root'),
    ).length
    const deptCount = agents.length - companyCount
    const favCount = agents.filter((a) => favAgentIds.includes(a.id)).length
    const filtered = agents
      .filter((a) => {
        if (agentScopeTab === 'fav' && !favAgentIds.includes(a.id)) return false
        if (
          agentScopeTab === 'company' &&
          !(a.publish_scope === 'all' || (a.allowed_dept_ids || []).includes('dept-root'))
        )
          return false
        if (
          agentScopeTab === 'dept' &&
          (a.publish_scope === 'all' || (a.allowed_dept_ids || []).includes('dept-root'))
        )
          return false
        if (!search.trim()) return true
        const q = search.toLowerCase()
        return (
          a.name.toLowerCase().includes(q) ||
          (a.description || '').toLowerCase().includes(q) ||
          a.id.toLowerCase().includes(q)
        )
      })
      .sort((a, b) => {
        if (agentSortBy === 'sessions') return (b.session_count || 0) - (a.session_count || 0)
        if (agentSortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN')
        const fa = favAgentIds.includes(a.id) ? 1 : 0
        const fb = favAgentIds.includes(b.id) ? 1 : 0
        if (fa !== fb) return fb - fa
        return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()
      })

    const paged = paginateItems(filtered, agentPage, agentPageSize)

    const agentTableColumns: ColumnsType<AgentItem> = [
      {
        title: '助手名称',
        key: 'name',
        width: 260,
        render: (_, ag) => {
          const isFav = favAgentIds.includes(ag.id)
          return (
            <div className="flex items-center gap-2.5">
              <Button
                type="text"
                size="small"
                aria-label={isFav ? `取消收藏 ${ag.name}` : `收藏 ${ag.name}`}
                onClick={() => toggleFavAgent(ag.id)}
                icon={<Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : 'text-[#C4C7CE]'}`} />}
              />
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-semibold text-white"
                style={{ backgroundColor: ag.avatar_color || '#0D9468' }}
              >
                {ag.name.slice(0, 1)}
              </div>
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(ag.id)
                    setDetailTab('config')
                  }}
                  className="max-w-[170px] truncate bg-transparent p-0 text-left text-[13px] font-semibold text-[#1F2329] hover:text-[#0D9468]"
                >
                  {ag.name}
                </button>
                <div className="flex items-center gap-1 font-mono text-[10.5px] text-[#8F959E]">
                  <span className="max-w-[130px] truncate">{ag.slug || ag.id}</span>
                  <button
                    type="button"
                    onClick={() => copyText(ag.id)}
                    className="bg-transparent p-0 text-[#8F959E] hover:text-[#0D9468]"
                    title="复制 ID"
                  >
                    {copiedId === ag.id ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
                  </button>
                </div>
              </div>
            </div>
          )
        },
      },
      {
        title: '模型与版本',
        key: 'model',
        width: 180,
        render: (_, ag) => (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs text-[#1F2329]">
              <BrandIcon brand={detectModelBrand(ag.model_name)} size={13} />
              <span className="max-w-[140px] truncate font-medium">{ag.model_name || '默认模型'}</span>
            </div>
            <Tag variant="filled" color="success" className="m-0 font-mono text-[10.5px]">
              {ag.version}
            </Tag>
          </div>
        ),
      },
      {
        title: '运行与渠道',
        key: 'channels',
        render: (_, ag) => (
          <div className="flex flex-wrap items-center gap-1">
            <Tag variant="filled" color={ag.sandbox_enabled ? 'success' : undefined} className="m-0 inline-flex items-center gap-1 text-[11px]">
              {ag.sandbox_enabled && <BrandIcon brand="docker" size={11} />}
              {ag.sandbox_enabled ? '沙箱隔离' : '纯知识库'}
            </Tag>
            <AntTooltip title={`单次最大自主循环 ${ag.max_iterations || 12} 轮 · 自动压缩阈值 ${ag.compaction_threshold_pct || 75}%`}>
              <Tag variant="filled" className="m-0 font-mono text-[11px]">
                {`${ag.max_iterations || 12} 轮`}
              </Tag>
            </AntTooltip>
            {ag.approval_policy === 'confirm_writes' && (
              <Tag variant="filled" color="geekblue" className="m-0 text-[11px]">
                写入确认
              </Tag>
            )}
            {(ag.channels || []).slice(0, 3).map((ch) => (
              <Tag key={ch} variant="filled" className="m-0 inline-flex items-center gap-1 text-[11px]">
                <BrandIcon brand={detectChannelBrand(ch)} size={11} />
                {CHANNEL_LABEL_MAP[ch.toLowerCase()] || ch}
              </Tag>
            ))}
          </div>
        ),
      },
      {
        title: '发布范围',
        key: 'scope',
        width: 110,
        render: (_, ag) => (
          <Tag variant="filled" color="success" className="m-0 text-[11px]">
            {ag.publish_scope === 'all' ? '全员可见' : ag.publish_scope === 'none' ? '仅自测' : '指定部门'}
          </Tag>
        ),
      },
      {
        title: '对话数',
        dataIndex: 'session_count',
        key: 'sessions',
        width: 90,
        render: (count: number) => <span className="font-mono font-medium text-[#0D9468]">{count ?? 0}</span>,
      },
      {
        title: '操作',
        key: 'actions',
        width: 180,
        align: 'right',
        render: (_, ag) => (
          <Space size={6}>
            {onStartChatWithAgent && (
              <Button size="small" onClick={() => onStartChatWithAgent(ag.id)}>
                对话
              </Button>
            )}
            <Button
              size="small"
              onClick={() => {
                setSelectedId(ag.id)
                setDetailTab('config')
              }}
            >
              配置
            </Button>
            <ActionMenu
              ariaLabel={`更多操作 ${ag.name}`}
              items={[
                { label: '导出零密钥蓝图', icon: <Download className="h-3.5 w-3.5" />, onClick: () => exportBlueprint(ag) },
                { label: '复制助手', icon: <Copy className="h-3.5 w-3.5" />, onClick: () => handleClone(ag.id) },
                { label: '删除助手', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, dividerBefore: true, onClick: () => handleDelete(ag.id) },
              ]}
            />
          </Space>
        ),
      },
    ]

    return (
      <div className="dock-page">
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

        <PageHeader
          className="mb-0"
          title="助手管理"
          subtitle="为不同部门和业务场景创建专属助手，绑定知识库、技能和办公群渠道。"
          extra={
            canManageAgents && (
              <>
                <Button
                  icon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => document.getElementById('agent-blueprint-import-input')?.click()}
                >
                  导入蓝图
                </Button>
                <Button
                  icon={<Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />}
                  onClick={() => {
                    setAiDraftResult(null)
                    setShowAiDraftModal(true)
                  }}
                >
                  一句话创建助手
                </Button>
                <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setShowCreateModal(true)}>
                  新建助手
                </Button>
              </>
            )
          }
        />

        {toast && (
          <Alert
            type={toast.includes('失败') ? 'error' : 'success'}
            showIcon
            closable
            onClose={() => setToast('')}
            title={toast}
          />
        )}

        {/* Filter Toolbar */}
        <FilterToolbar
          className="mb-0"
          left={
            <Segmented
              size="small"
              value={agentScopeTab}
              onChange={(val) => setAgentScopeTab(val as typeof agentScopeTab)}
              options={[
                { value: 'all', label: `全部 (${agents.length})` },
                { value: 'fav', label: `收藏 (${favCount})` },
                { value: 'company', label: `全员可用 (${companyCount})` },
                { value: 'dept', label: `部门专属 (${deptCount})` },
              ]}
            />
          }
          right={
            <>
              <Input
                id="agent-search-input"
                name="agent_search"
                aria-label="搜索助手名称或简介"
                allowClear
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                placeholder="搜索助手名称或简介..."
                className="w-52"
              />
              <Select
                id="agent-list-sort"
                aria-label="助手排序方式"
                value={agentSortBy}
                onChange={(v) => setAgentSortBy(v as typeof agentSortBy)}
                style={{ width: 132 }}
                options={[
                  { value: 'recent', label: '最近更新' },
                  { value: 'sessions', label: '对话最多' },
                  { value: 'name', label: '按名称排序' },
                ]}
              />
              <Segmented
                size="small"
                value={agentViewMode}
                onChange={(val) => setAgentViewMode(val as 'grid' | 'list')}
                options={[
                  { value: 'grid', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
                  { value: 'list', icon: <List className="h-3.5 w-3.5" /> },
                ]}
              />
              <AntTooltip title="刷新助手列表">
                <Button
                  aria-label="刷新助手列表"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={onReload}
                />
              </AntTooltip>
            </>
          }
        />

        {/* MaxKB-Style 3-Column Card Gallery OR Crisp AntD Table */}
        {agentViewMode === 'grid' ? (
          filtered.length === 0 ? (
            <Card variant="outlined" className="border-[#EAECEF]">
              <Empty
                description={
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[#1F2329]">
                      {search.trim() ? '未搜索到匹配的智能体' : '尚未创建自定义企业智能体'}
                    </div>
                    <div className="text-xs text-[#646A73]">
                      {search.trim()
                        ? '请尝试调整搜索关键词，或清空筛选查看全部托管智能体。'
                        : '在「新对话」中可直接使用内置通用企业智能体；也可以按岗位创建专属智能体，或一键恢复示例模板。'}
                    </div>
                  </div>
                }
              >
                {!search.trim() && (
                  <Space>
                    <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setShowCreateModal(true)}>
                      创建全新智能体
                    </Button>
                    <Button icon={<Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />} onClick={seedDemoAgents}>
                      恢复示例模板
                    </Button>
                  </Space>
                )}
              </Empty>
            </Card>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {paged.items.map((ag) => {
                  const isFav = favAgentIds.includes(ag.id)
                  const avatarBg = ag.avatar_color || '#0D9468'
                  const scopeLabel =
                    ag.publish_scope === 'all' ? '全员可见' : ag.publish_scope === 'none' ? '仅自测' : '指定部门'
                  return (
                    <Card
                      key={ag.id}
                      variant="outlined"
                      hoverable
                      onClick={() => {
                        setSelectedId(ag.id)
                        setDetailTab('config')
                      }}
                      className="group h-full border-[#EAECEF] hover:border-[#0D9468]/45"
                      styles={{
                        body: {
                          padding: 20,
                          height: '100%',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                        },
                      }}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-3">
                            <div
                              className="flex size-11 shrink-0 items-center justify-center rounded-[14px] text-base font-semibold"
                              style={{ color: avatarBg, backgroundColor: `color-mix(in srgb, ${avatarBg} 11%, white)` }}
                            >
                              {ag.name.slice(0, 1)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <h3 className="m-0 truncate text-[14px] font-semibold text-[#1F2329] transition-colors group-hover:text-[#0D9468]">
                                  {ag.name}
                                </h3>
                                <Tag variant="filled" className="m-0 font-mono text-[10px]">
                                  {ag.version}
                                </Tag>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#8F959E]">
                                <BrandIcon brand={detectModelBrand(ag.model_name)} size={12} />
                                <span className="truncate">{ag.model_name || '默认模型'}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
                            <Button
                              type="text"
                              size="small"
                              aria-label={isFav ? `取消收藏 ${ag.name}` : `收藏 ${ag.name}`}
                              onClick={() => toggleFavAgent(ag.id)}
                              icon={<Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : 'text-[#C4C7CE]'}`} />}
                            />
                            <ActionMenu
                              ariaLabel={`更多操作 ${ag.name}`}
                              items={[
                                { label: '导出零密钥蓝图', icon: <Download className="h-3.5 w-3.5" />, onClick: () => exportBlueprint(ag) },
                                { label: '复制助手', icon: <Copy className="h-3.5 w-3.5" />, onClick: () => handleClone(ag.id) },
                                { label: '删除助手', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, dividerBefore: true, onClick: () => handleDelete(ag.id) },
                              ]}
                            />
                          </div>
                        </div>

                        <p className="m-0 line-clamp-2 min-h-[36px] text-xs leading-relaxed text-[#646A73]">
                          {ag.description || '企业专属智能体，支持知识库检索、技能编排与办公群下发。'}
                        </p>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Tag variant="filled" color="success" className="m-0 text-[11px]">
                            {scopeLabel}
                          </Tag>
                          {ag.sandbox_enabled && (
                            <Tag variant="filled" className="m-0 inline-flex items-center gap-1 text-[11px]">
                              <BrandIcon brand="docker" size={11} />
                              沙箱隔离
                            </Tag>
                          )}
                          {(ag.channels || []).slice(0, 2).map((ch) => (
                            <Tag key={ch} variant="filled" className="m-0 inline-flex items-center gap-1 text-[11px]">
                              <BrandIcon brand={detectChannelBrand(ch)} size={11} />
                              {CHANNEL_LABEL_MAP[ch.toLowerCase()] || ch}
                            </Tag>
                          ))}
                        </div>
                      </div>

                      <div
                        className="mt-4 flex items-center justify-between border-t border-[#F0F2F5] pt-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-xs tabular-nums text-[#8F959E]">
                          已服务 <strong className="font-semibold text-[#4E5969]">{ag.session_count ?? 0}</strong> 次对话
                        </span>
                        <Space size={6}>
                          <Button
                            size="small"
                            type="text"
                            onClick={() => {
                              setSelectedId(ag.id)
                              setDetailTab('config')
                            }}
                          >
                            编排配置
                          </Button>
                          {onStartChatWithAgent && (
                            <Button
                              size="small"
                              onClick={() => onStartChatWithAgent(ag.id)}
                              icon={<ArrowRight className="h-3 w-3" />}
                              iconPlacement="end"
                            >
                              对话
                            </Button>
                          )}
                        </Space>
                      </div>
                    </Card>
                  )
                })}
              </div>
              {filtered.length > agentPageSize && (
                <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
                  <Pagination
                    total={filtered.length}
                    page={paged.page}
                    pageSize={agentPageSize}
                    onPageChange={setAgentPage}
                    onPageSizeChange={(sz) => {
                      setAgentPageSize(sz)
                      setAgentPage(1)
                    }}
                  />
                </Card>
              )}
            </>
          )
        ) : (
          <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
            <Table
              rowKey="id"
              size="middle"
              columns={agentTableColumns}
              dataSource={paged.items}
              pagination={false}
              scroll={{ x: 'max-content' }}
              locale={{
                emptyText: (
                  <Empty description={search.trim() ? '未搜索到匹配的智能体' : '尚未创建自定义企业智能体'}>
                    {!search.trim() && (
                      <Space>
                        <Button type="primary" size="small" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setShowCreateModal(true)}>
                          创建全新智能体
                        </Button>
                        <Button size="small" icon={<Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />} onClick={seedDemoAgents}>
                          恢复示例模板
                        </Button>
                      </Space>
                    )}
                  </Empty>
                ),
              }}
            />
            <div className="border-t border-[#F0F2F5]">
              <Pagination
                total={filtered.length}
                page={paged.page}
                pageSize={agentPageSize}
                onPageChange={setAgentPage}
                onPageSizeChange={(sz) => {
                  setAgentPageSize(sz)
                  setAgentPage(1)
                }}
              />
            </div>
          </Card>
        )}

        {/* AI Natural-Language Agent Builder Modal */}
        <Modal
          open={showAiDraftModal}
          onCancel={() => setShowAiDraftModal(false)}
          title={
            <span className="inline-flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#0D9468]" />
              <span>一句话创建专属助手</span>
            </span>
          }
          okText="确认创建并进入配置"
          cancelText="取消"
          onOk={confirmCreateFromDraft}
          confirmLoading={aiCreating}
          okButtonProps={{ disabled: !aiDraftResult }}
          width={640}
          destroyOnHidden
        >
          <div className="space-y-4 pt-2 text-xs">
            <div>
              <label htmlFor="ag-ai-desc" className="mb-1.5 block font-medium text-[#1F2329]">
                描述你想创建的助手
              </label>
              <Input.TextArea
                id="ag-ai-desc"
                name="agent_ai_description"
                rows={3}
                value={aiDraftPrompt}
                onChange={(e) => setAiDraftPrompt(e.target.value)}
                placeholder="例如：帮销售部建一个合同与报价审查助手，能查公司最新报价规范和采购制度，发现风险条款直接标红提醒..."
              />
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    '财务报销审核与差旅标准答疑助手',
                    '销售合同审查与客户方案起草助手',
                    '人事入职与考勤请假答疑助手',
                    '月度经营 Excel 数据分析与制图助手',
                  ].map((tpl) => (
                    <Tag
                      key={tpl}
                      variant="filled"
                      className="m-0 cursor-pointer text-[11px]"
                      onClick={() => setAiDraftPrompt(tpl)}
                    >
                      {tpl}
                    </Tag>
                  ))}
                </div>
                <Button
                  type="primary"
                  size="small"
                  loading={aiDrafting}
                  disabled={aiDraftPrompt.trim().length < 4}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  onClick={generateAgentDraft}
                >
                  {aiDrafting ? '正在生成...' : '生成配置'}
                </Button>
              </div>
            </div>

            {aiDraftResult && (
              <div className="space-y-3 rounded-md bg-[#EDF7F3]/60 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0B7A56]">已生成助手草案（可直接微调）</span>
                  <Tag variant="filled" className="m-0 bg-white text-[11px]">
                    {aiDraftResult.source === 'llm' ? '模型智能规划' : '行业模板匹配'}
                  </Tag>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="ag-draft-name" className="mb-1 block font-medium text-[#4E5969]">
                      助手名称
                    </label>
                    <Input
                      id="ag-draft-name"
                      name="agent_draft_name"
                      value={aiDraftResult.name}
                      onChange={(e) => setAiDraftResult({ ...aiDraftResult, name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="ag-draft-desc" className="mb-1 block font-medium text-[#4E5969]">
                      简介
                    </label>
                    <Input
                      id="ag-draft-desc"
                      name="agent_draft_desc"
                      value={aiDraftResult.description}
                      onChange={(e) => setAiDraftResult({ ...aiDraftResult, description: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="ag-draft-prompt" className="mb-1 block font-medium text-[#4E5969]">
                    角色指令
                  </label>
                  <Input.TextArea
                    id="ag-draft-prompt"
                    name="agent_draft_prompt"
                    rows={3}
                    value={aiDraftResult.system_prompt}
                    onChange={(e) => setAiDraftResult({ ...aiDraftResult, system_prompt: e.target.value })}
                  />
                </div>
                {aiDraftResult.kb_ids?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#4E5969]">
                    <span className="font-medium">自动关联知识库：</span>
                    {aiDraftResult.kb_ids.map((kid) => (
                      <Tag key={kid} variant="filled" color="success" className="m-0 text-[11px]">
                        {kbs.find((k) => k.id === kid)?.name || kid}
                      </Tag>
                    ))}
                  </div>
                )}
                {aiDraftResult.starter_prompts?.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-medium text-[#4E5969]">推荐开场提问：</div>
                    <div className="flex flex-wrap gap-1.5">
                      {aiDraftResult.starter_prompts.map((sp, i) => (
                        <Tag key={i} variant="filled" className="m-0 bg-white text-[11px]">
                          {sp}
                        </Tag>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </Modal>

        {/* Create Agent Modal */}
        <Modal
          open={showCreateModal}
          onCancel={() => setShowCreateModal(false)}
          title="创建 Agent"
          okText="确定创建"
          cancelText="取消"
          onOk={handleCreateAgent}
          okButtonProps={{ disabled: !newName.trim() }}
          width={520}
          destroyOnHidden
        >
          <div className="space-y-4 pt-2 text-xs">
            <div>
              <label htmlFor="ag-new-name" className="mb-1 block font-medium text-[#4E5969]">
                名称 *
              </label>
              <Input
                id="ag-new-name"
                name="agent_new_name"
                maxLength={20}
                showCount
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="例如：销售助手 / 财务对账专家"
              />
            </div>
            <div>
              <div className="mb-1.5 font-medium text-[#4E5969]">头像与品牌色</div>
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-semibold text-white"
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
              <label htmlFor="ag-new-desc" className="mb-1 block font-medium text-[#4E5969]">
                描述
              </label>
              <Input.TextArea
                id="ag-new-desc"
                name="agent_new_desc"
                rows={3}
                maxLength={200}
                showCount
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="请输入 Agent 岗位职责描述"
              />
            </div>
            <div className="flex items-center justify-between rounded-md bg-[#F8F9FB] px-3.5 py-2.5">
              <div>
                <div className="font-medium text-[#1F2329]">绑定当前企业组织</div>
                <div className="text-[11px] text-[#8F959E]">
                  绑定后可引用企业模型、部门知识库、私有 Skill 并下发至三端 IM
                </div>
              </div>
              <Checkbox
                id="ag-bind-enterprise"
                checked={bindEnterprise}
                onChange={(e) => setBindEnterprise(e.target.checked)}
              />
            </div>
          </div>
        </Modal>
      </div>
    )
  }

  // ==================== DETAIL 5-TAB WORKBENCH ====================
  const kpi = metrics?.kpi
  const maxToolCount = Math.max(1, ...(metrics?.top_tools || []).map((t) => t.count))

  const versionColumns: ColumnsType<AgentVersionItem> = [
    {
      title: '版本',
      dataIndex: 'version_tag',
      key: 'tag',
      width: 110,
      render: (tag: string) => (
        <Tag variant="filled" color="success" className="m-0 font-mono text-xs">
          {tag}
        </Tag>
      ),
    },
    {
      title: '流量比例',
      dataIndex: 'traffic_weight',
      key: 'weight',
      width: 100,
      render: (w: number) => (
        <span className="font-mono font-semibold text-[#0D9468]">{w > 0 ? `${w}%` : '-'}</span>
      ),
    },
    {
      title: '版本说明',
      key: 'desc',
      render: (_, v) => (
        <div className="space-y-1">
          <div className="text-xs text-[#1F2329]">{v.description || '—'}</div>
          {v.manifest?.runtime_config && (
            <Space size={4} wrap>
              <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                {v.manifest.runtime_config.max_iterations || 12} 轮
              </Tag>
              <Tag variant="filled" className="m-0 text-[10.5px]">
                {v.manifest.runtime_config.approval_policy === 'confirm_writes'
                  ? '写入确认'
                  : v.manifest.runtime_config.approval_policy === 'auto_all'
                    ? '高效全自动'
                    : '智能安全'}
              </Tag>
              <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                {v.manifest.runtime_config.compaction_threshold_pct || 75}% 压缩
              </Tag>
            </Space>
          )}
        </div>
      ),
    },
    { title: '发布人', dataIndex: 'published_by', key: 'by', width: 110 },
    { title: '模型', dataIndex: 'model_name', key: 'model', width: 140 },
    {
      title: '发布时间',
      dataIndex: 'created_at',
      key: 'created',
      width: 165,
      render: (ts: string) => <span className="font-mono text-xs text-[#8F959E]">{new Date(ts).toLocaleString()}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 240,
      align: 'right',
      render: (_, v) => (
        <Space size={4}>
          <Button
            size="small"
            type="link"
            className="px-1"
            onClick={() => {
              setDiffCompareId('current')
              setDiffTab('prompt')
              setDiffOnlyChanges(false)
              setDiffVersion(v)
            }}
          >
            Diff / Manifest
          </Button>
          {v.traffic_weight < 100 && (
            <Button
              size="small"
              type="link"
              className="px-1"
              disabled={rollingBackVer}
              onClick={() => handleRollbackVersion(v)}
            >
              回滚切流
            </Button>
          )}
          {v.traffic_weight === 0 && (
            <Button
              size="small"
              type="link"
              danger
              className="px-1"
              onClick={() => {
                modal.confirm({
                  title: `确认删除历史版本「${v.version_tag || v.id}」？`,
                  content: '删除后该历史快照不可恢复。',
                  okText: '删除',
                  cancelText: '取消',
                  okButtonProps: { danger: true },
                  onOk: async () => {
                    try {
                      await apiJSON(`/api/v1/agents/${selectedAgent.id}/versions/${v.id}`, { method: 'DELETE' })
                      flash(`已删除版本 ${v.version_tag || v.id}`)
                      loadDetailData(selectedAgent.id)
                    } catch (err: any) {
                      flash(err?.message || '删除版本失败')
                    }
                  },
                })
              }}
            >
              删除
            </Button>
          )}
        </Space>
      ),
    },
  ]

  return (
    <div className="flex h-full flex-col bg-[#F7F8FA]">
      {/* Unified Compact Header + AntD Tabs */}
      <div className="shrink-0 border-b border-[#EAECEF] bg-white px-6 pt-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <AntTooltip title="返回助手列表">
              <Button
                aria-label="返回助手列表"
                icon={<ArrowLeft className="h-4 w-4" />}
                onClick={() => setSelectedId(null)}
              />
            </AntTooltip>
            <div
              className="flex size-10 shrink-0 items-center justify-center rounded-xl text-sm font-semibold text-white"
              style={{ backgroundColor: selectedAgent.avatar_color || '#0D9468' }}
            >
              {selectedAgent.name.slice(0, 1)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-[15px] font-semibold text-[#1F2329]">{selectedAgent.name}</span>
                <Tag variant="filled" color="success" className="m-0 font-mono text-[11px]">
                  {selectedAgent.version}
                </Tag>
                <span className="hidden font-mono text-xs text-[#8F959E] sm:inline">
                  {selectedAgent.id} · {selectedAgent.session_count} 会话
                </span>
              </div>
              {selectedAgent.description && (
                <div className="mt-0.5 max-w-xl truncate text-xs text-[#646A73]">{selectedAgent.description}</div>
              )}
            </div>
          </div>
          <Space wrap size={8}>
            {toast && (
              <Tag variant="filled" color="success" className="m-0 py-1 text-xs">
                {toast}
              </Tag>
            )}
            {canManageAgents && (
              <>
                <Select
                  id="ag-publish-scope"
                  aria-label="企业下发可见范围"
                  value={editPublishScope}
                  onChange={handleSavePublishScope}
                  style={{ width: 175 }}
                  options={[
                    { value: 'all', label: '企业下发：全员可见' },
                    { value: 'specific_depts', label: '企业下发：指定部门' },
                    { value: 'none', label: '企业下发：仅管理员调试' },
                  ]}
                />
                <Button onClick={() => setShowNewVerModal(true)}>
                  发布新版本
                </Button>
              </>
            )}
          </Space>
        </div>

        <Tabs
          activeKey={detailTab}
          onChange={(k) => {
            setDetailTab(k as typeof detailTab)
            if (k === 'monitor' || k === 'versions') loadDetailData(selectedAgent.id)
          }}
          tabBarStyle={{ marginBottom: 0 }}
          items={[
            { key: 'config', label: 'Agent 配置' },
            { key: 'versions', label: `版本管理 (${versions.length})` },
            { key: 'channels', label: '渠道配置' },
            { key: 'access', label: '接入配置' },
            { key: 'monitor', label: '数据监控' },
          ]}
        />
      </div>

      {/* TAB 1: Agent 配置 (Flat Left Config + Sticky Footer + Right Debug Chat) */}
      {detailTab === 'config' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-5 lg:grid-cols-12">
          {/* Left Config Panel */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white lg:col-span-7">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#F0F2F5] px-5 py-3">
              <Segmented
                size="small"
                value={configSubTab}
                onChange={(val) => setConfigSubTab(val as typeof configSubTab)}
                options={[
                  { value: 'basic', label: '基础配置' },
                  { value: 'caps', label: '技能与知识库' },
                  { value: 'tools', label: `内置工具 (${editEnabledTools.length === 0 ? '全放行' : editEnabledTools.length})` },
                  { value: 'runtime', label: '运行与上下文' },
                  { value: 'sandbox', label: '网络与沙箱' },
                ]}
              />
              <Tag variant="filled" className="m-0 font-mono text-[11px]">
                {selectedAgent.version}
              </Tag>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              {/* SUB-TAB 1: BASIC */}
              {configSubTab === 'basic' && (
                <div className="space-y-4 text-xs">
                  <div>
                    <label htmlFor="ag-edit-model" className="mb-1.5 block font-medium text-[#4E5969]">
                      对话大模型
                    </label>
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
                      <label htmlFor="ag-edit-prompt" className="font-medium text-[#4E5969]">
                        提示词（System Prompt）
                      </label>
                      <span className="font-mono text-[11px] text-[#8F959E]">
                        {editPrompt.length} 字 · ~{formatTokenCount(estimateApproxTokens(editPrompt))} tok
                      </span>
                    </div>
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[#8F959E]">快捷插入企业规范：</span>
                      {ENTERPRISE_PROMPT_SNIPPETS.map((sp) => {
                        const alreadyIn = editPrompt.includes(sp.snippet)
                        return (
                          <Tag
                            key={sp.id}
                            variant="filled"
                            color={alreadyIn ? 'success' : undefined}
                            className="m-0 cursor-pointer text-[11px]"
                            onClick={() => {
                              const res = appendGuardrailSnippet(editPrompt, sp.snippet)
                              if (res.added) {
                                setEditPrompt(res.text)
                                flash(`已插入「${sp.label}」企业规范`)
                              } else {
                                flash(`提示词中已包含「${sp.label}」规范`)
                              }
                            }}
                          >
                            {alreadyIn ? '已插入 · ' : '+ '}
                            {sp.label}
                          </Tag>
                        )
                      })}
                    </div>
                    <Input.TextArea
                      id="ag-edit-prompt"
                      name="agent_system_prompt"
                      rows={6}
                      value={editPrompt}
                      onChange={(e) => setEditPrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                          e.preventDefault()
                          handleSaveConfig()
                        }
                      }}
                    />
                    <div className="mt-1 text-[11px] text-[#8F959E]">
                      定义 Agent 的角色、行为规范、引用约束与产物输出路径（<code>/workspace/outputs/</code> · 支持 <code>⌘S</code> 快捷保存）
                    </div>
                  </div>
                  <div>
                    <label htmlFor="ag-edit-welcome" className="mb-1.5 block font-medium text-[#4E5969]">
                      欢迎语
                    </label>
                    <Input.TextArea
                      id="ag-edit-welcome"
                      name="agent_welcome_message"
                      rows={2}
                      value={editWelcome}
                      onChange={(e) => setEditWelcome(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="ag-edit-starters" className="mb-1.5 block font-medium text-[#4E5969]">
                      预设问题（每行一条，显示在员工对话开屏）
                    </label>
                    <Input.TextArea
                      id="ag-edit-starters"
                      name="agent_starter_prompts"
                      rows={3}
                      value={editStarters}
                      onChange={(e) => setEditStarters(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* SUB-TAB 2: CAPABILITIES (Flat Divider-Separated Groups) */}
              {configSubTab === 'caps' && (
                <div className="space-y-4 text-xs">
                  <div>
                    <div className="mb-2.5 text-[13px] font-semibold text-[#1F2329]">
                      挂载企业技能 (Skills · 已选 {editSkills.length})
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {skills.map((s) => {
                        const active = editSkills.includes(s.id)
                        return (
                          <div
                            key={s.id}
                            onClick={() => toggleItem(editSkills, s.id, setEditSkills)}
                            className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition ${
                              active ? 'border-[#0D9468] bg-[#EDF7F3]/50' : 'border-transparent bg-[#F8F9FB] hover:bg-[#F2F3F5]'
                            }`}
                          >
                            <Checkbox checked={active} className="mt-0.5 pointer-events-none" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[#1F2329]">{s.name}</div>
                              <div className="mt-0.5 text-[11px] text-[#8F959E]">{s.category}</div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  <Divider className="my-3" />

                  <div>
                    <div className="mb-2.5 text-[13px] font-semibold text-[#1F2329]">
                      挂载外部连接器 (MCP Connectors · 已选 {editConns.length})
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {connectors.map((c) => {
                        const active = editConns.includes(c.id)
                        return (
                          <div
                            key={c.id}
                            onClick={() => toggleItem(editConns, c.id, setEditConns)}
                            className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition ${
                              active ? 'border-[#0D9468] bg-[#EDF7F3]/50' : 'border-transparent bg-[#F8F9FB] hover:bg-[#F2F3F5]'
                            }`}
                          >
                            <Checkbox checked={active} className="mt-0.5 pointer-events-none" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[#1F2329]">{c.name}</div>
                              <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#8F959E]">{c.endpoint_url}</div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  <Divider className="my-3" />

                  <div>
                    <div className="mb-2.5 text-[13px] font-semibold text-[#1F2329]">
                      挂载部门知识库 (Agentic RAG · 已选 {editKBs.length})
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {kbs.map((kb) => {
                        const active = editKBs.includes(kb.id)
                        return (
                          <div
                            key={kb.id}
                            onClick={() => toggleItem(editKBs, kb.id, setEditKBs)}
                            className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition ${
                              active ? 'border-[#0D9468] bg-[#EDF7F3]/50' : 'border-transparent bg-[#F8F9FB] hover:bg-[#F2F3F5]'
                            }`}
                          >
                            <Checkbox checked={active} className="mt-0.5 pointer-events-none" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[#1F2329]">{kb.name}</div>
                              <div className="mt-0.5 text-[11px] text-[#8F959E]">
                                {kb.doc_count} 篇 · Parser: {kb.parser_driver}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* SUB-TAB 3: BUILT-IN TOOLS */}
              {configSubTab === 'tools' && (
                <div className="space-y-4 text-xs">
                  {/* ReAct & RAG Tuning Strip (Single Flat Band, No Nesting) */}
                  <div className="space-y-3 rounded-md bg-[#F8F9FB] p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-[#1F2329]">右路 ReAct 循环与专属 Agentic RAG 调优</span>
                      <Tag variant="filled" color="success" className="m-0 text-[11px]">
                        纯右路自主调度
                      </Tag>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="ag-max-iter" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                          最大自主步数（2–30）
                        </label>
                        <InputNumber
                          id="ag-max-iter"
                          min={2}
                          max={30}
                          value={editMaxIter}
                          onChange={(v) => setEditMaxIter(Math.min(30, Math.max(2, Number(v) || 12)))}
                          className="w-full font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ag-rag-topk" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                          单次知识库召回 TopK
                        </label>
                        <InputNumber
                          id="ag-rag-topk"
                          min={1}
                          max={20}
                          value={editRAGTopK}
                          onChange={(v) => setEditRAGTopK(Math.min(20, Math.max(1, Number(v) || 6)))}
                          className="w-full font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ag-rerank-mode" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                          默认精排 Rerank 模式
                        </label>
                        <Select
                          id="ag-rerank-mode"
                          value={editRerankMode}
                          onChange={setEditRerankMode}
                          className="w-full"
                          options={[
                            { value: 'auto', label: '自动择优 (auto)' },
                            { value: 'remote', label: '外部 Rerank API' },
                            { value: 'llm', label: '零边车 LLM 精排' },
                            { value: 'local', label: '本地零延迟精排' },
                            { value: 'off', label: '关闭精排' },
                          ]}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <div>
                        <div className="font-medium text-[#1F2329]">检索默认开启 HyDE 假设答案增强</div>
                        <div className="text-[11px] text-[#8F959E]">
                          适合短问题/口语提问场景，先生成假设段落再双路向量检索
                        </div>
                      </div>
                      <Switch
                        id="ag-enable-hyde"
                        size="sm"
                        checked={editEnableHyDE}
                        onChange={setEditEnableHyDE}
                        ariaLabel="检索默认开启 HyDE 假设答案增强"
                      />
                    </div>
                  </div>

                  <Divider className="my-2" />

                  {/* Quick Policy Presets */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-semibold text-[#1F2329]">
                        内置 {toolCatalog.length || 35} 工具白名单控制（{editEnabledTools.length === 0 ? '当前全量放行' : `已精确勾选 ${editEnabledTools.length} 项`}）
                      </div>
                      <div className="text-[11px] text-[#8F959E]">
                        留空代表全部放行；一旦勾选，后端 Eino 与执行层将双重强拦截未授权内置工具
                      </div>
                    </div>
                    <Space size={6} wrap>
                      <Button
                        size="small"
                        type={editEnabledTools.length === 0 ? 'primary' : 'default'}
                        ghost={editEnabledTools.length === 0}
                        onClick={() => setEditEnabledTools([])}
                      >
                        全量放行
                      </Button>
                      <Button
                        size="small"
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
                      >
                        纯合规只读
                      </Button>
                      <Button
                        size="small"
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
                      >
                        沙箱数据分析
                      </Button>
                      <Button
                        size="small"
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
                      >
                        内容生产含生图
                      </Button>
                    </Space>
                  </div>

                  <Input
                    allowClear
                    value={toolSearch}
                    onChange={(e) => setToolSearch(e.target.value)}
                    prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                    placeholder="按工具名称、ID 或描述筛选（如：generate_image、生图、wiki、sandbox）..."
                  />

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
                          <span className="text-xs font-semibold text-[#646A73]">
                            {cat}（{catTools.length}）
                          </span>
                          <Button
                            size="small"
                            type="link"
                            className="px-0 text-xs"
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
                          >
                            {allCatChecked ? '取消本组' : '全选本组'}
                          </Button>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {catTools.map((t) => {
                            const isAll = editEnabledTools.length === 0
                            const checked = isAll || editEnabledTools.includes(t.id)
                            return (
                              <div
                                key={t.id}
                                onClick={() => {
                                  if (isAll) {
                                    setEditEnabledTools(toolCatalog.map((x) => x.id).filter((id) => id !== t.id))
                                  } else if (editEnabledTools.includes(t.id)) {
                                    const next = editEnabledTools.filter((id) => id !== t.id)
                                    setEditEnabledTools(next.length === 0 ? ['kb_search'] : next)
                                  } else {
                                    setEditEnabledTools([...editEnabledTools, t.id])
                                  }
                                }}
                                className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 transition ${
                                  checked
                                    ? 'border-[#0D9468]/45 bg-[#EDF7F3]/45'
                                    : 'border-transparent bg-[#F8F9FB] opacity-75 hover:opacity-100'
                                }`}
                              >
                                <Checkbox checked={checked} className="mt-0.5 pointer-events-none" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="truncate font-medium text-[#1F2329]">{t.label}</span>
                                    <Tag
                                      variant="filled"
                                      color={t.risk === 'exec' ? 'gold' : t.risk === 'write' ? 'geekblue' : 'success'}
                                      className="m-0 shrink-0 text-[10px]"
                                    >
                                      {t.risk === 'exec' ? '沙箱执行' : t.risk === 'write' ? '写入' : '只读'}
                                    </Tag>
                                  </div>
                                  <div className="mt-0.5 font-mono text-[10.5px] text-[#8F959E]">{t.id}</div>
                                  <div className="mt-0.5 line-clamp-2 text-[11px] text-[#646A73]">{t.description}</div>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* SUB-TAB 4: RUNTIME & CONTEXT (FLAT HAIRLINE SECTIONS — ZERO NESTED CARD SOUP!) */}
              {configSubTab === 'runtime' && (
                <div className="space-y-5 text-xs">
                  {/* 0. Static Context Prefix & KV-Cache Budget */}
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
                    const strokeColor =
                      budget.tone === 'rose' ? '#EF4444' : budget.tone === 'amber' ? '#F59E0B' : '#0D9468'
                    const tagColor =
                      budget.tone === 'rose' ? 'error' : budget.tone === 'amber' ? 'gold' : 'success'
                    return (
                      <div className="space-y-2 rounded-md bg-[#F8F9FB] p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-semibold text-[#1F2329]">
                            <span>静态前缀上下文预算预估（KV-Cache 复用层）</span>
                            <Tag variant="filled" color={tagColor} className="m-0 font-mono text-[11px]">
                              占窗口 {budget.staticPct}%
                            </Tag>
                          </div>
                          <span className="font-mono text-[11px] text-[#4E5969]">
                            静态 ~{formatTokenCount(budget.totalStaticTokens)} / {formatTokenCount(budget.maxContextTokens)} tok
                          </span>
                        </div>
                        <Progress
                          percent={Math.max(2, Math.min(100, budget.staticPct))}
                          showInfo={false}
                          size="small"
                          strokeColor={strokeColor}
                          railColor="#EAECEF"
                        />
                        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#646A73]">
                          <span>提示词 ~{formatTokenCount(budget.promptTokens)}</span>
                          <span>已挂 {mountedSkillMDs.length} 项技能 ~{formatTokenCount(budget.skillsTokens)}</span>
                          <span>安全与路由 ~{formatTokenCount(budget.guardrailTokens)}</span>
                          <span className="font-medium text-[#0D9468]">
                            压缩前可用对话 ~{formatTokenCount(budget.availableForHistoryTokens)}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8F959E]">{budget.verdict}</div>
                      </div>
                    )
                  })()}

                  {/* 1. One-Click Enterprise Runtime Scenario Presets */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#1F2329]">一键应用企业场景策略</span>
                      <span className="text-[11px] text-[#8F959E]">点击自动填充循环、确认、压缩与温度参数</span>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-3">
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
                              flash(`已应用「${preset.label}」运行策略（记得点击保存生效）`)
                            }}
                            className={`rounded-md border p-3 text-left transition ${
                              active
                                ? 'border-[#0D9468] bg-[#EDF7F3]/60'
                                : 'border-[#EAECEF] bg-white hover:border-[#0D9468]/45'
                            }`}
                          >
                            <div className="space-y-1">
                              <div className="whitespace-nowrap text-[13px] font-semibold text-[#1F2329]">
                                {preset.label}
                              </div>
                              <Tag variant="filled" color="success" className="m-0 text-[10px]">
                                {preset.badge}
                              </Tag>
                            </div>
                            <div className="mt-1.5 text-[11px] leading-relaxed text-[#646A73]">{preset.desc}</div>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <Divider className="my-1" />

                  {/* 2. Max Iterations */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1F2329]">
                        <Gauge className="h-4 w-4 text-[#0D9468]" />
                        <span>最大自主循环轮数</span>
                      </div>
                      <Tag variant="filled" color="success" className="m-0 font-mono text-xs">
                        当前上限：{editMaxIter} 轮
                      </Tag>
                    </div>
                    <p className="m-0 text-[11.5px] text-[#8F959E]">
                      控制单次对话中助手最多可连续思考并调用工具的轮次。达到上限不会报错中断，而是自动总结并在对话内提供「一键继续 +5 轮」。
                    </p>
                    <div className="grid gap-2 sm:grid-cols-4">
                      {MAX_ITERATION_PRESETS.map((p) => {
                        const active = editMaxIter === p.value
                        return (
                          <button
                            key={p.value}
                            type="button"
                            onClick={() => setEditMaxIter(p.value)}
                            className={`rounded-md border px-2.5 py-2 text-left transition ${
                              active
                                ? 'border-[#0D9468] bg-[#EDF7F3]/60 text-[#0B7A56]'
                                : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-[#0D9468]/45'
                            }`}
                          >
                            <div className="font-semibold">{p.label}</div>
                            <div className="mt-0.5 text-[10.5px] opacity-80">{p.desc}</div>
                          </button>
                        )
                      })}
                    </div>
                    <div className="flex items-center gap-4 px-1">
                      <div className="flex-1">
                        <Slider
                          min={2}
                          max={30}
                          step={1}
                          value={editMaxIter}
                          onChange={(val) => setEditMaxIter(val)}
                        />
                      </div>
                      <InputNumber
                        id="ag-runtime-max-iter-slider"
                        min={2}
                        max={30}
                        size="small"
                        value={editMaxIter}
                        onChange={(v) => setEditMaxIter(Math.min(30, Math.max(2, Number(v) || 12)))}
                        suffix="轮"
                        style={{ width: 84 }}
                      />
                    </div>
                  </div>

                  <Divider className="my-1" />

                  {/* 3. Human-in-the-Loop (HITL) Confirmation Policy */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1F2329]">
                      <Hand className="h-4 w-4 text-amber-600" />
                      <span>人工确认策略 (Human-in-the-Loop)</span>
                    </div>
                    <p className="m-0 text-[11.5px] text-[#8F959E]">
                      决定助手执行变更操作前何时暂停并弹出对话内确认卡。在技能中心勾选「需人工确认」的技能始终优先暂停。
                    </p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {APPROVAL_POLICY_PRESETS.map((pol) => {
                        const active = editApprovalPolicy === pol.id
                        return (
                          <button
                            key={pol.id}
                            type="button"
                            onClick={() => setEditApprovalPolicy(pol.id as any)}
                            className={`rounded-md border p-3 text-left transition ${
                              active
                                ? 'border-[#0D9468] bg-[#EDF7F3]/60'
                                : 'border-[#EAECEF] bg-white hover:border-[#0D9468]/45'
                            }`}
                          >
                            <div className={`font-semibold ${active ? 'text-[#0B7A56]' : 'text-[#1F2329]'}`}>
                              {pol.label}
                            </div>
                            <div className="mt-1 text-[11px] leading-relaxed text-[#646A73]">{pol.desc}</div>
                          </button>
                        )
                      })}
                    </div>

                    <div>
                      <div className="mb-1.5 font-medium text-[#4E5969]">
                        指定必须人工确认的内置工具（可选 · 已选 {editRequireApprovalTools.length} 项）
                      </div>
                      <Select
                        mode="multiple"
                        allowClear
                        value={editRequireApprovalTools}
                        onChange={setEditRequireApprovalTools}
                        placeholder="选择执行前必须暂停确认的写入类工具..."
                        className="w-full"
                        options={MUTATING_TOOL_OPTIONS.map((t) => ({
                          value: t.id,
                          label: `${t.label} (${t.id})`,
                        }))}
                      />
                    </div>
                  </div>

                  <Divider className="my-1" />

                  {/* 4. Loop Guard & Tool Protections */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1F2329]">
                        <ShieldCheck className="h-4 w-4 text-[#0D9468]" />
                        <span>防死循环守卫与单步执行保护</span>
                      </div>
                      <Switch
                        id="ag-enable-loop-guard"
                        size="sm"
                        checked={editEnableLoopGuard}
                        onChange={setEditEnableLoopGuard}
                        ariaLabel="开启智能循环守卫"
                      />
                    </div>
                    <p className="m-0 text-[11.5px] text-[#8F959E]">
                      开启智能循环守卫后，自动检测相同参数反复调用或连续报错，先注入纠偏提示，多次无效后自动熔断，防止空烧 Token。
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="ag-tool-timeout" className="mb-1 flex items-center gap-1 font-medium text-[#4E5969]">
                          <Clock className="h-3 w-3" />
                          单次工具调用超时（秒）
                        </label>
                        <Select
                          id="ag-tool-timeout"
                          value={editToolTimeoutSec}
                          onChange={setEditToolTimeoutSec}
                          className="w-full"
                          options={[
                            { value: 30, label: '30 秒（快速响应）' },
                            { value: 60, label: '60 秒（标准推荐）' },
                            { value: 120, label: '120 秒（大表格/复杂脚本）' },
                            { value: 180, label: '180 秒（深度数据处理）' },
                          ]}
                        />
                      </div>
                      <div>
                        <label htmlFor="ag-tool-max-chars" className="mb-1 block font-medium text-[#4E5969]">
                          单次工具输出截断上限（防撑爆上下文）
                        </label>
                        <Select
                          id="ag-tool-max-chars"
                          value={editToolOutputMaxChars}
                          onChange={setEditToolOutputMaxChars}
                          className="w-full"
                          options={[
                            { value: 3000, label: '3,000 字符（极简省 Token）' },
                            { value: 6000, label: '6,000 字符（标准平衡推荐）' },
                            { value: 12000, label: '12,000 字符（长文档与代码阅读）' },
                            { value: 20000, label: '20,000 字符（大上下文模型专用）' },
                          ]}
                        />
                      </div>
                    </div>
                  </div>

                  <Divider className="my-1" />

                  {/* 5. 3-Tier Context Window Compaction */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1F2329]">
                        <Archive className="h-4 w-4 text-indigo-600" />
                        <span>上下文窗口超限管理（三层渐进压缩）</span>
                      </div>
                      <Tag variant="filled" color="geekblue" className="m-0 font-mono text-[11px]">
                        达到 {editCompactionThreshold}% 自动压缩 · 保留近 {editKeepRecentTurns} 轮
                      </Tag>
                    </div>
                    <p className="m-0 text-[11.5px] text-[#8F959E]">
                      达到阈值时自动把较早对话提炼为四段式记忆检查点；员工也可随时输入 <code>/compact</code> 手动整理。
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between font-medium text-[#4E5969]">
                          <span>自动压缩触发阈值</span>
                          <span className="font-mono font-semibold text-[#0D9468]">{editCompactionThreshold}%</span>
                        </div>
                        <Slider
                          min={55}
                          max={90}
                          step={5}
                          marks={{ 55: '55%', 75: '75%', 90: '90%' }}
                          value={editCompactionThreshold}
                          onChange={setEditCompactionThreshold}
                        />
                      </div>
                      <div>
                        <div className="mb-2 font-medium text-[#4E5969]">压缩时完整保留的近期对话轮次</div>
                        <Segmented
                          size="small"
                          value={editKeepRecentTurns}
                          onChange={(val) => setEditKeepRecentTurns(Number(val))}
                          options={[2, 4, 6, 8, 12].map((n) => ({ value: n, label: `${n} 轮` }))}
                        />
                      </div>
                    </div>
                  </div>

                  <Divider className="my-1" />

                  {/* 6. LLM Generation Style & Failover */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1F2329]">
                        <Sparkles className="h-4 w-4 text-[#0D9468]" />
                        <span>回答严谨度与自动容灾</span>
                      </div>
                      <Tag variant="filled" color="success" className="m-0 text-[11px]">
                        多模型池故障转移已就绪
                      </Tag>
                    </div>
                    <p className="m-0 text-[11.5px] text-[#8F959E]">
                      调节模型生成温度与最大输出长度；主模型限流或超时失败时自动切换至模型池中下一个可用模型续跑。
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <div className="mb-1.5 flex items-center justify-between font-medium text-[#4E5969]">
                          <span>温度 Temperature</span>
                          <span className="font-mono font-semibold text-[#0D9468]">{editTemperature.toFixed(1)}</span>
                        </div>
                        <Space size={6} className="mb-1">
                          {[
                            { v: 0.1, label: '严谨合规 0.1' },
                            { v: 0.3, label: '均衡办公 0.3' },
                            { v: 0.7, label: '创意策划 0.7' },
                          ].map((tp) => (
                            <Button
                              key={tp.v}
                              size="small"
                              type={Math.abs(editTemperature - tp.v) < 0.05 ? 'primary' : 'default'}
                              ghost={Math.abs(editTemperature - tp.v) < 0.05}
                              onClick={() => setEditTemperature(tp.v)}
                            >
                              {tp.label}
                            </Button>
                          ))}
                        </Space>
                        <Slider
                          min={0}
                          max={1.2}
                          step={0.1}
                          value={editTemperature}
                          onChange={setEditTemperature}
                        />
                      </div>
                      <div>
                        <label htmlFor="ag-max-output-tokens" className="mb-1.5 block font-medium text-[#4E5969]">
                          单次回复最大输出长度 (Max Tokens)
                        </label>
                        <Select
                          id="ag-max-output-tokens"
                          value={editMaxOutputTokens}
                          onChange={setEditMaxOutputTokens}
                          className="w-full"
                          options={[
                            { value: 2048, label: '2,048 tokens（精简问答）' },
                            { value: 4096, label: '4,096 tokens（标准办公推荐）' },
                            { value: 8192, label: '8,192 tokens（长报告与方案起草）' },
                            { value: 16384, label: '16,384 tokens（超长 HTML/代码生成）' },
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* SUB-TAB 5: SANDBOX */}
              {configSubTab === 'sandbox' && (
                <div className="space-y-4 text-xs">
                  <div className="flex items-center justify-between rounded-md bg-[#F8F9FB] p-4">
                    <div>
                      <div className="text-[13px] font-semibold text-[#1F2329]">启用云端隔离沙箱 (Docker Runtime)</div>
                      <div className="mt-0.5 text-[#646A73]">
                        Brain Outside Sandbox：仅代码执行与 Office 产物生成进入隔离容器，API Key 与凭据零入箱
                      </div>
                    </div>
                    <Switch
                      id="ag-edit-sandbox"
                      checked={editSandbox}
                      onChange={setEditSandbox}
                      ariaLabel="启用云端隔离沙箱"
                    />
                  </div>
                  <div>
                    <label htmlFor="ag-edit-net-policy" className="mb-1.5 block font-medium text-[#4E5969]">
                      沙箱网络出访策略
                    </label>
                    <Select
                      id="ag-edit-net-policy"
                      value={editNetPolicy}
                      onChange={setEditNetPolicy}
                      className="w-full"
                      options={[
                        { value: 'none', label: '完全断网（none · 最安全推荐）' },
                        { value: 'allowlist', label: '企业域名白名单（allowlist）' },
                        { value: 'public', label: '允许公网访问（public）' },
                      ]}
                    />
                  </div>
                </div>
              )}
            </div>

            {canManageAgents ? (
              <div className="flex shrink-0 items-center justify-between gap-2.5 border-t border-[#F0F2F5] bg-[#F8F9FB] px-5 py-3">
                <Space size={8}>
                  <Button type="primary" onClick={handleSaveConfig}>
                    保存配置
                  </Button>
                  <Button onClick={() => setShowNewVerModal(true)}>保存并发布新版本</Button>
                </Space>
                <span className="hidden text-xs text-[#8F959E] sm:inline">修改后可在右侧实时测试效果</span>
              </div>
            ) : (
              <div className="shrink-0 border-t border-[#F0F2F5] bg-[#F8F9FB] px-5 py-3 text-xs text-[#8F959E]">
                当前为普通员工只读视角，可在右侧实时体验「效果测试」；如需调整运行参数或发布版本请联系管理员。
              </div>
            )}
          </div>

          {/* Right Live Debug Chat Column */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white lg:col-span-5">
            <AgentChatPanel
              agent={selectedAgent}
              modelProviderId={editModelId}
              currentUserId={currentUserId}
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

      {/* TAB 2: 版本管理 */}
      {detailTab === 'versions' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto w-full max-w-[1440px] space-y-4">
            <Space size={8}>
              <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setShowNewVerModal(true)}>
                创建版本
              </Button>
              <Button icon={<Sliders className="h-3.5 w-3.5" />} onClick={() => setShowTrafficModal(true)}>
                配置流量路由
              </Button>
            </Space>

            <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
              <Table
                rowKey="id"
                size="middle"
                columns={versionColumns}
                dataSource={versions}
                pagination={false}
                scroll={{ x: 'max-content' }}
                locale={{ emptyText: <Empty description="暂无已发布版本快照" /> }}
              />
            </Card>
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
                  <Card key={ch.key} variant="outlined" className="border-[#EAECEF]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <BrandIcon brand={ch.key as BrandId} size={20} withBadge />
                        <div>
                          <div className="text-[14px] font-semibold text-[#1F2329]">{ch.title}</div>
                          <div className="mt-1 text-xs text-[#646A73]">{ch.desc}</div>
                        </div>
                      </div>
                      <Switch
                        id={`ag-channel-${ch.key}`}
                        ariaLabel={`绑定${ch.title}`}
                        checked={enabled}
                        onChange={() => toggleItem(editChannels, ch.key, setEditChannels)}
                      />
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-[#F0F2F5] pt-3 text-xs text-[#646A73]">
                      <span>版本策略：{chCfg?.version_policy === 'pinned' ? '指定版本' : '跟随最新版本'}</span>
                      <Badge status={enabled ? 'success' : 'default'} text={enabled ? '已绑定渠道' : '未启用'} />
                    </div>
                  </Card>
                )
              })}
            </div>
            <div>
              <Button type="primary" onClick={handleSaveConfig}>
                保存渠道绑定
              </Button>
            </div>

            {/* Multi-IM One-Click Dispatch Center */}
            <SurfaceCard
              title={
                <span className="inline-flex items-center gap-2">
                  <Send className="h-4 w-4 text-[#0D9468]" />
                  <span>三端办公群一键下发通知</span>
                </span>
              }
              extra={
                <Checkbox.Group
                  value={dispatchChannels}
                  onChange={(vals) => setDispatchChannels(vals as string[])}
                  options={[
                    { value: 'feishu', label: '飞书群' },
                    { value: 'dingtalk', label: '钉钉群' },
                    { value: 'wecom', label: '企微群' },
                  ]}
                />
              }
            >
              <div className="space-y-4 text-xs">
                <p className="m-0 text-[#646A73]">
                  助手配置好后，一键生成上线通知卡片并同步推送到飞书、钉钉、企业微信群，或直接复制发群。
                </p>
                <div>
                  <label htmlFor="ag-dispatch-note" className="mb-1 block font-medium text-[#4E5969]">
                    附加通知说明（选填）
                  </label>
                  <Input
                    id="ag-dispatch-note"
                    name="agent_dispatch_note"
                    value={dispatchNote}
                    onChange={(e) => setDispatchNote(e.target.value)}
                    placeholder="例如：即日起差旅报销和审批问题可直接 @此助手 查询，支持自动附制度原文。"
                  />
                </div>
                <Space wrap size={8}>
                  <Button
                    disabled={dispatchBusy || dispatchChannels.length === 0}
                    icon={<Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />}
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
                  >
                    生成通知卡片预览
                  </Button>
                  <Button
                    type="primary"
                    loading={dispatchBusy}
                    disabled={dispatchChannels.length === 0}
                    icon={<Send className="h-3.5 w-3.5" />}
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
                  >
                    一键推送到已配群
                  </Button>
                </Space>

                {dispatchResult && (
                  <div className="space-y-3 rounded-md bg-[#F8F9FB] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Space size={6} wrap>
                        {(dispatchResult.results || []).map((r) => (
                          <AntTooltip key={r.platform} title={r.detail}>
                            <Tag
                              variant="filled"
                              color={r.status === 'sent' ? 'success' : r.status === 'failed' ? 'error' : 'default'}
                              className="m-0 text-[11px]"
                            >
                              {r.platform_label}：
                              {r.status === 'sent'
                                ? '已推送'
                                : r.status === 'unconfigured'
                                  ? '待配群机器人'
                                  : r.status === 'failed'
                                    ? '推送失败'
                                    : '卡片就绪'}
                            </Tag>
                          </AntTooltip>
                        ))}
                      </Space>
                      <Button
                        size="small"
                        icon={dispatchCopied ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
                        onClick={() => {
                          void copyTextReliable(dispatchResult.announcement_markdown).then((ok) => {
                            if (ok) {
                              setDispatchCopied(true)
                              setTimeout(() => setDispatchCopied(false), 2000)
                            }
                          })
                        }}
                      >
                        {dispatchCopied ? '已复制' : '复制通知文案'}
                      </Button>
                    </div>
                    <pre className="m-0 whitespace-pre-wrap rounded-md bg-white p-3 font-sans text-xs leading-relaxed text-[#1F2329]">
                      {dispatchResult.announcement_markdown}
                    </pre>
                  </div>
                )}
              </div>
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* TAB 4: 接入配置 (Single Clean SurfaceCard with Dividers) */}
      {detailTab === 'access' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto w-full max-w-[1440px]">
            <SurfaceCard
              title="API 接入与 A2A 协同配置"
              extra={
                <Button type="primary" size="small" onClick={handleSaveAccess}>
                  保存接入配置
                </Button>
              }
            >
              <div className="space-y-5 text-xs">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[14px] font-semibold text-[#1F2329]">公网 / 标准 SSE 访问</div>
                      <div className="mt-0.5 text-[#646A73]">
                        开启后允许业务系统通过标准 SSE 接口调用此 Agent（关闭后立即拒绝外部请求）
                      </div>
                    </div>
                    <Switch
                      id="ag-access-public"
                      ariaLabel="开启公网标准 SSE 访问"
                      checked={editAccess.public_api_enabled}
                      onChange={(checked) => setEditAccess((p) => ({ ...p, public_api_enabled: checked }))}
                    />
                  </div>
                  <div className="rounded-md bg-[#F8F9FB] p-3 font-mono text-[11.5px] text-[#1F2329]">
                    POST /api/v1/chat/stream — {`{"agent_id":"${selectedAgent.id}","prompt":"..."}`}
                  </div>
                </div>

                <Divider className="my-2" />

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[14px] font-semibold text-[#1F2329]">内网私有链接访问 (VPC / LAN)</div>
                      <div className="mt-0.5 text-[#646A73]">限定仅通过企业内网网关地址访问，数据不出局域网</div>
                    </div>
                    <Switch
                      id="ag-access-private-vpc"
                      ariaLabel="开启内网私有链接访问"
                      checked={editAccess.private_vpc_enabled}
                      onChange={(checked) => setEditAccess((p) => ({ ...p, private_vpc_enabled: checked }))}
                    />
                  </div>
                  <Input
                    id="ag-access-private-endpoint"
                    name="agent_access_private_endpoint"
                    aria-label="内网访问地址"
                    value={editAccess.private_endpoint}
                    onChange={(e) => setEditAccess((p) => ({ ...p, private_endpoint: e.target.value }))}
                    placeholder="内网访问地址，例如：http://10.0.12.8:8080/api/v1"
                    className="font-mono"
                  />
                </div>

                <Divider className="my-2" />

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Globe className="h-4 w-4 text-[#0D9468]" />
                      <div>
                        <div className="text-[14px] font-semibold text-[#1F2329]">A2A 协同发现开关 (Agent Card)</div>
                        <div className="mt-0.5 text-[#646A73]">对外暴露标准 Agent Card 供其他企业智能体路由协同调用</div>
                      </div>
                    </div>
                    <Switch
                      id="ag-access-a2a"
                      ariaLabel="开启 A2A 协同发现开关"
                      checked={editAccess.a2a_enabled}
                      onChange={(checked) => setEditAccess((p) => ({ ...p, a2a_enabled: checked }))}
                    />
                  </div>
                  <pre className="m-0 max-h-48 overflow-auto rounded-md bg-[#F8F9FB] p-3 font-mono text-[11px] text-[#1F2329]">
                    {agentCardJSON}
                  </pre>
                </div>
              </div>
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* TAB 5: 数据监控 */}
      {detailTab === 'monitor' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto w-full max-w-[1440px] space-y-4">
            <FilterToolbar
              className="mb-0"
              left={
                <Segmented
                  size="small"
                  value={monitorCategory}
                  onChange={(val) => setMonitorCategory(val as typeof monitorCategory)}
                  options={[
                    { value: 'traffic', label: '用户流量' },
                    { value: 'cost', label: '积分消耗' },
                    { value: 'latency', label: '性能耗时' },
                    { value: 'quality', label: '质量状态' },
                  ]}
                />
              }
              right={
                <>
                  <Segmented
                    size="small"
                    value={monitorRange}
                    onChange={(val) => {
                      const next = val as '24h' | '7d' | '30d'
                      setMonitorRange(next)
                      loadDetailData(selectedAgent.id, next)
                    }}
                    options={[
                      { value: '24h', label: '近 24 小时' },
                      { value: '7d', label: '近 7 天' },
                      { value: '30d', label: '近 30 天' },
                    ]}
                  />
                  <Button
                    size="small"
                    disabled={!metrics?.trend?.length}
                    icon={<Download className="h-3.5 w-3.5" />}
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
                      flash(`已导出「${selectedAgent.name}」监控明细 CSV`)
                    }}
                  >
                    导出 CSV
                  </Button>
                  <Button
                    size="small"
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => loadDetailData(selectedAgent.id, monitorRange)}
                  >
                    刷新
                  </Button>
                </>
              }
            />

            {/* 5 Crisp KPI Cards (Zero Emojis — Clean Lucide Icons) */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <Card
                variant="outlined"
                className={monitorCategory === 'traffic' ? 'border-[#0D9468]' : 'border-[#EAECEF]'}
              >
                <Statistic
                  title="会话数 / 活跃用户"
                  value={kpi?.sessions ?? 0}
                  suffix={<span className="text-xs font-normal text-[#8F959E]">{kpi?.dau ?? 0} DAU</span>}
                  styles={{ content: { fontSize: 22, fontWeight: 600 } }}
                />
              </Card>
              <Card
                variant="outlined"
                className={monitorCategory === 'quality' ? 'border-[#F59E0B]' : 'border-[#EAECEF]'}
              >
                <Statistic
                  title="成功率 / 满意度"
                  value={(kpi?.success_rate_pct ?? 100).toFixed(1)}
                  suffix="%"
                  styles={{ content: { fontSize: 22, fontWeight: 600, color: '#0D9468' } }}
                />
                <div className="mt-1 flex items-center gap-3 text-xs text-[#646A73]">
                  <span className="inline-flex items-center gap-1">
                    <ThumbsUp className="h-3 w-3 text-[#0D9468]" />
                    {kpi?.thumbs_up ?? 0}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ThumbsDown className="h-3 w-3 text-rose-500" />
                    {kpi?.thumbs_down ?? 0}
                  </span>
                </div>
              </Card>
              <Card
                variant="outlined"
                className={monitorCategory === 'cost' ? 'border-[#0D9468]' : 'border-[#EAECEF]'}
              >
                <Statistic
                  title="累计消耗积分"
                  value={(kpi?.credits_used ?? 0).toFixed(2)}
                  suffix={<span className="text-xs font-normal text-[#8F959E]">积分</span>}
                  styles={{ content: { fontSize: 22, fontWeight: 600, color: '#0D9468' } }}
                />
                <div className="mt-1 font-mono text-[11px] text-[#8F959E]">
                  {(kpi?.tokens_used ?? 0).toLocaleString()} tokens
                </div>
              </Card>
              <Card
                variant="outlined"
                className={monitorCategory === 'latency' ? 'border-[#7C3AED]' : 'border-[#EAECEF]'}
              >
                <div className="text-xs text-[#646A73]">首 Token 耗时 P50 / P90 / P99</div>
                <div className="mt-2 font-mono text-sm font-semibold text-[#0EA5E9]">
                  {formatMs(kpi?.ttft_p50_ms ?? 0)} / {formatMs(kpi?.ttft_p90_ms ?? 0)} / {formatMs(kpi?.ttft_p99_ms ?? 0)}
                </div>
              </Card>
              <Card
                variant="outlined"
                className={monitorCategory === 'latency' ? 'border-[#7C3AED]' : 'border-[#EAECEF]'}
              >
                <div className="text-xs text-[#646A73]">单次对话耗时 P50 / P90 / P99</div>
                <div className="mt-2 font-mono text-sm font-semibold text-[#0D9468]">
                  {formatMs(kpi?.duration_p50_ms ?? 0)} / {formatMs(kpi?.duration_p90_ms ?? 0)} / {formatMs(kpi?.duration_p99_ms ?? 0)}
                </div>
              </Card>
            </div>

            {/* Agent Runtime Experience Telemetry Strip (Clean Flat Cards, Zero Emojis) */}
            {metrics?.runtime_health && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Card variant="outlined" size="small" className="border-[#EAECEF] [&_.ant-card-body]:flex [&_.ant-card-body]:h-full [&_.ant-card-body]:flex-col [&_.ant-card-body]:justify-between">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#646A73]">
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium whitespace-nowrap">
                      <Gauge className="h-3.5 w-3.5 text-[#0D9468]" />
                      平均自主循环深度
                    </span>
                    <Tag variant="filled" color="success" className="m-0 shrink-0 font-mono text-[10.5px]">
                      上限 {selectedAgent.max_iterations || 12} 轮
                    </Tag>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-semibold text-[#1F2329]">
                      {metrics.runtime_health.avg_steps_per_turn.toFixed(1)} 轮
                    </span>
                    <span className="truncate text-[11px] text-[#8F959E]">
                      触顶 {metrics.runtime_health.max_steps_hits} · 子专家 {metrics.runtime_health.subagent_delegations}
                    </span>
                  </div>
                </Card>

                <Card variant="outlined" size="small" className="border-[#EAECEF] [&_.ant-card-body]:flex [&_.ant-card-body]:h-full [&_.ant-card-body]:flex-col [&_.ant-card-body]:justify-between">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#646A73]">
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium whitespace-nowrap">
                      <Hand className="h-3.5 w-3.5 text-amber-600" />
                      人工确认 (HITL)
                    </span>
                    <span className="truncate text-[11px] text-[#8F959E]">
                      技能 {metrics.runtime_health.hitl_skill_count} · 写入 {metrics.runtime_health.hitl_builtin_count} · MCP {metrics.runtime_health.hitl_mcp_count}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-semibold text-[#1F2329]">
                      {metrics.runtime_health.hitl_total} 次
                    </span>
                    <span className="truncate text-[11px] text-[#8F959E]">
                      批准 {metrics.runtime_health.hitl_approved} / 拒绝 {metrics.runtime_health.hitl_rejected} / 待处理 {metrics.runtime_health.hitl_pending}
                    </span>
                  </div>
                </Card>

                <Card variant="outlined" size="small" className="border-[#EAECEF] [&_.ant-card-body]:flex [&_.ant-card-body]:h-full [&_.ant-card-body]:flex-col [&_.ant-card-body]:justify-between">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#646A73]">
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium whitespace-nowrap">
                      <Archive className="h-3.5 w-3.5 text-indigo-600" />
                      上下文压缩与缓存
                    </span>
                    <Tag variant="filled" color="geekblue" className="m-0 inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px]">
                      {Number(metrics.runtime_health.kv_cache_hit_pct || 0) > 0 ? (
                        <>
                          <Zap className="h-2.5 w-2.5" />
                          缓存 {metrics.runtime_health.kv_cache_hit_pct}%
                        </>
                      ) : (
                        `阈值 ${selectedAgent.compaction_threshold_pct || 75}%`
                      )}
                    </Tag>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-semibold text-[#1F2329]">
                      {metrics.runtime_health.compaction_count} 次
                    </span>
                    <span className="truncate text-[11px] text-[#8F959E]">
                      省 {formatTokenCount(metrics.runtime_health.compaction_saved_tokens)} tok
                      {Number(metrics.runtime_health.kv_cache_hit_tokens || 0) > 0
                        ? ` · 命中 ${formatTokenCount(metrics.runtime_health.kv_cache_hit_tokens || 0)}`
                        : ''}
                    </span>
                  </div>
                </Card>

                <Card variant="outlined" size="small" className="border-[#EAECEF] [&_.ant-card-body]:flex [&_.ant-card-body]:h-full [&_.ant-card-body]:flex-col [&_.ant-card-body]:justify-between">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#646A73]">
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium whitespace-nowrap">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#0D9468]" />
                      防死循环守卫干预
                    </span>
                    <Tag variant="filled" color={selectedAgent.enable_loop_guard === false ? 'default' : 'success'} className="m-0 shrink-0 text-[10.5px]">
                      {selectedAgent.enable_loop_guard === false ? '未开启' : '实时护航中'}
                    </Tag>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono text-lg font-semibold text-[#1F2329]">
                      {metrics.runtime_health.loop_guard_interventions} 次
                    </span>
                    <span className="truncate text-[11px] text-[#8F959E]">
                      {metrics.runtime_health.loop_guard_interventions === 0
                        ? '本周期零死循环空转'
                        : '已自动介入纠偏省 Token'}
                    </span>
                  </div>
                </Card>
              </div>
            )}

            {/* Trend Charts */}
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
                  <SurfaceCard title={chartMeta.leftTitle}>
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={metrics?.trend || []}>
                          <defs>
                            <linearGradient id="leftMonitorGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={chartMeta.leftColor} stopOpacity={0.26} />
                              <stop offset="95%" stopColor={chartMeta.leftColor} stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F0F2F5" />
                          <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#8F959E' }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8F959E' }} />
                          <RechartsTooltip />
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
                  </SurfaceCard>

                  <SurfaceCard title={chartMeta.rightTitle}>
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={metrics?.trend || []}>
                          <defs>
                            <linearGradient id="rightMonitorGrad" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor={chartMeta.rightColor} stopOpacity={0.26} />
                              <stop offset="95%" stopColor={chartMeta.rightColor} stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#F0F2F5" />
                          <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#8F959E' }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8F959E' }} />
                          <RechartsTooltip />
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
                  </SurfaceCard>
                </div>
              )
            })()}

            {/* Top 10 Tools Distribution */}
            <SurfaceCard
              title="工具调用次数分布 (Top10 工具)"
              extra={<span className="text-xs text-[#8F959E]">实时聚合自 PostgreSQL session_events</span>}
            >
              {(metrics?.top_tools || []).length === 0 ? (
                <Empty description="暂无工具调用记录，去「Agent 配置 → 效果测试」跑一次沙箱任务即可实时看到工具分布。" />
              ) : (
                <div className="space-y-3">
                  {(metrics?.top_tools || []).map((t, i) => {
                    const colors = ['#0D9468', '#0D9488', '#0284C7', '#7C3AED', '#D97706']
                    const pct = Math.round((t.count / maxToolCount) * 100)
                    return (
                      <div key={t.name} className="flex items-center gap-3 text-xs">
                        <div className="w-40 truncate text-right font-mono text-[#4E5969]">{t.name}</div>
                        <div className="flex-1">
                          <Progress
                            percent={Math.max(8, pct)}
                            showInfo={false}
                            size="small"
                            strokeColor={colors[i % colors.length]}
                            railColor="#F0F2F5"
                          />
                        </div>
                        <div className="w-16 font-mono font-semibold text-[#1F2329]">{t.count} 次</div>
                      </div>
                    )
                  })}
                </div>
              )}
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* Modal: Publish New Version */}
      <Modal
        open={showNewVerModal}
        onCancel={() => setShowNewVerModal(false)}
        title="发布新版本快照 (Manifest v2.0)"
        okText="确认发布"
        cancelText="取消"
        onOk={handlePublishVersion}
        width={480}
        destroyOnHidden
      >
        <div className="space-y-3 pt-2 text-xs">
          <p className="m-0 text-[#646A73]">
            将当前模型、System Prompt、Skills、连接器与知识库冻结为不可变版本快照，并切换为 100% 主流版本。
          </p>
          <Input.TextArea
            id="ag-new-ver-desc"
            name="agent_new_ver_desc"
            aria-label="新版本变更说明"
            rows={3}
            value={newVerDesc}
            onChange={(e) => setNewVerDesc(e.target.value)}
            placeholder="输入本次版本变更说明，例如：优化销售报表提示词并新增财务合规 Skill"
          />
        </div>
      </Modal>

      {/* Modal: Canary Traffic Routing */}
      {(() => {
        const totalPct = computeTrafficSum(trafficWeights)
        const palette = ['#0D9468', '#4F46E5', '#D97706', '#64748B']
        const verIds = versions.map((v) => v.id)
        return (
          <Modal
            open={showTrafficModal}
            onCancel={() => setShowTrafficModal(false)}
            title={
              <div className="flex items-center justify-between gap-2 pr-6">
                <span>配置灰度流量路由</span>
                <Tag
                  variant="filled"
                  color={totalPct === 100 ? 'success' : 'error'}
                  className="m-0 font-mono text-xs"
                >
                  合计 {totalPct}% {totalPct === 100 ? '· 有效' : '≠ 100%'}
                </Tag>
              </div>
            }
            okText="保存路由"
            cancelText="取消"
            onOk={handleSaveTraffic}
            okButtonProps={{ disabled: totalPct !== 100 }}
            width={480}
            destroyOnHidden
          >
            <div className="space-y-4 pt-2 text-xs">
              <p className="m-0 text-[#646A73]">设置各版本的线上流量占比，所有版本之和必须等于 100%。</p>

              {/* Stacked Traffic Bar */}
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#F0F2F5]">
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

              {versions.length >= 2 && (
                <Space size={6} wrap>
                  <span className="text-[#8F959E]">快捷灰度：</span>
                  {[
                    { label: '10% 灰度', pct: 10 },
                    { label: '30% 放量', pct: 30 },
                    { label: '50% A/B 均分', pct: 50 },
                    { label: '100% 全量最新', pct: 100 },
                  ].map((pr) => (
                    <Button
                      key={pr.pct}
                      size="small"
                      onClick={() => setTrafficWeights(applyCanaryPreset(verIds, pr.pct))}
                    >
                      {pr.label}
                    </Button>
                  ))}
                </Space>
              )}

              <div className="space-y-3">
                {versions.map((v, idx) => (
                  <div key={v.id} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: palette[idx % palette.length] }}
                        />
                        <span className="font-mono font-semibold text-[#0D9468]">{v.version_tag}</span>
                        {idx === 0 && (
                          <Tag variant="filled" color="success" className="m-0 text-[10px]">
                            最新
                          </Tag>
                        )}
                      </div>
                      <InputNumber
                        id={`ag-traffic-${v.id}`}
                        size="small"
                        min={0}
                        max={100}
                        suffix="%"
                        value={trafficWeights[v.id] ?? 0}
                        onChange={(val) =>
                          setTrafficWeights((p) => ({
                            ...p,
                            [v.id]: Math.max(0, Math.min(100, Number(val) || 0)),
                          }))
                        }
                        style={{ width: 88 }}
                      />
                    </div>
                    <Slider
                      min={0}
                      max={100}
                      step={5}
                      value={trafficWeights[v.id] ?? 0}
                      onChange={(val) => setTrafficWeights((p) => ({ ...p, [v.id]: val }))}
                    />
                  </div>
                ))}
              </div>
            </div>
          </Modal>
        )
      })()}

      {/* Modal: Manifest v2.0 & Prompt LCS Line Diff + 1-Click Rollback */}
      {(() => {
        if (!diffVersion || !selectedAgent) return null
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
          <Modal
            open={!!diffVersion}
            onCancel={() => setDiffVersion(null)}
            footer={null}
            width={920}
            destroyOnHidden
            title={
              <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#EDF7F3] text-[#0D9468]">
                    <GitCompare className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1F2329]">
                      版本 {diffVersion.version_tag} 行级差异对比（LCS Diff）
                    </div>
                    <div className="text-xs font-normal text-[#8F959E]">
                      基准快照 {diffVersion.version_tag} → 目标 {compareTarget.label}
                    </div>
                  </div>
                </div>
                <Space size={8}>
                  <Tag variant="filled" color="success" className="m-0 font-mono">
                    +{diff.added}
                  </Tag>
                  <Tag variant="filled" color="error" className="m-0 font-mono">
                    -{diff.removed}
                  </Tag>
                  <Button
                    type="primary"
                    size="small"
                    loading={rollingBackVer}
                    icon={<RotateCcw className="h-3.5 w-3.5" />}
                    onClick={() => handleRollbackVersion(diffVersion)}
                  >
                    {rollingBackVer ? '回滚中...' : `回滚并切流 100% 到 ${diffVersion.version_tag}`}
                  </Button>
                </Space>
              </div>
            }
            styles={{ body: { padding: 0, height: '66vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' } }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[#EAECEF] bg-[#F8F9FB] px-5 py-2.5 text-xs">
              <Segmented
                size="small"
                value={diffTab}
                onChange={(val) => setDiffTab(val as 'prompt' | 'manifest')}
                options={[
                  { value: 'prompt', label: 'System Prompt 差异' },
                  { value: 'manifest', label: 'Manifest v2.0 JSON 差异' },
                ]}
              />
              <Space size={12} wrap>
                <div className="flex items-center gap-1.5">
                  <span className="text-[#4E5969]">对比目标：</span>
                  <Select
                    id="ag-diff-compare"
                    size="small"
                    value={diffCompareId}
                    onChange={setDiffCompareId}
                    style={{ width: 200 }}
                    options={[
                      { value: 'current', label: '当前编辑态 / 最新运行配置' },
                      ...versions
                        .filter((v) => v.id !== diffVersion.id)
                        .map((v) => ({
                          value: v.id,
                          label: `版本 ${v.version_tag} (${v.traffic_weight}%)`,
                        })),
                    ]}
                  />
                </div>
                <Checkbox
                  id="ag-diff-only-changes"
                  checked={diffOnlyChanges}
                  onChange={(e) => setDiffOnlyChanges(e.target.checked)}
                >
                  <span className="text-xs text-[#4E5969]">仅显示变更行</span>
                </Checkbox>
              </Space>
            </div>

            <div className="flex-1 overflow-auto bg-white font-mono text-[11.5px] leading-relaxed">
              {visibleRows.length === 0 ? (
                <div className="py-16">
                  <Empty description="该维度下两版本内容完全一致，无行级差异。" />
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
          </Modal>
        )
      })()}
    </div>
  )
}
