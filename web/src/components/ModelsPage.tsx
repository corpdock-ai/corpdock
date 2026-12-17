import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Drawer,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Slider,
  Statistic,
  Tabs,
  Tag,
  Tooltip,
  type MenuProps,
} from 'antd'
import {
  CalculatorOutlined,
  DownOutlined,
  QuestionCircleOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Download,
  Edit3,
  Filter,
  GitBranch,
  Image as ImageIcon,
  LayoutGrid,
  MessageSquare,
  PlayCircle,
  Plus,
  RotateCcw,
  Save,
  Scale,
  Shield,
  Sparkles,
  Trash2,
  Volume2,
  XCircle,
} from 'lucide-react'
import { AgentItem, DepartmentItem, KBItem, ModelFailoverChannel, ModelItem, UserItem, apiJSON } from '../lib/api'
import { formatArenaMarkdownReport, resolveArenaCredits } from '../lib/arenaReport'
import { formatCredits } from '../lib/credits'
import { paginateItems } from '../lib/pagination'
import { ActionMenu, BrandIcon, PageHeader, Pagination, Switch, detectModelBrand } from './ui'
import { estimateSMBMonthlyCost } from '../lib/teamCostEstimator'
import PolicyManagerPanel from './PolicyManagerPanel'
import RichMarkdown from './RichMarkdown'

interface Props {
  models: ModelItem[]
  agents?: AgentItem[]
  departments: DepartmentItem[]
  onReloadGlobal: () => void
}

type ModelCategory = 'all' | 'chat' | 'embedding' | 'rerank' | 'vlm' | 'audio' | 'image'

const CATEGORY_TABS: Array<{ id: ModelCategory; label: string; icon: any }> = [
  { id: 'all', label: '全部', icon: LayoutGrid },
  { id: 'chat', label: '对话', icon: MessageSquare },
  { id: 'embedding', label: 'Embedding', icon: Sparkles },
  { id: 'rerank', label: 'ReRank', icon: Filter },
  { id: 'vlm', label: '视觉', icon: ImageIcon },
  { id: 'audio', label: '语音', icon: Volume2 },
  { id: 'image', label: '生图', icon: Sparkles },
]

const PROVIDER_PRESETS = [
  { label: 'DeepSeek V4.1 Flash (多模态对话)', base_url: 'https://api.ephone.ai/v1', model_id: 'deepseek-v4.1-flash', type: 'chat' as const, ctx: 128000, vision: true, inP: '0.14', outP: '0.28' },
  { label: 'GPT-Image-2.6-Flare (ePhone 生图)', base_url: 'https://api.ephone.ai/v1', model_id: 'gpt-image-2.6-flare', type: 'image' as const, ctx: 8192, vision: false, inP: '0.00', outP: '0.00' },
  { label: 'DeepSeek 官方 Chat', base_url: 'https://api.deepseek.com/v1', model_id: 'deepseek-chat', type: 'chat' as const, ctx: 128000, vision: false, inP: '0.27', outP: '1.10' },
  { label: '通义千问 Qwen3-Max (阿里百炼)', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model_id: 'qwen-max', type: 'chat' as const, ctx: 128000, vision: false, inP: '0.35', outP: '1.40' },
  { label: '智谱 GLM-4-Flash', base_url: 'https://open.bigmodel.cn/api/paas/v4', model_id: 'glm-4-flash', type: 'chat' as const, ctx: 128000, vision: false, inP: '0.02', outP: '0.02' },
  { label: 'DeepSeek V4.1 Flash (视觉识图)', base_url: 'https://api.ephone.ai/v1', model_id: 'deepseek-v4.1-flash', type: 'vlm' as const, ctx: 128000, vision: true, inP: '0.14', outP: '0.28' },
  { label: 'Text-Embedding-3-Small (1024d)', base_url: 'https://api.ephone.ai/v1', model_id: 'text-embedding-3-small', type: 'embedding' as const, ctx: 8192, vision: false, inP: '0.02', outP: '0.00' },
  { label: '硅基流动 BGE-M3 Embedding', base_url: 'https://api.siliconflow.cn/v1', model_id: 'BAAI/bge-m3', type: 'embedding' as const, ctx: 8192, vision: false, inP: '0.01', outP: '0.00' },
  { label: '硅基流动 BGE-Reranker-v2-M3', base_url: 'https://api.siliconflow.cn/v1/rerank', model_id: 'BAAI/bge-reranker-v2-m3', type: 'rerank' as const, ctx: 8192, vision: false, inP: '0.01', outP: '0.00' },
  { label: 'Whisper-1 (语音转写 ASR)', base_url: 'https://api.ephone.ai/v1', model_id: 'whisper-1', type: 'audio' as const, ctx: 0, vision: false, inP: '0.00', outP: '0.00' },
  { label: '本地 Ollama (Qwen3:14b 免Key)', base_url: 'http://host.docker.internal:11434/v1', model_id: 'qwen3:14b', type: 'chat' as const, ctx: 32768, vision: false, inP: '0.00', outP: '0.00' },
]

