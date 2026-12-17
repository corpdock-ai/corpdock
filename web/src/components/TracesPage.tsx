import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Dropdown,
  Empty,
  Input,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { MenuProps } from 'antd'
import {
  ArrowLeftOutlined,
  BookOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  DislikeOutlined,
  DownOutlined,
  DownloadOutlined,
  ExperimentOutlined,
  FilterOutlined,
  LikeOutlined,
  MessageOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  UserOutlined,
} from '@ant-design/icons'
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
import { BrandIcon, PageHeader, SearchableSelect, SurfaceCard, detectChannelBrand } from './ui'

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

const SPAN_BADGE: Record<string, { label: string; color: string; bar: string }> = {
  AGENT: { label: 'AGENT', color: 'success', bar: '#0D9468' },
  USER: { label: 'USER', color: 'green', bar: '#059669' },
  SYSTEM: { label: 'SYSTEM', color: 'default', bar: '#64748B' },
  LLM: { label: 'LLM', color: 'purple', bar: '#7C3AED' },
  TOOL: { label: 'TOOL', color: 'gold', bar: '#F59E0B' },
  MCP: { label: 'MCP', color: 'cyan', bar: '#0891B2' },
  APPROVAL: { label: '确认/审批', color: 'error', bar: '#E11D48' },
  SUBAGENT: { label: '子专家', color: 'geekblue', bar: '#6366F1' },
  COMPACTION: { label: '压缩', color: 'blue', bar: '#0284C7' },
}

