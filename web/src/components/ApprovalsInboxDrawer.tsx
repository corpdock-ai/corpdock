import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react'
import { apiJSON, downloadWithAuth } from '../lib/api'
import { formatApprovalIntent } from '../lib/agentRuntime'
import { formatCredits, usdToCredits } from '../lib/credits'
import { paginateItems } from '../lib/pagination'
import { Pagination } from './ui'

interface ApprovalPolicyState {
  auto_approve_read_only: boolean
  require_approval_mcp_write: boolean
  require_approval_sandbox_exec: boolean
  require_approval_wiki_write: boolean
  sla_warning_minutes: number
  notify_im_on_decision: boolean
}

const DEFAULT_APPROVAL_POLICY: ApprovalPolicyState = {
  auto_approve_read_only: true,
  require_approval_mcp_write: true,
  require_approval_sandbox_exec: false,
  require_approval_wiki_write: false,
  sla_warning_minutes: 30,
  notify_im_on_decision: true,
}

const DECISION_NOTE_PRESETS = [
  '符合流程已核准',
  '金额超标需总经理复核',
  '请补充业务单号后重提',
  '临时测试允许放行',
]

function formatWaitSLA(createdAt: string, warnMins = 30): { label: string; urgent: boolean } {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000))
  if (diffMin < 1) return { label: '刚刚发起', urgent: false }
  if (diffMin < warnMins) return { label: `已等待 ${diffMin} 分钟`, urgent: false }
  if (diffMin < 60) return { label: `超时等待 ${diffMin} 分钟`, urgent: true }
  const hrs = Math.floor(diffMin / 60)
  return { label: `超时等待 ${hrs} 小时+`, urgent: true }
}