function formatContextK(tokens?: number): string {
  if (!tokens || tokens <= 0) return '128K'
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`
  return String(tokens)
}

export default function ModelsPage({ models, agents = [], departments, onReloadGlobal }: Props) {
  const { message, modal } = App.useApp()
  const [viewMode, setViewMode] = useState<'models' | 'policies'>('models')
  const [catFilter, setCatFilter] = useState<ModelCategory>('all')
  const [searchQ, setSearchQ] = useState('')
  const [modelPage, setModelPage] = useState(1)
  const [modelPageSize, setModelPageSize] = useState(12)
  const [users, setUsers] = useState<UserItem[]>([])

  // Model Debug / Batch Test Drawer & Cost Calculator
  const [showTestDrawer, setShowTestDrawer] = useState(false)
  const [showCostCalc, setShowCostCalc] = useState(false)
  const [calcHeadcount, setCalcHeadcount] = useState(50)
  const [calcDailyQ, setCalcDailyQ] = useState(15)
  const [poolHealth, setPoolHealth] = useState<{
    readiness_score: number
    has_failover_backup: boolean
    total_calls_7d: number
    success_rate_7d_pct: number
    readiness?: {
      chat_enabled: number
      embedding_enabled: number
      vision_enabled: number
      rerank_enabled: number
    }
  } | null>(null)

  useEffect(() => {
    apiJSON<any>('/api/v1/models/health-summary')
      .then((res) => {
        if (res && typeof res.readiness_score === 'number') setPoolHealth(res)
      })
      .catch(() => {})
  }, [models.length])

  const [testingId, setTestingId] = useState('')
  const [testingAll, setTestingAll] = useState(false)
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; latency_ms?: number; error?: string }>
  >({})

  // Multi-Model Side-by-Side Arena Modal
  const [showArenaModal, setShowArenaModal] = useState(false)
  const [arenaModelIds, setArenaModelIds] = useState<string[]>([])
  const [arenaPrompt, setArenaPrompt] = useState('请用 3 条要点简明总结：北京一线城市出差住宿上限、日常餐补标准与超标审批流程。')
  const [arenaKbId, setArenaKbId] = useState('')
  const [arenaKbs, setArenaKbs] = useState<KBItem[]>([])
  const [arenaBusy, setArenaBusy] = useState(false)
  const [arenaData, setArenaData] = useState<{
    fastest_model_id: string
    cheapest_model_id: string
    rag_citations?: string[]
    results: Array<{
      id: string
      name: string
      model_id: string
      ok: boolean
      latency_ms: number
      prompt_tokens: number
      completion_tokens: number
      total_tokens: number
      estimated_cost_cny: number
      estimated_credits?: number
      answer: string
      error?: string
    }>
  } | null>(null)

  // Pre-save connectivity probe inside Add/Edit modal
  const [probingModal, setProbingModal] = useState(false)
  const [modalProbeResult, setModalProbeResult] = useState<{ ok: boolean; latency_ms?: number; error?: string } | null>(null)

  // Add / Edit Model Modal
  const [showModal, setShowModal] = useState(false)
  const [editingModel, setEditingModel] = useState<ModelItem | null>(null)
  const [mName, setMName] = useState('')
  const [mType, setMType] = useState<'chat' | 'embedding' | 'rerank' | 'vlm' | 'audio' | 'image'>('chat')
  const [mBase, setMBase] = useState('https://api.ephone.ai/v1')
  const [mModelId, setMModelId] = useState('')
  const [mKey, setMKey] = useState('')
  const [mDesc, setMDesc] = useState('')
  const [mDims, setMDims] = useState(1024)
  const [mCtxLen, setMCtxLen] = useState(128000)
  const [mOutLen, setMOutLen] = useState(8192)
  const [mVision, setMVision] = useState(false)
  const [mThinking, setMThinking] = useState(true)
  const [mInPrice, setMInPrice] = useState('0.14')
  const [mOutPrice, setMOutPrice] = useState('0.28')
  const [mIsDefault, setMIsDefault] = useState(false)
  const [mDepts, setMDepts] = useState<string[]>(['dept-root'])
  const [mFailoverEnabled, setMFailoverEnabled] = useState(true)
  const [mFailoverThreshold, setMFailoverThreshold] = useState(3)
  const [mFailoverCooldown, setMFailoverCooldown] = useState(120)
  const [mFailoverChannels, setMFailoverChannels] = useState<ModelFailoverChannel[]>([])
  const [probingChId, setProbingChId] = useState('')
  const [chProbeResults, setChProbeResults] = useState<Record<string, { ok: boolean; latency_ms?: number; error?: string }>>({})
  const [resettingFailover, setResettingFailover] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    apiJSON<{ items: UserItem[] }>('/api/v1/users')
      .then((u) => setUsers(u.items || []))
      .catch(() => {})
  }, [])

  const counts = useMemo(() => {
    const c: Record<ModelCategory, number> = {
      all: models.length,
      chat: 0,
      embedding: 0,
      rerank: 0,
      vlm: 0,
      audio: 0,
      image: 0,
    }
    for (const m of models) {
      const t = (m.model_type || 'chat') as ModelCategory
      if (t in c) c[t]++
    }
    return c
  }, [models])

  const filteredModels = useMemo(() => {
    const q = searchQ.trim().toLowerCase()
    return models.filter((m) => {
      const t = (m.model_type || 'chat') as ModelCategory
      if (catFilter !== 'all' && t !== catFilter) return false
      if (!q) return true
      return (
        m.name.toLowerCase().includes(q) ||
        m.model_id.toLowerCase().includes(q) ||
        (m.base_url || '').toLowerCase().includes(q)
      )
    })
  }, [models, catFilter, searchQ])

  function openCreate(presetType?: ModelCategory) {
    const t = presetType && presetType !== 'all' ? presetType : catFilter === 'all' ? 'chat' : catFilter
    setEditingModel(null)
    setMName('')
    setMType(t)
    setMBase(
      t === 'rerank'
        ? 'https://api.siliconflow.cn/v1/rerank'
        : t === 'audio'
          ? 'https://api.siliconflow.cn/v1'
          : 'https://api.ephone.ai/v1',
    )
    setMModelId(
      t === 'embedding'
        ? 'text-embedding-3-small'
        : t === 'rerank'
          ? 'BAAI/bge-reranker-v2-m3'
          : t === 'vlm'
            ? 'qwen-vl-max-latest'
            : t === 'audio'
              ? 'FunAudioLLM/SenseVoiceSmall'
              : '',
    )
    setMKey('')
    setMDesc('')
    setMDims(1024)
    setMCtxLen(128000)
    setMOutLen(8192)
    setMVision(t === 'vlm')
    setMThinking(t === 'chat')
    setMInPrice('0.14')
    setMOutPrice('0.28')
    setMIsDefault(false)
    setMDepts(['dept-root'])
    setMFailoverEnabled(true)
    setMFailoverThreshold(3)
    setMFailoverCooldown(120)
    setMFailoverChannels([])
    setChProbeResults({})
    setModalProbeResult(null)
    setShowModal(true)
  }

  function openEdit(m: ModelItem) {
    setEditingModel(m)
    setMName(m.name)
    setMType((m.model_type as any) || 'chat')
    setMBase(m.base_url)
    setMModelId(m.model_id)
    setMKey('')
    setMDesc(m.description || '')
    setMDims(m.dimensions || 1024)
    setMCtxLen(m.capabilities?.max_context_tokens || 128000)
    setMOutLen(m.capabilities?.max_output_tokens || 8192)
    setMVision(!!m.capabilities?.supports_vision)
    setMThinking(!!m.capabilities?.supports_thinking)
    setMInPrice(String(m.input_price_per_1m ?? 0.28))
    setMOutPrice(String(m.output_price_per_1m ?? 0.42))
    setMIsDefault(m.is_default)
    setMDepts(m.allowed_dept_ids?.length ? m.allowed_dept_ids : ['dept-root'])
    const fc = m.failover_config
    setMFailoverEnabled(fc ? fc.enabled : true)
    setMFailoverThreshold(fc?.failure_threshold || 3)
    setMFailoverCooldown(fc?.cooldown_seconds || 120)
    setMFailoverChannels(
      (fc?.channels || []).map((ch) => ({
        ...ch,
        api_key: '',
      })),
    )
    setChProbeResults({})
    setModalProbeResult(null)
    setShowModal(true)
  }

  function addBackupChannel(mode: 'inline' | 'model_ref') {
    const id = `ch-${Math.random().toString(36).slice(2, 10)}`
    if (mode === 'model_ref') {
      const candidate = models.find(
        (x) =>
          x.id !== editingModel?.id &&
          ((x.model_type || 'chat') === 'chat' || x.model_type === 'vlm') &&
          !mFailoverChannels.some((c) => c.mode === 'model_ref' && c.ref_model_id === x.id),
      )
      setMFailoverChannels((prev) => [
        ...prev,
        {
          id,
          label: candidate ? `${candidate.name}（备选模型）` : '复用模型备渠',
          mode: 'model_ref',
          ref_model_id: candidate?.id || '',
          enabled: true,
        },
      ])
    } else {
      setMFailoverChannels((prev) => [
        ...prev,
        {
          id,
          label: `备用渠道 #${prev.length + 1}`,
          mode: 'inline',
          base_url: '',
          api_key: '',
          model_id: mModelId || '',
          enabled: true,
        },
      ])
    }
    setMFailoverEnabled(true)
  }

  function moveBackupChannel(idx: number, delta: -1 | 1) {
    setMFailoverChannels((prev) => {
      const target = idx + delta
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(idx, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  async function probeBackupChannel(ch: ModelFailoverChannel) {
    setProbingChId(ch.id)
    try {
      const body: any = {
        model_provider_id: editingModel?.id || '',
        model_type: mType,
      }
      if (ch.mode === 'model_ref') {
        if (!ch.ref_model_id) {
          message.warning('请先选择要复用的备选模型')
          return
        }
        body.ref_model_id = ch.ref_model_id
      } else {
        if (!ch.base_url?.trim()) {
          message.warning('请先填写该备用渠道的 API Base URL')
          return
        }
        body.channel_id = ch.id
        body.base_url = ch.base_url.trim()
        body.api_key = (ch.api_key || '').trim()
        body.model_id = (ch.model_id || mModelId).trim()
      }
      const res = await apiJSON<{ ok: boolean; latency_ms?: number; error?: string }>('/api/v1/models/probe', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      setChProbeResults((prev) => ({ ...prev, [ch.id]: res }))
    } catch (e: any) {
      setChProbeResults((prev) => ({ ...prev, [ch.id]: { ok: false, error: e?.message || '探测失败' } }))
    } finally {
      setProbingChId('')
    }
  }

  async function resetModelFailoverCircuit(modelId: string) {
    setResettingFailover(true)
    try {
      await apiJSON(`/api/v1/models/${modelId}/failover/reset`, { method: 'POST' })
      message.success('已重置该模型所有渠道的熔断与失败计数，立即恢复主渠道优先')
      onReloadGlobal()
    } catch (e: any) {
      message.error(`重置失败：${e?.message || '未知错误'}`)
    } finally {
      setResettingFailover(false)
    }
  }

  function openArena() {
    const chatIds = models.filter((m) => (m.model_type || 'chat') === 'chat').slice(0, 2).map((m) => m.id)
    setArenaModelIds(chatIds)
    setArenaData(null)
    setShowArenaModal(true)
    apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases')
      .then((r) => setArenaKbs(r.items || []))
      .catch(() => {})
  }

  async function probeCurrentModalModel() {
    if (!mBase.trim() || !mModelId.trim()) {
      message.warning('请先填写 API Base URL 与 Model ID')
      return
    }
    setProbingModal(true)
    setModalProbeResult(null)
    try {
      const res = await apiJSON<{ ok: boolean; latency_ms?: number; error?: string }>('/api/v1/models/probe', {
        method: 'POST',
        body: JSON.stringify({
          model_provider_id: editingModel?.id || '',
          base_url: mBase.trim(),
          api_key: mKey.trim(),
          model_id: mModelId.trim(),
          model_type: mType,
        }),
      })
      setModalProbeResult(res)
    } catch (e: any) {
      setModalProbeResult({ ok: false, error: e?.message || '探测请求失败' })
    } finally {
      setProbingModal(false)
    }
  }

  async function saveModel() {
    if (!mName.trim() || !mBase.trim() || !mModelId.trim()) {
      message.warning('请完整填写模型名称、API Base URL 与 Model ID')
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        name: mName.trim(),
        model_type: mType,
        base_url: mBase.trim(),
        model_id: mModelId.trim(),
        description: mDesc.trim(),
        dimensions: mType === 'embedding' ? Number(mDims) || 1024 : 0,
        is_default: mIsDefault,
        input_price_per_1m: parseFloat(mInPrice) || 0.28,
        output_price_per_1m: parseFloat(mOutPrice) || 0.42,
        allowed_dept_ids: mDepts,
        capabilities: {
          supports_vision: mType === 'vlm' || mVision,
          supports_thinking: mThinking,
          max_context_tokens: Number(mCtxLen) || 128000,
          max_output_tokens: Number(mOutLen) || 8192,
        },
      }
      if (mKey.trim()) payload.api_key = mKey.trim()
      if (mType === 'chat' || mType === 'vlm') {
        payload.failover_config = {
          enabled: mFailoverEnabled && mFailoverChannels.length > 0,
          failure_threshold: Math.max(1, Math.min(10, Number(mFailoverThreshold) || 3)),
          cooldown_seconds: Math.max(15, Math.min(3600, Number(mFailoverCooldown) || 120)),
          channels: mFailoverChannels.map((ch) => ({
            id: ch.id,
            label: (ch.label || '').trim(),
            mode: ch.mode,
            base_url: ch.mode === 'inline' ? (ch.base_url || '').trim() : '',
            api_key: ch.mode === 'inline' ? (ch.api_key || '').trim() : '',
            model_id: ch.mode === 'inline' ? (ch.model_id || '').trim() : '',
            ref_model_id: ch.mode === 'model_ref' ? (ch.ref_model_id || '').trim() : '',
            enabled: ch.enabled,
          })),
        }
      }

      if (editingModel) {
        await apiJSON(`/api/v1/models/${editingModel.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        message.success(`模型「${mName}」已更新`)
      } else {
        await apiJSON('/api/v1/models', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        message.success(`模型「${mName}」已添加`)
      }
      setShowModal(false)
      onReloadGlobal()
    } catch (e: any) {
      message.error(`保存失败：${e?.message || '请检查参数'}`)
    } finally {
      setSaving(false)
    }
  }

  async function testOneModel(m: ModelItem) {
    setTestingId(m.id)
    try {
      const res = await apiJSON<{ ok: boolean; latency_ms?: number; error?: string }>(
        `/api/v1/models/${m.id}/test`,
        { method: 'POST' },
      )
      setTestResults((prev) => ({ ...prev, [m.id]: res }))
      if (res.ok) {
        message.success(`${m.name} 连通正常（${res.latency_ms}ms）`)
      } else {
        message.error(`${m.name} 测试失败：${res.error || '未知错误'}`)
      }
    } catch (e: any) {
      setTestResults((prev) => ({ ...prev, [m.id]: { ok: false, error: e?.message || '请求异常' } }))
    } finally {
      setTestingId('')
    }
  }

  async function testAllModels() {
    setTestingAll(true)
    try {
      const results = await Promise.all(
        models.map(async (m) => {
          try {
            const res = await apiJSON<{ ok: boolean; latency_ms?: number; error?: string }>(
              `/api/v1/models/${m.id}/test`,
              { method: 'POST' },
            )
            setTestResults((prev) => ({ ...prev, [m.id]: res }))
            return res
          } catch (e: any) {
            const fail: { ok: boolean; latency_ms?: number; error?: string } = {
              ok: false,
              error: e?.message || '请求异常',
            }
            setTestResults((prev) => ({ ...prev, [m.id]: fail }))
            return fail
          }
        }),
      )
      const okList = results.filter((r) => r.ok)
      const avgMs = okList.length
        ? Math.round(okList.reduce((acc, r) => acc + (r.latency_ms || 0), 0) / okList.length)
        : 0
      if (okList.length > 0) {
        message.success(`批量并发测速完成：${okList.length}/${models.length} 连通（平均 ${avgMs}ms）`)
      } else {
        message.warning(`批量测速完成：0/${models.length} 连通，请检查网络或 API Key`)
      }
    } finally {
      setTestingAll(false)
    }
  }

  const [reorderingId, setReorderingId] = useState('')

  async function moveModelOrder(target: ModelItem, dir: -1 | 1) {
    const idx = models.findIndex((x) => x.id === target.id)
    const swapIdx = idx + dir
    if (idx < 0 || swapIdx < 0 || swapIdx >= models.length) return
    const nextOrder = models.map((x) => x.id)
    ;[nextOrder[idx], nextOrder[swapIdx]] = [nextOrder[swapIdx], nextOrder[idx]]
    setReorderingId(target.id)
    try {
      await apiJSON('/api/v1/models/reorder', {
        method: 'PUT',
        body: JSON.stringify({ ordered_ids: nextOrder }),
      })
      message.success(`已调整「${target.name}」展示顺序`)
      onReloadGlobal()
    } catch (err: any) {
      message.error(err?.message || '调整排序失败')
    } finally {
      setReorderingId('')
    }
  }

  function deleteModel(m: ModelItem) {
    const bound = boundAgentsByModel.get(m.id) || []
    const boundPreview =
      bound.length > 0
        ? `该模型当前已被「${bound
            .slice(0, 3)
            .map((a) => a.name)
            .join('、')}${bound.length > 3 ? ` 等 ${bound.length} 个` : ''}」助手绑定，删除后这些助手将自动回退至默认模型。`
        : '删除后引用该模型的智能体将回退至默认模型。'
    modal.confirm({
      title: `确定删除模型「${m.name}」吗？`,
      content: boundPreview,
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await apiJSON(`/api/v1/models/${m.id}`, { method: 'DELETE' })
          message.success(`已删除 ${m.name}`)
          onReloadGlobal()
        } catch (err: any) {
          message.error(err?.message || '删除模型失败')
        }
      },
    })
  }

  const toolsMenuItems: MenuProps['items'] = [
    {
      key: 'test',
      label: '模型连通性测试',
      icon: <PlayCircle className="h-3.5 w-3.5 text-[#0D9468]" />,
      onClick: () => setShowTestDrawer(true),
    },
    {
      key: 'arena',
      label: '多模型并排对比台',
      icon: <Scale className="h-3.5 w-3.5 text-[#0D9468]" />,
      onClick: openArena,
    },
    {
      key: 'cost',
      label: showCostCalc ? '收起成本估算器' : '团队月度成本估算',
      icon: <CalculatorOutlined />,
      onClick: () => setShowCostCalc((v) => !v),
    },
  ]

  const boundAgentsByModel = useMemo(() => {
    const map = new Map<string, AgentItem[]>()
    for (const ag of agents) {
      const mid = ag.model_provider_id
      if (!mid) continue
      const list = map.get(mid) || []
      list.push(ag)
      map.set(mid, list)
    }
    return map
  }, [agents])

  const pagedModels = paginateItems(filteredModels, modelPage, modelPageSize)

  return (
    <div className="dock-page">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <span>模型配置</span>
            <Tooltip title="所有 API Key 均经 AES-256-GCM 加密托管在 Go 控制面，零密钥入沙箱">
              <QuestionCircleOutlined className="text-sm text-[#8F959E]" />
            </Tooltip>
          </span>
        }
        subtitle="管理不同类型的 AI 模型，支持 Ollama 本地模型与主流远程 OpenAI 兼容 API"
        extra={
          <>
            <Button
              icon={<Shield className="h-3.5 w-3.5" />}
              onClick={() => setViewMode(viewMode === 'models' ? 'policies' : 'models')}
            >
              {viewMode === 'policies' ? '返回模型列表' : '部门策略'}
            </Button>
            <Dropdown menu={{ items: toolsMenuItems }} trigger={['click']} placement="bottomRight">
              <Button>
                <span className="inline-flex items-center gap-1.5">
                  <span>工具与对比</span>
                  <DownOutlined className="text-[10px]" />
                </span>
              </Button>
            </Dropdown>
            <Button
              type="primary"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => openCreate()}
            >
              添加模型
            </Button>
          </>
        }
      />

      {/* Single Non-Nested Cost Estimator Card */}
      {showCostCalc && (() => {
        const refModel =
          models.find((m) => (m.model_type || 'chat') === 'chat' && m.is_default) ||
          models.find((m) => (m.model_type || 'chat') === 'chat')
        const est = estimateSMBMonthlyCost({
          headcount: calcHeadcount,
          dailyQueriesPerUser: calcDailyQ,
          inputPricePerMUSD: Number(refModel?.input_price_per_1m ?? 0.14),
          outputPricePerMUSD: Number(refModel?.output_price_per_1m ?? 0.28),
        })
        return (
          <Card
            size="small"
            variant="outlined"
            className="border-[#EAECEF] shadow-none"
            title={
              <div className="flex flex-wrap items-center gap-2">
                <span>中小企业月度 AI 成本估算器</span>
                <Tag variant="filled" className="m-0 text-[11px]">
                  基准模型：{refModel?.name || 'DeepSeek V4.1 Flash'}
                </Tag>
              </div>
            }
            extra={
              <div className="flex items-center gap-2">
                <Tag variant="filled" color="success" className="m-0 font-mono text-xs">
                  预计月省 ¥{est.savedMonthlyCNY.toLocaleString()}（省 {est.savingsPct}%）
                </Tag>
                <Button size="small" type="text" onClick={() => setShowCostCalc(false)}>
                  收起
                </Button>
              </div>
            }
          >
            <p className="mt-0 mb-4 text-xs text-[#646A73]">
              按每工作日 22 天、单次平均 2.2K 输入 / 0.6K 输出 Token 估算，对比 ¥198/人/月企业 SaaS 席位费
            </p>
            <Row gutter={[20, 16]} align="middle">
              <Col xs={24} sm={12} lg={6}>
                <div className="flex items-center justify-between text-xs text-[#4E5969]">
                  <span>团队人数</span>
                  <strong className="font-mono text-[#1F2329]">{calcHeadcount} 人</strong>
                </div>
                <Slider
                  min={5}
                  max={100}
                  step={5}
                  value={calcHeadcount}
                  onChange={(v) => setCalcHeadcount(v)}
                />
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <div className="flex items-center justify-between text-xs text-[#4E5969]">
                  <span>人均日提问</span>
                  <strong className="font-mono text-[#1F2329]">{calcDailyQ} 次/天</strong>
                </div>
                <Slider
                  min={5}
                  max={50}
                  step={5}
                  value={calcDailyQ}
                  onChange={(v) => setCalcDailyQ(v)}
                />
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <div className="rounded-md bg-[#F8F9FB] px-3.5 py-2.5">
                  <Statistic
                    title="企坞 BYOK 月估算费用"
                    value={est.monthlyApiCNY}
                    prefix="¥"
                    styles={{ content: { color: '#0B7A56', fontSize: 18, fontFamily: 'ui-monospace, monospace' } }}
                  />
                  <div className="mt-0.5 text-[11px] text-[#8F959E]">
                    约 ${est.monthlyApiUSD} · {est.monthlyQueries.toLocaleString()} 次/月
                  </div>
                </div>
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <div className="rounded-md bg-[#F8F9FB] px-3.5 py-2.5">
                  <Statistic
                    title="对比大厂年度节省"
                    value={est.savedAnnualCNY}
                    prefix="¥"
                    suffix="/年"
                    styles={{ content: { fontSize: 18, fontFamily: 'ui-monospace, monospace' } }}
                  />
                  <div className="mt-0.5 text-[11px] text-[#8F959E]">
                    大厂席位费 ¥{est.saasMonthlyCNY.toLocaleString()}/月
                  </div>
                </div>
              </Col>
            </Row>
          </Card>
        )
      })()}

      {/* Pool Health Strip (Flat borderless band) */}
      {poolHealth && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F8F9FB] px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-medium text-[#1F2329]">
              模型池灾备就绪度：
              <span className="font-mono font-semibold text-[#0B7A56]">{poolHealth.readiness_score}/100</span>
            </span>
            <Tag
              variant="filled"
              color={poolHealth.has_failover_backup ? 'success' : 'warning'}
              className="m-0 text-[11px]"
            >
              {poolHealth.has_failover_backup
                ? `已配置双模型灾备 (${poolHealth.readiness?.chat_enabled ?? 2} 个对话模型)`
                : '单对话模型运行（建议增配 1 个兜底模型）'}
            </Tag>
            <span className="text-[11px] text-[#646A73]">
              向量 {poolHealth.readiness?.embedding_enabled ?? 0} · 视觉 {poolHealth.readiness?.vision_enabled ?? 0} · 精排{' '}
              {poolHealth.readiness?.rerank_enabled ?? 0}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#646A73]">
            近 7 天调用 {poolHealth.total_calls_7d} 次 · 成功率 {poolHealth.success_rate_7d_pct.toFixed(1)}%
          </span>
        </div>
      )}

      {viewMode === 'policies' ? (
        <PolicyManagerPanel
          resourceType="model"
          resourceLabel="模型"
          resources={models.map((m) => ({
            id: m.id,
            name: m.name,
            subtitle: `${m.model_type || 'chat'} · ${m.model_id}`,
          }))}
          departments={departments}
          users={users}
        />
      ) : (
        <>
          <Tabs
            activeKey={catFilter}
            onChange={(key) => {
              setCatFilter(key as ModelCategory)
              setModelPage(1)
            }}
            tabBarExtraContent={
              <Input
                id="models-search-input"
                name="models_search"
                aria-label="搜索已配置模型"
                allowClear
                value={searchQ}
                onChange={(e) => {
                  setSearchQ(e.target.value)
                  setModelPage(1)
                }}
                prefix={<SearchOutlined className="text-[#8F959E]" />}
                placeholder="搜索模型名称或 ID"
                className="w-56"
              />
            }
            items={CATEGORY_TABS.map((t) => {
              const Icon = t.icon
              return {
                key: t.id,
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                    <Tag variant="filled" className="m-0 ml-0.5 px-1.5 text-[10px]">
                      {counts[t.id]}
                    </Tag>
                  </span>
                ),
              }
            })}
          />

          {/* 3-Column Crisp Model Card Grid */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {pagedModels.items.map((m) => {
              const mt = m.model_type || 'chat'
              const tr = testResults[m.id]
              const brand = detectModelBrand(m.name, m.model_id, m.base_url)
              return (
                <Card
                  key={m.id}
                  size="small"
                  variant="outlined"
                  hoverable
                  onClick={() => openEdit(m)}
                  className="cursor-pointer border-[#EAECEF] shadow-none"
                  styles={{ body: { padding: '14px 16px' } }}
                >
                  <div className="flex items-start gap-3">
                    <BrandIcon brand={brand} size={22} withBadge />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-[#1F2329]" title={m.name}>
                            {m.name}
                          </span>
                          {m.is_default && (
                            <Tag variant="filled" color="success" className="m-0 shrink-0 text-[10px]">
                              默认
                            </Tag>
                          )}
                        </div>
                        <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                          <ActionMenu
                            ariaLabel={`操作 ${m.name}`}
                            items={[
                              {
                                label: testingId === m.id ? '测试中...' : '测试连通',
                                icon: <PlayCircle className="h-3.5 w-3.5" />,
                                disabled: testingId === m.id,
                                onClick: () => testOneModel(m),
                              },
                              {
                                label: '编辑模型',
                                icon: <Edit3 className="h-3.5 w-3.5" />,
                                onClick: () => openEdit(m),
                              },
                              ...(models.findIndex((x) => x.id === m.id) > 0
                                ? [
                                    {
                                      label: '上移排序',
                                      icon: <ArrowUp className="h-3.5 w-3.5" />,
                                      disabled: reorderingId === m.id,
                                      onClick: () => moveModelOrder(m, -1),
                                    },
                                  ]
                                : []),
                              ...(models.findIndex((x) => x.id === m.id) < models.length - 1
                                ? [
                                    {
                                      label: '下移排序',
                                      icon: <ArrowDown className="h-3.5 w-3.5" />,
                                      disabled: reorderingId === m.id,
                                      onClick: () => moveModelOrder(m, 1),
                                    },
                                  ]
                                : []),
                              {
                                label: '删除模型',
                                icon: <Trash2 className="h-3.5 w-3.5" />,
                                danger: true,
                                dividerBefore: true,
                                onClick: () => deleteModel(m),
                              },
                            ]}
                          />
                        </div>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#646A73]">
                        <Code2 className="h-3 w-3 shrink-0 text-[#8F959E]" />
                        <span>{m.source === 'builtin' ? '内置' : '自定义'}</span>
                        <span>·</span>
                        {mt === 'embedding' ? (
                          <span>向量维度 {m.dimensions || 1024}</span>
                        ) : mt === 'rerank' ? (
                          <span className="truncate font-mono text-[10.5px]">{m.model_id}</span>
                        ) : (
                          <>
                            <span>{formatContextK(m.capabilities?.max_context_tokens)}</span>
                            {m.capabilities?.supports_vision && (
                              <>
                                <span>·</span>
                                <Tooltip title="支持视觉识图">
                                  <ImageIcon className="h-3 w-3 shrink-0 text-[#646A73]" />
                                </Tooltip>
                              </>
                            )}
                          </>
                        )}
                        {!m.has_api_key && (
                          <Tag variant="filled" color="warning" className="m-0 text-[10px]">
                            未填 Key
                          </Tag>
                        )}
                        {(boundAgentsByModel.get(m.id)?.length || 0) > 0 && (
                          <Tooltip
                            title={`已绑定助手：${(boundAgentsByModel.get(m.id) || []).map((a) => a.name).join('、')}`}
                          >
                            <Tag variant="filled" color="geekblue" className="m-0 text-[10px]">
                              绑定 {boundAgentsByModel.get(m.id)!.length} 助手
                            </Tag>
                          </Tooltip>
                        )}
                        {m.failover_config?.enabled && (m.failover_config.channels || []).some((c) => c.enabled) && (
                          <Tooltip
                            title={
                              m.failover_runtime?.tripped_count
                                ? `主渠道熔断中，当前流量路由至：${m.failover_runtime.active_channel_label}`
                                : `已配置 ${(m.failover_config.channels || []).filter((c) => c.enabled).length} 个备用渠道（连续失败 ${m.failover_config.failure_threshold} 次熔断 ${m.failover_config.cooldown_seconds}s）`
                            }
                          >
                            <Tag
                              variant="filled"
                              color={m.failover_runtime?.tripped_count ? 'warning' : 'cyan'}
                              className="m-0 inline-flex items-center gap-0.5 text-[10px]"
                            >
                              <GitBranch className="h-2.5 w-2.5" />
                              {m.failover_runtime?.tripped_count
                                ? '熔断·已切备渠'
                                : `主+${(m.failover_config.channels || []).filter((c) => c.enabled).length}备渠`}
                            </Tag>
                          </Tooltip>
                        )}
                      </div>

                      {tr && (
                        <div className="mt-1.5">
                          <Badge
                            status={tr.ok ? 'success' : 'error'}
                            text={
                              <span className={`text-[11px] ${tr.ok ? 'text-[#0B7A56]' : 'text-[#DC2626]'}`}>
                                {tr.ok ? `正常 · ${tr.latency_ms}ms` : tr.error || '连接异常'}
                              </span>
                            }
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </Card>
              )
            })}

            {/* Only show quick dashed card when current filter view is empty (top-right already has primary "+ 添加模型") */}
            {pagedModels.items.length === 0 && (
              <button
                type="button"
                onClick={() => openCreate()}
                className="flex min-h-[82px] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#D8DCE3] bg-white p-4 text-xs text-[#646A73] transition hover:border-[#0D9468] hover:bg-[#F6FBF9] hover:text-[#0B7A56]"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#F2F3F5] text-[#646A73]">
                  <Plus className="h-4 w-4" />
                </span>
                <span>添加模型</span>
              </button>
            )}
          </div>

          {filteredModels.length > modelPageSize && (
            <div className="overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
              <Pagination
                total={filteredModels.length}
                page={pagedModels.page}
                pageSize={modelPageSize}
                onPageChange={setModelPage}
                onPageSizeChange={(sz) => {
                  setModelPageSize(sz)
                  setModelPage(1)
                }}
                pageSizeOptions={[12, 24, 48]}
              />
            </div>
          )}
        </>
      )}

      {/* Interactive Model Testing Drawer */}
      <Drawer
        open={showTestDrawer}
        onClose={() => setShowTestDrawer(false)}
        destroyOnHidden
        size={480}
        title="模型连通性测试"
        extra={
          <Button
            type="primary"
            size="small"
            loading={testingAll}
            disabled={models.length === 0}
            icon={<PlayCircle className="h-3.5 w-3.5" />}
            onClick={testAllModels}
          >
            {testingAll ? '并发测速中...' : '一键全部测试'}
          </Button>
        }
      >
        <p className="mt-0 mb-4 text-xs text-[#646A73]">
          真实探测 Chat / Embedding / ReRank / 视觉 VLM / 语音 ASR 端点延迟（共 {models.length} 个已登记模型）。
        </p>
        {models.length === 0 ? (
          <Empty description="暂无已配置模型" />
        ) : (
          <div className="divide-y divide-[#EFEFF2]">
            {models.map((m) => {
              const tr = testResults[m.id]
              return (
                <div key={m.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold text-[#1F2329]">{m.name}</span>
                      <Tag variant="filled" className="m-0 font-mono text-[10px]">
                        {m.model_type || 'chat'}
                      </Tag>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[#8F959E]">{m.model_id}</div>
                    {tr && (
                      <div
                        className={`mt-1 inline-flex items-center gap-1 text-[11px] ${
                          tr.ok ? 'text-[#0B7A56]' : 'text-[#DC2626]'
                        }`}
                      >
                        {tr.ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                        <span>{tr.ok ? `连通正常 · ${tr.latency_ms} ms` : tr.error || '失败'}</span>
                      </div>
                    )}
                  </div>
                  <Button
                    size="small"
                    loading={testingId === m.id}
                    onClick={() => testOneModel(m)}
                  >
                    测试
                  </Button>
                </div>
              )
            })}
          </div>
        )}
      </Drawer>

      {/* Add / Edit Model Modal */}
      <Modal
        open={showModal}
        onCancel={() => setShowModal(false)}
        destroyOnHidden
        width={720}
        title={editingModel ? `编辑模型 · ${editingModel.name}` : '添加模型'}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              loading={probingModal}
              disabled={!mBase.trim() || !mModelId.trim()}
              icon={<PlayCircle className="h-3.5 w-3.5 text-[#0D9468]" />}
              onClick={probeCurrentModalModel}
            >
              {probingModal ? '探测中...' : '保存前探测连通'}
            </Button>
            <div className="flex items-center gap-2">
              <Button onClick={() => setShowModal(false)}>取消</Button>
              <Button
                type="primary"
                loading={saving}
                icon={<Save className="h-3.5 w-3.5" />}
                onClick={saveModel}
              >
                {saving ? '保存中...' : editingModel ? '保存修改' : '确认添加'}
              </Button>
            </div>
          </div>
        }
      >
        <div className="max-h-[68vh] space-y-4 overflow-y-auto pt-2 pr-1 text-xs">
          {!editingModel && (
            <div>
              <div className="mb-2 text-[11px] font-medium text-[#646A73]">快捷模板一键填充</div>
              <div className="flex flex-wrap gap-1.5">
                {PROVIDER_PRESETS.map((p) => (
                  <Button
                    key={p.label}
                    size="small"
                    onClick={() => {
                      setMName(p.label)
                      setMType(p.type)
                      setMBase(p.base_url)
                      setMModelId(p.model_id)
                      setMVision(p.vision)
                      if (p.ctx > 0) setMCtxLen(p.ctx)
                      setMInPrice(p.inP)
                      setMOutPrice(p.outP)
                      setModalProbeResult(null)
                    }}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              <Divider className="my-3.5" />
            </div>
          )}

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="model-modal-type" className="mb-1.5 block font-medium text-[#1F2329]">
                模型类型 *
              </label>
              <Select
                id="model-modal-type"
                className="w-full"
                value={mType}
                onChange={(v) => {
                  setMType(v)
                  if (v === 'vlm') setMVision(true)
                }}
                options={[
                  { value: 'chat', label: '对话模型 (Chat / LLM)' },
                  { value: 'embedding', label: '向量模型 (Embedding)' },
                  { value: 'rerank', label: '重排模型 (ReRank)' },
                  { value: 'vlm', label: '视觉多模态 (VLM)' },
                  { value: 'audio', label: '语音识别 (Audio / ASR)' },
                  { value: 'image', label: '图像生成 (Image Gen)' },
                ]}
              />
            </div>

            <div>
              <label htmlFor="model-modal-name" className="mb-1.5 block font-medium text-[#1F2329]">
                显示名称 *
              </label>
              <Input
                id="model-modal-name"
                name="model_display_name"
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                placeholder="如 DeepSeek V4 Flash / Qwen-VL"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="model-modal-base-url" className="mb-1.5 block font-medium text-[#1F2329]">
                API Base URL *
              </label>
              <Input
                id="model-modal-base-url"
                name="model_base_url"
                value={mBase}
                onChange={(e) => setMBase(e.target.value)}
                placeholder="https://api.openai.com/v1 或 http://host.docker.internal:11434/v1"
                className="font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="model-modal-id" className="mb-1.5 block font-medium text-[#1F2329]">
                Model ID *
              </label>
              <Input
                id="model-modal-id"
                name="model_id"
                value={mModelId}
                onChange={(e) => setMModelId(e.target.value)}
                placeholder="deepseek-chat / text-embedding-3-small"
                className="font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="model-modal-key" className="mb-1.5 block font-medium text-[#1F2329]">
                API Key {editingModel?.has_api_key ? '（留空保持原密钥）' : ''}
              </label>
              <Input.Password
                id="model-modal-key"
                name="model_api_key"
                autoComplete="new-password"
                value={mKey}
                onChange={(e) => setMKey(e.target.value)}
                placeholder={editingModel?.masked_api_key || 'sk-... (Ollama 本地可填 ollama)'}
                className="font-mono text-xs"
              />
            </div>

            {mType === 'embedding' ? (
              <div>
                <label htmlFor="model-modal-dims" className="mb-1.5 block font-medium text-[#1F2329]">
                  向量维度
                </label>
                <InputNumber
                  id="model-modal-dims"
                  name="model_dimensions"
                  className="w-full font-mono text-xs"
                  value={mDims}
                  onChange={(v) => setMDims(Number(v) || 1024)}
                />
              </div>
            ) : (
              <div>
                <label htmlFor="model-modal-ctx-len" className="mb-1.5 block font-medium text-[#1F2329]">
                  上下文窗口 (Tokens)
                </label>
                <InputNumber
                  id="model-modal-ctx-len"
                  name="model_context_length"
                  className="w-full font-mono text-xs"
                  value={mCtxLen}
                  onChange={(v) => setMCtxLen(Number(v) || 128000)}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-5 self-end pb-1">
              <div className="inline-flex items-center gap-2 text-xs text-[#1F2329]">
                <Switch
                  id="model-modal-is-default"
                  ariaLabel="设为同类默认模型"
                  size="sm"
                  checked={mIsDefault}
                  onChange={(next) => setMIsDefault(next)}
                />
                <span>设为同类默认</span>
              </div>
              {(mType === 'chat' || mType === 'vlm') && (
                <div className="inline-flex items-center gap-2 text-xs text-[#1F2329]">
                  <Switch
                    id="model-modal-vision"
                    ariaLabel="支持视觉识图"
                    size="sm"
                    checked={mVision || mType === 'vlm'}
                    onChange={(next) => setMVision(next)}
                  />
                  <span>支持视觉识图</span>
                </div>
              )}
            </div>
          </div>

          {(mType === 'chat' || mType === 'vlm') && (
            <div className="space-y-3 rounded-lg border border-[#EAECEF] bg-[#FAFAFB] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 text-[#0D9468]" />
                  <span className="font-semibold text-[#1F2329]">多渠道容灾与连续故障自动切换</span>
                  {mFailoverChannels.length === 0 ? (
                    <Tag variant="filled" className="m-0 text-[10px]">
                      单渠道直连
                    </Tag>
                  ) : (
                    <Tag variant="filled" color={mFailoverEnabled ? 'cyan' : 'default'} className="m-0 text-[10px]">
                      主 + {mFailoverChannels.filter((c) => c.enabled).length} 备用渠道
                    </Tag>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {editingModel?.failover_runtime &&
                    (editingModel.failover_runtime.tripped_count > 0 ||
                      editingModel.failover_runtime.channel_states.some((s) => s.consecutive_failures > 0)) && (
                      <Button
                        size="small"
                        loading={resettingFailover}
                        icon={<RotateCcw className="h-3 w-3" />}
                        onClick={() => resetModelFailoverCircuit(editingModel.id)}
                      >
                        重置熔断
                      </Button>
                    )}
                  <Button size="small" icon={<Plus className="h-3 w-3" />} onClick={() => addBackupChannel('inline')}>
                    自定义备用渠道
                  </Button>
                  <Button size="small" icon={<Plus className="h-3 w-3" />} onClick={() => addBackupChannel('model_ref')}>
                    复用已有模型
                  </Button>
                </div>
              </div>

              <div className="text-[11px] leading-relaxed text-[#646A73]">
                未配备用渠道时始终固定使用主渠道（绝不隐式漂移）。配置备用渠道后，支持填同模型不同端点（如另一条{' '}
                <code className="rounded bg-[#EFEFF2] px-1">deepseek-v4.1-flash</code>）或不同模型兜底：单次失败按序重试，连续失败达阈值自动熔断冷却并直切下一健康渠道，冷却到期自动探测恢复主渠道。
              </div>

              {mFailoverChannels.length > 0 && (
                <>
                  <div className="flex flex-wrap items-center gap-4 rounded-md border border-[#EFEFF2] bg-white px-3 py-2">
                    <div className="inline-flex items-center gap-1.5">
                      <Switch
                        id="model-failover-enabled"
                        ariaLabel="启用多渠道故障切换"
                        size="sm"
                        checked={mFailoverEnabled}
                        onChange={setMFailoverEnabled}
                      />
                      <span className="text-[#1F2329]">启用自动切换</span>
                    </div>
                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-[#646A73]">连续失败</span>
                      <InputNumber
                        size="small"
                        min={1}
                        max={10}
                        value={mFailoverThreshold}
                        onChange={(v) => setMFailoverThreshold(Number(v) || 3)}
                        style={{ width: 64 }}
                      />
                      <span className="text-[#646A73]">次触发熔断</span>
                    </div>
                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-[#646A73]">冷却</span>
                      <InputNumber
                        size="small"
                        min={15}
                        max={3600}
                        step={30}
                        value={mFailoverCooldown}
                        onChange={(v) => setMFailoverCooldown(Number(v) || 120)}
                        style={{ width: 76 }}
                      />
                      <span className="text-[#646A73]">秒后自动探测恢复</span>
                    </div>
                  </div>

                  {editingModel?.failover_runtime?.channel_states &&
                    editingModel.failover_runtime.channel_states.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-[#646A73]">实时状态：</span>
                        {editingModel.failover_runtime.channel_states.map((st) => (
                          <Tag
                            key={st.channel_id}
                            variant="filled"
                            color={st.state === 'open' ? 'error' : st.state === 'half_open' ? 'warning' : 'success'}
                            className="m-0 text-[10.5px]"
                          >
                            {st.label} ·{' '}
                            {st.state === 'open'
                              ? `熔断冷却 ${st.cooldown_remaining_sec}s`
                              : st.state === 'half_open'
                                ? '半开待探测'
                                : st.consecutive_failures > 0
                                  ? `异常 ${st.consecutive_failures} 次`
                                  : '健康'}
                          </Tag>
                        ))}
                      </div>
                    )}

                  <div className="space-y-2">
                    {mFailoverChannels.map((ch, idx) => {
                      const pr = chProbeResults[ch.id]
                      const refOptions = models
                        .filter((x) => x.id !== editingModel?.id && ((x.model_type || 'chat') === 'chat' || x.model_type === 'vlm'))
                        .map((x) => ({
                          value: x.id,
                          label: `${x.name} (${x.model_id})${x.has_api_key ? '' : ' [未填Key]'}`,
                        }))
                      return (
                        <div key={ch.id} className="space-y-2 rounded-md border border-[#E5E7EB] bg-white p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Tag variant="filled" color="blue" className="m-0 font-mono text-[10px]">
                                备选 #{idx + 1}
                              </Tag>
                              <Tag variant="filled" className="m-0 text-[10px]">
                                {ch.mode === 'model_ref' ? '复用已有模型' : '自定义渠道'}
                              </Tag>
                              <Switch
                                id={`failover-ch-en-${ch.id}`}
                                ariaLabel={`启用备用渠道 ${idx + 1}`}
                                size="sm"
                                checked={ch.enabled}
                                onChange={(checked) =>
                                  setMFailoverChannels((prev) =>
                                    prev.map((item) => (item.id === ch.id ? { ...item, enabled: checked } : item)),
                                  )
                                }
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <Button
                                size="small"
                                type="text"
                                disabled={idx === 0}
                                icon={<ArrowUp className="h-3 w-3" />}
                                onClick={() => moveBackupChannel(idx, -1)}
                              />
                              <Button
                                size="small"
                                type="text"
                                disabled={idx === mFailoverChannels.length - 1}
                                icon={<ArrowDown className="h-3 w-3" />}
                                onClick={() => moveBackupChannel(idx, 1)}
                              />
                              <Button
                                size="small"
                                loading={probingChId === ch.id}
                                icon={<PlayCircle className="h-3 w-3 text-[#0D9468]" />}
                                onClick={() => probeBackupChannel(ch)}
                              >
                                探测
                              </Button>
                              <Button
                                size="small"
                                type="text"
                                danger
                                icon={<Trash2 className="h-3 w-3" />}
                                onClick={() => setMFailoverChannels((prev) => prev.filter((item) => item.id !== ch.id))}
                              />
                            </div>
                          </div>

                          {ch.mode === 'model_ref' ? (
                            <div className="grid gap-2 sm:grid-cols-2">
                              <div>
                                <div className="mb-1 text-[11px] text-[#646A73]">渠道备注名</div>
                                <Input
                                  size="small"
                                  value={ch.label}
                                  placeholder="如 硅基流动 DeepSeek-V3 兜底"
                                  onChange={(e) =>
                                    setMFailoverChannels((prev) =>
                                      prev.map((item) => (item.id === ch.id ? { ...item, label: e.target.value } : item)),
                                    )
                                  }
                                />
                              </div>
                              <div>
                                <div className="mb-1 text-[11px] text-[#646A73]">复用的模型池目标 *</div>
                                <Select
                                  size="small"
                                  className="w-full"
                                  value={ch.ref_model_id || undefined}
                                  placeholder="选择模型池中其他已配置对话模型"
                                  options={refOptions}
                                  onChange={(v) =>
                                    setMFailoverChannels((prev) =>
                                      prev.map((item) => (item.id === ch.id ? { ...item, ref_model_id: v } : item)),
                                    )
                                  }
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="grid gap-2 sm:grid-cols-2">
                              <div>
                                <div className="mb-1 text-[11px] text-[#646A73]">渠道名称</div>
                                <Input
                                  size="small"
                                  value={ch.label}
                                  placeholder="如 官方直连 / 备用中转"
                                  onChange={(e) =>
                                    setMFailoverChannels((prev) =>
                                      prev.map((item) => (item.id === ch.id ? { ...item, label: e.target.value } : item)),
                                    )
                                  }
                                />
                              </div>
                              <div>
                                <div className="mb-1 text-[11px] text-[#646A73]">模型 ID（留空默认同主模型）</div>
                                <Input
                                  size="small"
                                  value={ch.model_id || ''}
                                  placeholder={`留空沿用 ${mModelId || '主模型'}，或填如 deepseek-chat`}
                                  onChange={(e) =>
                                    setMFailoverChannels((prev) =>
                                      prev.map((item) => (item.id === ch.id ? { ...item, model_id: e.target.value } : item)),
                                    )
                                  }
                                />
                              </div>
                              <div>
                                <div className="mb-1 text-[11px] text-[#646A73]">API Base URL *</div>
                                <Input
                                  size="small"
                                  value={ch.base_url || ''}
                                  placeholder="https://api.deepseek.com/v1"
                                  onChange={(e) =>
                                    setMFailoverChannels((prev) =>
                                      prev.map((item) => (item.id === ch.id ? { ...item, base_url: e.target.value } : item)),
                                    )
                                  }
                                />
                              </div>
                              <div>
                                <div className="mb-1 text-[11px] text-[#646A73]">
                                  API Key {ch.has_api_key ? `（已密文保存 ${ch.masked_api_key || ''}，留空不变）` : '*'}
                                </div>
                                <Input.Password
                                  size="small"
                                  value={ch.api_key || ''}
                                  placeholder={ch.has_api_key ? '留空保留已加密密钥' : 'sk-...'}
                                  onChange={(e) =>
                                    setMFailoverChannels((prev) =>
                                      prev.map((item) => (item.id === ch.id ? { ...item, api_key: e.target.value } : item)),
                                    )
                                  }
                                />
                              </div>
                            </div>
                          )}

                          {pr && (
                            <div className={`text-[11px] ${pr.ok ? 'text-[#0B7A56]' : 'text-[#DC2626]'}`}>
                              {pr.ok ? `✓ 备用渠道连通正常 · ${pr.latency_ms}ms` : `✗ 探测失败：${pr.error || '请检查地址或密钥'}`}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {modalProbeResult && (
            <Alert
              type={modalProbeResult.ok ? 'success' : 'error'}
              showIcon
              title={
                modalProbeResult.ok
                  ? `端点连通正常 · 响应延迟 ${modalProbeResult.latency_ms}ms，可放心保存`
                  : `探测失败：${modalProbeResult.error || '请检查地址或 API Key'}`
              }
            />
          )}
        </div>
      </Modal>

      {/* Multi-Model Side-by-Side Arena Modal */}
      <Modal
        open={showArenaModal}
        onCancel={() => setShowArenaModal(false)}
        destroyOnHidden
        width={980}
        footer={null}
        title={
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-[#0D9468]" />
            <span>多模型并排实测对比台</span>
          </div>
        }
      >
        <div className="max-h-[76vh] space-y-4 overflow-y-auto pt-1 pr-1 text-xs">
          <p className="m-0 text-xs text-[#646A73]">
            同时向 1～3 个对话模型发起并发提问，直观对比速度、Token 消耗、单次费用与企业制度问答质量。
          </p>

          <Row gutter={[16, 12]}>
            <Col xs={24} md={16}>
              <div className="mb-1.5 font-medium text-[#1F2329]">选择参与对比的对话模型（最多 3 个）</div>
              <div className="flex flex-wrap gap-2">
                {models
                  .filter((m) => (m.model_type || 'chat') === 'chat')
                  .map((m) => {
                    const checked = arenaModelIds.includes(m.id)
                    return (
                      <Button
                        key={m.id}
                        size="small"
                        type={checked ? 'primary' : 'default'}
                        ghost={checked}
                        onClick={() => {
                          if (checked) {
                            setArenaModelIds((prev) => prev.filter((id) => id !== m.id))
                          } else if (arenaModelIds.length < 3) {
                            setArenaModelIds((prev) => [...prev, m.id])
                          } else {
                            message.warning('最多同时对比 3 个模型')
                          }
                        }}
                      >
                        {m.name}
                      </Button>
                    )
                  })}
              </div>
            </Col>
            <Col xs={24} md={8}>
              <label htmlFor="arena-kb-select" className="mb-1.5 block font-medium text-[#1F2329]">
                叠加企业知识库实测（可选）
              </label>
              <Select
                id="arena-kb-select"
                className="w-full"
                value={arenaKbId}
                onChange={(v) => setArenaKbId(v)}
                options={[
                  { value: '', label: '不挂载知识库（纯模型裸测）' },
                  ...arenaKbs.map((kb) => ({
                    value: kb.id,
                    label: `${kb.name}（${kb.doc_count} 篇）`,
                  })),
                ]}
              />
            </Col>
          </Row>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-[#1F2329]">实测业务问题</span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: '差旅制度问答', text: '请用 3 条要点简明总结：北京一线城市出差住宿上限、日常餐补标准与超标审批流程。' },
                  { label: '周报风险提炼', text: '请帮我把“本周完成了华东 3 家客户签约，但财务对账延迟 2 天，需要研发下周补齐发票导出功能”整理成高管周报。' },
                  { label: '合同违约审查', text: '如果供应商延迟交付超过 15 天且违约金仅约定为合同总额的 1%，请指出对采购方的 3 个核心风险及修改建议。' },
                ].map((preset) => (
                  <Button key={preset.label} size="small" onClick={() => setArenaPrompt(preset.text)}>
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
            <Input.TextArea
              id="arena-prompt-input"
              name="arena_prompt"
              rows={2}
              value={arenaPrompt}
              onChange={(e) => setArenaPrompt(e.target.value)}
              placeholder="输入想让多个模型同时作答的问题..."
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#8F959E]">
                所有回答均自动经过企业 DLP 脱敏引擎与单次费用核算（按模型配置单价 × 7.2 汇率）
              </span>
              <Button
                type="primary"
                loading={arenaBusy}
                disabled={arenaModelIds.length === 0 || !arenaPrompt.trim()}
                icon={<PlayCircle className="h-3.5 w-3.5" />}
                onClick={async () => {
                  setArenaBusy(true)
                  try {
                    const res = await apiJSON<any>('/api/v1/models/compare', {
                      method: 'POST',
                      body: JSON.stringify({
                        model_ids: arenaModelIds,
                        prompt: arenaPrompt.trim(),
                        kb_id: arenaKbId,
                      }),
                    })
                    setArenaData(res)
                  } catch (e: any) {
                    message.error('对比实测失败：' + (e?.message || '未知错误'))
                  } finally {
                    setArenaBusy(false)
                  }
                }}
              >
                {arenaBusy ? '并发实测中...' : `开始并发实测（${arenaModelIds.length} 个模型）`}
              </Button>
            </div>
          </div>

          {arenaData && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {arenaData.rag_citations && arenaData.rag_citations.length > 0 ? (
                  <Alert
                    type="success"
                    showIcon
                    className="flex-1"
                    title={`已为所有模型注入相同企业知识库参考片段（命中：${Array.from(new Set(arenaData.rag_citations)).join('、')}）`}
                  />
                ) : (
                  <span className="text-xs text-[#646A73]">
                    已完成 {arenaData.results.length} 个模型同题并发横评
                  </span>
                )}
                <Button
                  size="small"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const md = formatArenaMarkdownReport({
                      prompt: arenaPrompt,
                      rag_citations: arenaData.rag_citations,
                      fastest_model_id: arenaData.fastest_model_id,
                      cheapest_model_id: arenaData.cheapest_model_id,
                      results: arenaData.results,
                    })
                    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `corpdock-model-arena-${new Date().toISOString().slice(0, 10)}.md`
                    a.click()
                    URL.revokeObjectURL(url)
                    message.success('多模型同题选型评估报告（Markdown）已导出')
                  }}
                >
                  导出评估报告 (.md)
                </Button>
              </div>

              <div
                className={`grid gap-3.5 ${
                  arenaData.results.length === 1
                    ? 'grid-cols-1'
                    : arenaData.results.length === 2
                      ? 'md:grid-cols-2'
                      : 'md:grid-cols-3'
                }`}
              >
                {arenaData.results.map((r) => (
                  <Card
                    key={r.id}
                    size="small"
                    variant="outlined"
                    className="border-[#EAECEF] shadow-none"
                    title={
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-semibold text-[#1F2329]">{r.name}</div>
                        <div className="truncate font-mono text-[10.5px] font-normal text-[#8F959E]">{r.model_id}</div>
                      </div>
                    }
                    extra={
                      <div className="flex flex-wrap gap-1">
                        {r.ok && arenaData.results.length > 1 && r.id === arenaData.fastest_model_id && (
                          <Tag variant="filled" color="success" icon={<ThunderboltOutlined />} className="m-0 text-[10px]">
                            最快
                          </Tag>
                        )}
                        {r.ok && arenaData.results.length > 1 && r.id === arenaData.cheapest_model_id && (
                          <Tag variant="filled" color="warning" icon={<WalletOutlined />} className="m-0 text-[10px]">
                            最省
                          </Tag>
                        )}
                      </div>
                    }
                  >
                    <div className="mb-3 grid grid-cols-3 gap-2 rounded-md bg-[#F8F9FB] p-2 text-center">
                      <div>
                        <div className="text-[10px] text-[#8F959E]">总耗时</div>
                        <div className="font-mono text-xs font-semibold text-[#1F2329]">{r.latency_ms} ms</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#8F959E]">Token 消耗</div>
                        <div className="font-mono text-xs font-semibold text-[#1F2329]">{r.total_tokens || '-'}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#8F959E]">预估积分</div>
                        <div className="font-mono text-xs font-semibold text-[#0B7A56]">
                          {formatCredits(resolveArenaCredits(r), { withUnit: true })}
                        </div>
                      </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto text-xs leading-relaxed text-[#1F2329]">
                      {r.ok ? (
                        <RichMarkdown content={r.answer || '（模型未返回正文）'} />
                      ) : (
                        <Alert type="error" showIcon title="调用失败" description={r.error} />
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
