import { useEffect, useState } from 'react'
import {
  ArrowRightLeft,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react'
import {
  StorageObjectItem,
  StorageProviderPresetItem,
  apiHeaders,
  apiJSON,
  downloadWithAuth,
  formatBytes,
} from '../lib/api'
import { BrandIcon, Pagination, Switch } from './ui'
import { paginateItems } from '../lib/pagination'

interface StorageSettingsForm {
  provider: string
  endpoint: string
  region: string
  bucket: string
  access_key: string
  secret_key: string
  has_secret_key: boolean
  use_ssl: boolean
  force_path_style: boolean
  path_prefix: string
  local_root: string
  console_url: string
}

const PREFIX_TABS = [
  { id: '', label: '全部对象' },
  { id: 'kb-docs/', label: '知识库原文件 (kb-docs/)' },
  { id: 'artifacts/', label: '沙箱产物 (artifacts/)' },
  { id: 'wiki/', label: 'Wiki 与代码包 (wiki/)' },
  { id: 'skills/', label: '技能包 (skills/)' },
]

export default function StorageCenterPage() {
  const [form, setForm] = useState<StorageSettingsForm>({
    provider: 'rustfs',
    endpoint: 'rustfs:9000',
    region: 'us-east-1',
    bucket: 'corpdock',
    access_key: 'corpdockadmin',
    secret_key: '',
    has_secret_key: true,
    use_ssl: false,
    force_path_style: true,
    path_prefix: '',
    local_root: '/tmp/corpdock-objects',
    console_url: 'http://127.0.0.1:9001',
  })
  const [presets, setPresets] = useState<StorageProviderPresetItem[]>([])
  const [activeDriver, setActiveDriver] = useState('')
  const [healthy, setHealthy] = useState(true)
  const [healthError, setHealthError] = useState('')
  const [stats, setStats] = useState<{ total_objects: number; total_bytes: number; by_prefix: Record<string, number> }>({
    total_objects: 0,
    total_bytes: 0,
    by_prefix: {},
  })

  const [prefix, setPrefix] = useState('')
  const [objects, setObjects] = useState<StorageObjectItem[]>([])
  const [objPage, setObjPage] = useState(1)
  const [objPageSize, setObjPageSize] = useState(10)
  const [loadingObjs, setLoadingObjs] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const [switchOnMigrate, setSwitchOnMigrate] = useState(true)
  const [probeResult, setProbeResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [toast, setToast] = useState('')

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 4000)
  }

  async function loadAll() {
    const res = await apiJSON<{
      settings: StorageSettingsForm
      active_driver: string
      healthy: boolean
      health_error: string
      stats: { total_objects: number; total_bytes: number; by_prefix: Record<string, number> }
      presets: StorageProviderPresetItem[]
    }>('/api/v1/storage/settings')
    setForm({ ...res.settings, secret_key: '' })
    setActiveDriver(res.active_driver)
    setHealthy(res.healthy)
    setHealthError(res.health_error || '')
    setStats(res.stats || { total_objects: 0, total_bytes: 0, by_prefix: {} })
    setPresets(res.presets || [])
  }

  async function loadObjects(p = prefix) {
    setLoadingObjs(true)
    try {
      const q = p ? `?prefix=${encodeURIComponent(p)}` : ''
      const res = await apiJSON<{ items: StorageObjectItem[] }>(`/api/v1/storage/objects${q}`)
      setObjects(res.items || [])
    } catch {
      setObjects([])
    } finally {
      setLoadingObjs(false)
    }
  }

  useEffect(() => {
    loadAll().catch(() => {})
    loadObjects('').catch(() => {})
  }, [])

  function selectPreset(p: StorageProviderPresetItem) {
    setForm((prev) => ({
      ...prev,
      provider: p.id,
      endpoint: p.default_endpoint,
      region: p.default_region,
      use_ssl: p.default_use_ssl,
      force_path_style: p.force_path_style,
      console_url: p.id === 'rustfs' ? 'http://127.0.0.1:9001' : '',
    }))
    setProbeResult(null)
  }

  async function handleTest() {
    setTesting(true)
    setProbeResult(null)
    try {
      const res = await apiJSON<{ ok: boolean; message?: string; error?: string; latency_ms?: number }>(
        '/api/v1/storage/test',
        { method: 'POST', body: JSON.stringify(form) },
      )
      setProbeResult({
        ok: res.ok,
        msg: res.ok ? res.message || `连通性正常 (${res.latency_ms}ms)` : res.error || '连接失败',
      })
    } catch (e: any) {
      setProbeResult({ ok: false, msg: e?.message || '探针请求异常' })
    } finally {
      setTesting(false)
    }
  }

  async function handleSave() {
    setSaving(true)
    try {
      const res = await apiJSON<{ status: string; active_driver: string; warning?: string }>(
        '/api/v1/storage/settings',
        { method: 'PUT', body: JSON.stringify(form) },
      )
      notify(res.warning ? `已保存但驱动告警：${res.warning}` : `已热切换对象存储至 ${res.active_driver}`)
      await loadAll()
      await loadObjects(prefix)
    } catch (e: any) {
      notify(`保存失败：${e?.message || e}`)
    } finally {
      setSaving(false)
    }
  }

  async function handleMigrate() {
    setMigrating(true)
    try {
      const res = await apiJSON<{
        report: { migrated_count: number; failed_count: number; bytes_copied: number; duration_ms: number }
        switched: boolean
        active: string
      }>('/api/v1/storage/migrate', {
        method: 'POST',
        body: JSON.stringify({
          target: form,
          prefix: '',
          switch_on_finish: switchOnMigrate,
        }),
      })
      notify(
        `迁移完成：成功 ${res.report.migrated_count} 个对象（${formatBytes(res.report.bytes_copied)}，${res.report.duration_ms}ms）` +
          (res.switched ? `，已自动切换至 ${res.active}` : ''),
      )
      await loadAll()
      await loadObjects(prefix)
    } catch (e: any) {
      notify(`迁移中止：${e?.message || e}`)
    } finally {
      setMigrating(false)
    }
  }

  async function handleUploadFile(file: File) {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('prefix', prefix ? prefix.replace(/\/$/, '') : 'uploads')
    const res = await fetch('/api/v1/storage/upload', {
      method: 'POST',
      headers: apiHeaders(),
      body: fd,
    })
    if (!res.ok) {
      notify('上传失败：' + (await res.text()))
      return
    }
    notify(`已上传对象 ${file.name} 至当前对象存储`)
    await loadAll()
    await loadObjects(prefix)
  }

  async function handleDeleteObject(key: string) {
    await apiJSON(`/api/v1/storage/objects?key=${encodeURIComponent(key)}`, { method: 'DELETE' })
    notify(`已删除对象 ${key}`)
    await loadAll()
    await loadObjects(prefix)
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-6">
      {toast && (
        <div className="fixed right-6 bottom-6 z-50 rounded-xl border border-[#0D9468]/30 bg-[#1D2129] px-4 py-2.5 text-xs text-white shadow-lg">
          {toast}
        </div>
      )}

      {/* Hero Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E5E7EB] bg-white p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0B7A56]">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-semibold text-[#1D2129]">企业对象存储中心 · S3 兼容与一键切云</h1>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                  healthy
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-200 bg-amber-50 text-amber-700'
                }`}
              >
                {healthy ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                {healthy ? `在线 · ${activeDriver}` : `降级 · ${healthError || '检测异常'}`}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#4E5969]">
              默认内置 Apache-2.0 开源高性能对象存储 <strong>RustFS</strong>（替代归档的 MinIO 社区版），统一归档知识库原文件、沙箱交付产物、技能 ZIP 与私有代码仓包；随时可一键热切换并迁移至阿里云 OSS / 腾讯云 COS / AWS S3 / Cloudflare R2。
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {form.console_url && (
            <a
              href={form.console_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              打开 RustFS Web 控制台 (:9001)
            </a>
          )}
          <button
            onClick={() => {
              loadAll()
              loadObjects(prefix)
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#4E5969] hover:bg-[#F7F8FA]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            刷新状态
          </button>
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="text-[11px] text-[#86909C]">当前 Bucket / 对象总数</div>
          <div className="mt-1.5 text-xl font-bold text-[#1D2129]">{stats.total_objects}</div>
          <div className="mt-0.5 text-[11px] text-[#4E5969]">
            占用 {formatBytes(stats.total_bytes)} · 桶 {form.bucket || 'local'}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="text-[11px] text-[#86909C]">知识库原文件 (kb-docs/)</div>
          <div className="mt-1.5 text-xl font-bold text-[#0B7A56]">{stats.by_prefix?.['kb-docs'] || 0}</div>
          <div className="mt-0.5 text-[11px] text-[#86909C]">PDF/Word/Excel 原件永久归档</div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="text-[11px] text-[#86909C]">沙箱产物 (artifacts/)</div>
          <div className="mt-1.5 text-xl font-bold text-emerald-600">{stats.by_prefix?.['artifacts'] || 0}</div>
          <div className="mt-0.5 text-[11px] text-[#86909C]">容器回收后仍可永久下载</div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="text-[11px] text-[#86909C]">Wiki 导出与代码包 (wiki/)</div>
          <div className="mt-1.5 text-xl font-bold text-violet-600">{stats.by_prefix?.['wiki'] || 0}</div>
          <div className="mt-0.5 text-[11px] text-[#86909C]">私有代码仓 ZIP 与快照</div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="text-[11px] text-[#86909C]">企业技能包 (skills/)</div>
          <div className="mt-1.5 text-xl font-bold text-amber-600">{stats.by_prefix?.['skills'] || 0}</div>
          <div className="mt-0.5 text-[11px] text-[#86909C]">Skill ZIP 归档备份</div>
        </div>
      </div>

      {/* Main Grid: Left Provider Presets + Config | Right Object Browser */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Provider Presets & Connection Form */}
        <div className="space-y-4 rounded-2xl border border-[#E5E7EB] bg-white p-5 lg:col-span-6">
          <div>
            <div className="text-sm font-semibold text-[#1D2129]">1. 选择对象存储后端（一键模板）</div>
            <div className="mt-0.5 text-[11px] text-[#86909C]">
              点击任意卡片自动回填标准 S3 兼容端点与寻址协议（阿里云 OSS / 华为云 OBS 自动启用 Virtual-Host）
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            {presets.map((p) => {
              const selected = form.provider === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  title={p.name}
                  onClick={() => selectPreset(p)}
                  className={`min-w-0 overflow-hidden rounded-xl border p-2.5 text-left transition ${
                    selected
                      ? 'border-[#0D9468] bg-[#EEF7F3]/60 shadow-2xs'
                      : 'border-[#E5E7EB] bg-white hover:border-[#0D9468]/40 hover:bg-[#F7F8FA]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {p.id === 'rustfs' ? (
                      <BrandIcon brand="rustfs" size={18} />
                    ) : p.category === 'local_s3' || p.category === 'local_fs' ? (
                      <Server className="h-3.5 w-3.5 shrink-0 text-[#0B7A56]" />
                    ) : (
                      <BrandIcon brand="s3" size={18} />
                    )}
                    <span className="truncate text-xs font-semibold text-[#1D2129]">{p.name.split(' (')[0]}</span>
                  </div>
                  <div className="mt-1 truncate text-[10px] text-[#86909C]">{p.license_or_vendor}</div>
                </button>
              )
            })}
          </div>

          <div className="space-y-3 rounded-xl border border-[#F2F3F5] bg-[#F7F8FA] p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#1D2129]">
              <span>2. 连接参数配置（密钥 AES-256-GCM 加密存储）</span>
              <span className="inline-flex items-center gap-1 text-[10px] font-normal text-emerald-700">
                <ShieldCheck className="h-3 w-3" />
                热切换零重启
              </span>
            </div>

            {form.provider === 'local' ? (
              <div>
                <label htmlFor="storage-local-root" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                  本地持久化目录路径
                </label>
                <input
                  id="storage-local-root"
                  name="local_root"
                  value={form.local_root}
                  onChange={(e) => setForm({ ...form, local_root: e.target.value })}
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                  placeholder="/tmp/corpdock-objects"
                />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="storage-endpoint" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                    Endpoint 端点地址
                  </label>
                  <input
                    id="storage-endpoint"
                    name="storage_endpoint"
                    value={form.endpoint}
                    onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                    placeholder="rustfs:9000 / oss-cn-hangzhou.aliyuncs.com"
                  />
                </div>
                <div>
                  <label htmlFor="storage-bucket" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                    Bucket 存储桶名
                  </label>
                  <input
                    id="storage-bucket"
                    name="storage_bucket"
                    value={form.bucket}
                    onChange={(e) => setForm({ ...form, bucket: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                    placeholder="corpdock"
                  />
                </div>
                <div>
                  <label htmlFor="storage-region" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                    Region 地域
                  </label>
                  <input
                    id="storage-region"
                    name="storage_region"
                    value={form.region}
                    onChange={(e) => setForm({ ...form, region: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                    placeholder="us-east-1 / cn-hangzhou"
                  />
                </div>
                <div>
                  <label htmlFor="storage-path-prefix" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                    对象键前缀（可选）
                  </label>
                  <input
                    id="storage-path-prefix"
                    name="storage_path_prefix"
                    value={form.path_prefix}
                    onChange={(e) => setForm({ ...form, path_prefix: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                    placeholder="如 prod-tenant-a"
                  />
                </div>
                <div>
                  <label htmlFor="storage-access-key" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                    Access Key / SecretId
                  </label>
                  <input
                    id="storage-access-key"
                    name="storage_access_key"
                    value={form.access_key}
                    onChange={(e) => setForm({ ...form, access_key: e.target.value })}
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                    placeholder="corpdockadmin / LTAI..."
                  />
                </div>
                <div>
                  <label htmlFor="storage-secret-key" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                    Secret Key {form.has_secret_key ? '（已加密保存，留空不改）' : ''}
                  </label>
                  <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                    <input type="text" name="hidden_username" autoComplete="username" value={form.access_key || 's3-storage'} readOnly hidden aria-hidden="true" tabIndex={-1} />
                    <input
                      id="storage-secret-key"
                      name="storage_secret_key"
                      type="password"
                      autoComplete="new-password"
                      value={form.secret_key}
                      onChange={(e) => setForm({ ...form, secret_key: e.target.value })}
                      className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono text-xs"
                      placeholder={form.has_secret_key ? '••••••••••••' : '输入新 Secret Key'}
                    />
                  </form>
                </div>
                <div className="flex flex-wrap items-center gap-5 pt-1 sm:col-span-2">
                  <div className="inline-flex items-center gap-2 text-xs text-[#4E5969]">
                    <Switch
                      id="storage-use-ssl"
                      ariaLabel="启用 HTTPS / TLS"
                      size="sm"
                      checked={form.use_ssl}
                      onChange={(next) => setForm({ ...form, use_ssl: next })}
                    />
                    <span>启用 HTTPS / TLS</span>
                  </div>
                  <div className="inline-flex items-center gap-2 text-xs text-[#4E5969]">
                    <Switch
                      id="storage-force-path-style"
                      ariaLabel="Path-Style 寻址"
                      size="sm"
                      checked={form.force_path_style}
                      onChange={(next) => setForm({ ...form, force_path_style: next })}
                    />
                    <span>Path-Style 寻址（RustFS/MinIO 开启，阿里云 OSS 关闭）</span>
                  </div>
                </div>
              </div>
            )}

            {probeResult && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  probeResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {probeResult.msg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testing}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
                  {testing ? '探测中...' : '连通性读写探针'}
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? '切换中...' : '保存并热切换'}
                </button>
              </div>
            </div>
          </div>

          {/* One-Click Cloud Migration Panel */}
          <div className="rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[#0B7A56]">一键无痛迁云（RustFS ⇄ 阿里云 OSS / 腾讯云 COS / AWS S3）</div>
                <div className="mt-0.5 text-[11px] text-[#0D9468]">
                  先在上方填好目标云存储参数，点击右侧按钮将当前存储内所有文件全量复制至目标桶（不删源数据，校验通过后自动切换）。
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <div className="inline-flex items-center gap-1.5 text-[11px] text-[#0B7A56]">
                  <Switch
                    id="storage-switch-on-migrate"
                    ariaLabel="迁移后自动切换"
                    size="sm"
                    checked={switchOnMigrate}
                    onChange={(next) => setSwitchOnMigrate(next)}
                  />
                  <span>迁移后自动切换</span>
                </div>
                <button
                  type="button"
                  onClick={handleMigrate}
                  disabled={migrating}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  <ArrowRightLeft className={`h-3.5 w-3.5 ${migrating ? 'animate-spin' : ''}`} />
                  {migrating ? '迁移同步中...' : '一键迁移到上方目标'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Bucket Object Explorer */}
        <div className="flex flex-col rounded-2xl border border-[#E5E7EB] bg-white p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-[#0B7A56]" />
              <span className="text-sm font-semibold text-[#1D2129]">对象桶实时浏览器</span>
              <span className="rounded-full bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                {objects.length} 个文件
              </span>
            </div>
            <label
              htmlFor="storage-object-upload"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
            >
              <Upload className="h-3.5 w-3.5" />
              上传文件到当前前缀
              <input
                id="storage-object-upload"
                name="storage_object_upload"
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) handleUploadFile(f)
                  e.target.value = ''
                }}
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5 border-b border-[#F2F3F5] pb-3">
            {PREFIX_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setPrefix(t.id)
                  setObjPage(1)
                  loadObjects(t.id)
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  prefix === t.id
                    ? 'bg-[#0D9468] text-white'
                    : 'bg-[#F7F8FA] text-[#4E5969] hover:bg-[#EEF7F3] hover:text-[#0B7A56]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="mt-3 max-h-[500px] flex-1 space-y-1.5 overflow-y-auto pr-1">
            {loadingObjs ? (
              <div className="py-12 text-center text-xs text-[#86909C]">正在列出对象桶文件...</div>
            ) : objects.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] py-14 text-center text-xs text-[#86909C]">
                当前前缀下暂无对象。上传知识库文档、运行沙箱出文件或导出 Wiki 后会自动归档到这里。
              </div>
            ) : (() => {
              const pagedObjs = paginateItems(objects, objPage, objPageSize)
              return pagedObjs.items.map((o) => (
                <div
                  key={o.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#F2F3F5] bg-[#F7F8FA]/60 px-3 py-2 text-xs hover:border-[#0D9468]/30 hover:bg-white"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[11px] font-medium text-[#1D2129]" title={o.key}>
                      {o.key}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-[#86909C]">
                      <span>{formatBytes(o.size)}</span>
                      <span>·</span>
                      <span>{o.content_type || 'binary'}</span>
                      <span>·</span>
                      <span>{o.provider || form.provider}</span>
                      {o.last_modified && (
                        <>
                          <span>·</span>
                          <span>{new Date(o.last_modified).toLocaleString()}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const fname = o.key.split('/').pop() || 'object.bin'
                        downloadWithAuth(`/api/v1/storage/download?key=${encodeURIComponent(o.key)}`, fname).catch((err: any) =>
                          setToast('下载失败：' + (err?.message || '未知错误'))
                        )
                      }}
                      className="rounded-md border border-[#E5E7EB] bg-white p-1.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                      title="鉴权下载原文件"
                      aria-label={`鉴权下载 ${o.key}`}
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteObject(o.key)}
                      className="rounded-md border border-[#E5E7EB] bg-white p-1.5 text-[#4E5969] hover:border-rose-300 hover:text-rose-600"
                      title="删除对象"
                      aria-label={`删除对象 ${o.key}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            })()}
          </div>
          {objects.length > 0 && (
            <div className="mt-3 border-t border-[#F2F3F5] pt-2.5">
              <Pagination
                total={objects.length}
                page={objPage}
                pageSize={objPageSize}
                onPageChange={setObjPage}
                onPageSizeChange={(size) => {
                  setObjPageSize(size)
                  setObjPage(1)
                }}
                pageSizeOptions={[10, 20, 50]}
                compact
                unit="个对象"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
