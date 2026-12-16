import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Progress,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Download,
  GitCompareArrows,
  Layers,
  Play,
  RefreshCw,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react'
import { apiJSON } from '../lib/api'
import { buildBenchmarkCompareMarkdown } from '../lib/benchmarkReport'
import { SurfaceCard } from './ui'

interface BenchmarkRunItem {
  id: string
  dataset_id: string
  dataset_name: string
  category: string
  run_label: string
  git_commit: string
  embedding_model: string
  rerank_model: string
  chat_model: string
  parser_engine: string
  total_cases: number
  passed_cases: number
  pass_rate: number
  recall_at_5: number
  mrr: number
  answer_score: number
  citation_rate: number
  avg_latency_ms: number
  p95_latency_ms: number
  ingest_ms: number
  notes: string
  created_at: string
  metrics?: Record<string, any>
  case_results?: any[]
}

interface BenchmarkSuiteSummary {
  dataset_id: string
  dataset_name: string
  category: string
  group_id: string
  group_name: string
  language: string
  source: string
  description: string
  doc_count: number
  case_count: number
  is_pdf: boolean
  ready: boolean
  missing_files?: string[]
  latest_e2e?: BenchmarkRunItem
  latest_retrieval?: BenchmarkRunItem
  best_e2e?: BenchmarkRunItem
}

interface BenchmarkGroupInfo {
  id: string
  name: string
  description: string
  suite_ids: string[]
  ready_count: number
  total_cases: number
}

interface CompetitorBaselineRef {
  benchmark_name: string
  domain: string
  dataset_ids: string[]
  naive_rag: string
  open_source_ref: string
  frontier_ref: string
  source_note: string
}

interface BatchJobOutcome {
  dataset_id: string
  dataset_name: string
  run_id?: string
  passed_cases: number
  total_cases: number
  pass_rate: number
  recall_at_5: number
  mrr: number
  avg_latency_ms: number
  error?: string
}

interface BatchAsyncJob {
  id: string
  job_type: string
  status: string
  progress_pct: number
  stage: string
  message: string
  error?: string
  started_at: string
  finished_at?: string
  result?: {
    mode?: string
    parser_engine?: string
    run_label?: string
    total_suites?: number
    completed?: number
    succeeded?: number
    avg_pass_rate?: number
    avg_recall_at_5?: number
    avg_mrr?: number
    suites?: BatchJobOutcome[]
  }
}

interface CompareMatrixResp {
  mode: string
  dimension: string
  base_key: string
  target_key: string
  summary: {
    matched_datasets: number
    base_avg_pass_rate?: number
    target_avg_pass_rate?: number
    pass_rate_delta?: number
    base_avg_recall_at_5?: number
    target_avg_recall_at_5?: number
    recall_at_5_delta?: number
    base_avg_mrr?: number
    target_avg_mrr?: number
    mrr_delta?: number
    base_avg_latency_ms?: number
    target_avg_latency_ms?: number
  }
  comparisons: Array<{
    dataset_id: string
    dataset_name: string
    category: string
    base: BenchmarkRunItem
    target: BenchmarkRunItem
    delta: {
      pass_rate_delta: number
      recall_at_5_delta: number
      mrr_delta: number
      answer_score_delta: number
      avg_latency_ms_delta: number
    }
  }>
}

function DeltaTag({ val, suffix = '%', invert = false }: { val: number; suffix?: string; invert?: boolean }) {
  const good = invert ? val <= 0 : val >= 0
  const color = val === 0 ? 'default' : good ? 'success' : 'error'
  const sign = val > 0 ? '+' : ''
  return (
    <Tag variant="filled" color={color} className="m-0 font-mono text-xs">
      {sign}
      {val}
      {suffix}
    </Tag>
  )
}

