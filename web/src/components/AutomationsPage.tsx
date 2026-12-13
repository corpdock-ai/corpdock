import { useEffect, useState } from 'react'
import {
  CheckCircle2,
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
  X,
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
import { BrandIcon, Pagination, SearchableSelect, Switch, detectChannelBrand, usePagination } from './ui'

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
    await apiJSON(`/api/v1/automations/${a.id}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: !a.enabled }),
    })
    notify(a.enabled ? '定时任务已暂停' : '定时任务已恢复运行')
    loadAll()
  }

  async function removeAutomation(a: AutomationItem) {
    if (!confirm(`确认删除自动化任务「${a.name}」？`)) return
    await apiJSON(`/api/v1/automations/${a.id}`, { method: 'DELETE' })
    notify('定时任务已删除')
    loadAll()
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
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#18181B]">定时任务</h1>
          <p className="mt-0.5 text-xs text-[#71717A]">
            按计划自动生成报表或巡检汇总，并推送到飞书、钉钉或企业微信群。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          {canManageAuto && (
            <button
              onClick={openCreate}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
            >
              <Plus className="h-4 w-4" />
              新建定时任务
            </button>
          )}
        </div>
      </div>

      {schedHealth && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
            schedHealth.scheduler_status === 'healthy'
              ? 'border-[#C5E6D8] bg-[#F6FBF9] text-[#0B7A56]'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <span
                className={`h-2 w-2 rounded-full ${
                  schedHealth.scheduler_status === 'healthy' ? 'bg-[#0D9468]' : 'bg-amber-500'
                }`}
              />
              {schedHealth.scheduler_status === 'healthy' ? '后台调度引擎运行正常' : '调度引擎发现异常任务'}
            </span>
            <span className="text-[11px] opacity-85">
              调度中 {schedHealth.enabled_tasks} 项 · 近 7 天执行 {schedHealth.runs_7d} 次 · 成功率{' '}
              <strong>{schedHealth.success_rate_7d_pct.toFixed(1)}%</strong>
              {schedHealth.avg_duration_ms_7d > 0 ? ` · 均耗 ${formatMs(schedHealth.avg_duration_ms_7d)}` : ''}
            </span>
          </div>
          {schedHealth.failed_tasks > 0 && (
            <button
              type="button"
              onClick={() => setAutoStatusFilter('failed')}
              className="rounded-md bg-white px-2.5 py-0.5 text-[11px] font-medium text-amber-800 shadow-2xs hover:bg-amber-100"
            >
              查看 {schedHealth.failed_tasks} 项异常任务 →
            </button>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {items.length > 0 && (
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.07] bg-white px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all' as const, label: `全部 (${items.length})` },
                { id: 'enabled' as const, label: `调度中 (${items.filter((x) => x.enabled).length})` },
                { id: 'paused' as const, label: `已暂停 (${items.filter((x) => !x.enabled).length})` },
                { id: 'failed' as const, label: `最近异常 (${items.filter((x) => x.last_status === 'failed').length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAutoStatusFilter(t.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    autoStatusFilter === t.id
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : 'text-[#52525B] hover:bg-[#F4F5F7]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
              <input
                id="auto-list-search"
                name="auto_list_search"
                aria-label="搜索定时任务"
                value={autoSearch}
                onChange={(e) => setAutoSearch(e.target.value)}
                placeholder="搜索任务名或指令..."
                className="h-8 w-52 rounded-lg border border-black/[0.09] bg-[#FAFAFB] pl-8 pr-2.5 text-xs text-[#18181B] outline-none focus:border-[#0D9468] focus:bg-white"
              />
            </div>
          </div>
        )}
        {autosPager.items.map((a) => (
          <div
            key={a.id}
            className="flex flex-col justify-between space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-5"
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-[#1D2129]">{a.name}</h3>
                    <span className="rounded bg-[#EEF7F3] px-2 py-0.5 font-mono text-[10px] font-medium text-[#0B7A56]">
                      {a.cron_expr} · {describeCronCN(a.cron_expr)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        a.last_status === 'success'
                          ? 'bg-emerald-50 text-emerald-700'
                          : a.last_status === 'awaiting_approval'
                            ? 'bg-amber-50 text-amber-800'
                            : a.last_status === 'failed' || a.last_status === 'timeout'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      最近：{statusLabelCN(a.last_status)}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-[#86909C]">
                    执行智能体：<span className="font-medium text-[#1D2129]">{agentName(a.agent_id)}</span> · 已运行{' '}
                    {a.run_count ?? 0} 次 · Webhook {(a.webhook_targets || []).length} 个
                  </div>
                  {a.enabled && (() => {
                    const nextRuns = parseCronPreview(a.cron_expr, 2)
                    if (!nextRuns.valid || nextRuns.nextRuns.length === 0) return null
                    return (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#0B7A56]">
                        <Clock className="h-3 w-3 shrink-0 text-[#0D9468]" />
                        <span>下次触发：</span>
                        {nextRuns.nextRuns.map((ts, idx) => (
                          <span key={idx} className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px]">
                            {ts}
                          </span>
                        ))}
                      </div>
                    )
                  })()}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={`text-[11px] font-medium ${a.enabled ? 'text-[#0B7A56]' : 'text-[#8E95A2]'}`}>
                    {a.enabled ? '调度中' : '已暂停'}
                  </span>
                  <Switch
                    size="sm"
                    checked={a.enabled}
                    onChange={() => toggleEnable(a)}
                    ariaLabel={`切换定时任务 ${a.name} 启用状态`}
                  />
                </div>
              </div>

              <div className="rounded-lg bg-[#F7F8FA] p-3 text-xs leading-relaxed text-[#4E5969] line-clamp-3">
                {a.prompt}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                {(a.push_channels || []).map((c) => (
                  <span
                    key={c}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[#4E5969]"
                  >
                    <BrandIcon brand={detectChannelBrand(c)} size={12} />
                    {channelLabelCN(c)}
                  </span>
                ))}
                {(a.webhook_targets || []).map((w, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-indigo-700"
                  >
                    <Webhook className="h-2.5 w-2.5" />
                    {w.name || w.url}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F3F5] pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {canManageAuto && (
                  <button
                    onClick={() => runNow(a)}
                    disabled={runningId === a.id}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    <Play className="h-3 w-3" />
                    {runningId === a.id ? '执行中...' : '立即试跑'}
                  </button>
                )}
                <button
                  onClick={() => openRuns(a)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 text-[11px] font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                >
                  <History className="h-3 w-3" />
                  运行日志 ({a.run_count ?? 0})
                </button>
                {canManageAuto && (a.webhook_targets || []).length > 0 && (
                  <button
                    onClick={() => testWebhook(a)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/50 px-2.5 py-1.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    <Send className="h-3 w-3" />
                    测 Webhook
                  </button>
                )}
              </div>
              {canManageAuto && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openClone(a)}
                    title="一键克隆此定时任务配置给其他部门使用"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 text-[11px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <Copy className="h-3 w-3" />
                    克隆
                  </button>
                  <button
                    onClick={() => openEdit(a)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1.5 text-[11px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <Pencil className="h-3 w-3" />
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAutomation(a)}
                    aria-label={`删除定时任务 ${a.name}`}
                    title="删除该定时任务"
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1.5 text-[11px] text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        {autosPager.total > autosPager.pageSize && (
          <div className="col-span-full overflow-hidden rounded-xl border border-black/[0.07] bg-white">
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
        {items.length === 0 && (
          <div className="col-span-2 space-y-4 rounded-2xl border border-dashed border-black/[0.12] bg-[#FAFAFB] p-6">
            <div className="text-center">
              <div className="text-sm font-semibold text-[#18181B]">还没有定时任务？选一个常用办公模板 1 键创建</div>
              <p className="mt-1 text-xs text-[#71717A]">
                无需手写规则，选好模板即可自动按时生成日报、周报或巡检清单并推送到飞书、钉钉、企业微信群。
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {OFFICE_AUTO_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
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
                  className="flex flex-col items-start justify-between gap-2 rounded-xl border border-black/[0.08] bg-white p-4 text-left transition hover:border-[#0D9468]/50 hover:shadow-xs"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#18181B]">{tpl.label}</span>
                    <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                      {describeCronCN(tpl.cron)}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-[11.5px] leading-relaxed text-[#71717A]">{tpl.prompt}</p>
                  <span className="text-[11px] font-medium text-[#0B7A56]">使用此模板创建 →</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* CREATE / EDIT MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <h2 className="text-sm font-semibold text-[#1D2129]">
                {editingId ? '编辑自动化定时任务' : '新建自动化定时任务'}
              </h2>
              <button type="button" aria-label="关闭定时任务弹窗" onClick={() => setModalOpen(false)} className="text-[#86909C] hover:text-[#1D2129]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-6 text-xs">
              {!editingId && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-black/[0.06] bg-[#F8F9FA] px-3 py-2">
                  <span className="text-[11px] font-medium text-[#71717A]">一键套用场景模板：</span>
                  {OFFICE_AUTO_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => {
                        setFName(tpl.name)
                        setFPreset(tpl.preset)
                        setFCron(tpl.cron)
                        setFPrompt(tpl.prompt)
                      }}
                      className="rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] font-medium text-[#27272A] transition hover:border-[#0D9468]/50 hover:text-[#0B7A56]"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="auto-task-name" className="mb-1 block font-medium text-[#4E5969]">任务名称 *</label>
                  <input
                    id="auto-task-name"
                    name="task_name"
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    placeholder="如：每日销售经营早报推送"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                  />
                </div>
                <div>
                  <label htmlFor="auto-task-agent" className="mb-1 block font-medium text-[#4E5969]">执行智能体</label>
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
                <label htmlFor="auto-task-cron" className="mb-1.5 block font-medium text-[#4E5969]">可视化定时周期</label>
                <div className="flex flex-wrap gap-1.5">
                  {CRON_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setFPreset(p.id)
                        if (p.cron) setFCron(p.cron)
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                        fPreset === p.id
                          ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                          : 'border-[#E5E7EB] text-[#4E5969]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <input
                  id="auto-task-cron"
                  name="cron_expr"
                  value={fCron}
                  onChange={(e) => {
                    setFCron(e.target.value)
                    setFPreset('custom')
                  }}
                  placeholder="0 9 * * *"
                  className="mt-2 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                />
                {(() => {
                  const preview = parseCronPreview(fCron, 5)
                  return preview.valid ? (
                    <div className="mt-2 rounded-lg border border-[#C5E6D8]/70 bg-[#F6FBF9] px-3 py-2 text-[11px]">
                      <div className="font-medium text-[#0B7A56]">语义解析：{preview.summary}</div>
                      {preview.nextRuns.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[10px] text-[#4E5969]">
                          <span className="text-[#86909C]">未来 5 次：</span>
                          {preview.nextRuns.map((ts) => (
                            <span key={ts} className="rounded bg-white px-1.5 py-0.5 border border-[#EAECEF]">
                              {ts}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
                      Cron 格式错误：{preview.error}
                    </div>
                  )
                })()}
              </div>

              <div>
                <label htmlFor="auto-task-prompt" className="mb-1 block font-medium text-[#4E5969]">自动触发指令 (Prompt) *</label>
                <textarea
                  id="auto-task-prompt"
                  name="task_prompt"
                  value={fPrompt}
                  onChange={(e) => setFPrompt(e.target.value)}
                  rows={3}
                  placeholder="例如：请检索昨日经营数据并生成 Markdown 摘要，重点标出异常项。"
                  className="w-full rounded-lg border border-[#E5E7EB] p-3"
                />
              </div>

              <div>
                <div className="mb-1.5 block font-medium text-[#4E5969]">推送渠道</div>
                <div className="flex flex-wrap gap-2">
                  {['web', 'feishu', 'dingtalk', 'wecom'].map((ch) => {
                    const active = fChannels.includes(ch)
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() =>
                          setFChannels((prev) =>
                            prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch],
                          )
                        }
                        className={`rounded-lg border px-3 py-1 text-[11px] ${
                          active
                            ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                            : 'border-[#E5E7EB] text-[#4E5969]'
                        }`}
                      >
                        {ch}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Signed Webhook Targets */}
              <div className="space-y-2 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-[#1D2129]">事件回调 Webhook（HMAC-SHA256 签名）</div>
                    <div className="text-[11px] text-[#86909C]">
                      任务完成/失败后向业务系统发送带 <code>X-Webhook-Signature: sha256=...</code> 验签头的 JSON 通知。
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={addWebhookRow}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#0D9468] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56]"
                  >
                    <Plus className="h-3 w-3" />
                    添加目标
                  </button>
                </div>
                {fWebhooks.map((wh, idx) => (
                  <div key={idx} className="grid gap-2 rounded-lg border border-[#E5E7EB] bg-white p-3 sm:grid-cols-12">
                    <input
                      id={`auto-wh-name-${idx}`}
                      name={`webhook_name_${idx}`}
                      aria-label={`Webhook #${idx + 1} 名称`}
                      value={wh.name}
                      onChange={(e) => {
                        const next = [...fWebhooks]
                        next[idx] = { ...wh, name: e.target.value }
                        setFWebhooks(next)
                      }}
                      placeholder="名称"
                      className="h-8 rounded border border-[#E5E7EB] px-2 sm:col-span-3"
                    />
                    <input
                      id={`auto-wh-url-${idx}`}
                      name={`webhook_url_${idx}`}
                      aria-label={`Webhook #${idx + 1} 地址`}
                      value={wh.url}
                      onChange={(e) => {
                        const next = [...fWebhooks]
                        next[idx] = { ...wh, url: e.target.value }
                        setFWebhooks(next)
                      }}
                      placeholder="https://hooks.company.com/corpdock"
                      className="h-8 rounded border border-[#E5E7EB] px-2 font-mono sm:col-span-5"
                    />
                    <input
                      id={`auto-wh-secret-${idx}`}
                      name={`webhook_secret_${idx}`}
                      aria-label={`Webhook #${idx + 1} 签名密钥`}
                      value={wh.secret || ''}
                      onChange={(e) => {
                        const next = [...fWebhooks]
                        next[idx] = { ...wh, secret: e.target.value }
                        setFWebhooks(next)
                      }}
                      placeholder="签名 Secret (可选)"
                      className="h-8 rounded border border-[#E5E7EB] px-2 font-mono sm:col-span-3"
                    />
                    <button
                      type="button"
                      aria-label={`删除 Webhook #${idx + 1}`}
                      onClick={() => setFWebhooks((prev) => prev.filter((_, i) => i !== idx))}
                      className="flex h-8 items-center justify-center rounded border border-rose-200 text-rose-600 hover:bg-rose-50 sm:col-span-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-6 py-3.5">
              <button onClick={() => setModalOpen(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                取消
              </button>
              <button
                onClick={saveAutomation}
                className="rounded-lg bg-[#0D9468] px-5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                保存自动化任务
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RUN HISTORY DRAWER */}
      {runsTarget && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/35">
          <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold text-[#1D2129]">运行日志 · {runsTarget.name}</h2>
                <p className="text-[11px] text-[#86909C]">Cron: {runsTarget.cron_expr} · 每次触发全链路可溯源</p>
              </div>
              <div className="flex items-center gap-2">
                {runs.length > 0 && (
                  <button
                    type="button"
                    onClick={exportRunsCSV}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                  >
                    <Download className="h-3 w-3" />
                    导出 CSV
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRunsTarget(null)}
                  aria-label="关闭运行日志抽屉"
                  className="text-[#86909C] hover:text-[#1D2129]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {!loadingRuns && runs.length > 0 && (() => {
              const health = summarizeAutomationRuns(runs)
              return (
                <div className="grid grid-cols-4 gap-2 border-b border-[#F2F3F5] bg-[#FAFAFB] px-5 py-3 text-xs">
                  <div className="rounded-lg border border-black/[0.05] bg-white px-2.5 py-2">
                    <div className="text-[10px] text-[#86909C]">累计运行</div>
                    <div className="mt-0.5 font-semibold text-[#1D2129]">{health.total} 次</div>
                  </div>
                  <div className="rounded-lg border border-black/[0.05] bg-white px-2.5 py-2">
                    <div className="text-[10px] text-[#86909C]">执行成功率</div>
                    <div className={`mt-0.5 font-semibold ${health.successRatePct >= 90 ? 'text-[#0B7A56]' : 'text-amber-600'}`}>
                      {health.successRatePct}% ({health.successCount}/{health.total})
                    </div>
                  </div>
                  <div className="rounded-lg border border-black/[0.05] bg-white px-2.5 py-2">
                    <div className="text-[10px] text-[#86909C]">平均 / P95 耗时</div>
                    <div className="mt-0.5 font-semibold text-[#1D2129]">
                      {formatMs(health.avgDurationMs)} / {formatMs(health.p95DurationMs)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-black/[0.05] bg-white px-2.5 py-2">
                    <div className="text-[10px] text-[#86909C]">办公群送达</div>
                    <div className="mt-0.5 font-semibold text-indigo-700">{health.webhookDeliveredCount} 次</div>
                  </div>
                </div>
              )
            })()}
            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {loadingRuns && <div className="text-center text-xs text-[#86909C]">加载中...</div>}
              {!loadingRuns && runs.length === 0 && (
                <div className="rounded-xl border border-dashed border-[#E5E7EB] py-12 text-center text-xs text-[#86909C]">
                  暂无历史运行记录，点击任务卡片上的「立即试跑」即可产生第一条执行流水。
                </div>
              )}
              {runs.map((r) => (
                <div key={r.id} className="space-y-2 rounded-xl border border-[#E5E7EB] p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          r.status === 'success'
                            ? 'bg-emerald-50 text-emerald-700'
                            : r.status === 'failed'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {statusLabelCN(r.status)}
                      </span>
                      <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] text-[#4E5969]">
                        {r.trigger_type === 'manual' ? '手动试跑' : r.trigger_type === 'cron' ? '定时触发' : r.trigger_type}
                      </span>
                      <span className="text-[11px] text-[#86909C]">{formatMs(r.duration_ms)}</span>
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">
                        群推送：{r.webhook_status === 'sent' ? '已送达' : r.webhook_status === 'skipped' ? '未配群' : r.webhook_status || '无'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#86909C]">
                      <span>{new Date(r.created_at).toLocaleString()}</span>
                      {r.result_summary && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(r.result_summary)
                            notify('已复制本次自动汇报正文')
                          }}
                          className="inline-flex items-center gap-1 text-[#4E5969] hover:text-[#0B7A56]"
                        >
                          <Copy className="h-3 w-3" />
                          复制汇报
                        </button>
                      )}
                      {r.session_id && (
                        <button
                          type="button"
                          onClick={() => {
                            setRunsTarget(null)
                            onJumpToSessionTrace(r.session_id)
                          }}
                          className="inline-flex items-center gap-1 font-medium text-[#0B7A56] hover:underline"
                        >
                          查看追踪 <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  {r.result_summary && (
                    <div className="rounded-lg bg-[#F7F8FA] p-2.5 text-[11px] leading-relaxed text-[#1D2129]">
                      {r.result_summary}
                    </div>
                  )}
                  {r.error_msg && (
                    <div className="rounded-lg bg-rose-50 p-2.5 font-mono text-[11px] text-rose-700">{r.error_msg}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
