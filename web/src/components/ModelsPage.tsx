import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Cpu,
  Edit3,
  Eye,
  Plus,
  Save,
  Shield,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import { DepartmentItem, ModelItem, UserItem, apiJSON } from '../lib/api'
import PolicyManagerPanel from './PolicyManagerPanel'

interface Props {
  models: ModelItem[]
  departments: DepartmentItem[]
  onReloadGlobal: () => void
}

type ModelCategory = 'all' | 'chat' | 'embedding' | 'rerank' | 'vlm'

const MODEL_TYPE_META: Record<string, { label: string; badge: string }> = {
  chat: { label: '对话 LLM', badge: 'bg-[#EDF2FE] text-[#165DFF]' },
  embedding: { label: '向量 Embedding', badge: 'bg-emerald-50 text-emerald-700' },
  rerank: { label: '重排 Rerank', badge: 'bg-violet-50 text-violet-700' },
  vlm: { label: '视觉 VLM', badge: 'bg-amber-50 text-amber-700' },
}

export default function ModelsPage({ models, departments, onReloadGlobal }: Props) {
  const [tab, setTab] = useState<'list' | 'policies' | 'member'>('list')
  const [catFilter, setCatFilter] = useState<ModelCategory>('all')
  const [users, setUsers] = useState<UserItem[]>([])
  const [secSettings, setSecSettings] = useState<any>({})
  const [testResult, setTestResult] = useState<Record<string, string>>({})
  const [toast, setToast] = useState('')

  // Sort mode (WorkBuddy 调整排序)
  const [sortMode, setSortMode] = useState(false)
  const [sortedModels, setSortedModels] = useState<ModelItem[]>([])

  // Create / Edit Modal
  const [showModal, setShowModal] = useState(false)
  const [editingModel, setEditingModel] = useState<ModelItem | null>(null)
  const [mName, setMName] = useState('')
  const [mType, setMType] = useState<'chat' | 'embedding' | 'rerank' | 'vlm'>('chat')
  const [mBase, setMBase] = useState('https://api.ephone.ai/v1')
  const [mModelId, setMModelId] = useState('')
  const [mKey, setMKey] = useState('')
  const [mDesc, setMDesc] = useState('')
  const [mDims, setMDims] = useState(1024)
  const [mInPrice, setMInPrice] = useState('0.14')
  const [mOutPrice, setMOutPrice] = useState('0.28')
  const [mCtxLen, setMCtxLen] = useState(128000)
  const [mOutLen, setMOutLen] = useState(8192)
  const [mVision, setMVision] = useState(false)
  const [mThinking, setMThinking] = useState(true)
  const [mIsDefault, setMIsDefault] = useState(false)
  const [mDepts, setMDepts] = useState<string[]>(['dept-root'])

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function loadExtras() {
    const [u, sec] = await Promise.all([
      apiJSON<{ items: UserItem[] }>('/api/v1/users'),
      apiJSON<any>('/api/v1/security/settings'),
    ])
    setUsers(u.items || [])
    setSecSettings(sec || {})
  }

  useEffect(() => {
    loadExtras().catch(() => {})
  }, [])

  useEffect(() => {
    setSortedModels([...models])
  }, [models])

  function openCreate() {
    setEditingModel(null)
    setMName('')
    setMType(catFilter === 'all' ? 'chat' : catFilter)
    setMBase('https://api.ephone.ai/v1')
    setMModelId('')
    setMKey('')
    setMDesc('')
    setMDims(1024)
    setMInPrice('0.14')
    setMOutPrice('0.28')
    setMCtxLen(128000)
    setMOutLen(8192)
    setMVision(false)
    setMThinking(true)
    setMIsDefault(false)
    setMDepts(['dept-root'])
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
    setMInPrice(String(m.input_price_per_1m ?? 0.28))
    setMOutPrice(String(m.output_price_per_1m ?? 0.42))
    setMCtxLen(m.capabilities?.max_context_tokens || 128000)
    setMOutLen(m.capabilities?.max_output_tokens || 8192)
    setMVision(!!m.capabilities?.supports_vision)
    setMThinking(!!m.capabilities?.supports_thinking)
    setMIsDefault(m.is_default)
    setMDepts(m.allowed_dept_ids?.length ? m.allowed_dept_ids : ['dept-root'])
    setShowModal(true)
  }

  async function saveModel() {
    if (!mName.trim() || !mBase.trim() || !mModelId.trim()) return
    const payload = {
      name: mName.trim(),
      model_type: mType,
      base_url: mBase.trim(),
      model_id: mModelId.trim(),
      api_key: mKey.trim(),
      description: mDesc.trim(),
      dimensions: mDims,
      is_default: mIsDefault,
      input_price_per_1m: parseFloat(mInPrice) || 0.28,
      output_price_per_1m: parseFloat(mOutPrice) || 0.42,
      allowed_dept_ids: mDepts,
      capabilities: {
        supports_vision: mVision,
        supports_thinking: mThinking,
        max_context_tokens: mCtxLen,
        max_output_tokens: mOutLen,
      },
    }
    if (editingModel) {
      await apiJSON(`/api/v1/models/${editingModel.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      })
      notify('模型配置已更新')
    } else {
      await apiJSON('/api/v1/models', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      notify('新模型已加密入库')
    }
    setShowModal(false)
    onReloadGlobal()
  }

  async function toggleModelEnabled(m: ModelItem) {
    await apiJSON(`/api/v1/models/${m.id}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: !m.enabled }),
    })
    onReloadGlobal()
  }

  async function deleteModel(m: ModelItem) {
    await apiJSON(`/api/v1/models/${m.id}`, { method: 'DELETE' })
    notify(`已删除模型 ${m.name}`)
    onReloadGlobal()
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

  function moveModel(idx: number, dir: -1 | 1 | 'top') {
    const arr = [...sortedModels]
    if (dir === 'top') {
      const [item] = arr.splice(idx, 1)
      arr.unshift(item)
    } else {
      const target = idx + dir
      if (target < 0 || target >= arr.length) return
      ;[arr[idx], arr[target]] = [arr[target], arr[idx]]
    }
    setSortedModels(arr)
  }

  async function saveSortOrder() {
    await apiJSON('/api/v1/models/reorder', {
      method: 'PUT',
      body: JSON.stringify({ ordered_ids: sortedModels.map((m) => m.id) }),
    })
    setSortMode(false)
    notify('模型展示顺序已保存（排序第一位即默认推荐模型）')
    onReloadGlobal()
  }

  async function saveMemberPolicy(patch: Record<string, any>) {
    const updated = await apiJSON<any>('/api/v1/security/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    })
    setSecSettings(updated)
    notify('模型管控策略已保存并全局生效')
  }

  function deptName(id: string) {
    return departments.find((d) => d.id === id)?.name || id
  }

  const displayList = (sortMode ? sortedModels : models).filter(
    (m) => catFilter === 'all' || (m.model_type || 'chat') === catFilter,
  )

  return (
    <div className="mx-auto max-w-[1380px] space-y-5 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#1D2129]">模型管理中心（4 类模型 · BYOK · 下发策略）</h1>
          <p className="mt-0.5 text-xs text-[#86909C]">
            融合 WeKnora 四类模型独立架构（对话 LLM / 向量 Embedding / 重排 Rerank / 视觉 VLM）与 WorkBuddy 企业可见范围、排序及限定/屏蔽策略。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          {tab === 'list' && !sortMode && (
            <>
              <button
                onClick={() => {
                  setCatFilter('all')
                  setSortMode(true)
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                调整排序
              </button>
              <button
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#165DFF] px-4 py-2 text-xs font-medium text-white shadow-xs hover:bg-[#0E42D2]"
              >
                <Plus className="h-3.5 w-3.5" />
                新增自定义模型
              </button>
            </>
          )}
          {sortMode && (
            <>
              <button
                onClick={() => {
                  setSortMode(false)
                  setSortedModels([...models])
                }}
                className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#4E5969]"
              >
                取消排序
              </button>
              <button
                onClick={saveSortOrder}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#165DFF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0E42D2]"
              >
                <Save className="h-3.5 w-3.5" />
                保存排序
              </button>
            </>
          )}
        </div>
      </div>

      {/* WorkBuddy 3 Top Tabs */}
      <div className="flex items-center gap-6 border-b border-[#E5E7EB]">
        {[
          { id: 'list', label: `模型列表 (${models.length})` },
          { id: 'policies', label: '模型策略与权限查询' },
          { id: 'member', label: '成员自定义模型与默认策略' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`border-b-2 pb-2.5 text-xs font-medium transition ${
              tab === t.id
                ? 'border-[#165DFF] text-[#165DFF]'
                : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: 4-CATEGORY MODEL LIST */}
      {tab === 'list' && (
        <div className="space-y-4">
          {/* Category pills */}
          {!sortMode && (
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'all', label: `全部模型 (${models.length})` },
                { id: 'chat', label: `对话模型 LLM (${models.filter((m) => (m.model_type || 'chat') === 'chat').length})` },
                { id: 'embedding', label: `向量模型 Embedding (${models.filter((m) => m.model_type === 'embedding').length})` },
                { id: 'rerank', label: `重排模型 Rerank (${models.filter((m) => m.model_type === 'rerank').length})` },
                { id: 'vlm', label: `视觉模型 VLM (${models.filter((m) => m.model_type === 'vlm').length})` },
              ].map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCatFilter(c.id as any)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    catFilter === c.id
                      ? 'bg-[#165DFF] text-white'
                      : 'border border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#165DFF]/50'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}

          {/* Model Cards / Table */}
          <div className="grid gap-4 md:grid-cols-2">
            {displayList.map((m, idx) => {
              const meta = MODEL_TYPE_META[m.model_type || 'chat'] || MODEL_TYPE_META.chat
              return (
                <div
                  key={m.id}
                  className={`flex flex-col justify-between space-y-3 rounded-xl border bg-white p-5 transition ${
                    m.enabled ? 'border-[#E5E7EB]' : 'border-dashed border-[#D1D5DB] opacity-70'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EDF2FE] text-[#165DFF]">
                          <Cpu className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-[#1D2129]">{m.name}</span>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${meta.badge}`}>
                              {meta.label}
                            </span>
                            {m.is_default && (
                              <span className="rounded bg-[#165DFF] px-1.5 py-0.5 text-[10px] font-medium text-white">
                                默认
                              </span>
                            )}
                            <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] text-[#4E5969]">
                              {m.source === 'builtin' ? '内置' : '自定义'}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#86909C]">{m.model_id}</div>
                        </div>
                      </div>

                      {sortMode ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            onClick={() => moveModel(idx, 'top')}
                            className="rounded border border-[#E5E7EB] px-2 py-1 text-[10px] text-[#165DFF] hover:bg-[#EDF2FE]"
                          >
                            置顶
                          </button>
                          <button
                            onClick={() => moveModel(idx, -1)}
                            className="rounded border border-[#E5E7EB] p-1 text-[#4E5969] hover:bg-[#F7F8FA]"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => moveModel(idx, 1)}
                            className="rounded border border-[#E5E7EB] p-1 text-[#4E5969] hover:bg-[#F7F8FA]"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            onClick={() => testModel(m.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
                          >
                            <Zap className="h-3 w-3 text-amber-500" />
                            测试
                          </button>
                          <button
                            onClick={() => openEdit(m)}
                            className="rounded-lg border border-[#E5E7EB] p-1.5 text-[#4E5969] hover:border-[#165DFF] hover:text-[#165DFF]"
                            title="编辑模型"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {m.source !== 'builtin' && (
                            <button
                              onClick={() => deleteModel(m)}
                              className="rounded-lg border border-[#E5E7EB] p-1.5 text-rose-500 hover:bg-rose-50"
                              title="删除模型"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {m.description && <p className="text-xs text-[#4E5969]">{m.description}</p>}

                    {/* Capabilities + Pricing */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      {m.model_type === 'embedding' ? (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-emerald-700">
                          维度: {m.dimensions || 1024}d
                        </span>
                      ) : m.model_type === 'rerank' ? (
                        <span className="rounded bg-violet-50 px-2 py-0.5 text-violet-700">Cross-Encoder 精排</span>
                      ) : (
                        <>
                          {m.capabilities?.supports_thinking && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-[#EDF2FE] px-2 py-0.5 text-[#165DFF]">
                              <Sparkles className="h-2.5 w-2.5" />
                              深度思考
                            </span>
                          )}
                          {m.capabilities?.supports_vision && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-2 py-0.5 text-amber-700">
                              <Eye className="h-2.5 w-2.5" />
                              图片理解
                            </span>
                          )}
                          <span className="rounded bg-[#F7F8FA] px-2 py-0.5 font-mono text-[#4E5969]">
                            上下文 {Math.round((m.capabilities?.max_context_tokens || 128000) / 1000)}K
                          </span>
                          <span className="rounded bg-[#F7F8FA] px-2 py-0.5 font-mono text-[#165DFF]">
                            ${(m.input_price_per_1m ?? 0.28).toFixed(2)} / ${(m.output_price_per_1m ?? 0.42).toFixed(2)} per 1M
                          </span>
                        </>
                      )}
                      <span className="rounded bg-[#F7F8FA] px-2 py-0.5 text-[#4E5969]">
                        可见：{m.allowed_dept_ids.map(deptName).join(', ')}
                      </span>
                    </div>

                    <div className="rounded-lg bg-[#F7F8FA] px-3 py-1.5 font-mono text-[11px] text-[#4E5969]">
                      <span className="block truncate">{m.base_url}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#F2F3F5] pt-2.5 text-[11px]">
                    <span className={m.has_api_key ? 'font-medium text-emerald-700' : 'text-amber-600'}>
                      {m.has_api_key
                        ? `Key 已加密托管 (${m.masked_api_key})`
                        : m.model_type === 'embedding'
                          ? '未填专属 Key（自动复用默认对话通道）'
                          : '未配置 Key'}
                    </span>
                    <div className="flex items-center gap-3">
                      {testResult[m.id] && <span className="font-medium text-[#165DFF]">{testResult[m.id]}</span>}
                      <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#1D2129]">
                        <input
                          type="checkbox"
                          checked={m.enabled}
                          onChange={() => toggleModelEnabled(m)}
                          className="accent-[#165DFF]"
                        />
                        {m.enabled ? '已启用' : '已停用'}
                      </label>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* TAB 2: MODEL POLICIES & PERMISSION LOOKUP */}
      {tab === 'policies' && (
        <PolicyManagerPanel
          resourceType="model"
          resourceLabel="模型"
          resources={models.map((m) => ({ id: m.id, name: `${m.name} (${m.model_id})` }))}
          departments={departments}
          users={users}
        />
      )}

      {/* TAB 3: MEMBER CUSTOM MODEL POLICY & DEFAULT BUILTIN STATE */}
      {tab === 'member' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Shield className="h-4 w-4 text-[#165DFF]" />
              成员自定义模型策略
            </div>
            <p className="text-xs leading-relaxed text-[#4E5969]">
              控制企业员工是否允许在客户端自行添加个人 API Key 模型。中小企业推荐设为「禁止所有用户」或「仅研发部限定」，防止私填个人 Key 绕过审计。
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                { id: 'allow_all', label: '允许所有用户' },
                { id: 'restrict', label: '限定策略（白名单部门）' },
                { id: 'block', label: '屏蔽策略（黑名单部门）' },
                { id: 'deny_all', label: '禁止所有用户（推荐）' },
              ].map((opt) => {
                const cur = secSettings.member_custom_model_policy?.mode || 'deny_all'
                return (
                  <button
                    key={opt.id}
                    onClick={() =>
                      saveMemberPolicy({
                        member_custom_model_policy: {
                          ...(secSettings.member_custom_model_policy || {}),
                          mode: opt.id,
                        },
                      })
                    }
                    className={`rounded-lg border px-3 py-2 text-left font-medium transition ${
                      cur === opt.id
                        ? 'border-[#165DFF] bg-[#EDF2FE] text-[#165DFF]'
                        : 'border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
              <Cpu className="h-4 w-4 text-[#165DFF]" />
              新增内置模型默认状态（先审后用）
            </div>
            <p className="text-xs leading-relaxed text-[#4E5969]">
              当平台后续升级新增官方内置模型时，决定是否自动对全员启用；开启「默认关闭」则必须由超级管理员审核后手动启用。
            </p>
            <div className="flex gap-2 text-xs">
              {[
                { val: true, label: '默认启用（开箱即用）' },
                { val: false, label: '默认关闭（先审后用）' },
              ].map((opt) => (
                <button
                  key={String(opt.val)}
                  onClick={() => saveMemberPolicy({ new_builtin_model_default_enabled: opt.val })}
                  className={`rounded-lg border px-4 py-2 font-medium transition ${
                    (secSettings.new_builtin_model_default_enabled ?? true) === opt.val
                      ? 'border-[#165DFF] bg-[#EDF2FE] text-[#165DFF]'
                      : 'border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT MODEL MODAL */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-2xl rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">
                {editingModel ? `编辑模型 · ${editingModel.name}` : '新增自定义企业模型'}
              </h3>
              <button onClick={() => setShowModal(false)} className="text-[#86909C]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[75vh] space-y-3.5 overflow-y-auto p-5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">模型显示名称</label>
                  <input
                    value={mName}
                    onChange={(e) => setMName(e.target.value)}
                    placeholder="例如：DeepSeek-V4 / BGE-M3"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">模型角色分类</label>
                  <select
                    value={mType}
                    onChange={(e) => setMType(e.target.value as any)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[#1D2129]"
                  >
                    <option value="chat">对话模型 (Chat LLM)</option>
                    <option value="embedding">向量模型 (Embedding)</option>
                    <option value="rerank">重排模型 (Rerank)</option>
                    <option value="vlm">视觉多模态模型 (VLM)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">模型部署 Base URL</label>
                  <input
                    value={mBase}
                    onChange={(e) => setMBase(e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">Model ID（厂商标识）</label>
                  <input
                    value={mModelId}
                    onChange={(e) => setMModelId(e.target.value)}
                    placeholder="deepseek-v4-flash-0731 / BAAI/bge-m3"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">
                    API Key（AES-256-GCM 加密托管）
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={mKey}
                    onChange={(e) => setMKey(e.target.value)}
                    placeholder={editingModel ? '留空保持原加密密钥' : 'sk-...'}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">用途说明</label>
                  <input
                    value={mDesc}
                    onChange={(e) => setMDesc(e.target.value)}
                    placeholder="例如：研发部专用代码审查模型"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                  />
                </div>
              </div>

              {mType === 'embedding' ? (
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">向量维度 (Dimensions)</label>
                  <input
                    type="number"
                    value={mDims}
                    onChange={(e) => setMDims(Number(e.target.value) || 1024)}
                    className="h-9 w-40 rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-3">
                  <div>
                    <label className="mb-1 block font-medium text-[#1D2129]">输入单价 ($/1M)</label>
                    <input
                      value={mInPrice}
                      onChange={(e) => setMInPrice(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-[#1D2129]">输出单价 ($/1M)</label>
                    <input
                      value={mOutPrice}
                      onChange={(e) => setMOutPrice(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-[#1D2129]">最大上下文</label>
                    <input
                      type="number"
                      value={mCtxLen}
                      onChange={(e) => setMCtxLen(Number(e.target.value) || 128000)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-[#1D2129]">最大输出</label>
                    <input
                      type="number"
                      value={mOutLen}
                      onChange={(e) => setMOutLen(Number(e.target.value) || 8192)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1.5 block font-medium text-[#1D2129]">部门可见范围</label>
                <div className="flex flex-wrap gap-2">
                  {departments.map((d) => {
                    const checked = mDepts.includes(d.id)
                    return (
                      <label
                        key={d.id}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                          checked ? 'border-[#165DFF] bg-[#EDF2FE] text-[#165DFF]' : 'border-[#E5E7EB] text-[#4E5969]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setMDepts(checked ? mDepts.filter((x) => x !== d.id) : [...mDepts, d.id])
                          }
                          className="accent-[#165DFF]"
                        />
                        {d.name}
                      </label>
                    )
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <label className="inline-flex items-center gap-1.5 font-medium text-[#1D2129]">
                  <input type="checkbox" checked={mIsDefault} onChange={(e) => setMIsDefault(e.target.checked)} className="accent-[#165DFF]" />
                  设为同类型默认模型
                </label>
                {mType === 'chat' && (
                  <>
                    <label className="inline-flex items-center gap-1.5 font-medium text-[#1D2129]">
                      <input type="checkbox" checked={mThinking} onChange={(e) => setMThinking(e.target.checked)} className="accent-[#165DFF]" />
                      支持深度思考
                    </label>
                    <label className="inline-flex items-center gap-1.5 font-medium text-[#1D2129]">
                      <input type="checkbox" checked={mVision} onChange={(e) => setMVision(e.target.checked)} className="accent-[#165DFF]" />
                      支持图片理解
                    </label>
                  </>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button onClick={() => setShowModal(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]">
                取消
              </button>
              <button onClick={saveModel} className="rounded-lg bg-[#165DFF] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0E42D2]">
                保存模型配置
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
