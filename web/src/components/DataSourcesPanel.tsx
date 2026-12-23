import { useEffect, useMemo, useState } from 'react'
import { useConfirmAction } from '../lib/confirmDialog'
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  Download,
  Lock,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Table2,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react'
import { DepartmentItem, apiJSON } from '../lib/api'
import { PageHeader, SurfaceCard } from './ui'

interface SQLSchemaTableItem {
  schema: string
  table: string
  columns: string[]
}

interface SQLQueryResultData {
  columns: string[]
  rows: Array<Record<string, any>>
  row_count: number
  truncated?: boolean
  duration_ms: number
}

interface SQLDataSourceItem {
  id: string
  name: string
  driver: string
  masked_dsn: string
  description: string
  allowed_dept_ids: string[]
  allowed_tables: string[]
  max_rows: number
  timeout_sec: number
  enabled: boolean
  last_status: string
  last_tested_at?: string
}

interface Props {
  departments: DepartmentItem[]
  currentUserRole?: string
}

export default function DataSourcesPanel({ departments, currentUserRole }: Props) {
  const confirmAction = useConfirmAction()
  const canManageDS = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [items, setItems] = useState<SQLDataSourceItem[]>([])
  const [name, setName] = useState('')
  const [dsn, setDsn] = useState('')
  const [desc, setDesc] = useState('')
  const [tablesInput, setTablesInput] = useState('')
  const [selectedDepts, setSelectedDepts] = useState<string[]>(['dept-root'])
  const [maxRows, setMaxRows] = useState(100)
  const [timeoutSec, setTimeoutSec] = useState(10)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState('')
  const [testMap, setTestMap] = useState<Record<string, { ok: boolean; message: string; tables?: string[] }>>({})
  const [testingId, setTestingId] = useState('')

  // Read-only SQL Workbench Modal
  const [consoleDS, setConsoleDS] = useState<SQLDataSourceItem | null>(null)
  const [schemaTables, setSchemaTables] = useState<SQLSchemaTableItem[]>([])
  const [schemaLoading, setSchemaLoading] = useState(false)
  const [schemaFilter, setSchemaFilter] = useState('')
  const [sqlText, setSqlText] = useState('SELECT current_database() AS database_name, version() AS pg_version;')
  const [queryRunning, setQueryRunning] = useState(false)
  const [queryResult, setQueryResult] = useState<SQLQueryResultData | null>(null)
  const [queryError, setQueryError] = useState('')
  const [sqlHistory, setSqlHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('corpdock_sql_history_v1')
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })

  function pushSqlHistory(q: string) {
    const clean = q.trim()
    if (!clean) return
    setSqlHistory((prev) => {
      const next = [clean, ...prev.filter((x) => x !== clean)].slice(0, 8)
      try {
        localStorage.setItem('corpdock_sql_history_v1', JSON.stringify(next))
      } catch {}
      return next
    })
  }

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 4000)
  }

  async function load() {
    try {
      const res = await apiJSON<{ items: SQLDataSourceItem[] }>('/api/v1/datasources')
      setItems(res.items || [])
    } catch {}
  }

  useEffect(() => {
    load()
  }, [])

  function deptLabel(id: string) {
    return departments.find((d) => d.id === id)?.name || id
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !dsn.trim()) {
      notify('请填写数据源名称与只读连接串 (DSN)')
      return
    }
    setSaving(true)
    try {
      const allowedTables = tablesInput
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      await apiJSON('/api/v1/datasources', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          driver: 'postgres',
          dsn: dsn.trim(),
          description: desc.trim(),
          allowed_dept_ids: selectedDepts.length > 0 ? selectedDepts : ['dept-root'],
          allowed_tables: allowedTables,
          max_rows: maxRows,
          timeout_sec: timeoutSec,
        }),
      })
      setName('')
      setDsn('')
      setDesc('')
      setTablesInput('')
      notify('只读数据源已加密托管并可供 Agent 通过 database_query 安全查询')
      load()
    } catch (err: any) {
      notify('新增失败：' + (err?.message || err))
    } finally {
      setSaving(false)
    }
  }

  async function handleTest(id: string) {
    setTestingId(id)
    try {
      const res = await apiJSON<{ ok: boolean; message?: string; error?: string; tables?: string[] }>(
        `/api/v1/datasources/${id}/test`,
        { method: 'POST' },
      )
      setTestMap((p) => ({
        ...p,
        [id]: { ok: res.ok, message: res.ok ? res.message || '连通成功' : res.error || '连接失败', tables: res.tables },
      }))
      load()
    } catch (err: any) {
      setTestMap((p) => ({ ...p, [id]: { ok: false, message: err?.message || '测试异常' } }))
    } finally {
      setTestingId('')
    }
  }

  async function handleDelete(item: SQLDataSourceItem) {
    if (!(await confirmAction({ title: `确认删除只读数据源「${item.name}」？` }))) return
    try {
      await apiJSON(`/api/v1/datasources/${item.id}`, { method: 'DELETE' })
      notify('已删除只读数据源')
      load()
    } catch (e: any) {
      notify(`删除数据源失败：${e?.message || '请检查权限'}`)
    }
  }

  async function openConsole(ds: SQLDataSourceItem) {
    setConsoleDS(ds)
    setSchemaTables([])
    setSchemaFilter('')
    setQueryResult(null)
    setQueryError('')
    setSqlText('SELECT current_database() AS database_name, current_user AS db_user, NOW() AS server_time;')
    setSchemaLoading(true)
    try {
      const res = await apiJSON<{ ok: boolean; tables?: SQLSchemaTableItem[]; error?: string }>(
        `/api/v1/datasources/${ds.id}/schema`,
      )
      if (res.ok && Array.isArray(res.tables)) {
        setSchemaTables(res.tables)
        if (res.tables.length > 0) {
          const first = res.tables[0]
          setSqlText(`SELECT * FROM ${first.table} LIMIT 20;`)
        }
      } else if (res.error) {
        setQueryError(res.error)
      }
    } catch (e: any) {
      setQueryError(e?.message || '拉取表结构失败')
    } finally {
      setSchemaLoading(false)
    }
  }

  async function runReadOnlySQL(overrideSQL?: string) {
    if (!consoleDS) return
    const targetSQL = (overrideSQL ?? sqlText).trim()
    if (!targetSQL) return
    setQueryRunning(true)
    setQueryError('')
    try {
      const res = await apiJSON<SQLQueryResultData & { ok: boolean; error?: string }>(
        `/api/v1/datasources/${consoleDS.id}/query`,
        { method: 'POST', body: JSON.stringify({ sql: targetSQL }) },
      )
      setQueryResult(res)
      pushSqlHistory(targetSQL)
    } catch (e: any) {
      setQueryResult(null)
      setQueryError(e?.message || 'SQL 执行失败')
    } finally {
      setQueryRunning(false)
    }
  }

  function exportQueryCSV() {
    if (!queryResult || queryResult.columns.length === 0) return
    const esc = (v: any) => {
      const raw = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
      const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const header = queryResult.columns.map(esc).join(',')
    const lines = queryResult.rows.map((row) => queryResult.columns.map((c) => esc(row[c])).join(','))
    const csv = '\uFEFF' + [header, ...lines].join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-sql-${consoleDS?.id || 'result'}.csv`
    a.click()
    URL.revokeObjectURL(url)
    notify(`已导出 ${queryResult.row_count} 行查询结果 CSV`)
  }

  const columns: ColumnsType<SQLDataSourceItem> = [
    {
      title: '数据源',
      key: 'name',
      render: (_, ds) => {
        const tr = testMap[ds.id]
        return (
          <div className="min-w-[200px] space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-[#1F2329]">{ds.name}</span>
              <Tag variant="filled" className="m-0 font-mono text-[10px] uppercase">
                {ds.driver}
              </Tag>
              <Tag
                variant="filled"
                color={
                  ds.last_status === 'online'
                    ? 'success'
                    : ds.last_status === 'error'
                      ? 'error'
                      : 'default'
                }
                className="m-0 text-[11px]"
              >
                {ds.last_status === 'online' ? '只读在线' : ds.last_status === 'error' ? '连接异常' : '待检测'}
              </Tag>
            </div>
            <div className="truncate font-mono text-[11px] text-[#8F959E]">{ds.masked_dsn}</div>
            {ds.description && <div className="text-xs text-[#646A73]">{ds.description}</div>}
            {tr && (
              <div
                className={`mt-1.5 rounded-md px-2.5 py-1.5 text-[11px] ${
                  tr.ok ? 'bg-[#EDF7F3] text-[#0B7A56]' : 'bg-rose-50 text-rose-700'
                }`}
              >
                <div className="font-medium">{tr.message}</div>
                {tr.tables && tr.tables.length > 0 && (
                  <div className="mt-0.5 truncate font-mono text-[10px] opacity-85">
                    已发现授权表：{tr.tables.slice(0, 12).join(', ')}
                    {tr.tables.length > 12 ? ` 等 ${tr.tables.length} 张` : ''}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      },
    },
    {
      title: '可见部门',
      key: 'depts',
      width: 200,
      render: (_, ds) => (
        <div className="flex flex-wrap gap-1">
          {ds.allowed_dept_ids.map((id) => (
            <Tag key={id} variant="filled" color="success" className="m-0 inline-flex items-center gap-1 text-[11px]">
              <Lock className="h-2.5 w-2.5" />
              {deptLabel(id)}
            </Tag>
          ))}
        </div>
      ),
    },
    {
      title: '只读护栏',
      key: 'limits',
      width: 240,
      render: (_, ds) => (
        <div className="space-y-1 text-xs">
          <div className="font-mono text-[#4E5969]">
            上限 {ds.max_rows} 行 · 超时 {ds.timeout_sec}s
          </div>
          <div className="truncate font-mono text-[11px] text-[#8F959E]">
            {ds.allowed_tables.length > 0 ? `白名单: ${ds.allowed_tables.join(', ')}` : '全部公开表'}
          </div>
        </div>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 220,
      align: 'right',
      render: (_, ds) => (
        <Space size={6}>
          <Tooltip title="打开只读 SQL 探索工作台与表结构浏览器">
            <Button
              size="small"
              icon={<Terminal className="h-3.5 w-3.5 text-[#0D9468]" />}
              onClick={() => openConsole(ds)}
            >
              SQL 试查
            </Button>
          </Tooltip>
          <Button
            size="small"
            loading={testingId === ds.id}
            icon={<Zap className="h-3.5 w-3.5 text-[#0D9468]" />}
            onClick={() => handleTest(ds.id)}
          >
            {testingId === ds.id ? '探测中' : '真测'}
          </Button>
          {canManageDS && (
            <Tooltip title="删除数据源">
              <Button
                size="small"
                type="text"
                danger
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => handleDelete(ds)}
              />
            </Tooltip>
          )}
        </Space>
      ),
    },
  ]

  const resultColumns: ColumnsType<Record<string, any>> = useMemo(() => {
    if (!queryResult) return []
    return queryResult.columns.map((col) => ({
      title: <span className="font-mono text-xs">{col}</span>,
      dataIndex: col,
      key: col,
      ellipsis: true,
      width: 180,
      render: (val: any) => {
        const str =
          val === null || val === undefined
            ? 'NULL'
            : typeof val === 'object'
              ? JSON.stringify(val)
              : String(val)
        return (
          <Tooltip title={str}>
            <span
              className={`font-mono text-[11px] ${
                val === null || val === undefined ? 'italic text-[#9CA3AF]' : 'text-[#1F2329]'
              }`}
            >
              {str}
            </span>
          </Tooltip>
        )
      },
    }))
  }, [queryResult])

  const filteredSchemaTables = schemaTables.filter(
    (t) =>
      !schemaFilter.trim() ||
      t.table.toLowerCase().includes(schemaFilter.toLowerCase()) ||
      t.columns.some((c) => c.toLowerCase().includes(schemaFilter.toLowerCase())),
  )

  return (
    <div className="dock-page">
      <PageHeader
        className="mb-0"
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>只读 SQL 数据源</span>
            <Tag variant="filled" color="success" className="m-0 inline-flex items-center gap-1 font-normal text-xs">
              <ShieldCheck className="h-3 w-3" />
              AES-256 托管 · 强制只读事务
            </Tag>
          </span>
        }
        subtitle={
          <span>
            供助手 <code className="rounded bg-[#EAECEF] px-1.5 py-0.5 font-mono text-[11px] text-[#1F2329]">database_query</code> 安全查询外部业务库，零密码进模型与沙箱。
          </span>
        }
      />

      {toast && (
        <Alert
          type={toast.startsWith('新增失败') ? 'error' : 'success'}
          showIcon
          closable
          onClose={() => setToast('')}
          title={toast}
        />
      )}

      {/* Create Form (Admins only) */}
      {canManageDS && (
        <SurfaceCard
          title="登记新的 PostgreSQL 只读业务库"
          extra={
            <Tag variant="filled" color="success" className="m-0 inline-flex items-center gap-1 text-[11px]">
              <ShieldCheck className="h-3 w-3" />
              强制 BEGIN TRANSACTION READ ONLY
            </Tag>
          }
        >
          <form onSubmit={handleCreate} className="space-y-4 text-xs">
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <label htmlFor="ds-name" className="mb-1 block font-medium text-[#4E5969]">
                  数据源名称 *
                </label>
                <Input
                  id="ds-name"
                  name="ds_name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="如：ERP 销售订单只读从库"
                />
              </div>
              <div className="md:col-span-8">
                <label htmlFor="ds-dsn" className="mb-1 block font-medium text-[#4E5969]">
                  PostgreSQL DSN 连接串 *（AES-256-GCM 加密存库）
                </label>
                <Input.Password
                  id="ds-dsn"
                  name="ds_dsn"
                  autoComplete="new-password"
                  value={dsn}
                  onChange={(e) => setDsn(e.target.value)}
                  placeholder="postgres://readonly_user:pass@10.0.1.8:5432/erp_prod?sslmode=disable"
                  className="font-mono"
                />
              </div>
              <div className="md:col-span-5">
                <label htmlFor="ds-desc" className="mb-1 block font-medium text-[#4E5969]">
                  业务说明（帮 Agent 判断何时查询此库）
                </label>
                <Input
                  id="ds-desc"
                  name="ds_desc"
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder="包含每日订单、客户余额、库存台账等实时业务数据"
                />
              </div>
              <div className="md:col-span-4">
                <label htmlFor="ds-tables" className="mb-1 block font-medium text-[#4E5969]">
                  表白名单（逗号分隔，留空允许全部非系统表）
                </label>
                <Input
                  id="ds-tables"
                  name="ds_tables"
                  value={tablesInput}
                  onChange={(e) => setTablesInput(e.target.value)}
                  placeholder="orders, customers, inventory"
                  className="font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 md:col-span-3">
                <div>
                  <label htmlFor="ds-max-rows" className="mb-1 block font-medium text-[#4E5969]">
                    最大返回行
                  </label>
                  <InputNumber
                    id="ds-max-rows"
                    name="ds_max_rows"
                    min={10}
                    max={200}
                    value={maxRows}
                    onChange={(val) => setMaxRows(Number(val) || 100)}
                    className="w-full font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="ds-timeout" className="mb-1 block font-medium text-[#4E5969]">
                    超时 (秒)
                  </label>
                  <InputNumber
                    id="ds-timeout"
                    name="ds_timeout"
                    min={2}
                    max={30}
                    value={timeoutSec}
                    onChange={(val) => setTimeoutSec(Number(val) || 10)}
                    className="w-full font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F0F2F5] pt-3">
              <div className="flex min-w-[260px] flex-1 flex-wrap items-center gap-2">
                <span className="shrink-0 font-medium text-[#4E5969]">部门可见权限：</span>
                <Select
                  mode="multiple"
                  value={selectedDepts}
                  onChange={(vals) => setSelectedDepts(vals.length > 0 ? vals : ['dept-root'])}
                  placeholder="选择可见部门"
                  className="min-w-[240px] max-w-md flex-1"
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                />
              </div>
              <Button
                type="primary"
                htmlType="submit"
                loading={saving}
                disabled={!name.trim() || !dsn.trim()}
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                {saving ? '加密保存中...' : '加密登记只读数据源'}
              </Button>
            </div>
          </form>
        </SurfaceCard>
      )}

      {/* Registered Data Sources Table */}
      <Card
        variant="outlined"
        className="border-[#EAECEF]"
        styles={{ body: { padding: 0 } }}
      >
        <Table
          rowKey="id"
          columns={columns}
          dataSource={items}
          size="middle"
          pagination={items.length > 10 ? { pageSize: 10 } : false}
          locale={{
            emptyText: (
              <Empty
                description="尚未登记外部只读 SQL 数据源。在上方填入只读从库 PostgreSQL DSN 后，授权部门员工即可在对话中直接让 Agent 查实时业务数据。"
              />
            ),
          }}
        />
      </Card>

      {/* Read-Only SQL Explorer & CSV Export Modal */}
      <Modal
        open={!!consoleDS}
        onCancel={() => setConsoleDS(null)}
        footer={null}
        width={1120}
        destroyOnHidden
        title={
          consoleDS ? (
            <div className="flex items-center gap-2.5 pr-6">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#EDF7F3] text-[#0D9468]">
                <Terminal className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#1F2329]">
                  <span>只读 SQL 探索工作台 · {consoleDS.name}</span>
                  <Tag variant="filled" color="success" className="m-0 font-normal text-[11px]">
                    READ ONLY · 上限 {consoleDS.max_rows} 行
                  </Tag>
                </div>
                <div className="truncate font-mono text-[11px] font-normal text-[#8F959E]">
                  {consoleDS.masked_dsn}
                </div>
              </div>
            </div>
          ) : null
        }
        styles={{
          body: { padding: 0, height: '72vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
        }}
      >
        {consoleDS && (
          <div className="grid min-h-0 flex-1 grid-cols-1 border-t border-[#EAECEF] lg:grid-cols-12">
            {/* Left: Live Schema Tree */}
            <div className="flex min-h-0 flex-col border-b border-[#EAECEF] bg-[#F8F9FB] lg:col-span-3 lg:border-r lg:border-b-0">
              <div className="border-b border-[#EAECEF] p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#1F2329]">
                  <span>授权表结构 ({schemaTables.length})</span>
                  <span className="text-[11px] font-normal text-[#8F959E]">点击填 SQL</span>
                </div>
                <Input
                  id="ds-schema-filter"
                  name="schema_filter"
                  aria-label="搜索表名或字段"
                  size="small"
                  allowClear
                  value={schemaFilter}
                  onChange={(e) => setSchemaFilter(e.target.value)}
                  prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                  placeholder="搜索表名或字段..."
                />
              </div>
              <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5 text-xs">
                {schemaLoading ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-[#8F959E]">
                    <Spin size="small" />
                    <span className="text-xs">正在拉取只读表结构...</span>
                  </div>
                ) : filteredSchemaTables.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可浏览表结构" />
                ) : (
                  filteredSchemaTables.map((t) => (
                    <button
                      key={`${t.schema}.${t.table}`}
                      type="button"
                      onClick={() => setSqlText(`SELECT * FROM ${t.table} LIMIT 20;`)}
                      className="block w-full rounded-md border border-[#EAECEF] bg-white p-2.5 text-left transition hover:border-[#0D9468]"
                    >
                      <div className="flex items-center justify-between gap-1 font-mono text-[11px] font-semibold text-[#0D9468]">
                        <span className="inline-flex items-center gap-1 truncate">
                          <Table2 className="h-3 w-3 shrink-0" />
                          {t.table}
                        </span>
                        <span className="shrink-0 text-[10px] font-normal text-[#8F959E]">
                          {t.columns.length} 列
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-2 font-mono text-[10.5px] text-[#646A73]">
                        {t.columns.slice(0, 5).join(', ')}
                        {t.columns.length > 5 ? ' …' : ''}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Right: SQL Editor + Result Table */}
            <div className="flex min-h-0 flex-col lg:col-span-9">
              <div className="space-y-2.5 border-b border-[#EAECEF] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Space size={6} wrap className="text-xs">
                    <span className="text-[#8F959E]">示例查询：</span>
                    <Button
                      size="small"
                      onClick={() =>
                        setSqlText('SELECT current_database() AS db_name, current_user AS role_name, NOW() AS ts;')
                      }
                    >
                      当前库状态
                    </Button>
                    {schemaTables[0] && (
                      <>
                        <Button
                          size="small"
                          onClick={() => setSqlText(`SELECT * FROM ${schemaTables[0].table} LIMIT 20;`)}
                        >
                          {schemaTables[0].table} 前 20 行
                        </Button>
                        <Button
                          size="small"
                          onClick={() => setSqlText(`SELECT COUNT(*) AS total_rows FROM ${schemaTables[0].table};`)}
                        >
                          统计 {schemaTables[0].table} 行数
                        </Button>
                      </>
                    )}
                  </Space>
                  <Button
                    type="primary"
                    size="small"
                    loading={queryRunning}
                    disabled={!sqlText.trim()}
                    icon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => runReadOnlySQL()}
                  >
                    {queryRunning ? '只读执行中...' : '安全只读执行 (⌘↵)'}
                  </Button>
                </div>
                <Input.TextArea
                  id="ds-sql-editor"
                  name="sql_query"
                  value={sqlText}
                  onChange={(e) => setSqlText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault()
                      runReadOnlySQL()
                    }
                  }}
                  rows={4}
                  aria-label="只读 SQL 查询编辑器"
                  placeholder="仅允许单条 SELECT / WITH / EXPLAIN 查询；任何写入/删除语句将被三重护栏实时拦截..."
                  className="font-mono text-xs"
                />
                {sqlHistory.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-[#8F959E]">最近查询：</span>
                    {sqlHistory.slice(0, 5).map((hq, idx) => (
                      <Tag
                        key={idx}
                        variant="filled"
                        className="m-0 max-w-[220px] cursor-pointer truncate font-mono text-[11px]"
                        title={hq}
                        onClick={() => setSqlText(hq)}
                      >
                        {hq.replace(/\s+/g, ' ')}
                      </Tag>
                    ))}
                  </div>
                )}
                {queryError && (
                  <Alert
                    type="error"
                    showIcon
                    title={<span className="font-mono text-xs break-all">{queryError}</span>}
                  />
                )}
              </div>

              {/* Result Table */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {queryResult ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F8F9FB] px-4 py-2 text-xs text-[#4E5969]">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#0D9468]">返回 {queryResult.row_count} 行</span>
                        <span>·</span>
                        <span className="font-mono">{queryResult.duration_ms} ms</span>
                        {queryResult.truncated && (
                          <Tag variant="filled" color="gold" className="m-0 text-[11px]">
                            已按上限截断
                          </Tag>
                        )}
                      </div>
                      <Button
                        size="small"
                        icon={<Download className="h-3.5 w-3.5" />}
                        onClick={exportQueryCSV}
                      >
                        导出 CSV (Excel)
                      </Button>
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto p-3">
                      <Table
                        size="small"
                        bordered
                        rowKey={(_, idx) => String(idx)}
                        columns={resultColumns}
                        dataSource={queryResult.rows}
                        pagination={false}
                        scroll={{ x: 'max-content', y: 300 }}
                      />
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-xs text-[#8F959E]">
                    <ShieldCheck className="h-7 w-7 text-[#0D9468]/60" />
                    <div>点击左侧表名或上方示例按钮，即可在内核级只读事务中安全验证业务数据并导出 CSV。</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
