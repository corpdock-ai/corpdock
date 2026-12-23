import { useCallback, useEffect, useRef, useState } from 'react'
import { notification, Badge, Button, Empty, Popover, Progress, Segmented, Tag, Tooltip } from 'antd'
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
import { useI18n } from '../i18n/I18nProvider'
import { trackNotifications, type NotificationTracker } from '../lib/notificationTracker'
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
  document?: { id?: string; library: string; filename: string; chunks: number }
  jobType?: string
}

interface AsyncJobItem {
  result?: { entities_count?: number; relations_count?: number }
  libraryName?: string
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
  onNavigate: (targetNav: string, targetId?: string, jobType?: string, documentId?: string) => void
  feed: ReturnType<typeof useWorkspaceNotifications>
}

type Translate = ReturnType<typeof useI18n>['t']

function localizeDocument(n: WorkspaceNotification, t: Translate) {
  if (!n.document) return n
  const { library, filename, chunks } = n.document
  const failed = n.level === 'error'
  const warning = n.level === 'warning'
  const label = t(failed ? 'notice.docError' : warning ? 'notice.docWarning' : 'notice.docDone')
  return {
    ...n, title: label + ' · ' + library,
    summary: t(failed ? 'notice.error' : warning ? 'notice.warning' : 'notice.done', { count: chunks, file: filename }),
  }
}

function jobSummary(job: AsyncJobItem, t: Translate) {
  const entities = job.result?.entities_count
  const relations = job.result?.relations_count
  if (job.status === 'completed' && typeof entities === 'number' && typeof relations === 'number') {
    return t('notice.graphResult', { entities, relations })
  }
  if (job.status === 'completed' && (!job.message || job.message === '后台任务已完成')) {
    return t('notice.ready')
  }
  return job.message || job.stage || t('kb.working')
}

