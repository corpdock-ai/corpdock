import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Divider, Input, Popover, Tag, Tooltip } from 'antd'
import {
  CheckOutlined,
  CopyOutlined,
  DashboardOutlined,
  DeleteOutlined,
  DownloadOutlined,
  DownOutlined,
  InboxOutlined,
  PushpinOutlined,
  ReloadOutlined,
  RightOutlined,
  RollbackOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
  UnlockOutlined,
} from '@ant-design/icons'
import { apiJSON } from '../lib/api'
import { copyTextReliable } from '../lib/clipboard'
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
    if (open) fetchStats()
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

  const barColor =
    health.tone === 'rose' ? '#DC2626' : health.tone === 'amber' ? '#D97706' : '#0D9468'
  const statusTagColor =
    health.tone === 'rose' ? 'error' : health.tone === 'amber' ? 'warning' : 'success'

  const content = (
    <div className="w-[368px] max-w-[90vw] text-xs text-[#1F2329]">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-[#1F2329]">上下文窗口与运行守卫</span>
            <Tag color={statusTagColor} variant="filled" className="m-0 text-[11px]">
              {health.label}
            </Tag>
          </div>
          <div className="mt-0.5 text-[11px] text-[#8F959E]">
            {stats?.model_name || '默认模型'} · 上限 {formatTokenCount(stats?.max_context_tokens || 128000)}
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <Tooltip title="导出零密钥会话运行诊断包 (.json)">
            <Button
              size="small"
              type="text"
              aria-label="导出运行诊断包"
              icon={<DownloadOutlined />}
              onClick={async () => {
                try {
                  const qs = new URLSearchParams()
                  if (agentId) qs.set('agent_id', agentId)
                  if (modelProviderId) qs.set('model_provider_id', modelProviderId)
                  const q = qs.toString() ? `?${qs.toString()}` : ''
                  const bundle = await apiJSON<any>(
                    `/api/v1/sessions/${encodeURIComponent(sessionId)}/debug-bundle${q}`,
                  )
                  const blob = new Blob([JSON.stringify(bundle, null, 2)], {
                    type: 'application/json;charset=utf-8',
                  })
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
            />
          </Tooltip>
          <Tooltip title="刷新统计">
            <Button
              size="small"
              type="text"
              aria-label="刷新上下文统计"
              icon={<ReloadOutlined spin={loading} />}
              onClick={fetchStats}
            />
          </Tooltip>
        </div>
      </div>

      {/* Stacked Token Distribution */}
      <div className="mt-3 rounded-md bg-[#F7F8FA] p-3">
        <div className="flex items-baseline justify-between">
          <span className="font-mono text-[13px] font-semibold text-[#1F2329]">
            {formatTokenCount(stats?.total_tokens || 0)}{' '}
            <span className="text-[11px] font-normal text-[#8F959E]">
              / {formatTokenCount(stats?.max_context_tokens || 128000)} tok
            </span>
          </span>
          <span className="text-[11px] text-[#646A73]">
            自动压缩线 <strong className="font-mono text-[#1F2329]">{thresholdPct}%</strong>
          </span>
        </div>

        <div className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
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
          <div
            className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#1F2329]/50"
            style={{ left: `${Math.min(98, Math.max(20, thresholdPct))}%` }}
            title={`达到 ${thresholdPct}% 将自动触发四段式摘要压缩`}
          />
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
          {segments.map((seg) => (
            <div key={seg.key} className="flex items-center justify-between gap-1">
              <span className="flex items-center gap-1.5 text-[#646A73]">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                <span className="truncate">{seg.label}</span>
              </span>
              <span className="font-mono text-[11px] text-[#646A73]">{formatTokenCount(seg.tokens)}</span>
            </div>
          ))}
        </div>
        <div className="mt-2 border-t border-[#EAECEF] pt-1.5 text-[10.5px] leading-relaxed text-[#8F959E]">
          装配顺序：静态提示+技能（KV 缓存复用）→ 固定规则 → 压缩记忆 → 近 {stats?.keep_recent_turns || 4} 轮原文
        </div>
      </div>

      {/* Runtime Guardrails Metadata */}
      {stats && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <Tag variant="filled" className="m-0 text-[11px]">
            最大循环 {stats.max_iterations} 轮
          </Tag>
          <Tag variant="filled" className="m-0 text-[11px]">
            确认 {POLICY_LABELS[stats.approval_policy] || '智能安全'}
          </Tag>
          <Tag variant="filled" icon={<SafetyCertificateOutlined />} className="m-0 text-[11px]">
            防死循环 {stats.enable_loop_guard ? '已开' : '关闭'}
          </Tag>
          {stats.compaction_count > 0 && (
            <Tag color="geekblue" variant="filled" icon={<InboxOutlined />} className="m-0 text-[11px]">
              已压缩 {stats.compaction_count} 次
              {Number(stats.compaction_saved_tokens || 0) > 0
                ? ` · 省 ${formatTokenCount(stats.compaction_saved_tokens || 0)}`
                : ''}
            </Tag>
          )}
          {Number(stats.kv_cache_hit_pct || 0) > 0 && (
            <Tag color="success" variant="filled" icon={<ThunderboltOutlined />} className="m-0 text-[11px]">
              KV 缓存命中 {stats.kv_cache_hit_pct}%
            </Tag>
          )}
        </div>
      )}

      {/* Trusted Tools */}
      {stats && stats.trusted_tools && stats.trusted_tools.length > 0 && (
        <div className="mt-2.5 rounded-md bg-[#FFFBEB] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#B45309]">
              <UnlockOutlined />
              本会话免确认白名单
            </span>
            <Button
              size="small"
              type="text"
              danger
              loading={clearingTrust}
              icon={<DeleteOutlined />}
              className="h-5 px-1.5 text-[11px]"
              onClick={handleClearTrusted}
            >
              清空
            </Button>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {stats.trusted_tools.map((t) => (
              <Tag key={t} color="gold" className="m-0 font-mono text-[10.5px]">
                {t}
              </Tag>
            ))}
          </div>
        </div>
      )}

      {/* Pinned Session Rules */}
      <div className="mt-2.5 rounded-md bg-[#F6FBF9] px-2.5 py-2">
        <button
          type="button"
          onClick={() => setPinOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between bg-transparent border-0 p-0 text-left text-[11.5px] font-medium text-[#0B7A56]"
        >
          <span className="inline-flex items-center gap-1.5">
            <PushpinOutlined />
            本会话固定规则（压缩不丢失 · /pin）
          </span>
          <span className="inline-flex items-center gap-1 text-[11px]">
            {stats?.pinned_instructions ? '已生效' : '未设置'}
            {pinOpen ? <DownOutlined className="text-[10px]" /> : <RightOutlined className="text-[10px]" />}
          </span>
        </button>
        {pinOpen && (
          <div className="mt-2 space-y-2">
            <Input.TextArea
              id="context-pinned-rules"
              name="pinned_rules"
              aria-label="本会话固定工作规则"
              rows={2}
              value={pinDraft}
              onChange={(e) => setPinDraft(e.target.value)}
              placeholder="例：所有金额保留两位小数并用万元为单位；严禁提竞品名称..."
            />
            <div className="flex items-center justify-end gap-1.5">
              {stats?.pinned_instructions && (
                <Button size="small" type="text" danger disabled={savingPin} onClick={() => handleSavePin('')}>
                  清空
                </Button>
              )}
              <Button size="small" type="primary" loading={savingPin} onClick={() => handleSavePin(pinDraft)}>
                保存固定规则
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Latest Compaction Summary */}
      {stats?.latest_summary && (
        <div className="mt-2.5 rounded-md bg-[#F5F6FF] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSummaryOpen((v) => !v)}
              className="flex flex-1 cursor-pointer items-center justify-between border-0 bg-transparent p-0 text-left text-[11.5px] font-medium text-[#3730A3]"
            >
              <span>当前压缩记忆摘要</span>
              {summaryOpen ? <DownOutlined className="text-[10px]" /> : <RightOutlined className="text-[10px]" />}
            </button>
            <Button
              size="small"
              icon={copiedSummary ? <CheckOutlined /> : <CopyOutlined />}
              onClick={async () => {
                const ok = await copyTextReliable(stats.latest_summary || '')
                if (ok) {
                  setCopiedSummary(true)
                  setTimeout(() => setCopiedSummary(false), 1800)
                }
              }}
            >
              {copiedSummary ? '已复制' : '复制'}
            </Button>
            <Button
              size="small"
              loading={uncompacting}
              icon={<RollbackOutlined />}
              onClick={handleUncompact}
            >
              撤销压缩
            </Button>
          </div>
          {summaryOpen && (
            <pre className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap rounded border border-[#E0E7FF] bg-white p-2 font-sans text-[11px] leading-relaxed text-[#4E5969]">
              {stats.latest_summary}
            </pre>
          )}
        </div>
      )}

      <Divider className="my-3" />

      {/* Manual Compaction */}
      <div className="space-y-2">
        <div className="text-[11.5px] font-medium text-[#646A73]">
          手动整理上下文（输入框也支持 <code className="rounded bg-[#F2F3F5] px-1">/compact</code>）
        </div>
        <Input
          id="context-compact-focus"
          name="compact_focus"
          size="small"
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
          placeholder="可选：优先保留哪些细节（如：保留 SQL 与报价方案）"
        />
        <Button
          type="primary"
          block
          size="small"
          loading={compacting}
          icon={<InboxOutlined />}
          disabled={stats ? stats.uncompacted_turns <= stats.keep_recent_turns : false}
          onClick={handleCompact}
        >
          {compacting
            ? '正在四段式摘要压缩...'
            : `立即压缩较早历史（保留近 ${stats?.keep_recent_turns || 4} 轮原文）`}
        </Button>
        {stats && stats.uncompacted_turns <= stats.keep_recent_turns && (
          <div className="text-center text-[11px] text-[#8F959E]">
            当前未压缩消息仅 {stats.uncompacted_turns} 条，超过 {stats.keep_recent_turns} 条后可触发压缩
          </div>
        )}
        {notice && (
          <Alert
            type={notice.tone === 'ok' ? 'success' : 'error'}
            showIcon
            title={notice.text}
            className="py-1.5 text-[11px]"
          />
        )}
      </div>
    </div>
  )

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="bottomRight"
      content={content}
    >
      <Button
        size="small"
        aria-label="查看上下文窗口详情与手动压缩"
        className="inline-flex items-center gap-1.5 px-2 text-xs"
      >
        <DashboardOutlined style={{ color: barColor }} />
        <span className="hidden h-1.5 w-8 overflow-hidden rounded-full bg-[#E5E7EB] sm:inline-block">
          <span
            className="block h-full rounded-full transition-all"
            style={{ width: `${Math.max(4, Math.min(100, usagePct))}%`, backgroundColor: barColor }}
          />
        </span>
        <span className="font-mono text-[11px] text-[#1F2329]">{stats ? `${usagePct}%` : '上下文'}</span>
        {stats?.pinned_instructions && (
          <Tag color="success" variant="filled" className="m-0 hidden px-1 text-[10px] leading-4 lg:inline-flex">
            固定规则
          </Tag>
        )}
        {stats && stats.trusted_tools && stats.trusted_tools.length > 0 && (
          <Tag color="gold" variant="filled" className="m-0 hidden px-1 text-[10px] leading-4 lg:inline-flex">
            免确认 {stats.trusted_tools.length}
          </Tag>
        )}
      </Button>
    </Popover>
  )
}
