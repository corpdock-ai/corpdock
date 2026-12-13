import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react'
import { apiJSON } from '../lib/api'

interface ApprovalRecord {
  id: string
  session_id: string
  agent_id: string
  user_id: string
  requester_name?: string
  department_name?: string
  connector_id: string
  connector_name: string
  tool_name: string
  tool_args: string
  status: 'pending' | 'approved' | 'rejected' | string
  reviewer_id: string
  tool_output: string
  created_at: string
  resolved_at?: string | null
}

interface Props {
  open: boolean
  onClose: () => void
  onUpdatedCount: (pendingCount: number) => void
}

export default function ApprovalsInboxDrawer({ open, onClose, onUpdatedCount }: Props) {
  const [items, setItems] = useState<ApprovalRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [filter, setFilter] = useState<'all' | 'pending'>('pending')
  const [notesById, setNotesById] = useState<Record<string, string>>({})
  const [toast, setToast] = useState('')

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function loadApprovals() {
    setLoading(true)
    try {
      const res = await apiJSON<{ items: ApprovalRecord[]; pending_count?: number }>('/api/v1/approvals')
      const list = res.items || []
      setItems(list)
      const pCnt = typeof res.pending_count === 'number' ? res.pending_count : list.filter((x) => x.status === 'pending').length
      onUpdatedCount(pCnt)
    } catch (e: any) {
      notify(e?.message || '加载审批队列失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) {
      loadApprovals()
    }
  }, [open])

  async function decide(ap: ApprovalRecord, approved: boolean) {
    setBusyId(ap.id)
    try {
      const reviewNote = (notesById[ap.id] || '').trim()
      await apiJSON(`/api/v1/approvals/${ap.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ approved, review_note: reviewNote }),
      })
      notify(approved ? `已批准执行「${ap.tool_name}」，结果已同步通知三端群机器人` : `已拒绝「${ap.tool_name}」，操作已拦截并写入审计日志`)
      setNotesById((prev) => {
        const next = { ...prev }
        delete next[ap.id]
        return next
      })
      await loadApprovals()
    } catch (e: any) {
      notify(e?.message || '审批提交失败（仅部门主管或企业超管可拍板）')
    } finally {
      setBusyId('')
    }
  }

  if (!open) return null

  const pendingItems = items.filter((a) => a.status === 'pending')
  const visible = filter === 'pending' ? pendingItems : items

  function formatArgs(raw: string) {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
      return raw || '{}'
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-[#EAECEF] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#EAECEF] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                <span>待审批操作收件箱</span>
                {pendingItems.length > 0 && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    {pendingItems.length} 待批
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#86909C]">
                来自 Web / 飞书 / 钉钉 / 企微 的高危工具写操作均在此集中审批与留痕
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={loadApprovals}
              className="rounded-lg p-1.5 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
              title="刷新审批列表"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              aria-label="关闭审批抽屉"
              title="关闭"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex items-center justify-between border-b border-[#F2F3F5] bg-[#FAFAFB] px-5 py-2.5">
          <div className="inline-flex rounded-lg border border-[#EAECEF] bg-white p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setFilter('pending')}
              className={`rounded-md px-3 py-1 font-medium transition ${
                filter === 'pending' ? 'bg-[#0D9468] text-white' : 'text-[#4E5969] hover:text-[#1D2129]'
              }`}
            >
              待审批 ({pendingItems.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-md px-3 py-1 font-medium transition ${
                filter === 'all' ? 'bg-[#0D9468] text-white' : 'text-[#4E5969] hover:text-[#1D2129]'
              }`}
            >
              全部记录 ({items.length})
            </button>
          </div>
          {toast && <span className="truncate text-[11px] font-medium text-[#0B7A56]">{toast}</span>}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E5E7EB] py-16 text-center text-xs text-[#86909C]">
              <ShieldCheck className="mb-2 h-8 w-8 text-[#0D9468]/60" />
              <div className="font-medium text-[#1D2129]">
                {filter === 'pending' ? '当前没有待处理的高危审批单' : '暂无高危操作审批记录'}
              </div>
              <p className="mt-1 max-w-xs text-[11px] leading-relaxed">
                当员工在对话或三端 IM 中触发标记为高危的 MCP 写操作时，系统会自动挂起并同步推送卡片到此处及群机器人。
              </p>
            </div>
          ) : (
            visible.map((ap) => {
              const isPending = ap.status === 'pending'
              const isApproved = ap.status === 'approved'
              return (
                <div
                  key={ap.id}
                  className={`space-y-2.5 rounded-xl border p-4 text-xs ${
                    isPending ? 'border-amber-200 bg-amber-50/35' : 'border-[#EAECEF] bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-[#1D2129]">{ap.tool_name}</span>
                        <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] text-[#4E5969]">
                          {ap.connector_name || ap.connector_id || '企业连接器'}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#86909C]">
                        <span>申请人：{ap.requester_name || ap.user_id}</span>
                        <span>·</span>
                        <span>{ap.department_name || '全员'}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Clock className="h-3 w-3" />
                          {new Date(ap.created_at).toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        isPending
                          ? 'bg-amber-100 text-amber-800'
                          : isApproved
                            ? 'bg-[#EEF7F3] text-[#0B7A56]'
                            : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {isPending ? '待审批' : isApproved ? '已批准' : '已拒绝'}
                    </span>
                  </div>

                  <pre className="max-h-32 overflow-auto rounded-lg border border-[#EAECEF] bg-[#FAFAFB] p-2.5 font-mono text-[11px] text-[#1D2129]">
                    {formatArgs(ap.tool_args)}
                  </pre>

                  {isPending ? (
                    <div className="space-y-2 pt-0.5">
                      <input
                        id={`approval-note-${ap.id}`}
                        name={`approval_note_${ap.id}`}
                        aria-label="审批备注"
                        value={notesById[ap.id] || ''}
                        onChange={(e) => setNotesById((prev) => ({ ...prev, [ap.id]: e.target.value }))}
                        placeholder="可选：填写审批备注（同步记入企业审计日志与三端群通知）"
                        className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[11px] text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                      />
                      <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === ap.id}
                        onClick={() => decide(ap, true)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0D9468] py-2 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {busyId === ap.id ? '处理中...' : '批准执行'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ap.id}
                        onClick={() => decide(ap, false)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        拒绝拦截
                      </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#86909C]">
                      <span>审批人：{ap.reviewer_id || '-'}</span>
                      {ap.tool_output && <span className="max-w-[260px] truncate font-mono">{ap.tool_output}</span>}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