export function BenchmarkHistoryPanel() {
  const [runs, setRuns] = useState<BenchmarkRunItem[]>([])
  const [suites, setSuites] = useState<BenchmarkSuiteSummary[]>([])
  const [groups, setGroups] = useState<BenchmarkGroupInfo[]>([])
  const [competitors, setCompetitors] = useState<CompetitorBaselineRef[]>([])
  const [suitesWarning, setSuitesWarning] = useState('')
  const [loading, setLoading] = useState(false)

  // Batch runner controls
  const [selectedSuiteIds, setSelectedSuiteIds] = useState<string[]>([])
  const [groupFilter, setGroupFilter] = useState<string>('all')
  const [suiteSearch, setSuiteSearch] = useState<string>('')
  const [runMode, setRunMode] = useState<'retrieval' | 'e2e'>('retrieval')
  const [parserEngine, setParserEngine] = useState<string>('builtin')
  const [limitCases, setLimitCases] = useState<number>(0)
  const [runLabel, setRunLabel] = useState<string>('')
  const [launching, setLaunching] = useState(false)
  const [batchJobs, setBatchJobs] = useState<BatchAsyncJob[]>([])
  const prevJobStatusRef = useRef<string>('')

  // Compare matrix
  const [embModels, setEmbModels] = useState<string[]>([])
  const [labels, setLabels] = useState<string[]>([])
  const [compareDim, setCompareDim] = useState<'embedding' | 'label'>('embedding')
  const [compareMode, setCompareMode] = useState<'retrieval' | 'e2e' | 'all'>('retrieval')
  const [baseKey, setBaseKey] = useState('')
  const [targetKey, setTargetKey] = useState('')
  const [compareData, setCompareData] = useState<CompareMatrixResp | null>(null)

  // Ledger & detail modal
  const [detailRun, setDetailRun] = useState<BenchmarkRunItem | null>(null)
  const [onlyFailedCases, setOnlyFailedCases] = useState(false)
  const [filterDataset, setFilterDataset] = useState<string>('')
  const [filterParser, setFilterParser] = useState<string>('')

  const activeJob = useMemo(
    () => batchJobs.find((j) => j.status === 'running' || j.status === 'queued') || null,
    [batchJobs],
  )
  const latestJob = batchJobs[0] || null

  function exportComparisonMarkdown() {
    if (!compareData || !compareData.comparisons.length) return
    const md = buildBenchmarkCompareMarkdown(compareData)
    if (!md) return
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-benchmark-compare-${Date.now()}.md`
    a.click()
    URL.revokeObjectURL(url)
    message.success('已导出基准对比 Markdown 报告')
  }

  async function loadBatchJobs() {
    try {
      const res = await apiJSON<{ items: BatchAsyncJob[] }>('/api/v1/benchmarks/batch-jobs')
      const items = res.items || []
      setBatchJobs(items)
      const headStatus = items[0]?.status || ''
      if (
        (prevJobStatusRef.current === 'running' || prevJobStatusRef.current === 'queued') &&
        headStatus !== 'running' &&
        headStatus !== 'queued'
      ) {
        loadAll()
      }
      prevJobStatusRef.current = headStatus
    } catch {
      // ignore
    }
  }

  async function loadAll(manual = false) {
    setLoading(true)
    try {
      const [sumRes, runsRes, suitesRes, jobsRes] = await Promise.all([
        apiJSON<{ total_runs: number; unique_datasets: number; embedding_models: string[] }>('/api/v1/benchmarks/summary'),
        apiJSON<{ items: BenchmarkRunItem[] }>('/api/v1/benchmarks/runs?limit=250'),
        apiJSON<{
          suites: BenchmarkSuiteSummary[]
          groups: BenchmarkGroupInfo[]
          competitor_baselines: CompetitorBaselineRef[]
          warning?: string
        }>('/api/v1/benchmarks/suites'),
        apiJSON<{ items: BatchAsyncJob[] }>('/api/v1/benchmarks/batch-jobs').catch(() => ({ items: [] })),
      ])
      const list = runsRes.items || []
      setRuns(list)
      setSuites(suitesRes.suites || [])
      setGroups(suitesRes.groups || [])
      setCompetitors(suitesRes.competitor_baselines || [])
      setSuitesWarning(suitesRes.warning || '')
      setBatchJobs(jobsRes.items || [])
      prevJobStatusRef.current = jobsRes.items?.[0]?.status || ''

      const embs = sumRes.embedding_models || []
      setEmbModels(embs)
      const uniqLabels = Array.from(new Set(list.map((r) => r.run_label).filter(Boolean)))
      setLabels(uniqLabels)
      if (!baseKey && !targetKey) {
        if (embs.length >= 2) {
          setCompareDim('embedding')
          setBaseKey(embs.includes('text-embedding-3-small') ? 'text-embedding-3-small' : embs[0])
          setTargetKey(embs.includes('BAAI/bge-m3') ? 'BAAI/bge-m3' : embs[1])
        } else if (uniqLabels.length >= 2) {
          setCompareDim('label')
          setBaseKey(uniqLabels[1])
          setTargetKey(uniqLabels[0])
        }
      }
      if (manual) {
        message.success(`已刷新 ${list.length} 条评测记录与 ${(suitesRes.suites || []).length} 套评测集`)
      }
    } catch (e: any) {
      setSuitesWarning(e?.message || '加载系统基准评测数据失败，请确认管理员权限或稍后刷新重试')
      if (manual) {
        message.error(e?.message || '刷新评测数据失败')
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  useEffect(() => {
    if (!activeJob) return
    const timer = window.setInterval(() => {
      loadBatchJobs()
    }, 3000)
    return () => window.clearInterval(timer)
  }, [activeJob?.id])

  useEffect(() => {
    if (!baseKey || !targetKey || baseKey === targetKey) {
      setCompareData(null)
      return
    }
    const baseQs =
      compareDim === 'embedding'
        ? `base_embedding=${encodeURIComponent(baseKey)}&target_embedding=${encodeURIComponent(targetKey)}`
        : `base_label=${encodeURIComponent(baseKey)}&target_label=${encodeURIComponent(targetKey)}`
    const qs = compareMode !== 'all' ? `${baseQs}&mode=${encodeURIComponent(compareMode)}` : baseQs
    apiJSON<CompareMatrixResp>(`/api/v1/benchmarks/compare?${qs}`)
      .then((res) => setCompareData(res))
      .catch(() => setCompareData(null))
  }, [compareDim, compareMode, baseKey, targetKey])

  async function launchBatch(targetSuiteIds: string[], customLabel?: string) {
    if (targetSuiteIds.length === 0) {
      message.warning('请先勾选至少 1 套评测集，或点击上方预设分组快速选中')
      return
    }
    setLaunching(true)
    try {
      const res = await apiJSON<{ job: BatchAsyncJob; attached?: boolean; message?: string }>(
        '/api/v1/benchmarks/run-batch',
        {
          method: 'POST',
          body: JSON.stringify({
            suite_ids: targetSuiteIds,
            mode: runMode,
            parser_engine: parserEngine,
            limit_cases: limitCases,
            run_label: (customLabel ?? runLabel).trim(),
          }),
        },
      )
      message.success(res.message || `已启动后台批量评测（${targetSuiteIds.length} 套）`)
      await loadBatchJobs()
    } catch (e: any) {
      message.error(`启动失败：${e?.message || e}`)
    } finally {
      setLaunching(false)
    }
  }

  async function cancelActiveBatch() {
    if (!activeJob) return
    try {
      await apiJSON(`/api/v1/benchmarks/batch-jobs/${activeJob.id}/cancel`, { method: 'POST' })
      message.info('已发送中止指令，后台任务将在当前用例结束后停止并清理临时库')
      await loadBatchJobs()
    } catch (e: any) {
      message.error(`中止失败：${e?.message || e}`)
    }
  }

  async function openRunDetail(id: string) {
    try {
      const full = await apiJSON<BenchmarkRunItem>(`/api/v1/benchmarks/runs/${id}`)
      setOnlyFailedCases(false)
      setDetailRun(full)
    } catch (e: any) {
      message.error(`读取详情失败：${e?.message || e}`)
    }
  }

  async function deleteRun(id: string) {
    try {
      await apiJSON(`/api/v1/benchmarks/runs/${id}`, { method: 'DELETE' })
      message.success('已删除该条评测记录')
      await loadAll()
    } catch (e: any) {
      message.error(`删除失败：${e?.message || e}`)
    }
  }

  function selectGroupPreset(gid: string) {
    setGroupFilter(gid)
    if (gid === 'all') {
      setSelectedSuiteIds(suites.filter((s) => s.ready).map((s) => s.dataset_id))
      return
    }
    const matched = suites.filter((s) => s.group_id === gid && s.ready).map((s) => s.dataset_id)
    setSelectedSuiteIds(matched)
  }

  const readySuiteCount = suites.filter((s) => s.ready).length
  const filteredSuites = useMemo(() => {
    const q = suiteSearch.trim().toLowerCase()
    return suites.filter((s) => {
      if (groupFilter !== 'all' && s.group_id !== groupFilter) return false
      if (!q) return true
      return (
        s.dataset_id.toLowerCase().includes(q) ||
        s.dataset_name.toLowerCase().includes(q) ||
        s.group_name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      )
    })
  }, [suites, groupFilter, suiteSearch])

  const e2eBestAvg = useMemo(() => {
    const withBest = suites.filter((s) => s.best_e2e)
    if (!withBest.length) return '0.0'
    return (withBest.reduce((acc, s) => acc + (s.best_e2e?.pass_rate || 0), 0) / withBest.length).toFixed(1)
  }, [suites])

  const datasetOptions = Array.from(new Set(runs.map((r) => r.dataset_id))).sort()
  const parserOptions = Array.from(new Set(runs.map((r) => r.parser_engine || 'builtin'))).sort()
  const filteredRuns = runs.filter((r) => {
    if (filterDataset && r.dataset_id !== filterDataset) return false
    if (filterParser && (r.parser_engine || 'builtin') !== filterParser) return false
    return true
  })
  const avgRecall = runs.length ? (runs.reduce((s, r) => s + r.recall_at_5, 0) / runs.length).toFixed(1) : '0.0'

  const suiteById = useMemo(() => {
    const map = new Map<string, BenchmarkSuiteSummary>()
    suites.forEach((s) => map.set(s.dataset_id, s))
    return map
  }, [suites])

  const competitorRows = useMemo(() => {
    return competitors.map((c) => {
      const matched = c.dataset_ids.map((id) => suiteById.get(id)).filter((x): x is BenchmarkSuiteSummary => Boolean(x?.best_e2e))
      let corpdockScore = '待实测'
      let corpdockDetail = ''
      if (matched.length > 0) {
        const avgPass = matched.reduce((acc, s) => acc + (s.best_e2e?.pass_rate || 0), 0) / matched.length
        const avgR5 = matched.reduce((acc, s) => acc + (s.best_e2e?.recall_at_5 || 0), 0) / matched.length
        corpdockScore = `${avgPass.toFixed(1)}%`
        corpdockDetail = `覆盖 ${matched.length} 集 · R@5 ${avgR5.toFixed(1)}%`
      }
      return { ...c, corpdockScore, corpdockDetail }
    })
  }, [competitors, suiteById])

  const suiteCols: ColumnsType<BenchmarkSuiteSummary> = [
    {
      title: '系统评测集',
      key: 'name',
      render: (_, s) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-[#1F2329]">{s.dataset_name}</span>
            <Tag variant="filled" color="cyan" className="m-0 text-[11px]">
              {s.group_name}
            </Tag>
            <Tag variant="filled" className="m-0 font-mono text-[11px]">
              {s.language.toUpperCase()}
            </Tag>
            {s.is_pdf && (
              <Tag variant="filled" color="purple" className="m-0 text-[11px]">
                复杂 PDF
              </Tag>
            )}
          </div>
          <div className="font-mono text-[11px] text-[#8F959E]">
            {s.dataset_id} · {s.doc_count} 篇文档 · {s.case_count} 道题
          </div>
        </div>
      ),
    },
    {
      title: '本地文件',
      key: 'ready',
      width: 96,
      render: (_, s) =>
        s.ready ? (
          <Tag variant="filled" color="success" className="m-0">
            已就绪
          </Tag>
        ) : (
          <Tooltip title={`缺少缓存文件：${(s.missing_files || []).join(', ')}`}>
            <Tag variant="filled" color="warning" className="m-0">
              缺 PDF
            </Tag>
          </Tooltip>
        ),
    },
    {
      title: '历史最佳 E2E',
      key: 'best',
      width: 170,
      render: (_, s) =>
        s.best_e2e ? (
          <div className="space-y-0.5">
            <Tag
              variant="filled"
              color={s.best_e2e.pass_rate >= 95 ? 'success' : s.best_e2e.pass_rate >= 85 ? 'processing' : 'warning'}
              className="m-0 font-mono text-xs"
            >
              {s.best_e2e.pass_rate.toFixed(1)}% ({s.best_e2e.passed_cases}/{s.best_e2e.total_cases})
            </Tag>
            <div className="font-mono text-[11px] text-[#646A73]">
              R@5 {s.best_e2e.recall_at_5.toFixed(0)}% · {s.best_e2e.parser_engine || 'builtin'}
            </div>
          </div>
        ) : (
          <span className="text-xs text-[#8F959E]">尚未跑过 E2E</span>
        ),
    },
    {
      title: '最近一次实测',
      key: 'latest',
      width: 155,
      render: (_, s) => {
        const rec = s.latest_e2e || s.latest_retrieval
        if (!rec) return <span className="text-xs text-[#8F959E]">-</span>
        return (
          <Button size="small" type="link" className="px-0 font-mono text-xs" onClick={() => openRunDetail(rec.id)}>
            {rec.pass_rate.toFixed(1)}% · 查看明细
          </Button>
        )
      },
    },
    {
      title: '操作',
      key: 'op',
      width: 96,
      render: (_, s) => (
        <Button
          size="small"
          icon={<Play className="h-3 w-3" />}
          disabled={!s.ready || Boolean(activeJob) || launching}
          onClick={() => launchBatch([s.dataset_id], runLabel || `ui-single-${s.dataset_id}`)}
        >
          单集跑
        </Button>
      ),
    },
  ]

  const compareCols: ColumnsType<CompareMatrixResp['comparisons'][number]> = [
    {
      title: '评测集',
      key: 'ds',
      render: (_, row) => (
        <div>
          <div className="font-medium text-[#1F2329]">{row.dataset_name}</div>
          <div className="font-mono text-[11px] text-[#8F959E]">{row.dataset_id}</div>
        </div>
      ),
    },
    {
      title: '基线 Recall@5',
      key: 'br5',
      width: 115,
      render: (_, row) => <span className="font-mono">{row.base.recall_at_5.toFixed(1)}%</span>,
    },
    {
      title: '新方案 Recall@5',
      key: 'tr5',
      width: 120,
      render: (_, row) => <span className="font-mono font-medium">{row.target.recall_at_5.toFixed(1)}%</span>,
    },
    {
      title: 'ΔRecall@5',
      key: 'dr5',
      width: 105,
      render: (_, row) => <DeltaTag val={row.delta.recall_at_5_delta} />,
    },
    {
      title: '基线 MRR',
      key: 'bmrr',
      width: 100,
      render: (_, row) => <span className="font-mono">{row.base.mrr.toFixed(1)}%</span>,
    },
    {
      title: '新方案 MRR',
      key: 'tmrr',
      width: 105,
      render: (_, row) => <span className="font-mono font-medium">{row.target.mrr.toFixed(1)}%</span>,
    },
    {
      title: 'ΔMRR',
      key: 'dmrr',
      width: 95,
      render: (_, row) => <DeltaTag val={row.delta.mrr_delta} />,
    },
    {
      title: 'Δ延迟',
      key: 'dlat',
      width: 105,
      render: (_, row) => <DeltaTag val={row.delta.avg_latency_ms_delta} suffix="ms" invert />,
    },
  ]

  const runCols: ColumnsType<BenchmarkRunItem> = [
    {
      title: '评测集',
      key: 'dataset',
      render: (_, r) => (
        <div>
          <div className="font-medium text-[#1F2329]">{r.dataset_name}</div>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Tag variant="filled" className="m-0 font-mono text-[11px]">
              {r.dataset_id}
            </Tag>
            {r.run_label && (
              <Tag variant="filled" color="blue" className="m-0 font-mono text-[11px]">
                {r.run_label}
              </Tag>
            )}
          </div>
        </div>
      ),
    },
    {
      title: 'Embedding / 解析',
      key: 'stack',
      width: 230,
      render: (_, r) => (
        <div className="space-y-0.5 text-xs">
          <div className="font-mono text-[#1F2329]">{r.embedding_model || '-'}</div>
          <div className="text-[#646A73]">
            rerank: {r.rerank_model || 'off'} · parser: {r.parser_engine || 'builtin'}
          </div>
        </div>
      ),
    },
    {
      title: '通过率',
      dataIndex: 'pass_rate',
      key: 'pass_rate',
      width: 118,
      render: (v: number, r) => (
        <Tag variant="filled" color={v >= 85 ? 'success' : v >= 70 ? 'warning' : 'error'} className="m-0 font-mono">
          {v.toFixed(1)}% ({r.passed_cases}/{r.total_cases})
        </Tag>
      ),
    },
    {
      title: 'Recall@5',
      dataIndex: 'recall_at_5',
      key: 'r5',
      width: 88,
      render: (v: number) => <span className="font-mono">{v.toFixed(1)}%</span>,
    },
    {
      title: 'MRR',
      dataIndex: 'mrr',
      key: 'mrr',
      width: 78,
      render: (v: number) => <span className="font-mono">{v.toFixed(1)}%</span>,
    },
    {
      title: '均耗时 / 入库',
      key: 'lat',
      width: 132,
      render: (_, r) => (
        <span className="font-mono text-xs text-[#646A73]">
          {r.avg_latency_ms}ms / {(r.ingest_ms / 1000).toFixed(1)}s
        </span>
      ),
    },
    {
      title: 'Commit / 时间',
      key: 'meta',
      width: 150,
      render: (_, r) => (
        <div className="text-xs text-[#646A73]">
          <div className="font-mono">{r.git_commit || '-'}</div>
          <div>{new Date(r.created_at).toLocaleString()}</div>
        </div>
      ),
    },
    {
      title: '操作',
      key: 'act',
      width: 100,
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" type="link" className="px-1" onClick={() => openRunDetail(r.id)}>
            明细
          </Button>
          <Popconfirm title="确认删除这条评测历史？" okText="删除" cancelText="取消" onConfirm={() => deleteRun(r.id)}>
            <Button size="small" type="text" danger aria-label={`删除评测记录 ${r.id}`} icon={<Trash2 className="h-3.5 w-3.5" />} />
          </Popconfirm>
        </Space>
      ),
    },
  ]

  const dimOptions = compareDim === 'embedding' ? embModels : labels
  const detailCases = useMemo(() => {
    const all = detailRun?.case_results || []
    return onlyFailedCases ? all.filter((c: any) => !c.passed) : all
  }, [detailRun, onlyFailedCases])

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card size="small">
          <Statistic title="内置系统评测集" value={readySuiteCount} suffix={`/ ${suites.length} 就绪`} />
        </Card>
        <Card size="small">
          <Statistic title="累计入库评测记录" value={runs.length} />
        </Card>
        <Card size="small">
          <Statistic title="全库最佳 E2E 均分" value={e2eBestAvg} suffix="%" />
        </Card>
        <Card size="small">
          <Statistic title="全库平均 Recall@5" value={avgRecall} suffix="%" />
        </Card>
      </div>

      {suitesWarning && <Alert type="warning" showIcon title={suitesWarning} />}

      {/* 1. System Benchmark Suite Management & One-Click Batch Runner */}
      <SurfaceCard
        title={
          <span className="inline-flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#0D9468]" />
            <span>系统评测集管理与一键批量压测</span>
          </span>
        }
        extra={
          <Space size={8}>
            <Button size="small" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={loading} onClick={() => loadAll(true)}>
              刷新全部
            </Button>
            <Button
              size="small"
              type="primary"
              icon={<Play className="h-3.5 w-3.5" />}
              loading={launching}
              disabled={selectedSuiteIds.length === 0 || Boolean(activeJob)}
              onClick={() => launchBatch(selectedSuiteIds)}
            >
              一键批量评测 ({selectedSuiteIds.length})
            </Button>
          </Space>
        }
      >
        <div className="space-y-3">
          {/* Active or Latest F5-Resilient Background Batch Job Banner */}
          {activeJob && (
            <div className="rounded-lg border border-[#BCEBDC] bg-[#F2FBF7] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#0F5132]">
                    <span>后台持久化批量评测运行中 · F5 刷新不中断</span>
                    <Tag color="processing" className="m-0 font-mono text-xs">
                      {activeJob.id}
                    </Tag>
                  </div>
                  <div className="text-xs text-[#3F6B58]">{activeJob.message || activeJob.stage}</div>
                </div>
                <Button size="small" danger icon={<Square className="h-3 w-3" />} onClick={cancelActiveBatch}>
                  中止批次
                </Button>
              </div>
              <Progress percent={activeJob.progress_pct} size="small" status="active" className="mt-2 mb-0" />
              {activeJob.result?.suites && activeJob.result.suites.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {activeJob.result.suites.map((st) => (
                    <Tag key={st.dataset_id} color={st.error ? 'error' : st.pass_rate >= 90 ? 'success' : 'warning'} className="m-0 font-mono text-[11px]">
                      {st.dataset_id}: {st.error ? 'ERR' : `${st.pass_rate}%`}
                    </Tag>
                  ))}
                </div>
              )}
            </div>
          )}

          {!activeJob && latestJob && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAECEF] bg-[#FAFAFB] px-3 py-2 text-xs text-[#646A73]">
              <div className="flex flex-wrap items-center gap-2">
                {latestJob.status === 'completed' ? (
                  <CheckCircle2 className="h-4 w-4 text-[#0D9468]" />
                ) : (
                  <XCircle className="h-4 w-4 text-[#D93025]" />
                )}
                <span>
                  最近批次 <strong className="font-mono text-[#1F2329]">{latestJob.id}</strong>（
                  {latestJob.result?.run_label || latestJob.status}）：已完成{' '}
                  <strong>{latestJob.result?.completed ?? 0}/{latestJob.result?.total_suites ?? 0}</strong> 套
                  {latestJob.result?.avg_pass_rate !== undefined && (
                    <>
                      {' '}
                      · 均通过率 <strong className="text-[#0D9468]">{latestJob.result.avg_pass_rate}%</strong> · 均 R@5{' '}
                      <strong>{latestJob.result.avg_recall_at_5}%</strong>
                    </>
                  )}
                </span>
              </div>
              <span>{latestJob.finished_at ? new Date(latestJob.finished_at).toLocaleString() : ''}</span>
            </div>
          )}

          {/* One-Click Preset Batch Group Selector */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-[#646A73]">一键勾选批次：</span>
            <Button
              size="small"
              type={groupFilter === 'all' ? 'primary' : 'default'}
              ghost={groupFilter === 'all'}
              onClick={() => selectGroupPreset('all')}
            >
              全部就绪 ({readySuiteCount})
            </Button>
            {groups.map((g) => (
              <Tooltip key={g.id} title={g.description}>
                <Button
                  size="small"
                  type={groupFilter === g.id ? 'primary' : 'default'}
                  ghost={groupFilter === g.id}
                  onClick={() => selectGroupPreset(g.id)}
                >
                  {g.name} ({g.ready_count})
                </Button>
              </Tooltip>
            ))}
            {selectedSuiteIds.length > 0 && (
              <Button size="small" type="link" onClick={() => setSelectedSuiteIds([])}>
                清空勾选
              </Button>
            )}
          </div>

          {/* Batch Parameters Toolbar */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#EFEFF2] bg-[#FAFAFB] p-2.5">
            <Select
              size="small"
              value={runMode}
              onChange={setRunMode}
              style={{ width: 165 }}
              options={[
                { value: 'retrieval', label: '纯检索 Retrieval（极速）' },
                { value: 'e2e', label: '端到端问答 E2E（全链路）' },
              ]}
            />
            <Select
              size="small"
              value={parserEngine}
              onChange={setParserEngine}
              style={{ width: 185 }}
              options={[
                { value: 'builtin', label: '引擎：内置 DocReader' },
                { value: 'opendataloader', label: '引擎：OpenDataLoader' },
                { value: 'mineru_cloud', label: '引擎：MinerU Cloud' },
                { value: 'markitdown', label: '引擎：MarkItDown' },
              ]}
            />
            <Select
              size="small"
              value={limitCases}
              onChange={setLimitCases}
              style={{ width: 145 }}
              options={[
                { value: 0, label: '用例：全量执行' },
                { value: 5, label: '用例：每集前 5 题' },
                { value: 3, label: '用例：每集前 3 题' },
              ]}
            />
            <Input
              size="small"
              placeholder="批次标签（可选，如 round6-odl）"
              value={runLabel}
              onChange={(e) => setRunLabel(e.target.value)}
              style={{ width: 210 }}
            />
            <Input.Search
              size="small"
              allowClear
              placeholder="搜索评测集名称或 ID"
              value={suiteSearch}
              onChange={(e) => setSuiteSearch(e.target.value)}
              style={{ width: 200 }}
            />
          </div>

          <Table
            rowKey="dataset_id"
            size="small"
            loading={loading}
            columns={suiteCols}
            dataSource={filteredSuites}
            pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
            rowSelection={{
              selectedRowKeys: selectedSuiteIds,
              onChange: (keys) => setSelectedSuiteIds(keys.map(String)),
              getCheckboxProps: (rec) => ({ disabled: !rec.ready }),
            }}
          />
        </div>
      </SurfaceCard>

      {/* 2. Open-Source Competitor Benchmark Reference */}
      {competitorRows.length > 0 && (
        <SurfaceCard
          title={
            <span className="inline-flex items-center gap-2">
              <Award className="h-4 w-4 text-[#0D9468]" />
              <span>开源竞品与公开榜单横向参考（真实数据库最佳 E2E 对照）</span>
            </span>
          }
        >
          <Table
            rowKey="benchmark_name"
            size="small"
            pagination={false}
            dataSource={competitorRows}
            columns={[
              {
                title: '公开评测基准',
                key: 'name',
                render: (_, r) => (
                  <div>
                    <div className="font-medium text-[#1F2329]">{r.benchmark_name}</div>
                    <div className="text-[11px] text-[#8F959E]">{r.domain}</div>
                  </div>
                ),
              },
              { title: '朴素向量 RAG', dataIndex: 'naive_rag', width: 175 },
              { title: '主流开源参考', dataIndex: 'open_source_ref', width: 195 },
              { title: '前沿 Agentic 参考', dataIndex: 'frontier_ref', width: 195 },
              {
                title: '企坞 CorpDock 实测',
                key: 'cd',
                width: 165,
                render: (_, r) => (
                  <div>
                    <Tag variant="filled" color={r.corpdockScore === '待实测' ? 'default' : 'success'} className="m-0 font-mono font-semibold">
                      {r.corpdockScore}
                    </Tag>
                    {r.corpdockDetail && <div className="pt-0.5 text-[11px] text-[#646A73]">{r.corpdockDetail}</div>}
                  </div>
                ),
              },
            ]}
          />
        </SurfaceCard>
      )}

      {/* 3. Model / Embedding / Label A/B Comparison Matrix */}
      <SurfaceCard
        title={
          <span className="inline-flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-[#0D9468]" />
            <span>模型 / Embedding / 批次标签 A/B 历史对比</span>
          </span>
        }
        extra={
          <Space size={8}>
            {compareData && compareData.comparisons.length > 0 && (
              <Button size="small" icon={<Download className="h-3.5 w-3.5" />} onClick={exportComparisonMarkdown}>
                导出对比 Markdown
              </Button>
            )}
          </Space>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Select
            size="small"
            value={compareDim}
            onChange={(v) => {
              setCompareDim(v)
              setCompareMode(v === 'embedding' ? 'retrieval' : 'all')
              setBaseKey('')
              setTargetKey('')
            }}
            style={{ width: 168 }}
            options={[
              { value: 'embedding', label: '按 Embedding 对比' },
              { value: 'label', label: '按评测标签对比' },
            ]}
          />
          <Select
            size="small"
            value={compareMode}
            onChange={setCompareMode}
            style={{ width: 150 }}
            options={[
              { value: 'retrieval', label: '同口径：纯检索' },
              { value: 'e2e', label: '同口径：端到端问答' },
              { value: 'all', label: '全部模式 (混合)' },
            ]}
          />
          <Select
            size="small"
            placeholder="选择基线 (Base)"
            value={baseKey || undefined}
            onChange={setBaseKey}
            style={{ minWidth: 220 }}
            options={dimOptions.map((x) => ({ value: x, label: x }))}
          />
          <ArrowRight className="h-4 w-4 text-[#8F959E]" />
          <Select
            size="small"
            placeholder="选择新方案 (Target)"
            value={targetKey || undefined}
            onChange={setTargetKey}
            style={{ minWidth: 220 }}
            options={dimOptions.map((x) => ({ value: x, label: x }))}
          />
        </div>

        {compareData && compareData.comparisons.length > 0 ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-3 rounded-lg bg-[#F7F8FA] p-3 text-xs">
              <span>
                匹配数据集：<strong>{compareData.summary.matched_datasets}</strong>
              </span>
              <span>
                均 Recall@5：<strong>{compareData.summary.base_avg_recall_at_5}%</strong> →{' '}
                <strong>{compareData.summary.target_avg_recall_at_5}%</strong>{' '}
                <DeltaTag val={compareData.summary.recall_at_5_delta || 0} />
              </span>
              <span>
                均 MRR：<strong>{compareData.summary.base_avg_mrr}%</strong> →{' '}
                <strong>{compareData.summary.target_avg_mrr}%</strong>{' '}
                <DeltaTag val={compareData.summary.mrr_delta || 0} />
              </span>
            </div>
            <Table
              rowKey="dataset_id"
              size="small"
              pagination={false}
              columns={compareCols}
              dataSource={compareData.comparisons}
            />
          </div>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="选择两组不同的 Embedding 模型或评测标签，即可自动比对同数据集下的召回与延迟变化"
          />
        )}
      </SurfaceCard>

      {/* 4. Persistent Run Ledger */}
      <SurfaceCard
        title={`PostgreSQL 持久化基准评测记录（${filteredRuns.length}/${runs.length}）`}
        extra={
          <Space size={8}>
            <Select
              size="small"
              allowClear
              placeholder="按解析引擎筛选"
              value={filterParser || undefined}
              onChange={(v) => setFilterParser(v || '')}
              style={{ width: 155 }}
              options={parserOptions.map((p) => ({ value: p, label: p }))}
            />
            <Select
              size="small"
              allowClear
              placeholder="按数据集筛选"
              value={filterDataset || undefined}
              onChange={(v) => setFilterDataset(v || '')}
              style={{ minWidth: 210 }}
              options={datasetOptions.map((d) => ({ value: d, label: d }))}
            />
          </Space>
        }
      >
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={runCols}
          dataSource={filteredRuns}
          pagination={{ pageSize: 12, hideOnSinglePage: true, showSizeChanger: false }}
        />
      </SurfaceCard>

      {/* Run Detail & Failed-Case Root-Cause Inspector */}
      <Modal
        open={!!detailRun}
        onCancel={() => setDetailRun(null)}
        footer={null}
        width={980}
        title={detailRun ? `${detailRun.dataset_name} · ${detailRun.embedding_model} (${detailRun.run_label || detailRun.id})` : ''}
      >
        {detailRun && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Space wrap>
                <Tag color="blue">Pass: {detailRun.pass_rate}% ({detailRun.passed_cases}/{detailRun.total_cases})</Tag>
                <Tag color="green">Recall@5: {detailRun.recall_at_5}%</Tag>
                <Tag color="purple">MRR: {detailRun.mrr}%</Tag>
                <Tag>Avg Latency: {detailRun.avg_latency_ms}ms</Tag>
                <Tag>Parser: {detailRun.parser_engine || 'builtin'}</Tag>
              </Space>
              <Space size={6}>
                <span className="text-xs text-[#646A73]">仅看失败用例</span>
                <Switch size="small" checked={onlyFailedCases} onChange={setOnlyFailedCases} />
              </Space>
            </div>
            <Table
              rowKey="id"
              size="small"
              pagination={{ pageSize: 8, hideOnSinglePage: true }}
              dataSource={detailCases}
              expandable={{
                expandedRowRender: (rec: any) => (
                  <div className="space-y-1.5 rounded bg-[#FAFAFB] p-2.5 text-xs">
                    <div>
                      <span className="font-medium text-[#1F2329]">完整提问：</span>
                      {rec.query}
                    </div>
                    <div>
                      <span className="font-medium text-[#1F2329]">预期答案：</span>
                      <span className="font-mono">{Array.isArray(rec.expected) ? rec.expected.join(' | ') : '-'}</span>
                      {' · '}
                      <span className="font-medium text-[#1F2329]">Top-1 文档：</span>
                      <span className="font-mono">{rec.top1_doc || '-'}</span>
                    </div>
                    {rec.reply_preview && (
                      <div>
                        <span className="font-medium text-[#1F2329]">回答预览：</span>
                        <span className="whitespace-pre-wrap text-[#374151]">{rec.reply_preview}</span>
                      </div>
                    )}
                    {rec.error && (
                      <div className="text-[#D93025]">
                        <span className="font-medium">错误信息：</span>
                        {rec.error}
                      </div>
                    )}
                  </div>
                ),
              }}
              columns={[
                { title: 'ID', dataIndex: 'id', width: 105 },
                { title: '问题', dataIndex: 'query', ellipsis: true },
                {
                  title: '结果',
                  dataIndex: 'passed',
                  width: 72,
                  render: (p: boolean) => <Tag color={p ? 'success' : 'error'}>{p ? 'PASS' : 'FAIL'}</Tag>,
                },
                {
                  title: '切片命中',
                  dataIndex: 'chunk_has_answer',
                  width: 82,
                  render: (h: boolean) => <Tag color={h ? 'cyan' : 'default'}>{h ? 'HIT' : 'MISS'}</Tag>,
                },
                { title: 'Rank', dataIndex: 'rank', width: 62 },
                { title: '耗时', dataIndex: 'latency_ms', width: 82, render: (v: number) => `${v}ms` },
              ]}
            />
          </div>
        )}
      </Modal>
    </div>
  )
}
