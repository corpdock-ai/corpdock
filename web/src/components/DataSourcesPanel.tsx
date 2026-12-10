import { useEffect, useState } from 'react'
import { CheckCircle2, Database, Lock, Plus, ShieldCheck, Trash2, Zap } from 'lucide-react'
import { DepartmentItem, apiJSON } from '../lib/api'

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
}

export default function DataSourcesPanel({ departments }: Props) {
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

  return (
    <div className="mx-auto max-w-[1280px] space-y-5 p-6">
      {/* Header & Security Promise */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#A7D7C0] bg-[#F2FAF6] px-5 py-3.5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#047857] text-white">
            <Database className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#1D2129]">
              企业外部只读 SQL 数据源中心（Agent 内置工具 <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#065F46]">database_query</code>）
            </h2>
            <p className="mt-0.5 text-xs text-[#4E5969]">
              所有 DSN 经 Go 控制面 <strong>AES-256-GCM</strong> 加密托管（零密码进模型与沙箱），强制三重防线：<strong>单语句只读语法校验 + 表白名单 + PostgreSQL 内核级 READ ONLY 事务</strong>。
            </p>
          </div>
        </div>
        {toast && (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-medium text-[#065F46]">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {toast}
          </span>
        )}
      </div>

      {/* Create Form */}
      <form onSubmit={handleCreate} className="space-y-4 rounded-xl border border-[#EAECEF] bg-white p-5 text-xs">
        <div className="flex items-center justify-between">
          <div className="font-semibold text-[#1D2129]">登记新的 PostgreSQL 只读业务库</div>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4EE] px-2.5 py-0.5 text-[10px] font-medium text-[#065F46]">
            <ShieldCheck className="h-3 w-3" />
            强制 BEGIN TRANSACTION READ ONLY
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="mb-1 block font-medium text-[#4E5969]">数据源名称 *</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：ERP 销售订单只读从库"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-8">
            <label className="mb-1 block font-medium text-[#4E5969]">PostgreSQL DSN 连接串 *（AES-256-GCM 加密存库）</label>
            <input
              type="password"
              autoComplete="new-password"
              value={dsn}
              onChange={(e) => setDsn(e.target.value)}
              placeholder="postgres://readonly_user:pass@10.0.1.8:5432/erp_prod?sslmode=disable"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-5">
            <label className="mb-1 block font-medium text-[#4E5969]">业务说明（帮 Agent 判断何时查询此库）</label>
            <input
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="包含每日订单、客户余额、库存台账等实时业务数据"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
            />
          </div>
          <div className="md:col-span-4">
            <label className="mb-1 block font-medium text-[#4E5969]">表白名单（逗号分隔，留空允许全部非系统表）</label>
            <input
              value={tablesInput}
              onChange={(e) => setTablesInput(e.target.value)}
              placeholder="orders, customers, inventory"
              className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 md:col-span-3">
            <div>
              <label className="mb-1 block font-medium text-[#4E5969]">最大返回行</label>
              <input
                type="number"
                min={10}
                max={200}
                value={maxRows}
                onChange={(e) => setMaxRows(Number(e.target.value) || 100)}
                className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#4E5969]">超时 (秒)</label>
              <input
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
                      ? 'border-[#047857] bg-[#E6F4EE] text-[#065F46]'
                      : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#047857]/50'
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
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#047857] px-4 font-medium text-white hover:bg-[#065F46] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {saving ? '加密保存中...' : '加密登记只读数据源'}
          </button>
        </div>
      </form>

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
                            ? 'bg-[#E6F4EE] text-[#065F46]'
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
                      disabled={testingId === ds.id}
                      onClick={() => handleTest(ds.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#A7D7C0] bg-[#F2FAF6] px-2.5 py-1.5 font-medium text-[#065F46] hover:bg-[#E6F4EE] disabled:opacity-50"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      {testingId === ds.id ? '探测中...' : '只读真测'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(ds)}
                      className="rounded-lg p-1.5 text-[#86909C] hover:bg-rose-50 hover:text-rose-600"
                      title="删除数据源"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {ds.description && <p className="text-[#4E5969]">{ds.description}</p>}

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#A7D7C0] bg-[#E6F4EE] px-2 py-0.5 font-medium text-[#065F46]">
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
                        ? 'border-[#A7D7C0] bg-[#E6F4EE] text-[#065F46]'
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
    </div>
  )
}
