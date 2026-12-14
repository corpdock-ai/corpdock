import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Code2,
  Download,
  Edit3,
  Filter,
  HelpCircle,
  Image as ImageIcon,
  LayoutGrid,
  MessageSquare,
  PlayCircle,
  Plus,
  Save,
  Scale,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react'
import { DepartmentItem, KBItem, ModelItem, UserItem, apiJSON } from '../lib/api'
import { formatArenaMarkdownReport, resolveArenaCredits } from '../lib/arenaReport'
import { formatCredits } from '../lib/credits'
import { paginateItems } from '../lib/pagination'
import { BrandIcon, Pagination, Switch, detectModelBrand } from './ui'
import { estimateSMBMonthlyCost } from '../lib/teamCostEstimator'
import PolicyManagerPanel from './PolicyManagerPanel'
import RichMarkdown from './RichMarkdown'

interface Props {
  models: ModelItem[]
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

const ICON_STYLE: Record<string, { bg: string; fg: string; icon: any; label: string }> = {
  chat: { bg: 'bg-[#EEF4FF]', fg: 'text-[#3B82F6]', icon: MessageSquare, label: '对话' },
  embedding: { bg: 'bg-[#F3EEFF]', fg: 'text-[#7C3AED]', icon: Sparkles, label: 'Embedding' },
  rerank: { bg: 'bg-[#FEF3C7]', fg: 'text-[#D97706]', icon: Filter, label: 'ReRank' },
  vlm: { bg: 'bg-[#FEECEF]', fg: 'text-[#E11D48]', icon: ImageIcon, label: '视觉' },
  audio: { bg: 'bg-[#ECFDF5]', fg: 'text-[#0B7A56]', icon: Volume2, label: '语音' },
  image: { bg: 'bg-[#FFF1F2]', fg: 'text-[#DB2777]', icon: ImageIcon, label: '生图' },
}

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

export default function ModelsPage({ models, departments, onReloadGlobal }: Props) {
  const [viewMode, setViewMode] = useState<'models' | 'policies'>('models')
  const [catFilter, setCatFilter] = useState<ModelCategory>('all')
  const [searchQ, setSearchQ] = useState('')
  const [modelPage, setModelPage] = useState(1)
  const [modelPageSize, setModelPageSize] = useState(12)
  const [users, setUsers] = useState<UserItem[]>([])
  const [toast, setToast] = useState('')

  // Model Debug / Batch Test Drawer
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
  const [saving, setSaving] = useState(false)

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3200)
  }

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
    setModalProbeResult(null)
    setShowModal(true)
  }

  async function probeCurrentModalModel() {
    if (!mBase.trim() || !mModelId.trim()) {
      notify('请先填写 API Base URL 与 Model ID')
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
      notify('请完整填写模型名称、API Base URL 与 Model ID')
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

      if (editingModel) {
        await apiJSON(`/api/v1/models/${editingModel.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        notify(`模型「${mName}」已更新`)
      } else {
        await apiJSON('/api/v1/models', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        notify(`模型「${mName}」已添加`)
      }
      setShowModal(false)
      onReloadGlobal()
    } catch (e: any) {
      notify(`保存失败：${e?.message || '请检查参数'}`)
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
      notify(res.ok ? `${m.name} 连通正常（${res.latency_ms}ms）` : `${m.name} 测试失败：${res.error || '未知错误'}`)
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
      notify(
        okList.length > 0
          ? `批量并发测速完成：${okList.length}/${models.length} 连通（平均 ${avgMs}ms）`
          : `批量测速完成：0/${models.length} 连通，请检查网络或 API Key`,
      )
    } finally {
      setTestingAll(false)
    }
  }

  async function deleteModel(m: ModelItem) {
    if (!confirm(`确定删除模型「${m.name}」吗？`)) return
    await apiJSON(`/api/v1/models/${m.id}`, { method: 'DELETE' })
    notify(`已删除 ${m.name}`)
    onReloadGlobal()
  }

  return (
    <div className="relative h-full bg-white p-7">
      {toast && (
        <div className="fixed right-8 bottom-8 z-[70] inline-flex items-center gap-1.5 rounded-xl bg-[#1D2129] px-4 py-2.5 text-xs text-white shadow-lg">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#0D9468]" />
          {toast}
        </div>
      )}

      {/* Clean Model Management Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-[#1D2129]">模型配置</h2>
            <span
              className="text-[#86909C] hover:text-[#4E5969]"
              title="所有 API Key 均经 AES-256-GCM 加密托管在 Go 控制面，零密钥入沙箱"
            >
              <HelpCircle className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-1 text-xs text-[#86909C]">
            管理不同类型的 AI 模型，支持 Ollama 本地模型和远程 API
          </p>
        </div>

        <div className="flex items-center gap-2 pr-10">
          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'models' ? 'policies' : 'models')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
              viewMode === 'policies'
                ? 'border-[#0D9468] bg-[#ECFDF5] text-[#0B7A56]'
                : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:bg-[#F7F8FA]'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            {viewMode === 'policies' ? '返回模型列表' : '部门策略'}
          </button>
          <button
            type="button"
            onClick={() => setShowCostCalc((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
              showCostCalc
                ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#0D9468]/60 hover:text-[#0B7A56]'
            }`}
          >
            成本估算
          </button>
          <button
            type="button"
            onClick={() => {
              const chatIds = models.filter((m) => (m.model_type || 'chat') === 'chat').slice(0, 2).map((m) => m.id)
              setArenaModelIds(chatIds)
              setArenaData(null)
              setShowArenaModal(true)
              apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases')
                .then((r) => setArenaKbs(r.items || []))
                .catch(() => {})
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#0D9468]/35 bg-[#EEF7F3] px-3 text-xs font-medium text-[#0B7A56] transition hover:bg-[#DCF1E8]"
          >
            <Scale className="h-3.5 w-3.5" />
            并排对比
          </button>
          <button
            type="button"
            onClick={() => setShowTestDrawer(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] transition hover:border-[#0D9468]/60 hover:bg-[#F7F8FA]"
          >
            <PlayCircle className="h-3.5 w-3.5 text-[#0D9468]" />
            模型测试
          </button>
          <button
            type="button"
            onClick={() => openCreate()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] transition hover:border-[#0D9468] hover:bg-[#ECFDF5]/60 hover:text-[#0B7A56]"
          >
            <Plus className="h-3.5 w-3.5 text-[#0D9468]" />
            添加模型
          </button>
        </div>
      </div>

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
          <div className="mt-4 space-y-3 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#18181B]">
                  中小企业月度 AI 成本估算器 · 基准模型：{refModel?.name || 'DeepSeek V4.1 Flash'}
                </div>
                <div className="mt-0.5 text-[11px] text-[#52525B]">
                  按每工作日 22 天、单次平均 2.2K 输入 / 0.6K 输出 Token 估算，对比 ¥198/人/月企业 SaaS 席位费
                </div>
              </div>
              <span className="rounded-full bg-[#0D9468] px-3 py-1 font-mono text-xs font-semibold text-white">
                预计月省 ¥{est.savedMonthlyCNY.toLocaleString()}（省 {est.savingsPct}%）
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-black/[0.06] bg-white p-3">
                <div className="flex items-center justify-between text-[11px] text-[#52525B]">
                  <label htmlFor="calc-headcount">团队人数</label>
                  <strong className="font-mono text-[#18181B]">{calcHeadcount} 人</strong>
                </div>
                <input
                  id="calc-headcount"
                  name="calc_headcount"
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={calcHeadcount}
                  onChange={(e) => setCalcHeadcount(Number(e.target.value))}
                  className="mt-2 h-1.5 w-full cursor-pointer accent-[#0D9468]"
                />
              </div>
              <div className="rounded-lg border border-black/[0.06] bg-white p-3">
                <div className="flex items-center justify-between text-[11px] text-[#52525B]">
                  <label htmlFor="calc-daily-q">人均日提问</label>
                  <strong className="font-mono text-[#18181B]">{calcDailyQ} 次/天</strong>
                </div>
                <input
                  id="calc-daily-q"
                  name="calc_daily_queries"
                  type="range"
                  min={5}
                  max={50}
                  step={5}
                  value={calcDailyQ}
                  onChange={(e) => setCalcDailyQ(Number(e.target.value))}
                  className="mt-2 h-1.5 w-full cursor-pointer accent-[#0D9468]"
                />
              </div>
              <div className="rounded-lg border border-black/[0.06] bg-white p-3">
                <div className="text-[11px] text-[#71717A]">企坞 BYOK 月估算费用</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0B7A56]">¥{est.monthlyApiCNY.toLocaleString()}</div>
                <div className="text-[10.5px] text-[#8E95A2]">
                  约 ${est.monthlyApiUSD} · {est.monthlyQueries.toLocaleString()} 次/月
                </div>
              </div>
              <div className="rounded-lg border border-black/[0.06] bg-white p-3">
                <div className="text-[11px] text-[#71717A]">对比大厂年度节省</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#18181B]">¥{est.savedAnnualCNY.toLocaleString()}/年</div>
                <div className="text-[10.5px] text-[#8E95A2]">
                  大厂席位费 ¥{est.saasMonthlyCNY.toLocaleString()}/月
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {poolHealth && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EAECEF] bg-[#FAFAFB] px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[#1D2129]">
              模型池灾备就绪度：<span className="font-mono text-[#0B7A56]">{poolHealth.readiness_score}/100</span>
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                poolHealth.has_failover_backup
                  ? 'bg-[#EEF7F3] text-[#0B7A56]'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              {poolHealth.has_failover_backup
                ? `已配置双模型灾备 (${poolHealth.readiness?.chat_enabled ?? 2} 个对话模型)`
                : '单对话模型运行（建议增配 1 个兜底模型）'}
            </span>
            <span className="text-[11px] text-[#71717A]">
              向量 {poolHealth.readiness?.embedding_enabled ?? 0} · 视觉 {poolHealth.readiness?.vision_enabled ?? 0} · 精排{' '}
              {poolHealth.readiness?.rerank_enabled ?? 0}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#4E5969]">
            近 7 天调用 {poolHealth.total_calls_7d} 次 · 成功率 {poolHealth.success_rate_7d_pct.toFixed(1)}%
          </span>
        </div>
      )}

      {viewMode === 'policies' ? (
        <div className="mt-5">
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
        </div>
      ) : (
        <>
          {/* Underlined Category Tab Bar + Right Search Input (Exact Screenshot 1!) */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECEF]">
            <div className="flex flex-wrap items-center gap-5">
              {CATEGORY_TABS.map((t) => {
                const Icon = t.icon
                const active = catFilter === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCatFilter(t.id)}
                    className={`-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs font-medium transition ${
                      active
                        ? 'border-[#0D9468] text-[#0D9468]'
                        : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                        active ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'bg-[#F2F3F5] text-[#86909C]'
                      }`}
                    >
                      {counts[t.id]}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="relative mb-2 w-56">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                id="models-search-input"
                name="models_search"
                aria-label="搜索已配置模型"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="搜索"
                className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white pr-3 pl-8 text-xs text-[#1D2129] placeholder:text-[#9CA3AF] focus:border-[#0D9468] focus:outline-none"
              />
            </div>
          </div>

          {/* 3-Column Crisp Model Card Grid with Real Provider Brand Logos */}
          <div className="mt-5 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {paginateItems(filteredModels, modelPage, modelPageSize).items.map((m) => {
              const mt = m.model_type || 'chat'
              const tr = testResults[m.id]
              const brand = detectModelBrand(m.name, m.model_id, m.base_url)
              return (
                <div
                  key={m.id}
                  onClick={() => openEdit(m)}
                  className="group relative flex cursor-pointer items-center gap-3.5 rounded-xl border border-[#EAECEF] bg-white px-4 py-4 transition hover:border-[#0D9468]/60 hover:shadow-xs"
                >
                  <BrandIcon brand={brand} size={22} withBadge />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 pr-14">
                      <span className="truncate text-[13px] font-semibold text-[#1D2129]">{m.name}</span>
                      {m.is_default && (
                        <span className="shrink-0 rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                          默认
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 overflow-hidden text-[11px] text-[#86909C]">
                      <Code2 className="h-3 w-3 shrink-0" />
                      <span className="shrink-0 whitespace-nowrap">{m.source === 'builtin' ? '内置' : '自定义'}</span>
                      <span className="shrink-0">·</span>
                      {mt === 'embedding' ? (
                        <span className="shrink-0 whitespace-nowrap">向量维度 {m.dimensions || 1024}</span>
                      ) : mt === 'rerank' ? (
                        <span className="min-w-0 truncate font-mono text-[10px]">{m.model_id}</span>
                      ) : (
                        <>
                          <span className="shrink-0 whitespace-nowrap">
                            {formatContextK(m.capabilities?.max_context_tokens)}
                          </span>
                          {m.capabilities?.supports_vision && (
                            <>
                              <span className="shrink-0">·</span>
                              <ImageIcon className="h-3 w-3 shrink-0 text-[#64748B]" />
                            </>
                          )}
                        </>
                      )}
                      {!m.has_api_key && (
                        <span className="ml-0.5 shrink-0 whitespace-nowrap rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                          未填Key
                        </span>
                      )}
                    </div>
                    {tr && (
                      <div
                        className={`mt-1 text-[10px] ${tr.ok ? 'text-[#0B7A56]' : 'text-rose-600'}`}
                      >
                        {tr.ok ? `● 正常 ${tr.latency_ms}ms` : `● ${tr.error || '异常'}`}
                      </div>
                    )}
                  </div>

                  {/* Subtle Hover Actions */}
                  <div
                    className="absolute top-3 right-3 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => testOneModel(m)}
                      disabled={testingId === m.id}
                      className="rounded-md p-1 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#0D9468]"
                      title="测试连通"
                    >
                      <PlayCircle className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(m)}
                      className="rounded-md p-1 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
                      title="编辑模型"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteModel(m)}
                      className="rounded-md p-1 text-[#86909C] hover:bg-rose-50 hover:text-rose-600"
                      title="删除模型"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}

            {/* Dashed "+ 添加模型" Card */}
            <button
              type="button"
              onClick={() => openCreate()}
              className="flex min-h-[78px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#D8DCE3] bg-white p-4 text-xs text-[#64748B] transition hover:border-[#0D9468] hover:bg-[#F6FBF9] hover:text-[#0B7A56]"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#F2F3F5] text-[#64748B]">
                <Plus className="h-4 w-4" />
              </span>
              添加模型
            </button>
          </div>
          {filteredModels.length > modelPageSize && (
            <div className="mt-4 overflow-hidden rounded-xl border border-[#EAECEF] bg-white">
              <Pagination
                total={filteredModels.length}
                page={paginateItems(filteredModels, modelPage, modelPageSize).page}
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
      {showTestDrawer && (
        <div
          className="fixed inset-0 z-[65] flex justify-end bg-black/25 backdrop-blur-[1px]"
          onClick={() => setShowTestDrawer(false)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAECEF] px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-[#1D2129]">模型连通性测试</h3>
                <p className="mt-0.5 text-[11px] text-[#86909C]">
                  真实探测 Chat / Embedding / ReRank / 视觉 VLM / 语音 ASR 端点延迟
                </p>
              </div>
              <button
                onClick={() => setShowTestDrawer(false)}
                className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-between border-b border-[#F2F3F5] bg-[#FAFAFA] px-5 py-2.5">
              <span className="text-xs text-[#4E5969]">共 {models.length} 个已登记模型</span>
              <button
                onClick={testAllModels}
                disabled={testingAll || models.length === 0}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                {testingAll ? '并发测速中...' : '一键并发全部测试'}
              </button>
            </div>
            <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
              {models.map((m) => {
                const tr = testResults[m.id]
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#EAECEF] p-3.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#1D2129]">{m.name}</div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-[#86909C]">
                        [{m.model_type || 'chat'}] {m.model_id}
                      </div>
                      {tr && (
                        <div
                          className={`mt-1 inline-flex items-center gap-1 text-[11px] ${
                            tr.ok ? 'text-[#0B7A56]' : 'text-rose-600'
                          }`}
                        >
                          {tr.ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                          {tr.ok ? `连通正常 · ${tr.latency_ms} ms` : tr.error || '失败'}
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => testOneModel(m)}
                      disabled={testingId === m.id}
                      className="shrink-0 rounded-lg border border-[#E5E7EB] px-2.5 py-1 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
                    >
                      {testingId === m.id ? '测试中...' : '测试'}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Clean Add / Edit Model Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/30 p-4 backdrop-blur-[1px]"
          onClick={() => setShowModal(false)}
        >
          <div
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAECEF] px-6 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">
                {editingModel ? `编辑模型 · ${editingModel.name}` : '添加模型'}
              </h3>
              <button
                onClick={() => setShowModal(false)}
                className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[72vh] space-y-4 overflow-y-auto p-6 text-xs">
              {!editingModel && (
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-[#86909C]">快捷模板一键填充</div>
                  <div className="flex flex-wrap gap-1.5">
                    {PROVIDER_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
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
                        className="rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] px-2.5 py-1 text-[11px] text-[#4E5969] hover:border-[#0D9468] hover:bg-[#ECFDF5] hover:text-[#0B7A56]"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="model-modal-type" className="mb-1 block font-medium text-[#4E5969]">
                    模型类型 *
                  </label>
                  <select
                    id="model-modal-type"
                    name="model_type"
                    value={mType}
                    onChange={(e) => {
                      const v = e.target.value as any
                      setMType(v)
                      if (v === 'vlm') setMVision(true)
                    }}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                  >
                    <option value="chat">对话模型 (Chat / LLM)</option>
                    <option value="embedding">向量模型 (Embedding)</option>
                    <option value="rerank">重排模型 (ReRank)</option>
                    <option value="vlm">视觉多模态 (VLM)</option>
                    <option value="audio">语音识别 (Audio / ASR)</option>
                    <option value="image">图像生成 (Image Gen)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="model-modal-name" className="mb-1 block font-medium text-[#4E5969]">
                    显示名称 *
                  </label>
                  <input
                    id="model-modal-name"
                    name="model_display_name"
                    value={mName}
                    onChange={(e) => setMName(e.target.value)}
                    placeholder="如 DeepSeek V4 Flash / Qwen-VL"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="model-modal-base-url" className="mb-1 block font-medium text-[#4E5969]">
                    API Base URL *
                  </label>
                  <input
                    id="model-modal-base-url"
                    name="model_base_url"
                    value={mBase}
                    onChange={(e) => setMBase(e.target.value)}
                    placeholder="https://api.openai.com/v1 或 http://host.docker.internal:11434/v1"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="model-modal-id" className="mb-1 block font-medium text-[#4E5969]">
                    Model ID *
                  </label>
                  <input
                    id="model-modal-id"
                    name="model_id"
                    value={mModelId}
                    onChange={(e) => setMModelId(e.target.value)}
                    placeholder="deepseek-chat / text-embedding-3-small"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="model-modal-key" className="mb-1 block font-medium text-[#4E5969]">
                    API Key {editingModel?.has_api_key ? '（留空保持原密钥）' : ''}
                  </label>
                  <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                    <input type="text" name="hidden_username" autoComplete="username" value={mName || mModelId || 'model'} readOnly hidden aria-hidden="true" tabIndex={-1} />
                    <input
                      id="model-modal-key"
                      name="model_api_key"
                      type="password"
                      autoComplete="new-password"
                      value={mKey}
                      onChange={(e) => setMKey(e.target.value)}
                      placeholder={editingModel?.masked_api_key || 'sk-... (Ollama 本地可填 ollama)'}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </form>
                </div>

                {mType === 'embedding' ? (
                  <div>
                    <label htmlFor="model-modal-dims" className="mb-1 block font-medium text-[#4E5969]">
                      向量维度
                    </label>
                    <input
                      id="model-modal-dims"
                      name="model_dimensions"
                      type="number"
                      value={mDims}
                      onChange={(e) => setMDims(Number(e.target.value) || 1024)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="model-modal-ctx-len" className="mb-1 block font-medium text-[#4E5969]">
                      上下文窗口 (Tokens)
                    </label>
                    <input
                      id="model-modal-ctx-len"
                      name="model_context_length"
                      type="number"
                      value={mCtxLen}
                      onChange={(e) => setMCtxLen(Number(e.target.value) || 128000)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-xs"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-5 pb-1">
                  <div className="inline-flex items-center gap-2 text-xs text-[#1D2129]">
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
                    <div className="inline-flex items-center gap-2 text-xs text-[#1D2129]">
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
            </div>

            {modalProbeResult && (
              <div
                className={`mx-6 mb-2 flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] ${
                  modalProbeResult.ok
                    ? 'border-[#C5E6D8] bg-[#F6FBF9] text-[#0B7A56]'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {modalProbeResult.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">
                  {modalProbeResult.ok
                    ? `端点连通正常 · 响应延迟 ${modalProbeResult.latency_ms}ms，可放心保存`
                    : `探测失败：${modalProbeResult.error || '请检查地址或 API Key'}`}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2.5 border-t border-[#EAECEF] bg-[#FAFAFA] px-6 py-3.5">
              <button
                type="button"
                disabled={probingModal || !mBase.trim() || !mModelId.trim()}
                onClick={probeCurrentModalModel}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3] disabled:opacity-50"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                {probingModal ? '探测中...' : '保存前探测连通'}
              </button>
              <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveModel}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? '保存中...' : editingModel ? '保存修改' : '确认添加'}
              </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ==================== MULTI-MODEL SIDE-BY-SIDE ARENA MODAL ==================== */}
      {showArenaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
          <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#EAECEF] px-6 py-4">
              <div>
                <div className="flex items-center gap-2 text-base font-semibold text-[#1D2129]">
                  <Scale className="h-4 w-4 text-[#0D9468]" />
                  多模型并排实测对比台
                </div>
                <p className="mt-0.5 text-xs text-[#86909C]">
                  同时向 1～3 个对话模型发起并发提问，直观对比速度、Token 消耗、单次费用与企业制度问答质量
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭模型对比弹窗"
                onClick={() => setShowArenaModal(false)}
                className="rounded-lg p-1.5 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
              {/* Model Picker + Optional KB Context */}
              <div className="grid gap-4 md:grid-cols-12">
                <div className="md:col-span-8">
                  <div className="mb-1.5 font-medium text-[#4E5969]">选择参与对比的对话模型（最多 3 个）</div>
                  <div className="flex flex-wrap gap-2">
                    {models
                      .filter((m) => (m.model_type || 'chat') === 'chat')
                      .map((m) => {
                        const checked = arenaModelIds.includes(m.id)
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              if (checked) {
                                setArenaModelIds((prev) => prev.filter((id) => id !== m.id))
                              } else if (arenaModelIds.length < 3) {
                                setArenaModelIds((prev) => [...prev, m.id])
                              } else {
                                notify('最多同时对比 3 个模型')
                              }
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                              checked
                                ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                                : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:bg-[#F7F8FA]'
                            }`}
                          >
                            <span className={`h-2 w-2 rounded-full ${checked ? 'bg-[#0D9468]' : 'bg-[#D1D5DB]'}`} />
                            {m.name}
                          </button>
                        )
                      })}
                  </div>
                </div>
                <div className="md:col-span-4">
                  <label htmlFor="arena-kb-select" className="mb-1.5 block font-medium text-[#4E5969]">
                    叠加企业知识库实测（可选）
                  </label>
                  <select
                    id="arena-kb-select"
                    name="arena_kb_id"
                    value={arenaKbId}
                    onChange={(e) => setArenaKbId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                  >
                    <option value="">不挂载知识库（纯模型裸测）</option>
                    {arenaKbs.map((kb) => (
                      <option key={kb.id} value={kb.id}>
                        {kb.name}（{kb.doc_count} 篇）
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Prompt Input + Quick SMB Presets */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[#4E5969]">实测业务问题</span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: '差旅制度问答', text: '请用 3 条要点简明总结：北京一线城市出差住宿上限、日常餐补标准与超标审批流程。' },
                      { label: '周报风险提炼', text: '请帮我把“本周完成了华东 3 家客户签约，但财务对账延迟 2 天，需要研发下周补齐发票导出功能”整理成高管周报。' },
                      { label: '合同违约审查', text: '如果供应商延迟交付超过 15 天且违约金仅约定为合同总额的 1%，请指出对采购方的 3 个核心风险及修改建议。' },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setArenaPrompt(preset.text)}
                        className="rounded-md border border-[#E5E7EB] bg-[#F8F9FA] px-2 py-0.5 text-[11px] text-[#4E5969] hover:border-[#0D9468]/50 hover:text-[#0B7A56]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="arena-prompt-input"
                  name="arena_prompt"
                  rows={2}
                  value={arenaPrompt}
                  onChange={(e) => setArenaPrompt(e.target.value)}
                  placeholder="输入想让多个模型同时作答的问题..."
                  className="w-full rounded-xl border border-[#E5E7EB] p-3 text-xs text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#86909C]">
                    所有回答均自动经过企业 DLP 脱敏引擎与单次费用核算（按模型配置单价 × 7.2 汇率）
                  </span>
                  <button
                    type="button"
                    disabled={arenaBusy || arenaModelIds.length === 0 || !arenaPrompt.trim()}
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
                        notify('对比实测失败：' + (e?.message || '未知错误'))
                      } finally {
                        setArenaBusy(false)
                      }
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    {arenaBusy ? '并发实测中...' : `开始并发实测（${arenaModelIds.length} 个模型）`}
                  </button>
                </div>
              </div>

              {/* Side-by-Side Comparison Cards */}
              {arenaData && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {arenaData.rag_citations && arenaData.rag_citations.length > 0 ? (
                      <div className="flex-1 rounded-lg border border-[#C5E6D8] bg-[#EEF7F3]/60 px-3 py-2 text-[11px] text-[#0B7A56]">
                        已为所有模型注入相同企业知识库参考片段（命中：{Array.from(new Set(arenaData.rag_citations)).join('、')}）
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#86909C]">
                        已完成 {arenaData.results.length} 个模型同题并发横评
                      </div>
                    )}
                    <button
                      type="button"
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
                        notify('多模型同题选型评估报告（Markdown）已导出')
                      }}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      导出评估报告 (.md)
                    </button>
                  </div>
                  <div className={`grid gap-4 ${arenaData.results.length === 1 ? 'grid-cols-1' : arenaData.results.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
                    {arenaData.results.map((r) => (
                      <div key={r.id} className="flex flex-col rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] pb-2.5">
                          <div>
                            <div className="text-sm font-semibold text-[#1D2129]">{r.name}</div>
                            <div className="font-mono text-[10px] text-[#86909C]">{r.model_id}</div>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {r.ok && arenaData.results.length > 1 && r.id === arenaData.fastest_model_id && (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                ⚡ 最快
                              </span>
                            )}
                            {r.ok && arenaData.results.length > 1 && r.id === arenaData.cheapest_model_id && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                💰 最省
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="my-2.5 grid grid-cols-3 gap-2 rounded-lg border border-[#EAECEF] bg-white p-2 text-center">
                          <div>
                            <div className="text-[10px] text-[#86909C]">总耗时</div>
                            <div className="font-mono text-xs font-semibold text-[#1D2129]">{r.latency_ms} ms</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#86909C]">Token 消耗</div>
                            <div className="font-mono text-xs font-semibold text-[#1D2129]">{r.total_tokens || '-'}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#86909C]">预估消耗积分</div>
                            <div className="font-mono text-xs font-semibold text-[#0B7A56]">
                              {formatCredits(resolveArenaCredits(r), { withUnit: true })}
                            </div>
                          </div>
                        </div>

                        <div className="flex-1 overflow-auto rounded-lg border border-[#EAECEF] bg-white p-3 text-xs leading-relaxed text-[#1D2129]">
                          {r.ok ? (
                            <RichMarkdown content={r.answer || '（模型未返回正文）'} />
                          ) : (
                            <div className="text-rose-600">调用失败：{r.error}</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
