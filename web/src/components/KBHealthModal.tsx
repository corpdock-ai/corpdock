import { useEffect, useState } from 'react'
import { Alert, Button, Col, Divider, Modal, Progress, Row, Space, Spin, Statistic, Tag, Tooltip } from 'antd'
import { Activity, AlertTriangle, CheckCircle2, Copy, Flame, RefreshCw, Sparkles } from 'lucide-react'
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

  const score = data?.health_score ?? 100
  const scoreTone = score >= 85 ? '#0D9468' : score >= 60 ? '#D97706' : '#DC2626'
  const scoreTagColor = score >= 85 ? 'success' : score >= 60 ? 'warning' : 'error'

  return (
    <Modal
      open={open}
      onCancel={onClose}
      destroyOnHidden
      width={720}
      title={
        <div className="flex items-center justify-between pr-8">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0D9468]">
              <Activity className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[#1F2329]">知识库健康体检 · {kbName}</div>
              <div className="text-[11px] font-normal text-[#646A73]">自动检测重复版本、向量覆盖率、空切片与陈旧文档</div>
            </div>
          </div>
          <Tooltip title="重新体检">
            <Button
              size="small"
              type="text"
              onClick={load}
              disabled={loading}
              aria-label="重新体检"
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
            />
          </Tooltip>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-[#8F959E]">建议每月体检一次，确保员工提问始终命中最新制度</span>
          <Space size={8}>
            {data && data.embedding_coverage_pct < 100 && data.total_chunks > 0 && (
              <Button
                type="primary"
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => {
                  onClose()
                  onReindex()
                }}
              >
                一键补齐向量索引
              </Button>
            )}
            <Button onClick={onClose}>关闭</Button>
          </Space>
        </div>
      }
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', paddingTop: 16 } }}
    >
      {loading ? (
        <div className="flex flex-col items-center justify-center gap-3 py-14 text-xs text-[#646A73]">
          <Spin />
          <span>正在全面体检知识库文档与向量状态...</span>
        </div>
      ) : err ? (
        <Alert type="error" showIcon title={err} />
      ) : data ? (
        <div className="space-y-4 text-xs">
          {/* Score & KPI Strip */}
          <Row gutter={[12, 12]}>
            <Col xs={12} sm={6}>
              <div className="rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-3">
                <div className="flex items-center justify-between gap-1 text-[11px] text-[#646A73]">
                  <span>综合健康分</span>
                  <Tag color={scoreTagColor} variant="filled" className="m-0 text-[10px]">
                    {data.grade}
                  </Tag>
                </div>
                <Statistic
                  value={data.health_score}
                  suffix="/ 100"
                  styles={{ content: { fontSize: 22, fontWeight: 700, color: scoreTone, marginTop: 4 } }}
                />
              </div>
            </Col>
            <Col xs={12} sm={6}>
              <div className="rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-3">
                <div className="text-[11px] text-[#646A73]">向量覆盖率</div>
                <Statistic
                  value={data.embedding_coverage_pct}
                  suffix="%"
                  styles={{ content: { fontSize: 22, fontWeight: 700, color: '#1F2329', marginTop: 4 } }}
                />
                <Progress
                  percent={data.embedding_coverage_pct}
                  size="small"
                  showInfo={false}
                  strokeColor="#0D9468"
                  className="mt-1 mb-0"
                />
                <div className="mt-0.5 text-[10.5px] text-[#8F959E]">
                  {data.embedded_chunks} / {data.total_chunks} 段
                </div>
              </div>
            </Col>
            <Col xs={12} sm={6}>
              <div className="rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-3">
                <div className="text-[11px] text-[#646A73]">疑似重复版本</div>
                <Statistic
                  value={data.duplicate_groups.length}
                  suffix="组"
                  styles={{ content: { fontSize: 22, fontWeight: 700, color: '#1F2329', marginTop: 4 } }}
                />
                <div className="mt-1 text-[10.5px] text-[#8F959E]">同名多版本冲突</div>
              </div>
            </Col>
            <Col xs={12} sm={6}>
              <div className="rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-3">
                <div className="text-[11px] text-[#646A73]">异常 / 陈旧文档</div>
                <Statistic
                  value={data.empty_docs.length + data.stale_docs.length}
                  suffix="篇"
                  styles={{ content: { fontSize: 22, fontWeight: 700, color: '#1F2329', marginTop: 4 } }}
                />
                <div className="mt-1 text-[10.5px] text-[#8F959E]">
                  空切片 {data.empty_docs.length} · 超 90 天 {data.stale_docs.length}
                </div>
              </div>
            </Col>
          </Row>

          {/* Actionable Recommendations */}
          <div className="rounded-lg bg-[#F8F9FB] px-4 py-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#1F2329]">
              <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
              治理建议
            </div>
            <ul className="m-0 list-none space-y-1.5 p-0 text-[#4E5969]">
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
            <Alert
              type="warning"
              showIcon
              icon={<Copy className="h-3.5 w-3.5" />}
              title={`检测到 ${data.duplicate_groups.length} 组疑似多版本重复文档（建议保留最新一版，避免问答引用过期条款）`}
              description={
                <div className="mt-2 divide-y divide-[#EAECEF] rounded-md bg-white px-3">
                  {data.duplicate_groups.map((grp, i) => (
                    <div key={i} className="py-2">
                      <div className="font-medium text-[#1F2329]">主题：{grp.normalized_name}</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {grp.docs.map((d) => (
                          <Tag key={d.id} variant="filled" className="m-0 text-[11px]">
                            {d.filename}
                          </Tag>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              }
            />
          )}

          {/* Empty / Failed Docs */}
          {data.empty_docs.length > 0 && (
            <Alert
              type="error"
              showIcon
              icon={<AlertTriangle className="h-3.5 w-3.5" />}
              title={`空切片或解析异常文档（${data.empty_docs.length} 篇）`}
              description={
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {data.empty_docs.map((d) => (
                    <Tag key={d.id} color="error" variant="filled" className="m-0 text-[11px]">
                      {d.filename} ({d.status})
                    </Tag>
                  ))}
                </div>
              }
            />
          )}

          {/* 30-Day Citation Popularity & Zero-Hit Analytics */}
          {analytics && analytics.total_docs > 0 && (
            <div>
              <Divider className="my-3" />
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1F2329]">
                  <Flame className="h-3.5 w-3.5 text-[#0D9468]" />
                  <span>近 30 日制度引用热度与利用率</span>
                </div>
                <Space size={8} className="text-[11px]">
                  <Tag color="success" variant="filled" className="m-0">
                    利用率 {analytics.utilization_pct}%（{analytics.cited_docs_count}/{analytics.total_docs} 篇）
                  </Tag>
                  <span className="text-[#646A73]">累计命中 {analytics.total_citations_30d} 次</span>
                </Space>
              </div>

              {analytics.top_cited_docs.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-[#646A73]">
                    高频引用核心制度 TOP {analytics.top_cited_docs.length}
                  </div>
                  {analytics.top_cited_docs.map((doc) => {
                    const maxHits = Math.max(1, analytics.top_cited_docs[0]?.citations_30d || 1)
                    const pct = Math.max(8, Math.round((doc.citations_30d / maxHits) * 100))
                    return (
                      <div key={doc.id} className="rounded-md bg-[#F8F9FB] px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-[#1F2329]">{doc.filename}</span>
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-[#0D9468]">
                            {doc.citations_30d} 次引用
                          </span>
                        </div>
                        <Progress
                          percent={pct}
                          size="small"
                          showInfo={false}
                          strokeColor="#0D9468"
                          className="mt-1 mb-0"
                        />
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="rounded-md bg-[#F8F9FB] px-3 py-2.5 text-[11px] text-[#8F959E]">
                  近 30 日暂无对话引用该知识库文档，可在工作台测试提问或关联至部门助手。
                </div>
              )}

              {analytics.zero_hit_docs.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  <div className="text-[11px] font-medium text-[#646A73]">
                    近 30 日零引用文档（{analytics.zero_hit_docs_count} 篇，可检查标题清晰度或清理过期归档）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {analytics.zero_hit_docs.slice(0, 10).map((doc) => (
                      <Tag key={doc.id} variant="filled" className="m-0 text-[11px]">
                        {doc.filename}
                      </Tag>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  )
}
