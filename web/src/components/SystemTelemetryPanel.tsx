import { useEffect, useState } from 'react'
import { Alert, Button, Card, Col, Descriptions, Divider, Progress, Row, Statistic, Tag, Tooltip as AntTooltip } from 'antd'
import { CheckCircleOutlined, ClockCircleOutlined } from '@ant-design/icons'
import { Activity, Check, Copy, Cpu, Database, Download, Gauge, RefreshCw, ShieldCheck, Zap } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { apiJSON, downloadWithAuth } from '../lib/api'
import { copyTextReliable } from '../lib/clipboard'
import { evaluateTelemetryHealth, formatHitRatePct, formatUptimeZh } from '../lib/telemetryFormat'
import {
  buildReadinessBriefMarkdown,
  mapReadinessPillarToSection,
  type ReadinessBriefResp,
  type ReadinessTargetSection,
} from '../lib/readinessBrief'

interface TelemetryResp {
  runtime: {
    go_version: string
    uptime_seconds: number
    goroutines: number
    heap_alloc_mb: number
    sys_mb: number
    gc_cycles: number
    last_gc_pause_ms: number
  }
  http: {
    in_flight: number
    requests_2xx: number
    requests_4xx: number
    requests_5xx: number
    total_requests: number
    avg_latency_ms: number
    error_rate_pct: number
  }
  agent_runs: { active_runs: number }
  llm_retries: { attempted: number; succeeded: number; exhausted: number }
  embed_cache: { hits: number; coalesced: number; misses: number; entries: number; hit_rate_pct: number }
  db_pool: { acquired: number; idle: number; total: number; max: number }
  daily_traces: Array<{ date: string; queries: number; avg_latency_ms: number; p95_latency_ms: number; tokens: number }>
  sampled_at: string
}

interface SystemTelemetryPanelProps {
  onNavigateSection?: (section: ReadinessTargetSection) => void
  appVersion?: string
}

