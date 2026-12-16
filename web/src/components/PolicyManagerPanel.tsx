import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  StopOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons'
import { DepartmentItem, UserItem, apiJSON } from '../lib/api'
import { FilterToolbar, OrgPickerField, SurfaceCard, Switch } from './ui'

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
  const [messageApi, contextHolder] = message.useMessage()
  const [policies, setPolicies] = useState<ResourcePolicyItem[]>([])
  const [filterType, setFilterType] = useState<'all' | 'restrict' | 'block'>('all')
  const [keyword, setKeyword] = useState('')
  const [policyPage, setPolicyPage] = useState(1)
  const [policyPageSize, setPolicyPageSize] = useState(10)

  // Create / Edit modal
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pName, setPName] = useState('')
  const [pType, setPType] = useState<'restrict' | 'block'>('restrict')
  const [pTargets, setPTargets] = useState<string[]>([])
  const [pDepts, setPDepts] = useState<string[]>([])
  const [pUsers, setPUsers] = useState<string[]>([])
  const [pDesc, setPDesc] = useState('')
  const [saving, setSaving] = useState(false)

  // Real-time Permission Lookup Modal
  const [showLookup, setShowLookup] = useState(false)
  const [lookupUserId, setLookupUserId] = useState('user-sales1')
  const [evalResult, setEvalResult] = useState<{
    user_name: string
    department_id: string
    allowed_count: number
    total_count: number
    items: EvalVerdict[]
  } | null>(null)

  function notify(msg: string, type: 'success' | 'warning' | 'error' = 'success') {
    messageApi[type](msg)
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
      notify('请填写策略名称、至少一个目标资源以及至少一个生效部门或成员', 'warning')
      return
    }
    setSaving(true)
    try {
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
    } catch (e: any) {
      notify('保存策略失败：' + (e?.message || '请稍后重试'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function togglePolicy(p: ResourcePolicyItem) {
    try {
      await apiJSON(`/api/v1/policies/${p.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !p.enabled }),
      })
      notify(p.enabled ? '已停用策略' : '已启用策略')
      loadPolicies()
    } catch (err: any) {
      notify(err?.message || '切换策略状态失败', 'error')
    }
  }

  async function deletePolicy(id: string) {
    try {
      await apiJSON(`/api/v1/policies/${id}`, { method: 'DELETE' })
      notify('策略已删除')
      loadPolicies()
    } catch (err: any) {
      notify(err?.message || '删除策略失败', 'error')
    }
  }

  async function runLookup(uid?: string) {
    const target = uid || lookupUserId
    try {
      const res = await apiJSON<any>(
        `/api/v1/policies/evaluate?resource_type=${resourceType}&user_id=${encodeURIComponent(target)}`,
      )
      setEvalResult(res)
    } catch (err: any) {
      notify(err?.message || '权限生效评估失败', 'error')
    }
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

  const columns: ColumnsType<ResourcePolicyItem> = [
    {
      title: '类型',
      dataIndex: 'policy_type',
      width: 100,
      render: (t: 'restrict' | 'block') =>
        t === 'block' ? (
          <Tag color="error" variant="filled">
            屏蔽策略
          </Tag>
        ) : (
          <Tag color="success" variant="filled">
            限定策略
          </Tag>
        ),
    },
    {
      title: '策略名称',
      dataIndex: 'name',
      width: 220,
      render: (_: any, p) => (
        <div>
          <div className="font-medium text-[#1F2329]">{p.name}</div>
          {p.description && <div className="text-xs text-[#646A73]">{p.description}</div>}
        </div>
      ),
    },
    {
      title: `关联${resourceLabel}`,
      dataIndex: 'target_resource_ids',
      render: (ids: string[]) => (
        <div className="flex flex-wrap gap-1">
          {(ids || []).map((tid) => (
            <Tag key={tid} variant="filled" className="m-0">
              {resName(tid)}
            </Tag>
          ))}
        </div>
      ),
    },
    {
      title: '作用范围（部门 / 成员）',
      key: 'scope',
      render: (_: any, p) => (
        <div className="flex flex-wrap gap-1">
          {(p.scope_dept_ids || []).map((did) => (
            <Tag key={did} color="success" variant="filled" className="m-0">
              部门: {deptName(did)}
            </Tag>
          ))}
          {(p.scope_user_ids || []).map((uid) => (
            <Tag key={uid} color="gold" variant="filled" className="m-0">
              成员: {userName(uid)}
            </Tag>
          ))}
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      width: 120,
      render: (_: any, p) => (
        <Space size={8}>
          <Switch
            size="sm"
            checked={p.enabled}
            onChange={() => togglePolicy(p)}
            ariaLabel={`切换策略 ${p.name} 启用状态`}
          />
          <span className={`text-xs ${p.enabled ? 'text-[#0B7A56]' : 'text-[#8F959E]'}`}>
            {p.enabled ? '生效中' : '已暂停'}
          </span>
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      align: 'right',
      render: (_: any, p) => (
        <Space size={4}>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(p)}>
            编辑
          </Button>
          <Popconfirm
            title="确认删除该策略？"
            description="删除后该策略将立即停止生效。"
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => deletePolicy(p.id)}
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      {contextHolder}

      {/* Enterprise Rule Banner */}
      <Alert
        type="info"
        showIcon
        icon={<SafetyCertificateOutlined />}
        title={`${resourceLabel}下发策略优先级规则`}
        description={
          <div className="grid gap-1 text-xs text-[#4E5969] md:grid-cols-2">
            <div>
              <span className="font-semibold text-[#0B7A56]">限定策略（排他白名单）</span>：范围内成员
              <span className="font-medium text-[#1F2329]">仅可使用</span>所选{resourceLabel}，多条限定取交集。
            </div>
            <div>
              <span className="font-semibold text-[#CF1322]">屏蔽策略（黑名单优先）</span>：范围内成员
              <span className="font-medium text-[#1F2329]">禁止使用</span>所选{resourceLabel}，屏蔽优先级高于限定。
            </div>
          </div>
        }
      />

      {/* Action Bar */}
      <FilterToolbar
        left={
          <>
            <Input
              id="policy-search-keyword"
              name="policy_keyword"
              aria-label="按策略名称搜索"
              allowClear
              prefix={<SearchOutlined className="text-[#8F959E]" />}
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPolicyPage(1)
              }}
              placeholder="按策略名称搜索..."
              className="w-56"
            />
            <Segmented
              value={filterType}
              onChange={(v) => {
                setFilterType(v as 'all' | 'restrict' | 'block')
                setPolicyPage(1)
              }}
              options={[
                { value: 'all', label: `全部 (${policies.length})` },
                { value: 'restrict', label: '限定策略' },
                { value: 'block', label: '屏蔽策略' },
              ]}
            />
          </>
        }
        right={
          <>
            <Button
              icon={<UserSwitchOutlined />}
              onClick={() => {
                setShowLookup(true)
                runLookup(lookupUserId)
              }}
            >
              权限查询
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新建策略
            </Button>
          </>
        }
      />

      {/* Policies Table */}
      <SurfaceCard bodyPadding={0}>
        <Table<ResourcePolicyItem>
          rowKey="id"
          size="small"
          columns={columns}
          dataSource={filtered}
          scroll={{ x: 860 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={`暂未配置${resourceLabel}下发策略（未命中任何策略的员工默认按各资源「可见范围」放行）。`}
              />
            ),
          }}
          pagination={
            filtered.length > 0
              ? {
                  current: policyPage,
                  pageSize: policyPageSize,
                  total: filtered.length,
                  showSizeChanger: true,
                  pageSizeOptions: ['10', '20', '50'],
                  showTotal: (t) => `共 ${t} 条策略`,
                  onChange: (p, ps) => {
                    setPolicyPage(p)
                    setPolicyPageSize(ps)
                  },
                }
              : false
          }
        />
      </SurfaceCard>

      {/* Create / Edit Policy Modal */}
      <Modal
        open={showModal}
        destroyOnHidden
        width={640}
        title={editingId ? `编辑${resourceLabel}下发策略` : `新建${resourceLabel}下发策略`}
        onCancel={() => setShowModal(false)}
        onOk={savePolicy}
        confirmLoading={saving}
        okText="保存策略并立即生效"
        cancelText="取消"
        styles={{ body: { maxHeight: '70vh', overflowY: 'auto', paddingTop: 12 } }}
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="policy-modal-name" className="mb-1.5 block font-medium text-[#1F2329]">
                策略名称
              </label>
              <Input
                id="policy-modal-name"
                name="policy_name"
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder={`例如：销售部仅开放基础${resourceLabel}`}
              />
            </div>
            <div>
              <label htmlFor="policy-modal-type" className="mb-1.5 block font-medium text-[#1F2329]">
                策略类型
              </label>
              <Select
                id="policy-modal-type"
                className="w-full"
                value={pType}
                onChange={(val) => setPType(val)}
                options={[
                  { value: 'restrict', label: '限定策略（仅允许所选项，其余全部禁止）' },
                  { value: 'block', label: '屏蔽策略（禁止所选项，优先级最高）' },
                ]}
              />
            </div>
          </div>

          <div>
            <label htmlFor="policy-modal-desc" className="mb-1.5 block font-medium text-[#1F2329]">
              说明（可选）
            </label>
            <Input
              id="policy-modal-desc"
              name="policy_description"
              value={pDesc}
              onChange={(e) => setPDesc(e.target.value)}
              placeholder="说明配置此权限规则的业务背景"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between font-medium text-[#1F2329]">
              <span>选择目标{resourceLabel}</span>
              <Typography.Text type="secondary" className="text-xs">
                已选 {pTargets.length} 个
              </Typography.Text>
            </div>
            <div className="max-h-40 overflow-y-auto rounded-md bg-[#F8F9FB] p-3">
              <Checkbox.Group
                value={pTargets}
                onChange={(vals) => setPTargets(vals as string[])}
                className="flex flex-wrap gap-2"
              >
                {resources.map((r) => (
                  <Checkbox key={r.id} value={r.id} className="m-0 rounded-md bg-white px-2.5 py-1">
                    {r.name}
                  </Checkbox>
                ))}
              </Checkbox.Group>
            </div>
          </div>

          <div>
            <div className="mb-1.5 block font-medium text-[#1F2329]">
              生效部门与成员（支持弹窗搜索多选）
            </div>
            <OrgPickerField
              mode="both"
              departments={departments}
              users={users}
              selectedDepartmentIds={pDepts}
              selectedUserIds={pUsers}
              onChange={(sel) => {
                setPDepts(sel.departmentIds)
                setPUsers(sel.userIds)
              }}
              modalTitle={`选择策略生效范围（${resourceLabel}）`}
              modalSubtitle="可同时按部门或指定员工多选，保存后全端即时生效"
            />
          </div>
        </div>
      </Modal>

      {/* Live Permission Lookup Modal */}
      <Modal
        open={showLookup}
        destroyOnHidden
        width={720}
        footer={null}
        title={
          <Space size={8}>
            <UserSwitchOutlined className="text-[#0D9468]" />
            <span>{resourceLabel}权限实时查询（模拟校验）</span>
          </Space>
        }
        onCancel={() => setShowLookup(false)}
        styles={{ body: { paddingTop: 12 } }}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-[#F8F9FB] px-3.5 py-2.5">
            <Space size={8} wrap>
              <span className="text-xs font-medium text-[#4E5969]">选择要校验的企业成员：</span>
              <Select
                id="policy-lookup-user"
                showSearch
                optionFilterProp="label"
                className="w-60"
                value={lookupUserId}
                onChange={(val) => {
                  setLookupUserId(val)
                  runLookup(val)
                }}
                options={users.map((u) => ({
                  value: u.id,
                  label: `${u.display_name}（${deptName(u.department_id)}）`,
                }))}
              />
            </Space>
            {evalResult && (
              <Tag color="success" variant="filled">
                最终可用：{evalResult.allowed_count} / {evalResult.total_count}
              </Tag>
            )}
          </div>

          <Table<EvalVerdict>
            rowKey="resource_id"
            size="small"
            pagination={false}
            scroll={{ y: 380 }}
            dataSource={evalResult?.items || []}
            locale={{
              emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可校验资源" />,
            }}
            columns={[
              {
                title: resourceLabel,
                dataIndex: 'resource_name',
                render: (_: any, v) => (
                  <div>
                    <div className="font-medium text-[#1F2329]">{v.resource_name}</div>
                    {v.matched_policies.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {v.matched_policies.map((mp) => (
                          <Tag key={mp} variant="filled" className="m-0 text-[11px]">
                            命中：{mp}
                          </Tag>
                        ))}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                title: '校验结论',
                dataIndex: 'reason_label',
                width: 180,
                align: 'right',
                render: (_: any, v) => {
                  const color = v.allowed
                    ? 'success'
                    : v.reason_code === 'category_hidden'
                      ? 'warning'
                      : v.reason_code === 'blocked_by_policy' || v.reason_code === 'scan_blocked'
                        ? 'error'
                        : 'default'
                  return (
                    <Tag
                      color={color}
                      variant="filled"
                      icon={v.allowed ? <CheckCircleOutlined /> : <StopOutlined />}
                    >
                      {v.reason_label}
                    </Tag>
                  )
                },
              },
            ]}
          />
        </div>
      </Modal>
    </div>
  )
}
