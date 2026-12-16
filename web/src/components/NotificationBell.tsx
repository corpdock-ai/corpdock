import { useEffect, useState } from 'react'
import { Badge, Button, Empty, Popover, Segmented, Tag, Tooltip } from 'antd'
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Database,
  KeyRound,
  RefreshCw,
  ShieldAlert,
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

export default function NotificationBell({ onNavigate, refreshSignal = 0 }: Props) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [unread, setUnread] = useState(0)
  const [items, setItems] = useState<WorkspaceNotification[]>([])
  const [tab, setTab] = useState<'all' | 'action' | 'feed'>('all')

  async function loadNotifications() {
    setLoading(true)
    try {
      const res = await apiJSON<{ unread_count: number; items: WorkspaceNotification[] }>('/api/v1/notifications')
      setUnread(res.unread_count || 0)
      setItems(res.items || [])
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

  const actionCount = items.filter((x) => x.level === 'warning' || x.level === 'error').length
  const feedCount = items.filter((x) => x.level !== 'warning' && x.level !== 'error').length

  const shown = items.filter((n) => {
    if (tab === 'action') return n.level === 'warning' || n.level === 'error'
    if (tab === 'feed') return n.level !== 'warning' && n.level !== 'error'
    return true
  })

  const popoverContent = (
    <div className="w-[410px] overflow-hidden rounded-2xl">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#EAECEF] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-[#1F2329]">通知中心</span>
          {unread > 0 && (
            <Tag color="warning" variant="filled" className="m-0 text-[10.5px]">
              {unread} 条待处理
            </Tag>
          )}
        </div>
        <Tooltip title="刷新通知">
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
      <div className="border-b border-[#EAECEF] bg-[#FAFAFB] px-4 py-3">
        <Segmented
          size="small"
          block
          value={tab}
          onChange={(v) => setTab(v as 'all' | 'action' | 'feed')}
          options={[
            { value: 'all', label: `全部 (${items.length})` },
            { value: 'action', label: `待处理 (${actionCount})` },
            { value: 'feed', label: `动态 (${feedCount})` },
          ]}
        />
      </div>

      {/* Notification List */}
      <div className="max-h-[min(55vh,480px)] divide-y divide-[#F2F3F5] overflow-y-auto">
        {shown.length === 0 ? (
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
      onOpenChange={setOpen}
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
          aria-label="消息通知"
          title="消息通知（待审批、定时任务与资料更新）"
          icon={<Bell className="h-3.5 w-3.5" />}
          className={open ? 'bg-[#F2F3F5] text-[#1F2329]' : 'text-[#4E5969]'}
        />
      </Badge>
    </Popover>
  )
}
