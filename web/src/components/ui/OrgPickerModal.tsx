import { useEffect, useMemo, useState } from 'react'
import { Building2, Check, Plus, Search, User, Users, X } from 'lucide-react'
import type { DepartmentItem, UserItem } from '../../lib/api'

export type OrgPickerMode = 'departments' | 'users' | 'both'

export interface OrgSelection {
  departmentIds: string[]
  userIds: string[]
}

interface OrgPickerModalProps {
  open: boolean
  onClose: () => void
  mode: OrgPickerMode
  multiple?: boolean
  title?: string
  subtitle?: string
  departments: DepartmentItem[]
  users?: UserItem[]
  selectedDepartmentIds?: string[]
  selectedUserIds?: string[]
  onConfirm: (selection: OrgSelection) => void
}

/**
 * Reusable Feishu/DingTalk-style 2-pane enterprise picker modal for selecting
 * departments and/or employees at scale (with search, department filter, and live selection summary).
 */
export function OrgPickerModal({
  open,
  onClose,
  mode,
  multiple = true,
  title,
  subtitle,
  departments,
  users = [],
  selectedDepartmentIds = [],
  selectedUserIds = [],
  onConfirm,
}: OrgPickerModalProps) {
  const [tab, setTab] = useState<'departments' | 'users'>(mode === 'users' ? 'users' : 'departments')
  const [query, setQuery] = useState('')
  const [deptFilter, setDeptFilter] = useState('')
  const [pickedDepts, setPickedDepts] = useState<string[]>(selectedDepartmentIds)
  const [pickedUsers, setPickedUsers] = useState<string[]>(selectedUserIds)

  useEffect(() => {
    if (open) {
      setTab(mode === 'users' ? 'users' : 'departments')
      setPickedDepts(selectedDepartmentIds)
      setPickedUsers(selectedUserIds)
      setQuery('')
      setDeptFilter('')
    }
  }, [open, mode, selectedDepartmentIds, selectedUserIds])

  const filteredDepts = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return departments
    return departments.filter((d) => d.name.toLowerCase().includes(q) || d.id.toLowerCase().includes(q))
  }, [departments, query])

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users.filter((u) => {
      if (deptFilter && u.department_id !== deptFilter) return false
      if (!q) return true
      return (
        u.display_name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.department_name || '').toLowerCase().includes(q)
      )
    })
  }, [users, deptFilter, query])

  if (!open) return null

  const toggleDept = (id: string) => {
    if (!multiple) {
      setPickedDepts([id])
      if (mode === 'both') setPickedUsers([])
      return
    }
    setPickedDepts((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const toggleUser = (id: string) => {
    if (!multiple) {
      setPickedUsers([id])
      if (mode === 'both') setPickedDepts([])
      return
    }
    setPickedUsers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const totalPicked =
    (mode !== 'users' ? pickedDepts.length : 0) + (mode !== 'departments' ? pickedUsers.length : 0)

  const resolvedTitle =
    title || (mode === 'departments' ? '选择部门' : mode === 'users' ? '选择成员' : '选择部门与成员')

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
      <div className="flex h-[min(620px,86vh)] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#F0F1F3] px-6 py-4">
          <div>
            <h3 className="text-sm font-semibold text-[#18181B]">{resolvedTitle}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-[#71717A]">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="关闭选择弹窗"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#8E95A2] transition hover:bg-[#F4F5F7] hover:text-[#18181B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Pane Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#F0F1F3] sm:grid-cols-12 sm:divide-x sm:divide-y-0">
          {/* Left: Browse & Search */}
          <div className="flex min-h-0 flex-col sm:col-span-7">
            <div className="space-y-2.5 border-b border-[#F0F1F3] p-4">
              {mode === 'both' && (
                <div className="inline-flex rounded-lg bg-[#F4F5F7] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setTab('departments')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                      tab === 'departments' ? 'bg-white text-[#0B7A56] shadow-2xs' : 'text-[#52525B]'
                    }`}
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    按部门 ({departments.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('users')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                      tab === 'users' ? 'bg-white text-[#0B7A56] shadow-2xs' : 'text-[#52525B]'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    按成员 ({users.length})
                  </button>
                </div>
              )}

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E95A2]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tab === 'departments' ? '搜索部门名称...' : '搜索成员姓名、账号或部门...'}
                  className="h-9 w-full rounded-lg border border-black/[0.1] bg-[#FAFAFB] pl-8 pr-8 text-xs text-[#18181B] outline-none focus:border-[#0D9468] focus:bg-white"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A1A1AA] hover:text-[#18181B]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {tab === 'users' && departments.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDeptFilter('')}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                      deptFilter === '' ? 'bg-[#0D9468] text-white' : 'bg-[#F4F5F7] text-[#52525B] hover:bg-[#EAECEF]'
                    }`}
                  >
                    全部部门
                  </button>
                  {departments.slice(0, 8).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDeptFilter(d.id)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                        deptFilter === d.id
                          ? 'bg-[#0D9468] text-white'
                          : 'bg-[#F4F5F7] text-[#52525B] hover:bg-[#EAECEF]'
                      }`}
                    >
                      {d.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
              {tab === 'departments' ? (
                filteredDepts.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[#A1A1AA]">未找到匹配部门</div>
                ) : (
                  <div className="space-y-1">
                    {multiple && filteredDepts.length > 1 && (
                      <div className="flex items-center justify-between px-2.5 pb-1 text-[11px] text-[#71717A]">
                        <span>共 {filteredDepts.length} 个部门</span>
                        <button
                          type="button"
                          onClick={() => {
                            const allIds = filteredDepts.map((d) => d.id)
                            const allSelected = allIds.every((id) => pickedDepts.includes(id))
                            if (allSelected) {
                              setPickedDepts((prev) => prev.filter((id) => !allIds.includes(id)))
                            } else {
                              setPickedDepts((prev) => Array.from(new Set([...prev, ...allIds])))
                            }
                          }}
                          className="font-medium text-[#0B7A56] hover:underline"
                        >
                          {filteredDepts.every((d) => pickedDepts.includes(d.id)) ? '取消全选' : '全选当前'}
                        </button>
                      </div>
                    )}
                    {filteredDepts.map((d) => {
                      const active = pickedDepts.includes(d.id)
                      const cnt = users.filter((u) => u.department_id === d.id && u.status !== 'disabled').length
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => toggleDept(d.id)}
                          className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs transition ${
                            active ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#18181B] hover:bg-[#F7F8FA]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                                active ? 'bg-[#0D9468] text-white' : 'bg-[#F4F5F7] text-[#52525B]'
                              }`}
                            >
                              <Building2 className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-medium">{d.name}</div>
                              {users.length > 0 && (
                                <div className="text-[10.5px] text-[#8E95A2]">{cnt} 名在职成员</div>
                              )}
                            </div>
                          </div>
                          <span
                            className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border ${
                              active ? 'border-[#0D9468] bg-[#0D9468] text-white' : 'border-black/[0.18] bg-white'
                            }`}
                          >
                            {active && <Check className="h-3 w-3" />}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )
              ) : filteredUsers.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#A1A1AA]">未找到匹配成员</div>
              ) : (
                <div className="space-y-1">
                  {filteredUsers.map((u) => {
                    const active = pickedUsers.includes(u.id)
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => toggleUser(u.id)}
                        className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition ${
                          active ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#18181B] hover:bg-[#F7F8FA]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                              active ? 'bg-[#0D9468] text-white' : 'bg-[#EEF2F6] text-[#3F3F46]'
                            }`}
                          >
                            {(u.display_name || u.username || '?').slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium">{u.display_name}</span>
                              <span className="font-mono text-[10.5px] text-[#8E95A2]">@{u.username}</span>
                            </div>
                            <div className="truncate text-[10.5px] text-[#8E95A2]">
                              {u.department_name || '总公司'}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border ${
                            active ? 'border-[#0D9468] bg-[#0D9468] text-white' : 'border-black/[0.18] bg-white'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Selected Summary */}
          <div className="flex min-h-0 flex-col bg-[#FAFAFB] sm:col-span-5">
            <div className="flex items-center justify-between border-b border-[#F0F1F3] px-4 py-3 text-xs">
              <span className="font-medium text-[#18181B]">已选择（{totalPicked}）</span>
              {totalPicked > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPickedDepts([])
                    setPickedUsers([])
                  }}
                  className="text-[11px] text-[#71717A] hover:text-rose-600"
                >
                  全部清空
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
              {totalPicked === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center text-xs text-[#A1A1AA]">
                  <Users className="mb-2 h-6 w-6 opacity-40" />
                  <span>从左侧勾选需要授权的对象</span>
                </div>
              ) : (
                <>
                  {mode !== 'users' &&
                    pickedDepts.map((id) => {
                      const d = departments.find((x) => x.id === id)
                      return (
                        <div
                          key={`d-${id}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.06] bg-white px-2.5 py-2 text-xs"
                        >
                          <span className="flex min-w-0 items-center gap-1.5 truncate text-[#18181B]">
                            <Building2 className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                            <span className="truncate font-medium">{d?.name || id}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setPickedDepts((prev) => prev.filter((x) => x !== id))}
                            className="rounded p-0.5 text-[#A1A1AA] hover:bg-[#F4F5F7] hover:text-rose-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )
                    })}
                  {mode !== 'departments' &&
                    pickedUsers.map((id) => {
                      const u = users.find((x) => x.id === id)
                      return (
                        <div
                          key={`u-${id}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-black/[0.06] bg-white px-2.5 py-2 text-xs"
                        >
                          <span className="flex min-w-0 items-center gap-1.5 truncate text-[#18181B]">
                            <User className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                            <span className="truncate font-medium">{u?.display_name || id}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setPickedUsers((prev) => prev.filter((x) => x !== id))}
                            className="rounded p-0.5 text-[#A1A1AA] hover:bg-[#F4F5F7] hover:text-rose-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )
                    })}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#F0F1F3] bg-white px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-black/[0.1] bg-white px-4 text-xs font-medium text-[#52525B] hover:bg-[#F4F5F7]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm({ departmentIds: pickedDepts, userIds: pickedUsers })
              onClose()
            }}
            className="h-8 rounded-lg bg-[#0D9468] px-4 text-xs font-medium text-white shadow-2xs hover:bg-[#0B7A56]"
          >
            确认选择{totalPicked > 0 ? ` (${totalPicked})` : ''}
          </button>
        </div>
      </div>
    </div>
  )
}

interface OrgPickerFieldProps {
  mode: OrgPickerMode
  multiple?: boolean
  departments: DepartmentItem[]
  users?: UserItem[]
  selectedDepartmentIds?: string[]
  selectedUserIds?: string[]
  onChange: (selection: OrgSelection) => void
  placeholder?: string
  buttonLabel?: string
  modalTitle?: string
  modalSubtitle?: string
}

/**
 * Compact tag-chip input trigger paired with OrgPickerModal.
 * Replaces sprawling inline checkbox grids for department / employee permissions.
 */
export function OrgPickerField({
  mode,
  multiple = true,
  departments,
  users = [],
  selectedDepartmentIds = [],
  selectedUserIds = [],
  onChange,
  placeholder = '暂未选择，点击右侧按钮挑选',
  buttonLabel,
  modalTitle,
  modalSubtitle,
}: OrgPickerFieldProps) {
  const [open, setOpen] = useState(false)

  const deptChips = selectedDepartmentIds.map((id) => ({
    id,
    name: departments.find((d) => d.id === id)?.name || id,
  }))
  const userChips = selectedUserIds.map((id) => ({
    id,
    name: users.find((u) => u.id === id)?.display_name || id,
  }))
  const hasAny = deptChips.length > 0 || userChips.length > 0

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-xs">
        {!hasAny && <span className="text-[11.5px] text-[#A1A1AA]">{placeholder}</span>}
        {deptChips.map((d) => (
          <span
            key={`dept-${d.id}`}
            className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-[#EEF7F3] px-2 py-0.5 text-[11px] font-medium text-[#0B7A56]"
          >
            <Building2 className="h-3 w-3" />
            {d.name}
            <button
              type="button"
              aria-label={`移除部门 ${d.name}`}
              onClick={() =>
                onChange({
                  departmentIds: selectedDepartmentIds.filter((x) => x !== d.id),
                  userIds: selectedUserIds,
                })
              }
              className="ml-0.5 text-[#0B7A56]/70 hover:text-rose-600"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {userChips.map((u) => (
          <span
            key={`user-${u.id}`}
            className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700"
          >
            <User className="h-3 w-3" />
            {u.name}
            <button
              type="button"
              aria-label={`移除成员 ${u.name}`}
              onClick={() =>
                onChange({
                  departmentIds: selectedDepartmentIds,
                  userIds: selectedUserIds.filter((x) => x !== u.id),
                })
              }
              className="ml-0.5 text-sky-600/70 hover:text-rose-600"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-dashed border-[#0D9468]/45 bg-[#F6FBF9] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] transition hover:border-[#0D9468] hover:bg-[#EEF7F3]"
        >
          <Plus className="h-3 w-3" />
          {buttonLabel || (mode === 'departments' ? '选择部门' : mode === 'users' ? '选择成员' : '选择部门/成员')}
        </button>
      </div>

      <OrgPickerModal
        open={open}
        onClose={() => setOpen(false)}
        mode={mode}
        multiple={multiple}
        title={modalTitle}
        subtitle={modalSubtitle}
        departments={departments}
        users={users}
        selectedDepartmentIds={selectedDepartmentIds}
        selectedUserIds={selectedUserIds}
        onConfirm={onChange}
      />
    </div>
  )
}