function relativeTime(iso: string, locale: string, t: Translate): string {
  const ts = new Date(iso).getTime()
  if (!ts || Number.isNaN(ts)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return t('notice.now')
  const fmt = new Intl.RelativeTimeFormat(locale, { style: 'short' })
  if (diffSec < 3600) return fmt.format(-Math.floor(diffSec / 60), 'minute')
  if (diffSec < 86400) return fmt.format(-Math.floor(diffSec / 3600), 'hour')
  return fmt.format(-Math.floor(diffSec / 86400), 'day')
}

function formatJobTypeLabel(jobType: string, t: Translate): { label: string; nav: string } {
  switch (jobType) {
    case 'graph_extract':
    case 'graph_build':
      return { label: t('notice.graph'), nav: 'knowledge' }
    case 'wiki_generate':
      return { label: t('notice.wiki'), nav: 'wiki' }
    case 'kb_reindex':
      return { label: t('notice.index'), nav: 'knowledge' }
    case 'benchmark_batch':
      return { label: t('notice.benchmark'), nav: 'benchmarks' }
    default:
      return { label: jobType || t('notice.jobs'), nav: 'knowledge' }
  }
}

export function useWorkspaceNotifications(userId: string | undefined, refreshSignal: number, libraries: { id: string; name: string }[]) {
  const { t } = useI18n()
  const [alerts, holder] = notification.useNotification({ top: 76 })
  const panelOpen = useRef(false)
  const showPanel = useCallback(() => {
    // The task toast would cover the popover's refresh button and tabs.
    panelOpen.current = true
    alerts.destroy()
    return () => { panelOpen.current = false }
  }, [alerts])
  const libraryRef = useRef(libraries)
  libraryRef.current = libraries
  const snapshot = useRef<{ feed?: { unread_count: number; items: WorkspaceNotification[] }; jobs?: AsyncJobItem[] }>({})
  const visible = useRef(new Set<string>())
  const [stale, setStale] = useState<'notice.staleFeed' | 'notice.staleJobs' | 'notice.staleBoth' | null>(null)
  const [loading, setLoading] = useState(false)
  const [approvals, setApprovals] = useState(0)
  const [items, setItems] = useState<WorkspaceNotification[]>([])
  const [jobs, setJobs] = useState<AsyncJobItem[]>([])
  const [uploadErrors, setUploadErrors] = useState<WorkspaceNotification[]>([])
  const [failedUploads, setFailedUploads] = useState(0)
  useEffect(() => {
    setUploadErrors([])
    setFailedUploads(0)
    setItems([])
    setJobs([])
    setApprovals(0)
    setUnseen(0)
    tracker.current = null
    snapshot.current = {}
    visible.current.clear()
    setStale(null)
    if (!userId) return
    function handleFailure(event: Event) {
      const item = (event as CustomEvent<WorkspaceNotification>).detail
      setFailedUploads(n => n + 1)
      setUploadErrors(previous => [item, ...previous].slice(0, 20))
      if (!panelOpen.current) alerts.error({ title: <span data-i18n-ignore="true">{item.title}</span>, description: item.summary })
    }
    window.addEventListener('corpdock:upload-error', handleFailure)
    return () => window.removeEventListener('corpdock:upload-error', handleFailure)
  }, [userId])
  const [unseen, setUnseen] = useState(0)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    const reload = () => refresh(value => value + 1)
    window.addEventListener('corpdock:job-updated', reload)
    return () => window.removeEventListener('corpdock:job-updated', reload)
  }, [])
  const tracker = useRef<NotificationTracker | null>(null)

  function markRead() {
    setFailedUploads(0)
    if (!tracker.current) return
    for (const id of visible.current) tracker.current.unread.delete(id)
    setUnseen(0)
    persist(tracker.current)
  }

  useEffect(() => {
    if (!userId) return
    let stopped = false
    let timer: number
    let active: AbortController | undefined
    async function poll() {
      if (stopped || !userId) return
      setLoading(true)
      let delay = 15000
      const controller = new AbortController()
      active = controller
      const timeout = window.setTimeout(() => controller.abort(), 10000)
      try {
        const [messages, tasks] = await Promise.allSettled([
          apiJSON<{ unread_count: number; items: WorkspaceNotification[] }>('/api/v1/notifications', { signal: controller.signal }),
          apiJSON<{ items: AsyncJobItem[] }>('/api/v1/jobs?summary=1', { signal: controller.signal }),
        ])
        if (stopped) return
        const feedOK = messages.status === 'fulfilled'
        const jobsOK = tasks.status === 'fulfilled'
        if (feedOK) snapshot.current.feed = messages.value
        if (jobsOK) snapshot.current.jobs = tasks.value.items || []
        setStale(feedOK ? (jobsOK ? null : 'notice.staleJobs') : (jobsOK ? 'notice.staleFeed' : 'notice.staleBoth'))
        if (!feedOK && !jobsOK) return
        const feed = snapshot.current.feed
        const list = (snapshot.current.jobs || []).map(job => ({
          ...job,
          libraryName: ['graph_extract', 'graph_build', 'kb_reindex'].includes(job.job_type)
            ? libraryRef.current.find(kb => kb.id === job.resource_id)?.name : undefined,
        }))
        if (list.some(j => ['queued','running'].includes(j.status))) delay = 4000
        const results = list.filter(j => ['completed','failed'].includes(j.status)).map(job => {
          const meta = formatJobTypeLabel(job.job_type, t)
          const failed = job.status === 'failed'
          return {
            id: 'job-' + job.id, kind: 'job', level: failed ? 'error' : 'success',
            title: t(failed ? 'notice.failed' : 'notice.complete', { task: meta.label }) +
              (job.libraryName ? ' · ' + job.libraryName : ''),
            summary: failed ? t('notice.details') : jobSummary(job, t),
            created_at: job.finished_at || job.updated_at, target_nav: meta.nav, target_id: job.resource_id, jobType: job.job_type,
          }
        })
        const merged = [...(feed?.items || []).map(n => localizeDocument(n, t)), ...results]
        const events = merged.filter(i => ['job','document','automation'].includes(i.kind) &&
          (['success','error'].includes(i.level) || (i.kind === 'document' && i.level === 'warning')))
        if (tracker.current?.user !== userId) tracker.current = restoreTracker(userId)
        const state = tracker.current
        const tracked = trackNotifications(state, events, feedOK, jobsOK)
        const { fresh } = tracked
        visible.current = tracked.visible
        persist(state)
        setUnseen([...state.unread].filter(id => tracked.visible.has(id)).length)
        setItems(merged.sort((a,b) => Number(b.kind === 'approval') - Number(a.kind === 'approval') ||
          Date.parse(b.created_at) - Date.parse(a.created_at)))
        setApprovals(feed?.unread_count || 0)
        setJobs(list)
        if (fresh.length && !panelOpen.current) {
          const failures = fresh.filter(i => i.level === 'error').length
          const warnings = fresh.filter(i => i.level === 'warning').length
          alerts[failures ? 'error' : warnings ? 'warning' : 'success']({
            title: fresh.length === 1 ? <span data-i18n-ignore="true">{fresh[0].title}</span> : t('notice.finished', { done: fresh.length - failures - warnings, warnings, failed: failures }),
            description: fresh.length === 1 ? <span data-i18n-ignore="true">{fresh[0].summary}</span> : t('notice.seeAll'),
            duration: 6,
          })
        }
      } catch {
        if (!stopped) setStale('notice.staleBoth')
      } finally {
        window.clearTimeout(timeout)
        if (!stopped) {
          setLoading(false)
          timer = window.setTimeout(poll, delay)
        }
      }
    }
    void poll()
    return () => { stopped = true; active?.abort(); window.clearTimeout(timer) }
  }, [userId, refreshSignal, revision, t])

  return { holder, showPanel, loading, stale, unread: approvals + unseen + failedUploads, items: [...uploadErrors, ...items], jobs, markRead, reload: () => refresh(n => n + 1) }
}

