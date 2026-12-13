import { useEffect, useRef, useState } from 'react'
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
  const wrapRef = useRef<HTMLDivElement>(null)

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
    if (!open) return
    loadNotifications()
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    window.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      window.removeEventListener('keydown', onEsc)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="消息通知"
        title="消息通知（待审批、定时任务与资料更新）"
        className={`relative inline-flex h-7 w-7 items-center justify-center rounded-lg transition ${
          open ? 'bg-black/[0.06] text-[#18181B]' : 'text-[#52525B] hover:bg-black/[0.045] hover:text-[#18181B]'
        }`}
      >
        <Bell className="h-3.5 w-3.5" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-amber-600 px-1 text-[9px] font-semibold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-9 z-50 w-80 overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-xl sm:w-96">
          <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-[#18181B]">通知中心</span>
              {unread > 0 && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
                  {unread} 条待处理
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={loadNotifications}
              aria-label="刷新通知"
              className="rounded-lg p-1 text-[#8E95A2] transition hover:bg-black/[0.04] hover:text-[#18181B]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex items-center gap-1 border-b border-black/[0.05] bg-[#FAFAFB] px-3 py-1.5 text-[11px]">
            {[
              { id: 'all' as const, label: `全部 (${items.length})` },
              {
                id: 'action' as const,
                label: `待处理 (${items.filter((x) => x.level === 'warning' || x.level === 'error').length})`,
              },
              {
                id: 'feed' as const,
                label: `动态 (${items.filter((x) => x.level !== 'warning' && x.level !== 'error').length})`,
              },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  tab === t.id ? 'bg-white text-[#0B7A56] shadow-2xs' : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="max-h-[360px] divide-y divide-black/[0.05] overflow-y-auto">
            {(() => {
              const shown = items.filter((n) => {
                if (tab === 'action') return n.level === 'warning' || n.level === 'error'
                if (tab === 'feed') return n.level !== 'warning' && n.level !== 'error'
                return true
              })
              if (shown.length === 0) {
                return (
                  <div className="px-4 py-10 text-center text-xs text-[#8E95A2]">
                    {tab === 'action' ? '当前没有待处理的告警或审批，运转健康' : '暂无新消息，一切运转正常'}
                  </div>
                )
              }
              return shown.map((n) => {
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
                        : 'bg-[#F4F5F7] text-[#52525B]'
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      onNavigate(n.target_nav, n.target_id)
                    }}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-[#F8F9FA]"
                  >
                    <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${tone}`}>
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-[#18181B]">{n.title}</span>
                        <span className="shrink-0 text-[10.5px] text-[#A1A1AA]">
                          {relativeTime(n.created_at)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-[#71717A]">
                        {n.summary}
                      </p>
                    </div>
                  </button>
                )
              })
            })()}
          </div>
        </div>
      )}
    </div>
  )
}
