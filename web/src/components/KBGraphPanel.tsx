import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Copy,
  Download,
  GitBranch,
  Layers,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { GraphPathEdgeItem, KGEntityItem, KGRelationItem, apiJSON } from '../lib/api'

interface Props {
  kbId: string
  onNotify: (msg: string) => void
}

const TYPE_STYLE: Record<string, { label: string; color: string; badge: string }> = {
  document: { label: '源文档', color: '#0369A1', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  section: { label: '章节', color: '#4F46E5', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  person: { label: '人物/角色', color: '#E11D48', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  organization: { label: '组织', color: '#0284C7', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  department: { label: '部门', color: '#0D9488', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
  location: { label: '地点/城市', color: '#EA580C', badge: 'bg-orange-50 text-orange-700 border-orange-200' },
  product: { label: '产品/服务', color: '#9333EA', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
  policy: { label: '制度政策', color: '#0B7A56', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rule: { label: '规则条款', color: '#7C3AED', badge: 'bg-violet-50 text-violet-700 border-violet-200' },
  quota: { label: '额度标准', color: '#D97706', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  process: { label: '审批流程', color: '#DC2626', badge: 'bg-red-50 text-red-700 border-red-200' },
  system: { label: '系统工具', color: '#0891B2', badge: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
  concept: { label: '核心概念', color: '#475569', badge: 'bg-slate-100 text-slate-700 border-slate-200' },
  faq: { label: 'FAQ', color: '#06B6D4', badge: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
}

interface NodePos {
  id: string
  name: string
  entity_type: string
  x: number
  y: number
  degree: number
}

function computeForceLayout(entities: KGEntityItem[], relations: KGRelationItem[]): NodePos[] {
  const limited = entities.slice(0, 60)
  const W = 820
  const H = 480
  const cx = W / 2
  const cy = H / 2
  const nodes: NodePos[] = limited.map((e, i) => {
    const angle = (2 * Math.PI * i) / Math.max(1, limited.length)
    const radius = Math.min(W, H) * (0.22 + 0.16 * (i % 3))
    return {
      id: e.id,
      name: e.name,
      entity_type: e.entity_type,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      degree: e.degree || 1,
    }
  })

  const byName = new Map<string, number>()
  nodes.forEach((n, idx) => byName.set(n.name.toLowerCase(), idx))
  const edges: Array<[number, number]> = []
  for (const r of relations) {
    const a = byName.get(r.source_entity.toLowerCase())
    const b = byName.get(r.target_entity.toLowerCase())
    if (a !== undefined && b !== undefined && a !== b) edges.push([a, b])
  }

  // Lightweight 55-iteration force-directed relaxation with generous label breathing room
  for (let iter = 0; iter < 55; iter++) {
    const fx = new Array(nodes.length).fill(0)
    const fy = new Array(nodes.length).fill(0)
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x
        const dy = nodes[i].y - nodes[j].y
        const dist2 = Math.max(600, dx * dx + dy * dy)
        const dist = Math.sqrt(dist2)
        const rep = 8200 / dist2
        fx[i] += (dx / dist) * rep
        fy[i] += (dy / dist) * rep
        fx[j] -= (dx / dist) * rep
        fy[j] -= (dy / dist) * rep
      }
      // gentle gravity to center
      fx[i] += (cx - nodes[i].x) * 0.012
      fy[i] += (cy - nodes[i].y) * 0.012
    }
    for (const [a, b] of edges) {
      const dx = nodes[b].x - nodes[a].x
      const dy = nodes[b].y - nodes[a].y
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy))
      const ideal = 152
      const pull = (dist - ideal) * 0.045
      fx[a] += (dx / dist) * pull
      fy[a] += (dy / dist) * pull
      fx[b] -= (dx / dist) * pull
      fy[b] -= (dy / dist) * pull
    }
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].x = Math.max(64, Math.min(W - 64, nodes[i].x + Math.max(-18, Math.min(18, fx[i]))))
      nodes[i].y = Math.max(48, Math.min(H - 48, nodes[i].y + Math.max(-18, Math.min(18, fy[i]))))
    }
  }
  return nodes
}

export default function KBGraphPanel({ kbId, onNotify }: Props) {
  const [entities, setEntities] = useState<KGEntityItem[]>([])
  const [relations, setRelations] = useState<KGRelationItem[]>([])
  const [extractMode, setExtractMode] = useState<'llm' | 'rule' | 'lightrag'>('llm')
  const [customInst, setCustomInst] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [viewMode, setViewMode] = useState<'canvas' | 'list' | 'query' | 'lightrag'>('canvas')
  const [selectedEntity, setSelectedEntity] = useState('')
  const [filterType, setFilterType] = useState('')
  const [keyword, setKeyword] = useState('')
  const [zoom, setZoom] = useState(1)
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({})
  const draggingRef = useRef<string | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)

  // Manual add modal states
  const [showAddEnt, setShowAddEnt] = useState(false)
  const [newEnt, setNewEnt] = useState({ name: '', entity_type: 'concept', description: '', aliases: '' })
  const [showAddRel, setShowAddRel] = useState(false)
  const [newRel, setNewRel] = useState({ source_entity: '', relation: '', target_entity: '', evidence: '' })

  // 多跳关联推理 Playground state
  const [graphQuery, setGraphQuery] = useState('北京出差报销审批流程和住宿上限')
  const [maxHops, setMaxHops] = useState(2)
  const [querying, setQuerying] = useState(false)
  const [queryRes, setQueryRes] = useState<{
    engine_used: string
    latency_ms: number
    summary_text: string
    paths: GraphPathEdgeItem[]
    seed_entities: KGEntityItem[]
    linked_chunks: Array<{ title: string; heading_path: string; content: string }>
  } | null>(null)

  // External HKUDS/LightRAG settings
  const [lrCfg, setLrCfg] = useState({
    default_mode: 'llm',
    graphrag_auto_fuse: true,
    max_hops: 2,
    lightrag_enabled: false,
    lightrag_base_url: 'http://lightrag:9621',
    lightrag_api_key: '',
    has_lightrag_key: false,
    lightrag_query_mode: 'hybrid',
  })
  const [lrTestMsg, setLrTestMsg] = useState('')

  async function loadGraph() {
    const res = await apiJSON<{ entities: KGEntityItem[]; relations: KGRelationItem[] }>(
      `/api/v1/knowledge-bases/${kbId}/graph`,
    )
    setEntities(res.entities || [])
    setRelations(res.relations || [])
    setDragPositions({})
  }

  async function loadGraphPlugins() {
    try {
      const res = await apiJSON<any>('/api/v1/graph/plugins')
      setLrCfg((prev) => ({ ...prev, ...res, lightrag_api_key: '' }))
    } catch {}
  }

  useEffect(() => {
    loadGraph().catch(() => {})
    loadGraphPlugins().catch(() => {})
  }, [kbId])

  async function extractGraph() {
    setExtracting(true)
    try {
      const res = await apiJSON<{
        mode_used: string
        entities_count: number
        relations_count: number
        duration_ms: number
        note?: string
      }>(`/api/v1/knowledge-bases/${kbId}/graph/extract`, {
        method: 'POST',
        body: JSON.stringify({ mode: extractMode, custom_instructions: customInst }),
      })
      onNotify(
        `图谱构建完成 [${res.mode_used}]：${res.entities_count} 个实体 · ${res.relations_count} 条关系（${res.duration_ms}ms）` +
          (res.note ? ` · ${res.note}` : ''),
      )
      await loadGraph()
    } catch (e: any) {
      onNotify(`图谱抽取失败：${e?.message || e}`)
    } finally {
      setExtracting(false)
    }
  }

  async function runGraphQuery() {
    if (!graphQuery.trim()) return
    setQuerying(true)
    try {
      const res = await apiJSON<any>(`/api/v1/knowledge-bases/${kbId}/graph/query`, {
        method: 'POST',
        body: JSON.stringify({ query: graphQuery, max_hops: maxHops }),
      })
      setQueryRes(res)
    } finally {
      setQuerying(false)
    }
  }

  async function handleAddEntity() {
    if (!newEnt.name.trim()) return
    await apiJSON(`/api/v1/knowledge-bases/${kbId}/graph/entities`, {
      method: 'POST',
      body: JSON.stringify({
        name: newEnt.name,
        entity_type: newEnt.entity_type,
        description: newEnt.description,
        aliases: newEnt.aliases
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    })
    setShowAddEnt(false)
    setNewEnt({ name: '', entity_type: 'concept', description: '', aliases: '' })
    onNotify('已手动添加图谱实体')
    loadGraph()
  }

  async function handleAddRelation() {
    if (!newRel.source_entity.trim() || !newRel.relation.trim() || !newRel.target_entity.trim()) return
    await apiJSON(`/api/v1/knowledge-bases/${kbId}/graph/relations`, {
      method: 'POST',
      body: JSON.stringify(newRel),
    })
    setShowAddRel(false)
    setNewRel({ source_entity: '', relation: '', target_entity: '', evidence: '' })
    onNotify('已手动添加三元组关系')
    loadGraph()
  }

  async function handleDeleteEntity(id: string) {
    await apiJSON(`/api/v1/knowledge-bases/${kbId}/graph/entities/${id}`, { method: 'DELETE' })
    setSelectedEntity('')
    onNotify('已删除实体及关联边')
    loadGraph()
  }

  async function handleDeleteRelation(id: string) {
    await apiJSON(`/api/v1/knowledge-bases/${kbId}/graph/relations/${id}`, { method: 'DELETE' })
    onNotify('已删除三元组关系')
    loadGraph()
  }

  async function saveLightRAG() {
    await apiJSON('/api/v1/graph/plugins', { method: 'PUT', body: JSON.stringify(lrCfg) })
    onNotify('知识图谱与 LightRAG 插件配置已保存')
    loadGraphPlugins()
  }

  async function testLightRAG() {
    setLrTestMsg('探测中...')
    const res = await apiJSON<{ ok: boolean; latency_ms?: number; error?: string }>('/api/v1/graph/lightrag/test', {
      method: 'POST',
      body: JSON.stringify({ base_url: lrCfg.lightrag_base_url, api_key: lrCfg.lightrag_api_key }),
    })
    setLrTestMsg(res.ok ? `连接成功 (${res.latency_ms}ms)` : `连接失败：${res.error}`)
  }

  function exportGraphMermaid() {
    const idMap = new Map<string, string>()
    const safeLabel = (s: string) => s.replace(/"/g, "'").replace(/\n/g, ' ')
    const lines = ['flowchart LR']
    const visibleNames = new Set(filteredEntities.map((e) => e.name.toLowerCase()))
    filteredEntities.slice(0, 60).forEach((e, idx) => {
      const nid = `N${idx + 1}`
      idMap.set(e.name.toLowerCase(), nid)
      lines.push(`  ${nid}["${safeLabel(e.name)}"]`)
    })
    for (const r of relations) {
      if (!visibleNames.has(r.source_entity.toLowerCase()) || !visibleNames.has(r.target_entity.toLowerCase())) {
        continue
      }
      const s = idMap.get(r.source_entity.toLowerCase())
      const t = idMap.get(r.target_entity.toLowerCase())
      if (s && t) {
        lines.push(`  ${s} -->|"${safeLabel(r.relation)}"| ${t}`)
      }
    }
    navigator.clipboard?.writeText(lines.join('\n'))
    onNotify(`已复制 Mermaid 图谱代码（${idMap.size} 个实体）`)
  }

  function exportGraphJSON() {
    const payload = {
      kb_id: kbId,
      exported_at: new Date().toISOString(),
      filter_type: filterType || 'all',
      keyword: keyword.trim(),
      entities: filteredEntities,
      relations: filteredRelations,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-kg-${kbId}.json`
    a.click()
    URL.revokeObjectURL(url)
    onNotify(`已导出图谱 JSON（${filteredEntities.length} 实体 · ${filteredRelations.length} 关系）`)
  }

  const filteredEntities = useMemo(
    () =>
      entities.filter((e) => {
        if (filterType && e.entity_type !== filterType) return false
        if (keyword.trim() && !e.name.toLowerCase().includes(keyword.toLowerCase())) return false
        return true
      }),
    [entities, filterType, keyword],
  )

  const filteredRelations = useMemo(
    () =>
      relations.filter((r) => {
        if (selectedEntity && r.source_entity !== selectedEntity && r.target_entity !== selectedEntity) return false
        if (
          keyword.trim() &&
          !r.source_entity.toLowerCase().includes(keyword.toLowerCase()) &&
          !r.target_entity.toLowerCase().includes(keyword.toLowerCase()) &&
          !r.relation.toLowerCase().includes(keyword.toLowerCase())
        ) {
          return false
        }
        return true
      }),
    [relations, selectedEntity, keyword],
  )

  const layoutNodes = useMemo(
    () => computeForceLayout(filteredEntities, relations),
    [filteredEntities, relations],
  )

  const nodePosMap = useMemo(() => {
    const m = new Map<string, NodePos>()
    for (const n of layoutNodes) {
      const custom = dragPositions[n.id]
      m.set(n.name.toLowerCase(), custom ? { ...n, x: custom.x, y: custom.y } : n)
    }
    return m
  }, [layoutNodes, dragPositions])

  const selectedEntityObj = useMemo(
    () => entities.find((e) => e.name === selectedEntity) || null,
    [entities, selectedEntity],
  )

  function handleSvgPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!draggingRef.current || !svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * 820
    const y = ((e.clientY - rect.top) / rect.height) * 480
    setDragPositions((prev) => ({
      ...prev,
      [draggingRef.current!]: {
        x: Math.max(40, Math.min(780, x)),
        y: Math.max(30, Math.min(450, y)),
      },
    }))
  }

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
              <Network className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-[#1D2129]">
                企业知识图谱与关联分析
              </div>
              <div className="text-[11px] text-[#86909C]">
                支持大模型 15 类实体/别名消歧抽取、PG17 递归 2-Hop 推理融合及外接 LightRAG；当前共{' '}
                <strong className="text-[#1D2129]">{entities.length}</strong> 个实体、
                <strong className="text-[#1D2129]">{relations.length}</strong> 条关系。
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              id="kg-extract-mode"
              name="kg_extract_mode"
              aria-label="知识图谱抽取模式"
              value={extractMode}
              onChange={(e) => setExtractMode(e.target.value as any)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-xs text-[#1D2129]"
            >
              <option value="llm">智能深度抽取（推荐）</option>
              <option value="rule">规则极速抽取 (0 Token)</option>
              <option value="lightrag">外接 HKUDS/LightRAG 同步</option>
            </select>
            <button
              onClick={extractGraph}
              disabled={extracting}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
            >
              <Sparkles className={`h-3.5 w-3.5 ${extracting ? 'animate-spin' : ''}`} />
              {extracting ? '图谱抽取中...' : '一键抽取构建图谱'}
            </button>
          </div>
        </div>

        {/* Sub-Nav + Custom Instructions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F3F5] pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'canvas', label: '可视化交互图谱', icon: Network },
              { id: 'list', label: '实体与三元组明细', icon: Layers },
              { id: 'query', label: '关联推理测试', icon: Waypoints },
              { id: 'lightrag', label: '可插拔 LightRAG / 图谱设置', icon: Settings2 },
            ].map((tab) => {
              const Icon = tab.icon
              return (
                <button
                  key={tab.id}
                  onClick={() => setViewMode(tab.id as any)}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
                    viewMode === tab.id
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : 'text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            {extractMode === 'llm' && (
              <input
                id="kg-custom-inst"
                name="kg_custom_instructions"
                aria-label="自定义图谱抽取指令"
                value={customInst}
                onChange={(e) => setCustomInst(e.target.value)}
                placeholder="可选：自定义抽取指令（如重点抽取金额阈值与审批人）"
                className="h-7 w-64 rounded-lg border border-[#E5E7EB] px-2.5 text-[11px]"
              />
            )}
            <button
              onClick={() => setShowAddEnt(true)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-[11px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              <Plus className="h-3 w-3" />
              实体
            </button>
            <button
              onClick={() => setShowAddRel(true)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-[11px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              <Plus className="h-3 w-3" />
              关系
            </button>
          </div>
        </div>
      </div>

      {/* Quick Manual Add Modals */}
      {showAddEnt && (
        <div className="grid gap-2 rounded-xl border border-[#0D9468]/30 bg-[#EEF7F3]/40 p-3.5 sm:grid-cols-5">
          <input
            id="kg-new-ent-name"
            name="kg_new_ent_name"
            aria-label="新实体名称"
            value={newEnt.name}
            onChange={(e) => setNewEnt({ ...newEnt, name: e.target.value })}
            placeholder="实体名称（必填）"
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
          />
          <select
            id="kg-new-ent-type"
            name="kg_new_ent_type"
            aria-label="新实体类型"
            value={newEnt.entity_type}
            onChange={(e) => setNewEnt({ ...newEnt, entity_type: e.target.value })}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 text-xs"
          >
            {Object.entries(TYPE_STYLE).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label} ({k})
              </option>
            ))}
          </select>
          <input
            id="kg-new-ent-desc"
            name="kg_new_ent_desc"
            aria-label="新实体描述"
            value={newEnt.description}
            onChange={(e) => setNewEnt({ ...newEnt, description: e.target.value })}
            placeholder="实体描述"
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
          />
          <input
            id="kg-new-ent-aliases"
            name="kg_new_ent_aliases"
            aria-label="新实体同义别名"
            value={newEnt.aliases}
            onChange={(e) => setNewEnt({ ...newEnt, aliases: e.target.value })}
            placeholder="同义别名（逗号分隔）"
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
          />
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleAddEntity}
              className="h-8 flex-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white"
            >
              保存
            </button>
            <button
              onClick={() => setShowAddEnt(false)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#4E5969]"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {showAddRel && (
        <div className="grid gap-2 rounded-xl border border-emerald-300/60 bg-emerald-50/40 p-3.5 sm:grid-cols-5">
          <input
            id="kg-new-rel-src"
            name="kg_new_rel_src"
            aria-label="源实体名称"
            value={newRel.source_entity}
            onChange={(e) => setNewRel({ ...newRel, source_entity: e.target.value })}
            placeholder="源实体名称"
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
          />
          <input
            id="kg-new-rel-verb"
            name="kg_new_rel_verb"
            aria-label="关系动词"
            value={newRel.relation}
            onChange={(e) => setNewRel({ ...newRel, relation: e.target.value })}
            placeholder="关系动词（如 审批/上限为）"
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
          />
          <input
            id="kg-new-rel-dst"
            name="kg_new_rel_dst"
            aria-label="目标实体名称"
            value={newRel.target_entity}
            onChange={(e) => setNewRel({ ...newRel, target_entity: e.target.value })}
            placeholder="目标实体名称"
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
          />
          <input
            id="kg-new-rel-evidence"
            name="kg_new_rel_evidence"
            aria-label="关系依据原文摘录"
            value={newRel.evidence}
            onChange={(e) => setNewRel({ ...newRel, evidence: e.target.value })}
            placeholder="依据原文摘录（可选）"
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
          />
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleAddRelation}
              className="h-8 flex-1 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white"
            >
              添加
            </button>
            <button
              onClick={() => setShowAddRel(false)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#4E5969]"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* VIEW 1: INTERACTIVE VISUAL FORCE GRAPH CANVAS */}
      {viewMode === 'canvas' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2F3F5] bg-[#F7F8FA] px-3.5 py-2">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  onClick={() => setFilterType('')}
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    filterType === '' ? 'bg-[#0D9468] text-white' : 'bg-white text-[#4E5969]'
                  }`}
                >
                  全部 ({entities.length})
                </button>
                {Object.entries(TYPE_STYLE).map(([k, v]) => {
                  const cnt = entities.filter((e) => e.entity_type === k).length
                  if (cnt === 0) return null
                  return (
                    <button
                      key={k}
                      onClick={() => setFilterType(k)}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${
                        filterType === k ? 'bg-[#0D9468] text-white' : 'bg-white text-[#4E5969]'
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: v.color }} />
                      {v.label} ({cnt})
                    </button>
                  )
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#4E5969]">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1.5 h-3 w-3 text-[#86909C]" />
                  <input
                    id="kg-canvas-search"
                    name="kg_canvas_search"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="检索节点..."
                    aria-label="检索知识图谱节点"
                    className="h-6 w-28 rounded-md border border-[#E5E7EB] bg-white pl-6 pr-2 text-[11px] text-[#1D2129] focus:w-36 focus:border-[#0D9468] focus:outline-none transition-all"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                  title="缩小画布"
                  className="rounded p-1 hover:bg-white"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-9 text-center font-mono text-[10px]">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))}
                  title="放大画布"
                  className="rounded p-1 hover:bg-white"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1)
                    setDragPositions({})
                    setSelectedEntity('')
                    setKeyword('')
                    setFilterType('')
                  }}
                  title="重置缩放、筛选与节点位置"
                  className="rounded p-1 hover:bg-white hover:text-[#0B7A56]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                {entities.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={exportGraphMermaid}
                      title="复制当前子图为 Mermaid flowchart 代码"
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 text-[10px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      Mermaid
                    </button>
                    <button
                      type="button"
                      onClick={exportGraphJSON}
                      title="导出当前图谱实体与关系 JSON"
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 text-[10px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    >
                      <Download className="h-2.5 w-2.5" />
                      JSON
                    </button>
                  </>
                )}
              </div>
            </div>

            {entities.length === 0 ? (
              <div className="py-20 text-center text-xs text-[#86909C]">
                尚未构建知识图谱，点击右上角「一键抽取构建图谱」立即用大模型生成企业实体关系网络。
              </div>
            ) : (
              <div className="relative h-[480px] overflow-auto bg-[radial-gradient(#E5E7EB_1px,transparent_1px)] [background-size:18px_18px]">
                <svg
                  ref={svgRef}
                  viewBox="0 0 820 480"
                  className="h-full w-full select-none"
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                  onPointerMove={handleSvgPointerMove}
                  onPointerUp={() => {
                    draggingRef.current = null
                  }}
                >
                  <defs>
                    <marker id="cd-arrow" viewBox="0 0 10 10" refX="20" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#94A3B8" />
                    </marker>
                  </defs>
                  {/* Edges */}
                  {relations.map((r) => {
                    const s = nodePosMap.get(r.source_entity.toLowerCase())
                    const t = nodePosMap.get(r.target_entity.toLowerCase())
                    if (!s || !t) return null
                    const highlighted =
                      selectedEntity &&
                      (r.source_entity === selectedEntity || r.target_entity === selectedEntity)
                    const dimmed = selectedEntity && !highlighted
                    const mx = (s.x + t.x) / 2
                    const my = (s.y + t.y) / 2
                    return (
                      <g key={r.id} opacity={dimmed ? 0.16 : 0.92}>
                        <line
                          x1={s.x}
                          y1={s.y}
                          x2={t.x}
                          y2={t.y}
                          stroke={highlighted ? '#0D9468' : '#CBD5E1'}
                          strokeWidth={highlighted ? 2.2 : 1.3}
                          markerEnd="url(#cd-arrow)"
                        />
                        <rect
                          x={mx - Math.min(44, r.relation.length * 5.5 + 8)}
                          y={my - 9}
                          width={Math.min(88, r.relation.length * 11 + 16)}
                          height={16}
                          rx={8}
                          fill={highlighted ? '#EEF7F3' : '#FFFFFF'}
                          stroke={highlighted ? '#0D9468' : '#E5E7EB'}
                          strokeWidth={0.8}
                        />
                        <text
                          x={mx}
                          y={my + 2.5}
                          textAnchor="middle"
                          fontSize="9"
                          fill={highlighted ? '#0B7A56' : '#64748B'}
                        >
                          {r.relation.length > 7 ? r.relation.slice(0, 7) + '…' : r.relation}
                        </text>
                      </g>
                    )
                  })}

                  {/* Nodes */}
                  {layoutNodes.map((n) => {
                    const pos = nodePosMap.get(n.name.toLowerCase()) || n
                    const style = TYPE_STYLE[n.entity_type] || TYPE_STYLE.concept
                    const radius = Math.min(24, 13 + Math.min(5, n.degree) * 1.8)
                    const isSel = selectedEntity === n.name
                    return (
                      <g
                        key={n.id}
                        transform={`translate(${pos.x}, ${pos.y})`}
                        className="cursor-pointer"
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          draggingRef.current = n.id
                          setSelectedEntity(n.name)
                        }}
                      >
                        {isSel && <circle r={radius + 6} fill={style.color} opacity={0.18} />}
                        <circle
                          r={radius}
                          fill={style.color}
                          stroke="#FFFFFF"
                          strokeWidth={isSel ? 3 : 2}
                        />
                        <text
                          y={radius + 14}
                          textAnchor="middle"
                          fontSize="10.5"
                          fontWeight={isSel ? '700' : '500'}
                          fill="#1D2129"
                        >
                          {n.name.length > 12 ? n.name.slice(0, 12) + '…' : n.name}
                        </text>
                      </g>
                    )
                  })}
                </svg>
                <div className="pointer-events-none absolute bottom-2 left-3 rounded-md bg-white/90 px-2 py-1 text-[10px] text-[#86909C] shadow-2xs">
                  拖拽任意节点可调整布局 · 点击节点聚焦关系并查看右侧详情
                </div>
              </div>
            )}
          </div>

          {/* Right Inspector */}
          <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-4 lg:col-span-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1D2129]">节点检视器与关联三元组</span>
              {selectedEntity && (
                <button onClick={() => setSelectedEntity('')} className="text-[11px] text-[#0B7A56] hover:underline">
                  显示全部
                </button>
              )}
            </div>

            {selectedEntityObj ? (
              <div className="space-y-2.5 rounded-xl border border-[#0D9468]/25 bg-[#EEF7F3]/35 p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#1D2129]">{selectedEntityObj.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] ${
                          (TYPE_STYLE[selectedEntityObj.entity_type] || TYPE_STYLE.concept).badge
                        }`}
                      >
                        {(TYPE_STYLE[selectedEntityObj.entity_type] || TYPE_STYLE.concept).label}
                      </span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-[#4E5969]">
                        抽取方式: {selectedEntityObj.extraction_mode || 'rule'}
                      </span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-[#4E5969]">
                        关联度: {selectedEntityObj.degree || 0}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => handleDeleteEntity(selectedEntityObj.id)}
                    className="rounded p-1 text-[#86909C] hover:bg-rose-50 hover:text-rose-600"
                    title="删除实体"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {selectedEntityObj.description && (
                  <p className="leading-relaxed text-[#4E5969]">{selectedEntityObj.description}</p>
                )}
                {selectedEntityObj.aliases && selectedEntityObj.aliases.length > 0 && (
                  <div className="text-[11px] text-[#4E5969]">
                    同义别名：{selectedEntityObj.aliases.join('、')}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-[#E5E7EB] p-3 text-[11px] text-[#86909C]">
                在左侧画布中点击任意节点，查看实体描述、同义别名及直接关联关系。
              </div>
            )}

            <div className="max-h-[310px] space-y-2 overflow-y-auto pr-1">
              {filteredRelations.slice(0, 30).map((r) => (
                <div key={r.id} className="group rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => setSelectedEntity(r.source_entity)}
                        className="font-semibold text-[#1D2129] hover:text-[#0B7A56]"
                      >
                        {r.source_entity}
                      </button>
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] text-[#0B7A56]">
                        {r.relation}
                        <ArrowRight className="h-2.5 w-2.5" />
                      </span>
                      <button
                        onClick={() => setSelectedEntity(r.target_entity)}
                        className="font-semibold text-emerald-700 hover:underline"
                      >
                        {r.target_entity}
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`删除关系 ${r.source_entity} 到 ${r.target_entity}`}
                      title="删除关系"
                      onClick={() => handleDeleteRelation(r.id)}
                      className="opacity-0 transition group-hover:opacity-100 text-[#86909C] hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  {r.evidence && <div className="mt-1 text-[10px] text-[#86909C]">依据：{r.evidence}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: ENTITIES & TRIPLES LIST */}
      {viewMode === 'list' && (
        <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86909C]" />
              <input
                id="kg-list-search"
                name="kg_list_search"
                aria-label="搜索图谱实体或关系"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索实体或关系..."
                className="h-8 w-56 rounded-lg border border-[#E5E7EB] pl-8 pr-2 text-xs"
              />
            </div>
            <span className="text-xs text-[#86909C]">
              展示 {filteredEntities.length} 个实体 · {filteredRelations.length} 条三元组
            </span>
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1 lg:col-span-5">
              {filteredEntities.map((e) => {
                const st = TYPE_STYLE[e.entity_type] || TYPE_STYLE.concept
                return (
                  <div
                    key={e.id}
                    onClick={() => setSelectedEntity(selectedEntity === e.name ? '' : e.name)}
                    className={`flex cursor-pointer items-start justify-between gap-2 rounded-lg border p-2.5 text-xs ${
                      selectedEntity === e.name ? 'border-[#0D9468] bg-[#EEF7F3]/50' : 'border-[#F2F3F5] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#1D2129]">{e.name}</div>
                      {e.description && <div className="mt-0.5 truncate text-[10px] text-[#86909C]">{e.description}</div>}
                    </div>
                    <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${st.badge}`}>{st.label}</span>
                  </div>
                )
              })}
            </div>
            <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1 lg:col-span-7">
              {filteredRelations.map((r) => (
                <div key={r.id} className="rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-white px-2 py-0.5 font-semibold text-[#1D2129]">{r.source_entity}</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] text-[#0B7A56]">
                      <GitBranch className="h-2.5 w-2.5" />
                      {r.relation}
                    </span>
                    <span className="rounded bg-white px-2 py-0.5 font-semibold text-emerald-700">{r.target_entity}</span>
                  </div>
                  {r.evidence && <div className="mt-1 text-[11px] text-[#86909C]">原文出处：{r.evidence}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: 2-HOP GRAPHRAG MULTI-HOP QUERY PLAYGROUND */}
      {viewMode === 'query' && (
        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="kg-query-input"
              name="kg_query_input"
              aria-label="知识图谱 多跳推理查询问题"
              value={graphQuery}
              onChange={(e) => setGraphQuery(e.target.value)}
              placeholder="输入需要多跳推理的问题（如：北京出差超过 2000 元需要经过哪些审批角色？）"
              className="h-9 flex-1 rounded-lg border border-[#E5E7EB] px-3 text-xs"
            />
            <select
              id="kg-query-hops"
              name="kg_query_hops"
              aria-label="知识图谱 遍历跳数"
              value={maxHops}
              onChange={(e) => setMaxHops(Number(e.target.value))}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-xs"
            >
              <option value={1}>1-Hop 直接关系</option>
              <option value={2}>2-Hop 二跳推理（推荐）</option>
              <option value={3}>3-Hop 深度图遍历</option>
            </select>
            <button
              onClick={runGraphQuery}
              disabled={querying}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
            >
              <Waypoints className="h-3.5 w-3.5" />
              {querying ? '图谱推理中...' : '执行 知识图谱 多跳检索'}
            </button>
          </div>

          {queryRes && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-[#EEF7F3] px-2.5 py-0.5 font-medium text-[#0B7A56]">
                  引擎：{queryRes.engine_used}
                </span>
                <span className="rounded-full bg-[#F2F3F5] px-2.5 py-0.5 text-[#4E5969]">
                  耗时：{queryRes.latency_ms}ms
                </span>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-700">
                  命中种子：{queryRes.seed_entities?.length || 0} · 推理路径：{queryRes.paths?.length || 0}
                </span>
              </div>

              {queryRes.paths && queryRes.paths.length > 0 ? (
                <div className="space-y-1.5">
                  {queryRes.paths.map((p, idx) => (
                    <div key={idx} className="flex flex-wrap items-center gap-2 rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] px-3 py-2 text-xs">
                      <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700">
                        Hop {p.hop}
                      </span>
                      <span className="font-semibold text-[#1D2129]">{p.source_entity}</span>
                      <span className="text-[#0B7A56]">—[{p.relation}]→</span>
                      <span className="font-semibold text-emerald-700">{p.target_entity}</span>
                      {p.evidence && <span className="text-[11px] text-[#86909C]">｜ {p.evidence}</span>}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-[#E5E7EB] p-4 text-xs text-[#86909C]">
                  {queryRes.summary_text || '未命中多跳关系路径，请先构建当前知识库的知识图谱。'}
                </div>
              )}

              {queryRes.linked_chunks && queryRes.linked_chunks.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-[#1D2129]">图谱关联原文切片 ({queryRes.linked_chunks.length})</div>
                  {queryRes.linked_chunks.map((c, i) => (
                    <div key={i} className="rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-xs">
                      <div className="font-medium text-[#0B7A56]">
                        《{c.title}》 {c.heading_path ? `§ ${c.heading_path}` : ''}
                      </div>
                      <div className="mt-1 text-[#4E5969]">{c.content}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW 4: PLUGGABLE HKUDS/LIGHTRAG & GRAPH SETTINGS */}
      {viewMode === 'lightrag' && (
        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div>
            <div className="text-sm font-semibold text-[#1D2129]">可插拔 知识图谱 与外接 HKUDS/LightRAG 配置</div>
            <div className="mt-1 text-xs text-[#86909C]">
              默认采用内置数据库原生多跳关联推理（免外部图数据库运维）；如需进阶图社区摘要，只需运行{' '}
              <code className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[11px]">
                docker compose -f docker-compose.yml -f docker-compose.lightrag.yml up -d
              </code>{' '}
              并在此开启 LightRAG 适配器即可热切换。
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="kg-lr-default-mode" className="mb-1 block text-xs font-medium text-[#4E5969]">默认图谱抽取模式</label>
              <select
                id="kg-lr-default-mode"
                name="kg_lr_default_mode"
                value={lrCfg.default_mode}
                onChange={(e) => setLrCfg({ ...lrCfg, default_mode: e.target.value })}
                className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
              >
                <option value="llm">智能深度抽取（推荐）</option>
                <option value="rule">规则极速抽取 (0 Token)</option>
                <option value="lightrag">外接 HKUDS/LightRAG</option>
              </select>
            </div>
            <div>
              <label htmlFor="kg-lr-max-hops" className="mb-1 block text-xs font-medium text-[#4E5969]">默认 知识图谱 遍历跳数</label>
              <select
                id="kg-lr-max-hops"
                name="kg_lr_max_hops"
                value={lrCfg.max_hops}
                onChange={(e) => setLrCfg({ ...lrCfg, max_hops: Number(e.target.value) })}
                className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
              >
                <option value={1}>1-Hop</option>
                <option value={2}>2-Hop（推荐）</option>
                <option value={3}>3-Hop</option>
              </select>
            </div>
            <div className="flex items-center gap-4 sm:col-span-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-[#1D2129]">
                <input
                  id="kg-lr-auto-fuse"
                  name="kg_lr_auto_fuse"
                  type="checkbox"
                  checked={lrCfg.graphrag_auto_fuse}
                  onChange={(e) => setLrCfg({ ...lrCfg, graphrag_auto_fuse: e.target.checked })}
                />
                在混合检索（kb_search）中自动融合 多跳关联推理 召回结果
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-[#1D2129]">
                <input
                  id="kg-lr-enabled"
                  name="kg_lr_enabled"
                  type="checkbox"
                  checked={lrCfg.lightrag_enabled}
                  onChange={(e) => setLrCfg({ ...lrCfg, lightrag_enabled: e.target.checked })}
                />
                启用外接 HKUDS/LightRAG HTTP 服务
              </label>
            </div>
            <div>
              <label htmlFor="kg-lr-base-url" className="mb-1 block text-xs font-medium text-[#4E5969]">LightRAG Server URL</label>
              <input
                id="kg-lr-base-url"
                name="kg_lr_base_url"
                value={lrCfg.lightrag_base_url}
                onChange={(e) => setLrCfg({ ...lrCfg, lightrag_base_url: e.target.value })}
                className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs"
                placeholder="http://lightrag:9621"
              />
            </div>
            <div>
              <label htmlFor="kg-lr-api-key" className="mb-1 block text-xs font-medium text-[#4E5969]">
                LightRAG API Key {lrCfg.has_lightrag_key ? '（已加密）' : '（可选）'}
              </label>
              <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                <input
                  id="kg-lr-api-key"
                  name="kg_lr_api_key"
                  type="password"
                  autoComplete="new-password"
                  value={lrCfg.lightrag_api_key}
                  onChange={(e) => setLrCfg({ ...lrCfg, lightrag_api_key: e.target.value })}
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-xs"
                  placeholder="留空则免密或保留原密钥"
                />
              </form>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={testLightRAG}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 text-xs text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              测试 LightRAG 连通性
            </button>
            <button
              onClick={saveLightRAG}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
            >
              保存图谱插件配置
            </button>
            {lrTestMsg && <span className="text-xs text-[#4E5969]">{lrTestMsg}</span>}
          </div>
        </div>
      )}
    </div>
  )
}
