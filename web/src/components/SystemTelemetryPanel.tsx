import { useEffect, useState } from 'react'
import { Activity, Check, Copy, Cpu, Database, Download, Gauge, RefreshCw, ShieldCheck, Zap } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { apiJSON, downloadWithAuth } from '../lib/api'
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

  return (
    <div className="mt-3.5 space-y-3 rounded-xl border border-[#EAECEF] bg-white p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#0D9468]" />
          <span className="font-semibold text-[#1D2129]">实时运行遥测与性能大盘</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              health.grade === 'excellent'
                ? 'bg-[#EEF7F3] text-[#0B7A56]'
                : health.grade === 'good'
                  ? 'bg-sky-50 text-sky-700'
                  : 'bg-amber-50 text-amber-800'
            }`}
          >
            {health.label}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[10.5px] text-[#86909C]">
          <span>连续运行 {formatUptimeZh(data.runtime.uptime_seconds)}</span>
          <button
            type="button"
            onClick={() =>
              downloadWithAuth(
                '/api/v1/system/config-snapshot?download=1',
                `corpdock-config-snapshot-${new Date().toISOString().slice(0, 10)}.json`,
              ).catch(() => {})
            }
            title="导出零密钥企业工作台配置快照（用于版本留档与跨环境迁移）"
            className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-[#F6FBF9] px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
          >
            <Download className="h-3 w-3" />
            导出配置快照
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={load}
            className="inline-flex items-center gap-1 rounded-md border border-[#EAECEF] bg-[#FAFAFA] px-2 py-0.5 text-[10.5px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {/* 4 Live KPI Tiles */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] p-3">
          <div className="flex items-center justify-between text-[10.5px] text-[#86909C]">
            <span>Go 堆内存 / 协程</span>
            <Cpu className="h-3.5 w-3.5 text-[#0D9468]" />
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#1D2129]">
            {data.runtime.heap_alloc_mb.toFixed(1)} MB
          </div>
          <div className="mt-0.5 text-[10px] text-[#86909C]">
            协程 {data.runtime.goroutines} · GC {data.runtime.gc_cycles} 次
          </div>
        </div>

        <div className="rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] p-3">
          <div className="flex items-center justify-between text-[10.5px] text-[#86909C]">
            <span>API 延迟 / 错误率</span>
            <Gauge className="h-3.5 w-3.5 text-[#0D9468]" />
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#1D2129]">
            {data.http.avg_latency_ms.toFixed(1)} ms
          </div>
          <div className="mt-0.5 text-[10px] text-[#86909C]">
            累计 {data.http.total_requests} 次 · 5xx {data.http.error_rate_pct.toFixed(2)}%
          </div>
        </div>

        <div className="rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] p-3">
          <div className="flex items-center justify-between text-[10.5px] text-[#86909C]">
            <span>向量缓存命中率</span>
            <Zap className="h-3.5 w-3.5 text-[#0D9468]" />
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#1D2129]">{hitLabel}</div>
          <div className="mt-0.5 text-[10px] text-[#86909C]">
            常驻 {data.embed_cache.entries} 条 · 并发中 {data.agent_runs.active_runs} 对话
          </div>
        </div>

        <div className="rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] p-3">
          <div className="flex items-center justify-between text-[10.5px] text-[#86909C]">
            <span>PG17 连接池水位</span>
            <Database className="h-3.5 w-3.5 text-[#0D9468]" />
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#1D2129]">
            {data.db_pool.acquired} / {data.db_pool.max || 20}
          </div>
          <div className="mt-0.5 text-[10px] text-[#86909C]">
            空闲 {data.db_pool.idle} · 模型重试 {data.llm_retries.succeeded}/{data.llm_retries.attempted}
          </div>
        </div>
      </div>

      {/* 6-Pillar Enterprise Production Readiness Scorecard */}
      {readiness && Array.isArray(readiness.pillars) && readiness.pillars.length > 0 && (
        <div className="rounded-lg border border-[#EAECEF] bg-[#FAFAFB] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0D9468]" />
              <span className="font-semibold text-[#1D2129]">6 维企业生产就绪度体检</span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  readiness.score >= 80
                    ? 'bg-[#EEF7F3] text-[#0B7A56]'
                    : readiness.score >= 65
                      ? 'bg-sky-50 text-sky-700'
                      : 'bg-amber-50 text-amber-800'
                }`}
              >
                {readiness.score}/100 · {readiness.grade} 级
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                const md = buildReadinessBriefMarkdown(readiness, appVersion || '0.1.205')
                navigator.clipboard?.writeText(md).catch(() => {})
                setCopiedBrief(true)
                setTimeout(() => setCopiedBrief(false), 1800)
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
            >
              {copiedBrief ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copiedBrief ? '已复制简报' : '复制就绪简报'}
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {readiness.pillars.map((pl) => {
              const pct = pl.max > 0 ? Math.min(100, Math.round((pl.score / pl.max) * 100)) : 0
              const isReady = pl.status === 'ready'
              return (
                <div key={pl.key} className="rounded-lg border border-[#EAECEF] bg-white p-2.5">
                  <div className="flex items-center justify-between gap-1 text-[11px]">
                    <span className="truncate font-medium text-[#1D2129]">{pl.label}</span>
                    <span className={`font-mono text-[10.5px] font-semibold ${isReady ? 'text-[#0B7A56]' : 'text-amber-700'}`}>
                      {pl.score}/{pl.max}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#F2F3F5]">
                    <div
                      className={`h-full rounded-full transition-all ${isReady ? 'bg-[#0D9468]' : 'bg-amber-500'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px]">
                    <span className={isReady ? 'text-[#0B7A56]' : 'text-amber-700'}>
                      {isReady ? '✓ 已就绪' : '待优化'}
                    </span>
                    {!isReady && onNavigateSection && (
                      <button
                        type="button"
                        onClick={() => onNavigateSection(mapReadinessPillarToSection(pl.key))}
                        className="font-medium text-[#0B7A56] hover:underline"
                      >
                        去优化 →
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          {readiness.recommendations && readiness.recommendations.length > 0 && (
            <div className="rounded-md border border-amber-200/70 bg-amber-50/50 px-3 py-2 text-[10.5px] text-amber-900">
              <div className="font-medium">优先完善项：</div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-800">
                {readiness.recommendations.slice(0, 4).map((rec, idx) => (
                  <li key={idx}>{rec}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* 7-Day AI Query & P95 Latency Trend */}
      {data.daily_traces.length > 0 && (
        <div className="rounded-lg border border-[#F2F3F5] bg-[#FAFAFB] p-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-medium text-[#1D2129]">近 7 日 AI 对话量与 P95 响应耗时（ms）</span>
            <span className="text-[10px] text-[#86909C]">自动聚合自 traces 审计表</span>
          </div>
          <div className="h-40 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.daily_traces} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="telP95Fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0D9468" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0D9468" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#86909C' }} />
                <YAxis tick={{ fontSize: 10, fill: '#86909C' }} />
                <Tooltip
                  contentStyle={{
                    fontSize: 11,
                    borderRadius: 10,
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
      )}
    </div>
  )
}
