import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Dropdown,
  Empty,
  Input,
  Modal,
  Progress,
  Segmented,
  Select,
  Space,
  Tag,
  Tooltip,
  type MenuProps,
} from 'antd'
import {
  ArrowRight,
  Copy,
  Download,
  GitBranch,
  Layers,
  Maximize2,
  Network,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Waypoints,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { GraphPathEdgeItem, KGEntityItem, KGRelationItem, apiJSON } from '../lib/api'
import { FilterToolbar, SearchableSelect } from './ui'

interface Props {
  kbId: string
  onNotify: (msg: string) => void
}

const TYPE_STYLE: Record<string, { label: string; color: string; tagColor: string }> = {
  document: { label: '源文档', color: '#0369A1', tagColor: 'blue' },
  section: { label: '章节', color: '#4F46E5', tagColor: 'geekblue' },
  person: { label: '人物/角色', color: '#E11D48', tagColor: 'magenta' },
  organization: { label: '组织', color: '#0284C7', tagColor: 'blue' },
  department: { label: '部门', color: '#0D9488', tagColor: 'cyan' },
  location: { label: '地点/城市', color: '#EA580C', tagColor: 'orange' },
  product: { label: '产品/服务', color: '#9333EA', tagColor: 'purple' },
  policy: { label: '制度政策', color: '#0B7A56', tagColor: 'green' },
  rule: { label: '规则条款', color: '#7C3AED', tagColor: 'purple' },
  quota: { label: '额度标准', color: '#D97706', tagColor: 'gold' },
  process: { label: '审批流程', color: '#DC2626', tagColor: 'red' },
  system: { label: '系统工具', color: '#0891B2', tagColor: 'cyan' },
  concept: { label: '核心概念', color: '#475569', tagColor: 'default' },
  faq: { label: 'FAQ', color: '#06B6D4', tagColor: 'cyan' },
}

interface NodePos {
  id: string
  name: string
  entity_type: string
  x: number
  y: number
  degree: number
}

function computeForceLayout(entities: KGEntityItem[], relations: KGRelationItem[], maxNodes = 45): NodePos[] {
  const sorted = [...entities].sort((a, b) => (b.degree || 0) - (a.degree || 0) || (b.weight || 0) - (a.weight || 0))
  const limited = sorted.slice(0, maxNodes)
  const W = 960
  const H = 560
  const cx = W / 2
  const cy = H / 2
  const nodes: NodePos[] = limited.map((e, i) => {
    const angle = (2 * Math.PI * i) / Math.max(1, limited.length)
    const ring = i < 12 ? 0.17 : i < 28 ? 0.30 : 0.41
    return {
      id: e.id,
      name: e.name,
      entity_type: e.entity_type,
      x: cx + Math.cos(angle) * W * ring,
      y: cy + Math.sin(angle) * H * ring,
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

  for (let iter = 0; iter < 65; iter++) {
    const fx = new Array(nodes.length).fill(0)
    const fy = new Array(nodes.length).fill(0)
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x
        const dy = nodes[i].y - nodes[j].y
        const dist2 = Math.max(900, dx * dx + dy * dy)
        const dist = Math.sqrt(dist2)
        const rep = 9600 / dist2
        fx[i] += (dx / dist) * rep
        fy[i] += (dy / dist) * rep
        fx[j] -= (dx / dist) * rep
        fy[j] -= (dy / dist) * rep
      }
      fx[i] += (cx - nodes[i].x) * 0.022
      fy[i] += (cy - nodes[i].y) * 0.026
    }
    for (const [a, b] of edges) {
      const dx = nodes[b].x - nodes[a].x
      const dy = nodes[b].y - nodes[a].y
      const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy))
      const ideal = 138
      const pull = (dist - ideal) * 0.048
      fx[a] += (dx / dist) * pull
      fy[a] += (dy / dist) * pull
      fx[b] -= (dx / dist) * pull
      fy[b] -= (dy / dist) * pull
    }
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].x = Math.max(84, Math.min(W - 84, nodes[i].x + Math.max(-16, Math.min(16, fx[i]))))
      nodes[i].y = Math.max(46, Math.min(H - 52, nodes[i].y + Math.max(-16, Math.min(16, fy[i]))))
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

  // Multi-hop GraphRAG Playground state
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

  const [extractJob, setExtractJob] = useState<{
    id: string
    status: string
    progress_pct: number
    stage: string
    message: string
    error?: string
    result?: {
      mode_used?: string
      entities_count?: number
      relations_count?: number
      duration_ms?: number
      note?: string
    }
  } | null>(null)
  const pollTimerRef = useRef<number | null>(null)

  function stopPolling() {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }

  async function pollExtractStatus(targetKB: string, notifyOnFinish: boolean) {
    try {
      const st = await apiJSON<{ running: boolean; job: any }>(`/api/v1/knowledge-bases/${targetKB}/graph/extract/status`)
      if (!st.job) {
        setExtractJob(null)
        setExtracting(false)
        stopPolling()
        return
      }
      setExtractJob(st.job)
      if (st.running) {
        setExtracting(true)
        if (pollTimerRef.current === null) {
          pollTimerRef.current = window.setInterval(() => {
            pollExtractStatus(targetKB, true)
          }, 1500)
        }
      } else {
        setExtracting(false)
        stopPolling()
        if (notifyOnFinish) {
          if (st.job.status === 'completed') {
            const res = st.job.result || {}
            onNotify(
              `图谱后台构建完成 [${res.mode_used || 'llm'}]：${res.entities_count ?? 0} 个实体 · ${res.relations_count ?? 0} 条关系` +
                (res.duration_ms ? `（${res.duration_ms}ms）` : '') +
                (res.note ? ` · ${res.note}` : ''),
            )
            await loadGraph()
          } else if (st.job.status === 'failed') {
            onNotify(`图谱后台抽取失败：${st.job.error || st.job.message || '未知错误'}`)
          }
        }
      }
    } catch {}
  }

  useEffect(() => {
    stopPolling()
    setExtractJob(null)
    loadGraph().catch(() => {})
    loadGraphPlugins().catch(() => {})
    pollExtractStatus(kbId, false).catch(() => {})
    return () => stopPolling()
  }, [kbId])

  async function extractGraph() {
    setExtracting(true)
    try {
      const res = await apiJSON<{
        async?: boolean
        attached?: boolean
        job?: any
        mode_used?: string
        entities_count?: number
        relations_count?: number
        duration_ms?: number
        note?: string
      }>(`/api/v1/knowledge-bases/${kbId}/graph/extract`, {
        method: 'POST',
        body: JSON.stringify({ mode: extractMode, custom_instructions: customInst, async: true }),
      })
      if (res.async && res.job) {
        setExtractJob(res.job)
        onNotify(res.attached ? '已接入正在后台运行的图谱抽取任务（刷新页面不中断）' : '已启动后台图谱抽取任务（刷新或切换页面不影响执行）')
        stopPolling()
        pollTimerRef.current = window.setInterval(() => {
          pollExtractStatus(kbId, true)
        }, 1500)
        return
      }
      onNotify(
        `图谱构建完成 [${res.mode_used}]：${res.entities_count} 个实体 · ${res.relations_count} 条关系（${res.duration_ms}ms）` +
          (res.note ? ` · ${res.note}` : ''),
      )
      await loadGraph()
      setExtracting(false)
    } catch (e: any) {
      onNotify(`图谱抽取失败：${e?.message || e}`)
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
    const x = ((e.clientX - rect.left) / rect.width) * 960
    const y = ((e.clientY - rect.top) / rect.height) * 560
    setDragPositions((prev) => ({
      ...prev,
      [draggingRef.current!]: {
        x: Math.max(50, Math.min(910, x)),
        y: Math.max(36, Math.min(524, y)),
      },
    }))
  }

  const moreMenuItems: MenuProps['items'] = [
    {
      key: 'add-ent',
      label: '手动添加实体',
      icon: <Plus className="h-3.5 w-3.5" />,
      onClick: () => setShowAddEnt(true),
    },
    {
      key: 'add-rel',
      label: '手动添加三元组关系',
      icon: <Plus className="h-3.5 w-3.5" />,
      onClick: () => setShowAddRel(true),
    },
    ...(entities.length > 0
      ? [
          { type: 'divider' as const },
          {
            key: 'export-mermaid',
            label: '复制 Mermaid 图谱代码',
            icon: <Copy className="h-3.5 w-3.5" />,
            onClick: exportGraphMermaid,
          },
          {
            key: 'export-json',
            label: '导出 JSON 数据',
            icon: <Download className="h-3.5 w-3.5" />,
            onClick: exportGraphJSON,
          },
        ]
      : []),
  ]

  return (
    <div className="space-y-3">
      {extractJob && (extractJob.status === 'running' || extractJob.status === 'queued') && (
        <div className="rounded-lg border border-[#BCE8D7] bg-[#F2FBF7] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[#0B6E4F]">
              <Tag variant="filled" color="success" className="m-0">
                后台持久化运行中 · 刷新不中断
              </Tag>
              <span>{extractJob.message || '正在后台抽取知识图谱...'}</span>
            </div>
            <span className="font-mono text-xs font-semibold text-[#0D9468]">{extractJob.progress_pct}%</span>
          </div>
          <Progress
            percent={extractJob.progress_pct}
            status="active"
            showInfo={false}
            size="small"
            strokeColor="#0D9468"
            className="mt-1.5 mb-0"
          />
        </div>
      )}
      {extractJob && extractJob.status === 'failed' && (
        <Alert
          type="error"
          showIcon
          closable
          onClose={() => setExtractJob(null)}
          title="上次后台图谱抽取失败"
          description={extractJob.error || extractJob.message}
        />
      )}
      {/* Unified Single-Row Enterprise Graph Toolbar */}
      <FilterToolbar
        className="mb-0"
        left={
          <>
            <Segmented
              size="small"
              value={viewMode}
              onChange={(val) => setViewMode(val as any)}
              options={[
                {
                  value: 'canvas',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <Network className="h-3.5 w-3.5" />
                      图谱画布
                    </span>
                  ),
                },
                {
                  value: 'list',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <Layers className="h-3.5 w-3.5" />
                      实体明细
                    </span>
                  ),
                },
                {
                  value: 'query',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <Waypoints className="h-3.5 w-3.5" />
                      关联推理
                    </span>
                  ),
                },
                {
                  value: 'lightrag',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <Settings2 className="h-3.5 w-3.5" />
                      图谱设置
                    </span>
                  ),
                },
              ]}
            />
            {(viewMode === 'canvas' || viewMode === 'list') && (
              <Input
                id="kg-canvas-search"
                name="kg_canvas_search"
                aria-label="检索知识图谱节点"
                allowClear
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                placeholder="搜索实体或关系..."
                className="w-48"
              />
            )}
            {entities.length > 0 && (
              <Tag variant="filled" className="m-0 text-[11px]">
                {entities.length} 节点 · {relations.length} 关系
              </Tag>
            )}
          </>
        }
        right={
          <>
            <Dropdown menu={{ items: moreMenuItems }} trigger={['click']}>
              <Button icon={<Plus className="h-3.5 w-3.5" />}>编辑 / 导出</Button>
            </Dropdown>
            <Button
              type="primary"
              loading={extracting}
              icon={<Sparkles className="h-3.5 w-3.5" />}
              onClick={extractGraph}
            >
              {extracting ? '抽取构建中...' : '抽取构建图谱'}
            </Button>
          </>
        }
      />

      {/* VIEW 1: INTERACTIVE GRAPH CANVAS */}
      {viewMode === 'canvas' && (
        <div className="relative flex h-[calc(100vh-255px)] min-h-[540px] w-full flex-col overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
          {/* Non-overlapping Top Header Bar: Category Filters + Zoom Controls */}
          {entities.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F3] bg-[#FAFBFC] px-3 py-2">
              <div className="flex flex-wrap items-center gap-1">
                <Tag.CheckableTag
                  checked={filterType === ''}
                  onChange={() => setFilterType('')}
                  className="m-0 rounded text-[11px]"
                >
                  全部 ({entities.length})
                </Tag.CheckableTag>
                {Object.entries(TYPE_STYLE).map(([k, v]) => {
                  const cnt = entities.filter((e) => e.entity_type === k).length
                  if (cnt === 0) return null
                  return (
                    <Tag.CheckableTag
                      key={k}
                      checked={filterType === k}
                      onChange={() => setFilterType(filterType === k ? '' : k)}
                      className="m-0 inline-flex items-center gap-1 rounded text-[11px]"
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: v.color }} />
                      {v.label} ({cnt})
                    </Tag.CheckableTag>
                  )
                })}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-[#EAECEF] bg-white p-0.5">
                <Tooltip title="缩小画布">
                  <Button
                    size="small"
                    type="text"
                    icon={<ZoomOut className="h-3.5 w-3.5" />}
                    onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                  />
                </Tooltip>
                <span className="min-w-[38px] text-center font-mono text-[11px] text-[#646A73]">
                  {Math.round(zoom * 100)}%
                </span>
                <Tooltip title="放大画布">
                  <Button
                    size="small"
                    type="text"
                    icon={<ZoomIn className="h-3.5 w-3.5" />}
                    onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))}
                  />
                </Tooltip>
                <Tooltip title="重置视图">
                  <Button
                    size="small"
                    type="text"
                    icon={<Maximize2 className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setZoom(1)
                      setDragPositions({})
                      setSelectedEntity('')
                      setKeyword('')
                      setFilterType('')
                    }}
                  />
                </Tooltip>
              </div>
            </div>
          )}

          {entities.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
                <Network className="h-5 w-5" />
              </div>
              <div className="mt-3 text-sm font-semibold text-[#1F2329]">尚未构建本知识库关联图谱</div>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-[#646A73]">
                点击下方按钮自动识别文档中的人物、部门、制度、金额与流程实体，构建可视化关系网络并增强多跳检索。
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <SearchableSelect
                  id="kg-extract-mode"
                  ariaLabel="知识图谱抽取模式"
                  size="sm"
                  searchable={false}
                  className="w-48"
                  value={extractMode}
                  onChange={(val) => setExtractMode(val as any)}
                  options={[
                    { value: 'llm', label: '智能深度抽取（推荐）' },
                    { value: 'rule', label: '规则极速抽取 (0 Token)' },
                    { value: 'lightrag', label: '外接 LightRAG 同步' },
                  ]}
                />
                <Button
                  type="primary"
                  loading={extracting}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  onClick={extractGraph}
                >
                  {extracting ? '图谱抽取中...' : '一键抽取构建图谱'}
                </Button>
              </div>
              {extractMode === 'llm' && (
                <Input
                  id="kg-custom-inst"
                  name="kg_custom_instructions"
                  aria-label="自定义图谱抽取指令"
                  value={customInst}
                  onChange={(e) => setCustomInst(e.target.value)}
                  placeholder="可选：自定义抽取指令（如重点抽取金额阈值与审批人）"
                  className="mt-3 w-80 max-w-full"
                />
              )}
            </div>
          ) : (
            <div
              className="relative flex-1 w-full overflow-auto bg-[radial-gradient(#E5E7EB_0.8px,transparent_0.8px)] [background-size:22px_22px]"
              onClick={() => setSelectedEntity('')}
            >
              <svg
                ref={svgRef}
                viewBox="0 0 960 560"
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
                    <g key={r.id} opacity={dimmed ? 0.14 : 0.88}>
                      <line
                        x1={s.x}
                        y1={s.y}
                        x2={t.x}
                        y2={t.y}
                        stroke={highlighted ? '#0D9468' : '#CBD5E1'}
                        strokeWidth={highlighted ? 2 : 1.1}
                        markerEnd="url(#cd-arrow)"
                      />
                      {highlighted && (
                        <>
                          <rect
                            x={mx - Math.min(44, r.relation.length * 5.5 + 8)}
                            y={my - 9}
                            width={Math.min(88, r.relation.length * 11 + 16)}
                            height={16}
                            rx={6}
                            fill="#EEF7F3"
                            stroke="#0D9468"
                            strokeWidth={0.8}
                          />
                          <text x={mx} y={my + 2.5} textAnchor="middle" fontSize="9" fill="#0B7A56">
                            {r.relation.length > 7 ? r.relation.slice(0, 7) + '…' : r.relation}
                          </text>
                        </>
                      )}
                    </g>
                  )
                })}

                {layoutNodes.map((n) => {
                  const pos = nodePosMap.get(n.name.toLowerCase()) || n
                  const style = TYPE_STYLE[n.entity_type] || TYPE_STYLE.concept
                  const radius = Math.min(18, 7 + Math.min(5, n.degree) * 1.8)
                  const isSel = selectedEntity === n.name
                  return (
                    <g
                      key={n.id}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      className="cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        draggingRef.current = n.id
                        setSelectedEntity(n.name)
                      }}
                    >
                      {isSel && <circle r={radius + 6} fill={style.color} opacity={0.18} />}
                      <circle r={radius} fill={style.color} stroke="#FFFFFF" strokeWidth={isSel ? 2.5 : 1.5} />
                      <text
                        y={radius + 13}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight={isSel ? '700' : '500'}
                        fill={isSel ? '#1F2329' : '#4E5969'}
                      >
                        {n.name.length > 12 ? n.name.slice(0, 12) + '…' : n.name}
                      </text>
                    </g>
                  )
                })}
              </svg>

              <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-[#EAECEF] bg-white/90 px-2.5 py-1 text-[11px] text-[#646A73]">
                拖拽节点可调整位置 · 点击任意节点展开详情与关联关系
              </div>
            </div>
          )}

          {/* Slide-over Node Inspector */}
          {selectedEntityObj && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-3 bottom-3 top-14 z-30 flex w-80 flex-col overflow-hidden rounded-lg border border-[#EAECEF] bg-white shadow-lg"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[#EAECEF] px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[#1F2329]">{selectedEntityObj.name}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Tag
                      color={(TYPE_STYLE[selectedEntityObj.entity_type] || TYPE_STYLE.concept).tagColor}
                      variant="filled"
                      className="m-0 text-[10.5px]"
                    >
                      {(TYPE_STYLE[selectedEntityObj.entity_type] || TYPE_STYLE.concept).label}
                    </Tag>
                    <Tag variant="filled" className="m-0 text-[10.5px]">
                      关联度 {selectedEntityObj.degree || 0}
                    </Tag>
                  </div>
                </div>
                <Space size={2}>
                  <Tooltip title="删除实体">
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => handleDeleteEntity(selectedEntityObj.id)}
                    />
                  </Tooltip>
                  <Button
                    size="small"
                    type="text"
                    icon={<X className="h-3.5 w-3.5" />}
                    onClick={() => setSelectedEntity('')}
                  />
                </Space>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                {selectedEntityObj.description && (
                  <p className="m-0 leading-relaxed text-[#4E5969]">{selectedEntityObj.description}</p>
                )}
                {selectedEntityObj.aliases && selectedEntityObj.aliases.length > 0 && (
                  <div className="rounded-md bg-[#F8F9FB] px-2.5 py-1.5 text-[11px] text-[#646A73]">
                    同义别名：{selectedEntityObj.aliases.join('、')}
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <div className="text-[11px] font-semibold text-[#646A73]">
                    关联关系 ({filteredRelations.length})
                  </div>
                  {filteredRelations.slice(0, 30).map((r) => (
                    <div key={r.id} className="group rounded-md border border-[#EAECEF] bg-[#F8F9FB] p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedEntity(r.source_entity)}
                            className="font-medium text-[#1F2329] hover:text-[#0D9468]"
                          >
                            {r.source_entity}
                          </button>
                          <Tag color="success" variant="filled" className="m-0 inline-flex items-center gap-0.5 text-[10px]">
                            {r.relation}
                            <ArrowRight className="h-2.5 w-2.5" />
                          </Tag>
                          <button
                            type="button"
                            onClick={() => setSelectedEntity(r.target_entity)}
                            className="font-medium text-[#0B7A56] hover:underline"
                          >
                            {r.target_entity}
                          </button>
                        </div>
                        <button
                          type="button"
                          aria-label={`删除关系 ${r.source_entity} 到 ${r.target_entity}`}
                          onClick={() => handleDeleteRelation(r.id)}
                          className="text-[#8F959E] opacity-0 transition group-hover:opacity-100 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      {r.evidence && <div className="mt-1 text-[10.5px] text-[#8F959E]">依据：{r.evidence}</div>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: ENTITIES & TRIPLES LIST */}
      {viewMode === 'list' && (
        <Card
          variant="outlined"
          size="small"
          className="border-[#EAECEF] shadow-none"
          title={
            <span className="text-xs font-medium text-[#1F2329]">
              实体与三元组明细（展示 {filteredEntities.length} 个实体 · {filteredRelations.length} 条三元组）
            </span>
          }
          extra={
            selectedEntity ? (
              <Button size="small" type="link" onClick={() => setSelectedEntity('')}>
                清除选中：{selectedEntity}
              </Button>
            ) : null
          }
        >
          {filteredEntities.length === 0 && filteredRelations.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无匹配的实体或三元组关系" />
          ) : (
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="max-h-[440px] space-y-1.5 overflow-y-auto pr-1 lg:col-span-5">
                {filteredEntities.map((e) => {
                  const st = TYPE_STYLE[e.entity_type] || TYPE_STYLE.concept
                  return (
                    <div
                      key={e.id}
                      onClick={() => setSelectedEntity(selectedEntity === e.name ? '' : e.name)}
                      className={`flex cursor-pointer items-start justify-between gap-2 rounded-md border p-2.5 text-xs transition ${
                        selectedEntity === e.name
                          ? 'border-[#0D9468] bg-[#EEF7F3]/60'
                          : 'border-[#EAECEF] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#1F2329]">{e.name}</div>
                        {e.description && (
                          <div className="mt-0.5 truncate text-[11px] text-[#646A73]">{e.description}</div>
                        )}
                      </div>
                      <Tag color={st.tagColor} variant="filled" className="m-0 shrink-0 text-[10px]">
                        {st.label}
                      </Tag>
                    </div>
                  )
                })}
              </div>
              <div className="max-h-[440px] space-y-2 overflow-y-auto pr-1 lg:col-span-7">
                {filteredRelations.map((r) => (
                  <div key={r.id} className="rounded-md border border-[#EAECEF] bg-[#F8F9FB] p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-white px-2 py-0.5 font-semibold text-[#1F2329]">
                        {r.source_entity}
                      </span>
                      <Tag color="success" variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px]">
                        <GitBranch className="h-2.5 w-2.5" />
                        {r.relation}
                      </Tag>
                      <span className="rounded bg-white px-2 py-0.5 font-semibold text-[#0B7A56]">
                        {r.target_entity}
                      </span>
                    </div>
                    {r.evidence && <div className="mt-1.5 text-[11px] text-[#646A73]">原文出处：{r.evidence}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* VIEW 3: MULTI-HOP GRAPHRAG QUERY PLAYGROUND */}
      {viewMode === 'query' && (
        <Card variant="outlined" size="small" className="border-[#EAECEF] shadow-none">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="kg-query-input"
                name="kg_query_input"
                aria-label="知识图谱 多跳推理查询问题"
                value={graphQuery}
                onChange={(e) => setGraphQuery(e.target.value)}
                onPressEnter={runGraphQuery}
                placeholder="输入需要多跳推理的问题（如：北京出差超过 2000 元需要经过哪些审批角色？）"
                className="flex-1 min-w-[240px]"
              />
              <Select
                id="kg-query-hops"
                value={maxHops}
                onChange={(val) => setMaxHops(Number(val))}
                className="w-44"
                options={[
                  { value: 1, label: '1-Hop 直接关系' },
                  { value: 2, label: '2-Hop 二跳推理（推荐）' },
                  { value: 3, label: '3-Hop 深度图遍历' },
                ]}
              />
              <Button
                type="primary"
                loading={querying}
                icon={<Waypoints className="h-3.5 w-3.5" />}
                onClick={runGraphQuery}
              >
                {querying ? '图谱推理中...' : '执行多跳检索'}
              </Button>
            </div>

            {queryRes && (
              <div className="space-y-3">
                <Space size={8} wrap>
                  <Tag color="success" variant="filled">
                    引擎：{queryRes.engine_used}
                  </Tag>
                  <Tag variant="filled">耗时：{queryRes.latency_ms}ms</Tag>
                  <Tag color="processing" variant="filled">
                    命中种子：{queryRes.seed_entities?.length || 0} · 推理路径：{queryRes.paths?.length || 0}
                  </Tag>
                </Space>

                {queryRes.paths && queryRes.paths.length > 0 ? (
                  <div className="space-y-1.5">
                    {queryRes.paths.map((p, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center gap-2 rounded-md border border-[#EAECEF] bg-[#F8F9FB] px-3 py-2 text-xs"
                      >
                        <Tag color="geekblue" variant="filled" className="m-0 font-mono text-[10px]">
                          Hop {p.hop}
                        </Tag>
                        <span className="font-semibold text-[#1F2329]">{p.source_entity}</span>
                        <span className="text-[#0D9468]">—[{p.relation}]→</span>
                        <span className="font-semibold text-[#0B7A56]">{p.target_entity}</span>
                        {p.evidence && <span className="text-[11px] text-[#646A73]">｜ {p.evidence}</span>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <Alert
                    type="info"
                    showIcon
                    title={queryRes.summary_text || '未命中多跳关系路径，请先构建当前知识库的知识图谱。'}
                  />
                )}

                {queryRes.linked_chunks && queryRes.linked_chunks.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#1F2329]">
                      图谱关联原文切片 ({queryRes.linked_chunks.length})
                    </div>
                    {queryRes.linked_chunks.map((c, i) => (
                      <div key={i} className="rounded-md border border-[#EAECEF] bg-white p-3 text-xs">
                        <div className="font-medium text-[#0B7A56]">
                          《{c.title}》 {c.heading_path ? `§ ${c.heading_path}` : ''}
                        </div>
                        <div className="mt-1 leading-relaxed text-[#4E5969]">{c.content}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* VIEW 4: PLUGGABLE HKUDS/LIGHTRAG & GRAPH SETTINGS */}
      {viewMode === 'lightrag' && (
        <Card
          variant="outlined"
          size="small"
          className="border-[#EAECEF] shadow-none"
          title={<span className="text-xs font-semibold text-[#1F2329]">可插拔知识图谱与外接 HKUDS/LightRAG 配置</span>}
        >
          <div className="space-y-4 text-xs">
            <Alert
              type="info"
              showIcon
              title="默认采用内置数据库原生多跳关联推理（免外部图数据库运维）；如需进阶图社区摘要，只需运行 docker compose -f docker-compose.yml -f docker-compose.lightrag.yml up -d 并在此开启 LightRAG 适配器即可热切换。"
            />

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div>
                <label htmlFor="kg-lr-default-mode" className="mb-1 block font-medium text-[#1F2329]">
                  默认图谱抽取模式
                </label>
                <Select
                  id="kg-lr-default-mode"
                  value={lrCfg.default_mode}
                  onChange={(val) => setLrCfg({ ...lrCfg, default_mode: val })}
                  className="w-full"
                  options={[
                    { value: 'llm', label: '智能深度抽取（推荐）' },
                    { value: 'rule', label: '规则极速抽取 (0 Token)' },
                    { value: 'lightrag', label: '外接 HKUDS/LightRAG' },
                  ]}
                />
              </div>
              <div>
                <label htmlFor="kg-lr-max-hops" className="mb-1 block font-medium text-[#1F2329]">
                  默认知识图谱遍历跳数
                </label>
                <Select
                  id="kg-lr-max-hops"
                  value={lrCfg.max_hops}
                  onChange={(val) => setLrCfg({ ...lrCfg, max_hops: Number(val) })}
                  className="w-full"
                  options={[
                    { value: 1, label: '1-Hop' },
                    { value: 2, label: '2-Hop（推荐）' },
                    { value: 3, label: '3-Hop' },
                  ]}
                />
              </div>
              <div className="flex flex-wrap items-center gap-5 sm:col-span-2">
                <Checkbox
                  checked={lrCfg.graphrag_auto_fuse}
                  onChange={(e) => setLrCfg({ ...lrCfg, graphrag_auto_fuse: e.target.checked })}
                >
                  在混合检索（kb_search）中自动融合多跳关联推理召回结果
                </Checkbox>
                <Checkbox
                  checked={lrCfg.lightrag_enabled}
                  onChange={(e) => setLrCfg({ ...lrCfg, lightrag_enabled: e.target.checked })}
                >
                  启用外接 HKUDS/LightRAG HTTP 服务
                </Checkbox>
              </div>
              <div>
                <label htmlFor="kg-lr-base-url" className="mb-1 block font-medium text-[#1F2329]">
                  LightRAG Server URL
                </label>
                <Input
                  id="kg-lr-base-url"
                  name="kg_lr_base_url"
                  value={lrCfg.lightrag_base_url}
                  onChange={(e) => setLrCfg({ ...lrCfg, lightrag_base_url: e.target.value })}
                  className="font-mono"
                  placeholder="http://lightrag:9621"
                />
              </div>
              <div>
                <label htmlFor="kg-lr-api-key" className="mb-1 block font-medium text-[#1F2329]">
                  LightRAG API Key {lrCfg.has_lightrag_key ? '（已加密）' : '（可选）'}
                </label>
                <Input.Password
                  id="kg-lr-api-key"
                  name="kg_lr_api_key"
                  autoComplete="new-password"
                  value={lrCfg.lightrag_api_key}
                  onChange={(e) => setLrCfg({ ...lrCfg, lightrag_api_key: e.target.value })}
                  className="font-mono"
                  placeholder="留空则免密或保留原密钥"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={testLightRAG}>
                测试 LightRAG 连通性
              </Button>
              <Button type="primary" onClick={saveLightRAG}>
                保存图谱插件配置
              </Button>
              {lrTestMsg && (
                <Tag color={lrTestMsg.includes('成功') ? 'success' : lrTestMsg.includes('失败') ? 'error' : 'processing'}>
                  {lrTestMsg}
                </Tag>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Manual Add Entity Modal */}
      <Modal
        open={showAddEnt}
        onCancel={() => setShowAddEnt(false)}
        onOk={handleAddEntity}
        okText="保存实体"
        cancelText="取消"
        destroyOnHidden
        width={480}
        title="手动添加图谱实体"
      >
        <div className="space-y-3 pt-2 text-xs">
          <div>
            <label htmlFor="kg-new-ent-name" className="mb-1 block font-medium text-[#1F2329]">
              实体名称 *
            </label>
            <Input
              id="kg-new-ent-name"
              name="kg_new_ent_name"
              value={newEnt.name}
              onChange={(e) => setNewEnt({ ...newEnt, name: e.target.value })}
              placeholder="如：一线城市差旅标准"
            />
          </div>
          <div>
            <label htmlFor="kg-new-ent-type" className="mb-1 block font-medium text-[#1F2329]">
              实体类型
            </label>
            <Select
              id="kg-new-ent-type"
              value={newEnt.entity_type}
              onChange={(val) => setNewEnt({ ...newEnt, entity_type: val })}
              className="w-full"
              options={Object.entries(TYPE_STYLE).map(([k, v]) => ({ value: k, label: `${v.label} (${k})` }))}
            />
          </div>
          <div>
            <label htmlFor="kg-new-ent-desc" className="mb-1 block font-medium text-[#1F2329]">
              实体描述
            </label>
            <Input
              id="kg-new-ent-desc"
              name="kg_new_ent_desc"
              value={newEnt.description}
              onChange={(e) => setNewEnt({ ...newEnt, description: e.target.value })}
              placeholder="简要说明该实体含义"
            />
          </div>
          <div>
            <label htmlFor="kg-new-ent-aliases" className="mb-1 block font-medium text-[#1F2329]">
              同义别名（逗号分隔）
            </label>
            <Input
              id="kg-new-ent-aliases"
              name="kg_new_ent_aliases"
              value={newEnt.aliases}
              onChange={(e) => setNewEnt({ ...newEnt, aliases: e.target.value })}
              placeholder="如：北上广深出差标准, 一线住宿规范"
            />
          </div>
        </div>
      </Modal>

      {/* Manual Add Relation Modal */}
      <Modal
        open={showAddRel}
        onCancel={() => setShowAddRel(false)}
        onOk={handleAddRelation}
        okText="添加关系"
        cancelText="取消"
        destroyOnHidden
        width={480}
        title="手动添加三元组关系"
      >
        <div className="space-y-3 pt-2 text-xs">
          <div>
            <label htmlFor="kg-new-rel-src" className="mb-1 block font-medium text-[#1F2329]">
              源实体名称 *
            </label>
            <Input
              id="kg-new-rel-src"
              name="kg_new_rel_src"
              value={newRel.source_entity}
              onChange={(e) => setNewRel({ ...newRel, source_entity: e.target.value })}
              placeholder="源实体名称"
            />
          </div>
          <div>
            <label htmlFor="kg-new-rel-verb" className="mb-1 block font-medium text-[#1F2329]">
              关系动词 *
            </label>
            <Input
              id="kg-new-rel-verb"
              name="kg_new_rel_verb"
              value={newRel.relation}
              onChange={(e) => setNewRel({ ...newRel, relation: e.target.value })}
              placeholder="如：审批 / 上限为 / 属于"
            />
          </div>
          <div>
            <label htmlFor="kg-new-rel-dst" className="mb-1 block font-medium text-[#1F2329]">
              目标实体名称 *
            </label>
            <Input
              id="kg-new-rel-dst"
              name="kg_new_rel_dst"
              value={newRel.target_entity}
              onChange={(e) => setNewRel({ ...newRel, target_entity: e.target.value })}
              placeholder="目标实体名称"
            />
          </div>
          <div>
            <label htmlFor="kg-new-rel-evidence" className="mb-1 block font-medium text-[#1F2329]">
              依据原文摘录（可选）
            </label>
            <Input.TextArea
              id="kg-new-rel-evidence"
              name="kg_new_rel_evidence"
              rows={2}
              value={newRel.evidence}
              onChange={(e) => setNewRel({ ...newRel, evidence: e.target.value })}
              placeholder="可选：引用制度原文片段"
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
