import { useEffect, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Copy, Flame, RefreshCw, Sparkles, X } from 'lucide-react'
import { apiJSON } from '../lib/api'

interface KBAnalyticsDoc {
  id: string
  filename: string
  owner_name: string
  chunk_count: number
  char_count: number
  citations_30d: number
  age_days: number
}

interface KBAnalyticsData {
  kb_id: string
  total_docs: number
  cited_docs_count: number
  zero_hit_docs_count: number
  utilization_pct: number
  total_citations_30d: number
  top_cited_docs: KBAnalyticsDoc[]
  zero_hit_docs: KBAnalyticsDoc[]
}

interface KBHealthData {
  kb_id: string
  health_score: number
  grade: string
  total_docs: number
  total_chunks: number
  embedded_chunks: number
  embedding_coverage_pct: number
  empty_docs: Array<{ id: string; filename: string; status: string }>
  stale_docs: Array<{ id: string; filename: string; age_days: number }>
  duplicate_groups: Array<{ normalized_name: string; docs: Array<{ id: string; filename: string; created_at: string }> }>
  recommendations: string[]
}

interface Props {
  kbId: string
  kbName: string
  open: boolean
  onClose: () => void
  onReindex: () => void
}

export default function KBHealthModal({ kbId, kbName, open, onClose, onReindex }: Props) {
  const [data, setData] = useState<KBHealthData | null>(null)
  const [analytics, setAnalytics] = useState<KBAnalyticsData | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')

  async function load() {
    setLoading(true)
    setErr('')
    try {
      const [res, ana] = await Promise.all([
        apiJSON<KBHealthData>(`/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/health`),
        apiJSON<KBAnalyticsData>(`/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/analytics`).catch(() => null),
      ])
      setData(res)
      setAnalytics(ana)
    } catch (e: any) {
      setErr(e?.message || '加载体检报告失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open && kbId) load()
  }, [open, kbId])

  if (!open) return null

  const score = data?.health_score ?? 100
  const scoreColor =
    score >= 85 ? 'text-[#0B7A56] bg-[#EEF7F3] border-[#C5E6D8]' : score >= 60 ? 'text-amber-800 bg-amber-50 border-amber-200' : 'text-rose-700 bg-rose-50 border-rose-200'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
              <Activity className="h-4 w-4" />
            </span>
            <div>
              <div className="text-sm font-semibold text-[#18181B]">知识库健康体检 · {kbName}</div>
              <div className="text-[11px] text-[#8E95A2]">自动检测重复版本、向量覆盖率、空切片与陈旧文档</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={load}
              disabled={loading}
              aria-label="重新体检"
              className="rounded-lg p-1.5 text-[#71717A] hover:bg-black/[0.04] hover:text-[#18181B]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭知识体检弹窗"
              className="rounded-lg p-1.5 text-[#71717A] hover:bg-black/[0.04] hover:text-[#18181B]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {loading ? (
            <div className="py-12 text-center text-[#8E95A2]">正在全面体检知识库文档与向量状态...</div>
          ) : err ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700">{err}</div>
          ) : data ? (
            <>
              {/* Score & KPI Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className={`rounded-xl border p-3.5 ${scoreColor}`}>
                  <div className="text-[11px] opacity-80">综合健康分</div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-2xl font-bold">{data.health_score}</span>
                    <span className="text-[11px] font-medium">/ 100 · {data.grade}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-black/[0.08] bg-[#FAFAFB] p-3.5">
                  <div className="text-[11px] text-[#71717A]">向量覆盖率</div>
                  <div className="mt-1 text-xl font-bold text-[#18181B]">{data.embedding_coverage_pct}%</div>
                  <div className="text-[10.5px] text-[#8E95A2]">
                    {data.embedded_chunks} / {data.total_chunks} 段
                  </div>
                </div>
                <div className="rounded-xl border border-black/[0.08] bg-[#FAFAFB] p-3.5">
                  <div className="text-[11px] text-[#71717A]">疑似重复版本</div>
                  <div className="mt-1 text-xl font-bold text-[#18181B]">{data.duplicate_groups.length} 组</div>
                  <div className="text-[10.5px] text-[#8E95A2]">同名多版本冲突</div>
                </div>
                <div className="rounded-xl border border-black/[0.08] bg-[#FAFAFB] p-3.5">
                  <div className="text-[11px] text-[#71717A]">异常 / 陈旧文档</div>
                  <div className="mt-1 text-xl font-bold text-[#18181B]">
                    {data.empty_docs.length + data.stale_docs.length} 篇
                  </div>
                  <div className="text-[10.5px] text-[#8E95A2]">
                    空切片 {data.empty_docs.length} · 超 90 天 {data.stale_docs.length}
                  </div>
                </div>
              </div>

              {/* Actionable Recommendations */}
              <div className="space-y-2 rounded-xl border border-black/[0.07] bg-[#F8F9FA] p-4">
                <div className="flex items-center gap-1.5 font-semibold text-[#18181B]">
                  <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
                  治理建议
                </div>
                <ul className="space-y-1.5 text-[#52525B]">
                  {data.recommendations.map((rec, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Duplicate Groups */}
              {data.duplicate_groups.length > 0 && (
                <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
                  <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                    <Copy className="h-3.5 w-3.5" />
                    检测到 {data.duplicate_groups.length} 组疑似多版本重复文档（建议保留最新一版，避免问答引用过期条款）
                  </div>
                  <div className="space-y-2">
                    {data.duplicate_groups.map((grp, i) => (
                      <div key={i} className="rounded-lg border border-amber-200/70 bg-white p-2.5">
                        <div className="font-medium text-[#18181B]">主题：{grp.normalized_name}</div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {grp.docs.map((d) => (
                            <span key={d.id} className="rounded bg-[#F4F5F7] px-2 py-0.5 text-[11px] text-[#52525B]">
                              {d.filename}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Empty / Failed Docs */}
              {data.empty_docs.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50/50 p-4">
                  <div className="flex items-center gap-1.5 font-semibold text-rose-800">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    空切片或解析异常文档（{data.empty_docs.length} 篇）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {data.empty_docs.map((d) => (
                      <span key={d.id} className="rounded bg-white px-2 py-0.5 text-[11px] text-rose-700">
                        {d.filename} ({d.status})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 30-Day Citation Popularity & Zero-Hit Analytics (Sprint 78) */}
              {analytics && analytics.total_docs > 0 && (
                <div className="space-y-3 rounded-xl border border-black/[0.08] bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-[#18181B]">
                      <Flame className="h-3.5 w-3.5 text-[#0D9468]" />
                      <span>近 30 日制度引用热度与利用率</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 font-medium text-[#0B7A56]">
                        利用率 {analytics.utilization_pct}%（{analytics.cited_docs_count}/{analytics.total_docs} 篇）
                      </span>
                      <span className="text-[#71717A]">累计命中 {analytics.total_citations_30d} 次</span>
                    </div>
                  </div>

                  {analytics.top_cited_docs.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#52525B]">高频引用核心制度 TOP {analytics.top_cited_docs.length}</div>
                      {analytics.top_cited_docs.map((doc) => {
                        const maxHits = Math.max(1, analytics.top_cited_docs[0]?.citations_30d || 1)
                        const pct = Math.max(8, Math.round((doc.citations_30d / maxHits) * 100))
                        return (
                          <div key={doc.id} className="space-y-1 rounded-lg bg-[#FAFAFB] px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-[#18181B]">{doc.filename}</span>
                              <span className="shrink-0 font-mono text-[11px] font-semibold text-[#0B7A56]">
                                {doc.citations_30d} 次引用
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06]">
                              <div className="h-full rounded-full bg-[#0D9468]" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="rounded-lg bg-[#FAFAFB] px-3 py-2.5 text-[11px] text-[#8E95A2]">
                      近 30 日暂无对话引用该知识库文档，可在工作台测试提问或关联至部门助手。
                    </div>
                  )}

                  {analytics.zero_hit_docs.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11px] font-medium text-[#71717A]">
                        近 30 日零引用文档（{analytics.zero_hit_docs_count} 篇，可检查标题清晰度或清理过期归档）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {analytics.zero_hit_docs.slice(0, 10).map((doc) => (
                          <span
                            key={doc.id}
                            className="rounded-md border border-black/[0.07] bg-[#F8F9FA] px-2 py-0.5 text-[10.5px] text-[#52525B]"
                          >
                            {doc.filename}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="flex items-center justify-between border-t border-black/[0.06] bg-[#FAFAFB] px-5 py-3 text-xs">
          <span className="text-[11px] text-[#8E95A2]">建议每月体检一次，确保员工提问始终命中最新制度</span>
          <div className="flex items-center gap-2">
            {data && data.embedding_coverage_pct < 100 && data.total_chunks > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onReindex()
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 py-1.5 font-medium text-white hover:bg-[#0B7A56]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                一键补齐向量索引
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-black/[0.1] bg-white px-3.5 py-1.5 font-medium text-[#52525B] hover:bg-[#F4F5F7]"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
