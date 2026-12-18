import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import { confirmAction } from '../lib/confirmDialog'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Divider,
  Drawer,
  Empty,
  Input,
  Modal,
  Segmented,
  Space,
  Spin,
  Statistic,
  Tag,
  Tooltip,
} from 'antd'
import {
  Clock,
  Copy,
  Download,
  ExternalLink,
  History,
  Pencil,
  Play,
  Plus,
  Search,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react'
import {
  AgentItem,
  AutomationItem,
  AutomationRunItem,
  WebhookTargetItem,
  apiJSON,
  formatMs,
} from '../lib/api'
import { describeCronCN, parseCronPreview } from '../lib/cronPreview'
import { buildAutomationRunsCSV, summarizeAutomationRuns } from '../lib/automationAnalytics'
import {
  ActionMenu,
  BrandIcon,
  FilterToolbar,
  PageHeader,
  Pagination,
  SearchableSelect,
  Switch,
  detectChannelBrand,
  usePagination,
} from './ui'

function channelLabelCN(c: string): string {
  switch ((c || '').toLowerCase()) {
    case 'feishu':
      return '飞书群'
    case 'dingtalk':
      return '钉钉群'
    case 'wecom':
      return '企微群'
    case 'web':
      return '工作台通知'
    default:
      return c
  }
}

function statusLabelCN(s?: string): string {
  switch ((s || '').toLowerCase()) {
    case 'success':
      return '执行成功'
    case 'failed':
      return '执行失败'
    case 'awaiting_approval':
      return '待人工确认'
    case 'timeout':
      return '执行超时'
    case 'running':
      return '执行中'
    default:
      return '待触发'
  }
}

interface Props {
  agents: AgentItem[]
  currentUserRole?: string
  onJumpToSessionTrace: (sessionId: string) => void
}

const CRON_PRESETS = [
  { id: 'weekday_9am', label: '工作日早 09:00', cron: '0 9 * * 1-5' },
  { id: 'daily_9am', label: '每日早 09:00', cron: '0 9 * * *' },
  { id: 'weekly_mon', label: '每周一 09:00', cron: '0 9 * * 1' },
  { id: 'weekly_fri', label: '每周五 17:00', cron: '0 17 * * 5' },
  { id: 'monthly_1st', label: '每月 1 号 09:00', cron: '0 9 1 * *' },
  { id: 'hourly', label: '每小时整点', cron: '0 * * * *' },
  { id: 'custom', label: '自定义周期', cron: '' },
]

const OFFICE_AUTO_TEMPLATES = [
  {
    label: '每日早报',
    name: '工作日早 09:00 部门工作简报',
    preset: 'weekday_9am',
    cron: '0 9 * * 1-5',
    prompt: '请汇总昨日知识库新增更新、待办事项与今日重点提醒，输出 5 条以内简明早报。',
  },
  {
    label: '周五周报汇总',
    name: '每周五 17:00 团队周报汇总',
    preset: 'weekly_fri',
    cron: '0 17 * * 5',
    prompt: '请按「本周完成 / 风险阻塞 / 下周计划」三段式整理本周团队工作周报要点并推送到办公群。',
  },
  {
    label: '月度制度巡检',
    name: '每月 1 号知识库与费用巡检',
    preset: 'monthly_1st',
    cron: '0 9 1 * *',
    prompt: '请检查本月公司最新制度变更与常见问答盲区，列出需要行政/财务补充更新的 3 项清单。',
  },
  {
    label: '安全与额度周报',
    name: '每周一 09:00 企业 AI 安全与成本周报',
    preset: 'weekly_mon',
    cron: '0 9 * * 1',
    prompt: '请汇总上周企业 AI 使用量、各部门预算使用进度、越权拦截与敏感信息脱敏记录，生成一份发给管理层的 5 条核心周报。',
  },
  {
    label: '制度到期复核提醒',
    name: '每周五 17:00 知识库制度复核与盲区提醒',
    preset: 'weekly_fri',
    cron: '0 17 * * 5',
    prompt: '请盘点即将到期复核的企业制度文档和本周员工高频未命中的提问盲区，生成责任人待办清单并推送管理群。',
  },
]

export default function AutomationsPage({ agents, currentUserRole, onJumpToSessionTrace }: Props) {
  const canManageAuto = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [items, setItems] = useState<AutomationItem[]>([])
  const [toast, setToast] = useState('')
  const [runningId, setRunningId] = useState('')
  const [autoSearch, setAutoSearch] = useState('')
  const [autoStatusFilter, setAutoStatusFilter] = useState<'all' | 'enabled' | 'paused' | 'failed'>('all')
  const [schedHealth, setSchedHealth] = useState<{
    scheduler_status: string
    enabled_tasks: number
    failed_tasks: number
    runs_7d: number
    completed_runs_7d?: number
    success_rate_7d_pct: number
    avg_duration_ms_7d: number
  } | null>(null)

  // Modal create/edit
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [fName, setFName] = useState('')
  const [fAgentId, setFAgentId] = useState('')
  const [fPreset, setFPreset] = useState('daily_9am')
  const [fCron, setFCron] = useState('0 9 * * *')
  const [fPrompt, setFPrompt] = useState('')
  const [fChannels, setFChannels] = useState<string[]>(['web', 'feishu'])
  const [fWebhooks, setFWebhooks] = useState<WebhookTargetItem[]>([])
  const [fEnabled, setFEnabled] = useState(true)

  // Runs history drawer
  const [runsTarget, setRunsTarget] = useState<AutomationItem | null>(null)
  const [runs, setRuns] = useState<AutomationRunItem[]>([])
  const [loadingRuns, setLoadingRuns] = useState(false)

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  async function loadAll() {
    const [res, health] = await Promise.all([
      apiJSON<{ items: AutomationItem[] }>('/api/v1/automations'),
      apiJSON<any>('/api/v1/automations/health').catch(() => null),
    ])
    setItems(res.items || [])
    if (health && typeof health.success_rate_7d_pct === 'number') {
      setSchedHealth(health)
    }
  }

  useEffect(() => {
    loadAll().catch(() => {})
  }, [])

  // Auto-poll every 3s while any automation task is running so Trial Run updates live without refresh
  const hasRunningAuto = items.some((a) => (a.last_status || '').toLowerCase() === 'running')
  useEffect(() => {
    if (!hasRunningAuto) return
    const timer = window.setInterval(() => {
      loadAll().catch(() => {})
    }, 3000)
    return () => window.clearInterval(timer)
  }, [hasRunningAuto])

  function openCreate() {
    setEditingId('')
    setFName('')
    setFAgentId(agents[0]?.id || '')
    setFPreset('daily_9am')
    setFCron('0 9 * * *')
    setFPrompt('')
    setFChannels(['web', 'feishu', 'dingtalk', 'wecom'])
    setFWebhooks([])
    setFEnabled(true)
    setModalOpen(true)
  }

  function openEdit(a: AutomationItem) {
    setEditingId(a.id)
    setFName(a.name)
    setFAgentId(a.agent_id || agents[0]?.id || '')
    setFPreset(a.schedule_preset || 'custom')
    setFCron(a.cron_expr || '0 9 * * *')
    setFPrompt(a.prompt)
    setFChannels(a.push_channels || ['web'])
    setFWebhooks(a.webhook_targets || [])
    setFEnabled(a.enabled)
    setModalOpen(true)
  }

  function openClone(a: AutomationItem) {
    setEditingId('')
    setFName(`${a.name}（副本）`)
    setFAgentId(a.agent_id || agents[0]?.id || '')
    setFPreset(a.schedule_preset || 'custom')
    setFCron(a.cron_expr || '0 9 * * *')
    setFPrompt(a.prompt)
    setFChannels([...(a.push_channels || ['web'])])
    setFWebhooks((a.webhook_targets || []).map((w) => ({ ...w })))
    setFEnabled(true)
    setModalOpen(true)
    notify('已复制任务配置，修改部门或群推送后即可保存为新任务')
  }

  function exportRunsCSV() {
    if (!runsTarget || runs.length === 0) return
    const csv = buildAutomationRunsCSV(runsTarget.name, runs)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-automation-${runsTarget.id}-runs.csv`
    a.click()
    URL.revokeObjectURL(url)
    notify('已导出定时任务运行日志 CSV（UTF-8 BOM）')
  }

  async function saveAutomation() {
    if (!fName.trim() || !fPrompt.trim()) {
      notify('请填写任务名称与触发指令 Prompt')
      return
    }
    const payload = {
      name: fName.trim(),
      agent_id: fAgentId || agents[0]?.id || '',
      schedule_preset: fPreset,
      cron_expr: fCron.trim() || '0 9 * * *',
      prompt: fPrompt.trim(),
      push_channels: fChannels,
      webhook_targets: fWebhooks.filter((w) => w.url.trim() !== ''),
      enabled: fEnabled,
    }
    try {
      if (editingId) {
        await apiJSON(`/api/v1/automations/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        notify('自动化定时任务已更新并重新注册调度器')
      } else {
        await apiJSON('/api/v1/automations', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        notify('自动化定时任务已创建')
      }
      setModalOpen(false)
      loadAll()
    } catch (e: any) {
      notify(`保存失败：${e?.message || '请检查 Cron 表达式与 Webhook 地址'}`)
    }
  }

  async function toggleEnable(a: AutomationItem) {
    try {
      await apiJSON(`/api/v1/automations/${a.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !a.enabled }),
      })
      notify(a.enabled ? '定时任务已暂停' : '定时任务已恢复运行')
      loadAll()
    } catch (err: any) {
      notify(err?.message || '更新定时任务状态失败')
    }
  }

  async function removeAutomation(a: AutomationItem) {
    if (!(await confirmAction({ title: `确认删除自动化任务「${a.name}」？` }))) return
    try {
      await apiJSON(`/api/v1/automations/${a.id}`, { method: 'DELETE' })
      notify('定时任务已删除')
      loadAll()
    } catch (err: any) {
      notify(err?.message || '删除定时任务失败')
    }
  }

  async function runNow(a: AutomationItem) {
    setRunningId(a.id)
    try {
      const res = await apiJSON<{ status: string; trace_id?: string }>(`/api/v1/automations/${a.id}/run`, {
        method: 'POST',
      })
      notify(`试跑完成：${res.status}${res.trace_id ? ` (Trace ${res.trace_id})` : ''}`)
      loadAll()
      if (runsTarget?.id === a.id) openRuns(a)
    } catch (e: any) {
      notify(`试跑失败：${e.message}`)
    } finally {
      setRunningId('')
    }
  }

  async function testWebhook(a: AutomationItem) {
    try {
      const res = await apiJSON<{ status: string; results: any[] }>(`/api/v1/automations/${a.id}/webhook-test`, {
        method: 'POST',
      })
      notify(`Webhook HMAC-SHA256 签名测试完成：状态 ${res.status}（目标数 ${res.results?.length ?? 0}）`)
    } catch (e: any) {
      notify(`Webhook 测试失败：${e.message}`)
    }
  }

  async function openRuns(a: AutomationItem) {
    setRunsTarget(a)
    setLoadingRuns(true)
    try {
      const res = await apiJSON<{ items: AutomationRunItem[] }>(`/api/v1/automations/${a.id}/runs`)
      setRuns(res.items || [])
    } finally {
      setLoadingRuns(false)
    }
  }

  function addWebhookRow() {
    setFWebhooks((prev) => [
      ...prev,
      {
        name: `业务 Webhook #${prev.length + 1}`,
        url: '',
        secret: '',
        events: ['task.completed', 'task.failed'],
        enabled: true,
      },
    ])
  }

  const agentName = (id: string) => (!id ? '通用全能企业助手' : agents.find((a) => a.id === id)?.name || id)

  const filteredAutos = items.filter((a) => {
    if (autoStatusFilter === 'enabled' && !a.enabled) return false
    if (autoStatusFilter === 'paused' && a.enabled) return false
    if (autoStatusFilter === 'failed' && a.last_status !== 'failed') return false
    const kw = autoSearch.trim().toLowerCase()
    if (kw && !a.name.toLowerCase().includes(kw) && !a.prompt.toLowerCase().includes(kw)) return false
    return true
  })
  const autosPager = usePagination(filteredAutos, 8)

  return (
    <div className="dock-page">
      <PageHeader
        className="mb-0"
        title="定时任务"
        subtitle="按计划自动生成报表或巡检汇总，并推送到飞书、钉钉或企业微信群。"
        extra={
          canManageAuto && (
            <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openCreate}>
              新建定时任务
            </Button>
          )
        }
      />

      {toast && (
        <Alert
          type={toast.includes('失败') ? 'error' : 'success'}
          showIcon
          closable
          onClose={() => setToast('')}
          title={toast}
        />
      )}

      {/* Compact Scheduler Health Strip */}
      {schedHealth && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-xs ${
            schedHealth.scheduler_status === 'healthy'
              ? 'border-[#EAECEF] bg-white text-[#4E5969]'
              : 'border-amber-200 bg-amber-50/70 text-amber-900'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <Badge
              status={schedHealth.scheduler_status === 'healthy' ? 'processing' : 'warning'}
              text={
                <span className="font-medium text-[#1F2329]">
                  {schedHealth.scheduler_status === 'healthy' ? '调度引擎运行正常' : '调度引擎发现异常任务'}
                </span>
              }
            />
            <Divider orientation="vertical" className="m-0 h-3.5" />
            <span className="flex flex-wrap items-center gap-x-2 text-xs text-[#646A73] tabular-nums">
              <span>{`调度中 ${schedHealth.enabled_tasks} 项`}</span>
              <span>·</span>
              <span>{`近 7 天执行 ${schedHealth.runs_7d} 次`}</span>
              <span>·</span>
              {(schedHealth.completed_runs_7d ?? schedHealth.runs_7d) > 0 ? (
                <span className="font-semibold text-[#0D9468]">{`成功率 ${schedHealth.success_rate_7d_pct.toFixed(1)}%`}</span>
              ) : (
                <span className="text-[#8F959E]">
                  {schedHealth.runs_7d > 0 ? '执行中 · 暂无完成记录' : '暂无执行记录'}
                </span>
              )}
              {schedHealth.avg_duration_ms_7d > 0 && (
                <>
                  <span>·</span>
                  <span>{`均耗 ${formatMs(schedHealth.avg_duration_ms_7d)}`}</span>
                </>
              )}
            </span>
          </div>
          {schedHealth.failed_tasks > 0 && (
            <Button size="small" onClick={() => setAutoStatusFilter('failed')}>
              查看 {schedHealth.failed_tasks} 项异常任务 →
            </Button>
          )}
        </div>
      )}

      {/* Single-Row Filter Toolbar */}
      {items.length > 0 && (
        <FilterToolbar
          className="mb-0"
          left={
            <Segmented
              size="small"
              value={autoStatusFilter}
              onChange={(val) => setAutoStatusFilter(val as typeof autoStatusFilter)}
              options={[
                { value: 'all', label: `全部 (${items.length})` },
                { value: 'enabled', label: `调度中 (${items.filter((x) => x.enabled).length})` },
                { value: 'paused', label: `已暂停 (${items.filter((x) => !x.enabled).length})` },
                { value: 'failed', label: `最近异常 (${items.filter((x) => x.last_status === 'failed').length})` },
              ]}
            />
          }
          right={
            <Input
              id="auto-list-search"
              name="auto_list_search"
              aria-label="搜索定时任务"
              allowClear
              value={autoSearch}
              onChange={(e) => setAutoSearch(e.target.value)}
              prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
              placeholder="搜索任务名或指令..."
              className="w-60"
            />
          }
        />
      )}

      {/* Crisp Hairline Task List */}
      {items.length > 0 && (
        <Card variant="outlined" className="border-[#EAECEF]" styles={{ body: { padding: 0 } }}>
          {autosPager.items.length === 0 ? (
            <div className="py-10">
              <Empty description="没有匹配的定时任务" />
            </div>
          ) : (
            <div className="divide-y divide-[#F0F2F5]">
              {autosPager.items.map((a) => {
                const nextRuns = a.enabled ? parseCronPreview(a.cron_expr, 1) : { valid: false, nextRuns: [] }
                const nextTs = nextRuns.valid && nextRuns.nextRuns.length > 0 ? nextRuns.nextRuns[0] : ''
                const runCount = a.run_count ?? 0
                const filledBars = Math.min(7, runCount)
                const isFailed = a.last_status === 'failed' || a.last_status === 'timeout'
                const isAwaiting = a.last_status === 'awaiting_approval'
                return (
                  <div
                    key={a.id}
                    className="group flex flex-col gap-3 px-5 py-3.5 transition hover:bg-[#F8F9FB] lg:flex-row lg:items-center lg:justify-between"
                  >
                    {/* Left: Status Dot + Title + Schedule + Prompt Summary */}
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="mt-1">
                        <Badge
                          status={
                            !a.enabled
                              ? 'default'
                              : isFailed
                                ? 'error'
                                : isAwaiting
                                  ? 'warning'
                                  : 'success'
                          }
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openRuns(a)}
                            className="truncate bg-transparent p-0 text-left text-[14px] font-semibold text-[#1F2329] transition hover:text-[#0D9468]"
                          >
                            {a.name}
                          </button>
                          <Tag variant="filled" className="m-0 inline-flex items-center gap-1 font-mono text-[11px]">
                            <Clock className="h-3 w-3 text-[#8F959E]" />
                            {describeCronCN(a.cron_expr || '')}
                          </Tag>
                          <Tag
                            variant="filled"
                            color={
                              a.last_status === 'success'
                                ? 'success'
                                : isAwaiting
                                  ? 'gold'
                                  : isFailed
                                    ? 'error'
                                    : 'default'
                            }
                            className="m-0 text-[11px]"
                          >
                            {statusLabelCN(a.last_status)}
                          </Tag>
                        </div>
                        <p className="m-0 truncate text-xs text-[#646A73]">{a.prompt}</p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#8F959E]">
                          <span>
                            助手：<strong className="font-medium text-[#4E5969]">{agentName(a.agent_id)}</strong>
                          </span>
                          {nextTs && (
                            <span className="font-mono text-[11px] text-[#0D9468]">下次：{nextTs}</span>
                          )}
                          {(a.push_channels || []).length > 0 && (
                            <span className="inline-flex flex-wrap items-center gap-1">
                              {(a.push_channels || []).map((c) => (
                                <Tag
                                  key={c}
                                  variant="filled"
                                  className="m-0 inline-flex items-center gap-1 text-[10.5px]"
                                >
                                  <BrandIcon brand={detectChannelBrand(c)} size={11} />
                                  {channelLabelCN(c)}
                                </Tag>
                              ))}
                            </span>
                          )}
                          {(a.webhook_targets || []).length > 0 && (
                            <Tag variant="filled" color="geekblue" className="m-0 inline-flex items-center gap-1 text-[11px]">
                              <Webhook className="h-3 w-3" />
                              {(a.webhook_targets || []).length} Webhook
                            </Tag>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: 7-Slot Mini Sparkline + Actions + Switch + ActionMenu */}
                    <div className="flex shrink-0 flex-wrap items-center gap-2.5 pl-5 lg:pl-0">
                      <Tooltip title={`累计运行 ${runCount} 次，点击查看历史日志`}>
                        <button
                          type="button"
                          onClick={() => openRuns(a)}
                          className="hidden items-end gap-[3px] rounded-md px-2 py-1 transition hover:bg-[#EAECEF]/70 sm:inline-flex"
                        >
                          {Array.from({ length: 7 }).map((_, idx) => {
                            const isActiveSlot = idx >= 7 - filledBars
                            const isLast = idx === 6 && filledBars > 0
                            const barColor = !isActiveSlot
                              ? 'bg-[#E5E7EB] h-2.5'
                              : isLast && isFailed
                                ? 'bg-rose-500 h-4'
                                : isLast && isAwaiting
                                  ? 'bg-amber-400 h-3.5'
                                  : 'bg-[#0D9468] h-4'
                            return <span key={idx} className={`w-[3.5px] rounded-full transition-all ${barColor}`} />
                          })}
                          <span className="ml-1.5 font-mono text-[11px] tabular-nums text-[#646A73]">{runCount}</span>
                        </button>
                      </Tooltip>

                      <Button
                        size="small"
                        icon={<History className="h-3.5 w-3.5 text-[#646A73]" />}
                        onClick={() => openRuns(a)}
                      >
                        日志
                      </Button>

                      {canManageAuto && (
                        <Button
                          size="small"
                          loading={runningId === a.id}
                          icon={<Play className="h-3 w-3 text-[#0D9468]" />}
                          onClick={() => runNow(a)}
                        >
                          {runningId === a.id ? '执行中' : '试跑'}
                        </Button>
                      )}

                      <Switch
                        size="sm"
                        checked={a.enabled}
                        onChange={() => toggleEnable(a)}
                        ariaLabel={`切换定时任务 ${a.name} 启用状态`}
                      />

                      {canManageAuto && (
                        <ActionMenu
                          ariaLabel={`更多操作 ${a.name}`}
                          items={[
                            {
                              label: '编辑任务',
                              icon: <Pencil className="h-3.5 w-3.5" />,
                              onClick: () => openEdit(a),
                            },
                            {
                              label: '克隆任务',
                              icon: <Copy className="h-3.5 w-3.5" />,
                              onClick: () => openClone(a),
                            },
                            ...((a.webhook_targets || []).length > 0
                              ? [
                                  {
                                    label: '测试 Webhook 推送',
                                    icon: <Send className="h-3.5 w-3.5" />,
                                    onClick: () => testWebhook(a),
                                  },
                                ]
                              : []),
                            {
                              label: '删除定时任务',
                              icon: <Trash2 className="h-3.5 w-3.5" />,
                              danger: true,
                              dividerBefore: true,
                              onClick: () => removeAutomation(a),
                            },
                          ]}
                        />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          {autosPager.total > autosPager.pageSize && (
            <div className="border-t border-[#F0F2F5]">
              <Pagination
                total={autosPager.total}
                page={autosPager.page}
                pageSize={autosPager.pageSize}
                onPageChange={autosPager.setPage}
                onPageSizeChange={autosPager.setPageSize}
                pageSizeOptions={[8, 16, 32]}
              />
            </div>
          )}
        </Card>
      )}

      {/* Empty State with 1-Click Templates */}
      {items.length === 0 && (
        <Card variant="outlined" className="border-[#EAECEF]">
          <div className="mb-4 text-center">
            <div className="text-[15px] font-semibold text-[#1F2329]">还没有定时任务？选一个常用办公模板 1 键创建</div>
            <p className="mt-1 mb-0 text-xs text-[#646A73]">
              无需手写规则，选好模板即可自动按时生成日报、周报或巡检清单并推送到飞书、钉钉、企业微信群。
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {OFFICE_AUTO_TEMPLATES.map((tpl) => (
              <button
                type="button"
                key={tpl.label}
                onClick={() => {
                  setEditingId('')
                  setFName(tpl.name)
                  setFAgentId(agents[0]?.id || '')
                  setFPreset(tpl.preset)
                  setFCron(tpl.cron)
                  setFPrompt(tpl.prompt)
                  setFChannels(['web', 'feishu', 'dingtalk', 'wecom'])
                  setFWebhooks([])
                  setFEnabled(true)
                  setModalOpen(true)
                }}
                className="dock-tile flex cursor-pointer flex-col justify-between gap-3 rounded-2xl border border-black/[0.08] bg-white p-5 text-left hover:bg-[#F6FBF9]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#1F2329]">{tpl.label}</span>
                  <Tag variant="filled" color="success" className="m-0 shrink-0 text-[11px]">
                    {describeCronCN(tpl.cron)}
                  </Tag>
                </div>
                <p className="m-0 line-clamp-2 text-xs leading-relaxed text-[#646A73]">{tpl.prompt}</p>
                <span className="text-xs font-medium text-[#0D9468]">使用此模板创建 →</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* CREATE / EDIT MODAL */}
      <Modal
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        title={editingId ? '编辑自动化定时任务' : '新建自动化定时任务'}
        okText="保存自动化任务"
        cancelText="取消"
        onOk={saveAutomation}
        width={680}
        destroyOnHidden
      >
        <div className="space-y-4 pt-2 text-xs">
          {!editingId && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-[#F8F9FB] px-3 py-2">
              <span className="text-xs font-medium text-[#646A73]">一键套用场景模板：</span>
              {OFFICE_AUTO_TEMPLATES.map((tpl) => (
                <Button
                  key={tpl.label}
                  size="small"
                  onClick={() => {
                    setFName(tpl.name)
                    setFPreset(tpl.preset)
                    setFCron(tpl.cron)
                    setFPrompt(tpl.prompt)
                  }}
                >
                  {tpl.label}
                </Button>
              ))}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="auto-task-name" className="mb-1 block font-medium text-[#4E5969]">
                任务名称 *
              </label>
              <Input
                id="auto-task-name"
                name="task_name"
                value={fName}
                onChange={(e) => setFName(e.target.value)}
                placeholder="如：每日销售经营早报推送"
              />
            </div>
            <div>
              <label htmlFor="auto-task-agent" className="mb-1 block font-medium text-[#4E5969]">
                执行智能体
              </label>
              <SearchableSelect
                id="auto-task-agent"
                ariaLabel="选择执行智能体"
                allowClear
                clearLabel="通用全能企业助手（默认）"
                placeholder="通用全能企业助手（默认）"
                searchPlaceholder="搜索智能体..."
                value={fAgentId}
                onChange={(val) => setFAgentId(val)}
                options={agents.map((ag) => ({
                  value: ag.id,
                  label: ag.name,
                  sublabel: ag.slug,
                }))}
              />
            </div>
          </div>

          <div>
            <label htmlFor="auto-task-cron" className="mb-1.5 block font-medium text-[#4E5969]">
              可视化定时周期
            </label>
            <Space wrap size={6} className="mb-2">
              {CRON_PRESETS.map((p) => (
                <Button
                  key={p.id}
                  size="small"
                  type={fPreset === p.id ? 'primary' : 'default'}
                  ghost={fPreset === p.id}
                  onClick={() => {
                    setFPreset(p.id)
                    if (p.cron) setFCron(p.cron)
                  }}
                >
                  {p.label}
                </Button>
              ))}
            </Space>
            <Input
              id="auto-task-cron"
              name="cron_expr"
              value={fCron}
              onChange={(e) => {
                setFCron(e.target.value)
                setFPreset('custom')
              }}
              placeholder="0 9 * * *"
              className="font-mono"
            />
            {(() => {
              const preview = parseCronPreview(fCron, 5)
              return preview.valid ? (
                <div className="mt-2 rounded-md bg-[#EDF7F3] px-3 py-2 text-xs">
                  <div className="font-medium text-[#0B7A56]">语义解析：{preview.summary}</div>
                  {preview.nextRuns.length > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#4E5969]">
                      <span className="text-[#646A73]">未来 5 次：</span>
                      {preview.nextRuns.map((ts) => (
                        <Tag key={ts} variant="filled" className="m-0 bg-white font-mono text-[10.5px]">
                          {ts}
                        </Tag>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-2">
                  <Alert type="error" showIcon title={`Cron 格式错误：${preview.error}`} />
                </div>
              )
            })()}
          </div>

          <div>
            <label htmlFor="auto-task-prompt" className="mb-1 block font-medium text-[#4E5969]">
              自动触发指令 (Prompt) *
            </label>
            <Input.TextArea
              id="auto-task-prompt"
              name="task_prompt"
              value={fPrompt}
              onChange={(e) => setFPrompt(e.target.value)}
              rows={3}
              placeholder="例如：请检索昨日经营数据并生成 Markdown 摘要，重点标出异常项。"
            />
          </div>

          <div>
            <div className="mb-1.5 font-medium text-[#4E5969]">推送渠道</div>
            <Checkbox.Group
              value={fChannels}
              onChange={(vals) => setFChannels(vals as string[])}
              options={['web', 'feishu', 'dingtalk', 'wecom'].map((ch) => ({
                value: ch,
                label: (
                  <span className="inline-flex items-center gap-1 text-xs">
                    <BrandIcon brand={detectChannelBrand(ch)} size={12} />
                    {channelLabelCN(ch)}
                  </span>
                ),
              }))}
            />
          </div>

          <Divider className="my-2" />

          {/* Signed Webhook Targets */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#1F2329]">事件回调 Webhook（HMAC-SHA256 签名）</div>
                <div className="text-[11px] text-[#8F959E]">
                  任务完成/失败后向业务系统发送带 <code>X-Webhook-Signature: sha256=...</code> 验签头的 JSON 通知。
                </div>
              </div>
              <Button size="small" icon={<Plus className="h-3 w-3" />} onClick={addWebhookRow}>
                添加目标
              </Button>
            </div>
            {fWebhooks.map((wh, idx) => (
              <div key={idx} className="grid items-center gap-2 rounded-md bg-[#F8F9FB] p-2.5 sm:grid-cols-12">
                <Input
                  id={`auto-wh-name-${idx}`}
                  name={`webhook_name_${idx}`}
                  aria-label={`Webhook #${idx + 1} 名称`}
                  size="small"
                  value={wh.name}
                  onChange={(e) => {
                    const next = [...fWebhooks]
                    next[idx] = { ...wh, name: e.target.value }
                    setFWebhooks(next)
                  }}
                  placeholder="名称"
                  className="sm:col-span-3"
                />
                <Input
                  id={`auto-wh-url-${idx}`}
                  name={`webhook_url_${idx}`}
                  aria-label={`Webhook #${idx + 1} 地址`}
                  size="small"
                  value={wh.url}
                  onChange={(e) => {
                    const next = [...fWebhooks]
                    next[idx] = { ...wh, url: e.target.value }
                    setFWebhooks(next)
                  }}
                  placeholder="https://hooks.company.com/corpdock"
                  className="font-mono sm:col-span-5"
                />
                <Input
                  id={`auto-wh-secret-${idx}`}
                  name={`webhook_secret_${idx}`}
                  aria-label={`Webhook #${idx + 1} 签名密钥`}
                  size="small"
                  value={wh.secret || ''}
                  onChange={(e) => {
                    const next = [...fWebhooks]
                    next[idx] = { ...wh, secret: e.target.value }
                    setFWebhooks(next)
                  }}
                  placeholder="签名 Secret (可选)"
                  className="font-mono sm:col-span-3"
                />
                <div className="flex justify-end sm:col-span-1">
                  <Button
                    size="small"
                    type="text"
                    danger
                    aria-label={`删除 Webhook #${idx + 1}`}
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => setFWebhooks((prev) => prev.filter((_, i) => i !== idx))}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      {/* RUN HISTORY DRAWER */}
      <Drawer
        open={!!runsTarget}
        onClose={() => setRunsTarget(null)}
        size="large"
        destroyOnHidden
        title={
          runsTarget ? (
            <div>
              <div className="text-[15px] font-semibold text-[#1F2329]">运行日志 · {runsTarget.name}</div>
              <div className="text-xs font-normal text-[#8F959E]">
                Cron: {runsTarget.cron_expr} · 每次触发全链路可溯源
              </div>
            </div>
          ) : null
        }
        extra={
          runs.length > 0 ? (
            <Button size="small" icon={<Download className="h-3.5 w-3.5" />} onClick={exportRunsCSV}>
              导出 CSV
            </Button>
          ) : null
        }
        styles={{ body: { padding: 0 } }}
      >
        {!loadingRuns && runs.length > 0 && (() => {
          const health = summarizeAutomationRuns(runs)
          return (
            <div className="grid grid-cols-2 gap-4 border-b border-[#EAECEF] bg-[#F8F9FB] px-6 py-4 sm:grid-cols-4">
              <Statistic
                title="累计运行"
                value={health.total}
                suffix="次"
                styles={{ content: { fontSize: 18, fontWeight: 600 } }}
              />
              <Statistic
                title="执行成功率"
                value={health.successRatePct}
                suffix="%"
                styles={{
                  content: {
                    fontSize: 18,
                    fontWeight: 600,
                    color: health.successRatePct >= 90 ? '#0D9468' : '#D97706',
                  },
                }}
              />
              <Statistic
                title="平均 / P95 耗时"
                value={`${formatMs(health.avgDurationMs)} / ${formatMs(health.p95DurationMs)}`}
                styles={{ content: { fontSize: 14, fontWeight: 600, lineHeight: '28px' } }}
              />
              <Statistic
                title="办公群送达"
                value={health.webhookDeliveredCount}
                suffix="次"
                styles={{ content: { fontSize: 18, fontWeight: 600, color: '#2563EB' } }}
              />
            </div>
          )
        })()}

        <div className="p-5">
          {loadingRuns ? (
            <div className="flex justify-center py-12">
              <Spin />
            </div>
          ) : runs.length === 0 ? (
            <Empty description="暂无历史运行记录，点击任务上的「试跑」即可产生第一条执行流水。" />
          ) : (
            <div className="divide-y divide-[#F0F2F5] rounded-lg border border-[#EAECEF] bg-white">
              {runs.map((r) => (
                <div key={r.id} className="space-y-2 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Space size={6} wrap>
                      <Tag
                        variant="filled"
                        color={
                          r.status === 'success'
                            ? 'success'
                            : r.status === 'failed'
                              ? 'error'
                              : 'gold'
                        }
                        className="m-0 text-[11px]"
                      >
                        {statusLabelCN(r.status)}
                      </Tag>
                      <Tag variant="filled" className="m-0 text-[11px]">
                        {r.trigger_type === 'manual' ? '手动试跑' : r.trigger_type === 'cron' ? '定时触发' : r.trigger_type}
                      </Tag>
                      <span className="font-mono text-[11px] text-[#8F959E]">{formatMs(r.duration_ms)}</span>
                      <Tag variant="filled" color="geekblue" className="m-0 text-[11px]">
                        群推送：{r.webhook_status === 'sent' ? '已送达' : r.webhook_status === 'skipped' ? '未配群' : r.webhook_status || '无'}
                      </Tag>
                    </Space>
                    <Space size={8} className="text-[11px] text-[#8F959E]">
                      <span>{new Date(r.created_at).toLocaleString()}</span>
                      {r.result_summary && (
                        <Button
                          size="small"
                          type="text"
                          icon={<Copy className="h-3 w-3" />}
                          onClick={async () => {
                            const ok = await copyTextReliable(r.result_summary)
                            notify(ok ? '已复制本次自动汇报正文' : '复制失败，请手动选中复制')
                          }}
                        >
                          复制汇报
                        </Button>
                      )}
                      {r.session_id && (
                        <Button
                          size="small"
                          type="link"
                          className="px-0"
                          onClick={() => {
                            setRunsTarget(null)
                            onJumpToSessionTrace(r.session_id)
                          }}
                        >
                          <span className="inline-flex items-center gap-1">
                            查看追踪 <ExternalLink className="h-3 w-3" />
                          </span>
                        </Button>
                      )}
                    </Space>
                  </div>
                  {r.result_summary && (
                    <div className="rounded-md bg-[#F8F9FB] p-3 text-xs leading-relaxed text-[#1F2329] whitespace-pre-wrap">
                      {r.result_summary}
                    </div>
                  )}
                  {r.error_msg && (
                    <Alert type="error" showIcon title={<span className="font-mono text-xs">{r.error_msg}</span>} />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </Drawer>
    </div>
  )
}
