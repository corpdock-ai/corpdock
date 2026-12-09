import { useEffect, useState } from 'react'
import { ArrowRight, GitBranch, Network, RefreshCw, Search } from 'lucide-react'
import { KGEntityItem, KGRelationItem, apiJSON } from '../lib/api'

interface Props {
  kbId: string
  onNotify: (msg: string) => void
}

const TYPE_STYLE: Record<string, { label: string; badge: string }> = {
  document: { label: '源文档', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  section: { label: '章节主题', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  policy: { label: '制度项', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rule: { label: '规则条款', badge: 'bg-violet-50 text-violet-700 border-violet-200' },
  quota: { label: '标准额度', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  process: { label: '审批流程', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  faq: { label: 'FAQ 节点', badge: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
}

export default function KBGraphPanel({ kbId, onNotify }: Props) {
  const [entities, setEntities] = useState<KGEntityItem[]>([])
  const [relations, setRelations] = useState<KGRelationItem[]>([])
  const [extracting, setExtracting] = useState(false)
  const [selectedEntity, setSelectedEntity] = useState('')
  const [filterType, setFilterType] = useState('')
  const [keyword, setKeyword] = useState('')

  async function loadGraph() {
    const res = await apiJSON<{ entities: KGEntityItem[]; relations: KGRelationItem[] }>(
      `/api/v1/knowledge-bases/${kbId}/graph`,
    )
    setEntities(res.entities || [])
    setRelations(res.relations || [])
  }

  useEffect(() => {
    loadGraph().catch(() => {})
  }, [kbId])

  async function extractGraph() {
    setExtracting(true)
    try {
      const res = await apiJSON<{ entities_count: number; relations_count: number }>(
        `/api/v1/knowledge-bases/${kbId}/graph/extract`,
        { method: 'POST' },
      )
      onNotify(`轻量 PG17 知识图谱抽取完成：${res.entities_count} 个实体 · ${res.relations_count} 条三元组关系`)
      loadGraph()
    } finally {
      setExtracting(false)
    }
  }

  const filteredEntities = entities.filter((e) => {
    if (filterType && e.entity_type !== filterType) return false
    if (keyword.trim() && !e.name.toLowerCase().includes(keyword.toLowerCase())) return false
    return true
  })

  const filteredRelations = relations.filter((r) => {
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
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Network className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-[#1D2129]">
              轻量知识图谱 · 纯 PG17 存储（零 Neo4j 额外内存开销）
            </div>
            <div className="text-[11px] text-[#86909C]">
              自动从 Markdown 制度/FAQ 中抽取实体、金额限额、审批节点与三元组关系，当前共 {entities.length} 个实体、
              {relations.length} 条关系。
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86909C]" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="过滤实体或关系..."
              className="h-8 w-44 rounded-lg border border-[#E5E7EB] pl-8 pr-2 text-xs"
            />
          </div>
          <button
            onClick={extractGraph}
            disabled={extracting}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#165DFF] px-3.5 text-xs font-medium text-white hover:bg-[#0E42D2] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${extracting ? 'animate-spin' : ''}`} />
            {extracting ? '抽取构建中...' : '一键抽取构建图谱'}
          </button>
        </div>
      </div>

      {entities.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white py-16 text-center text-xs text-[#86909C]">
          当前知识库尚未构建知识图谱，点击右上角「一键抽取构建图谱」即可在 1 秒内生成纯 PG17 实体关系网。
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Entities */}
          <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-4 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1D2129]">实体节点 ({filteredEntities.length})</span>
              {selectedEntity && (
                <button
                  onClick={() => setSelectedEntity('')}
                  className="text-[11px] text-[#165DFF] hover:underline"
                >
                  清除焦点 ({selectedEntity})
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                onClick={() => setFilterType('')}
                className={`rounded-full px-2 py-0.5 text-[10px] ${
                  filterType === '' ? 'bg-[#165DFF] text-white' : 'bg-[#F2F3F5] text-[#4E5969]'
                }`}
              >
                全部
              </button>
              {Object.entries(TYPE_STYLE).map(([k, v]) => {
                const cnt = entities.filter((e) => e.entity_type === k).length
                if (cnt === 0) return null
                return (
                  <button
                    key={k}
                    onClick={() => setFilterType(k)}
                    className={`rounded-full px-2 py-0.5 text-[10px] ${
                      filterType === k ? 'bg-[#165DFF] text-white' : 'bg-[#F2F3F5] text-[#4E5969]'
                    }`}
                  >
                    {v.label} ({cnt})
                  </button>
                )
              })}
            </div>
            <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
              {filteredEntities.map((e) => {
                const st = TYPE_STYLE[e.entity_type] || {
                  label: e.entity_type,
                  badge: 'bg-slate-100 text-slate-600 border-slate-200',
                }
                const active = selectedEntity === e.name
                return (
                  <button
                    key={e.id}
                    onClick={() => setSelectedEntity(active ? '' : e.name)}
                    className={`flex w-full items-start justify-between gap-2 rounded-lg border p-2.5 text-left text-xs transition ${
                      active
                        ? 'border-[#165DFF] bg-[#EDF2FE]/60'
                        : 'border-[#F2F3F5] hover:border-[#165DFF]/40 hover:bg-[#F7F8FA]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#1D2129]">{e.name}</div>
                      {e.description && (
                        <div className="mt-0.5 truncate text-[10px] text-[#86909C]">{e.description}</div>
                      )}
                    </div>
                    <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${st.badge}`}>{st.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right: Relations Triples */}
          <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-4 lg:col-span-7">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#1D2129]">
              <GitBranch className="h-3.5 w-3.5 text-[#165DFF]" />
              实体三元组关系 ({filteredRelations.length})
              {selectedEntity && <span className="text-[#165DFF]">· 聚焦「{selectedEntity}」</span>}
            </div>
            <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
              {filteredRelations.map((r) => (
                <div key={r.id} className="space-y-1.5 rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setSelectedEntity(r.source_entity)}
                      className="rounded-md bg-white px-2 py-0.5 font-semibold text-[#1D2129] shadow-2xs hover:text-[#165DFF]"
                    >
                      {r.source_entity}
                    </button>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#EDF2FE] px-2 py-0.5 text-[10px] font-medium text-[#165DFF]">
                      {r.relation}
                      <ArrowRight className="h-2.5 w-2.5" />
                    </span>
                    <button
                      onClick={() => setSelectedEntity(r.target_entity)}
                      className="rounded-md bg-white px-2 py-0.5 font-semibold text-emerald-700 shadow-2xs hover:underline"
                    >
                      {r.target_entity}
                    </button>
                  </div>
                  {r.evidence && <div className="text-[11px] text-[#86909C]">出处证据：{r.evidence}</div>}
                </div>
              ))}
              {filteredRelations.length === 0 && (
                <div className="py-10 text-center text-xs text-[#86909C]">暂无匹配的三元组关系</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
