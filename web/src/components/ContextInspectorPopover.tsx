import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Gauge,
  Loader2,
  Pin,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react'
import { apiJSON } from '../lib/api'
import {
  SessionContextStatsData,
  classifyContextHealth,
  computeContextSegments,
  formatTokenCount,
} from '../lib/agentRuntime'

interface Props {
  sessionId: string
  agentId?: string
  modelProviderId?: string
  refreshKey: number
  onCompacted?: (info: { savedTokens: number; compactedTurns: number; summary: string }) => void
}

const POLICY_LABELS: Record<string, string> = {
  auto_safe: '智能安全',
  confirm_writes: '写入全确认',
  auto_all: '高效全自动',
}

export default function ContextInspectorPopover({
  sessionId,
  agentId,
  modelProviderId,
  refreshKey,
  onCompacted,
}: Props) {
  const [open, setOpen] = useState(false)
  const [stats, setStats] = useState<SessionContextStatsData | null>(null)
  const [loading, setLoading] = useState(false)
  const [compacting, setCompacting] = useState(false)
  const [uncompacting, setUncompacting] = useState(false)
  const [clearingTrust, setClearingTrust] = useState(false)
  const [focus, setFocus] = useState('')
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [copiedSummary, setCopiedSummary] = useState(false)
  const [pinOpen, setPinOpen] = useState(false)
  const [pinDraft, setPinDraft] = useState('')
  const [savingPin, setSavingPin] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const fetchStats = useCallback(async () => {
    if (!sessionId) return
    setLoading(true)
    try {
      const qs = new URLSearchParams()
      if (agentId) qs.set('agent_id', agentId)
      if (modelProviderId) qs.set('model_provider_id', modelProviderId)
      const q = qs.toString() ? `?${qs.toString()}` : ''
      const data = await apiJSON<SessionContextStatsData>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/context-stats${q}`,
      )
      setStats(data)
      setPinDraft(data.pinned_instructions || '')
    } catch {
      // Ignore transient errors for newly-initialized empty sessions
    } finally {
      setLoading(false)
    }
  }, [sessionId, agentId, modelProviderId])

  useEffect(() => {
    if (!sessionId) {
      setStats(null)
      return
    }
    const t = setTimeout(() => {
      fetchStats()
    }, 250)
    return () => clearTimeout(t)
  }, [sessionId, refreshKey, fetchStats])

  useEffect(() => {
    if (!open) return
    fetchStats()
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, fetchStats])

  async function handleCompact() {
    if (!sessionId || compacting) return
    setCompacting(true)
    setNotice(null)
    try {
      const res = await apiJSON<{
        compacted: boolean
        message?: string
        compacted_turns: number
        saved_tokens: number
        summary: string
      }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/compact`, {
        method: 'POST',
        body: JSON.stringify({
          agent_id: agentId || '',
          model_provider_id: modelProviderId || '',
          focus: focus.trim(),
        }),
      })
      if (!res.compacted) {
        setNotice({ tone: 'ok', text: res.message || '当前历史对话较短，无需压缩' })
      } else {
        setFocus('')
        setNotice({
          tone: 'ok',
          text: `已压缩 ${res.compacted_turns} 轮较早历史，节省约 ${formatTokenCount(res.saved_tokens)} Tokens`,
        })
        onCompacted?.({
          savedTokens: res.saved_tokens,
          compactedTurns: res.compacted_turns,
          summary: res.summary,
        })
        await fetchStats()
      }
    } catch (e: any) {
      setNotice({ tone: 'err', text: e?.message || '上下文压缩失败，请稍后重试' })
    } finally {
      setCompacting(false)
    }
  }

  async function handleSavePin(nextValue: string) {
    if (!sessionId || savingPin) return
    setSavingPin(true)
    setNotice(null)
    try {
      const res = await apiJSON<{ pinned_instructions: string }>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/pinned-instructions`,
        {
          method: 'PUT',
          body: JSON.stringify({ pinned_instructions: nextValue.trim() }),
        },
      )
      setPinDraft(res.pinned_instructions || '')
      setNotice({
        tone: 'ok',
        text: res.pinned_instructions ? '已固定本会话规则（压缩历史永不丢失）' : '已清空本会话固定规则',
      })
      await fetchStats()
    } catch (e: any) {
      setNotice({ tone: 'err', text: e?.message || '保存固定规则失败' })
    } finally {
      setSavingPin(false)
    }
  }

  async function handleUncompact() {
    if (!sessionId || uncompacting) return
    setUncompacting(true)
    setNotice(null)
    try {
      const res = await apiJSON<{ uncompacted: boolean; message?: string }>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/uncompact`,
        { method: 'POST' },
      )
      setNotice({ tone: 'ok', text: res.message || '已无损恢复最近一次压缩前的完整历史' })
      onCompacted?.({ savedTokens: 0, compactedTurns: 0, summary: '' })
      await fetchStats()
    } catch (e: any) {
      setNotice({ tone: 'err', text: e?.message || '撤销压缩失败' })
    } finally {
      setUncompacting(false)
    }
  }

  async function handleClearTrusted() {
    if (!sessionId || clearingTrust) return
    setClearingTrust(true)
    setNotice(null)
    try {
      await apiJSON(`/api/v1/sessions/${encodeURIComponent(sessionId)}/trusted-tools`, {
        method: 'DELETE',
      })
      setNotice({ tone: 'ok', text: '已清空本会话免确认白名单' })
      await fetchStats()
    } catch (e: any) {
      setNotice({ tone: 'err', text: e?.message || '清空失败' })
    } finally {
      setClearingTrust(false)
    }
  }

  if (!sessionId) return null

  const usagePct = stats?.usage_pct ?? 0
  const thresholdPct = stats?.compaction_threshold_pct || 75
  const health = classifyContextHealth(usagePct, thresholdPct)
  const segments = stats ? computeContextSegments(stats) : []

  const barToneClass =
    health.tone === 'rose'
      ? 'bg-rose-500'
      : health.tone === 'amber'
        ? 'bg-amber-500'
        : 'bg-[#0D9468]'

  const badgeToneClass =
    health.tone === 'rose'
      ? 'bg-rose-50 text-rose-700 border-rose-200/80'
      : health.tone === 'amber'
        ? 'bg-amber-50 text-amber-800 border-amber-200/80'
        : 'bg-[#EEF7F3] text-[#0B7A56] border-[#C5E6D8]'

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="查看上下文窗口详情与手动压缩"
        title="点击查看当前会话上下文分布、运行守卫与手动 /compact 压缩"
        className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] transition ${
          open
            ? 'border-[#0D9468]/40 bg-[#EEF7F3] text-[#0B7A56]'
            : health.tone === 'rose'
              ? 'border-rose-200 bg-rose-50/80 text-rose-700 hover:bg-rose-50'
              : health.tone === 'amber'
                ? 'border-amber-200 bg-amber-50/80 text-amber-800 hover:bg-amber-50'
                : 'border-black/[0.07] bg-[#F8F9FA] text-[#52525B] hover:border-black/[0.15] hover:text-[#18181B]'
        }`}
      >
        <Gauge
          className={`h-3.5 w-3.5 shrink-0 ${
            health.tone === 'rose' ? 'text-rose-600' : health.tone === 'amber' ? 'text-amber-600' : 'text-[#0D9468]'
          }`}
        />
        <span className="hidden h-1.5 w-9 overflow-hidden rounded-full bg-black/[0.08] sm:inline-block">
          <span
            className={`block h-full rounded-full transition-all ${barToneClass}`}
            style={{ width: `${Math.max(4, Math.min(100, usagePct))}%` }}
          />
        </span>
        <span className="font-mono text-[10.5px] font-medium">
          {stats ? `${usagePct}%` : '上下文'}
        </span>
        {stats && (health.tone === 'rose' || health.tone === 'amber') && (
          <span
            className={`hidden rounded px-1 py-0.2 text-[9.5px] font-medium md:inline ${
              health.tone === 'rose' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
            }`}
          >
            建议压缩
          </span>
        )}
        {stats && stats.pinned_instructions && (
          <span
            className="hidden items-center gap-0.5 rounded bg-[#EEF7F3] px-1 py-0.2 text-[9.5px] font-medium text-[#0B7A56] lg:inline-flex"
            title={`本会话固定规则：${stats.pinned_instructions}`}
          >
            <Pin className="h-2.5 w-2.5" />
            固定规则
          </span>
        )}
        {stats && stats.trusted_tools && stats.trusted_tools.length > 0 && (
          <span
            className="hidden rounded bg-amber-100/90 px-1 py-0.2 text-[9.5px] font-medium text-amber-800 lg:inline"
            title={`本会话已免确认 ${stats.trusted_tools.length} 个工具`}
          >
            免确认 {stats.trusted_tools.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-9 z-40 w-[360px] max-w-[92vw] rounded-2xl border border-black/[0.09] bg-white p-4 text-xs shadow-2xl">
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] font-semibold text-[#18181B]">上下文窗口与运行守卫</span>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badgeToneClass}`}>
                  {health.label}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-[#8E95A2]">
                {stats?.model_name || '默认模型'} · 窗口上限 {formatTokenCount(stats?.max_context_tokens || 128000)}
              </div>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const qs = new URLSearchParams()
                    if (agentId) qs.set('agent_id', agentId)
                    if (modelProviderId) qs.set('model_provider_id', modelProviderId)
                    const q = qs.toString() ? `?${qs.toString()}` : ''
                    const bundle = await apiJSON<any>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/debug-bundle${q}`)
                    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `corpdock-debug-${sessionId}.json`
                    a.click()
                    URL.revokeObjectURL(url)
                    setNotice({ tone: 'ok', text: '已导出零密钥会话运行诊断包 (.json)' })
                  } catch (e: any) {
                    setNotice({ tone: 'err', text: e?.message || '导出诊断包失败' })
                  }
                }}
                title="导出零密钥会话运行诊断包（含上下文分布、工具耗时与确认轨迹）"
                aria-label="导出运行诊断包"
                className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#0B7A56]"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={fetchStats}
                disabled={loading}
                title="刷新统计"
                aria-label="刷新上下文统计"
                className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭上下文面板"
                className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* 4-Segment Stacked Bar */}
          <div className="mt-3.5 rounded-xl border border-black/[0.06] bg-[#FAFAFB] p-3">
            <div className="flex items-baseline justify-between">
              <span className="font-mono text-[13px] font-semibold text-[#18181B]">
                {formatTokenCount(stats?.total_tokens || 0)}{' '}
                <span className="text-[11px] font-normal text-[#8E95A2]">
                  / {formatTokenCount(stats?.max_context_tokens || 128000)} tok
                </span>
              </span>
              <span className="text-[11px] text-[#71717A]">
                自动压缩线 <span className="font-mono font-medium text-[#18181B]">{thresholdPct}%</span>
              </span>
            </div>

            <div className="relative mt-2 h-2.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
              <div className="flex h-full w-full">
                {segments.map((seg) =>
                  seg.pct > 0 ? (
                    <div
                      key={seg.key}
                      style={{ width: `${Math.max(1.5, seg.pct)}%`, backgroundColor: seg.color }}
                      title={`${seg.label}：${formatTokenCount(seg.tokens)} tok (${seg.pct}%)`}
                    />
                  ) : null,
                )}
              </div>
              {/* Threshold marker */}
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#18181B]/45"
                style={{ left: `${Math.min(98, Math.max(20, thresholdPct))}%` }}
                title={`达到 ${thresholdPct}% 将自动触发四段式摘要压缩`}
              />
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
              {segments.map((seg) => (
                <div key={seg.key} className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1.5 text-[#52525B]">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: seg.color }}
                    />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="font-mono text-[10.5px] text-[#71717A]">
                    {formatTokenCount(seg.tokens)}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-2 border-t border-black/[0.05] pt-1.5 text-[10px] leading-relaxed text-[#8E95A2]">
              上下文装配：静态提示+技能（KV 缓存复用）→ 固定规则 → 压缩记忆 → 近 {stats?.keep_recent_turns || 4} 轮原文（旧工具超长结果自动折叠）
            </div>
          </div>

          {/* Runtime Guardrails Strip */}
          {stats && (
            <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10.5px]">
              <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                最大循环 <strong className="font-mono text-[#18181B]">{stats.max_iterations} 轮</strong>
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                确认 <strong className="text-[#18181B]">{POLICY_LABELS[stats.approval_policy] || '智能安全'}</strong>
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                <ShieldCheck className="h-3 w-3 text-[#0D9468]" />
                防死循环 {stats.enable_loop_guard ? '已开' : '关闭'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                保留近 <strong className="font-mono text-[#18181B]">{stats.keep_recent_turns} 轮</strong> 原文
              </span>
              {stats.compaction_count > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-indigo-700">
                  <Archive className="h-3 w-3" />
                  已压缩 {stats.compaction_count} 次
                  {Number(stats.compaction_saved_tokens || 0) > 0
                    ? ` · 省 ${formatTokenCount(stats.compaction_saved_tokens || 0)}`
                    : ''}
                </span>
              )}
              {Number(stats.kv_cache_hit_pct || 0) > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-md bg-[#EEF7F3] px-2 py-0.5 font-medium text-[#0B7A56]"
                  title={`本会话静态前缀累计命中 KV 缓存 ${Number(stats.kv_cache_hit_tokens || 0).toLocaleString()} Tokens`}
                >
                  ⚡ 缓存命中 {stats.kv_cache_hit_pct}%
                </span>
              )}
            </div>
          )}

          {/* Session Trusted Tools */}
          {stats && stats.trusted_tools && stats.trusted_tools.length > 0 && (
            <div className="mt-3 rounded-xl border border-amber-200/70 bg-amber-50/40 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-900">
                  <Unlock className="h-3 w-3 text-amber-600" />
                  本会话免确认白名单
                </span>
                <button
                  type="button"
                  onClick={handleClearTrusted}
                  disabled={clearingTrust}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  清空
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {stats.trusted_tools.map((t) => (
                  <span
                    key={t}
                    className="rounded-md border border-amber-200/80 bg-white px-1.5 py-0.5 font-mono text-[10px] text-amber-900"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Session Pinned Rules (Survives Context Compaction Intact!) */}
          <div className="mt-3 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9]/70 p-2.5">
            <button
              type="button"
              onClick={() => setPinOpen((v) => !v)}
              className="flex w-full items-center justify-between text-left text-[11px] font-medium text-[#0B7A56]"
            >
              <span className="inline-flex items-center gap-1">
                <Pin className="h-3 w-3 text-[#0D9468]" />
                <span>本会话固定规则（压缩不丢失 · /pin）</span>
              </span>
              <span className="inline-flex items-center gap-1 text-[10px]">
                {stats?.pinned_instructions ? '已生效' : '未设置'}
                {pinOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </span>
            </button>
            {pinOpen && (
              <div className="mt-2 space-y-1.5">
                <textarea
                  id="context-pinned-rules"
                  name="pinned_rules"
                  aria-label="本会话固定工作规则"
                  rows={2}
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value)}
                  placeholder="例：所有金额保留两位小数并用万元为单位；严禁提竞品名称..."
                  className="w-full rounded-lg border border-[#C5E6D8] bg-white p-2 text-[11px] leading-relaxed text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#0D9468] focus:outline-none"
                />
                <div className="flex items-center justify-end gap-1.5">
                  {stats?.pinned_instructions && (
                    <button
                      type="button"
                      disabled={savingPin}
                      onClick={() => handleSavePin('')}
                      className="rounded-md px-2 py-1 text-[10.5px] text-[#71717A] hover:bg-white hover:text-rose-600"
                    >
                      清空
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingPin}
                    onClick={() => handleSavePin(pinDraft)}
                    className="rounded-md bg-[#0D9468] px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-[#0A7C57] disabled:opacity-50"
                  >
                    {savingPin ? '保存中...' : '保存固定规则'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Latest Compaction Summary Preview */}
          {stats?.latest_summary && (
            <div className="mt-3 rounded-xl border border-indigo-200/60 bg-indigo-50/35 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSummaryOpen((v) => !v)}
                  className="flex flex-1 items-center justify-between text-left text-[11px] font-medium text-indigo-900"
                >
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3 text-indigo-600" />
                    查看当前压缩记忆摘要
                  </span>
                  {summaryOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(stats.latest_summary || '').catch(() => {})
                    setCopiedSummary(true)
                    setTimeout(() => setCopiedSummary(false), 1800)
                  }}
                  title="复制当前结构化压缩摘要"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-indigo-200/80 bg-white px-2 py-0.5 text-[10px] font-medium text-indigo-700 hover:bg-indigo-50"
                >
                  {copiedSummary ? <Check className="h-2.5 w-2.5 text-emerald-600" /> : <Copy className="h-2.5 w-2.5" />}
                  {copiedSummary ? '已复制' : '复制'}
                </button>
                <button
                  type="button"
                  disabled={uncompacting}
                  onClick={handleUncompact}
                  title="无损撤销最近一次压缩，将完整历史原文恢复到模型上下文"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-0.5 text-[10px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  {uncompacting ? '恢复中' : '撤销压缩'}
                </button>
              </div>
              {summaryOpen && (
                <pre className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg border border-indigo-100 bg-white p-2 font-sans text-[11px] leading-relaxed text-[#3F3F46]">
                  {stats.latest_summary}
                </pre>
              )}
            </div>
          )}

          {/* Manual Compact Action */}
          <div className="mt-3 border-t border-black/[0.06] pt-3">
            <label
              htmlFor="context-compact-focus"
              className="block text-[11px] font-medium text-[#52525B]"
            >
              手动整理上下文（对话输入框也支持 <code className="rounded bg-[#F4F5F7] px-1 py-0.5 text-[10.5px]">/compact</code>）
            </label>
            <input
              id="context-compact-focus"
              name="compact_focus"
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              placeholder="可选：优先保留哪些细节（如：保留 SQL 与报价方案）"
              className="mt-1.5 h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[11.5px] text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#0D9468] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCompact}
              disabled={compacting || (stats ? stats.uncompacted_turns <= stats.keep_recent_turns : false)}
              className="mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0D9468] text-xs font-medium text-white transition hover:bg-[#0A7C57] disabled:bg-black/[0.08] disabled:text-[#A1A1AA]"
            >
              {compacting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在四段式摘要压缩...
                </>
              ) : (
                <>
                  <Archive className="h-3.5 w-3.5" />
                  立即压缩较早历史（保留近 {stats?.keep_recent_turns || 4} 轮原文）
                </>
              )}
            </button>
            {stats && stats.uncompacted_turns <= stats.keep_recent_turns && (
              <p className="mt-1 text-center text-[10.5px] text-[#8E95A2]">
                当前未压缩消息仅 {stats.uncompacted_turns} 条，超过 {stats.keep_recent_turns} 条后即可触发压缩
              </p>
            )}
            {notice && (
              <div
                className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
                  notice.tone === 'ok'
                    ? 'bg-[#EEF7F3] text-[#0B7A56]'
                    : 'bg-rose-50 text-rose-700'
                }`}
              >
                {notice.text}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
