import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Empty,
  Input,
  Popconfirm,
  Row,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  ArrowRightLeft,
  CheckCircle2,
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
import { BrandIcon, PageHeader, Pagination, Switch } from './ui'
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
  { id: '', label: '全部' },
  { id: 'kb-docs/', label: '知识库' },
  { id: 'artifacts/', label: '沙箱产物' },
  { id: 'wiki/', label: 'Wiki' },
  { id: 'skills/', label: '技能包' },
]

export default function StorageCenterPage() {
  const { message } = App.useApp()
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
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
      if (res.warning) {
        message.warning(`已保存但驱动告警：${res.warning}`)
      } else {
        message.success(`已热切换对象存储至 ${res.active_driver}`)
      }
      await loadAll()
      await loadObjects(prefix)
    } catch (e: any) {
      message.error(`保存失败：${e?.message || e}`)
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
      message.success(
        `迁移完成：成功 ${res.report.migrated_count} 个对象（${formatBytes(res.report.bytes_copied)}，${res.report.duration_ms}ms）` +
          (res.switched ? `，已自动切换至 ${res.active}` : ''),
      )
      await loadAll()
      await loadObjects(prefix)
    } catch (e: any) {
      message.error(`迁移中止：${e?.message || e}`)
    } finally {
      setMigrating(false)
    }
  }

  async function handleUploadFile(file: File) {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('prefix', prefix ? prefix.replace(/\/$/, '') : 'uploads')
    try {
      const res = await fetch('/api/v1/storage/upload', {
        method: 'POST',
        headers: apiHeaders(),
        body: fd,
      })
      if (!res.ok) {
        const errObj = await res.json().catch(() => null)
        message.error('上传失败：' + (errObj?.error || `HTTP ${res.status}`))
        return
      }
      message.success(`已上传对象 ${file.name} 至当前对象存储`)
      await loadAll()
      await loadObjects(prefix)
    } catch (e: any) {
      message.error('上传失败：' + (e?.message || '网络异常，请稍后重试'))
    }
  }

  async function handleDeleteObject(key: string) {
    try {
      await apiJSON(`/api/v1/storage/objects?key=${encodeURIComponent(key)}`, { method: 'DELETE' })
      message.success(`已删除对象 ${key}`)
      await loadAll()
      await loadObjects(prefix)
    } catch (err: any) {
      message.error(err?.message || '删除存储对象失败')
    }
  }

  const pagedObjs = paginateItems(objects, objPage, objPageSize)

  const objectColumns: ColumnsType<StorageObjectItem> = [
    {
      title: '对象键 (Object Key)',
      dataIndex: 'key',
      key: 'key',
      ellipsis: true,
      render: (_, o) => (
        <div className="min-w-0">
          <div className="truncate font-mono text-xs font-medium text-[#1F2329]" title={o.key}>
            {o.key}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#8F959E]">
            <span>{o.content_type || 'binary'}</span>
            <span>·</span>
            <span>{o.provider || form.provider}</span>
          </div>
        </div>
      ),
    },
    {
      title: '大小',
      dataIndex: 'size',
      key: 'size',
      width: 92,
      render: (sz: number) => <span className="font-mono text-xs tabular-nums text-[#4E5969]">{formatBytes(sz)}</span>,
    },
    {
      title: '修改时间',
      dataIndex: 'last_modified',
      key: 'last_modified',
      width: 148,
      render: (dt?: string) => (
        <span className="text-[11px] text-[#8F959E]">
          {dt ? new Date(dt).toLocaleString() : '-'}
        </span>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      align: 'right',
      width: 88,
      render: (_, o) => (
        <div className="inline-flex items-center gap-1">
          <Tooltip title="鉴权下载原文件">
            <Button
              size="small"
              type="text"
              aria-label={`鉴权下载 ${o.key}`}
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() => {
                const fname = o.key.split('/').pop() || 'object.bin'
                downloadWithAuth(`/api/v1/storage/download?key=${encodeURIComponent(o.key)}`, fname).catch((err: any) =>
                  message.error('下载失败：' + (err?.message || '未知错误')),
                )
              }}
            />
          </Tooltip>
          <Popconfirm
            title="确定删除该存储对象？"
            description="删除后无法恢复。"
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => handleDeleteObject(o.key)}
          >
            <Tooltip title="删除对象">
              <Button
                size="small"
                type="text"
                danger
                aria-label={`删除对象 ${o.key}`}
                icon={<Trash2 className="h-3.5 w-3.5" />}
              />
            </Tooltip>
          </Popconfirm>
        </div>
      ),
    },
  ]

  return (
    <div className="dock-page">
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <HardDrive className="h-4.5 w-4.5 text-[#0D9468]" />
            <span>企业对象存储中心</span>
            <Tag
              variant="filled"
              color={healthy ? 'success' : 'warning'}
              className="m-0 inline-flex items-center gap-1 text-[11px]"
            >
              {healthy ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
              <span>{healthy ? `在线 · ${activeDriver}` : `降级 · ${healthError || '检测异常'}`}</span>
            </Tag>
          </span>
        }
        subtitle="默认内置 Apache-2.0 开源对象存储 RustFS，统一归档知识库原文件、沙箱交付产物、技能 ZIP 与私有代码仓包，支持 S3 协议热切换与一键迁云。"
        extra={
          <>
            {form.console_url && (
              <Button
                icon={<ExternalLink className="h-3.5 w-3.5" />}
                href={form.console_url}
                target="_blank"
                rel="noreferrer"
              >
                打开 RustFS 控制台 (:9001)
              </Button>
            )}
            <Button
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => {
                loadAll()
                loadObjects(prefix)
              }}
            >
              刷新状态
            </Button>
          </>
        }
      />

      {!healthy && healthError && (
        <Alert
          type="warning"
          showIcon
          title="当前对象存储驱动健康检查异常"
          description={healthError}
        />
      )}

      {/* KPI Metrics Row */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
          <Statistic
            title="对象总数"
            value={stats.total_objects}
            styles={{ content: { fontSize: 20, fontFamily: 'ui-monospace, monospace' } }}
          />
          <div className="mt-1 text-[11px] text-[#646A73]">
            占用 {formatBytes(stats.total_bytes)} · 桶 {form.bucket || 'local'}
          </div>
        </Card>
        <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
          <Statistic
            title="知识库原文件 (kb-docs/)"
            value={stats.by_prefix?.['kb-docs'] || 0}
            styles={{ content: { color: '#0B7A56', fontSize: 20, fontFamily: 'ui-monospace, monospace' } }}
          />
          <div className="mt-1 text-[11px] text-[#8F959E]">PDF / Word / Excel 原件归档</div>
        </Card>
        <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
          <Statistic
            title="沙箱产物 (artifacts/)"
            value={stats.by_prefix?.['artifacts'] || 0}
            styles={{ content: { color: '#0D9468', fontSize: 20, fontFamily: 'ui-monospace, monospace' } }}
          />
          <div className="mt-1 text-[11px] text-[#8F959E]">容器回收后仍可永久下载</div>
        </Card>
        <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
          <Statistic
            title="Wiki 与代码包 (wiki/)"
            value={stats.by_prefix?.['wiki'] || 0}
            styles={{ content: { color: '#4F46E5', fontSize: 20, fontFamily: 'ui-monospace, monospace' } }}
          />
          <div className="mt-1 text-[11px] text-[#8F959E]">私有代码仓 ZIP 与快照</div>
        </Card>
        <Card size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
          <Statistic
            title="企业技能包 (skills/)"
            value={stats.by_prefix?.['skills'] || 0}
            styles={{ content: { color: '#D97706', fontSize: 20, fontFamily: 'ui-monospace, monospace' } }}
          />
          <div className="mt-1 text-[11px] text-[#8F959E]">Skill ZIP 归档备份</div>
        </Card>
      </div>

      {/* Main 2-Column Workspace */}
      <Row gutter={[16, 16]}>
        {/* Left: Provider Presets + Connection Config + Cloud Migration */}
        <Col xs={24} lg={12}>
          <Card
            size="small"
            variant="outlined"
            className="border-[#EAECEF] shadow-none"
            title="对象存储后端与连接配置"
            extra={
              <Tag variant="filled" color="success" className="m-0 inline-flex items-center gap-1 text-[11px]">
                <ShieldCheck className="h-3 w-3" />
                <span>AES-256-GCM · 热切换零重启</span>
              </Tag>
            }
          >
            {/* Step 1: Provider Presets */}
            <div>
              <div className="text-xs font-semibold text-[#1F2329]">1. 选择对象存储后端（一键模板）</div>
              <div className="mt-0.5 mb-3 text-[11px] text-[#646A73]">
                点击任意模板自动回填标准 S3 兼容端点与寻址协议（阿里云 OSS / 华为云 OBS 自动启用 Virtual-Host）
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
                      className={`min-w-0 overflow-hidden rounded-md border p-2.5 text-left transition ${
                        selected
                          ? 'border-[#0D9468] bg-[#F6FBF9]'
                          : 'border-[#EAECEF] bg-white hover:border-[#0D9468]/45 hover:bg-[#F8F9FB]'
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
                        <span className="truncate text-xs font-semibold text-[#1F2329]">{p.name.split(' (')[0]}</span>
                      </div>
                      <div className="mt-1 truncate text-[10.5px] text-[#8F959E]">{p.license_or_vendor}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            <Divider className="my-4" />

            {/* Step 2: Connection Form (Flat, no nested card) */}
            <div className="space-y-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#1F2329]">2. 连接参数配置</span>
                <Descriptions
                  size="small"
                  column={1}
                  className="w-auto"
                  items={[
                    {
                      key: 'drv',
                      label: '当前驱动',
                      children: <span className="font-mono text-xs">{activeDriver || form.provider}</span>,
                    },
                  ]}
                />
              </div>

              {form.provider === 'local' ? (
                <div>
                  <label htmlFor="storage-local-root" className="mb-1.5 block font-medium text-[#4E5969]">
                    本地持久化目录路径
                  </label>
                  <Input
                    id="storage-local-root"
                    name="local_root"
                    value={form.local_root}
                    onChange={(e) => setForm({ ...form, local_root: e.target.value })}
                    placeholder="/tmp/corpdock-objects"
                    className="font-mono text-xs"
                  />
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="storage-endpoint" className="mb-1 block font-medium text-[#4E5969]">
                      Endpoint 端点地址
                    </label>
                    <Input
                      id="storage-endpoint"
                      name="storage_endpoint"
                      value={form.endpoint}
                      onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
                      placeholder="rustfs:9000 / oss-cn-hangzhou.aliyuncs.com"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="storage-bucket" className="mb-1 block font-medium text-[#4E5969]">
                      Bucket 存储桶名
                    </label>
                    <Input
                      id="storage-bucket"
                      name="storage_bucket"
                      value={form.bucket}
                      onChange={(e) => setForm({ ...form, bucket: e.target.value })}
                      placeholder="corpdock"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="storage-region" className="mb-1 block font-medium text-[#4E5969]">
                      Region 地域
                    </label>
                    <Input
                      id="storage-region"
                      name="storage_region"
                      value={form.region}
                      onChange={(e) => setForm({ ...form, region: e.target.value })}
                      placeholder="us-east-1 / cn-hangzhou"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="storage-path-prefix" className="mb-1 block font-medium text-[#4E5969]">
                      对象键前缀（可选）
                    </label>
                    <Input
                      id="storage-path-prefix"
                      name="storage_path_prefix"
                      value={form.path_prefix}
                      onChange={(e) => setForm({ ...form, path_prefix: e.target.value })}
                      placeholder="如 prod-tenant-a"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="storage-access-key" className="mb-1 block font-medium text-[#4E5969]">
                      Access Key / SecretId
                    </label>
                    <Input
                      id="storage-access-key"
                      name="storage_access_key"
                      value={form.access_key}
                      onChange={(e) => setForm({ ...form, access_key: e.target.value })}
                      placeholder="corpdockadmin / LTAI..."
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="storage-secret-key" className="mb-1 block font-medium text-[#4E5969]">
                      Secret Key {form.has_secret_key ? '（已加密保存，留空不改）' : ''}
                    </label>
                    <Input.Password
                      id="storage-secret-key"
                      name="storage_secret_key"
                      autoComplete="new-password"
                      value={form.secret_key}
                      onChange={(e) => setForm({ ...form, secret_key: e.target.value })}
                      placeholder={form.has_secret_key ? '••••••••••••' : '输入新 Secret Key'}
                      className="font-mono text-xs"
                    />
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
                <Alert
                  type={probeResult.ok ? 'success' : 'error'}
                  showIcon
                  title={probeResult.msg}
                />
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  loading={testing}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={handleTest}
                >
                  {testing ? '探测中...' : '连通性读写探针'}
                </Button>
                <Button
                  type="primary"
                  loading={saving}
                  icon={<Save className="h-3.5 w-3.5" />}
                  onClick={handleSave}
                >
                  {saving ? '切换中...' : '保存并热切换'}
                </Button>
              </div>
            </div>

            <Divider className="my-4" />

            {/* Step 3: Cloud Migration Band (Borderless tint, no nested card) */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-[#F6FBF9] p-3.5">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#0B7A56]">
                  一键无痛迁云（RustFS ⇄ 阿里云 OSS / 腾讯云 COS / AWS S3）
                </div>
                <div className="mt-0.5 text-[11px] text-[#4E5969]">
                  填好上方目标云存储参数后点击迁云，全量复制至目标桶（不删源数据，校验通过后自动切换）。
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-1.5 text-xs text-[#0B7A56]">
                  <Switch
                    id="storage-switch-on-migrate"
                    ariaLabel="迁移后自动切换"
                    size="sm"
                    checked={switchOnMigrate}
                    onChange={(next) => setSwitchOnMigrate(next)}
                  />
                  <span>迁移后自动切换</span>
                </div>
                <Button
                  loading={migrating}
                  icon={<ArrowRightLeft className="h-3.5 w-3.5" />}
                  onClick={handleMigrate}
                >
                  {migrating ? '迁移同步中...' : '一键迁移到上方目标'}
                </Button>
              </div>
            </div>
          </Card>
        </Col>

        {/* Right: Bucket Object Explorer */}
        <Col xs={24} lg={12}>
          <Card
            size="small"
            variant="outlined"
            className="border-[#EAECEF] shadow-none"
            styles={{ body: { padding: 0 } }}
            title={
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-[#0D9468]" />
                <span>对象桶实时浏览器</span>
                <Tag variant="filled" className="m-0 font-mono text-[11px]">
                  {objects.length} 个文件
                </Tag>
              </div>
            }
            extra={
              <>
                <input
                  ref={uploadInputRef}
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
                <Button
                  size="small"
                  icon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => uploadInputRef.current?.click()}
                >
                  上传到当前前缀
                </Button>
              </>
            }
          >
            <div className="px-4 pt-2">
              <Tabs
                size="small"
                activeKey={prefix}
                onChange={(key) => {
                  setPrefix(key)
                  setObjPage(1)
                  loadObjects(key)
                }}
                items={PREFIX_TABS.map((t) => ({ key: t.id, label: t.label }))}
              />
            </div>

            <Table<StorageObjectItem>
              size="small"
              rowKey="key"
              loading={loadingObjs}
              columns={objectColumns}
              dataSource={pagedObjs.items}
              pagination={false}
              scroll={{ x: 520, y: 460 }}
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="当前前缀下暂无对象。上传知识库文档、运行沙箱出文件或导出 Wiki 后会自动归档到这里。"
                  />
                ),
              }}
            />

            {objects.length > 0 && (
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
            )}
          </Card>
        </Col>
      </Row>
    </div>
  )
}
