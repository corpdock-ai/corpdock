import { useEffect, useMemo, useState } from 'react'
import { Button, Checkbox, Empty, Input, Modal, Select, Tabs, Tag } from 'antd'
import { ApartmentOutlined, CloseOutlined, PlusOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons'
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
 * Ant Design v6 2-pane enterprise picker modal for departments & employees.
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
  const [deptFilter, setDeptFilter] = useState<string>('')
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
    <Modal
      open={open}
      onCancel={onClose}
      width={760}
      destroyOnHidden
      title={
        <div>
          <div className="text-[15px] font-semibold text-[#1F2329]">{resolvedTitle}</div>
          {subtitle && <div className="mt-0.5 text-xs font-normal text-[#646A73]">{subtitle}</div>}
        </div>
      }
      footer={
        <div className="flex items-center justify-between">
          <span className="text-xs text-[#646A73]">已选择 {totalPicked} 项</span>
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>取消</Button>
            <Button
              type="primary"
              onClick={() => {
                onConfirm({ departmentIds: pickedDepts, userIds: pickedUsers })
                onClose()
              }}
            >
              确认选择{totalPicked > 0 ? ` (${totalPicked})` : ''}
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid h-[440px] grid-cols-12 overflow-hidden rounded-md border border-[#E5E7EB]">
        {/* Left selection pane */}
        <div className="col-span-7 flex min-h-0 flex-col border-r border-[#EFEFF2] bg-white">
          <div className="border-b border-[#EFEFF2] px-3 pt-2 pb-2.5">
            {mode === 'both' && (
              <Tabs
                size="small"
                activeKey={tab}
                onChange={(k) => setTab(k as 'departments' | 'users')}
                className="mb-2"
                items={[
                  { key: 'departments', label: `部门 (${departments.length})` },
                  { key: 'users', label: `成员 (${users.length})` },
                ]}
              />
            )}
            <div className="flex items-center gap-2">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                prefix={<SearchOutlined className="text-[#8F959E]" />}
                placeholder={tab === 'departments' ? '搜索部门名称...' : '搜索姓名、账号或邮箱...'}
                allowClear
              />
              {tab === 'users' && departments.length > 0 && (
                <Select
                  value={deptFilter || undefined}
                  onChange={(v) => setDeptFilter(v || '')}
                  placeholder="全部部门"
                  allowClear
                  className="w-[130px] shrink-0"
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                />
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {tab === 'departments' ? (
              filteredDepts.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无匹配部门" className="my-12" />
              ) : (
                <div className="space-y-0.5">
                  {filteredDepts.map((d) => {
                    const checked = pickedDepts.includes(d.id)
                    return (
                      <div
                        key={d.id}
                        onClick={() => toggleDept(d.id)}
                        className={`flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-[13px] transition ${
                          checked ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#1F2329] hover:bg-[#F5F6F8]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Checkbox checked={checked} />
                          <ApartmentOutlined className="text-[#646A73]" />
                          <span className="truncate font-medium">{d.name}</span>
                        </div>
                        {typeof (d as { member_count?: number }).member_count === 'number' && (
                          <span className="shrink-0 text-xs text-[#8F959E]">
                            {(d as { member_count?: number }).member_count} 人
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            ) : filteredUsers.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无匹配成员" className="my-12" />
            ) : (
              <div className="space-y-0.5">
                {filteredUsers.map((u) => {
                  const checked = pickedUsers.includes(u.id)
                  return (
                    <div
                      key={u.id}
                      onClick={() => toggleUser(u.id)}
                      className={`flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-[13px] transition ${
                        checked ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#1F2329] hover:bg-[#F5F6F8]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Checkbox checked={checked} />
                        <UserOutlined className="text-[#646A73]" />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{u.display_name || u.username}</div>
                          <div className="truncate text-[11px] text-[#8F959E]">
                            {u.department_name || '未分配部门'} · @{u.username}
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right selected summary pane */}
        <div className="col-span-5 flex min-h-0 flex-col bg-[#FAFAFB]">
          <div className="flex items-center justify-between border-b border-[#EFEFF2] px-3 py-2.5 text-xs">
            <span className="font-medium text-[#1F2329]">已选列表 ({totalPicked})</span>
            {totalPicked > 0 && (
              <Button
                type="link"
                size="small"
                danger
                className="h-auto p-0 text-xs"
                onClick={() => {
                  setPickedDepts([])
                  setPickedUsers([])
                }}
              >
                清空
              </Button>
            )}
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
            {totalPicked === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="从左侧勾选部门或成员" className="my-12" />
            ) : (
              <>
                {mode !== 'users' &&
                  pickedDepts.map((id) => {
                    const d = departments.find((x) => x.id === id)
                    return (
                      <div
                        key={`d-${id}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate text-[#1F2329]">
                          <ApartmentOutlined className="text-[#0D9468]" />
                          <span className="truncate">{d?.name || id}</span>
                        </span>
                        <CloseOutlined
                          className="cursor-pointer text-[11px] text-[#8F959E] hover:text-[#DC2626]"
                          onClick={() => setPickedDepts((prev) => prev.filter((x) => x !== id))}
                        />
                      </div>
                    )
                  })}
                {mode !== 'departments' &&
                  pickedUsers.map((id) => {
                    const u = users.find((x) => x.id === id)
                    return (
                      <div
                        key={`u-${id}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate text-[#1F2329]">
                          <UserOutlined className="text-[#2563EB]" />
                          <span className="truncate">{u?.display_name || id}</span>
                        </span>
                        <CloseOutlined
                          className="cursor-pointer text-[11px] text-[#8F959E] hover:text-[#DC2626]"
                          onClick={() => setPickedUsers((prev) => prev.filter((x) => x !== id))}
                        />
                      </div>
                    )
                  })}
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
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
 * Ant Design v6 tag-chip selector paired with OrgPickerModal.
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
      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs">
        {!hasAny && <span className="text-xs text-[#8F959E]">{placeholder}</span>}
        {deptChips.map((d) => (
          <Tag
            key={`dept-${d.id}`}
            color="success"
            closable
            icon={<ApartmentOutlined />}
            className="m-0"
            onClose={() =>
              onChange({
                departmentIds: selectedDepartmentIds.filter((x) => x !== d.id),
                userIds: selectedUserIds,
              })
            }
          >
            {d.name}
          </Tag>
        ))}
        {userChips.map((u) => (
          <Tag
            key={`user-${u.id}`}
            color="blue"
            closable
            icon={<UserOutlined />}
            className="m-0"
            onClose={() =>
              onChange({
                departmentIds: selectedDepartmentIds,
                userIds: selectedUserIds.filter((x) => x !== u.id),
              })
            }
          >
            {u.name}
          </Tag>
        ))}
        <Button
          size="small"
          type="dashed"
          icon={<PlusOutlined />}
          className="ml-auto"
          onClick={() => setOpen(true)}
        >
          {buttonLabel || (mode === 'departments' ? '选择部门' : mode === 'users' ? '选择成员' : '选择部门/成员')}
        </Button>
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
