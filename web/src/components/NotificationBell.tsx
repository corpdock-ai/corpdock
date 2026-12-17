import { useEffect, useState } from 'react'
import { Badge, Button, Empty, Popover, Progress, Segmented, Tag, Tooltip } from 'antd'
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Database,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
import { apiJSON } from '../lib/api'

export interface WorkspaceNotification {
  id: string
  kind: 'approval' | 'automation' | 'document' | string
  level: 'warning' | 'success' | 'error' | 'info' | string
  title: string
  summary: string
  created_at: string
  target_nav: 'approvals' | 'automations' | 'knowledge' | string
  target_id: string
}

interface AsyncJobItem {
  id: string
  job_type: string
  resource_id: string
  status: 'queued' | 'running' | 'completed' | 'failed' | string
  progress_pct: number
  stage: string
  message: string
  error?: string
  started_at: string
  finished_at?: string | null
  updated_at: string
}

interface Props {
  onNavigate: (targetNav: string, targetId?: string) => void
  refreshSignal?: number
}

function relativeTime(iso: string): string {
  const ts = new Date(iso).getTime()
  if (!ts || Number.isNaN(ts)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  return `${Math.floor(diffSec / 86400)} 天前`
}

function formatJobTypeLabel(jobType: string): { label: string; nav: string } {
  switch (jobType) {
    case 'graph_build':
      return { label: '知识图谱构建', nav: 'knowledge' }
    case 'wiki_generate':
      return { label: 'Wiki 百科生成', nav: 'wiki' }
    case 'kb_reindex':
      return { label: '知识库向量重建', nav: 'knowledge' }
    case 'benchmark_batch':
      return { label: 'RAG 质量评测集', nav: 'benchmarks' }
    default:
      return { label: jobType || '后台任务', nav: 'knowledge' }
  }
}

export default function NotificationBell({ onNavigate, refreshSignal = 0 }: Props) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [unread, setUnread] = useState(0)
  const [items, setItems] = useState<WorkspaceNotification[]>([])
  const [jobs, setJobs] = useState<AsyncJobItem[]>([])
  const [tab, setTab] = useState<'all' | 'action' | 'jobs' | 'feed'>('all')

  async function loadNotifications() {
    setLoading(true)
    try {
      const [notifRes, jobsRes] = await Promise.all([
        apiJSON<{ unread_count: number; items: WorkspaceNotification[] }>('/api/v1/notifications').catch(() => ({
          unread_count: 0,
          items: [],
        })),
        apiJSON<{ items: AsyncJobItem[] }>('/api/v1/jobs').catch(() => ({ items: [] })),
      ])
      setUnread(notifRes.unread_count || 0)
      setItems(notifRes.items || [])
      setJobs(jobsRes.items || [])
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadNotifications()
  }, [refreshSignal])

  useEffect(() => {
    if (open) {
      loadNotifications()
    }
  }, [open])

  const runningJobs = jobs.filter((j) => j.status === 'running' || j.status === 'queued')

  useEffect(() => {
    if (!open || runningJobs.length === 0) return
    const timer = setInterval(() => {
      void loadNotifications()
    }, 3000)
    return () => clearInterval(timer)
  }, [open, runningJobs.length])

  const actionCount = items.filter((x) => x.level === 'warning' || x.level === 'error').length
  const feedCount = items.filter((x) => x.level !== 'warning' && x.level !== 'error').length

  const shown = items.filter((n) => {
    if (tab === 'action') return n.level === 'warning' || n.level === 'error'
    if (tab === 'feed') return n.level !== 'warning' && n.level !== 'error'
    return true
  })

  const popoverContent = (
    <div className="w-[430px] overflow-hidden rounded-2xl">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#EAECEF] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-[#1F2329]">通知与后台任务</span>
          {runningJobs.length > 0 && (
            <Tag color="processing" variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px]">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              {runningJobs.length} 个运行中
            </Tag>
          )}
          {unread > 0 && (
            <Tag color="warning" variant="filled" className="m-0 text-[10.5px]">
              {unread} 条待处理
            </Tag>
          )}
        </div>
        <Tooltip title="刷新通知与后台任务">
          <Button
            type="text"
            size="small"
            aria-label="刷新通知"
            icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
            onClick={loadNotifications}
          />
        </Tooltip>
      </div>

      {/* Filter Bar */}
      <div className="border-b border-[#EAECEF] bg-[#FAFAFB] px-3.5 py-2.5">
        <Segmented
          size="small"
          block
          value={tab}
          onChange={(v) => setTab(v as 'all' | 'action' | 'jobs' | 'feed')}
          options={[
            { value: 'all', label: `全部 (${items.length})` },
            { value: 'action', label: `待处理 (${actionCount})` },
            { value: 'jobs', label: `后台任务 (${jobs.length})` },
            { value: 'feed', label: `动态 (${feedCount})` },
          ]}
        />
      </div>

      {/* List */}
      <div className="max-h-[min(55vh,480px)] divide-y divide-[#F2F3F5] overflow-y-auto">
        {tab === 'jobs' ? (
          jobs.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={<span className="text-xs text-[#86909C]">暂无后台构建、重建或评测任务记录</span>}
              className="my-8"
            />
          ) : (
            jobs.map((job) => {
              const meta = formatJobTypeLabel(job.job_type)
              const isRunning = job.status === 'running' || job.status === 'queued'
              const isFailed = job.status === 'failed'
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onNavigate(meta.nav, job.resource_id)
                  }}
                  className="flex w-full cursor-pointer items-start gap-3 border-0 bg-white px-4 py-3 text-left transition hover:bg-[#F8F9FB]"
                >
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                      isRunning
                        ? 'bg-[#EEF7F3] text-[#0D9468]'
                        : isFailed
                          ? 'bg-rose-50 text-rose-600'
                          : 'bg-[#F5F6F8] text-[#0D9468]'
                    }`}
                  >
                    {isRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : isFailed ? (
                      <XCircle className="h-3.5 w-3.5" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-[#1F2329]">{meta.label}</span>
                      <span className="shrink-0 text-[10.5px] text-[#86909C]">
                        {relativeTime(job.updated_at || job.started_at)}
                      </span>
                    </div>
                    <p className="mt-0.5 mb-0 line-clamp-2 text-[11.5px] leading-snug text-[#646A73]">
                      {isFailed ? job.error || job.message || '执行失败' : job.message || job.stage || '处理中'}
                    </p>
                    {isRunning && (
                      <div className="mt-1.5">
                        <Progress
                          percent={Math.max(5, Math.min(99, job.progress_pct || 0))}
                          size="small"
                          strokeColor="#0D9468"
                        />
                      </div>
                    )}
                  </div>
                </button>
              )
            })
          )
        ) : shown.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <span className="text-xs text-[#86909C]">
                {tab === 'action' ? '当前没有待处理的告警或审批，运转健康' : '暂无新消息，一切运转正常'}
              </span>
            }
            className="my-8"
          />
        ) : (
          shown.map((n) => {
            const Icon =
              n.kind === 'approval'
                ? ShieldAlert
                : n.kind === 'credential_stale'
                  ? KeyRound
                  : n.kind === 'automation'
                    ? n.level === 'error'
                      ? AlertTriangle
                      : n.level === 'success'
                        ? CheckCircle2
                        : Clock
                    : Database
            const tone =
              n.level === 'warning'
                ? 'bg-amber-50 text-amber-600'
                : n.level === 'error'
                  ? 'bg-rose-50 text-rose-600'
                  : n.level === 'success'
                    ? 'bg-[#EEF7F3] text-[#0D9468]'
                    : 'bg-[#F5F6F8] text-[#4E5969]'
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  setOpen(false)
                  onNavigate(n.target_nav, n.target_id)
                }}
                className="flex w-full cursor-pointer items-start gap-3 border-0 bg-white px-4 py-3 text-left transition hover:bg-[#F8F9FB]"
              >
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${tone}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-[#1F2329]">{n.title}</span>
                    <span className="shrink-0 text-[10.5px] text-[#86909C]">{relativeTime(n.created_at)}</span>
                  </div>
                  <p className="mt-0.5 mb-0 line-clamp-2 text-[11.5px] leading-snug text-[#646A73]">
                    {n.summary}
                  </p>
                </div>
              </button>
            )
          })
        )}
      </div>
    </div>
  )

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next && runningJobs.length > 0 && unread === 0) {
          setTab('jobs')
        }
        setOpen(next)
      }}
      trigger="click"
      placement="bottomRight"
      arrow={false}
      content={popoverContent}
      styles={{ container: { padding: 0, overflow: 'hidden', borderRadius: 8 } }}
    >
      <Badge count={unread} overflowCount={9} size="small" offset={[-2, 2]}>
        <Button
          type="text"
          size="small"
          aria-label="消息通知与后台任务"
          title="消息通知与后台任务（待审批、知识图谱/Wiki 构建与评测进度）"
          icon={
            runningJobs.length > 0 ? (
              <Activity className="h-3.5 w-3.5 animate-pulse text-[#0D9468]" />
            ) : (
              <Bell className="h-3.5 w-3.5" />
            )
          }
          className={open ? 'bg-[#F2F3F5] text-[#1F2329]' : 'text-[#4E5969]'}
        >
          {runningJobs.length > 0 ? <span className="text-[11px] font-medium text-[#0D9468]">后台 {runningJobs.length}</span> : null}
        </Button>
      </Badge>
    </Popover>
  )
}