export default function TracesPage({
  agents,
  initialSessionId,
  onClearInitialSession,
  onOpenSessionInChat,
}: Props) {
  const [messageApi, contextHolder] = message.useMessage()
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

  // Promote Trace -> Eval Suite Case modal
  const [showPromoteModal, setShowPromoteModal] = useState(false)
  const [evalSuites, setEvalSuites] = useState<Array<{ id: string; name: string; description: string; agent_id: string; model_provider_id: string; cases: any[] }>>([])
  const [promoteSuiteId, setPromoteSuiteId] = useState('')
  const [promoteCaseName, setPromoteCaseName] = useState('')
  const [promotePrompt, setPromotePrompt] = useState('')
  const [promoteMustContain, setPromoteMustContain] = useState('')
  const [promoteMustNotContain, setPromoteMustNotContain] = useState('')
  const [promoting, setPromoting] = useState(false)

  // Promote Trace -> Standard Golden FAQ in KB
  const [showFaqModal, setShowFaqModal] = useState(false)
  const [faqKBs, setFaqKBs] = useState<Array<{ id: string; name: string; kb_type?: string }>>([])
  const [faqKbId, setFaqKbId] = useState('')
  const [faqQuestion, setFaqQuestion] = useState('')
  const [faqAnswer, setFaqAnswer] = useState('')
  const [savingFaq, setSavingFaq] = useState(false)

  // Waterfall detail view
  const [detail, setDetail] = useState<TraceItem | null>(null)
  const [spanFilter, setSpanFilter] = useState<'ALL' | 'LLM' | 'TOOL'>('ALL')
  const [selectedSpanId, setSelectedSpanId] = useState<string>('__root__')
  const [inspectorTab, setInspectorTab] = useState<'io' | 'attrs'>('io')
  const [copiedKey, setCopiedKey] = useState('')

  // External Observability (OTLP / Langfuse) Modal
  const [showObsModal, setShowObsModal] = useState(false)
  const [savingObs, setSavingObs] = useState(false)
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
    if (!faqKbId || !faqQuestion.trim() || !faqAnswer.trim()) {
      messageApi.warning('请选择目标知识库并填写标准问题与答案')
      return
    }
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
      messageApi.success('已固化为标准 FAQ 并向量化（后续全员享 1.25x 优先召回）')
    } catch (e: any) {
      messageApi.error('固化 FAQ 失败：' + (e?.message || '请确认拥有该知识库权限'))
    } finally {
      setSavingFaq(false)
    }
  }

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
    setSavingObs(true)
    try {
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
        messageApi.success('已保存并完成测试 Trace 推送')
      } else {
        setObsNotice('外部监控导出配置已保存到 PostgreSQL（下次对话即时生效）')
        messageApi.success('外部监控导出配置已保存')
      }
    } catch (e: any) {
      const errMsg = e?.message || '保存或推送测试 Trace 失败'
      setObsNotice(`操作失败：${errMsg}`)
      messageApi.error(errMsg)
    } finally {
      setSavingObs(false)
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
    try {
      const res = await apiJSON<TraceItem>(`/api/v1/traces/${id}`)
      setDetail(res)
      setSpanFilter('ALL')
      setSelectedSpanId('__root__')
      setInspectorTab('io')
    } catch (e: any) {
      messageApi.error('加载对话追踪详情失败：' + (e?.message || '请稍后重试'))
    }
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
    if (!target || !promotePrompt.trim()) {
      messageApi.warning('请选择目标评测集并填写测试提问')
      return
    }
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
      messageApi.success(`已沉淀至评测集「${target.name}」（共 ${mergedCases.length} 条用例）`)
    } catch (e: any) {
      messageApi.error(`沉淀失败：${e?.message || '需部门主管或超管权限'}`)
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
    messageApi.success(`已导出 ${filteredTraces.length} 条对话追踪记录 CSV`)
  }

  async function copyText(key: string, text: string) {
    const ok = await copyTextReliable(text)
    if (!ok) {
      messageApi.error('复制失败：浏览器限制了剪贴板权限')
      return
    }
    setCopiedKey(key)
    if (key === 'diag_json') {
      messageApi.success('已复制完整诊断 JSON 到剪贴板')
    } else {
      messageApi.success('已复制到剪贴板')
    }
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
    const spanCached = rawSpans.reduce((acc, s) => acc + Number(s.cached_tokens || 0), 0)
    const cacheInfo = computeCacheHitSummary(detail.prompt_tokens, detail.cached_tokens || spanCached)
    const bd = summarizeSpanBreakdown(totalMs, rawSpans)

    const diagMenuItems: MenuProps['items'] = [
      {
        key: 'promote-eval',
        icon: <ExperimentOutlined />,
        label: '沉淀为回归评测用例',
        onClick: () => openPromoteToEval(detail),
      },
      {
        key: 'promote-faq',
        icon: <BookOutlined />,
        label: '固化为标准 FAQ 知识',
        onClick: () => openPromoteToFaq(detail),
      },
      { type: 'divider' },
      {
        key: 'copy-json',
        icon: <CopyOutlined />,
        label: '复制诊断包 JSON',
        onClick: () => copyText('diag_json', JSON.stringify(detail, null, 2)),
      },
      ...(detail.session_id
        ? [
            {
              key: 'download-session-bundle',
              icon: <DownloadOutlined />,
              label: '下载会话零密钥诊断包 (.json)',
              onClick: async () => {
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
                  messageApi.success('已下载零密钥会话诊断包 (.json)')
                } catch (e: any) {
                  messageApi.error(`下载诊断包失败：${e?.message || '请稍后重试'}`)
                }
              },
            },
          ]
        : []),
      {
        key: 'export-trace-json',
        icon: <DownloadOutlined />,
        label: '导出 Trace 原始 JSON',
        onClick: () => {
          const blob = new Blob([JSON.stringify(detail, null, 2)], { type: 'application/json;charset=utf-8;' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `corpdock-trace-${detail.id}.json`
          a.click()
          URL.revokeObjectURL(url)
          messageApi.success('已导出 Trace 原始 JSON')
        },
      },
    ]

    return (
      <div className="flex h-full flex-col bg-[#F7F8FA]">
        {contextHolder}

        {/* Crisp Detail Header: Clean Back + Trace ID + 1 Dropdown + Max 1 Primary Action */}
        <div className="border-b border-[#EAECEF] bg-white px-6 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Space size={10} wrap>
              <Button icon={<ArrowLeftOutlined />} onClick={() => setDetail(null)}>
                返回对话记录
              </Button>
              <Divider orientation="vertical" />
              <span className="font-mono text-xs font-semibold text-[#1F2329]">{detail.id}</span>
              <Tooltip title="复制 TraceId">
                <Button
                  type="text"
                  size="small"
                  aria-label="复制 TraceId"
                  icon={copiedKey === 'tid' ? <CheckOutlined className="text-[#0D9468]" /> : <CopyOutlined />}
                  onClick={() => copyText('tid', detail.id)}
                />
              </Tooltip>
              <Tag
                color={detail.status === 'success' || detail.status === 'ok' ? 'success' : 'error'}
                variant="filled"
                icon={detail.status === 'success' || detail.status === 'ok' ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
                className="m-0"
              >
                {detail.status === 'success' || detail.status === 'ok' ? '执行成功' : detail.status}
              </Tag>
            </Space>

            <Space size={8} wrap>
              <Dropdown menu={{ items: diagMenuItems }} trigger={['click']} placement="bottomRight">
                <Button>
                  诊断与沉淀 <DownOutlined className="text-[10px]" />
                </Button>
              </Dropdown>
              {onOpenSessionInChat ? (
                <Button
                  type="primary"
                  icon={<MessageOutlined />}
                  onClick={() => onOpenSessionInChat(detail.session_id, detail.agent_id)}
                >
                  在工作台打开会话
                </Button>
              ) : (
                <Button
                  type="primary"
                  icon={<ExperimentOutlined />}
                  onClick={() => openPromoteToEval(detail)}
                >
                  沉淀为评测用例
                </Button>
              )}
            </Space>
          </div>

          {/* Crisp Trace Metrics Descriptions */}
          <div className="mt-3 rounded-md bg-[#F8F9FB] px-3.5 py-2">
            <Descriptions size="small" column={{ xs: 2, sm: 3, lg: 6 }} className="[&_.ant-descriptions-item]:pb-0">
              <Descriptions.Item label="智能体">
                <span className="font-medium text-[#1F2329]">{detail.agent_name || detail.agent_id || '默认助手'}</span>
              </Descriptions.Item>
              <Descriptions.Item label="端到端耗时">
                <span className="font-mono text-[#1F2329]">{formatMs(detail.duration_ms)}</span>
              </Descriptions.Item>
              <Descriptions.Item label="首字 TTFT">
                <span className="font-mono text-[#1F2329]">{formatMs(detail.first_token_ms)}</span>
              </Descriptions.Item>
              <Descriptions.Item label="模型 / 版本">
                <span className="font-mono text-[#1F2329]">
                  {detail.model_id || 'default'} ({detail.version_tag || 'V1.0'})
                </span>
              </Descriptions.Item>
              <Descriptions.Item label="Tokens">
                <Space size={6} wrap>
                  <span className="font-mono text-[#1F2329]">{detail.tokens_used}</span>
                  {(detail.prompt_tokens || detail.completion_tokens) ? (
                    <span className="font-mono text-[11px] text-[#8F959E]">
                      ({detail.prompt_tokens || 0}/{detail.completion_tokens || 0})
                    </span>
                  ) : null}
                  {cacheInfo.cachedTokens > 0 && (
                    <Tag color="success" variant="filled" icon={<ThunderboltOutlined />} className="m-0 font-mono text-[10.5px]">
                      KV {cacheInfo.hitPct > 0 ? `${cacheInfo.hitPct}%` : `${cacheInfo.cachedTokens}`}
                    </Tag>
                  )}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="积分消耗">
                <span className="font-mono font-semibold text-[#0B7A56]">{detail.cost_credits.toFixed(4)}</span>
              </Descriptions.Item>
            </Descriptions>
          </div>
        </div>

        {/* Span Category Latency Attribution Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECEF] bg-white/70 px-6 py-2 text-xs">
          <Space size={16} wrap>
            <span className="font-medium text-[#646A73]">耗时归因</span>
            <span className="inline-flex items-center gap-1.5 text-[#1F2329]">
              <span className="h-2 w-2 rounded-full bg-[#0D9468]" />
              LLM 推理 <strong className="font-mono">{formatMs(bd.llmMs)}</strong> ({bd.llmPct}%)
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#1F2329]">
              <span className="h-2 w-2 rounded-full bg-[#4F46E5]" />
              工具/RAG <strong className="font-mono">{formatMs(bd.toolMs)}</strong> ({bd.toolPct}%)
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#646A73]">
              <span className="h-2 w-2 rounded-full bg-[#CBD5E1]" />
              调度与网络 <span className="font-mono">{formatMs(bd.otherMs)}</span> ({bd.otherPct}%)
            </span>
          </Space>
          <Space size={10}>
            {bd.slowestSpan && (
              <Tag color="warning" variant="filled" className="m-0">
                最慢节点：{bd.slowestSpan.name} ({formatMs(bd.slowestSpan.duration_ms)})
              </Tag>
            )}
            <div className="hidden h-2 w-32 overflow-hidden rounded-full bg-[#EAECEF] sm:flex">
              <div className="h-full bg-[#0D9468]" style={{ width: `${bd.llmPct}%` }} />
              <div className="h-full bg-[#4F46E5]" style={{ width: `${bd.toolPct}%` }} />
              <div className="h-full bg-[#CBD5E1]" style={{ width: `${bd.otherPct}%` }} />
            </div>
          </Space>
        </div>

        {/* 2-Pane Waterfall + Inspector */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-5 lg:grid-cols-12">
          {/* Left: Span Tree & Waterfall */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F3] px-4 py-2.5">
              <Space size={8}>
                <span className="text-xs font-semibold text-[#1F2329]">调用链路瀑布图 (Trace Waterfall)</span>
                <Tag variant="filled" className="m-0 font-mono text-[11px]">
                  {rawSpans.length + 1} Spans
                </Tag>
              </Space>
              <Segmented
                size="small"
                value={spanFilter}
                onChange={(v) => setSpanFilter(v as 'ALL' | 'LLM' | 'TOOL')}
                options={[
                  { value: 'ALL', label: '全部' },
                  { value: 'LLM', label: 'LLM 调用' },
                  { value: 'TOOL', label: '工具执行' },
                ]}
              />
            </div>

            {/* Timeline Axis Header */}
            <div className="grid grid-cols-12 border-b border-[#F0F1F3] bg-[#F8F9FB] px-4 py-2 text-[11px] font-medium text-[#8F959E]">
              <div className="col-span-6">Span 节点 / 类型</div>
              <div className="col-span-6 flex justify-between font-mono">
                {timelineTicks.map((t, i) => (
                  <span key={i}>{formatMs(t)}</span>
                ))}
              </div>
            </div>

            <div className="flex-1 divide-y divide-[#F0F1F3] overflow-y-auto">
              {/* Root Agent Span */}
              <button
                type="button"
                onClick={() => setSelectedSpanId('__root__')}
                className={`grid w-full cursor-pointer grid-cols-12 items-center border-0 px-4 py-2.5 text-left transition ${
                  selectedSpanId === '__root__' ? 'bg-[#F3FAF7]' : 'bg-white hover:bg-[#F8F9FB]'
                }`}
              >
                <div className="col-span-6 flex items-center gap-2 pr-2">
                  <Tag color="success" variant="filled" className="m-0 font-mono text-[10px]">
                    AGENT
                  </Tag>
                  <span className="truncate text-xs font-semibold text-[#1F2329]">
                    {detail.agent_name || 'Agent Run'}
                  </span>
                </div>
                <div className="col-span-6 flex items-center gap-2">
                  <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[#F0F1F3]">
                    <div className="absolute inset-y-0 left-0 rounded-full bg-[#0D9468]" style={{ width: '100%' }} />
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
                    type="button"
                    onClick={() => setSelectedSpanId(sp.id)}
                    className={`grid w-full cursor-pointer grid-cols-12 items-center border-0 px-4 py-2.5 text-left transition ${
                      active ? 'bg-[#F3FAF7]' : 'bg-white hover:bg-[#F8F9FB]'
                    }`}
                  >
                    <div className="col-span-6 flex items-center gap-2 pl-4 pr-2">
                      <span className="h-3 w-3 shrink-0 border-b border-l border-[#D0D5DD]" />
                      <Tag color={style.color} variant="filled" className="m-0 shrink-0 font-mono text-[10px]">
                        {style.label}
                      </Tag>
                      <span className="truncate text-xs text-[#1F2329]">{sp.name}</span>
                      {Number(sp.cached_tokens || 0) > 0 && Number(sp.prompt_tokens || 0) > 0 && (
                        <Tooltip
                          title={`本步 KV 缓存命中 ${Number(sp.cached_tokens).toLocaleString()} / ${Number(sp.prompt_tokens).toLocaleString()} prompt tokens`}
                        >
                          <Tag color="success" variant="filled" icon={<ThunderboltOutlined />} className="m-0 shrink-0 font-mono text-[10px]">
                            {Math.min(100, Math.round((Number(sp.cached_tokens) / Number(sp.prompt_tokens)) * 100))}%
                          </Tag>
                        </Tooltip>
                      )}
                    </div>
                    <div className="col-span-6 flex items-center gap-2">
                      <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[#F0F1F3]">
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
                <div className="py-10">
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下没有子 Span" />
                </div>
              )}
            </div>
          </div>

          {/* Right: Span Detail Inspector */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white lg:col-span-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#F0F1F3] px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                {selectedSpan ? (
                  <>
                    <Tag color={(SPAN_BADGE[selectedSpan.kind] || SPAN_BADGE.SYSTEM).color} variant="filled" className="m-0 font-mono text-[10px]">
                      {selectedSpan.kind}
                    </Tag>
                    <span className="truncate text-xs font-semibold text-[#1F2329]">{selectedSpan.name}</span>
                  </>
                ) : (
                  <>
                    <Tag color="success" variant="filled" className="m-0 font-mono text-[10px]">
                      AGENT
                    </Tag>
                    <span className="truncate text-xs font-semibold text-[#1F2329]">
                      单轮对话完整上下文 (Root Span)
                    </span>
                  </>
                )}
              </div>
              <Segmented
                size="small"
                value={inspectorTab}
                onChange={(v) => setInspectorTab(v as 'io' | 'attrs')}
                options={[
                  { value: 'io', label: '输入/输出' },
                  { value: 'attrs', label: '属性元数据' },
                ]}
              />
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {inspectorTab === 'io' ? (
                <>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Space size={6}>
                        <Tag color="success" variant="filled" className="m-0">
                          输入
                        </Tag>
                        <span className="text-xs font-semibold text-[#1F2329]">Input Payload</span>
                      </Space>
                      <Button
                        size="small"
                        type="text"
                        icon={copiedKey === 'in' ? <CheckOutlined className="text-[#0D9468]" /> : <CopyOutlined />}
                        onClick={() => copyText('in', selectedSpan ? selectedSpan.input : detail.input_text)}
                      >
                        复制
                      </Button>
                    </div>
                    <pre className="m-0 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[#F8F9FB] p-3 font-mono text-xs leading-relaxed text-[#1F2329]">
                      {(selectedSpan ? selectedSpan.input : detail.input_text) || '(空)'}
                    </pre>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Space size={6}>
                        <Tag color="processing" variant="filled" className="m-0">
                          输出
                        </Tag>
                        <span className="text-xs font-semibold text-[#1F2329]">Output Result</span>
                      </Space>
                      <Button
                        size="small"
                        type="text"
                        icon={copiedKey === 'out' ? <CheckOutlined className="text-[#0D9468]" /> : <CopyOutlined />}
                        onClick={() => copyText('out', selectedSpan ? selectedSpan.output : detail.output_text)}
                      >
                        复制
                      </Button>
                    </div>
                    <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[#F8F9FB] p-3 font-mono text-xs leading-relaxed text-[#1F2329]">
                      {(selectedSpan ? selectedSpan.output : detail.output_text) || '(空)'}
                    </pre>
                  </div>
                </>
              ) : (
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Trace ID">
                    <span className="font-mono text-xs">{detail.id}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="Session ID">
                    <span className="font-mono text-xs">{detail.session_id}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="Span ID">
                    <span className="font-mono text-xs">{selectedSpan ? selectedSpan.id : 'root'}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="Span Kind">
                    <span className="font-mono text-xs">{selectedSpan ? selectedSpan.kind : 'AGENT'}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="智能体">
                    {detail.agent_name} ({detail.agent_id})
                  </Descriptions.Item>
                  <Descriptions.Item label="触发用户">{detail.user_id}</Descriptions.Item>
                  <Descriptions.Item label="来源渠道">{detail.channel}</Descriptions.Item>
                  <Descriptions.Item label="开始偏移">
                    <span className="font-mono">{selectedSpan ? formatMs(selectedSpan.start_ms) : '0ms'}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="耗时">
                    <span className="font-mono">{formatMs(selectedSpan ? selectedSpan.duration_ms : detail.duration_ms)}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="首字延迟 TTFT">
                    <span className="font-mono">{formatMs(detail.first_token_ms)}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="Token 消耗">
                    <span className="font-mono">{detail.tokens_used}</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="积分消耗">
                    <span className="font-mono">{detail.cost_credits.toFixed(4)} 积分</span>
                  </Descriptions.Item>
                  <Descriptions.Item label="记录时间">
                    <span className="font-mono">{new Date(detail.created_at).toLocaleString()}</span>
                  </Descriptions.Item>
                </Descriptions>
              )}
            </div>
          </div>
        </div>

        {/* Promote Trace -> FAQ Modal */}
        <Modal
          open={showFaqModal}
          destroyOnHidden
          width={520}
          title={
            <Space size={8}>
              <BookOutlined className="text-[#0D9468]" />
              <span>固化生产问答为标准 FAQ 知识</span>
            </Space>
          }
          onCancel={() => setShowFaqModal(false)}
          onOk={submitPromoteToFaq}
          confirmLoading={savingFaq}
          okText="确认固化入库"
          cancelText="取消"
          okButtonProps={{ disabled: !faqKbId || !faqQuestion.trim() || !faqAnswer.trim() }}
        >
          <div className="space-y-3.5 pt-2 text-xs">
            <div>
              <label htmlFor="trace-faq-kb" className="mb-1.5 block font-medium text-[#4E5969]">
                写入目标知识库 *
              </label>
              <Select
                id="trace-faq-kb"
                className="w-full"
                value={faqKbId}
                onChange={(v) => setFaqKbId(v)}
                options={faqKBs.map((k) => ({
                  value: k.id,
                  label: `${k.name}${k.kb_type === 'faq' ? '（FAQ 专库）' : ''}`,
                }))}
              />
            </div>
            <div>
              <label htmlFor="trace-faq-q" className="mb-1.5 block font-medium text-[#4E5969]">
                标准问题 *
              </label>
              <Input
                id="trace-faq-q"
                name="trace_faq_question"
                value={faqQuestion}
                onChange={(e) => setFaqQuestion(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="trace-faq-a" className="mb-1.5 block font-medium text-[#4E5969]">
                官方标准回答（可微调校准）*
              </label>
              <Input.TextArea
                id="trace-faq-a"
                name="trace_faq_answer"
                rows={5}
                value={faqAnswer}
                onChange={(e) => setFaqAnswer(e.target.value)}
              />
            </div>
          </div>
        </Modal>

        {/* Promote Trace -> Eval Suite Case Modal */}
        <Modal
          open={showPromoteModal}
          destroyOnHidden
          width={540}
          title={
            <Space size={8}>
              <ExperimentOutlined className="text-[#0D9468]" />
              <span>沉淀生产 Trace 为回归评测用例</span>
            </Space>
          }
          onCancel={() => setShowPromoteModal(false)}
          onOk={submitPromoteToEval}
          confirmLoading={promoting}
          okText="追加到评测集"
          cancelText="取消"
          okButtonProps={{ disabled: !promoteSuiteId || !promotePrompt.trim() }}
        >
          <div className="space-y-3.5 pt-2 text-xs">
            <div>
              <label htmlFor="trace-promote-suite" className="mb-1.5 block font-medium text-[#4E5969]">
                目标回归评测集 *
              </label>
              <Select
                id="trace-promote-suite"
                className="w-full"
                value={promoteSuiteId || undefined}
                placeholder="暂无可用评测集（请先到工具箱→回归评测新建）"
                onChange={(v) => setPromoteSuiteId(v)}
                options={evalSuites.map((s) => ({
                  value: s.id,
                  label: `${s.name}（现有 ${s.cases?.length || 0} 条）`,
                }))}
              />
            </div>
            <div>
              <label htmlFor="trace-promote-case-name" className="mb-1.5 block font-medium text-[#4E5969]">
                用例名称
              </label>
              <Input
                id="trace-promote-case-name"
                name="promote_case_name"
                value={promoteCaseName}
                onChange={(e) => setPromoteCaseName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="trace-promote-prompt" className="mb-1.5 block font-medium text-[#4E5969]">
                测试提问 (Prompt) *
              </label>
              <Input.TextArea
                id="trace-promote-prompt"
                name="promote_prompt"
                rows={3}
                value={promotePrompt}
                onChange={(e) => setPromotePrompt(e.target.value)}
              />
            </div>
            <Row gutter={12}>
              <Col span={12}>
                <label htmlFor="trace-promote-must-contain" className="mb-1.5 block font-medium text-[#4E5969]">
                  必须包含关键词（逗号分隔）
                </label>
                <Input
                  id="trace-promote-must-contain"
                  name="promote_must_contain"
                  value={promoteMustContain}
                  onChange={(e) => setPromoteMustContain(e.target.value)}
                  placeholder="如：550元, 财务审批"
                />
              </Col>
              <Col span={12}>
                <label htmlFor="trace-promote-must-not-contain" className="mb-1.5 block font-medium text-[#4E5969]">
                  禁止出现关键词（防幻觉/防泄密）
                </label>
                <Input
                  id="trace-promote-must-not-contain"
                  name="promote_must_not_contain"
                  value={promoteMustNotContain}
                  onChange={(e) => setPromoteMustNotContain(e.target.value)}
                  placeholder="如：底价, 薪资表"
                />
              </Col>
            </Row>
          </div>
        </Modal>
      </div>
    )
  }

  // ==================== LIST VIEW (TRACE / SESSION) ====================
  const hasAdvancedActive = Boolean(
    channelFilter || userId || sessionId || traceId || feedbackFilter || slowOnly || hitlOnly || subagentOnly || compactionOnly,
  )

  const traceColumns: ColumnsType<TraceItem> = [
    {
      title: '输入 / 输出摘要',
      key: 'summary',
      width: 340,
      render: (_: any, tr) => (
        <div className="space-y-1">
          <div className="flex items-start gap-1.5">
            <Tag color="success" variant="filled" className="m-0 shrink-0 text-[10px]">
              输入
            </Tag>
            <span className="line-clamp-1 font-medium text-[#1F2329]">{tr.input_text}</span>
          </div>
          <div className="flex items-start gap-1.5">
            <Tag color="processing" variant="filled" className="m-0 shrink-0 text-[10px]">
              输出
            </Tag>
            <span className="line-clamp-1 text-xs text-[#646A73]">{tr.output_text}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1 font-mono text-[10.5px] text-[#8F959E]">
            <span>
              {tr.id} · {tr.session_id}
            </span>
            {tr.has_approval && (
              <Tag color="error" variant="filled" className="m-0 text-[10px]">
                人工确认
              </Tag>
            )}
            {tr.has_subagent && (
              <Tag color="geekblue" variant="filled" className="m-0 text-[10px]">
                子专家
              </Tag>
            )}
            {tr.has_compaction && (
              <Tag color="blue" variant="filled" className="m-0 text-[10px]">
                上下文压缩
              </Tag>
            )}
            {Number(tr.cached_tokens || 0) > 0 && (
              <Tag color="success" variant="filled" icon={<ThunderboltOutlined />} className="m-0 text-[10px]">
                缓存 {computeCacheHitSummary(tr.prompt_tokens, tr.cached_tokens).hitPct}%
              </Tag>
            )}
            {tr.feedback_rating === 'up' && (
              <Tag color="success" variant="filled" icon={<LikeOutlined />} className="m-0 text-[10px]">
                点赞
              </Tag>
            )}
            {tr.feedback_rating === 'down' && (
              <Tag color="error" variant="filled" icon={<DislikeOutlined />} className="m-0 text-[10px]">
                待改进
              </Tag>
            )}
          </div>
        </div>
      ),
    },
    {
      title: '助手',
      key: 'agent',
      width: 150,
      render: (_: any, tr) => (
        <Space size={8}>
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold text-white"
            style={{ backgroundColor: tr.agent_color || '#0D9468' }}
          >
            {(tr.agent_name || 'A').slice(0, 1)}
          </span>
          <span className="text-xs font-medium text-[#1F2329]">{tr.agent_name || tr.agent_id}</span>
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (status: string) => (
        <Badge
          status={status === 'success' || status === 'ok' ? 'success' : 'error'}
          text={<span className="text-xs">{status === 'success' || status === 'ok' ? '成功' : status}</span>}
        />
      ),
    },
    {
      title: '耗时',
      key: 'duration',
      width: 110,
      render: (_: any, tr) => (
        <div className="font-mono text-xs text-[#1F2329]">
          <div>{formatMs(tr.duration_ms)}</div>
          <div className="text-[10.5px] text-[#8F959E]">TTFT {formatMs(tr.first_token_ms)}</div>
        </div>
      ),
    },
    {
      title: '成员 / 渠道',
      key: 'actor',
      width: 150,
      render: (_: any, tr) => (
        <div className="space-y-1">
          <div className="flex items-center gap-1 text-xs text-[#1F2329]">
            <UserOutlined className="text-[11px] text-[#8F959E]" />
            <span>{tr.user_id}</span>
          </div>
          <Tag variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px] uppercase">
            <BrandIcon brand={detectChannelBrand(tr.channel)} size={11} />
            {tr.channel}
          </Tag>
        </div>
      ),
    },
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 165,
      render: (t: string) => <span className="font-mono text-[11px] text-[#646A73]">{new Date(t).toLocaleString()}</span>,
    },
    {
      title: '操作',
      key: 'action',
      align: 'right',
      width: 80,
      render: (_: any, tr) => (
        <Button type="link" size="small" onClick={() => openTraceDetail(tr.id)}>
          详情
        </Button>
      ),
    },
  ]

  const sessionColumns: ColumnsType<SessionItem> = [
    {
      title: '会话标题 / Session ID',
      key: 'title',
      render: (_: any, s) => (
        <div>
          <div className="font-medium text-[#1F2329]">{s.title || '未命名任务会话'}</div>
          <div className="font-mono text-[11px] text-[#8F959E]">{s.id}</div>
        </div>
      ),
    },
    {
      title: '所属智能体',
      key: 'agent',
      width: 160,
      render: (_: any, s) => <span className="text-xs text-[#1F2329]">{s.agent_name || s.agent_id}</span>,
    },
    {
      title: '触发渠道',
      dataIndex: 'channel',
      width: 120,
      render: (ch: string) => (
        <Tag variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px] uppercase">
          <BrandIcon brand={detectChannelBrand(ch)} size={11} />
          {ch}
        </Tag>
      ),
    },
    {
      title: '发起人',
      dataIndex: 'user_id',
      width: 130,
      render: (u: string) => <span className="text-xs text-[#4E5969]">{u}</span>,
    },
    {
      title: '最后活跃',
      dataIndex: 'updated_at',
      width: 170,
      render: (t: string) => <span className="font-mono text-[11px] text-[#646A73]">{new Date(t).toLocaleString()}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      align: 'right',
      width: 180,
      render: (_: any, s) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            onClick={() => {
              setSessionId(s.id)
              setMode('trace')
              fetchTraces({ session_id: s.id })
            }}
          >
            筛选 Traces
          </Button>
          {onOpenSessionInChat && (
            <Button type="link" size="small" onClick={() => onOpenSessionInChat(s.id, s.agent_id)}>
              继续对话
            </Button>
          )}
        </Space>
      ),
    },
  ]

  return (
    <div className="dock-page">
      {contextHolder}

      <PageHeader
        title="对话记录与会话追踪"
        subtitle="全链路追踪每次智能体调用的思考过程、工具入参/出参、沙箱耗时与积分消耗，支持按 Trace 瀑布图深度下钻排查。"
        extra={
          <Space size={8} wrap>
            <Segmented
              value={mode}
              onChange={(v) => setMode(v as 'trace' | 'session')}
              options={[
                { value: 'trace', label: 'Trace（单轮对话）' },
                { value: 'session', label: 'Session（任务会话）' },
              ]}
            />
            <Button icon={<SettingOutlined />} onClick={openObsModal}>
              外部监控接入
            </Button>
            <Button icon={<ReloadOutlined spin={loading} />} onClick={() => fetchTraces()}>
              刷新
            </Button>
          </Space>
        }
      />

      {/* Filter Card */}
      <SurfaceCard bodyPadding="12px 16px">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Input
              id="traces-filter-keyword"
              name="keyword"
              aria-label="搜索问答关键词或模型"
              allowClear
              prefix={<SearchOutlined className="text-[#8F959E]" />}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onPressEnter={() => fetchTraces()}
              placeholder="搜索问答关键词 / 模型..."
              className="w-56"
            />
            <SearchableSelect
              id="traces-filter-agent"
              ariaLabel="按智能体筛选"
              allowClear
              clearLabel="全部助手"
              placeholder="全部助手"
              searchPlaceholder="搜索助手..."
              className="w-40"
              value={agentId}
              onChange={(val) => setAgentId(val)}
              options={agents.map((a) => ({ value: a.id, label: a.name, sublabel: a.slug }))}
            />
            <Select
              id="traces-filter-status"
              className="w-28"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v)}
              options={[
                { value: '', label: '全部状态' },
                { value: 'success', label: '仅看成功' },
                { value: 'error', label: '仅看异常' },
              ]}
            />
            <Badge dot={hasAdvancedActive}>
              <Button
                icon={<FilterOutlined />}
                type={showAdvancedFilters ? 'primary' : 'default'}
                ghost={showAdvancedFilters}
                onClick={() => setShowAdvancedFilters((v) => !v)}
              >
                高级筛选
              </Button>
            </Badge>

            <div className="ml-auto flex items-center gap-2">
              <Button
                icon={<DownloadOutlined />}
                disabled={filteredTraces.length === 0}
                onClick={exportFilteredTracesCSV}
              >
                导出 CSV ({filteredTraces.length})
              </Button>
              <Button icon={<UndoOutlined />} onClick={resetFilters}>
                重置
              </Button>
              <Button type="primary" icon={<SearchOutlined />} onClick={() => fetchTraces()}>
                搜索
              </Button>
            </div>
          </div>

          {showAdvancedFilters && (
            <>
              <Divider className="my-2" />
              <div className="flex flex-wrap items-center gap-2">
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
                <Input
                  id="traces-filter-user"
                  name="user_id"
                  aria-label="按用户 ID 筛选"
                  size="small"
                  className="w-40"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  placeholder="用户 ID (如 user-admin)"
                />
                <Input
                  id="traces-filter-session"
                  name="session_id"
                  aria-label="按 Session ID 筛选"
                  size="small"
                  className="w-44 font-mono"
                  value={sessionId}
                  onChange={(e) => setSessionId(e.target.value)}
                  placeholder="Session ID"
                />
                <Input
                  id="traces-filter-trace"
                  name="trace_id"
                  aria-label="按 Trace ID 筛选"
                  size="small"
                  className="w-44 font-mono"
                  value={traceId}
                  onChange={(e) => setTraceId(e.target.value)}
                  placeholder="Trace ID"
                />
                <Select
                  id="traces-filter-feedback"
                  size="small"
                  className="w-32"
                  value={feedbackFilter}
                  onChange={(v) => setFeedbackFilter(v)}
                  options={[
                    { value: '', label: '全部反馈' },
                    { value: 'up', label: '仅看点赞' },
                    { value: 'down', label: '仅看待改进' },
                  ]}
                />
                <Button
                  size="small"
                  icon={<ClockCircleOutlined />}
                  type={slowOnly ? 'primary' : 'default'}
                  ghost={slowOnly}
                  onClick={() => setSlowOnly((v) => !v)}
                >
                  慢响应 (&gt;5s)
                </Button>
                <Button
                  size="small"
                  type={hitlOnly ? 'primary' : 'default'}
                  ghost={hitlOnly}
                  onClick={() => setHitlOnly((v) => !v)}
                >
                  含人工确认
                </Button>
                <Button
                  size="small"
                  type={subagentOnly ? 'primary' : 'default'}
                  ghost={subagentOnly}
                  onClick={() => setSubagentOnly((v) => !v)}
                >
                  含子专家委派
                </Button>
                <Button
                  size="small"
                  type={compactionOnly ? 'primary' : 'default'}
                  ghost={compactionOnly}
                  onClick={() => setCompactionOnly((v) => !v)}
                >
                  含上下文压缩
                </Button>
              </div>
            </>
          )}
        </div>
      </SurfaceCard>

      {/* 4 KPI Summary Cards */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">对话总记录数</span>}
              value={summary.count}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#1F2329', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 text-xs text-[#8F959E]">关联活跃会话 {sessions.length} 个</div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">首字响应耗时 (P50 / P90)</span>}
              value={formatMs(summary.ttft_p50_ms)}
              suffix={<span className="font-mono text-xs font-normal text-[#8F959E]">/ {formatMs(summary.ttft_p90_ms)}</span>}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#1F2329', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 font-mono text-xs text-[#8F959E]">P99: {formatMs(summary.ttft_p99_ms)}</div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">端到端总耗时 (P50 / P90)</span>}
              value={formatMs(summary.duration_p50_ms)}
              suffix={<span className="font-mono text-xs font-normal text-[#8F959E]">/ {formatMs(summary.duration_p90_ms)}</span>}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#1F2329', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 font-mono text-xs text-[#8F959E]">P99: {formatMs(summary.duration_p99_ms)}</div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="outlined" className="h-full border-[#EAECEF] shadow-none" styles={{ body: { padding: 16 } }}>
            <Statistic
              title={<span className="text-xs text-[#646A73]">累计积分消耗</span>}
              value={summary.credits_used.toFixed(2)}
              styles={{ content: { fontSize: 22, fontWeight: 600, color: '#0B7A56', fontFamily: 'monospace' } }}
            />
            <div className="mt-1.5 text-xs text-[#8F959E]">按实际模型调用量自动核算</div>
          </Card>
        </Col>
      </Row>

      {/* Trace / Session Table */}
      <SurfaceCard bodyPadding={0}>
        {mode === 'trace' ? (
          <Table<TraceItem>
            rowKey="id"
            size="small"
            loading={loading}
            columns={traceColumns}
            dataSource={filteredTraces}
            scroll={{ x: 960 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="暂无匹配的 Trace 记录；去「智能体 → 效果测试」或「独立工作台」发起一次对话即可自动记录完整调用链。"
                />
              ),
            }}
            pagination={{
              pageSize: 15,
              size: 'small',
              showSizeChanger: true,
              pageSizeOptions: ['15', '30', '50'],
              showTotal: (t) => `共 ${t} 条 Trace`,
            }}
          />
        ) : (
          <Table<SessionItem>
            rowKey="id"
            size="small"
            loading={loading}
            columns={sessionColumns}
            dataSource={sessions}
            scroll={{ x: 860 }}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无会话记录" /> }}
            pagination={{
              pageSize: 15,
              size: 'small',
              showSizeChanger: true,
              pageSizeOptions: ['15', '30', '50'],
              showTotal: (t) => `共 ${t} 个会话`,
            }}
          />
        )}
      </SurfaceCard>

      {/* External Observability Config Modal */}
      <Modal
        open={showObsModal}
        destroyOnHidden
        width={600}
        title="外部全链路追踪接入 (Eino Callbacks → OTLP / Langfuse)"
        onCancel={() => setShowObsModal(false)}
        footer={
          <Space size={8}>
            <Button onClick={() => setShowObsModal(false)} disabled={savingObs}>关闭</Button>
            <Button loading={savingObs} onClick={() => saveObs(true)}>保存并推送测试 Trace</Button>
            <Button type="primary" loading={savingObs} onClick={() => saveObs(false)}>
              仅保存配置
            </Button>
          </Space>
        }
      >
        <div className="space-y-4 pt-2 text-xs">
          <Alert
            type="info"
            showIcon
            title="一键本地拉起 Phoenix AI Trace + Jaeger"
            description={
              <code className="font-mono text-[11px] text-[#0B7A56]">
                docker compose -f docker-compose.observability.yml up -d
              </code>
            }
          />

          <div className="space-y-2.5 rounded-md bg-[#F8F9FB] p-3.5">
            <Checkbox
              id="obs-otlp-enabled"
              checked={obsCfg.otlp_enabled}
              onChange={(e) => setObsCfg({ ...obsCfg, otlp_enabled: e.target.checked })}
            >
              <span className="font-semibold text-[#1F2329]">
                启用 OpenTelemetry OTLP/HTTP 导出（Arize Phoenix / Jaeger / Grafana Tempo）
              </span>
            </Checkbox>
            <Row gutter={8}>
              <Col span={12}>
                <Input
                  id="obs-otlp-endpoint"
                  name="otlp_endpoint"
                  aria-label="OTLP Endpoint"
                  className="font-mono"
                  value={obsCfg.otlp_endpoint}
                  onChange={(e) => setObsCfg({ ...obsCfg, otlp_endpoint: e.target.value })}
                  placeholder="http://127.0.0.1:4318 或 :6006"
                />
              </Col>
              <Col span={12}>
                <Input
                  id="obs-otlp-service-name"
                  name="otlp_service_name"
                  aria-label="OTLP Service Name"
                  className="font-mono"
                  value={obsCfg.otlp_service_name}
                  onChange={(e) => setObsCfg({ ...obsCfg, otlp_service_name: e.target.value })}
                  placeholder="Service Name"
                />
              </Col>
            </Row>
          </div>

          <div className="space-y-2.5 rounded-md bg-[#F8F9FB] p-3.5">
            <Checkbox
              id="obs-langfuse-enabled"
              checked={obsCfg.langfuse_enabled}
              onChange={(e) => setObsCfg({ ...obsCfg, langfuse_enabled: e.target.checked })}
            >
              <span className="font-semibold text-[#1F2329]">启用私有化 Langfuse 导出（Ingestion API）</span>
            </Checkbox>
            <Input
              id="obs-langfuse-host"
              name="langfuse_host"
              aria-label="Langfuse Host"
              className="font-mono"
              value={obsCfg.langfuse_host}
              onChange={(e) => setObsCfg({ ...obsCfg, langfuse_host: e.target.value })}
              placeholder="Langfuse Host (如 http://127.0.0.1:3000)"
            />
            <Row gutter={8}>
              <Col span={12}>
                <Input
                  id="obs-langfuse-public-key"
                  name="langfuse_public_key"
                  aria-label="Langfuse Public Key"
                  autoComplete="off"
                  className="font-mono"
                  value={obsCfg.langfuse_public_key}
                  onChange={(e) => setObsCfg({ ...obsCfg, langfuse_public_key: e.target.value })}
                  placeholder="Public Key (pk-lf-...)"
                />
              </Col>
              <Col span={12}>
                <Input.Password
                  id="obs-langfuse-secret-key"
                  name="langfuse_secret_key"
                  aria-label="Langfuse Secret Key"
                  autoComplete="new-password"
                  className="font-mono"
                  value={obsCfg.langfuse_secret_key}
                  onChange={(e) => setObsCfg({ ...obsCfg, langfuse_secret_key: e.target.value })}
                  placeholder="Secret Key (sk-lf-...)"
                />
              </Col>
            </Row>
          </div>

          {obsNotice && (
            <Alert type="success" showIcon title="连接测试与保存回执" description={<span className="break-all font-mono text-[11px]">{obsNotice}</span>} />
          )}
        </div>
      </Modal>
    </div>
  )
}