function restoreTracker(user: string) {
  try {
    const raw = localStorage.getItem('corpdock:task-feed:' + user)
    if (raw) {
      const data = JSON.parse(raw)
      return { user, feedReady: data.feedReady ?? true, jobsReady: data.jobsReady ?? true, seen: new Set<string>(data.seen), unread: new Set<string>(data.unread) }
    }
  } catch {}
  return { user, feedReady: false, jobsReady: false, seen: new Set<string>(), unread: new Set<string>() }
}

function persist(state: NotificationTracker) {
  try {
    localStorage.setItem('corpdock:task-feed:' + state.user, JSON.stringify({
      feedReady: state.feedReady, jobsReady: state.jobsReady,
      seen: [...state.seen], unread: [...state.unread],
    }))
  } catch {}
}

export default function NotificationBell({ onNavigate, feed }: Props) {
  const { t, locale } = useI18n()
  const [open, setOpen] = useState(false)
  const { showPanel, loading, stale, unread, items, jobs, reload, markRead } = feed
  const [tab, setTab] = useState<'all' | 'action' | 'jobs' | 'feed'>('all')
  useEffect(() => {
    if (open) return showPanel()
  }, [open, showPanel])
  useEffect(() => {
    if (open && tab === 'all' && unread > 0) markRead()
  }, [open, tab, unread])

  const runningJobs = jobs.filter((j) => j.status === 'running' || j.status === 'queued')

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
          <span className="text-[13px] font-semibold text-[#1F2329]">{t('notice.title')}</span>
          {runningJobs.length > 0 && (
            <Tag color="processing" variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px]">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              {t('notice.running', { count: runningJobs.length })}
            </Tag>
          )}
          {unread > 0 && (
            <Tag color="warning" variant="filled" className="m-0 text-[10.5px]">
              {t('notice.count', { count: unread })}
            </Tag>
          )}
        </div>
        <Tooltip title={t('notice.refresh')}>
          <Button
            type="text"
            size="small"
            aria-label={t('notice.refresh')}
            icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
            onClick={reload}
          />
        </Tooltip>
      </div>

      {stale && (
        <div role="status" className="bg-amber-50 px-4 py-2 text-xs text-amber-800">{t(stale)}</div>
      )}

      {/* Filter Bar */}
      <div className="border-b border-[#EAECEF] bg-[#FAFAFB] px-3.5 py-2.5">
        <Segmented
          size="small"
          block
          value={tab}
          onChange={(v) => setTab(v as 'all' | 'action' | 'jobs' | 'feed')}
          options={[
            { value: 'all', label: `${t('notice.all')} (${items.length})` },
            { value: 'action', label: `${t('notice.action')} (${actionCount})` },
            { value: 'jobs', label: `${t('notice.jobs')} (${jobs.length})` },
            { value: 'feed', label: `${t('notice.feed')} (${feedCount})` },
          ]}
        />
      </div>

      {/* List */}
      <div className="max-h-[min(55vh,480px)] divide-y divide-[#F2F3F5] overflow-y-auto">
        {tab === 'jobs' ? (
          jobs.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={<span className="text-xs text-[#86909C]">{t(loading ? 'notice.loading' : stale && stale !== 'notice.staleFeed' ? 'notice.unavailable' : 'notice.noJobs')}</span>}
              className="my-8"
            />
          ) : (
            jobs.map((job) => {
              const meta = formatJobTypeLabel(job.job_type, t)
              const isRunning = job.status === 'running' || job.status === 'queued'
              const isFailed = job.status === 'failed'
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onNavigate(meta.nav, job.resource_id, job.job_type)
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
                      <span className="truncate text-xs font-medium text-[#1F2329]">{meta.label}{job.libraryName && <span data-i18n-ignore="true"> · {job.libraryName}</span>}</span>
                      <span className="shrink-0 text-[10.5px] text-[#86909C]">
                        {relativeTime(job.updated_at || job.started_at, locale, t)}
                      </span>
                    </div>
                    <p className="mt-0.5 mb-0 line-clamp-2 text-[11.5px] leading-snug text-[#646A73]">
                      {isFailed ? job.error || job.message || t('notice.jobError') : jobSummary(job, t)}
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
                {t(loading ? 'notice.loading' : stale ? 'notice.unavailable' : tab === 'action' ? 'notice.noAction' : 'notice.noFeed')}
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
                  onNavigate(n.target_nav, n.target_id, n.jobType, n.document?.id)
                }}
                className="flex w-full cursor-pointer items-start gap-3 border-0 bg-white px-4 py-3 text-left transition hover:bg-[#F8F9FB]"
              >
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${tone}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span data-i18n-ignore={n.kind === 'document' || n.kind === 'job' ? "true" : undefined} title={n.title} className="truncate text-xs font-medium text-[#1F2329]">{n.title}</span>
                    <span className="shrink-0 text-[10.5px] text-[#86909C]">{relativeTime(n.created_at, locale, t)}</span>
                  </div>
                  <p data-i18n-ignore={n.kind === 'document' || n.kind === 'job' ? "true" : undefined} title={n.summary} className="mt-0.5 mb-0 line-clamp-2 break-words text-[11.5px] leading-snug text-[#646A73]">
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
        if (next) {
          setTab(runningJobs.length > 0 && unread === 0 ? 'jobs' : 'all')
          reload()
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
          aria-label={t('notice.title')}
          title={t('notice.title')}
          icon={
            runningJobs.length > 0 ? (
              <Activity className="h-3.5 w-3.5 animate-pulse text-[#0D9468]" />
            ) : (
              <Bell className="h-3.5 w-3.5" />
            )
          }
          className={open ? 'bg-[#F2F3F5] text-[#1F2329]' : 'text-[#4E5969]'}
        >
          {runningJobs.length > 0 ? <span className="text-[11px] font-medium text-[#0D9468]">{t('notice.running', { count: runningJobs.length })}</span> : null}
        </Button>
      </Badge>
    </Popover>
  )
}
