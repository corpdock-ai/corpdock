import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Divider,
  Drawer,
  Empty,
  Input,
  InputNumber,
  Space,
  Tabs,
  Tag,
  Tooltip,
} from 'antd'
import {
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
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
      const pCnt =
        typeof res.pending_count === 'number'
          ? res.pending_count
          : list.filter((x) => x.status === 'pending').length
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
      notify(
        approved
          ? `已批准执行「${ap.tool_name}」，结果已同步通知三端群机器人`
          : `已拒绝「${ap.tool_name}」，操作已拦截并写入审计日志`,
      )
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

  const pendingItems = items.filter((a) => a.status === 'pending')
  const overduePendingCount = pendingItems.filter(
    (a) => formatWaitSLA(a.created_at, policy.sla_warning_minutes).urgent,
  ).length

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

  const staleIds = pendingItems
    .filter((x) => Date.now() - new Date(x.created_at).getTime() >= 24 * 3600 * 1000)
    .map((x) => x.id)

  return (
    <Drawer
      open={open}
      onClose={onClose}
      size={560}
      destroyOnHidden
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0B7A56]">
            <ShieldAlert className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#1F2329]">
              <span>待审批操作收件箱</span>
              {pendingItems.length > 0 && (
                <Tag color="warning" variant="filled" className="m-0 text-[11px]">
                  {pendingItems.length} 待批
                </Tag>
              )}
            </div>
            <div className="truncate text-[11px] font-normal text-[#646A73]">
              来自 Web / 飞书 / 钉钉 / 企微 的高危工具写操作均在此集中审批与留痕
            </div>
          </div>
        </div>
      }
      extra={
        <Space size={6}>
          <Tooltip title="配置企业高危操作审批规则与 SLA 超时预警">
            <Button
              size="small"
              type={policyOpen ? 'primary' : 'default'}
              icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
              onClick={() => setPolicyOpen((v) => !v)}
            >
              策略矩阵
            </Button>
          </Tooltip>
          <Tooltip title="导出全部审批台账 CSV（合规留痕）">
            <Button size="small" icon={<Download className="h-3.5 w-3.5" />} onClick={exportApprovalsCSV}>
              导出台账
            </Button>
          </Tooltip>
          <Tooltip title="刷新审批列表">
            <Button
              size="small"
              type="text"
              aria-label="刷新审批列表"
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
              onClick={loadApprovals}
            />
          </Tooltip>
        </Space>
      }
      styles={{
        header: { padding: '14px 20px', borderBottom: '1px solid #EAECEF' },
        body: { padding: 0, display: 'flex', flexDirection: 'column', background: '#F5F6F8' },
      }}
    >
      {/* SLA Overdue Escalation Banner */}
      {overduePendingCount > 0 && (
        <Alert
          type="warning"
          showIcon
          banner
          title={
            <span className="text-xs">
              当前有 <strong>{overduePendingCount}</strong> 条审批已等待超过 {policy.sla_warning_minutes} 分钟 SLA
              预警线，请尽快核准或驳回。
            </span>
          }
        />
      )}

      {/* Filter & Policy Bar */}
      <div className="border-b border-[#EAECEF] bg-white px-5 pt-2 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs
            size="small"
            activeKey={filter}
            onChange={(key) => {
              setFilter(key as 'pending' | 'all')
              setPage(1)
            }}
            className="mb-0 [&_.ant-tabs-nav]:mb-0 [&_.ant-tabs-nav::before]:border-none"
            items={[
              { key: 'pending', label: `待审批 (${pendingItems.length})` },
              { key: 'all', label: `全部记录 (${items.length})` },
            ]}
          />
          <Input
            id="approvals-search-input"
            name="approvals_search"
            aria-label="搜索审批记录"
            size="small"
            allowClear
            prefix={<Search className="h-3.5 w-3.5 text-[#86909C]" />}
            value={searchQ}
            onChange={(e) => {
              setSearchQ(e.target.value)
              setPage(1)
            }}
            placeholder="搜申请人/工具..."
            className="w-[190px]"
          />
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: '全类型' },
              { id: 'skill', label: '技能确认' },
              { id: 'builtin_tool', label: '内置写入' },
              { id: 'mcp', label: '外部 MCP' },
              { id: 'quota', label: '提额申请' },
            ] as const
          ).map((k) => {
            const active = kindFilter === k.id
            return (
              <Tag.CheckableTag
                key={k.id}
                checked={active}
                onChange={() => {
                  setKindFilter(k.id)
                  setPage(1)
                }}
                className={`m-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                  active
                    ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                    : 'border-[#EAECEF] bg-[#F8F9FB] text-[#4E5969] hover:border-[#0D9468]/50'
                }`}
              >
                {k.label}
                {kindCounts[k.id] > 0 ? ` (${kindCounts[k.id]})` : ''}
              </Tag.CheckableTag>
            )
          })}
        </div>

        {toast && (
          <Alert
            className="mt-2.5"
            type={toast.includes('失败') ? 'error' : 'success'}
            showIcon
            closable
            onClose={() => setToast('')}
            title={<span className="text-xs">{toast}</span>}
          />
        )}

        {policyOpen && (
          <div className="mt-3 space-y-2.5 rounded-lg bg-[#F8F9FB] p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#1F2329]">企业审批策略矩阵</span>
              <span className="text-[11px] text-[#86909C]">仅超管可保存修改</span>
            </div>
            <div className="grid gap-1.5">
              {[
                { key: 'auto_approve_read_only', label: '只读查询类工具自动放行（零打扰）' },
                { key: 'require_approval_mcp_write', label: '外部连接器写操作强制触发人工审批' },
                { key: 'require_approval_sandbox_exec', label: '沙箱高危脚本执行需管理员确认' },
                { key: 'require_approval_wiki_write', label: 'AI 写入团队文档需部门主管复核' },
                { key: 'notify_im_on_decision', label: '拍板后自动同步飞书/钉钉/企微群通知' },
              ].map((item) => (
                <Checkbox
                  key={item.key}
                  id={`appr-pol-${item.key}`}
                  checked={Boolean((policy as any)[item.key])}
                  onChange={(e) => setPolicy((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                  className="text-xs text-[#4E5969]"
                >
                  {item.label}
                </Checkbox>
              ))}
            </div>
            <Divider className="my-2" />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-[#4E5969]">
                <label htmlFor="appr-pol-sla-minutes">SLA 超时红标阈值</label>
                <InputNumber
                  id="appr-pol-sla-minutes"
                  size="small"
                  min={5}
                  max={1440}
                  value={policy.sla_warning_minutes}
                  onChange={(val) =>
                    setPolicy((prev) => ({
                      ...prev,
                      sla_warning_minutes: Math.max(5, Math.min(1440, Number(val) || 30)),
                    }))
                  }
                  className="w-20 font-mono"
                />
                <span>分钟</span>
              </div>
              <Button type="primary" size="small" loading={savingPolicy} onClick={saveApprovalPolicy}>
                {savingPolicy ? '保存中...' : '保存策略'}
              </Button>
            </div>
          </div>
        )}

        {pendingItems.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#F8F9FB] px-3 py-1.5 text-xs">
            <Checkbox
              id="appr-select-all"
              checked={pendingItems.length > 0 && selectedIds.length === pendingItems.length}
              indeterminate={selectedIds.length > 0 && selectedIds.length < pendingItems.length}
              onChange={(e) => setSelectedIds(e.target.checked ? pendingItems.map((x) => x.id) : [])}
              className="text-xs text-[#4E5969]"
            >
              {selectedIds.length > 0 ? `已选 ${selectedIds.length} 条待批` : `全选待批 (${pendingItems.length})`}
            </Checkbox>
            {selectedIds.length > 0 ? (
              <Space size={6}>
                <Button type="primary" size="small" loading={batchBusy} onClick={() => batchDecide(true)}>
                  批量批准
                </Button>
                <Button danger size="small" loading={batchBusy} onClick={() => batchDecide(false)}>
                  批量拒绝
                </Button>
              </Space>
            ) : staleIds.length > 0 ? (
              <Button
                danger
                size="small"
                loading={batchBusy}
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
              >
                清理超 24h 滞留单 ({staleIds.length})
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {/* Body List */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {visible.length === 0 ? (
          <Card variant="outlined" className="border-[#EAECEF] shadow-none">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="space-y-1">
                  <div className="text-xs font-medium text-[#1F2329]">
                    {filter === 'pending' ? '当前没有待处理的高危审批单' : '暂无高危操作审批记录'}
                  </div>
                  <p className="mx-auto max-w-xs text-[11px] leading-relaxed text-[#646A73]">
                    当员工在对话或三端 IM 中触发标记需确认的技能、内置写入工具或高危外部 MCP
                    操作时，系统会自动挂起并同步推送卡片到此处及群机器人。
                  </p>
                </div>
              }
            />
          </Card>
        ) : (
          approvalsPager.items.map((ap) => {
            const isPending = ap.status === 'pending'
            const isApproved = ap.status === 'approved'
            const isExpired = ap.status === 'expired'
            const sla = isPending ? formatWaitSLA(ap.created_at, policy.sla_warning_minutes) : null

            return (
              <Card
                key={ap.id}
                size="small"
                variant="outlined"
                className={`shadow-none ${
                  isPending ? 'border-[#F5D08A] bg-white' : 'border-[#EAECEF] bg-white'
                }`}
                styles={{ body: { padding: '14px 16px' } }}
              >
                <div className="space-y-3 text-xs">
                  {/* Top Header Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      {isPending && (
                        <Checkbox
                          id={`appr-item-chk-${ap.id}`}
                          aria-label={`勾选审批单 ${ap.tool_name}`}
                          checked={selectedIds.includes(ap.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, ap.id] : prev.filter((x) => x !== ap.id),
                            )
                          }
                          className="mt-0.5 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-[#1F2329]">
                            {ap.tool_name === 'quota_topup_request' ? '员工临时提额申请' : ap.tool_name}
                          </span>
                          <Tag
                            variant="filled"
                            color={
                              ap.tool_name === 'quota_topup_request'
                                ? 'success'
                                : ap.approval_kind === 'skill'
                                  ? 'geekblue'
                                  : ap.approval_kind === 'builtin_tool'
                                    ? 'warning'
                                    : 'default'
                            }
                            className="m-0 text-[10.5px]"
                          >
                            {ap.tool_name === 'quota_topup_request'
                              ? '批准后自动增加月度额度'
                              : ap.approval_kind === 'skill'
                                ? `技能确认${ap.skill_slug ? ` · ${ap.skill_slug}` : ''}`
                                : ap.approval_kind === 'builtin_tool'
                                  ? '对话内写入确认'
                                  : ap.connector_name || ap.connector_id || '企业连接器'}
                          </Tag>
                          {ap.trust_session && (
                            <Tag variant="filled" color="gold" className="m-0 text-[10.5px]">
                              本会话免确认
                            </Tag>
                          )}
                        </div>
                        {ap.reason && <div className="mt-1 text-[11.5px] text-[#4E5969]">{ap.reason}</div>}
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#86909C]">
                          <span>申请人：{ap.requester_name || ap.user_id}</span>
                          <span>·</span>
                          <span>{ap.department_name || '全员'}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {new Date(ap.created_at).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Tag
                        variant="filled"
                        color={isPending ? 'warning' : isApproved ? 'success' : isExpired ? 'default' : 'error'}
                        className="m-0 text-[10.5px]"
                      >
                        {isPending ? '待审批' : isApproved ? '已批准' : isExpired ? '已自动失效' : '已拒绝'}
                      </Tag>
                      {sla && (
                        <Tag
                          variant="filled"
                          color={sla.urgent ? 'error' : 'default'}
                          className="m-0 text-[10px]"
                        >
                          {sla.label}
                        </Tag>
                      )}
                    </div>
                  </div>

                  {/* Payload Band (borderless subtle surface — no card-in-card) */}
                  {ap.tool_name === 'quota_topup_request' ? (
                    (() => {
                      let parsed: any = {}
                      try {
                        parsed = JSON.parse(ap.tool_args || '{}')
                      } catch {}
                      return (
                        <div className="space-y-1 rounded-md bg-[#EEF7F3] px-3 py-2.5 text-xs text-[#1F2329]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[#0B7A56]">
                              申请提额 +
                              {formatCredits(usdToCredits(Number(parsed.requested_add_usd || 0)), {
                                withUnit: true,
                              })}
                            </span>
                            <span className="text-[#4E5969]">
                              （当前月限 {formatCredits(usdToCredits(Number(parsed.current_budget_usd || 0)))} →
                              批准后{' '}
                              {formatCredits(usdToCredits(Number(parsed.target_budget_usd || 0)), {
                                withUnit: true,
                              })}
                              ）
                            </span>
                          </div>
                          {parsed.reason && <div className="text-[#4E5969]">申请理由：{parsed.reason}</div>}
                        </div>
                      )
                    })()
                  ) : (
                    (() => {
                      const intent = formatApprovalIntent(ap.tool_name, ap.tool_args, ap.skill_slug)
                      return (
                        <div className="space-y-1.5">
                          <div className="rounded-md bg-[#F8F9FB] px-3 py-2">
                            <div className="text-xs font-medium text-[#1F2329]">{intent.headline}</div>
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
                            <summary className="cursor-pointer select-none text-[11px] text-[#86909C] hover:text-[#1F2329]">
                              查看原始 JSON 参数
                            </summary>
                            <pre className="mt-1 max-h-32 overflow-auto rounded-md bg-[#F8F9FB] p-2.5 font-mono text-[11px] text-[#1F2329]">
                              {formatArgs(ap.tool_args)}
                            </pre>
                          </details>
                        </div>
                      )
                    })()
                  )}

                  {/* Action / Audit Footer */}
                  {isPending ? (
                    <div className="space-y-2 pt-0.5">
                      <div className="flex flex-wrap gap-1.5">
                        {DECISION_NOTE_PRESETS.map((preset) => (
                          <Tag
                            key={preset}
                            className="m-0 cursor-pointer rounded-md border-[#EAECEF] bg-[#F8F9FB] text-[10.5px] text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                            onClick={() => setNotesById((prev) => ({ ...prev, [ap.id]: preset }))}
                          >
                            {preset}
                          </Tag>
                        ))}
                      </div>
                      <Input
                        id={`approval-note-${ap.id}`}
                        name={`approval_note_${ap.id}`}
                        aria-label="审批备注"
                        size="small"
                        value={notesById[ap.id] || ''}
                        onChange={(e) => setNotesById((prev) => ({ ...prev, [ap.id]: e.target.value }))}
                        placeholder="可选：填写审批备注（同步记入企业审计日志与三端群通知）"
                      />
                      <div className="flex items-center gap-2">
                        <Button
                          type="primary"
                          className="flex-1"
                          loading={busyId === ap.id}
                          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                          onClick={() => decide(ap, true)}
                        >
                          {busyId === ap.id ? '处理中...' : '批准执行'}
                        </Button>
                        <Button
                          danger
                          className="flex-1"
                          disabled={busyId === ap.id}
                          icon={<XCircle className="h-3.5 w-3.5" />}
                          onClick={() => decide(ap, false)}
                        >
                          拒绝拦截
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F3F5] pt-2 text-[11px] text-[#86909C]">
                      <span>审批人：{ap.reviewer_id || '-'}</span>
                      {ap.tool_output && (
                        <span className="max-w-[260px] truncate font-mono">{ap.tool_output}</span>
                      )}
                    </div>
                  )}
                </div>
              </Card>
            )
          })
        )}
      </div>

      {approvalsPager.total > 0 && (
        <div className="border-t border-[#EAECEF] bg-white">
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
        </div>
      )}
    </Drawer>
  )
}