export default function SystemTelemetryPanel({ onNavigateSection, appVersion }: SystemTelemetryPanelProps = {}) {
  const [data, setData] = useState<TelemetryResp | null>(null)
  const [readiness, setReadiness] = useState<ReadinessBriefResp | null>(null)
  const [copiedBrief, setCopiedBrief] = useState(false)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const [res, brief] = await Promise.all([
        apiJSON<TelemetryResp>('/api/v1/system/telemetry'),
        apiJSON<ReadinessBriefResp>('/api/v1/enterprise/readiness-brief').catch(() => null),
      ])
      setData(res)
      setReadiness(brief)
    } catch {
      setData(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  if (!data) {
    return null
  }

  const health = evaluateTelemetryHealth({
    heapAllocMb: data.runtime.heap_alloc_mb,
    errorRatePct: data.http.error_rate_pct,
    avgLatencyMs: data.http.avg_latency_ms,
  })
  const hitLabel = formatHitRatePct(data.embed_cache.hits, data.embed_cache.coalesced, data.embed_cache.misses)
  const dbMax = data.db_pool.max || 20
  const dbPct = Math.min(100, Math.round((data.db_pool.acquired / dbMax) * 100))

  const healthTagColor =
    health.grade === 'excellent' ? 'success' : health.grade === 'good' ? 'processing' : 'warning'

  return (
    <Card
      size="small"
      variant="outlined"
      className="mt-4 border-[#EAECEF] shadow-none"
      title={
        <div className="flex flex-wrap items-center gap-2">
          <Activity className="h-4 w-4 text-[#0D9468]" />
          <span>实时运行遥测与性能大盘</span>
          <Tag variant="filled" color={healthTagColor} className="m-0 text-[11px]">
            {health.label}
          </Tag>
        </div>
      }
      extra={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-[#646A73]">
            连续运行 {formatUptimeZh(data.runtime.uptime_seconds)}
          </span>
          <AntTooltip title="导出零密钥企业工作台配置快照（用于版本留档与跨环境迁移）">
            <Button
              size="small"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() =>
                downloadWithAuth(
                  '/api/v1/system/config-snapshot?download=1',
                  `corpdock-config-snapshot-${new Date().toISOString().slice(0, 10)}.json`,
                ).catch(() => {})
              }
            >
              导出配置快照
            </Button>
          </AntTooltip>
          <Button
            size="small"
            loading={loading}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={load}
          >
            刷新
          </Button>
        </div>
      }
    >
      {/* 4 Live KPI Metrics (flat borderless cells, zero card-in-card) */}
      <Row gutter={[12, 12]}>
        <Col xs={24} sm={12} lg={6}>
          <div className="rounded-md bg-[#F8F9FB] px-3.5 py-3">
            <Statistic
              title={
                <span className="flex items-center justify-between text-[11px] text-[#646A73]">
                  <span>Go 堆内存 / 协程</span>
                  <Cpu className="h-3.5 w-3.5 text-[#0D9468]" />
                </span>
              }
              value={data.runtime.heap_alloc_mb.toFixed(1)}
              suffix="MB"
              styles={{ content: { fontSize: 18, fontWeight: 600, fontFamily: 'ui-monospace, monospace' } }}
            />
            <div className="mt-1 text-[11px] text-[#8F959E]">
              协程 {data.runtime.goroutines} · GC {data.runtime.gc_cycles} 次
            </div>
          </div>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <div className="rounded-md bg-[#F8F9FB] px-3.5 py-3">
            <Statistic
              title={
                <span className="flex items-center justify-between text-[11px] text-[#646A73]">
                  <span>API 延迟 / 错误率</span>
                  <Gauge className="h-3.5 w-3.5 text-[#0D9468]" />
                </span>
              }
              value={data.http.avg_latency_ms.toFixed(1)}
              suffix="ms"
              styles={{ content: { fontSize: 18, fontWeight: 600, fontFamily: 'ui-monospace, monospace' } }}
            />
            <div className="mt-1 text-[11px] text-[#8F959E]">
              累计 {data.http.total_requests} 次 · 5xx {data.http.error_rate_pct.toFixed(2)}%
            </div>
          </div>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <div className="rounded-md bg-[#F8F9FB] px-3.5 py-3">
            <Statistic
              title={
                <span className="flex items-center justify-between text-[11px] text-[#646A73]">
                  <span>向量缓存命中率</span>
                  <Zap className="h-3.5 w-3.5 text-[#0D9468]" />
                </span>
              }
              value={hitLabel}
              styles={{ content: { fontSize: 18, fontWeight: 600, fontFamily: 'ui-monospace, monospace' } }}
            />
            <div className="mt-1 text-[11px] text-[#8F959E]">
              常驻 {data.embed_cache.entries} 条 · 并发中 {data.agent_runs.active_runs} 对话
            </div>
          </div>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <div className="rounded-md bg-[#F8F9FB] px-3.5 py-3">
            <Statistic
              title={
                <span className="flex items-center justify-between text-[11px] text-[#646A73]">
                  <span>PG17 连接池水位</span>
                  <Database className="h-3.5 w-3.5 text-[#0D9468]" />
                </span>
              }
              value={`${data.db_pool.acquired} / ${dbMax}`}
              styles={{ content: { fontSize: 18, fontWeight: 600, fontFamily: 'ui-monospace, monospace' } }}
            />
            <div className="mt-1 flex items-center gap-2">
              <Progress
                percent={dbPct}
                size="small"
                showInfo={false}
                strokeColor={dbPct > 80 ? '#D97706' : '#0D9468'}
                className="mb-0 flex-1"
              />
              <span className="shrink-0 text-[10.5px] text-[#8F959E]">
                空闲 {data.db_pool.idle} · 重试 {data.llm_retries.succeeded}/{data.llm_retries.attempted}
              </span>
            </div>
          </div>
        </Col>
      </Row>

      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2, lg: 4 }}
        className="mt-3"
        items={[
          { key: 'go', label: 'Runtime', children: <span className="font-mono text-xs">{data.runtime.go_version}</span> },
          { key: 'sys', label: '系统保留内存', children: <span className="font-mono text-xs">{data.runtime.sys_mb.toFixed(1)} MB</span> },
          { key: 'gc', label: '最近 GC 停顿', children: <span className="font-mono text-xs">{data.runtime.last_gc_pause_ms.toFixed(2)} ms</span> },
          { key: 'inflight', label: '在途请求', children: <span className="font-mono text-xs">{data.http.in_flight}</span> },
        ]}
      />

      {/* 6-Pillar Enterprise Production Readiness Scorecard */}
      {readiness && Array.isArray(readiness.pillars) && readiness.pillars.length > 0 && (
        <>
          <Divider className="my-4" />
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#0D9468]" />
                <span className="text-[13px] font-semibold text-[#1F2329]">6 维企业生产就绪度体检</span>
                <Tag
                  variant="filled"
                  color={readiness.score >= 80 ? 'success' : readiness.score >= 65 ? 'processing' : 'warning'}
                  className="m-0 font-mono text-[11px]"
                >
                  {readiness.score}/100 · {readiness.grade} 级
                </Tag>
              </div>
              <Button
                size="small"
                icon={copiedBrief ? <Check className="h-3.5 w-3.5 text-[#0D9468]" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={async () => {
                  const md = buildReadinessBriefMarkdown(readiness, appVersion || '0.1.214')
                  const ok = await copyTextReliable(md)
                  if (ok) {
                    setCopiedBrief(true)
                    setTimeout(() => setCopiedBrief(false), 1800)
                  }
                }}
              >
                {copiedBrief ? '已复制简报' : '复制就绪简报'}
              </Button>
            </div>

            <Row gutter={[10, 10]}>
              {readiness.pillars.map((pl) => {
                const pct = pl.max > 0 ? Math.min(100, Math.round((pl.score / pl.max) * 100)) : 0
                const isReady = pl.status === 'ready'
                return (
                  <Col key={pl.key} xs={24} sm={12} lg={8}>
                    <div className="rounded-md bg-[#F8F9FB] px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-[#1F2329]">{pl.label}</span>
                        <span
                          className={`font-mono text-[11px] font-semibold ${
                            isReady ? 'text-[#0B7A56]' : 'text-[#D97706]'
                          }`}
                        >
                          {pl.score}/{pl.max}
                        </span>
                      </div>
                      <Progress
                        percent={pct}
                        size="small"
                        showInfo={false}
                        strokeColor={isReady ? '#0D9468' : '#D97706'}
                        className="mt-1.5 mb-1"
                      />
                      <div className="flex items-center justify-between text-[11px]">
                        <span
                          className={`inline-flex items-center gap-1 ${
                            isReady ? 'text-[#0B7A56]' : 'text-[#D97706]'
                          }`}
                        >
                          {isReady ? <CheckCircleOutlined /> : <ClockCircleOutlined />}
                          {isReady ? '已就绪' : '待优化'}
                        </span>
                        {!isReady && onNavigateSection && (
                          <Button
                            type="link"
                            size="small"
                            className="h-auto p-0 text-[11px]"
                            onClick={() => onNavigateSection(mapReadinessPillarToSection(pl.key))}
                          >
                            去优化
                          </Button>
                        )}
                      </div>
                    </div>
                  </Col>
                )
              })}
            </Row>

            {readiness.recommendations && readiness.recommendations.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title="优先完善项"
                description={
                  <ul className="m-0 list-disc space-y-0.5 pl-4 text-xs">
                    {readiness.recommendations.slice(0, 4).map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                }
              />
            )}
          </div>
        </>
      )}

      {/* 7-Day AI Query & P95 Latency Trend */}
      {data.daily_traces.length > 0 && (
        <>
          <Divider className="my-4" />
          <div>
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#1F2329]">近 7 日 AI 对话量与 P95 响应耗时（ms）</span>
              <span className="text-[11px] text-[#8F959E]">自动聚合自 traces 审计表</span>
            </div>
            <div className="h-44 w-full rounded-md bg-[#F8F9FB] p-2.5">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.daily_traces} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="telP95Fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0D9468" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#0D9468" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#8F959E' }} />
                  <YAxis tick={{ fontSize: 10, fill: '#8F959E' }} />
                  <Tooltip
                    contentStyle={{
                      fontSize: 11,
                      borderRadius: 6,
                      borderColor: '#E5E7EB',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="p95_latency_ms"
                    name="P95 耗时 (ms)"
                    stroke="#0D9468"
                    strokeWidth={2}
                    fill="url(#telP95Fill)"
                  />
                  <Area
                    type="monotone"
                    dataKey="avg_latency_ms"
                    name="平均耗时 (ms)"
                    stroke="#64748B"
                    strokeWidth={1.5}
                    fill="none"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </Card>
  )
}
