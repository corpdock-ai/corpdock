import { useEffect, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from 'lucide-react'
import { KBItem, apiJSON } from '../lib/api'
import { buildCompanyRolloutHTML, buildCompanyRolloutMarkdown } from '../lib/rolloutKit'

interface ExecSummary {
  scope: string
  savings: {
    seat_benchmark_cny: number
    active_seats: number
    saas_monthly_cny: number
    actual_monthly_cny: number
    saved_monthly_cny: number
    saved_annual_cny: number
    savings_pct: number
    total_credits_30d: number
    total_tokens_30d: number
    cached_tokens_30d?: number
    cache_hit_pct?: number
  }
  adoption: {
    total_employees: number
    active_employees_30d: number
    adoption_rate_pct: number
    total_queries_30d: number
    avg_duration_ms: number
    thumbs_up: number
    thumbs_down: number
    satisfaction_pct: number
  }
  security: {
    disabled_accounts: number
    pending_approvals: number
    resolved_approvals: number
    rbac_blocks_30d: number
    dlp_redactions_30d: number
  }
  departments: Array<{
    id: string
    name: string
    member_count: number
    active_count: number
    queries_30d: number
    budget_usd: number
    used_usd: number
    budget_pct: number
  }>
  top_agents: Array<{
    id: string
    name: string
    queries_30d: number
    avg_ms: number
    tokens: number
    credits_30d?: number
    est_cny?: number
    satisfaction_pct?: number
  }>
  daily_trend: Array<{
    date: string
    queries: number
    tokens: number
    cost_cny: number
  }>
}

interface GapItem {
  trace_id: string
  question: string
  answer_snippet: string
  reason: string
  reason_label: string
  user_name: string
  created_at: string
}

interface Props {
  kbs: KBItem[]
  modelsCount?: number
  onJumpSection?: (sec: string) => void
}

export default function ExecutiveDashboardPage({
  kbs,
  modelsCount = 0,
  onJumpSection,
}: Props) {
  const [data, setData] = useState<ExecSummary | null>(null)
  const [gaps, setGaps] = useState<GapItem[]>([])
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState('')

  // 1-Click Turn Knowledge Gap -> FAQ Modal
  const [faqDraft, setFaqDraft] = useState<{ question: string; answer: string; kbId: string } | null>(null)
  const [savingFaq, setSavingFaq] = useState(false)

  // Executive Report Export & Boss-Group Push
  const [reportBusy, setReportBusy] = useState(false)
  const [reportCard, setReportCard] = useState<{
    report_markdown: string
    sent_count: number
    results: Array<{ platform: string; platform_label: string; status: string; detail: string }>
  } | null>(null)
  const [reportCopied, setReportCopied] = useState(false)
  const [simSeats, setSimSeats] = useState(50)
  const [checklistExpanded, setChecklistExpanded] = useState(true)
  const [channelsConfigured, setChannelsConfigured] = useState(0)
  const [showRolloutKit, setShowRolloutKit] = useState(false)

  const setupMilestones = [
    {
      id: 'models',
      label: '配置 AI 对话模型',
      done: modelsCount > 0,
      section: 'models',
      action: '去配置模型',
    },
    {
      id: 'kbs',
      label: '建立企业知识库',
      done: kbs.length > 0,
      section: '',
      action: '已建库',
    },
    {
      id: 'org',
      label: '开通部门与员工账号',
      done: (data?.adoption.total_employees ?? 0) >= 2,
      section: 'org',
      action: '去开通成员',
    },
    {
      id: 'im',
      label: '三端 IM 接入',
      done: channelsConfigured > 0,
      section: 'channels',
      action: '配置',
    },
    {
      id: 'security',
      label: '启用防泄密与合规防线',
      done: true,
      section: 'security',
      action: '查看防线',
    },
  ]
  const doneMilestones = setupMilestones.filter((m) => m.done).length
  const setupPct = Math.round((doneMilestones / setupMilestones.length) * 100)

  async function runExecutiveReport(dryRun: boolean, autoDownload = false) {
    setReportBusy(true)
    try {
      const res = await apiJSON<any>('/api/v1/enterprise/executive-report/push', {
        method: 'POST',
        body: JSON.stringify({ channels: ['feishu', 'dingtalk', 'wecom'], dry_run: dryRun }),
      })
      setReportCard(res)
      if (autoDownload && res.report_markdown) {
        const blob = new Blob([res.report_markdown], { type: 'text/markdown;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `corpdock-executive-report-${new Date().toISOString().slice(0, 10)}.md`
        a.click()
        URL.revokeObjectURL(url)
        notify('已导出企业 AI 经营简报（Markdown）')
      } else if (!dryRun) {
        notify(
          res.sent_count > 0
            ? `经营简报已推送至 ${res.sent_count} 个管理群`
            : '简报已生成，尚未配置群机器人的渠道可直接复制发送',
        )
      }
    } catch (e: any) {
      notify('生成经营简报失败：' + (e?.message || '请稍后重试'))
    } finally {
      setReportBusy(false)
    }
  }

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3200)
  }

  async function loadAll() {
    setLoading(true)
    try {
      const [sumRes, gapRes, chRes] = await Promise.all([
        apiJSON<ExecSummary>('/api/v1/enterprise/executive-summary'),
        apiJSON<{ items: GapItem[] }>('/api/v1/knowledge-bases/gaps').catch(() => ({ items: [] })),
        apiJSON<{ items: any[] }>('/api/v1/channels').catch(() => ({ items: [] })),
      ])
      setData(sumRes)
      setGaps(gapRes.items || [])
      setChannelsConfigured(
        (chRes.items || []).filter((c: any) => c.enabled || c.configured || c.outbound_webhook_configured).length,
      )
    } catch (e: any) {
      notify('加载经营数据失败：' + (e?.message || '请检查管理员权限'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  async function submitFaqFromGap() {
    if (!faqDraft || !faqDraft.kbId || !faqDraft.question.trim() || !faqDraft.answer.trim()) return
    setSavingFaq(true)
    try {
      await apiJSON(`/api/v1/knowledge-bases/${faqDraft.kbId}/faq/entries`, {
        method: 'POST',
        body: JSON.stringify({
          standard_question: faqDraft.question.trim(),
          similar_questions: [],
          negative_questions: [],
          answers: [faqDraft.answer.trim()],
          answer_strategy: 'all',
        }),
      })
      setFaqDraft(null)
      notify('已将该盲区问题补录为标准 FAQ，下次提问立即命中！')
    } catch (e: any) {
      notify('补录失败：' + (e?.message || '请稍后重试'))
    } finally {
      setSavingFaq(false)
    }
  }

  const sav = data?.savings
  const adp = data?.adoption
  const sec = data?.security

  return (
    <div className="space-y-6 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pr-10">
        <div>
          <h2 className="text-lg font-semibold text-[#18181B]">企业 AI 经营驾驶舱</h2>
          <p className="mt-0.5 text-xs text-[#71717A]">
            实时核算 API 成本与大厂席位费对比、各部门活跃度、安全拦截与知识盲区修复。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          <button
            type="button"
            disabled={reportBusy}
            onClick={() => runExecutiveReport(true, true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-medium text-[#27272A] hover:bg-[#F4F5F7] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            导出简报
          </button>
          <button
            type="button"
            disabled={reportBusy}
            onClick={() => runExecutiveReport(false, false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            推送管理群
          </button>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F5F7]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新数据
          </button>
        </div>
      </div>

      {/* Expandable Executive Report Preview / Push Receipt */}
      {reportCard && (
        <div className="space-y-3 rounded-2xl border border-[#C5E6D8] bg-[#F6FBF9] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-[#0B7A56]">企业 AI 经营简报已就绪</span>
              {(reportCard.results || []).map((r) => (
                <span
                  key={r.platform}
                  title={r.detail}
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                    r.status === 'sent'
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : r.status === 'failed'
                        ? 'bg-rose-50 text-rose-700'
                        : 'border border-black/[0.08] bg-white text-[#52525B]'
                  }`}
                >
                  {r.platform_label}：{r.status === 'sent' ? '已推送' : r.status === 'unconfigured' ? '待配群机器人' : r.status === 'failed' ? '推送失败' : '已生成'}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(reportCard.report_markdown)
                  setReportCopied(true)
                  setTimeout(() => setReportCopied(false), 2000)
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-2.5 py-1 text-[11px] font-medium text-[#27272A] hover:bg-[#F4F5F7]"
              >
                {reportCopied ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
                {reportCopied ? '已复制' : '复制简报'}
              </button>
              <button
                type="button"
                aria-label="收起经营简报预览"
                onClick={() => setReportCard(null)}
                className="rounded-lg p-1 text-[#71717A] hover:bg-black/[0.05]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-black/[0.06] bg-white p-3.5 font-sans text-xs leading-relaxed text-[#27272A]">
            {reportCard.report_markdown}
          </pre>
        </div>
      )}

      {/* Enterprise Deployment Readiness Strip */}
      <div className="rounded-2xl border border-black/[0.08] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-semibold text-[#18181B]">企业上线落地进度</span>
            <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[11px] font-semibold text-[#0B7A56]">
              {doneMilestones} / {setupMilestones.length} 项就绪（{setupPct}%）
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowRolloutKit((v) => !v)}
              className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
            >
              {showRolloutKit ? '收起上手指南' : '生成全员上手指南'}
            </button>
            <div className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-[#F4F5F7] sm:block">
              <div
                className="h-full rounded-full bg-[#0D9468] transition-all"
                style={{ width: `${setupPct}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => setChecklistExpanded((v) => !v)}
              className="text-[11px] font-medium text-[#71717A] hover:text-[#18181B]"
            >
              {checklistExpanded ? '收起' : '展开详情'}
            </button>
          </div>
        </div>
        {checklistExpanded && (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {setupMilestones.map((m) => (
              <div
                key={m.id}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11.5px] ${
                  m.done
                    ? 'border-[#C5E6D8] bg-[#F6FBF9] text-[#0B7A56]'
                    : 'border-amber-200 bg-amber-50/50 text-amber-900'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
                  {m.done ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  )}
                  <span className="truncate">{m.label}</span>
                </span>
                {!m.done && m.section && onJumpSection && (
                  <button
                    type="button"
                    onClick={() => onJumpSection(m.section)}
                    className="shrink-0 rounded-md bg-white px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 shadow-xs transition hover:bg-amber-100"
                  >
                    {m.action} →
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {showRolloutKit && (() => {
          const kitInput = {
            portalUrl: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
            companyKBs: kbs.map((k) => ({ name: k.name, doc_count: k.doc_count })),
            topAgents: (data?.top_agents || []).map((a) => ({ name: a.name, queries_30d: a.queries_30d })),
            configuredIMCount: channelsConfigured,
          }
          const md = buildCompanyRolloutMarkdown(kitInput)
          return (
            <div className="mt-3 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#0B7A56]">
                  全员 AI 工作台上线推广一页纸（可直接复制群发飞书/钉钉/企微或打印张贴）
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(md)
                      notify('全员上手指南（Markdown/群公告版）已复制')
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] font-medium text-[#18181B] hover:bg-[#F4F5F7]"
                  >
                    <Copy className="h-3 w-3" />
                    复制群发公告
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const html = buildCompanyRolloutHTML(kitInput)
                      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = `corpdock-employee-quickstart-${new Date().toISOString().slice(0, 10)}.html`
                      a.click()
                      URL.revokeObjectURL(url)
                      notify('离线可打印 A4 全员上手一页纸 (.html) 已导出')
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
                  >
                    <Download className="h-3 w-3" />
                    下载 A4 一页纸 (.html)
                  </button>
                </div>
              </div>
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-black/[0.06] bg-white p-3 font-sans text-[11.5px] leading-relaxed text-[#27272A]">
                {md}
              </pre>
            </div>
          )
        })()}
      </div>

      {/* 4 Core KPI Cards (Interactive Drill-Downs) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onJumpSection?.('billing')}
          className="group rounded-2xl border border-[#C5E6D8] bg-[#F6FBF9] p-4 text-left transition hover:border-[#0D9468] hover:shadow-xs"
        >
          <div className="flex items-center justify-between text-xs text-[#0B7A56]">
            <span className="font-medium">本月预计立省费用</span>
            <Coins className="h-4 w-4 text-[#0D9468]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#18181B]">
              ¥{(sav?.saved_monthly_cny ?? 0).toLocaleString()}
            </span>
            <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[11px] font-semibold text-[#0B7A56]">
              省 {sav?.savings_pct ?? 0}%
            </span>
            {Number(sav?.cache_hit_pct || 0) > 0 && (
              <span
                className="rounded-full bg-white px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#0B7A56] shadow-2xs"
                title={`近 30 天静态前缀 KV 缓存累计命中 ${Number(sav?.cached_tokens_30d || 0).toLocaleString()} Tokens`}
              >
                ⚡ 缓存 {sav?.cache_hit_pct}%
              </span>
            )}
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#52525B]">
            <span className="truncate">
              实耗 ¥{(sav?.actual_monthly_cny ?? 0).toFixed(2)} vs 商业版 ¥{(sav?.saas_monthly_cny ?? 0).toLocaleString()}/月
            </span>
            <span className="shrink-0 font-medium text-[#0B7A56] opacity-70 transition group-hover:opacity-100">计费 →</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onJumpSection?.('org')}
          className="group rounded-2xl border border-black/[0.08] bg-white p-4 text-left transition hover:border-[#0D9468]/50 hover:shadow-xs"
        >
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span className="font-medium">近 30 天团队采用率</span>
            <Users className="h-4 w-4 text-[#52525B]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#18181B]">{adp?.adoption_rate_pct ?? 0}%</span>
            <span className="text-xs text-[#71717A]">
              {adp?.active_employees_30d ?? 0} / {adp?.total_employees ?? 0} 人活跃
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#71717A]">
            <span className="truncate">
              累计 {adp?.total_queries_30d ?? 0} 次任务 · {((sav?.total_tokens_30d ?? 0) / 1000).toFixed(1)}K Tokens
            </span>
            <span className="shrink-0 font-medium text-[#0B7A56] opacity-70 transition group-hover:opacity-100">组织 →</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onJumpSection?.('traces')}
          className="group rounded-2xl border border-black/[0.08] bg-white p-4 text-left transition hover:border-[#0D9468]/50 hover:shadow-xs"
        >
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span className="font-medium">回答满意度与响应</span>
            <TrendingUp className="h-4 w-4 text-[#0D9468]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#18181B]">{adp?.satisfaction_pct ?? 100}%</span>
            <span className="text-xs text-[#71717A]">
              👍 {adp?.thumbs_up ?? 0} / 👎 {adp?.thumbs_down ?? 0}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#71717A]">
            <span>平均响应耗时 {((adp?.avg_duration_ms ?? 0) / 1000).toFixed(1)} 秒</span>
            <span className="shrink-0 font-medium text-[#0B7A56] opacity-70 transition group-hover:opacity-100">追踪 →</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onJumpSection?.('security')}
          className="group rounded-2xl border border-black/[0.08] bg-white p-4 text-left transition hover:border-[#0D9468]/50 hover:shadow-xs"
        >
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span className="font-medium">企业安全防护简报</span>
            <ShieldCheck className="h-4 w-4 text-[#0D9468]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#18181B]">{sec?.rbac_blocks_30d ?? 0}</span>
            <span className="text-xs text-[#71717A]">次越权拦截</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#71717A]">
            <span className="truncate">
              待审批 {sec?.pending_approvals ?? 0} · 脱敏 {sec?.dlp_redactions_30d ?? 0} · 离职停权 {sec?.disabled_accounts ?? 0}
            </span>
            <span className="shrink-0 font-medium text-[#0B7A56] opacity-70 transition group-hover:opacity-100">安全 →</span>
          </div>
        </button>
      </div>

      {/* Trend Chart + Top Agents */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-black/[0.08] bg-white p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-[#18181B]">近 14 天团队使用趋势</div>
              <div className="text-[11px] text-[#8E95A2]">每日有效提问与任务处理次数</div>
            </div>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.daily_trend || []} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="execTrendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0D9468" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#0D9468" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F3F5" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8E95A2' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8E95A2' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ borderRadius: 12, border: '1px solid rgba(0,0,0,0.08)', fontSize: 12 }}
                  formatter={(v: any) => [`${v} 次`, '任务量']}
                />
                <Area type="monotone" dataKey="queries" stroke="#0D9468" strokeWidth={2} fill="url(#execTrendFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#18181B]">
              <Bot className="h-4 w-4 text-[#0D9468]" />
              助手活跃与性价比排行（30 天）
            </div>
            {(data?.top_agents || []).length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const list = data?.top_agents || []
                  const esc = (v: any) => {
                    const s = String(v ?? '')
                    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
                    return `"${safe.replace(/"/g, '""')}"`
                  }
                  const headers = ['排名', '助手名称', '30日提问量', '平均耗时(s)', 'Token消耗', '30日积分', '估算费用(元)', '好评率(%)']
                  const rows = list.map((ag, idx) => [
                    idx + 1,
                    ag.name,
                    ag.queries_30d,
                    (ag.avg_ms / 1000).toFixed(2),
                    ag.tokens,
                    (ag.credits_30d ?? 0).toFixed(3),
                    (ag.est_cny ?? 0).toFixed(2),
                    ag.satisfaction_pct ?? 100,
                  ])
                  const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `corpdock-agent-leaderboard-${new Date().toISOString().slice(0, 10)}.csv`
                  a.click()
                  URL.revokeObjectURL(url)
                  notify('已导出 30 日助手性价比排行榜 CSV')
                }}
                className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#52525B] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Download className="h-3 w-3" />
                CSV
              </button>
            )}
          </div>
          <div className="space-y-2.5">
            {(data?.top_agents || []).length === 0 ? (
              <div className="py-10 text-center text-xs text-[#A1A1AA]">暂无使用记录</div>
            ) : (
              (data?.top_agents || []).map((ag, idx) => (
                <div
                  key={ag.id + idx}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#F8F9FA] px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white font-mono text-[10.5px] font-semibold text-[#52525B]">
                        {idx + 1}
                      </span>
                      <span className="truncate font-medium text-[#18181B]">{ag.name}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-7 text-[10px] text-[#71717A]">
                      <span>{(ag.avg_ms / 1000).toFixed(1)}s</span>
                      <span>·</span>
                      <span>¥{(ag.est_cny ?? 0).toFixed(2)}</span>
                      <span>·</span>
                      <span className="text-[#0B7A56]">好评 {ag.satisfaction_pct ?? 100}%</span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-semibold text-[#0B7A56]">{ag.queries_30d} 次</div>
                    <div className="text-[10px] text-[#8E95A2]">{(ag.credits_30d ?? 0).toFixed(1)} 积分</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Department Adoption & Budget Health Table */}
      <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-3.5">
          <div className="text-sm font-semibold text-[#18181B]">各部门活跃度与月度预算健康</div>
          <button
            type="button"
            onClick={() => {
              const depts = data?.departments || []
              if (depts.length === 0) return
              const esc = (v: any) => {
                const s = String(v ?? '')
                const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
                return `"${safe.replace(/"/g, '""')}"`
              }
              const headers = ['部门名称', '在职人数', '30日活跃人数', '活跃率(%)', '30日提问量', '月度预算(USD)', '本月已用(USD)', '预算使用率(%)', '对比大厂月省估算(元)']
              const rows = depts.map((d) => {
                const rate = d.member_count > 0 ? Math.round((d.active_count / d.member_count) * 100) : 0
                const estSave = Math.max(0, Math.round(d.member_count * 198 - d.used_usd * 7.2))
                return [
                  d.name,
                  d.member_count,
                  d.active_count,
                  rate,
                  d.queries_30d,
                  d.budget_usd.toFixed(2),
                  d.used_usd.toFixed(2),
                  d.budget_pct,
                  estSave,
                ]
                  .map(esc)
                  .join(',')
              })
              const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows].join('\n')
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `corpdock-dept-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`
              a.click()
              URL.revokeObjectURL(url)
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-black/[0.1] bg-[#FAFAFA] px-2.5 py-1 text-[11px] font-medium text-[#52525B] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <Download className="h-3 w-3" />
            导出部门对账单 CSV
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/[0.06] bg-[#F8F9FA] text-[#71717A]">
              <tr>
                <th className="px-5 py-2.5 font-medium">部门</th>
                <th className="px-5 py-2.5 font-medium">活跃 / 成员</th>
                <th className="px-5 py-2.5 font-medium">30 天提问</th>
                <th className="px-5 py-2.5 font-medium">预算进度</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {(data?.departments || []).map((d) => {
                const barColor =
                  d.budget_pct >= 85 ? 'bg-rose-500' : d.budget_pct >= 60 ? 'bg-amber-500' : 'bg-[#0D9468]'
                return (
                  <tr key={d.id} className="hover:bg-[#F8F9FA]/70">
                    <td className="px-5 py-3 font-medium text-[#18181B]">{d.name}</td>
                    <td className="px-5 py-3 text-[#52525B]">
                      {d.active_count} / {d.member_count} 人
                    </td>
                    <td className="px-5 py-3 text-[#52525B]">{d.queries_30d} 次</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 w-28 overflow-hidden rounded-full bg-black/[0.08]">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${Math.min(100, Math.max(2, d.budget_pct))}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-[#71717A]">
                          ${d.used_usd.toFixed(2)} / ${d.budget_usd.toFixed(0)} ({d.budget_pct}%)
                        </span>
                        {d.budget_pct >= 80 && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            预算预警
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Interactive SMB Savings Simulator (10 ~ 100 Seats) */}
      <div className="rounded-2xl border border-[#C5E6D8] bg-[#F6FBF9] p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[#18181B]">
              中小企业省钱测算器（当前按 {simSeats} 人团队估算）
            </div>
            <p className="mt-0.5 text-[11.5px] text-[#52525B]">
              对比商业版企业智能体 ¥198/人/月席位费，与企坞开源自部署 + 按量直连模型 API（约 ¥25/人/月均值）
            </p>
          </div>
          <div className="flex items-center gap-3">
            <input
              id="exec-sim-seats"
              name="exec_sim_seats"
              aria-label="模拟企业员工人数"
              type="range"
              min={10}
              max={100}
              step={5}
              value={simSeats}
              onChange={(e) => setSimSeats(Number(e.target.value))}
              className="w-36 accent-[#0D9468]"
            />
            <span className="w-12 rounded-lg border border-[#C5E6D8] bg-white py-1 text-center font-mono text-xs font-bold text-[#0B7A56]">
              {simSeats} 人
            </span>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-black/[0.06] bg-white p-3.5">
            <div className="text-[11px] text-[#71717A]">大厂商业席位年成本</div>
            <div className="mt-1 text-lg font-bold text-[#71717A] line-through">
              ¥{(simSeats * 198 * 12).toLocaleString()} / 年
            </div>
          </div>
          <div className="rounded-xl border border-black/[0.06] bg-white p-3.5">
            <div className="text-[11px] text-[#71717A]">企坞开源自部署 + 按量 API</div>
            <div className="mt-1 text-lg font-bold text-[#18181B]">
              约 ¥{(simSeats * 25 * 12).toLocaleString()} / 年
            </div>
          </div>
          <div className="rounded-xl border border-[#0D9468]/30 bg-[#EEF7F3] p-3.5">
            <div className="text-[11px] font-medium text-[#0B7A56]">预计每年净省预算</div>
            <div className="mt-1 text-lg font-bold text-[#0B7A56]">
              ¥{(simSeats * (198 - 25) * 12).toLocaleString()} / 年（省 87%）
            </div>
          </div>
        </div>
      </div>

      {/* Knowledge Gap Radar — Original Enterprise Feature */}
      <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#18181B]">
              <Sparkles className="h-4 w-4 text-[#0D9468]" />
              知识盲区雷达（{gaps.length} 条待完善）
            </div>
            <p className="mt-0.5 text-xs text-[#71717A]">
              自动发现员工标记不准确或知识库未命中的高频提问，点击即可一键补录为标准 FAQ。
            </p>
          </div>
        </div>

        {gaps.length === 0 ? (
          <div className="rounded-xl bg-[#F8F9FA] px-4 py-8 text-center text-xs text-[#71717A]">
            <CheckCircle2 className="mx-auto mb-2 h-5 w-5 text-[#0D9468]" />
            近 60 天未发现明显知识盲区，知识库覆盖良好。
          </div>
        ) : (
          <div className="space-y-2.5">
            {gaps.slice(0, 8).map((g) => (
              <div
                key={g.trace_id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-black/[0.07] bg-[#FAFAFA] p-3.5 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                        g.reason === 'negative_feedback'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      <AlertTriangle className="h-3 w-3" />
                      {g.reason_label}
                    </span>
                    <span className="font-medium text-[#18181B]">{g.question}</span>
                  </div>
                  {g.answer_snippet && (
                    <p className="line-clamp-2 text-[11.5px] text-[#71717A]">原回答摘要：{g.answer_snippet}</p>
                  )}
                  <div className="text-[10.5px] text-[#A1A1AA]">
                    提问人：{g.user_name} · {new Date(g.created_at).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setFaqDraft({
                      question: g.question,
                      answer: '',
                      kbId: kbs.find((k) => k.kb_type === 'faq')?.id || kbs[0]?.id || '',
                    })
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0A7C57]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  补录为 FAQ
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Turn Knowledge Gap into FAQ Modal */}
      {faqDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-lg rounded-2xl border border-black/[0.08] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[#18181B]">将盲区问题补录为标准 FAQ</h3>
              <button
                type="button"
                aria-label="关闭补录弹窗"
                onClick={() => setFaqDraft(null)}
                className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.04]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div>
                <label htmlFor="gap-faq-kb" className="mb-1 block font-medium text-[#52525B]">
                  写入知识库
                </label>
                <select
                  id="gap-faq-kb"
                  name="gap_faq_kb"
                  value={faqDraft.kbId}
                  onChange={(e) => setFaqDraft({ ...faqDraft, kbId: e.target.value })}
                  className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-[#18181B]"
                >
                  {kbs.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="gap-faq-q" className="mb-1 block font-medium text-[#52525B]">
                  标准问题
                </label>
                <input
                  id="gap-faq-q"
                  name="gap_faq_q"
                  value={faqDraft.question}
                  onChange={(e) => setFaqDraft({ ...faqDraft, question: e.target.value })}
                  className="h-9 w-full rounded-lg border border-black/[0.12] px-3 text-[#18181B]"
                />
              </div>
              <div>
                <label htmlFor="gap-faq-a" className="mb-1 block font-medium text-[#52525B]">
                  标准答案
                </label>
                <textarea
                  id="gap-faq-a"
                  name="gap_faq_a"
                  rows={4}
                  value={faqDraft.answer}
                  onChange={(e) => setFaqDraft({ ...faqDraft, answer: e.target.value })}
                  placeholder="填写公司官方标准口径，保存后立即生效..."
                  className="w-full rounded-lg border border-black/[0.12] p-3 text-[#18181B]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-black/[0.06] px-5 py-3">
              <button
                type="button"
                onClick={() => setFaqDraft(null)}
                className="rounded-lg border border-black/[0.1] px-4 py-1.5 text-xs text-[#52525B]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingFaq || !faqDraft.answer.trim() || !faqDraft.kbId}
                onClick={submitFaqFromGap}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0A7C57] disabled:opacity-50"
              >
                {savingFaq ? '保存中...' : '保存并立即生效'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