function escapeCSVCell(raw: string): string {
  const s = String(raw ?? '')
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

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
  approval_kind?: string
  skill_slug?: string
  reason?: string
  trust_session?: boolean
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
  const [kindFilter, setKindFilter] = useState<'all' | 'skill' | 'builtin_tool' | 'mcp' | 'quota'>('all')
  const [searchQ, setSearchQ] = useState('')
  const [notesById, setNotesById] = useState<Record<string, string>>({})
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [policyOpen, setPolicyOpen] = useState(false)
  const [policy, setPolicy] = useState<ApprovalPolicyState>(DEFAULT_APPROVAL_POLICY)
  const [savingPolicy, setSavingPolicy] = useState(false)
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
      apiJSON<ApprovalPolicyState>('/api/v1/approvals/policy')
        .then((res) => setPolicy({ ...DEFAULT_APPROVAL_POLICY, ...res }))
        .catch(() => {})
    } else {
      setSelectedIds([])
      setPolicyOpen(false)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  async function batchDecide(approved: boolean) {
    if (selectedIds.length === 0) return
    setBatchBusy(true)
    try {
      const res = await apiJSON<{ succeeded: string[]; failed: Array<{ id: string; error: string }> }>(
        '/api/v1/approvals/batch-decide',
        {
          method: 'POST',
          body: JSON.stringify({
            ids: selectedIds,
            approved,
            review_note: approved ? '批量核准放行' : '批量驳回拦截',
          }),
        },
      )
      notify(
        `${approved ? '批量批准' : '批量拒绝'}完成：成功 ${res.succeeded?.length || 0} 条${
          (res.failed?.length || 0) > 0 ? `，失败 ${res.failed.length} 条` : ''
        }`,
      )
      setSelectedIds([])
      await loadApprovals()
    } catch (e: any) {
      notify(e?.message || '批量审批失败（仅部门主管或企业超管可操作）')
    } finally {
      setBatchBusy(false)
    }
  }

  async function saveApprovalPolicy() {
    setSavingPolicy(true)
    try {
      const saved = await apiJSON<ApprovalPolicyState>('/api/v1/approvals/policy', {
        method: 'PUT',
        body: JSON.stringify(policy),
      })
      setPolicy({ ...DEFAULT_APPROVAL_POLICY, ...saved })
      notify('企业高危审批策略矩阵已保存并全局生效')
      setPolicyOpen(false)
    } catch (e: any) {
      notify('保存审批策略失败：' + (e?.message || '仅企业超级管理员可修改'))
    } finally {
      setSavingPolicy(false)
    }
  }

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
  const overduePendingCount = pendingItems.filter((a) => formatWaitSLA(a.created_at, policy.sla_warning_minutes).urgent).length
  const resolveBucket = (a: ApprovalRecord): 'skill' | 'builtin_tool' | 'mcp' | 'quota' => {
    if (a.tool_name === 'quota_topup_request' || a.approval_kind === 'quota_topup') return 'quota'
    if (a.approval_kind === 'skill') return 'skill'
    if (a.approval_kind === 'builtin_tool') return 'builtin_tool'
    return 'mcp'
  }
  const baseList = filter === 'pending' ? pendingItems : items
  const kindCounts = {
    all: baseList.length,
    skill: baseList.filter((a) => resolveBucket(a) === 'skill').length,
    builtin_tool: baseList.filter((a) => resolveBucket(a) === 'builtin_tool').length,
    mcp: baseList.filter((a) => resolveBucket(a) === 'mcp').length,
    quota: baseList.filter((a) => resolveBucket(a) === 'quota').length,
  }
  const q = searchQ.trim().toLowerCase()
  const visible = baseList.filter((a) => {
    if (kindFilter !== 'all' && resolveBucket(a) !== kindFilter) return false
    if (!q) return true
    return (
      (a.tool_name || '').toLowerCase().includes(q) ||
      (a.skill_slug || '').toLowerCase().includes(q) ||
      (a.connector_name || '').toLowerCase().includes(q) ||
      (a.requester_name || a.user_id || '').toLowerCase().includes(q) ||
      (a.department_name || '').toLowerCase().includes(q)
    )
  })

  const approvalsPager = paginateItems(visible, page, pageSize)

  async function exportApprovalsCSV() {
    const fname = `corpdock-approvals-${new Date().toISOString().slice(0, 10)}.csv`
    try {
      await downloadWithAuth('/api/v1/approvals/export?format=csv', fname)
      notify('已从服务端导出全量合规审批台账 CSV 并写入审计日志')
      return
    } catch {
      // Fallback to client-side visible snapshot when running as member
    }
    if (items.length === 0) {
      notify('暂无审批记录可导出')
      return
    }
    const headers = ['审批单号', '状态', '工具名称', '所属连接器', '申请人', '部门', '发起时间', '处理时间', '请求参数']
    const rows = items.map((a) =>
      [
        a.id,
        a.status === 'pending'
          ? '待审批'
          : a.status === 'approved'
            ? '已批准'
            : a.status === 'expired'
              ? '已自动失效'
              : '已拒绝',
        a.tool_name,
        a.connector_name || a.connector_id || '',
        a.requester_name || a.user_id,
        a.department_name || '全员',
        a.created_at,
        a.resolved_at || '',
        a.tool_args || '{}',
      ]
        .map(escapeCSVCell)
        .join(','),
    )
    const csv = '\uFEFF' + [headers.map(escapeCSVCell).join(','), ...rows].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fname
    a.click()
    URL.revokeObjectURL(url)
    notify(`已导出 ${items.length} 条合规审批台账 CSV`)
  }

  function formatArgs(raw: string) {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
      return raw || '{}'
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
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
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setPolicyOpen((v) => !v)}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                policyOpen
                  ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                  : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]'
              }`}
              title="配置企业高危操作审批规则与 SLA 超时预警"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              策略矩阵
            </button>
            <button
              type="button"
              onClick={exportApprovalsCSV}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#EAECEF] bg-white px-2 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
              title="导出全部审批台账 CSV（合规留痕）"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              导出台账
            </button>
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

        {/* SLA Overdue Escalation Banner */}
        {overduePendingCount > 0 && (
          <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-[11.5px] text-amber-900">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Clock className="h-3.5 w-3.5 text-amber-600" />
              当前有 <strong>{overduePendingCount}</strong> 条审批已等待超过 {policy.sla_warning_minutes} 分钟 SLA 预警线，请尽快核准或驳回。
            </span>
          </div>
        )}

        {/* Filter Bar */}
        <div className="space-y-2 border-b border-[#F2F3F5] bg-[#FAFAFB] px-5 py-2.5">
          <div className="flex items-center justify-between gap-2">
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
            <div className="relative flex-1 max-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[#86909C]" />
              <input
                id="approvals-search-input"
                name="approvals_search"
                aria-label="搜索审批记录"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="搜申请人/工具..."
                className="h-7 w-full rounded-lg border border-[#EAECEF] bg-white pl-7 pr-2 text-[11px] text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {(
              [
                { id: 'all', label: '全类型' },
                { id: 'skill', label: '技能确认' },
                { id: 'builtin_tool', label: '内置写入' },
                { id: 'mcp', label: '外部 MCP' },
                { id: 'quota', label: '提额申请' },
              ] as const
            ).map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => setKindFilter(k.id)}
                className={`rounded-md border px-2 py-0.5 font-medium transition ${
                  kindFilter === k.id
                    ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                    : 'border-[#EAECEF] bg-white text-[#52525B] hover:border-[#0D9468]/40 hover:text-[#1D2129]'
                }`}
              >
                {k.label}
                {kindCounts[k.id] > 0 ? ` (${kindCounts[k.id]})` : ''}
              </button>
            ))}
          </div>
          {toast && <div className="truncate text-[11px] font-medium text-[#0B7A56]">{toast}</div>}
          {policyOpen && (
            <div className="space-y-2.5 rounded-xl border border-[#C5E6D8] bg-white p-3.5 text-[11.5px]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#1D2129]">企业审批策略矩阵</span>
                <span className="text-[10.5px] text-[#86909C]">仅超管可保存修改</span>
              </div>
              <div className="grid gap-1.5 text-[#4E5969]">
                {[
                  { key: 'auto_approve_read_only', label: '只读查询类工具自动放行（零打扰）' },
                  { key: 'require_approval_mcp_write', label: '外部连接器写操作强制触发人工审批' },
                  { key: 'require_approval_sandbox_exec', label: '沙箱高危脚本执行需管理员确认' },
                  { key: 'require_approval_wiki_write', label: 'AI 写入团队文档需部门主管复核' },
                  { key: 'notify_im_on_decision', label: '拍板后自动同步飞书/钉钉/企微群通知' },
                ].map((item) => (
                  <label key={item.key} htmlFor={`appr-pol-${item.key}`} className="flex cursor-pointer items-center gap-2">
                    <input
                      id={`appr-pol-${item.key}`}
                      name={`appr_pol_${item.key}`}
                      type="checkbox"
                      checked={Boolean((policy as any)[item.key])}
                      onChange={(e) => setPolicy((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                      className="h-3.5 w-3.5 rounded accent-[#0D9468]"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[#F2F3F5] pt-2">
                <label htmlFor="appr-pol-sla-minutes" className="flex items-center gap-2 text-[#4E5969]">
                  <span>SLA 超时红标阈值</span>
                  <input
                    id="appr-pol-sla-minutes"
                    name="sla_warning_minutes"
                    type="number"
                    min={5}
                    max={1440}
                    value={policy.sla_warning_minutes}
                    onChange={(e) =>
                      setPolicy((prev) => ({
                        ...prev,
                        sla_warning_minutes: Math.max(5, Math.min(1440, parseInt(e.target.value, 10) || 30)),
                      }))
                    }
                    className="h-7 w-16 rounded-md border border-[#E5E7EB] px-2 text-center font-mono text-xs text-[#1D2129]"
                  />
                  <span>分钟</span>
                </label>
                <button
                  type="button"
                  disabled={savingPolicy}
                  onClick={saveApprovalPolicy}
                  className="rounded-lg bg-[#0D9468] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  {savingPolicy ? '保存中...' : '保存策略'}
                </button>
              </div>
            </div>
          )}
          {pendingItems.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAECEF] bg-white px-2.5 py-1.5 text-[11px]">
              <label htmlFor="appr-select-all" className="flex cursor-pointer items-center gap-1.5 text-[#4E5969]">
                <input
                  id="appr-select-all"
                  name="appr_select_all"
                  type="checkbox"
                  checked={pendingItems.length > 0 && selectedIds.length === pendingItems.length}
                  onChange={(e) => setSelectedIds(e.target.checked ? pendingItems.map((x) => x.id) : [])}
                  className="h-3.5 w-3.5 rounded accent-[#0D9468]"
                />
                <span>
                  {selectedIds.length > 0 ? `已选 ${selectedIds.length} 条待批` : `全选待批 (${pendingItems.length})`}
                </span>
              </label>
              {selectedIds.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => batchDecide(true)}
                    className="rounded-md bg-[#0D9468] px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    批量批准
                  </button>
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => batchDecide(false)}
                    className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10.5px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    批量拒绝
                  </button>
                </div>
              )}
              {selectedIds.length === 0 && (() => {
                const staleIds = pendingItems
                  .filter((x) => Date.now() - new Date(x.created_at).getTime() >= 24 * 3600 * 1000)
                  .map((x) => x.id)
                if (staleIds.length === 0) return null
                return (
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={async () => {
                      setBatchBusy(true)
                      try {
                        await apiJSON('/api/v1/approvals/batch-decide', {
                          method: 'POST',
                          body: JSON.stringify({
                            ids: staleIds,
                            approved: false,
                            review_note: '超过 24 小时未处理自动超时关闭',
                          }),
                        })
                        notify(`已一键清理 ${staleIds.length} 条超 24 小时滞留审批单`)
                        await loadApprovals()
                      } catch (e: any) {
                        notify(e?.message || '清理超时单失败')
                      } finally {
                        setBatchBusy(false)
                      }
                    }}
                    className="rounded-md border border-rose-200 bg-rose-50/80 px-2 py-0.5 text-[10.5px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    清理超 24h 滞留单 ({staleIds.length})
                  </button>
                )
              })()}
            </div>
          )}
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
                当员工在对话或三端 IM 中触发标记需确认的技能、内置写入工具或高危外部 MCP 操作时，系统会自动挂起并同步推送卡片到此处及群机器人。
              </p>
            </div>
          ) : (
            approvalsPager.items.map((ap) => {
              const isPending = ap.status === 'pending'
              const isApproved = ap.status === 'approved'
              const isExpired = ap.status === 'expired'
              return (
                <div
                  key={ap.id}
                  className={`space-y-2.5 rounded-xl border p-4 text-xs ${
                    isPending ? 'border-amber-200 bg-amber-50/35' : 'border-[#EAECEF] bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      {isPending && (
                        <input
                          id={`appr-item-chk-${ap.id}`}
                          name={`appr_item_${ap.id}`}
                          type="checkbox"
                          aria-label={`勾选审批单 ${ap.tool_name}`}
                          checked={selectedIds.includes(ap.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, ap.id] : prev.filter((x) => x !== ap.id),
                            )
                          }
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-[#0D9468]"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-[#1D2129]">
                            {ap.tool_name === 'quota_topup_request' ? '员工临时提额申请' : ap.tool_name}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              ap.tool_name === 'quota_topup_request'
                                ? 'bg-[#EEF7F3] text-[#0B7A56]'
                                : ap.approval_kind === 'skill'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : ap.approval_kind === 'builtin_tool'
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-[#F2F3F5] text-[#4E5969]'
                            }`}
                          >
                            {ap.tool_name === 'quota_topup_request'
                              ? '批准后自动增加月度额度'
                              : ap.approval_kind === 'skill'
                                ? `技能确认${ap.skill_slug ? ` · ${ap.skill_slug}` : ''}`
                                : ap.approval_kind === 'builtin_tool'
                                  ? '对话内写入确认'
                                  : ap.connector_name || ap.connector_id || '企业连接器'}
                          </span>
                          {ap.trust_session && (
                            <span className="rounded bg-amber-100/80 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                              本会话免确认
                            </span>
                          )}
                        </div>
                        {ap.reason && (
                          <div className="mt-1 text-[11px] text-[#52525B]">{ap.reason}</div>
                        )}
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
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          isPending
                            ? 'bg-amber-100 text-amber-800'
                            : isApproved
                              ? 'bg-[#EEF7F3] text-[#0B7A56]'
                              : isExpired
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {isPending ? '待审批' : isApproved ? '已批准' : isExpired ? '已自动失效' : '已拒绝'}
                      </span>
                      {isPending && (() => {
                        const sla = formatWaitSLA(ap.created_at, policy.sla_warning_minutes)
                        return (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              sla.urgent ? 'bg-rose-100 text-rose-700' : 'bg-white/80 text-[#86909C]'
                            }`}
                          >
                            {sla.label}
                          </span>
                        )
                      })()}
                    </div>
                  </div>

                  {ap.tool_name === 'quota_topup_request' ? (
                    (() => {
                      let parsed: any = {}
                      try {
                        parsed = JSON.parse(ap.tool_args || '{}')
                      } catch {}
                      return (
                        <div className="space-y-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] p-3 text-[11.5px] text-[#1D2129]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#0B7A56]">
                              申请提额 +{formatCredits(usdToCredits(Number(parsed.requested_add_usd || 0)), { withUnit: true })}
                            </span>
                            <span className="text-[#52525B]">
                              （当前月限 {formatCredits(usdToCredits(Number(parsed.current_budget_usd || 0)))} → 批准后{' '}
                              {formatCredits(usdToCredits(Number(parsed.target_budget_usd || 0)), { withUnit: true })}）
                            </span>
                          </div>
                          {parsed.reason && (
                            <div className="text-[#4E5969]">申请理由：{parsed.reason}</div>
                          )}
                        </div>
                      )
                    })()
                  ) : (
                    (() => {
                      const intent = formatApprovalIntent(ap.tool_name, ap.tool_args, ap.skill_slug)
                      return (
                        <div className="space-y-1.5">
                          <div className="rounded-lg border border-[#EAECEF] bg-white px-3 py-2">
                            <div className="text-[11.5px] font-medium text-[#1D2129]">{intent.headline}</div>
                            {intent.details.length > 0 && (
                              <div className="mt-1 space-y-0.5">
                                {intent.details.map((d, di) => (
                                  <div key={di} className="flex items-baseline gap-1.5 text-[11px]">
                                    <span className="shrink-0 text-[#86909C]">{d.label}：</span>
                                    <span className="break-all font-mono text-[#27272A]">{d.value}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                          <details className="group">
                            <summary className="cursor-pointer select-none text-[10.5px] text-[#86909C] hover:text-[#1D2129]">
                              查看原始 JSON 参数
                            </summary>
                            <pre className="mt-1 max-h-32 overflow-auto rounded-lg border border-[#EAECEF] bg-[#FAFAFB] p-2.5 font-mono text-[11px] text-[#1D2129]">
                              {formatArgs(ap.tool_args)}
                            </pre>
                          </details>
                        </div>
                      )
                    })()
                  )}

                  {isPending ? (
                    <div className="space-y-2 pt-0.5">
                      <div className="flex flex-wrap gap-1">
                        {DECISION_NOTE_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setNotesById((prev) => ({ ...prev, [ap.id]: preset }))}
                            className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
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
        {approvalsPager.total > 0 && (
          <Pagination
            compact
            total={approvalsPager.total}
            page={approvalsPager.page}
            pageSize={approvalsPager.pageSize}
            onPageChange={setPage}
            onPageSizeChange={(sz) => {
              setPageSize(sz)
              setPage(1)
            }}
            pageSizeOptions={[10, 20, 50]}
          />
        )}
      </div>
    </div>
  )
}
