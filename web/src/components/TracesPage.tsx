import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  BookMarked,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Download,
  FlaskConical,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Terminal,
  User,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'
import {
  AgentItem,
  ObservabilitySettings,
  SessionItem,
  TraceItem,
  TraceSpan,
  apiJSON,
  formatMs,
} from '../lib/api'
import { buildTracesExportCSV, computeCacheHitSummary, isSlowTrace, summarizeSpanBreakdown } from '../lib/traceAnalytics'
import { paginateItems } from '../lib/pagination'
import { BrandIcon, Pagination, SearchableSelect, detectChannelBrand } from './ui'

interface Props {
  agents: AgentItem[]
  initialSessionId?: string
  onClearInitialSession?: () => void
  onOpenSessionInChat?: (sessionId: string, agentId: string) => void
}

interface TraceSummary {
  count: number
  ttft_p50_ms: number
  ttft_p90_ms: number
  ttft_p99_ms: number
  duration_p50_ms: number
  duration_p90_ms: number
  duration_p99_ms: number
  credits_used: number
}

const SPAN_BADGE: Record<string, { label: string; bg: string; text: string; bar: string }> = {
  AGENT: { label: 'AGENT', bg: 'bg-[#EEF7F3]', text: 'text-[#0B7A56]', bar: '#0D9468' },
  USER: { label: 'USER', bg: 'bg-emerald-50', text: 'text-emerald-700', bar: '#059669' },
  SYSTEM: { label: 'SYSTEM', bg: 'bg-slate-100', text: 'text-slate-600', bar: '#64748B' },
  LLM: { label: 'LLM', bg: 'bg-violet-50', text: 'text-violet-700', bar: '#7C3AED' },
  TOOL: { label: 'TOOL', bg: 'bg-amber-50', text: 'text-amber-700', bar: '#F59E0B' },
  MCP: { label: 'MCP', bg: 'bg-cyan-50', text: 'text-cyan-700', bar: '#0891B2' },
  APPROVAL: { label: '确认/审批', bg: 'bg-rose-50', text: 'text-rose-700', bar: '#E11D48' },
  SUBAGENT: { label: '子专家', bg: 'bg-indigo-50', text: 'text-indigo-700', bar: '#6366F1' },
  COMPACTION: { label: '压缩', bg: 'bg-sky-50', text: 'text-sky-700', bar: '#0284C7' },
}

