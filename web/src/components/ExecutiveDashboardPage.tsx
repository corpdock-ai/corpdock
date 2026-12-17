import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Input,
  Modal,
  Progress,
  Row,
  Select,
  Slider,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  CheckCircleOutlined,
  CheckOutlined,
  CloseOutlined,
  CopyOutlined,
  DislikeOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  LikeOutlined,
  PlusOutlined,
  ReloadOutlined,
  RightOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import { KBItem, apiJSON } from '../lib/api'
import { buildCompanyRolloutHTML, buildCompanyRolloutMarkdown } from '../lib/rolloutKit'
import { DEFAULT_CREDITS_PER_USD, formatCredits, usdToCredits } from '../lib/credits'
import { PageHeader, SurfaceCard } from './ui'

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
    wallet_balance_credits?: number
    credits_per_usd?: number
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
  const [messageApi, contextHolder] = message.useMessage()
  const [data, setData] = useState<ExecSummary | null>(null)
  const [gaps, setGaps] = useState<GapItem[]>([])
  const [loading, setLoading] = useState(false)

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
      action: '去配置',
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
      done: (data?.adoption?.total_employees ?? 0) >= 2,
      section: 'org',
      action: '去开通',
    },
    {
      id: 'im',
      label: '三端 IM 接入',
      done: channelsConfigured > 0,
      section: 'channels',
      action: '去配置',
    },
    {
      id: 'security',
      label: '启用防泄密与合规防线',
      done: true,
      section: 'security',
      action: '查看',
    },
  ]
  const doneMilestones = setupMilestones.filter((m) => m.done).length
  const setupPct = Math.round((doneMilestones / setupMilestones.length) * 100)

  function notify(msg: string, type: 'success' | 'error' | 'info' = 'success') {
    messageApi[type](msg)
  }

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
      notify('生成经营简报失败：' + (e?.message || '请稍后重试'), 'error')
    } finally {
      setReportBusy(false)
    }
  }

  async function loadAll(manual = false) {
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
      if (manual) notify('已刷新最新经营与采用率数据')
    } catch (e: any) {
      notify('加载经营数据失败：' + (e?.message || '请检查管理员权限'), 'error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  async function submitFaqFromGap() {
    if (!faqDraft || !faqDraft.kbId || !faqDraft.question.trim() || !faqDraft.answer.trim()) {
      notify('请选择目标知识库并填写标准问题与答案', 'error')
      return
    }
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
      notify('补录失败：' + (e?.message || '请稍后重试'), 'error')
    } finally {
      setSavingFaq(false)
    }
  }

  function exportTopAgentsCSV() {
    const list = data?.top_agents || []
    if (list.length === 0) return
    const esc = (v: any) => {
      const s = String(v ?? '')
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
      return `"${safe.replace(/"/g, '""')}"`
    }
    const headers = ['排名', '助手名称', '30日提问量', '平均耗时(s)', 'Token消耗', '30日消耗积分', '好评率(%)']
    const rows = list.map((ag, idx) => [
      idx + 1,
      ag.name,
      ag.queries_30d,
      (ag.avg_ms / 1000).toFixed(2),
      ag.tokens,
      (ag.credits_30d ?? 0).toFixed(3),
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
    notify('已导出 30 日助手活跃与积分排行 CSV')
  }

  function exportDeptBudgetCSV() {
    const depts = data?.departments || []
    if (depts.length === 0) return
    const esc = (v: any) => {
      const s = String(v ?? '')
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
      return `"${safe.replace(/"/g, '""')}"`
    }
    const headers = ['部门名称', '在职人数', '30日活跃人数', '活跃率(%)', '30日提问量', '月度额度(积分)', '本月已用(积分)', '额度使用率(%)']
    const rows = depts.map((d) => {
      const rate = d.member_count > 0 ? Math.round((d.active_count / d.member_count) * 100) : 0
      return [
        d.name,
        d.member_count,
        d.active_count,
        rate,
        d.queries_30d,
        Math.round(usdToCredits(d.budget_usd, creditsRate)),
        usdToCredits(d.used_usd, creditsRate).toFixed(2),
        d.budget_pct,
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
    message.success('已导出部门 AI 成本对账 CSV')
  }

  const sav = data?.savings
  const adp = data?.adoption
  const sec = data?.security
  const creditsRate = sav?.credits_per_usd && sav.credits_per_usd > 0 ? sav.credits_per_usd : DEFAULT_CREDITS_PER_USD

  const deptColumns: ColumnsType<ExecSummary['departments'][number]> = [
    {
      title: '部门',
      dataIndex: 'name',
      width: 180,
      render: (name: string) => <span className="font-medium text-[#1F2329]">{name}</span>,
    },
    {
      title: '活跃 / 成员',
      key: 'members',
      width: 140,
      render: (_: any, d) => (
        <span className="font-mono text-xs text-[#4E5969]">
          {d.active_count} / {d.member_count} 人
        </span>
      ),
    },
    {
      title: '30 天提问',
      dataIndex: 'queries_30d',
      width: 120,
      render: (q: number) => <span className="font-mono text-xs text-[#4E5969]">{q} 次</span>,
    },
    {
      title: '月度积分进度',
      key: 'budget',
      render: (_: any, d) => {
        const strokeColor = d.budget_pct >= 85 ? '#DC2626' : d.budget_pct >= 60 ? '#D97706' : '#0D9468'
        return (
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-32">
              <Progress
                percent={Math.min(100, Math.max(0, d.budget_pct))}
                size="small"
                showInfo={false}
                strokeColor={strokeColor}
              />
            </div>
            <span className="font-mono text-xs text-[#646A73]">
              {formatCredits(usdToCredits(d.used_usd, creditsRate))} /{' '}
              {formatCredits(usdToCredits(d.budget_usd, creditsRate))} 积分 ({d.budget_pct}%)
            </span>
            {d.budget_pct >= 80 && (
              <Tag color="warning" variant="filled" icon={<ExclamationCircleOutlined />}>
                额度预警
              </Tag>
            )}
          </div>
        )
      },
    },
  ]

  return (
    <div className="dock-page">
      {contextHolder}

      {/* Header: Max 1 Primary Button */}
      <PageHeader
        title="企业 AI 经营驾驶舱"
        subtitle="实时核算全员积分消耗与额度健康、各部门活跃度、安全拦截与知识盲区修复。"
        extra={
          <Space size={8} wrap>
            <Button
              icon={<DownloadOutlined />}
              loading={reportBusy}
              onClick={() => runExecutiveReport(true, true)}
            >
              导出简报
            </Button>
            <Button
              icon={<ReloadOutlined spin={loading} />}
              onClick={() => loadAll(true)}
            >
              刷新数据
            </Button>
            <Button
              type="primary"
              icon={<SendOutlined />}
              loading={reportBusy}
              onClick={() => runExecutiveReport(false, false)}
            >
              推送管理群
            </Button>
          </Space>
        }
      />

      {/* Expandable Executive Report Preview / Push Receipt */}
      {reportCard && (
        <SurfaceCard
          title={
            <Space size={8} wrap>
              <span className="text-sm font-semibold text-[#0B7A56]">企业 AI 经营简报已就绪</span>
              {(reportCard.results || []).map((r) => (
                <Tooltip key={r.platform} title={r.detail}>
                  <Tag
                    variant="filled"
                    color={
                      r.status === 'sent' ? 'success' : r.status === 'failed' ? 'error' : 'default'
                    }
                  >
                    {r.platform_label}：
                    {r.status === 'sent'
                      ? '已推送'
                      : r.status === 'unconfigured'
                        ? '待配群机器人'
                        : r.status === 'failed'
                          ? '推送失败'
                          : '已生成'}
                  </Tag>
                </Tooltip>
              ))}
            </Space>
          }
          extra={
            <Space size={8}>
              <Button
                size="small"
                icon={reportCopied ? <CheckOutlined /> : <CopyOutlined />}
                onClick={async () => {
                  const ok = await copyTextReliable(reportCard.report_markdown)
                  if (ok) {
                    setReportCopied(true)
                    notify('已复制企业 AI 经营简报 Markdown')
                    setTimeout(() => setReportCopied(false), 2000)
                  } else {
                    notify('复制失败，请手动选中复制', 'error')
                  }
                }}
              >
                {reportCopied ? '已复制' : '复制简报'}
              </Button>
              <Button
                size="small"
                type="text"
                aria-label="收起经营简报预览"
                icon={<CloseOutlined />}
                onClick={() => setReportCard(null)}
              />
            </Space>
          }
        >
          <pre className="m-0 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-[#F8F9FB] p-3.5 font-sans text-xs leading-relaxed text-[#1F2329]">
            {reportCard.report_markdown}
          </pre>
        </SurfaceCard>
      )}

      {/* Enterprise Deployment Readiness Strip */}
      <SurfaceCard
        title={
          <Space size={10} wrap>
            <span className="text-sm font-semibold text-[#1F2329]">企业上线落地进度</span>
            <Tag color="success" variant="filled">
              {doneMilestones} / {setupMilestones.length} 项就绪（{setupPct}%）
            </Tag>
          </Space>
        }
        extra={
          <Space size={12}>
            <div className="hidden w-28 sm:block">
              <Progress percent={setupPct} size="small" showInfo={false} strokeColor="#0D9468" />
            </div>
            <Button size="small" onClick={() => setShowRolloutKit((v) => !v)}>
              {showRolloutKit ? '收起上手指南' : '生成全员上手指南'}
            </Button>
            <Button size="small" type="link" onClick={() => setChecklistExpanded((v) => !v)}>
              {checklistExpanded ? '收起' : '展开详情'}
            </Button>
          </Space>
        }
      >
        {checklistExpanded && (
          <Row gutter={[10, 10]}>
            {setupMilestones.map((m) => (
              <Col key={m.id} xs={24} sm={12} lg={24 / 5 > 4 ? 4 : 4} flex="1 0 180px">
                <div
                  className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 text-xs ${
                    m.done ? 'bg-[#F3FAF7] text-[#0B7A56]' : 'bg-[#FFFBEB] text-[#92400E]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
                    {m.done ? (
                      <CheckCircleOutlined className="shrink-0 text-[#0D9468]" />
                    ) : (
                      <ExclamationCircleOutlined className="shrink-0 text-[#D97706]" />
                    )}
                    <span className="truncate">{m.label}</span>
                  </span>
                  {!m.done && m.section && onJumpSection && (
                    <Button
                      type="link"
                      size="small"
                      className="h-auto p-0 text-xs"
                      onClick={() => onJumpSection(m.section)}
                    >
                      {m.action}
                    </Button>
                  )}
                </div>
              </Col>
            ))}
          </Row>
        )}

        {showRolloutKit &&
          (() => {
            const kitInput = {
              portalUrl: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
              companyKBs: kbs.map((k) => ({ name: k.name, doc_count: k.doc_count })),
              topAgents: (data?.top_agents || []).map((a) => ({ name: a.name, queries_30d: a.queries_30d })),
              configuredIMCount: channelsConfigured,
            }
            const md = buildCompanyRolloutMarkdown(kitInput)
            return (
              <>
                <Divider className="my-3" />
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1F2329]">
                      全员 AI 工作台上线推广一页纸（可直接复制群发飞书/钉钉/企微或打印张贴）
                    </span>
                    <Space size={8}>
                      <Button
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={async () => {
                          const ok = await copyTextReliable(md)
                          notify(ok ? '全员上手指南（Markdown/群公告版）已复制' : '复制失败，请手动选中复制', ok ? 'success' : 'error')
                        }}
                      >
                        复制群发公告
                      </Button>
                      <Button
                        size="small"
                        icon={<DownloadOutlined />}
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
                      >
                        下载 A4 一页纸 (.html)
                      </Button>
                    </Space>
                  </div>
                  <pre className="m-0 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-[#F8F9FB] p-3 font-sans text-xs leading-relaxed text-[#1F2329]">
                    {md}
                  </pre>
                </div>
              </>
            )
          })()}
      </SurfaceCard>

      {/* 4 Core KPI Cards (Interactive Drill-Downs, Zero Emojis) */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={6}>
          <Card
            size="small"
            variant="outlined"
            hoverable
            onClick={() => onJumpSection?.('billing')}
            className="h-full border-black/[0.07]"
            styles={{ body: { padding: 16 } }}
          >
            <div className="mb-3 flex items-center justify-between gap-2 text-[13px] text-[#646A73]">
              <span className="font-medium">近 30 天累计消耗积分</span>
              <WalletOutlined className="text-sm text-[#0D9468]" />
            </div>
            <div className="flex flex-wrap items-baseline gap-2">
              <Statistic
                value={formatCredits(sav?.total_credits_30d ?? 0, { decimals: 2 })}
                suffix={<span className="text-xs font-normal text-[#646A73]">积分</span>}
                styles={{ content: { fontSize: 24, fontWeight: 600, color: '#1F2329', lineHeight: 1.3 } }}
              />
              {Number(sav?.cache_hit_pct || 0) > 0 && (
                <Tooltip
                  title={`近 30 天静态前缀 KV 缓存累计命中 ${Number(sav?.cached_tokens_30d || 0).toLocaleString()} Tokens`}
                >
                  <Tag color="success" variant="filled" icon={<ThunderboltOutlined />} className="m-0 text-[11px]">
                    缓存 {sav?.cache_hit_pct}%
                  </Tag>
                </Tooltip>
              )}
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[#646A73]">
              <span className="truncate">
                主积分池余额 {formatCredits(sav?.wallet_balance_credits ?? 0, { withUnit: true })}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[#0D9468]">
                积分中心 <RightOutlined className="text-[10px]" />
              </span>
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card
            size="small"
            variant="outlined"
            hoverable
            onClick={() => onJumpSection?.('org')}
            className="h-full border-black/[0.07]"
            styles={{ body: { padding: 16 } }}
          >
            <div className="mb-3 flex items-center justify-between gap-2 text-[13px] text-[#646A73]">
              <span className="font-medium">近 30 天团队采用率</span>
              <TeamOutlined className="text-sm text-[#4E5969]" />
            </div>
            <div className="flex flex-wrap items-baseline gap-2">
              <Statistic
                value={adp?.adoption_rate_pct ?? 0}
                suffix="%"
                styles={{ content: { fontSize: 24, fontWeight: 600, color: '#1F2329', lineHeight: 1.3 } }}
              />
              <span className="text-xs text-[#646A73]">
                {adp?.active_employees_30d ?? 0} / {adp?.total_employees ?? 0} 人活跃
              </span>
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[#646A73]">
              <span className="truncate">
                累计 {adp?.total_queries_30d ?? 0} 次任务 · {((sav?.total_tokens_30d ?? 0) / 1000).toFixed(1)}K Tokens
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[#0D9468]">
                组织 <RightOutlined className="text-[10px]" />
              </span>
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card
            size="small"
            variant="outlined"
            hoverable
            onClick={() => onJumpSection?.('traces')}
            className="h-full border-black/[0.07]"
            styles={{ body: { padding: 16 } }}
          >
            <div className="mb-3 flex items-center justify-between gap-2 text-[13px] text-[#646A73]">
              <span className="font-medium">回答满意度与响应</span>
              <LikeOutlined className="text-sm text-[#0D9468]" />
            </div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <Statistic
                value={adp?.satisfaction_pct ?? 100}
                suffix="%"
                styles={{ content: { fontSize: 24, fontWeight: 600, color: '#1F2329', lineHeight: 1.3 } }}
              />
              <Space size={8} className="text-xs text-[#646A73]">
                <span className="inline-flex items-center gap-1">
                  <LikeOutlined className="text-[#0D9468]" />
                  {adp?.thumbs_up ?? 0}
                </span>
                <span className="inline-flex items-center gap-1">
                  <DislikeOutlined className="text-[#8F959E]" />
                  {adp?.thumbs_down ?? 0}
                </span>
              </Space>
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[#646A73]">
              <span>平均响应耗时 {((adp?.avg_duration_ms ?? 0) / 1000).toFixed(1)} 秒</span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[#0D9468]">
                追踪 <RightOutlined className="text-[10px]" />
              </span>
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card
            size="small"
            variant="outlined"
            hoverable
            onClick={() => onJumpSection?.('security')}
            className="h-full border-black/[0.07]"
            styles={{ body: { padding: 16 } }}
          >
            <div className="mb-3 flex items-center justify-between gap-2 text-[13px] text-[#646A73]">
              <span className="font-medium">企业安全防护简报</span>
              <SafetyCertificateOutlined className="text-sm text-[#0D9468]" />
            </div>
            <div className="flex flex-wrap items-baseline gap-2">
              <Statistic
                value={sec?.rbac_blocks_30d ?? 0}
                suffix={<span className="text-xs font-normal text-[#646A73]">次越权拦截</span>}
                styles={{ content: { fontSize: 24, fontWeight: 600, color: '#1F2329', lineHeight: 1.3 } }}
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[#646A73]">
              <span className="truncate">
                待审批 {sec?.pending_approvals ?? 0} · 脱敏 {sec?.dlp_redactions_30d ?? 0} · 离职停权{' '}
                {sec?.disabled_accounts ?? 0}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[#0D9468]">
                安全 <RightOutlined className="text-[10px]" />
              </span>
            </div>
          </Card>
        </Col>
      </Row>

      {/* Trend Chart + Top Agents */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={16}>
          <SurfaceCard
            title={
              <div>
                <div className="text-sm font-semibold text-[#1F2329]">近 14 天团队使用趋势</div>
                <div className="text-xs font-normal text-[#8F959E]">每日有效提问与任务处理次数</div>
              </div>
            }
            className="h-full"
          >
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data?.daily_trend || []} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="execTrendFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0D9468" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#0D9468" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F0F1F3" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8F959E' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8F959E' }} axisLine={false} tickLine={false} />
                  <RechartsTooltip
                    contentStyle={{ borderRadius: 6, border: '1px solid #EAECEF', fontSize: 12 }}
                    formatter={(v: any) => [`${v} 次`, '任务量']}
                  />
                  <Area type="monotone" dataKey="queries" stroke="#0D9468" strokeWidth={2} fill="url(#execTrendFill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </SurfaceCard>
        </Col>

        <Col xs={24} lg={8}>
          <SurfaceCard
            title={
              <Space size={6}>
                <RobotOutlined className="text-[#0D9468]" />
                <span className="text-sm font-semibold text-[#1F2329]">助手活跃与积分排行（30 天）</span>
              </Space>
            }
            extra={
              (data?.top_agents || []).length > 0 ? (
                <Button size="small" icon={<DownloadOutlined />} onClick={exportTopAgentsCSV}>
                  CSV
                </Button>
              ) : null
            }
            className="h-full"
          >
            {(data?.top_agents || []).length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无使用记录" />
            ) : (
              <div className="divide-y divide-[#F0F1F3]">
                {(data?.top_agents || []).map((ag, idx) => (
                  <div key={ag.id + idx} className="flex items-center justify-between gap-2 py-2.5 text-xs first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#F5F6F8] font-mono text-[11px] font-semibold text-[#4E5969]">
                          {idx + 1}
                        </span>
                        <span className="truncate font-medium text-[#1F2329]">{ag.name}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 pl-7 text-[11px] text-[#646A73]">
                        <span>{(ag.avg_ms / 1000).toFixed(1)}s</span>
                        <span>·</span>
                        <span className="text-[#0B7A56]">好评 {ag.satisfaction_pct ?? 100}%</span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono font-semibold text-[#0B7A56]">{ag.queries_30d} 次</div>
                      <div className="font-mono text-[11px] text-[#8F959E]">{(ag.credits_30d ?? 0).toFixed(1)} 积分</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </Col>
      </Row>

      {/* Department Adoption & Budget Health Table */}
      <SurfaceCard
        title={<span className="text-sm font-semibold text-[#1F2329]">各部门活跃度与月度积分健康</span>}
        extra={
          <Button
            size="small"
            icon={<DownloadOutlined />}
            disabled={(data?.departments || []).length === 0}
            onClick={exportDeptBudgetCSV}
          >
            导出部门积分对账 CSV
          </Button>
        }
        bodyPadding={0}
      >
        <Table
          rowKey="id"
          size="small"
          columns={deptColumns}
          dataSource={data?.departments || []}
          pagination={false}
          scroll={{ x: 680 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无部门数据" /> }}
        />
      </SurfaceCard>

      {/* Interactive Team Credits Capacity Planner */}
      <SurfaceCard
        title={
          <div>
            <div className="text-sm font-semibold text-[#1F2329]">
              企业月度积分池规划器（当前按 {simSeats} 人团队估算）
            </div>
            <div className="text-xs font-normal text-[#646A73]">
              按标准办公人均月配额 30,000 积分估算总积分池水位、低余额预警线与智能降级缓冲空间（模型单价统一在「模型管理」维护）
            </div>
          </div>
        }
        extra={
          <div className="flex items-center gap-3">
            <div className="w-36">
              <Slider
                min={10}
                max={100}
                step={5}
                value={simSeats}
                onChange={(v) => setSimSeats(v)}
                tooltip={{ formatter: (v) => `${v} 人` }}
              />
            </div>
            <Tag color="success" variant="filled" className="m-0 font-mono font-semibold">
              {simSeats} 人
            </Tag>
          </div>
        }
      >
        <Row gutter={[12, 12]}>
          <Col xs={24} sm={8}>
            <div className="rounded-md bg-[#F8F9FB] p-3.5">
              <Statistic
                title={<span className="text-xs text-[#646A73]">建议月度总积分额度</span>}
                value={formatCredits(simSeats * 30000, { withUnit: true })}
                styles={{ content: { fontSize: 18, fontWeight: 600, fontFamily: 'monospace' } }}
              />
            </div>
          </Col>
          <Col xs={24} sm={8}>
            <div className="rounded-md bg-[#F8F9FB] p-3.5">
              <Statistic
                title={<span className="text-xs text-[#646A73]">建议低水位预警线（20%）</span>}
                value={formatCredits(simSeats * 6000, { withUnit: true })}
                styles={{ content: { fontSize: 18, fontWeight: 600, fontFamily: 'monospace' } }}
              />
            </div>
          </Col>
          <Col xs={24} sm={8}>
            <div className="rounded-md bg-[#F3FAF7] p-3.5">
              <Statistic
                title={<span className="text-xs font-medium text-[#0B7A56]">80% 软降级保护缓冲</span>}
                value="人均 24,000 积分触发切经济模型"
                styles={{ content: { fontSize: 16, fontWeight: 600, color: '#0B7A56', fontFamily: 'monospace' } }}
              />
            </div>
          </Col>
        </Row>
      </SurfaceCard>

      {/* Knowledge Gap Radar */}
      <SurfaceCard
        title={
          <div>
            <div className="text-sm font-semibold text-[#1F2329]">知识盲区雷达（{gaps.length} 条待完善）</div>
            <div className="text-xs font-normal text-[#646A73]">
              自动发现员工标记不准确或知识库未命中的高频提问，点击即可一键补录为标准 FAQ。
            </div>
          </div>
        }
      >
        {gaps.length === 0 ? (
          <Alert
            type="success"
            showIcon
            title="近 60 天未发现明显知识盲区，知识库覆盖良好。"
          />
        ) : (
          <div className="divide-y divide-[#F0F1F3]">
            {gaps.slice(0, 8).map((g) => (
              <div key={g.trace_id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag
                      variant="filled"
                      color={g.reason === 'negative_feedback' ? 'error' : 'warning'}
                      icon={<ExclamationCircleOutlined />}
                      className="m-0"
                    >
                      {g.reason_label}
                    </Tag>
                    <span className="font-medium text-[#1F2329]">{g.question}</span>
                  </div>
                  {g.answer_snippet && (
                    <p className="m-0 line-clamp-2 text-xs text-[#646A73]">原回答摘要：{g.answer_snippet}</p>
                  )}
                  <div className="text-[11px] text-[#8F959E]">
                    提问人：{g.user_name} · {new Date(g.created_at).toLocaleString()}
                  </div>
                </div>
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() =>
                    setFaqDraft({
                      question: g.question,
                      answer: '',
                      kbId: kbs.find((k) => k.kb_type === 'faq')?.id || kbs[0]?.id || '',
                    })
                  }
                >
                  补录为 FAQ
                </Button>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* Turn Knowledge Gap into FAQ Modal */}
      <Modal
        open={!!faqDraft}
        destroyOnHidden
        width={520}
        title="将盲区问题补录为标准 FAQ"
        onCancel={() => setFaqDraft(null)}
        onOk={submitFaqFromGap}
        confirmLoading={savingFaq}
        okText="保存并立即生效"
        cancelText="取消"
        okButtonProps={{ disabled: !faqDraft?.answer.trim() || !faqDraft?.kbId }}
      >
        {faqDraft && (
          <div className="space-y-3.5 pt-2 text-xs">
            <div>
              <label htmlFor="gap-faq-kb" className="mb-1.5 block font-medium text-[#4E5969]">
                写入知识库
              </label>
              <Select
                id="gap-faq-kb"
                className="w-full"
                value={faqDraft.kbId}
                onChange={(val) => setFaqDraft({ ...faqDraft, kbId: val })}
                options={kbs.map((k) => ({ value: k.id, label: k.name }))}
              />
            </div>
            <div>
              <label htmlFor="gap-faq-q" className="mb-1.5 block font-medium text-[#4E5969]">
                标准问题
              </label>
              <Input
                id="gap-faq-q"
                name="gap_faq_q"
                value={faqDraft.question}
                onChange={(e) => setFaqDraft({ ...faqDraft, question: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="gap-faq-a" className="mb-1.5 block font-medium text-[#4E5969]">
                标准答案
              </label>
              <Input.TextArea
                id="gap-faq-a"
                name="gap_faq_a"
                rows={4}
                value={faqDraft.answer}
                onChange={(e) => setFaqDraft({ ...faqDraft, answer: e.target.value })}
                placeholder="填写公司官方标准口径，保存后立即生效..."
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
