import { useEffect, useState } from 'react'
import { Button, Card, Empty, Modal, Select, Space, Statistic, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { ArrowRight, Download, GitCompareArrows, RefreshCw } from 'lucide-react'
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
  case_results?: any[]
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
  const [loading, setLoading] = useState(false)
  const [embModels, setEmbModels] = useState<string[]>([])
  const [labels, setLabels] = useState<string[]>([])
  const [compareDim, setCompareDim] = useState<'embedding' | 'label'>('embedding')
  const [compareMode, setCompareMode] = useState<'retrieval' | 'e2e' | 'all'>('retrieval')
  const [baseKey, setBaseKey] = useState('')
  const [targetKey, setTargetKey] = useState('')
  const [compareData, setCompareData] = useState<CompareMatrixResp | null>(null)
  const [detailRun, setDetailRun] = useState<BenchmarkRunItem | null>(null)
  const [filterDataset, setFilterDataset] = useState<string>('')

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
  }

  async function loadAll() {
    setLoading(true)
    try {
      const [sumRes, runsRes] = await Promise.all([
        apiJSON<{ total_runs: number; unique_datasets: number; embedding_models: string[] }>('/api/v1/benchmarks/summary'),
        apiJSON<{ items: BenchmarkRunItem[] }>('/api/v1/benchmarks/runs?limit=200'),
      ])
      const list = runsRes.items || []
      setRuns(list)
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
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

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

  async function openRunDetail(id: string) {
    try {
      const full = await apiJSON<BenchmarkRunItem>(`/api/v1/benchmarks/runs/${id}`)
      setDetailRun(full)
    } catch {}
  }

  const uniqDatasets = new Set(runs.map((r) => r.dataset_id)).size
  const datasetOptions = Array.from(new Set(runs.map((r) => r.dataset_id))).sort()
  const filteredRuns = filterDataset ? runs.filter((r) => r.dataset_id === filterDataset) : runs
  const avgRecall = runs.length ? (runs.reduce((s, r) => s + r.recall_at_5, 0) / runs.length).toFixed(1) : '0.0'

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
          <div className="flex items-center gap-1.5 pt-0.5">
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
      width: 95,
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
      width: 90,
      render: (v: number) => <span className="font-mono">{v.toFixed(1)}%</span>,
    },
    {
      title: 'MRR',
      dataIndex: 'mrr',
      key: 'mrr',
      width: 80,
      render: (v: number) => <span className="font-mono">{v.toFixed(1)}%</span>,
    },
    {
      title: '均耗时 / 入库',
      key: 'lat',
      width: 135,
      render: (_, r) => (
        <span className="font-mono text-xs text-[#646A73]">
          {r.avg_latency_ms}ms / {(r.ingest_ms / 1000).toFixed(1)}s
        </span>
      ),
    },
    {
      title: 'Commit / 时间',
      key: 'meta',
      width: 155,
      render: (_, r) => (
        <div className="text-xs text-[#646A73]">
          <div className="font-mono">{r.git_commit || '-'}</div>
          <div>{new Date(r.created_at).toLocaleString()}</div>
        </div>
      ),
    },
    {
      title: '详情',
      key: 'act',
      width: 72,
      render: (_, r) => (
        <Button size="small" type="link" onClick={() => openRunDetail(r.id)}>
          查看
        </Button>
      ),
    },
  ]

  const dimOptions = compareDim === 'embedding' ? embModels : labels

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card size="small">
          <Statistic title="累计入库评测记录" value={runs.length} />
        </Card>
        <Card size="small">
          <Statistic title="已覆盖基准数据集" value={uniqDatasets} />
        </Card>
        <Card size="small">
          <Statistic title="已对比 Embedding 模型" value={embModels.length} />
        </Card>
        <Card size="small">
          <Statistic title="全库平均 Recall@5" value={avgRecall} suffix="%" />
        </Card>
      </div>

      <SurfaceCard
        title={
          <span className="inline-flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-[#00A870]" />
            <span>模型 / Embedding 切换 A/B 历史对比</span>
          </span>
        }
        extra={
          <Space size={8}>
            {compareData && compareData.comparisons.length > 0 && (
              <Button size="small" icon={<Download className="h-3.5 w-3.5" />} onClick={exportComparisonMarkdown}>
                导出对比 Markdown
              </Button>
            )}
            <Button size="small" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={loading} onClick={loadAll}>
              刷新数据库记录
            </Button>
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

      <SurfaceCard
        title={`PostgreSQL 持久化基准评测记录（${filteredRuns.length}/${runs.length}）`}
        extra={
          <Select
            size="small"
            allowClear
            placeholder="按数据集筛选"
            value={filterDataset || undefined}
            onChange={(v) => setFilterDataset(v || '')}
            style={{ minWidth: 210 }}
            options={datasetOptions.map((d) => ({ value: d, label: d }))}
          />
        }
      >
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={runCols}
          dataSource={filteredRuns}
          pagination={{ pageSize: 12, showSizeChanger: false }}
        />
      </SurfaceCard>

      <Modal
        open={!!detailRun}
        onCancel={() => setDetailRun(null)}
        footer={null}
        width={920}
        title={detailRun ? `${detailRun.dataset_name} · ${detailRun.embedding_model} (${detailRun.run_label})` : ''}
      >
        {detailRun && (
          <div className="space-y-3">
            <Space wrap>
              <Tag color="blue">Pass: {detailRun.pass_rate}%</Tag>
              <Tag color="green">Recall@5: {detailRun.recall_at_5}%</Tag>
              <Tag color="purple">MRR: {detailRun.mrr}%</Tag>
              <Tag>Avg Latency: {detailRun.avg_latency_ms}ms</Tag>
              <Tag>Parser: {detailRun.parser_engine}</Tag>
            </Space>
            <Table
              rowKey="id"
              size="small"
              pagination={{ pageSize: 8 }}
              dataSource={detailRun.case_results || []}
              columns={[
                { title: 'ID', dataIndex: 'id', width: 100 },
                { title: '问题', dataIndex: 'query', ellipsis: true },
                {
                  title: '结果',
                  dataIndex: 'passed',
                  width: 72,
                  render: (p: boolean) => <Tag color={p ? 'success' : 'error'}>{p ? 'PASS' : 'FAIL'}</Tag>,
                },
                { title: 'Rank', dataIndex: 'rank', width: 65 },
                { title: '耗时', dataIndex: 'latency_ms', width: 80, render: (v: number) => `${v}ms` },
              ]}
            />
          </div>
        )}
      </Modal>
    </div>
  )
}