export default function TracesPage({
  agents,
  initialSessionId,
  onClearInitialSession,
  onOpenSessionInChat,
}: Props) {
  const [mode, setMode] = useState<'trace' | 'session'>('trace')
  const [traces, setTraces] = useState<TraceItem[]>([])
  const [summary, setSummary] = useState<TraceSummary>({
    count: 0,
    ttft_p50_ms: 0,
    ttft_p90_ms: 0,
    ttft_p99_ms: 0,
    duration_p50_ms: 0,
    duration_p90_ms: 0,
    duration_p99_ms: 0,
    credits_used: 0,
  })
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [loading, setLoading] = useState(false)

  // Filters
  const [agentId, setAgentId] = useState('')
  const [userId, setUserId] = useState('')
  const [sessionId, setSessionId] = useState(initialSessionId || '')
  const [traceId, setTraceId] = useState('')
  const [channelFilter, setChannelFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | 'success' | 'error'>('')
  const [feedbackFilter, setFeedbackFilter] = useState<'' | 'up' | 'down'>('')
  const [slowOnly, setSlowOnly] = useState(false)
  const [hitlOnly, setHitlOnly] = useState(false)
  const [subagentOnly, setSubagentOnly] = useState(false)
  const [compactionOnly, setCompactionOnly] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false)
  const [tracePage, setTracePage] = useState(1)
  const [tracePageSize, setTracePageSize] = useState(15)
  const [sessionPage, setSessionPage] = useState(1)
  const [sessionPageSize, setSessionPageSize] = useState(15)

  // Promote Trace -> Eval Suite Case modal (Trace -> Regression Flywheel)
  const [showPromoteModal, setShowPromoteModal] = useState(false)
  const [evalSuites, setEvalSuites] = useState<Array<{ id: string; name: string; description: string; agent_id: string; model_provider_id: string; cases: any[] }>>([])
  const [promoteSuiteId, setPromoteSuiteId] = useState('')
  const [promoteCaseName, setPromoteCaseName] = useState('')
  const [promotePrompt, setPromotePrompt] = useState('')
  const [promoteMustContain, setPromoteMustContain] = useState('')
  const [promoteMustNotContain, setPromoteMustNotContain] = useState('')
  const [promoting, setPromoting] = useState(false)
  const [promoteToast, setPromoteToast] = useState('')

  // Promote Trace -> Standard Golden FAQ in KB
  const [showFaqModal, setShowFaqModal] = useState(false)
  const [faqKBs, setFaqKBs] = useState<Array<{ id: string; name: string; kb_type?: string }>>([])
  const [faqKbId, setFaqKbId] = useState('')
  const [faqQuestion, setFaqQuestion] = useState('')
  const [faqAnswer, setFaqAnswer] = useState('')
  const [savingFaq, setSavingFaq] = useState(false)

  async function openPromoteToFaq(tr: TraceItem) {
    setFaqQuestion((tr.input_text || '').trim())
    setFaqAnswer((tr.output_text || '').trim())
    setShowFaqModal(true)
    try {
      const res = await apiJSON<{ items: Array<{ id: string; name: string; kb_type?: string }> }>('/api/v1/knowledge-bases')
      const items = res.items || []
      setFaqKBs(items)
      if (items.length > 0 && !faqKbId) {
        const preferred = items.find((k) => k.kb_type === 'faq') || items[0]
        setFaqKbId(preferred.id)
      }
    } catch {}
  }

  async function submitPromoteToFaq() {
    if (!faqKbId || !faqQuestion.trim() || !faqAnswer.trim()) return
    setSavingFaq(true)
    try {
      await apiJSON(`/api/v1/knowledge-bases/${encodeURIComponent(faqKbId)}/faq/entries`, {
        method: 'POST',
        body: JSON.stringify({
          standard_question: faqQuestion.trim(),
          similar_questions: [],
          negative_questions: [],
          answers: [faqAnswer.trim()],
        }),
      })
      setShowFaqModal(false)
      setPromoteToast('已固化为标准 FAQ 并向量化（后续全员享 1.25x 优先召回）')
      setTimeout(() => setPromoteToast(''), 4000)
    } catch (e: any) {
      setPromoteToast('固化 FAQ 失败：' + (e?.message || '请确认拥有该知识库权限'))
      setTimeout(() => setPromoteToast(''), 4000)
    } finally {
      setSavingFaq(false)
    }
  }

  // Waterfall detail view
  const [detail, setDetail] = useState<TraceItem | null>(null)
  const [spanFilter, setSpanFilter] = useState<'ALL' | 'LLM' | 'TOOL'>('ALL')
  const [selectedSpanId, setSelectedSpanId] = useState<string>('__root__')
  const [inspectorTab, setInspectorTab] = useState<'io' | 'attrs'>('io')
  const [copiedKey, setCopiedKey] = useState('')

  // External Observability (OTLP / Langfuse) Modal
  const [showObsModal, setShowObsModal] = useState(false)
  const [obsCfg, setObsCfg] = useState<ObservabilitySettings>({
    otlp_enabled: false,
    otlp_endpoint: 'http://127.0.0.1:4318',
    otlp_service_name: 'corpdock-server',
    langfuse_enabled: false,
    langfuse_host: 'http://127.0.0.1:3000',
    langfuse_public_key: '',
    langfuse_secret_key: '',
  })
  const [obsNotice, setObsNotice] = useState('')

  async function openObsModal() {
    setShowObsModal(true)
    setObsNotice('')
    try {
      const cfg = await apiJSON<ObservabilitySettings>('/api/v1/observability/settings')
      setObsCfg(cfg)
    } catch {
      // ignore
    }
  }

  async function saveObs(testAfter: boolean) {
    await apiJSON('/api/v1/observability/settings', {
      method: 'PUT',
      body: JSON.stringify(obsCfg),
    })
    if (testAfter) {
      const res = await apiJSON<Record<string, any>>('/api/v1/observability/test', {
        method: 'POST',
        body: JSON.stringify(obsCfg),
      })
      setObsNotice(JSON.stringify(res))
    } else {
      setObsNotice('外部监控导出配置已保存到 PostgreSQL（下次对话即时生效）')
    }
  }

  useEffect(() => {
    if (initialSessionId) {
      setSessionId(initialSessionId)
      setMode('trace')
      fetchTraces({ session_id: initialSessionId })
      onClearInitialSession?.()
    }
  }, [initialSessionId])

  async function fetchTraces(override?: {
    agent_id?: string
    user_id?: string
    session_id?: string
    trace_id?: string
  }) {
    setLoading(true)
    try {
      const qs = new URLSearchParams()
      const a = override?.agent_id ?? agentId
      const u = override?.user_id ?? userId
      const s = override?.session_id ?? sessionId
      const t = override?.trace_id ?? traceId
      if (a) qs.set('agent_id', a)
      if (u) qs.set('user_id', u)
      if (s) qs.set('session_id', s)
      if (t) qs.set('trace_id', t)
      const [trRes, sessRes] = await Promise.all([
        apiJSON<{ items: TraceItem[]; summary: TraceSummary }>(`/api/v1/traces?${qs.toString()}`),
        apiJSON<{ items: SessionItem[] }>('/api/v1/sessions'),
      ])
      setTraces(trRes.items || [])
      if (trRes.summary) setSummary(trRes.summary)
      setSessions(sessRes.items || [])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchTraces().catch(() => {})
  }, [])

  async function openTraceDetail(id: string) {
    const res = await apiJSON<TraceItem>(`/api/v1/traces/${id}`)
    setDetail(res)
    setSpanFilter('ALL')
    setSelectedSpanId('__root__')
    setInspectorTab('io')
  }

  function resetFilters() {
    setAgentId('')
    setUserId('')
    setSessionId('')
    setTraceId('')
    setChannelFilter('')
    setStatusFilter('')
    setFeedbackFilter('')
    setSlowOnly(false)
    setHitlOnly(false)
    setSubagentOnly(false)
    setCompactionOnly(false)
    setKeyword('')
    fetchTraces({ agent_id: '', user_id: '', session_id: '', trace_id: '' })
  }

  async function openPromoteToEval(tr: TraceItem) {
    setPromoteCaseName(`Trace 回归 · ${tr.id.slice(0, 12)}`)
    setPromotePrompt(tr.input_text || '')
    setPromoteMustContain('')
    setPromoteMustNotContain('')
    setShowPromoteModal(true)
    try {
      const res = await apiJSON<{ items: any[] }>('/api/v1/evals/suites')
      const list = res.items || []
      setEvalSuites(list)
      if (list.length > 0) setPromoteSuiteId(list[0].id)
    } catch {
      setEvalSuites([])
    }
  }

  async function submitPromoteToEval() {
    const target = evalSuites.find((s) => s.id === promoteSuiteId)
    if (!target || !promotePrompt.trim()) return
    setPromoting(true)
    try {
      const splitTokens = (raw: string) =>
        raw
          .split(/[,，\n]/)
          .map((x) => x.trim())
          .filter(Boolean)
      const nextCase = {
        id: `case-tr-${Date.now().toString(36).slice(-4)}`,
        name: promoteCaseName.trim() || 'Trace 沉淀用例',
        prompt: promotePrompt.trim(),
        test_user_id: detail?.user_id || '',
        must_contain: splitTokens(promoteMustContain),
        must_not_contain: splitTokens(promoteMustNotContain),
      }
      const mergedCases = [...(target.cases || []), nextCase]
      await apiJSON(`/api/v1/evals/suites/${target.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: target.name,
          description: target.description || '',
          agent_id: target.agent_id || '',
          model_provider_id: target.model_provider_id || '',
          cases: mergedCases,
        }),
      })
      setShowPromoteModal(false)
      setPromoteToast(`已沉淀至评测集「${target.name}」（共 ${mergedCases.length} 条用例）`)
      setTimeout(() => setPromoteToast(''), 4000)
    } catch (e: any) {
      setPromoteToast(`沉淀失败：${e?.message || '需部门主管或超管权限'}`)
      setTimeout(() => setPromoteToast(''), 4000)
    } finally {
      setPromoting(false)
    }
  }

  const filteredTraces = traces.filter((tr) => {
    if (channelFilter && (tr.channel || 'web') !== channelFilter) return false
    if (statusFilter === 'success' && tr.status !== 'success') return false
    if (statusFilter === 'error' && tr.status === 'success') return false
    if (feedbackFilter && tr.feedback_rating !== feedbackFilter) return false
    if (slowOnly && !isSlowTrace(tr.duration_ms)) return false
    if (hitlOnly && !tr.has_approval) return false
    if (subagentOnly && !tr.has_subagent) return false
    if (compactionOnly && !tr.has_compaction) return false
    if (keyword.trim()) {
      const q = keyword.trim().toLowerCase()
      const hay = `${tr.input_text || ''} ${tr.output_text || ''} ${tr.id || ''} ${tr.model_id || ''} ${tr.agent_name || ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  function exportFilteredTracesCSV() {
    const csv = buildTracesExportCSV(filteredTraces)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-traces-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  function copyText(key: string, text: string) {
    navigator.clipboard.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(''), 1500)
  }

  // ==================== WATERFALL DETAIL VIEW ====================
  if (detail) {
    const totalMs = Math.max(detail.duration_ms || 1, 1)
    const rawSpans: TraceSpan[] = Array.isArray(detail.spans) ? detail.spans : []
    const visibleSpans = rawSpans.filter((sp) => {
      if (spanFilter === 'ALL') return true
      return sp.kind === spanFilter
    })

    const selectedSpan: TraceSpan | null =
      selectedSpanId === '__root__'
        ? null
        : rawSpans.find((sp) => sp.id === selectedSpanId) || null

    const timelineTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(totalMs * r))

    return (
      <div className="flex h-full flex-col bg-[#F5F7FA]">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-6 py-3.5">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setDetail(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA] hover:text-[#1D2129]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回对话记录
            </button>
            <div className="h-4 w-px bg-[#E5E7EB]" />
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-[#1D2129]">{detail.id}</span>
              <button
                type="button"
                onClick={() => copyText('tid', detail.id)}
                className="text-[#86909C] hover:text-[#0B7A56]"
                title="复制 TraceId"
                aria-label="复制 TraceId"
              >
                {copiedKey === 'tid' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  detail.status === 'success'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-rose-50 text-rose-700'
                }`}
              >
                {detail.status === 'success' ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <XCircle className="h-3 w-3" />
                )}
                {detail.status === 'success' ? '执行成功' : detail.status}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-[#4E5969]">
            <span>
              智能体：<strong className="font-medium text-[#1D2129]">{detail.agent_name || detail.agent_id}</strong>
            </span>
            <span>
              耗时：<strong className="font-mono text-[#1D2129]">{formatMs(detail.duration_ms)}</strong>
            </span>
            <span>
              首字 TTFT：<strong className="font-mono text-[#1D2129]">{formatMs(detail.first_token_ms)}</strong>
            </span>
            <button
              type="button"
              onClick={() => copyText('diag_json', JSON.stringify(detail, null, 2))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              {copiedKey === 'diag_json' ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
              {copiedKey === 'diag_json' ? '已复制 JSON' : '复制诊断包'}
            </button>
            <button
              type="button"
              onClick={() => openPromoteToEval(detail)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
            >
              <FlaskConical className="h-3 w-3" />
              沉淀为评测用例
            </button>
            <button
              type="button"
              onClick={() => openPromoteToFaq(detail)}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100/80"
            >
              <BookMarked className="h-3 w-3" />
              固化为标准 FAQ
            </button>
            {promoteToast && (
              <span className="rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56]">
                {promoteToast}
              </span>
            )}
            <span>
              模型/版本：<strong className="font-mono text-[#1D2129]">{detail.model_id || 'default'} ({detail.version_tag || 'V1.0'})</strong>
            </span>
            <span>
              Tokens：<strong className="font-mono text-[#1D2129]">{detail.tokens_used}</strong>
              {(detail.prompt_tokens || detail.completion_tokens) ? (
                <span className="ml-1 font-mono text-[10px] text-[#86909C]">
                  ({detail.prompt_tokens || 0} in / {detail.completion_tokens || 0} out)
                </span>
              ) : null}
            </span>
            {(() => {
              const spanCached = rawSpans.reduce((acc, s) => acc + Number(s.cached_tokens || 0), 0)
              const cacheInfo = computeCacheHitSummary(detail.prompt_tokens, detail.cached_tokens || spanCached)
              if (cacheInfo.cachedTokens <= 0) return null
              return (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2 py-0.5 font-mono text-[11px] font-medium text-[#0B7A56]">
                  ⚡ KV 缓存 {cacheInfo.cachedTokens.toLocaleString()} tok
                  {cacheInfo.hitPct > 0 ? ` (${cacheInfo.hitPct}%)` : ''}
                </span>
              )
            })()}
            <span>
              积分消耗：<strong className="font-mono text-[#0B7A56]">{detail.cost_credits.toFixed(4)}</strong>
            </span>
            {onOpenSessionInChat && (
              <button
                onClick={() => onOpenSessionInChat(detail.session_id, detail.agent_id)}
                className="rounded-lg bg-[#EEF7F3] px-2.5 py-1 text-xs font-medium text-[#0B7A56] hover:bg-[#DFF0E8]"
              >
                在工作台打开会话
              </button>
            )}
            {detail.session_id && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const bundle = await apiJSON<Record<string, any>>(
                      `/api/v1/sessions/${encodeURIComponent(detail.session_id)}/debug-bundle`,
                    )
                    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8;' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `corpdock-debug-${detail.session_id}.json`
                    a.click()
                    URL.revokeObjectURL(url)
                  } catch {}
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                title="一键下载该会话完整零密钥运行诊断包（含上下文快照、审批流与轨迹，自动脱敏）"
              >
                <Download className="h-3 w-3" />
                会话诊断包
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const blob = new Blob([JSON.stringify(detail, null, 2)], { type: 'application/json;charset=utf-8;' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `corpdock-trace-${detail.id}.json`
                a.click()
                URL.revokeObjectURL(url)
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
              title="导出完整 Trace 诊断 JSON（含全部 Span 与耗时明细）"
            >
              <Download className="h-3 w-3" />
              导出 JSON
            </button>
          </div>
        </div>

        {/* Span Category Latency Attribution Bar (Sprint 79) */}
        {(() => {
          const bd = summarizeSpanBreakdown(totalMs, rawSpans)
          return (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F3F5] bg-[#FAFAFB] px-5 py-2.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium text-[#4E5969]">耗时归因：</span>
                <span className="inline-flex items-center gap-1 text-[#1D2129]">
                  <span className="h-2 w-2 rounded-full bg-[#0D9468]" />
                  LLM 推理 <strong>{formatMs(bd.llmMs)}</strong> ({bd.llmPct}%)
                </span>
                <span className="inline-flex items-center gap-1 text-[#1D2129]">
                  <span className="h-2 w-2 rounded-full bg-[#4F46E5]" />
                  工具/RAG <strong>{formatMs(bd.toolMs)}</strong> ({bd.toolPct}%)
                </span>
                <span className="inline-flex items-center gap-1 text-[#71717A]">
                  <span className="h-2 w-2 rounded-full bg-[#CBD5E1]" />
                  调度与网络 {formatMs(bd.otherMs)} ({bd.otherPct}%)
                </span>
              </div>
              <div className="flex items-center gap-2">
                {bd.slowestSpan && (
                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[10.5px] text-amber-800">
                    最慢节点：{bd.slowestSpan.name} ({formatMs(bd.slowestSpan.duration_ms)})
                  </span>
                )}
                <div className="hidden h-2 w-32 overflow-hidden rounded-full bg-[#E5E7EB] sm:flex">
                  <div className="h-full bg-[#0D9468]" style={{ width: `${bd.llmPct}%` }} />
                  <div className="h-full bg-[#4F46E5]" style={{ width: `${bd.toolPct}%` }} />
                  <div className="h-full bg-[#CBD5E1]" style={{ width: `${bd.otherPct}%` }} />
                </div>
              </div>
            </div>
          )
        })()}

        {/* 2-pane Waterfall + Inspector */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-5 lg:grid-cols-12">
          {/* Left: Span Tree & Waterfall */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white lg:col-span-7">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[#1D2129]">调用链路瀑布图 (Trace Waterfall)</span>
                <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[11px] text-[#4E5969]">
                  {rawSpans.length + 1} Spans
                </span>
              </div>
              <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-[11px]">
                {(['ALL', 'LLM', 'TOOL'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setSpanFilter(f)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      spanFilter === f
                        ? 'bg-white text-[#0B7A56] shadow-xs'
                        : 'text-[#4E5969] hover:text-[#1D2129]'
                    }`}
                  >
                    {f === 'ALL' ? '全部' : f === 'LLM' ? 'LLM 调用' : '工具执行'}
                  </button>
                ))}
              </div>
            </div>

            {/* Timeline Axis Header */}
            <div className="grid grid-cols-12 border-b border-[#F2F3F5] bg-[#FAFAFB] px-4 py-2 text-[10px] font-medium text-[#86909C]">
              <div className="col-span-6">Span 节点 / 类型</div>
              <div className="col-span-6 flex justify-between font-mono">
                {timelineTicks.map((t, i) => (
                  <span key={i}>{formatMs(t)}</span>
                ))}
              </div>
            </div>

            <div className="flex-1 divide-y divide-[#F2F3F5] overflow-y-auto">
              {/* Root Agent Span */}
              <button
                onClick={() => setSelectedSpanId('__root__')}
                className={`grid w-full grid-cols-12 items-center px-4 py-2.5 text-left transition ${
                  selectedSpanId === '__root__' ? 'bg-[#EEF7F3]/70' : 'hover:bg-[#F7F8FA]'
                }`}
              >
                <div className="col-span-6 flex items-center gap-2 pr-2">
                  <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B7A56]">
                    AGENT
                  </span>
                  <span className="truncate text-xs font-semibold text-[#1D2129]">
                    {detail.agent_name || 'Agent Run'}
                  </span>
                </div>
                <div className="col-span-6 flex items-center gap-2">
                  <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-[#F2F3F5]">
                    <div
                      className="absolute inset-y-0 left-0 rounded-full bg-[#0D9468]"
                      style={{ width: '100%' }}
                    />
                  </div>
                  <span className="w-14 text-right font-mono text-[11px] font-medium text-[#4E5969]">
                    {formatMs(totalMs)}
                  </span>
                </div>
              </button>

              {/* Child Spans */}
              {visibleSpans.map((sp) => {
                const style = SPAN_BADGE[sp.kind] || SPAN_BADGE.SYSTEM
                const leftPct = Math.min(96, Math.max(0, (sp.start_ms / totalMs) * 100))
                const widthPct = Math.max(3, Math.min(100 - leftPct, ((sp.duration_ms || 15) / totalMs) * 100))
                const active = selectedSpanId === sp.id
                return (
                  <button
                    key={sp.id}
                    onClick={() => setSelectedSpanId(sp.id)}
                    className={`grid w-full grid-cols-12 items-center px-4 py-2.5 text-left transition ${
                      active ? 'bg-[#EEF7F3]/70' : 'hover:bg-[#F7F8FA]'
                    }`}
                  >
                    <div className="col-span-6 flex items-center gap-2 pl-4 pr-2">
                      <span className="h-3 w-3 shrink-0 border-b border-l border-[#D1D5DB]" />
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${style.bg} ${style.text}`}
                      >
                        {style.label}
                      </span>
                      <span className="truncate text-xs text-[#1D2129]">{sp.name}</span>
                      {Number(sp.cached_tokens || 0) > 0 && Number(sp.prompt_tokens || 0) > 0 && (
                        <span
                          className="shrink-0 rounded bg-[#EEF7F3] px-1 py-0.5 font-mono text-[9.5px] font-medium text-[#0B7A56]"
                          title={`本步 KV 缓存命中 ${Number(sp.cached_tokens).toLocaleString()} / ${Number(sp.prompt_tokens).toLocaleString()} prompt tokens`}
                        >
                          ⚡{Math.min(100, Math.round((Number(sp.cached_tokens) / Number(sp.prompt_tokens)) * 100))}%
                        </span>
                      )}
                    </div>
                    <div className="col-span-6 flex items-center gap-2">
                      <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-[#F2F3F5]">
                        <div
                          className="absolute inset-y-0 rounded-full"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: style.bar,
                          }}
                        />
                      </div>
                      <span className="w-14 text-right font-mono text-[11px] text-[#4E5969]">
                        {formatMs(sp.duration_ms)}
                      </span>
                    </div>
                  </button>
                )
              })}
              {visibleSpans.length === 0 && (
                <div className="py-10 text-center text-xs text-[#86909C]">当前筛选条件下没有子 Span</div>
              )}
            </div>
          </div>

          {/* Right: Span Detail Inspector */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white lg:col-span-5">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-4 py-3">
              <div className="flex items-center gap-2 min-w-0">
                {selectedSpan ? (
                  <>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        (SPAN_BADGE[selectedSpan.kind] || SPAN_BADGE.SYSTEM).bg
                      } ${(SPAN_BADGE[selectedSpan.kind] || SPAN_BADGE.SYSTEM).text}`}
                    >
                      {selectedSpan.kind}
                    </span>
                    <span className="truncate text-xs font-semibold text-[#1D2129]">{selectedSpan.name}</span>
                  </>
                ) : (
                  <>
                    <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B7A56]">
                      AGENT
                    </span>
                    <span className="truncate text-xs font-semibold text-[#1D2129]">
                      单轮对话完整上下文 (Root Span)
                    </span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 gap-1 text-xs">
                <button
                  onClick={() => setInspectorTab('io')}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 font-medium ${
                    inspectorTab === 'io'
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : 'text-[#4E5969] hover:bg-[#F7F8FA]'
                  }`}
                >
                  输入/输出
                </button>
                <button
                  onClick={() => setInspectorTab('attrs')}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 font-medium ${
                    inspectorTab === 'attrs'
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : 'text-[#4E5969] hover:bg-[#F7F8FA]'
                  }`}
                >
                  属性元数据
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {inspectorTab === 'io' ? (
                <>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D2129]">
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                          输入
                        </span>
                        Input Payload
                      </span>
                      <button
                        onClick={() =>
                          copyText('in', selectedSpan ? selectedSpan.input : detail.input_text)
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-[#86909C] hover:text-[#0B7A56]"
                      >
                        {copiedKey === 'in' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        复制
                      </button>
                    </div>
                    <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 font-mono text-xs leading-relaxed text-[#1D2129]">
                      {(selectedSpan ? selectedSpan.input : detail.input_text) || '(空)'}
                    </pre>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D2129]">
                        <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                          输出
                        </span>
                        Output Result
                      </span>
                      <button
                        onClick={() =>
                          copyText('out', selectedSpan ? selectedSpan.output : detail.output_text)
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-[#86909C] hover:text-[#0B7A56]"
                      >
                        {copiedKey === 'out' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        复制
                      </button>
                    </div>
                    <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 font-mono text-xs leading-relaxed text-[#1D2129]">
                      {(selectedSpan ? selectedSpan.output : detail.output_text) || '(空)'}
                    </pre>
                  </div>
                </>
              ) : (
                <div className="divide-y divide-[#F2F3F5] rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] text-xs">
                  {[
                    ['Trace ID', detail.id],
                    ['Session ID', detail.session_id],
                    ['Span ID', selectedSpan ? selectedSpan.id : 'root'],
                    ['Span Kind', selectedSpan ? selectedSpan.kind : 'AGENT'],
                    ['智能体', `${detail.agent_name} (${detail.agent_id})`],
                    ['触发用户', detail.user_id],
                    ['来源渠道', detail.channel],
                    ['开始偏移', selectedSpan ? formatMs(selectedSpan.start_ms) : '0ms'],
                    ['耗时', formatMs(selectedSpan ? selectedSpan.duration_ms : detail.duration_ms)],
                    ['首字延迟 TTFT', formatMs(detail.first_token_ms)],
                    ['Token 消耗', `${detail.tokens_used}`],
                    ['积分消耗', `${detail.cost_credits.toFixed(4)} 积分`],
                    ['记录时间', new Date(detail.created_at).toLocaleString()],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between px-3.5 py-2">
                      <span className="text-[#86909C]">{k}</span>
                      <span className="font-mono text-[#1D2129]">{v}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Promote Trace -> Eval Suite Case Modal */}
        {showFaqModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
            <div className="w-full max-w-lg rounded-2xl border border-[#EAECEF] bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-3.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                  <BookMarked className="h-4 w-4 text-[#0D9468]" />
                  固化生产问答为标准 FAQ 知识
                </div>
                <button
                  type="button"
                  onClick={() => setShowFaqModal(false)}
                  aria-label="关闭固化 FAQ 弹窗"
                  className="text-[#86909C] hover:text-[#1D2129]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div>
                  <label htmlFor="trace-faq-kb" className="mb-1 block font-medium text-[#4E5969]">
                    写入目标知识库 *
                  </label>
                  <select
                    id="trace-faq-kb"
                    name="trace_faq_kb_id"
                    value={faqKbId}
                    onChange={(e) => setFaqKbId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                  >
                    {faqKBs.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.name} {k.kb_type === 'faq' ? '（FAQ 专库）' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="trace-faq-q" className="mb-1 block font-medium text-[#4E5969]">
                    标准问题 *
                  </label>
                  <input
                    id="trace-faq-q"
                    name="trace_faq_question"
                    value={faqQuestion}
                    onChange={(e) => setFaqQuestion(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
                  />
                </div>
                <div>
                  <label htmlFor="trace-faq-a" className="mb-1 block font-medium text-[#4E5969]">
                    官方标准回答（可微调校准）*
                  </label>
                  <textarea
                    id="trace-faq-a"
                    name="trace_faq_answer"
                    rows={5}
                    value={faqAnswer}
                    onChange={(e) => setFaqAnswer(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E7EB] p-2.5 text-xs leading-relaxed text-[#1D2129]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3">
                <button
                  type="button"
                  onClick={() => setShowFaqModal(false)}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs text-[#4E5969] hover:bg-[#F7F8FA]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingFaq || !faqKbId || !faqQuestion.trim() || !faqAnswer.trim()}
                  onClick={submitPromoteToFaq}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  {savingFaq ? '向量化入库中...' : '确认固化入库'}
                </button>
              </div>
            </div>
          </div>
        )}

        {showPromoteModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
            onClick={() => setShowPromoteModal(false)}
          >
            <div
              className="w-full max-w-lg rounded-2xl border border-[#E5E7EB] bg-white shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-3.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                  <FlaskConical className="h-4 w-4 text-[#0D9468]" />
                  沉淀生产 Trace 为回归评测用例
                </div>
                <button
                  type="button"
                  onClick={() => setShowPromoteModal(false)}
                  aria-label="关闭沉淀评测用例弹窗"
                  className="text-[#86909C] hover:text-[#1D2129]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div>
                  <label htmlFor="trace-promote-suite" className="mb-1 block font-medium text-[#4E5969]">
                    目标回归评测集 *
                  </label>
                  <select
                    id="trace-promote-suite"
                    name="promote_suite_id"
                    value={promoteSuiteId}
                    onChange={(e) => setPromoteSuiteId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129]"
                  >
                    {evalSuites.length === 0 && <option value="">暂无可用评测集（请先到工具箱→回归评测新建）</option>}
                    {evalSuites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}（现有 {s.cases?.length || 0} 条）
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="trace-promote-case-name" className="mb-1 block font-medium text-[#4E5969]">
                    用例名称
                  </label>
                  <input
                    id="trace-promote-case-name"
                    name="promote_case_name"
                    value={promoteCaseName}
                    onChange={(e) => setPromoteCaseName(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
                  />
                </div>
                <div>
                  <label htmlFor="trace-promote-prompt" className="mb-1 block font-medium text-[#4E5969]">
                    测试提问 (Prompt) *
                  </label>
                  <textarea
                    id="trace-promote-prompt"
                    name="promote_prompt"
                    rows={3}
                    value={promotePrompt}
                    onChange={(e) => setPromotePrompt(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E7EB] p-2.5 text-xs text-[#1D2129]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="trace-promote-must-contain" className="mb-1 block font-medium text-[#4E5969]">
                      必须包含关键词（逗号分隔）
                    </label>
                    <input
                      id="trace-promote-must-contain"
                      name="promote_must_contain"
                      value={promoteMustContain}
                      onChange={(e) => setPromoteMustContain(e.target.value)}
                      placeholder="如：550元, 财务审批"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
                    />
                  </div>
                  <div>
                    <label htmlFor="trace-promote-must-not-contain" className="mb-1 block font-medium text-[#4E5969]">
                      禁止出现关键词（防幻觉/防泄密）
                    </label>
                    <input
                      id="trace-promote-must-not-contain"
                      name="promote_must_not_contain"
                      value={promoteMustNotContain}
                      onChange={(e) => setPromoteMustNotContain(e.target.value)}
                      placeholder="如：底价, 薪资表"
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#1D2129]"
                    />
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3">
                <button
                  type="button"
                  onClick={() => setShowPromoteModal(false)}
                  className="rounded-lg border border-[#E5E7EB] px-3.5 py-1.5 text-xs text-[#4E5969]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={promoting || !promoteSuiteId || !promotePrompt.trim()}
                  onClick={submitPromoteToEval}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  {promoting ? '写入中...' : '追加到评测集'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ==================== LIST VIEW (TRACE / SESSION) ====================
  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      {/* Page Header + Trace/Session Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#1D2129]">对话记录与会话追踪</h1>
          <p className="mt-0.5 text-xs text-[#86909C]">
            全链路追踪每次智能体调用的思考过程、工具入参/出参、沙箱耗时与积分消耗，支持按 Trace 瀑布图深度下钻排查。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5 text-xs">
            <button
              onClick={() => setMode('trace')}
              className={`rounded-md px-3.5 py-1.5 font-medium transition ${
                mode === 'trace'
                  ? 'bg-[#0D9468] text-white shadow-xs'
                  : 'text-[#4E5969] hover:text-[#1D2129]'
              }`}
            >
              Trace（单轮对话）
            </button>
            <button
              onClick={() => setMode('session')}
              className={`rounded-md px-3.5 py-1.5 font-medium transition ${
                mode === 'session'
                  ? 'bg-[#0D9468] text-white shadow-xs'
                  : 'text-[#4E5969] hover:text-[#1D2129]'
              }`}
            >
              Session（任务会话）
            </button>
          </div>
          <button
            onClick={openObsModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
          >
            <Settings2 className="h-3.5 w-3.5" />
            外部监控接入 (OTLP / Langfuse)
          </button>
          <button
            onClick={() => fetchTraces()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {/* Clean Single-Row Primary Filter Bar + Collapsible Advanced Filters */}
      <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E95A2]" />
            <input
              id="traces-filter-keyword"
              name="keyword"
              aria-label="搜索问答关键词或模型"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索问答关键词 / 模型..."
              className="h-8 w-full rounded-lg border border-black/[0.11] bg-white pl-8 pr-3 text-xs text-[#1D2129] placeholder:text-[#86909C] focus:border-[#0D9468] focus:outline-none"
            />
          </div>
          <SearchableSelect
            id="traces-filter-agent"
            ariaLabel="按智能体筛选"
            size="sm"
            allowClear
            clearLabel="全部助手"
            placeholder="全部助手"
            searchPlaceholder="搜索助手..."
            className="w-40"
            value={agentId}
            onChange={(val) => setAgentId(val)}
            options={agents.map((a) => ({ value: a.id, label: a.name, sublabel: a.slug }))}
          />
          <SearchableSelect
            id="traces-filter-channel"
            ariaLabel="按来源渠道筛选"
            size="sm"
            searchable={false}
            className="w-36"
            value={channelFilter}
            onChange={(val) => setChannelFilter(val)}
            options={[
              { value: '', label: '全部渠道' },
              { value: 'web', label: 'Web 工作台', icon: <BrandIcon brand="web" size={14} /> },
              { value: 'feishu', label: '飞书', icon: <BrandIcon brand="feishu" size={14} /> },
              { value: 'dingtalk', label: '钉钉', icon: <BrandIcon brand="dingtalk" size={14} /> },
              { value: 'wecom', label: '企业微信', icon: <BrandIcon brand="wecom" size={14} /> },
              { value: 'openai_api', label: 'OpenAI API', icon: <BrandIcon brand="openai" size={14} /> },
              { value: 'cron', label: '定时自动化' },
              { value: 'eval', label: '回归评测' },
            ]}
          />
          <SearchableSelect
            id="traces-filter-status"
            ariaLabel="按执行状态筛选"
            size="sm"
            searchable={false}
            className="w-28"
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as any)}
            options={[
              { value: '', label: '全部状态' },
              { value: 'success', label: '仅看成功' },
              { value: 'error', label: '仅看异常' },
            ]}
          />
          <button
            type="button"
            onClick={() => setShowAdvancedFilters((v) => !v)}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
              showAdvancedFilters || userId || sessionId || traceId || feedbackFilter || slowOnly || hitlOnly || subagentOnly || compactionOnly
                ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                : 'border-black/[0.11] bg-white text-[#52525B] hover:border-black/[0.22]'
            }`}
          >
            高级筛选
            {(userId || sessionId || traceId || feedbackFilter || slowOnly || hitlOnly || subagentOnly || compactionOnly) && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#0D9468]" />
            )}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              disabled={filteredTraces.length === 0}
              onClick={exportFilteredTracesCSV}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
            >
              <Download className="h-3 w-3" />
              导出 CSV ({filteredTraces.length})
            </button>
            <button
              onClick={resetFilters}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA]"
            >
              <RotateCcw className="h-3 w-3" />
              重置
            </button>
            <button
              onClick={() => fetchTraces()}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white hover:bg-[#0B7A56]"
            >
              <Search className="h-3.5 w-3.5" />
              搜索
            </button>
          </div>
        </div>

        {showAdvancedFilters && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[#F0F1F3] pt-3">
            <input
              id="traces-filter-user"
              name="user_id"
              aria-label="按用户 ID 筛选"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="用户 ID (如 user-admin)"
              className="h-8 w-40 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] px-2.5 text-xs text-[#1D2129] placeholder:text-[#86909C] focus:border-[#0D9468] focus:bg-white focus:outline-none"
            />
            <input
              id="traces-filter-session"
              name="session_id"
              aria-label="按 Session ID 筛选"
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              placeholder="Session ID"
              className="h-8 w-44 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] px-2.5 font-mono text-xs text-[#1D2129] placeholder:text-[#86909C] focus:border-[#0D9468] focus:bg-white focus:outline-none"
            />
            <input
              id="traces-filter-trace"
              name="trace_id"
              aria-label="按 Trace ID 筛选"
              value={traceId}
              onChange={(e) => setTraceId(e.target.value)}
              placeholder="Trace ID"
              className="h-8 w-44 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] px-2.5 font-mono text-xs text-[#1D2129] placeholder:text-[#86909C] focus:border-[#0D9468] focus:bg-white focus:outline-none"
            />
            <select
              id="traces-filter-feedback"
              name="feedback"
              aria-label="按员工反馈筛选"
              value={feedbackFilter}
              onChange={(e) => setFeedbackFilter(e.target.value as any)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
            >
              <option value="">全部反馈</option>
              <option value="up">仅看 👍 点赞</option>
              <option value="down">仅看 👎 待改进</option>
            </select>
            <button
              type="button"
              onClick={() => setSlowOnly((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                slowOnly
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-amber-300 hover:text-amber-700'
              }`}
              title="筛选端到端耗时 ≥ 5 秒的慢调用记录"
            >
              <Clock className="h-3 w-3" />
              慢响应 (&gt;5s)
            </button>
            <button
              type="button"
              onClick={() => setHitlOnly((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                hitlOnly
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-rose-300 hover:text-rose-700'
              }`}
            >
              含人工确认
            </button>
            <button
              type="button"
              onClick={() => setSubagentOnly((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                subagentOnly
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                  : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-indigo-300 hover:text-indigo-700'
              }`}
            >
              含子专家委派
            </button>
            <button
              type="button"
              onClick={() => setCompactionOnly((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                compactionOnly
                  ? 'border-sky-300 bg-sky-50 text-sky-700'
                  : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-sky-300 hover:text-sky-700'
              }`}
            >
              含上下文压缩
            </button>
          </div>
        )}
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>对话总记录数</span>
            <Activity className="h-4 w-4 text-[#0B7A56]" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-[#1D2129]">{summary.count}</div>
          <div className="mt-1 text-[11px] text-[#86909C]">关联活跃会话 {sessions.length} 个</div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>首字响应耗时 (P50 / P90)</span>
            <Clock className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-[#1D2129]">
              {formatMs(summary.ttft_p50_ms)}
            </span>
            <span className="font-mono text-xs text-[#86909C]">/ {formatMs(summary.ttft_p90_ms)}</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#86909C]">P99: {formatMs(summary.ttft_p99_ms)}</div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>端到端总耗时 (P50 / P90)</span>
            <Cpu className="h-4 w-4 text-violet-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-[#1D2129]">
              {formatMs(summary.duration_p50_ms)}
            </span>
            <span className="font-mono text-xs text-[#86909C]">/ {formatMs(summary.duration_p90_ms)}</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#86909C]">P99: {formatMs(summary.duration_p99_ms)}</div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#86909C]">
            <span>累计积分消耗</span>
            <Sparkles className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#1D2129]">
            {summary.credits_used.toFixed(2)}
          </div>
          <div className="mt-1 text-[11px] text-[#86909C]">按实际模型调用量自动核算</div>
        </div>
      </div>

      {/* Table */}
      {mode === 'trace' ? (
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
                <tr>
                  <th className="px-3.5 py-3 font-medium">输入 / 输出摘要</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">助手</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">状态</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">耗时</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">成员 / 渠道</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">时间</th>
                  <th className="whitespace-nowrap px-3.5 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F5]">
                {filteredTraces.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-[#86909C]">
                      暂无匹配的 Trace 记录；去「智能体 → 效果测试」或「独立工作台」发起一次对话即可自动记录完整调用链。
                    </td>
                  </tr>
                ) : (
                  paginateItems(filteredTraces, tracePage, tracePageSize).items.map((tr) => (
                    <tr key={tr.id} className="hover:bg-[#F7F8FA]/80">
                      <td className="max-w-[290px] px-3.5 py-3">
                        <div className="flex items-start gap-2">
                          <span className="mt-0.5 shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                            输入
                          </span>
                          <span className="line-clamp-1 font-medium text-[#1D2129]">{tr.input_text}</span>
                        </div>
                        <div className="mt-1.5 flex items-start gap-2">
                          <span className="mt-0.5 shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                            输出
                          </span>
                          <span className="line-clamp-1 text-[#4E5969]">{tr.output_text}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#86909C]">
                          <span>
                            {tr.id} · {tr.session_id}
                          </span>
                          {tr.has_approval && (
                            <span className="rounded bg-rose-50 px-1.5 py-0.5 font-sans font-medium text-rose-700">
                              人工确认
                            </span>
                          )}
                          {tr.has_subagent && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-sans font-medium text-indigo-700">
                              子专家
                            </span>
                          )}
                          {tr.has_compaction && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 font-sans font-medium text-sky-700">
                              上下文压缩
                            </span>
                          )}
                          {Number(tr.cached_tokens || 0) > 0 && (
                            <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-sans font-medium text-[#0B7A56]">
                              ⚡ 缓存 {computeCacheHitSummary(tr.prompt_tokens, tr.cached_tokens).hitPct}%
                            </span>
                          )}
                          {tr.feedback_rating === 'up' && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-sans font-medium text-emerald-700">
                              👍 员工点赞
                            </span>
                          )}
                          {tr.feedback_rating === 'down' && (
                            <span className="rounded bg-rose-50 px-1.5 py-0.5 font-sans font-medium text-rose-700">
                              👎 员工反馈待改进
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-2">
                          <span
                            className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-semibold text-white"
                            style={{ backgroundColor: tr.agent_color || '#0D9468' }}
                          >
                            {(tr.agent_name || 'A').slice(0, 1)}
                          </span>
                          <span className="font-medium text-[#1D2129]">{tr.agent_name || tr.agent_id}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            tr.status === 'success'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              tr.status === 'success' ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                          {tr.status === 'success' ? '成功' : tr.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#1D2129]">
                        <div>{formatMs(tr.duration_ms)}</div>
                        <div className="text-[10px] text-[#86909C]">TTFT {formatMs(tr.first_token_ms)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 text-[#1D2129]">
                          <User className="h-3 w-3 text-[#86909C]" />
                          {tr.user_id}
                        </div>
                        <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] uppercase text-[#4E5969]">
                          <BrandIcon brand={detectChannelBrand(tr.channel)} size={11} />
                          {tr.channel}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#86909C]">
                        {new Date(tr.created_at).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openTraceDetail(tr.id)}
                          className="whitespace-nowrap rounded-md border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                        >
                          详情
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            total={filteredTraces.length}
            page={paginateItems(filteredTraces, tracePage, tracePageSize).page}
            pageSize={tracePageSize}
            onPageChange={setTracePage}
            onPageSizeChange={(sz) => {
              setTracePageSize(sz)
              setTracePage(1)
            }}
            pageSizeOptions={[15, 30, 50]}
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
                <tr>
                  <th className="px-4 py-3 font-medium">会话标题 / Session ID</th>
                  <th className="px-4 py-3 font-medium">所属智能体</th>
                  <th className="px-4 py-3 font-medium">触发渠道</th>
                  <th className="px-4 py-3 font-medium">发起人</th>
                  <th className="px-4 py-3 font-medium">最后活跃</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F3F5]">
                {paginateItems(sessions, sessionPage, sessionPageSize).items.map((s) => (
                  <tr key={s.id} className="hover:bg-[#F7F8FA]/80">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#1D2129]">{s.title || '未命名任务会话'}</div>
                      <div className="font-mono text-[10px] text-[#86909C]">{s.id}</div>
                    </td>
                    <td className="px-4 py-3 text-[#1D2129]">{s.agent_name || s.agent_id}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] font-medium uppercase text-[#4E5969]">
                        <BrandIcon brand={detectChannelBrand(s.channel)} size={11} />
                        {s.channel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#4E5969]">{s.user_id}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#86909C]">
                      {new Date(s.updated_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right space-x-3">
                      <button
                        onClick={() => {
                          setSessionId(s.id)
                          setMode('trace')
                          fetchTraces({ session_id: s.id })
                        }}
                        className="font-medium text-[#0B7A56] hover:underline"
                      >
                        筛选 Traces
                      </button>
                      {onOpenSessionInChat && (
                        <button
                          onClick={() => onOpenSessionInChat(s.id, s.agent_id)}
                          className="font-medium text-emerald-600 hover:underline"
                        >
                          继续对话
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {sessions.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-[#86909C]">
                      暂无会话记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            total={sessions.length}
            page={paginateItems(sessions, sessionPage, sessionPageSize).page}
            pageSize={sessionPageSize}
            onPageChange={setSessionPage}
            onPageSizeChange={(sz) => {
              setSessionPageSize(sz)
              setSessionPage(1)
            }}
            pageSizeOptions={[15, 30, 50]}
          />
        </div>
      )}

      {/* External Observability Config Modal (Local Jaeger / Arize Phoenix / Langfuse) */}
      {showObsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-xl rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-[#1D2129]">外部全链路追踪接入 (Eino Callbacks → OTLP / Langfuse)</h3>
                <p className="text-[11px] text-[#86909C]">支持零代码推送到本地 Docker 部署的 Arize Phoenix / Jaeger / Langfuse</p>
              </div>
              <button
                type="button"
                onClick={() => setShowObsModal(false)}
                aria-label="关闭外部监控接入弹窗"
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5 text-xs">
              <div className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] p-3 text-[#4E5969]">
                <div className="font-semibold text-[#1D2129]">一键本地拉起 Phoenix AI Trace + Jaeger：</div>
                <code className="mt-1 block font-mono text-[11px] text-[#0B7A56]">
                  docker compose -f docker-compose.observability.yml up -d
                </code>
              </div>

              <div className="space-y-2 rounded-xl border border-[#E5E7EB] p-3.5">
                <label htmlFor="obs-otlp-enabled" className="flex items-center gap-2 font-semibold text-[#1D2129]">
                  <input
                    id="obs-otlp-enabled"
                    name="otlp_enabled"
                    type="checkbox"
                    checked={obsCfg.otlp_enabled}
                    onChange={(e) => setObsCfg({ ...obsCfg, otlp_enabled: e.target.checked })}
                    className="h-4 w-4 accent-[#0D9468]"
                  />
                  启用 OpenTelemetry OTLP/HTTP 导出（Arize Phoenix / Jaeger / Grafana Tempo）
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    id="obs-otlp-endpoint"
                    name="otlp_endpoint"
                    aria-label="OTLP Endpoint"
                    value={obsCfg.otlp_endpoint}
                    onChange={(e) => setObsCfg({ ...obsCfg, otlp_endpoint: e.target.value })}
                    placeholder="http://127.0.0.1:4318 或 :6006"
                    className="rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[#1D2129]"
                  />
                  <input
                    id="obs-otlp-service-name"
                    name="otlp_service_name"
                    aria-label="OTLP Service Name"
                    value={obsCfg.otlp_service_name}
                    onChange={(e) => setObsCfg({ ...obsCfg, otlp_service_name: e.target.value })}
                    placeholder="Service Name"
                    className="rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[#1D2129]"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-[#E5E7EB] p-3.5">
                <label htmlFor="obs-langfuse-enabled" className="flex items-center gap-2 font-semibold text-[#1D2129]">
                  <input
                    id="obs-langfuse-enabled"
                    name="langfuse_enabled"
                    type="checkbox"
                    checked={obsCfg.langfuse_enabled}
                    onChange={(e) => setObsCfg({ ...obsCfg, langfuse_enabled: e.target.checked })}
                    className="h-4 w-4 accent-[#0D9468]"
                  />
                  启用私有化 Langfuse 导出（Ingestion API）
                </label>
                <input
                  id="obs-langfuse-host"
                  name="langfuse_host"
                  aria-label="Langfuse Host"
                  value={obsCfg.langfuse_host}
                  onChange={(e) => setObsCfg({ ...obsCfg, langfuse_host: e.target.value })}
                  placeholder="Langfuse Host (如 http://127.0.0.1:3000)"
                  className="w-full rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[#1D2129]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    id="obs-langfuse-public-key"
                    name="langfuse_public_key"
                    aria-label="Langfuse Public Key"
                    autoComplete="off"
                    value={obsCfg.langfuse_public_key}
                    onChange={(e) => setObsCfg({ ...obsCfg, langfuse_public_key: e.target.value })}
                    placeholder="Public Key (pk-lf-...)"
                    className="rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[#1D2129]"
                  />
                  <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                    <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                    <input
                      id="obs-langfuse-secret-key"
                      name="langfuse_secret_key"
                      aria-label="Langfuse Secret Key"
                      type="password"
                      autoComplete="new-password"
                      value={obsCfg.langfuse_secret_key}
                      onChange={(e) => setObsCfg({ ...obsCfg, langfuse_secret_key: e.target.value })}
                      placeholder="Secret Key (sk-lf-...)"
                      className="rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[#1D2129]"
                    />
                  </form>
                </div>
              </div>

              {obsNotice && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 font-mono text-[11px] text-emerald-800 break-all">
                  {obsNotice}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button
                onClick={() => saveObs(true)}
                className="rounded-lg border border-[#0D9468] px-3.5 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                保存并推送测试 Trace
              </button>
              <button
                onClick={() => saveObs(false)}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                仅保存配置
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
