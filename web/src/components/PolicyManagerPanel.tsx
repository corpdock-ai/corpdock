import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Edit3,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react'
import { DepartmentItem, UserItem, apiJSON } from '../lib/api'

export interface ResourcePolicyItem {
  id: string
  resource_type: 'skill' | 'model' | 'connector' | 'agent'
  name: string
  policy_type: 'restrict' | 'block'
  target_resource_ids: string[]
  scope_dept_ids: string[]
  scope_user_ids: string[]
  description: string
  enabled: boolean
  updated_at: string
}

export interface PolicyResourceOption {
  id: string
  name: string
  subtitle?: string
}

interface EvalVerdict {
  resource_id: string
  resource_name: string
  allowed: boolean
  reason_code: string
  reason_label: string
  matched_policies: string[]
}

interface Props {
  resourceType: 'skill' | 'model' | 'connector'
  resourceLabel: string
  resources: PolicyResourceOption[]
  departments: DepartmentItem[]
  users: UserItem[]
}

export default function PolicyManagerPanel({
  resourceType,
  resourceLabel,
  resources,
  departments,
  users,
}: Props) {
  const [policies, setPolicies] = useState<ResourcePolicyItem[]>([])
  const [filterType, setFilterType] = useState<'all' | 'restrict' | 'block'>('all')
  const [keyword, setKeyword] = useState('')
  const [toast, setToast] = useState('')

  // Create / Edit modal
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pName, setPName] = useState('')
  const [pType, setPType] = useState<'restrict' | 'block'>('restrict')
  const [pTargets, setPTargets] = useState<string[]>([])
  const [pDepts, setPDepts] = useState<string[]>([])
  const [pUsers, setPUsers] = useState<string[]>([])
  const [pDesc, setPDesc] = useState('')

  // Real-time Permission Lookup Drawer (WorkBuddy 权限查询)
  const [showLookup, setShowLookup] = useState(false)
  const [lookupUserId, setLookupUserId] = useState('user-sales1')
  const [evalResult, setEvalResult] = useState<{
    user_name: string
    department_id: string
    allowed_count: number
    total_count: number
    items: EvalVerdict[]
  } | null>(null)

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function loadPolicies() {
    const res = await apiJSON<{ items: ResourcePolicyItem[] }>(
      `/api/v1/policies?resource_type=${resourceType}`,
    )
    setPolicies(res.items || [])
  }

  useEffect(() => {
    loadPolicies().catch(() => {})
  }, [resourceType])

  function openCreate() {
    setEditingId(null)
    setPName('')
    setPType('restrict')
    setPTargets([])
    setPDepts([])
    setPUsers([])
    setPDesc('')
    setShowModal(true)
  }

  function openEdit(p: ResourcePolicyItem) {
    setEditingId(p.id)
    setPName(p.name)
    setPType(p.policy_type)
    setPTargets(p.target_resource_ids || [])
    setPDepts(p.scope_dept_ids || [])
    setPUsers(p.scope_user_ids || [])
    setPDesc(p.description || '')
    setShowModal(true)
  }

  async function savePolicy() {
    if (!pName.trim() || pTargets.length === 0 || (pDepts.length === 0 && pUsers.length === 0)) {
      notify('请填写策略名称、至少一个目标资源以及至少一个生效部门或成员')
      return
    }
    if (editingId) {
      await apiJSON(`/api/v1/policies/${editingId}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: pName.trim(),
          policy_type: pType,
          target_resource_ids: pTargets,
          scope_dept_ids: pDepts,
          scope_user_ids: pUsers,
          description: pDesc.trim(),
        }),
      })
      notify('下发策略已更新并即时生效')
    } else {
      await apiJSON('/api/v1/policies', {
        method: 'POST',
        body: JSON.stringify({
          resource_type: resourceType,
          name: pName.trim(),
          policy_type: pType,
          target_resource_ids: pTargets,
          scope_dept_ids: pDepts,
          scope_user_ids: pUsers,
          description: pDesc.trim(),
        }),
      })
      notify('下发策略已创建并即时生效')
    }
    setShowModal(false)
    loadPolicies()
  }

  async function togglePolicy(p: ResourcePolicyItem) {
    await apiJSON(`/api/v1/policies/${p.id}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: !p.enabled }),
    })
    loadPolicies()
  }

  async function deletePolicy(id: string) {
    await apiJSON(`/api/v1/policies/${id}`, { method: 'DELETE' })
    notify('策略已删除')
    loadPolicies()
  }

  async function runLookup(uid?: string) {
    const target = uid || lookupUserId
    const res = await apiJSON<any>(
      `/api/v1/policies/evaluate?resource_type=${resourceType}&user_id=${encodeURIComponent(target)}`,
    )
    setEvalResult(res)
  }

  function deptName(id: string) {
    return departments.find((d) => d.id === id)?.name || id
  }
  function userName(id: string) {
    return users.find((u) => u.id === id)?.display_name || id
  }
  function resName(id: string) {
    return resources.find((r) => r.id === id)?.name || id
  }

  const filtered = policies.filter((p) => {
    if (filterType !== 'all' && p.policy_type !== filterType) return false
    if (keyword.trim() && !p.name.toLowerCase().includes(keyword.trim().toLowerCase())) return false
    return true
  })

  return (
    <div className="space-y-4">
      {/* WorkBuddy Rule Banner */}
      <div className="rounded-xl border border-[#A7D7C0] bg-[#F2FAF6] p-4 text-xs text-[#4E5969]">
        <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#1D2129]">
          <ShieldCheck className="h-4 w-4 text-[#065F46]" />
          {resourceLabel}下发策略优先级规则（严格对齐 WorkBuddy 企业版）
        </div>
        <div className="grid gap-1 md:grid-cols-2">
          <div>
            <span className="font-semibold text-[#065F46]">限定策略（排他白名单）</span>：范围内成员
            <span className="font-medium text-[#1D2129]">仅可使用</span>所选{resourceLabel}，多条限定取交集。
          </div>
          <div>
            <span className="font-semibold text-rose-600">屏蔽策略（黑名单优先）</span>：范围内成员
            <span className="font-medium text-[#1D2129]">禁止使用</span>所选{resourceLabel}，屏蔽优先级高于限定。
          </div>
        </div>
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#86909C]" />
            <input
              id="policy-search-keyword"
              name="policy_keyword"
              aria-label="按策略名称搜索"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="按策略名称搜索..."
              className="h-9 w-56 rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-xs text-[#1D2129]"
            />
          </div>
          <div className="flex rounded-lg border border-[#E5E7EB] bg-white p-0.5 text-xs">
            {[
              { id: 'all', label: `全部 (${policies.length})` },
              { id: 'restrict', label: '限定策略' },
              { id: 'block', label: '屏蔽策略' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setFilterType(t.id as any)}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  filterType === t.id ? 'bg-[#E6F4EE] text-[#065F46]' : 'text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          <button
            onClick={() => {
              setShowLookup(true)
              runLookup(lookupUserId)
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#1D2129] hover:border-[#047857] hover:text-[#065F46]"
          >
            <UserCheck className="h-3.5 w-3.5 text-[#065F46]" />
            权限查询
          </button>
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#065F46]"
          >
            <Plus className="h-3.5 w-3.5" />
            新建策略
          </button>
        </div>
      </div>

      {/* Policies Table */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#F2F3F5] bg-[#FAFAFB] text-[11px] font-medium text-[#86909C]">
            <tr>
              <th className="px-4 py-3">类型</th>
              <th className="px-4 py-3">策略名称</th>
              <th className="px-4 py-3">关联{resourceLabel}</th>
              <th className="px-4 py-3">作用范围（部门 / 成员）</th>
              <th className="px-4 py-3">状态</th>
              <th className="px-4 py-3 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F2F3F5]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[#86909C]">
                  暂未配置{resourceLabel}下发策略（未命中任何策略的员工默认按各资源「可见范围」放行）。
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr key={p.id} className="hover:bg-[#FAFBFC]">
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        p.policy_type === 'block'
                          ? 'bg-rose-50 text-rose-600'
                          : 'bg-[#E6F4EE] text-[#065F46]'
                      }`}
                    >
                      {p.policy_type === 'block' ? '屏蔽策略' : '限定策略'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#1D2129]">{p.name}</div>
                    {p.description && <div className="text-[11px] text-[#86909C]">{p.description}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {p.target_resource_ids.map((tid) => (
                        <span key={tid} className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                          {resName(tid)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {p.scope_dept_ids.map((did) => (
                        <span key={did} className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-700">
                          部门: {deptName(did)}
                        </span>
                      ))}
                      {p.scope_user_ids.map((uid) => (
                        <span key={uid} className="rounded bg-amber-50 px-2 py-0.5 text-[10px] text-amber-700">
                          成员: {userName(uid)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => togglePolicy(p)}
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                        p.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-[#F2F3F5] text-[#86909C]'
                      }`}
                    >
                      {p.enabled ? '生效中' : '已暂停'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2.5">
                      <button
                        onClick={() => openEdit(p)}
                        className="inline-flex items-center gap-1 text-[#065F46] hover:underline"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        编辑
                      </button>
                      <button
                        onClick={() => deletePolicy(p.id)}
                        className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create / Edit Policy Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-2xl rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">
                {editingId ? `编辑${resourceLabel}下发策略` : `新建${resourceLabel}下发策略`}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="关闭策略编辑弹窗"
                className="text-[#86909C]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[72vh] space-y-4 overflow-y-auto p-5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="policy-modal-name" className="mb-1 block font-medium text-[#1D2129]">
                    策略名称
                  </label>
                  <input
                    id="policy-modal-name"
                    name="policy_name"
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    placeholder={`例如：销售部仅开放基础${resourceLabel}`}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                  />
                </div>
                <div>
                  <label htmlFor="policy-modal-type" className="mb-1 block font-medium text-[#1D2129]">
                    策略类型
                  </label>
                  <select
                    id="policy-modal-type"
                    name="policy_type"
                    value={pType}
                    onChange={(e) => setPType(e.target.value as any)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[#1D2129]"
                  >
                    <option value="restrict">限定策略（仅允许所选项，其余全部禁止）</option>
                    <option value="block">屏蔽策略（禁止所选项，优先级最高）</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="policy-modal-desc" className="mb-1 block font-medium text-[#1D2129]">
                  说明（可选）
                </label>
                <input
                  id="policy-modal-desc"
                  name="policy_description"
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  placeholder="说明配置此权限规则的业务背景"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                />
              </div>

              <div>
                <div className="mb-1.5 block font-medium text-[#1D2129]">
                  选择目标{resourceLabel}（已选 {pTargets.length} 个）
                </div>
                <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] p-3">
                  {resources.map((r) => {
                    const checked = pTargets.includes(r.id)
                    return (
                      <label
                        key={r.id}
                        htmlFor={`policy-target-${r.id}`}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 ${
                          checked
                            ? 'border-[#047857] bg-[#E6F4EE] font-medium text-[#065F46]'
                            : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                        }`}
                      >
                        <input
                          id={`policy-target-${r.id}`}
                          name="policy_target_ids"
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setPTargets(checked ? pTargets.filter((x) => x !== r.id) : [...pTargets, r.id])
                          }
                          className="accent-[#047857]"
                        />
                        {r.name}
                      </label>
                    )
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="mb-1.5 block font-medium text-[#1D2129]">生效部门</div>
                  <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] p-3">
                    {departments.map((d) => {
                      const checked = pDepts.includes(d.id)
                      return (
                        <label
                          key={d.id}
                          htmlFor={`policy-dept-${d.id}`}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 ${
                            checked
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                              : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                          }`}
                        >
                          <input
                            id={`policy-dept-${d.id}`}
                            name="policy_dept_ids"
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setPDepts(checked ? pDepts.filter((x) => x !== d.id) : [...pDepts, d.id])
                            }
                            className="accent-emerald-600"
                          />
                          {d.name}
                        </label>
                      )
                    })}
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 block font-medium text-[#1D2129]">生效指定成员</div>
                  <div className="flex flex-wrap gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] p-3">
                    {users.map((u) => {
                      const checked = pUsers.includes(u.id)
                      return (
                        <label
                          key={u.id}
                          htmlFor={`policy-user-${u.id}`}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 ${
                            checked
                              ? 'border-amber-500 bg-amber-50 text-amber-700'
                              : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                          }`}
                        >
                          <input
                            id={`policy-user-${u.id}`}
                            name="policy_user_ids"
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setPUsers(checked ? pUsers.filter((x) => x !== u.id) : [...pUsers, u.id])
                            }
                            className="accent-amber-600"
                          />
                          {u.display_name}
                        </label>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button
                onClick={() => setShowModal(false)}
                className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
              >
                取消
              </button>
              <button
                onClick={savePolicy}
                className="rounded-lg bg-[#047857] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#065F46]"
              >
                保存策略并立即生效
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Permission Lookup Modal (WorkBuddy 权限查询) */}
      {showLookup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
          <div className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#065F46]" />
                <h3 className="text-sm font-semibold text-[#1D2129]">{resourceLabel}权限实时查询（模拟校验）</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLookup(false)}
                aria-label="关闭权限查询弹窗"
                className="text-[#86909C]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center gap-3 border-b border-[#F2F3F5] bg-[#FAFAFB] px-5 py-3 text-xs">
              <label htmlFor="policy-lookup-user" className="font-medium text-[#4E5969]">
                选择要校验的企业成员：
              </label>
              <select
                id="policy-lookup-user"
                name="lookup_user_id"
                value={lookupUserId}
                onChange={(e) => {
                  setLookupUserId(e.target.value)
                  runLookup(e.target.value)
                }}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[#1D2129]"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.display_name}（{deptName(u.department_id)}）
                  </option>
                ))}
              </select>
              {evalResult && (
                <span className="ml-auto rounded-full bg-[#E6F4EE] px-2.5 py-0.5 font-medium text-[#065F46]">
                  最终可用：{evalResult.allowed_count} / {evalResult.total_count}
                </span>
              )}
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-5 text-xs">
              {(evalResult?.items || []).map((v) => {
                const badgeClass = v.allowed
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : v.reason_code === 'category_hidden'
                    ? 'border-orange-200 bg-orange-50 text-orange-700'
                    : v.reason_code === 'blocked_by_policy' || v.reason_code === 'scan_blocked'
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-[#E5E7EB] bg-[#F2F3F5] text-[#4E5969]'
                return (
                  <div
                    key={v.resource_id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3"
                  >
                    <div>
                      <div className="font-semibold text-[#1D2129]">{v.resource_name}</div>
                      {v.matched_policies.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {v.matched_policies.map((mp) => (
                            <span key={mp} className="rounded bg-[#F7F8FA] px-1.5 py-0.5 text-[10px] text-[#4E5969]">
                              命中：{mp}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badgeClass}`}>
                      {v.allowed ? <CheckCircle2 className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
                      {v.reason_label}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
