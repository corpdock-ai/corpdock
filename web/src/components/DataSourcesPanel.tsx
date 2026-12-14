import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Database,
  Download,
  Lock,
  Play,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import { DepartmentItem, apiJSON } from '../lib/api'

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

  function toggleDept(id: string) {
    setSelectedDepts((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id],
    )
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !dsn.trim()) return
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
          allowed_dept_ids: selectedDepts,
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
    if (!confirm(`确认删除只读数据源「${item.name}」？`)) return
    await apiJSON(`/api/v1/datasources/${item.id}`, { method: 'DELETE' })
    notify('已删除只读数据源')
    load()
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

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 p-6">
      {/* Header & Security Promise */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] px-5 py-3.5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0D9468] text-white">
            <Database className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#1D2129]">
              企业外部只读 SQL 数据源中心（Agent 内置工具 <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#0B7A56]">database_query</code>）
            </h2>
            <p className="mt-0.5 text-xs text-[#4E5969]">
              所有 DSN 经 Go 控制面 <strong>AES-256-GCM</strong> 加密托管（零密码进模型与沙箱），强制三重防线：<strong>单语句只读语法校验 + 表白名单 + PostgreSQL 内核级 READ ONLY 事务</strong>。
            </p>
          </div>
        </div>
        {toast && (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {toast}
          </span>
        )}
      </div>

      {/* Create Form (Admins only) */}
      {canManageDS && (
      <form onSubmit={handleCreate} className="space-y-4 rounded-xl border border-[#EAECEF] bg-white p-5 text-xs">
        <div className="flex items-center justify-between">
          <div className="font-semibold text-[#1D2129]">登记新的 PostgreSQL 只读业务库</div>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
            <ShieldCheck className="h-3 w-3" />
            强制 BEGIN TRANSACTION READ ONLY
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label htmlFor="ds-name" className="mb-1 block font-medium text-[#4E5969]">数据源名称 *</label>
            <input
              id="ds-name"
              name="ds_name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：ERP 销售订单只读从库"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-8">
            <label htmlFor="ds-dsn" className="mb-1 block font-medium text-[#4E5969]">PostgreSQL DSN 连接串 *（AES-256-GCM 加密存库）</label>
            <input
              id="ds-dsn"
              name="ds_dsn"
              type="password"
              autoComplete="new-password"
              value={dsn}
              onChange={(e) => setDsn(e.target.value)}
              placeholder="postgres://readonly_user:pass@10.0.1.8:5432/erp_prod?sslmode=disable"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-5">
            <label htmlFor="ds-desc" className="mb-1 block font-medium text-[#4E5969]">业务说明（帮 Agent 判断何时查询此库）</label>
            <input
              id="ds-desc"
              name="ds_desc"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="包含每日订单、客户余额、库存台账等实时业务数据"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-4">
            <label htmlFor="ds-tables" className="mb-1 block font-medium text-[#4E5969]">表白名单（逗号分隔，留空允许全部非系统表）</label>
            <input
              id="ds-tables"
              name="ds_tables"
              value={tablesInput}
              onChange={(e) => setTablesInput(e.target.value)}
              placeholder="orders, customers, inventory"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 md:col-span-3">
            <div>
              <label htmlFor="ds-max-rows" className="mb-1 block font-medium text-[#4E5969]">最大返回行</label>
              <input
                id="ds-max-rows"
                name="ds_max_rows"
                type="number"
                min={10}
                max={200}
                value={maxRows}
                onChange={(e) => setMaxRows(Number(e.target.value) || 100)}
                className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
              />
            </div>
            <div>
              <label htmlFor="ds-timeout" className="mb-1 block font-medium text-[#4E5969]">超时 (秒)</label>
              <input
                id="ds-timeout"
                name="ds_timeout"
                type="number"
                min={2}
                max={30}
                value={timeoutSec}
                onChange={(e) => setTimeoutSec(Number(e.target.value) || 10)}
                className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-[#4E5969]">部门可见权限：</span>
            {departments.map((d) => {
              const active = selectedDepts.includes(d.id)
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => toggleDept(d.id)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                      : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#0D9468]/50'
                  }`}
                >
                  {d.name}
                </button>
              )
            })}
          </div>
          <button
            type="submit"
            disabled={saving || !name.trim() || !dsn.trim()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {saving ? '加密保存中...' : '加密登记只读数据源'}
          </button>
        </div>
      </form>
      )}

      {/* Registered Data Sources List */}
      <div className="grid gap-4 md:grid-cols-2">
        {items.length === 0 ? (
          <div className="col-span-full rounded-xl border border-dashed border-[#D1D5DB] bg-white py-12 text-center text-xs text-[#86909C]">
            尚未登记外部只读 SQL 数据源。在上方填入只读从库 PostgreSQL DSN 后，授权部门员工即可在对话中直接让 Agent 查实时业务数据。
          </div>
        ) : (
          items.map((ds) => {
            const tr = testMap[ds.id]
            return (
              <div key={ds.id} className="space-y-3 rounded-xl border border-[#EAECEF] bg-white p-5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[#1D2129]">{ds.name}</span>
                      <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#4E5969]">
                        {ds.driver}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          ds.last_status === 'online'
                            ? 'bg-[#EEF7F3] text-[#0B7A56]'
                            : ds.last_status === 'error'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {ds.last_status === 'online' ? '只读在线' : ds.last_status === 'error' ? '连接异常' : '待检测'}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-[#86909C]">{ds.masked_dsn}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openConsole(ds)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                      title="打开只读 SQL 探索工作台与表结构浏览器"
                    >
                      <Terminal className="h-3.5 w-3.5 text-[#0D9468]" />
                      SQL 试查
                    </button>
                    <button
                      type="button"
                      disabled={testingId === ds.id}
                      onClick={() => handleTest(ds.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1.5 font-medium text-[#0B7A56] hover:bg-[#EEF7F3] disabled:opacity-50"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      {testingId === ds.id ? '探测中...' : '只读真测'}
                    </button>
                    {canManageDS && (
                      <button
                        type="button"
                        onClick={() => handleDelete(ds)}
                        className="rounded-lg p-1.5 text-[#86909C] hover:bg-rose-50 hover:text-rose-600"
                        title="删除数据源"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {ds.description && <p className="text-[#4E5969]">{ds.description}</p>}

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#C5E6D8] bg-[#EEF7F3] px-2 py-0.5 font-medium text-[#0B7A56]">
                    <Lock className="h-2.5 w-2.5" />
                    {ds.allowed_dept_ids.map(deptLabel).join(', ')}
                  </span>
                  <span className="rounded bg-[#F5F6F8] px-2 py-0.5 font-mono text-[#4E5969]">
                    上限 {ds.max_rows} 行 · {ds.timeout_sec}s
                  </span>
                  <span className="rounded bg-[#F5F6F8] px-2 py-0.5 font-mono text-[#4E5969]">
                    {ds.allowed_tables.length > 0 ? `表白名单: ${ds.allowed_tables.join(', ')}` : '全部公开表'}
                  </span>
                </div>

                {tr && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-[11px] ${
                      tr.ok
                        ? 'border-[#C5E6D8] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-rose-200 bg-rose-50 text-rose-700'
                    }`}
                  >
                    <div className="font-medium">{tr.message}</div>
                    {tr.tables && tr.tables.length > 0 && (
                      <div className="mt-1 truncate font-mono text-[10px] opacity-85">
                        已发现授权表：{tr.tables.slice(0, 12).join(', ')}
                        {tr.tables.length > 12 ? ` 等 ${tr.tables.length} 张` : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
      {/* Read-Only SQL Explorer & CSV Export Modal */}
      {consoleDS && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={() => setConsoleDS(null)}
        >
          <div
            className="flex h-[84vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#EAECEF] px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                  <Terminal className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                    只读 SQL 探索工作台 · {consoleDS.name}
                    <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                      READ ONLY · 上限 {consoleDS.max_rows} 行
                    </span>
                  </div>
                  <div className="font-mono text-[10px] text-[#86909C]">{consoleDS.masked_dsn}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConsoleDS(null)}
                className="rounded-lg p-1.5 text-[#86909C] hover:bg-[#F7F8FA] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
              {/* Left: Live Schema Tree */}
              <div className="flex min-h-0 flex-col border-b border-[#EAECEF] bg-[#FAFAFB] lg:col-span-3 lg:border-r lg:border-b-0">
                <div className="border-b border-[#EAECEF] p-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#1D2129]">
                    <span>授权表结构 ({schemaTables.length})</span>
                    <span className="text-[10px] font-normal text-[#86909C]">点击填 SQL</span>
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86909C]" />
                    <input
                      id="ds-schema-filter"
                      name="schema_filter"
                      aria-label="搜索表名或字段"
                      value={schemaFilter}
                      onChange={(e) => setSchemaFilter(e.target.value)}
                      placeholder="搜索表名或字段..."
                      className="h-7 w-full rounded-lg border border-[#E5E7EB] bg-white pl-7 pr-2 text-xs focus:border-[#0D9468] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5 text-xs">
                  {schemaLoading ? (
                    <div className="py-10 text-center text-[11px] text-[#86909C]">正在拉取只读表结构...</div>
                  ) : (
                    schemaTables
                      .filter(
                        (t) =>
                          !schemaFilter.trim() ||
                          t.table.toLowerCase().includes(schemaFilter.toLowerCase()) ||
                          t.columns.some((c) => c.toLowerCase().includes(schemaFilter.toLowerCase())),
                      )
                      .map((t) => (
                        <button
                          key={`${t.schema}.${t.table}`}
                          type="button"
                          onClick={() => setSqlText(`SELECT * FROM ${t.table} LIMIT 20;`)}
                          className="block w-full rounded-lg border border-[#EAECEF] bg-white p-2.5 text-left transition hover:border-[#0D9468]"
                        >
                          <div className="flex items-center justify-between gap-1 font-mono text-[11px] font-semibold text-[#0B7A56]">
                            <span className="inline-flex items-center gap-1 truncate">
                              <Table2 className="h-3 w-3 shrink-0" />
                              {t.table}
                            </span>
                            <span className="shrink-0 text-[9px] text-[#86909C]">{t.columns.length} 列</span>
                          </div>
                          <div className="mt-1 line-clamp-2 font-mono text-[10px] text-[#86909C]">
                            {t.columns.slice(0, 5).join(', ')}
                            {t.columns.length > 5 ? ' …' : ''}
                          </div>
                        </button>
                      ))
                  )}
                  {!schemaLoading && schemaTables.length === 0 && (
                    <div className="py-8 text-center text-[11px] text-[#86909C]">暂无可浏览表结构</div>
                  )}
                </div>
              </div>

              {/* Right: SQL Editor + Result Table */}
              <div className="flex min-h-0 flex-col lg:col-span-9">
                <div className="space-y-2.5 border-b border-[#EAECEF] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-medium text-[#86909C]">示例查询：</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSqlText('SELECT current_database() AS db_name, current_user AS role_name, NOW() AS ts;')
                        }
                        className="rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                      >
                        当前库状态
                      </button>
                      {schemaTables[0] && (
                        <>
                          <button
                            type="button"
                            onClick={() => setSqlText(`SELECT * FROM ${schemaTables[0].table} LIMIT 20;`)}
                            className="rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                          >
                            {schemaTables[0].table} 前 20 行
                          </button>
                          <button
                            type="button"
                            onClick={() => setSqlText(`SELECT COUNT(*) AS total_rows FROM ${schemaTables[0].table};`)}
                            className="rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                          >
                            统计 {schemaTables[0].table} 行数
                          </button>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={queryRunning || !sqlText.trim()}
                      onClick={() => runReadOnlySQL()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {queryRunning ? '只读执行中...' : '安全只读执行 (⌘↵)'}
                    </button>
                  </div>
                  <textarea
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
                    className="w-full rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 font-mono text-xs text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                  />
                  {sqlHistory.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                      <span className="text-[#86909C]">最近查询：</span>
                      {sqlHistory.slice(0, 5).map((hq, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setSqlText(hq)}
                          title={hq}
                          className="max-w-[220px] truncate rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 font-mono text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                        >
                          {hq.replace(/\s+/g, ' ')}
                        </button>
                      ))}
                    </div>
                  )}
                  {queryError && (
                    <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="font-mono break-all">{queryError}</span>
                    </div>
                  )}
                </div>

                {/* Result Table */}
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  {queryResult ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F7F8FA] px-4 py-2 text-[11px] text-[#4E5969]">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#0B7A56]">返回 {queryResult.row_count} 行</span>
                          <span>·</span>
                          <span className="font-mono">{queryResult.duration_ms} ms</span>
                          {queryResult.truncated && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                              已按上限截断
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={exportQueryCSV}
                          className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                        >
                          <Download className="h-3 w-3" />
                          导出 CSV (Excel)
                        </button>
                      </div>
                      <div className="flex-1 overflow-auto p-3">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="bg-[#F6FBF9] text-[#0B7A56]">
                              {queryResult.columns.map((col) => (
                                <th
                                  key={col}
                                  className="whitespace-nowrap border border-[#E5E7EB] px-3 py-1.5 font-mono font-semibold"
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {queryResult.rows.map((row, idx) => (
                              <tr key={idx} className={idx % 2 === 1 ? 'bg-[#F9FAFB]' : 'bg-white'}>
                                {queryResult.columns.map((col) => {
                                  const val = row[col]
                                  const str =
                                    val === null || val === undefined
                                      ? 'NULL'
                                      : typeof val === 'object'
                                        ? JSON.stringify(val)
                                        : String(val)
                                  return (
                                    <td
                                      key={col}
                                      className={`max-w-[280px] truncate whitespace-nowrap border border-[#E5E7EB] px-3 py-1.5 font-mono text-[11px] ${
                                        val === null || val === undefined ? 'italic text-[#9CA3AF]' : 'text-[#1D2129]'
                                      }`}
                                      title={str}
                                    >
                                      {str}
                                    </td>
                                  )
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-8 text-center text-xs text-[#86909C]">
                      <ShieldCheck className="h-7 w-7 text-[#0D9468]/60" />
                      <div>点击左侧表名或上方示例按钮，即可在内核级只读事务中安全验证业务数据并导出 CSV。</div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
