import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Checkbox,
  Drawer,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Select,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { AppstoreOutlined, BarsOutlined, SearchOutlined } from '@ant-design/icons'
import {
  BookMarked,
  Box,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  KeyRound,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import ArtifactFileIcon, {
  getFileCategoryLabel,
  getFileExtension,
  isDocxFile,
  isHtmlFile,
  isPdfFile,
  isPreviewableImage,
} from './ArtifactFileIcon'
import DocxPreviewPane from './DocxPreviewPane'
import ImageLightbox from './ImageLightbox'
import RichMarkdown, { HighlightedCodeBlock } from './RichMarkdown'
import { buildArtifactAnalysisPrompt, parseDelimitedTable } from '../lib/csvPreview'
import { summarizeArtifactStorage } from '../lib/artifactSummary'
import { ActionMenu, FilterToolbar, PageHeader, Pagination, SearchableSelect, usePagination } from './ui'
import {
  AgentItem,
  ArtifactItem,
  CredentialItem,
  KBItem,
  RuntimeItem,
  XLSXSheetPreview,
  apiHeaders,
  apiJSON,
  downloadWithAuth,
  fetchBlobUrlWithAuth,
  fetchTextWithAuth,
  formatBytes,
} from '../lib/api'

export type AssetsSection = 'credentials' | 'artifacts' | 'runtimes'

interface Props {
  section: AssetsSection
  agents: AgentItem[]
  onJumpToSessionTrace?: (sessionId: string) => void
  onOpenSession?: (sessionId: string) => void
  onAnalyzeArtifact?: (artifact: ArtifactItem, prompt: string) => void
  onReloadGlobal?: () => void
}

function AuthImageThumbnail({
  url,
  alt,
  fallback,
}: {
  url: string
  alt: string
  fallback: React.ReactNode
}) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    let blobUrl = ''
    setFailed(false)
    fetchBlobUrlWithAuth(`${url}?inline=1`)
      .then((u) => {
        if (!active) {
          URL.revokeObjectURL(u)
          return
        }
        blobUrl = u
        setSrc(u)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [url])

  if (!src || failed) {
    return <>{fallback}</>
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
      onError={() => setFailed(true)}
    />
  )
}

export default function AssetsPage({
  section,
  agents,
  onOpenSession,
  onAnalyzeArtifact,
  onReloadGlobal,
}: Props) {
  const { message, modal } = App.useApp()
  const [availableKBs, setAvailableKBs] = useState<KBItem[]>([])
  const [archiveTarget, setArchiveTarget] = useState<ArtifactItem | null>(null)
  const [archiveKBId, setArchiveKBId] = useState('')
  const [archiveFilename, setArchiveFilename] = useState('')
  const [archiving, setArchiving] = useState(false)
  const [credentials, setCredentials] = useState<CredentialItem[]>([])
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([])
  const [runtimes, setRuntimes] = useState<RuntimeItem[]>([])
  const [loading, setLoading] = useState(false)

  // Search / filters
  const [keyword, setKeyword] = useState('')
  const [artifactAgentFilter, setArtifactAgentFilter] = useState('')

  // Modals & Preview Drawer
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [previewArtifact, setPreviewArtifact] = useState<ArtifactItem | null>(null)
  const [previewTextData, setPreviewTextData] = useState<{
    previewable: boolean
    language: string
    content: string
    truncated?: boolean
    sheets?: XLSXSheetPreview[]
  } | null>(null)
  const [previewSheetIdx, setPreviewSheetIdx] = useState(0)
  const [previewTableSearch, setPreviewTableSearch] = useState('')
  const [previewBlobUrl, setPreviewBlobUrl] = useState('')
  const [previewHtmlContent, setPreviewHtmlContent] = useState<string | null>(null)
  const [previewHtmlTab, setPreviewHtmlTab] = useState<'render' | 'source'>('render')
  const [previewCopied, setPreviewCopied] = useState(false)
  const [previewDocxBlob, setPreviewDocxBlob] = useState<Blob | null>(null)
  const [lightboxImg, setLightboxImg] = useState<{ src: string; alt: string; downloadUrl: string; filename: string } | null>(null)
  const [deletingArtifactId, setDeletingArtifactId] = useState('')
  const [selectedArtIds, setSelectedArtIds] = useState<string[]>([])
  const [batchZipping, setBatchZipping] = useState(false)
  const [batchDeleting, setBatchDeleting] = useState(false)
  const [artTypeFilter, setArtTypeFilter] = useState<'all' | 'office' | 'code' | 'web'>('all')
  const [artViewMode, setArtViewMode] = useState<'grid' | 'list'>('grid')
  const [rotateTarget, setRotateTarget] = useState<CredentialItem | null>(null)
  const [rotateSecret, setRotateSecret] = useState('')

  // Credential creation form fields
  const [credName, setCredName] = useState('')
  const [credType, setCredType] = useState('api_key')
  const [credDesc, setCredDesc] = useState('')
  const [credSecret, setCredSecret] = useState('')

  function closePreviewArtifact() {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl)
      setPreviewBlobUrl('')
    }
    setPreviewArtifact(null)
    setPreviewTextData(null)
    setPreviewHtmlContent(null)
    setPreviewHtmlTab('render')
    setPreviewCopied(false)
    setPreviewDocxBlob(null)
    setPreviewSheetIdx(0)
    setPreviewTableSearch('')
  }

  function deleteArtifact(a: ArtifactItem) {
    modal.confirm({
      title: `确定彻底删除交付产物「${a.filename}」？`,
      content: '将同步释放对象存储空间，此操作不可恢复。',
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setDeletingArtifactId(a.id)
        try {
          await apiJSON(`/api/v1/artifacts/${a.id}`, { method: 'DELETE' })
          message.success(`已清理产物「${a.filename}」并回收存储`)
          refreshAll()
        } catch (e: any) {
          message.error('删除失败：' + (e?.message || '未知错误'))
        } finally {
          setDeletingArtifactId('')
        }
      },
    })
  }

  async function refreshAll() {
    setLoading(true)
    try {
      if (section === 'credentials') {
        const cr = await apiJSON<{ items: CredentialItem[] }>('/api/v1/credentials')
        setCredentials(cr.items || [])
      } else if (section === 'artifacts') {
        const [ar, kbRes] = await Promise.all([
          apiJSON<{ items: ArtifactItem[] }>('/api/v1/artifacts'),
          apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases').catch(() => ({ items: [] })),
        ])
        setArtifacts(ar.items || [])
        setAvailableKBs(kbRes.items || [])
      } else if (section === 'runtimes') {
        const rt = await apiJSON<{ items: RuntimeItem[] }>('/api/v1/runtimes')
        setRuntimes(rt.items || [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    refreshAll().catch(() => {})
    setKeyword('')
    setShowCreateModal(false)
  }, [section])

  async function addCredential() {
    if (!credName.trim() || !credSecret.trim()) {
      message.warning('请完整填写凭据名称与密钥值')
      return
    }
    try {
      await apiJSON('/api/v1/credentials', {
        method: 'POST',
        body: JSON.stringify({
          name: credName.trim(),
          cred_type: credType,
          description: credDesc.trim() || '企业托管凭据',
          secret_value: credSecret.trim(),
        }),
      })
      setCredName('')
      setCredDesc('')
      setCredSecret('')
      setShowCreateModal(false)
      message.success('凭据已使用 AES-256-GCM 加密入库')
      refreshAll()
    } catch (e: any) {
      message.error(`新增凭据失败：${e?.message || '请稍后重试'}`)
    }
  }

  async function handleRotate() {
    if (!rotateTarget || !rotateSecret.trim()) {
      message.warning('请先输入新的密钥内容')
      return
    }
    try {
      await apiJSON(`/api/v1/credentials/${rotateTarget.id}/rotate`, {
        method: 'POST',
        body: JSON.stringify({ secret_value: rotateSecret.trim() }),
      })
      setRotateTarget(null)
      setRotateSecret('')
      message.success('密钥轮换成功，旧密文已覆盖')
      refreshAll()
    } catch (e: any) {
      message.error(`密钥轮换失败：${e?.message || '请稍后重试'}`)
    }
  }

  async function destroyRuntime(id: string) {
    try {
      await apiJSON(`/api/v1/runtimes/${id}`, { method: 'DELETE' })
      message.success('沙箱容器已销毁并释放资源')
      refreshAll()
    } catch (err: any) {
      message.error(err?.message || '销毁沙箱失败')
    }
  }

  async function sweepRuntimes() {
    try {
      const res = await apiJSON<{ reaped: number; message?: string }>('/api/v1/runtimes/sweep?force_all=1', {
        method: 'POST',
      })
      message.success(res.message || `已回收 ${res.reaped} 个闲置沙箱`)
      refreshAll()
    } catch (err: any) {
      message.error(err?.message || '回收沙箱失败')
    }
  }

  const metaMap: Record<AssetsSection, { title: string; subtitle: string; createLabel?: string }> = {
    credentials: {
      title: '凭证管理 (AES-256-GCM 保险库)',
      subtitle: '统一加密托管外部 API Key / OAuth Token，沙箱容器永不可见明文，支持一键无感轮换密钥。',
      createLabel: '新增凭据',
    },
    artifacts: {
      title: '文件中心',
      subtitle: '集中查看、预览与下载助手生成的表格、文档、报告与图片。',
    },
    runtimes: {
      title: '沙箱运行时监控 (Sandbox Runtime)',
      subtitle: '实时观测每个任务会话分配的独立 Docker 隔离容器（CPU/内存配额、挂载目录），支持一键销毁释放。',
    },
  }

  const currentMeta = metaMap[section]
  const kw = keyword.trim().toLowerCase()

  const filteredCredentials = credentials.filter(
    (c) => !kw || c.name.toLowerCase().includes(kw) || c.cred_type.toLowerCase().includes(kw),
  )
  const filteredArtifacts = artifacts.filter(
    (a) =>
      (!kw || a.filename.toLowerCase().includes(kw) || a.session_id.toLowerCase().includes(kw)) &&
      (!artifactAgentFilter || a.agent_id === artifactAgentFilter),
  )
  const visibleArtifacts = filteredArtifacts.filter((a) => {
    const fn = a.filename.toLowerCase()
    if (artTypeFilter === 'office') return /\.(xlsx|xls|csv|pdf|docx|pptx)$/.test(fn)
    if (artTypeFilter === 'web') return /\.(html|htm|md|svg|png|jpg|jpeg|webp|gif)$/.test(fn)
    if (artTypeFilter === 'code') return /\.(py|js|ts|tsx|go|json|yaml|yml|sql|sh|txt)$/.test(fn)
    return true
  })

  const artifactsPager = usePagination(visibleArtifacts, 12)
  const credentialsPager = usePagination(filteredCredentials, 10)
  const runtimesPager = usePagination(runtimes, 10)

  async function openArtifactPreview(a: ArtifactItem) {
    const isImg = isPreviewableImage(a.filename) || Boolean(a.mime_type?.startsWith('image/'))
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl)
      setPreviewBlobUrl('')
    }
    setPreviewTextData(null)
    setPreviewHtmlContent(null)
    setPreviewDocxBlob(null)
    setPreviewSheetIdx(0)
    setPreviewTableSearch('')
    if (isImg) {
      try {
        const blobUrl = await fetchBlobUrlWithAuth(`${a.download_url}?inline=1`)
        setLightboxImg({
          src: blobUrl,
          alt: a.filename,
          downloadUrl: a.download_url,
          filename: a.filename,
        })
      } catch {
        message.error('图片加载失败，请直接下载')
      }
      return
    }
    setPreviewArtifact(a)
    if (isDocxFile(a.filename)) {
      try {
        const res = await fetch(`${a.download_url}?inline=1`, { headers: apiHeaders() })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        setPreviewDocxBlob(await res.blob())
      } catch {
        message.error('Word 预览加载失败，请直接下载')
      }
    } else if (isHtmlFile(a.filename)) {
      try {
        const html = await fetchTextWithAuth(`${a.download_url}?inline=1`)
        setPreviewHtmlContent(html)
      } catch {
        message.error('HTML 预览加载失败，请直接下载')
      }
    } else if (isPdfFile(a.filename)) {
      try {
        const blob = await fetchBlobUrlWithAuth(`${a.download_url}?inline=1`)
        setPreviewBlobUrl(blob)
      } catch {
        message.error('预览加载失败，请直接下载')
      }
    } else {
      try {
        const data = await apiJSON<any>(`/api/v1/artifacts/${a.id}/preview`)
        setPreviewTextData(data)
      } catch {
        message.error('文件预览加载失败')
      }
    }
  }

  function canPreviewArtifact(a: ArtifactItem) {
    const isImg = isPreviewableImage(a.filename) || Boolean(a.mime_type?.startsWith('image/'))
    return (
      isImg ||
      isDocxFile(a.filename) ||
      isPdfFile(a.filename) ||
      isHtmlFile(a.filename) ||
      /\.(md|txt|json|csv|xlsx|py|go|ts|js|yaml|yml|sql|sh)$/i.test(a.filename)
    )
  }

  function buildArtifactMenuItems(a: ArtifactItem) {
    const isImg = isPreviewableImage(a.filename) || Boolean(a.mime_type?.startsWith('image/'))
    return [
      ...(onOpenSession && a.session_id
        ? [
            {
              label: '查看来源对话',
              icon: <MessageSquare className="h-3.5 w-3.5" />,
              onClick: () => onOpenSession(a.session_id),
            },
          ]
        : []),
      ...(!isImg && availableKBs.length > 0
        ? [
            {
              label: '归档入知识库',
              icon: <BookMarked className="h-3.5 w-3.5" />,
              onClick: () => {
                setArchiveTarget(a)
                setArchiveKBId(availableKBs[0]?.id || '')
                setArchiveFilename(a.filename)
              },
            },
          ]
        : []),
      {
        label: deletingArtifactId === a.id ? '删除中...' : '删除文件',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        disabled: deletingArtifactId === a.id,
        dividerBefore: true,
        onClick: () => deleteArtifact(a),
      },
    ]
  }

  const credentialColumns: ColumnsType<CredentialItem> = [
    {
      title: '凭据名称',
      key: 'name',
      render: (_, cr) => (
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
            <KeyRound className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-[#1F2329]">{cr.name}</div>
            <div className="truncate text-[11px] text-[#8F959E]">{cr.description || cr.id}</div>
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'cred_type',
      key: 'cred_type',
      render: (t: string) => (
        <Tag variant="filled" className="m-0 font-mono text-[11px]">
          {t}
        </Tag>
      ),
    },
    {
      title: '脱敏掩码（AES-256-GCM 托管）',
      dataIndex: 'masked_secret',
      key: 'masked_secret',
      render: (s: string) => <span className="font-mono text-xs text-[#0B7A56]">{s}</span>,
    },
    {
      title: '状态 / 最近轮换',
      key: 'status',
      render: (_, cr) => (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag variant="filled" color="success" className="m-0 text-[11px]">
              {cr.status || 'active'}
            </Tag>
            {(cr as any).needs_rotation ? (
              <Tag variant="filled" color="warning" className="m-0 text-[11px]">
                已用 {(cr as any).age_days} 天 · 建议轮换
              </Tag>
            ) : typeof (cr as any).age_days === 'number' ? (
              <Tag variant="filled" className="m-0 text-[11px]">
                已用 {(cr as any).age_days} 天
              </Tag>
            ) : null}
          </div>
          {cr.rotated_at && (
            <div className="mt-1 font-mono text-[10.5px] text-[#8F959E]">
              轮换于 {new Date(cr.rotated_at).toLocaleString()}
            </div>
          )}
        </div>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      align: 'right',
      width: 150,
      render: (_, cr) => (
        <div className="inline-flex items-center gap-1.5">
          <Button
            size="small"
            icon={<RotateCw className="h-3 w-3" />}
            onClick={() => {
              setRotateTarget(cr)
              setRotateSecret('')
            }}
          >
            轮换密钥
          </Button>
          <Popconfirm
            title={`确认永久删除凭据「${cr.name}」？`}
            description="关联连接器将立即失效。"
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={async () => {
              try {
                await apiJSON(`/api/v1/credentials/${cr.id}`, { method: 'DELETE' })
                message.success('凭据已删除')
                refreshAll()
              } catch (err: any) {
                message.error(err?.message || '删除凭据失败')
              }
            }}
          >
            <Tooltip title="删除凭据">
              <Button size="small" danger type="text" icon={<Trash2 className="h-3.5 w-3.5" />} />
            </Tooltip>
          </Popconfirm>
        </div>
      ),
    },
  ]

  const artifactColumns: ColumnsType<ArtifactItem> = [
    {
      title: '文件名',
      dataIndex: 'filename',
      key: 'filename',
      render: (_, a) => (
        <div className="flex min-w-0 items-center gap-3">
          <ArtifactFileIcon filename={a.filename} size="sm" />
          <div className="min-w-0">
            <div
              className="truncate font-medium text-[#1F2329] hover:text-[#0B7A56] cursor-pointer"
              onClick={() => (canPreviewArtifact(a) ? openArtifactPreview(a) : undefined)}
            >
              {a.filename}
            </div>
            <div className="text-[11px] text-[#8F959E]">{getFileCategoryLabel(a.filename)}</div>
          </div>
        </div>
      ),
    },
    {
      title: '大小',
      dataIndex: 'size_bytes',
      key: 'size_bytes',
      width: 110,
      render: (sz: number) => <span className="font-mono text-xs tabular-nums text-[#4E5969]">{formatBytes(sz)}</span>,
    },
    {
      title: '生成时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 170,
      render: (dt: string) => <span className="text-xs text-[#8F959E]">{new Date(dt).toLocaleString()}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      align: 'right',
      width: 190,
      render: (_, a) => (
        <div className="inline-flex items-center gap-1.5">
          {canPreviewArtifact(a) && (
            <Button size="small" icon={<Eye className="h-3 w-3" />} onClick={() => openArtifactPreview(a)}>
              预览
            </Button>
          )}
          <Button
            size="small"
            icon={<Download className="h-3 w-3" />}
            onClick={() =>
              downloadWithAuth(a.download_url, a.filename).catch((e) =>
                message.error('下载失败：' + (e?.message || '未知错误')),
              )
            }
          >
            下载
          </Button>
          <ActionMenu ariaLabel={`更多操作 ${a.filename}`} items={buildArtifactMenuItems(a)} />
        </div>
      ),
    },
  ]

  const runtimeColumns: ColumnsType<RuntimeItem> = [
    {
      title: '沙箱容器 / 驱动',
      key: 'container',
      render: (_, rt) => (
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0B7A56]">
            <Box className="h-4 w-4" />
          </div>
          <div>
            <div className="font-mono font-semibold text-[#1F2329]">{(rt.container_id || rt.id).slice(0, 16)}</div>
            <div className="text-[11px] text-[#8F959E]">Driver: {rt.driver}</div>
          </div>
        </div>
      ),
    },
    {
      title: '绑定会话 (Session)',
      dataIndex: 'session_id',
      key: 'session_id',
      render: (sid: string) => <span className="font-mono text-xs text-[#4E5969]">{sid}</span>,
    },
    {
      title: '资源配额',
      key: 'quota',
      render: (_, rt) => (
        <span className="font-mono text-xs text-[#1F2329]">
          {rt.cpu_limit} vCPU · {rt.memory_mb} MB
        </span>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      render: (st: string) => (
        <Badge status={st === 'running' ? 'success' : 'default'} text={<span className="text-xs">{st}</span>} />
      ),
    },
    {
      title: '最近活跃',
      dataIndex: 'last_active_at',
      key: 'last_active_at',
      render: (dt: string) => <span className="font-mono text-[11px] text-[#8F959E]">{new Date(dt).toLocaleString()}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      align: 'right',
      width: 120,
      render: (_, rt) => (
        <Popconfirm
          title="销毁该沙箱容器？"
          description="将立即释放隔离容器资源。"
          okText="销毁"
          cancelText="取消"
          okButtonProps={{ danger: true }}
          onConfirm={() => destroyRuntime(rt.id)}
        >
          <Button size="small" danger icon={<Trash2 className="h-3 w-3" />}>
            销毁释放
          </Button>
        </Popconfirm>
      ),
    },
  ]

  return (
    <div className="dock-page">
      <PageHeader
        title={currentMeta.title}
        subtitle={currentMeta.subtitle}
        extra={
          <>
            <Button
              loading={loading}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={async () => {
                await refreshAll()
                message.success('文件列表与沙箱状态已刷新')
              }}
            >
              刷新
            </Button>
            {section === 'runtimes' && (
              <Button danger icon={<Trash2 className="h-3.5 w-3.5" />} onClick={sweepRuntimes}>
                一键回收闲置沙箱
              </Button>
            )}
            {currentMeta.createLabel && (
              <Button
                type="primary"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setShowCreateModal(true)}
              >
                {currentMeta.createLabel}
              </Button>
            )}
          </>
        }
      />

      {/* Filter Bar for non-artifacts & non-runtimes */}
      {section !== 'runtimes' && section !== 'artifacts' && (
        <FilterToolbar
          left={
            <Input
              id="assets-keyword-filter"
              name="assets_keyword_filter"
              aria-label="输入关键词快速筛选产物与资产"
              allowClear
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              prefix={<SearchOutlined className="text-[#8F959E]" />}
              placeholder="输入关键词快速筛选..."
              className="w-72"
            />
          }
        />
      )}

      {/* ==================== CREDENTIALS ==================== */}
      {section === 'credentials' && (
        <Card variant="outlined" className="border-[#EAECEF] shadow-none" styles={{ body: { padding: 0 } }}>
          <Table<CredentialItem>
            size="small"
            rowKey="id"
            loading={loading}
            columns={credentialColumns}
            dataSource={credentialsPager.items}
            pagination={false}
            scroll={{ x: 760 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="尚未存入企业凭据，点击右上角「新增凭据」安全托管密钥。"
                />
              ),
            }}
          />
          <Pagination
            total={credentialsPager.total}
            page={credentialsPager.page}
            pageSize={credentialsPager.pageSize}
            onPageChange={credentialsPager.setPage}
            onPageSizeChange={credentialsPager.setPageSize}
          />
        </Card>
      )}

      {/* ==================== ARTIFACTS (MaxKB × Drive-inspired Artifacts Center) ==================== */}
      {section === 'artifacts' && (
        <div className="space-y-4">
          {/* Sleek Borderless Storage Summary Strip */}
          {artifacts.length > 0 && (() => {
            const st = summarizeArtifactStorage(artifacts)
            return (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg bg-[#F8F9FB] px-4 py-2.5 text-xs">
                <span className="flex items-center gap-2 text-[#4E5969]">
                  <span>总存储</span>
                  <strong className="font-mono font-semibold tabular-nums text-[#1F2329]">
                    {formatBytes(st.totalBytes)}
                  </strong>
                  <span className="text-[#8F959E]">({st.totalCount} 份文件)</span>
                </span>
                <span className="h-3.5 w-px bg-[#E5E7EB]" />
                <span className="text-[#4E5969]">
                  表格与文档 <strong className="font-mono font-semibold text-[#0B7A56]">{st.officeCount}</strong>
                </span>
                <span className="text-[#4E5969]">
                  图表与报告 <strong className="font-mono font-semibold text-[#2563EB]">{st.visualCount}</strong>
                </span>
                <span className="text-[#4E5969]">
                  文本与代码 <strong className="font-mono font-semibold text-[#4E5969]">{st.codeCount}</strong>
                </span>
              </div>
            )
          })()}

          <FilterToolbar
            className="mb-0"
            left={
              <Segmented
                value={artTypeFilter}
                onChange={(v) => setArtTypeFilter(v as typeof artTypeFilter)}
                options={[
                  { value: 'all', label: '全部文件' },
                  { value: 'office', label: '表格与文档' },
                  { value: 'web', label: '报告与图片' },
                  { value: 'code', label: '文本与代码' },
                ]}
              />
            }
            right={
              <>
                <Input
                  id="assets-keyword-filter"
                  name="assets_keyword_filter"
                  aria-label="搜索文件名"
                  allowClear
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  prefix={<SearchOutlined className="text-[#8F959E]" />}
                  placeholder="搜索文件名..."
                  className="w-52"
                />
                <SearchableSelect
                  id="assets-agent-filter"
                  ariaLabel="按智能体筛选产物"
                  allowClear
                  clearLabel="全部助手"
                  placeholder="全部助手"
                  searchPlaceholder="搜索助手名称..."
                  className="w-44"
                  value={artifactAgentFilter}
                  onChange={(val) => setArtifactAgentFilter(val)}
                  options={agents.map((a) => ({
                    value: a.id,
                    label: a.name,
                    sublabel: a.slug,
                  }))}
                />
                <Segmented
                  value={artViewMode}
                  onChange={(v) => setArtViewMode(v as 'grid' | 'list')}
                  options={[
                    { value: 'grid', icon: <AppstoreOutlined />, title: '卡片网格' },
                    { value: 'list', icon: <BarsOutlined />, title: '紧凑列表' },
                  ]}
                />
              </>
            }
          />

          {/* Batch Selection Bar */}
          {selectedArtIds.length > 0 && (
            <Alert
              type="success"
              showIcon
              title={
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium">已勾选 {selectedArtIds.length} 个文件</span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="primary"
                      size="small"
                      loading={batchZipping}
                      icon={<Download className="h-3 w-3" />}
                      onClick={async () => {
                        setBatchZipping(true)
                        try {
                          const resp = await fetch('/api/v1/artifacts/batch-zip', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', ...apiHeaders() },
                            body: JSON.stringify({ artifact_ids: selectedArtIds }),
                          })
                          if (!resp.ok) {
                            const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }))
                            throw new Error(err.error || `HTTP ${resp.status}`)
                          }
                          const blob = await resp.blob()
                          const url = URL.createObjectURL(blob)
                          const a = document.createElement('a')
                          a.href = url
                          a.download = `corpdock-files-${new Date().toISOString().slice(0, 10)}.zip`
                          a.click()
                          URL.revokeObjectURL(url)
                          message.success(`已打包下载 ${selectedArtIds.length} 个文件 (.zip)`)
                          setSelectedArtIds([])
                        } catch (e: any) {
                          message.error('打包下载失败：' + (e?.message || '请稍后重试'))
                        } finally {
                          setBatchZipping(false)
                        }
                      }}
                    >
                      {batchZipping ? '打包中...' : '打包下载 ZIP'}
                    </Button>
                    <Button
                      danger
                      size="small"
                      loading={batchDeleting}
                      icon={<Trash2 className="h-3 w-3" />}
                      onClick={() => {
                        modal.confirm({
                          title: `确认批量删除已勾选的 ${selectedArtIds.length} 个交付文件？`,
                          content: '将同步回收存储空间，此操作不可撤销。',
                          okText: '确认删除',
                          cancelText: '取消',
                          okButtonProps: { danger: true },
                          onOk: async () => {
                            setBatchDeleting(true)
                            try {
                              const res = await apiJSON<{ deleted_count: number; freed_bytes: number }>(
                                '/api/v1/artifacts/batch-delete',
                                {
                                  method: 'POST',
                                  body: JSON.stringify({ artifact_ids: selectedArtIds }),
                                },
                              )
                              message.success(
                                `已批量清理 ${res.deleted_count} 个文件，释放 ${formatBytes(res.freed_bytes || 0)}`,
                              )
                              setSelectedArtIds([])
                              refreshAll()
                            } catch (e: any) {
                              message.error('批量删除失败：' + (e?.message || '请稍后重试'))
                            } finally {
                              setBatchDeleting(false)
                            }
                          },
                        })
                      }}
                    >
                      {batchDeleting ? '删除中...' : '批量删除'}
                    </Button>
                    <Button size="small" type="text" onClick={() => setSelectedArtIds([])}>
                      取消
                    </Button>
                  </div>
                </div>
              }
            />
          )}

          {artViewMode === 'grid' ? (
            artifactsPager.items.length === 0 ? (
              <Card variant="outlined" className="border-[#EAECEF] py-12">
                <Empty description="暂无匹配文件，可在对话中让助手生成表格、报告或图表。" />
              </Card>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {artifactsPager.items.map((a) => {
                    const isChecked = selectedArtIds.includes(a.id)
                    const isImg = isPreviewableImage(a.filename) || Boolean(a.mime_type?.startsWith('image/'))
                    const canPreview = canPreviewArtifact(a)
                    const ext = getFileExtension(a.filename).toUpperCase() || 'FILE'
                    const tintBg = isHtmlFile(a.filename)
                      ? 'bg-[#EEF2FF]'
                      : isImg
                        ? 'bg-[#F5F3FF]'
                        : isPdfFile(a.filename)
                          ? 'bg-[#FFF1F2]'
                          : /\.(xlsx|csv|docx?)$/i.test(a.filename)
                            ? 'bg-[#ECFDF5]'
                            : 'bg-[#F4F5F7]'
                    return (
                      <Card
                        key={a.id}
                        size="small"
                        variant="outlined"
                        hoverable={canPreview}
                        onClick={() => (canPreview ? openArtifactPreview(a) : undefined)}
                        className={`group overflow-hidden shadow-xs ${
                          isChecked ? 'border-[#0D9468]' : 'border-[#EAECEF]'
                        } ${canPreview ? 'cursor-pointer' : ''}`}
                        styles={{ body: { padding: 0 } }}
                      >
                        <div className={`relative flex h-36 items-center justify-center overflow-hidden ${tintBg}`}>
                          {isImg ? (
                            <AuthImageThumbnail
                              url={a.download_url}
                              alt={a.filename}
                              fallback={
                                <div className="transition-transform duration-200 group-hover:scale-105">
                                  <ArtifactFileIcon filename={a.filename} size="md" />
                                </div>
                              }
                            />
                          ) : (
                            <div className="transition-transform duration-200 group-hover:scale-105">
                              <ArtifactFileIcon filename={a.filename} size="md" />
                            </div>
                          )}
                          <Tag
                            variant="filled"
                            className="absolute right-2 bottom-2 m-0 bg-white/90 font-mono text-[10px]"
                          >
                            {ext}
                          </Tag>
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute top-2 left-2 rounded bg-white/90 px-1 py-0.5 transition ${
                              isChecked ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            <Checkbox
                              aria-label={`选择文件 ${a.filename}`}
                              checked={isChecked}
                              onChange={(e) =>
                                setSelectedArtIds((prev) =>
                                  e.target.checked ? [...prev, a.id] : prev.filter((id) => id !== a.id),
                                )
                              }
                            />
                          </div>
                        </div>

                        <div className="p-3">
                          <div
                            className="truncate text-[13px] font-semibold text-[#1F2329] group-hover:text-[#0B7A56]"
                            title={a.filename}
                          >
                            {a.filename}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-[#8F959E]">
                            <span>{getFileCategoryLabel(a.filename)}</span>
                            <span>·</span>
                            <span className="font-mono tabular-nums">{formatBytes(a.size_bytes)}</span>
                          </div>

                          <div
                            className="mt-3 flex items-center justify-between border-t border-[#EFEFF2] pt-2.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="text-[11px] text-[#8F959E]">
                              {new Date(a.created_at).toLocaleDateString()}
                            </span>
                            <div className="flex items-center gap-1">
                              {canPreview && (
                                <Button size="small" type="text" onClick={() => openArtifactPreview(a)}>
                                  预览
                                </Button>
                              )}
                              <Tooltip title="下载文件">
                                <Button
                                  size="small"
                                  type="text"
                                  aria-label={`下载 ${a.filename}`}
                                  icon={<Download className="h-3.5 w-3.5" />}
                                  onClick={() =>
                                    downloadWithAuth(a.download_url, a.filename).catch((e) =>
                                      message.error('下载失败：' + (e?.message || '未知错误')),
                                    )
                                  }
                                />
                              </Tooltip>
                              <ActionMenu ariaLabel={`更多操作 ${a.filename}`} items={buildArtifactMenuItems(a)} />
                            </div>
                          </div>
                        </div>
                      </Card>
                    )
                  })}
                </div>
                {artifactsPager.totalPages > 1 && (
                  <div className="overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
                    <Pagination
                      total={artifactsPager.total}
                      page={artifactsPager.page}
                      pageSize={artifactsPager.pageSize}
                      onPageChange={artifactsPager.setPage}
                      onPageSizeChange={artifactsPager.setPageSize}
                      pageSizeOptions={[12, 24, 50]}
                    />
                  </div>
                )}
              </>
            )
          ) : (
            <Card variant="outlined" className="border-[#EAECEF] shadow-none" styles={{ body: { padding: 0 } }}>
              <Table<ArtifactItem>
                size="small"
                rowKey="id"
                loading={loading}
                columns={artifactColumns}
                dataSource={artifactsPager.items}
                pagination={false}
                scroll={{ x: 720 }}
                rowSelection={{
                  selectedRowKeys: selectedArtIds,
                  onChange: (keys) => setSelectedArtIds(keys.map(String).slice(0, 50)),
                }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无文件" /> }}
              />
              <Pagination
                total={artifactsPager.total}
                page={artifactsPager.page}
                pageSize={artifactsPager.pageSize}
                onPageChange={artifactsPager.setPage}
                onPageSizeChange={artifactsPager.setPageSize}
                pageSizeOptions={[12, 24, 50]}
              />
            </Card>
          )}
        </div>
      )}

      {/* ==================== RUNTIMES ==================== */}
      {section === 'runtimes' && (
        <Card variant="outlined" className="border-[#EAECEF] shadow-none" styles={{ body: { padding: 0 } }}>
          <Table<RuntimeItem>
            size="small"
            rowKey="id"
            loading={loading}
            columns={runtimeColumns}
            dataSource={runtimesPager.items}
            pagination={false}
            scroll={{ x: 760 }}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="当前没有运行中的沙箱容器；触发一次数据分析任务时将自动按需拉起隔离容器。"
                />
              ),
            }}
          />
          <Pagination
            total={runtimesPager.total}
            page={runtimesPager.page}
            pageSize={runtimesPager.pageSize}
            onPageChange={runtimesPager.setPage}
            onPageSizeChange={runtimesPager.setPageSize}
          />
        </Card>
      )}

      {/* ==================== CREATE CREDENTIAL MODAL ==================== */}
      <Modal
        open={showCreateModal}
        onCancel={() => setShowCreateModal(false)}
        destroyOnHidden
        width={540}
        title={currentMeta.createLabel}
        okText="确认保存"
        cancelText="取消"
        onOk={() => {
          if (section === 'credentials') addCredential()
        }}
      >
        <div className="space-y-3.5 pt-2 text-xs">
          {section === 'credentials' && (
            <>
              <div>
                <label htmlFor="assets-cred-name" className="mb-1.5 block font-medium text-[#1F2329]">
                  凭据名称
                </label>
                <Input
                  id="assets-cred-name"
                  name="credential_name"
                  value={credName}
                  onChange={(e) => setCredName(e.target.value)}
                  placeholder="例如：ERP 生产环境 Token"
                />
              </div>
              <div>
                <label htmlFor="assets-cred-type" className="mb-1.5 block font-medium text-[#1F2329]">
                  凭据类型
                </label>
                <Select
                  id="assets-cred-type"
                  className="w-full"
                  value={credType}
                  onChange={(v) => setCredType(v)}
                  options={[
                    { value: 'api_key', label: 'API Key' },
                    { value: 'bearer_token', label: 'Bearer Token' },
                    { value: 'oauth_client', label: 'OAuth Client Secret' },
                  ]}
                />
              </div>
              <div>
                <label htmlFor="assets-cred-secret" className="mb-1.5 block font-medium text-[#1F2329]">
                  密钥明文（自动 AES-256-GCM 加密）
                </label>
                <Input.Password
                  id="assets-cred-secret"
                  name="credential_secret"
                  autoComplete="new-password"
                  value={credSecret}
                  onChange={(e) => setCredSecret(e.target.value)}
                  placeholder="sk-..."
                  className="font-mono text-xs"
                />
              </div>
              <div>
                <label htmlFor="assets-cred-desc" className="mb-1.5 block font-medium text-[#1F2329]">
                  用途备注
                </label>
                <Input
                  id="assets-cred-desc"
                  name="credential_description"
                  value={credDesc}
                  onChange={(e) => setCredDesc(e.target.value)}
                />
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* ==================== ROTATE CREDENTIAL MODAL ==================== */}
      <Modal
        open={Boolean(rotateTarget)}
        onCancel={() => setRotateTarget(null)}
        destroyOnHidden
        width={460}
        title={rotateTarget ? `轮换凭据密钥 · ${rotateTarget.name}` : ''}
        okText="确认轮换"
        cancelText="取消"
        onOk={handleRotate}
      >
        {rotateTarget && (
          <div className="space-y-3.5 pt-2 text-xs">
            <div className="rounded-md bg-[#F8F9FB] px-3 py-2 text-[#4E5969]">
              当前脱敏掩码：<span className="font-mono text-[#0B7A56]">{rotateTarget.masked_secret}</span>
            </div>
            <div>
              <label htmlFor="assets-rotate-secret" className="mb-1.5 block font-medium text-[#1F2329]">
                输入新密钥明文
              </label>
              <Input.Password
                id="assets-rotate-secret"
                name="rotate_secret"
                autoComplete="new-password"
                value={rotateSecret}
                onChange={(e) => setRotateSecret(e.target.value)}
                placeholder="输入新密钥，提交后即时重加密生效"
                className="font-mono text-xs"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* ==================== ARTIFACT PREVIEW DRAWER ==================== */}
      <Drawer
        open={Boolean(previewArtifact)}
        onClose={closePreviewArtifact}
        destroyOnHidden
        size={960}
        styles={{
          header: { padding: '12px 20px' },
          body: { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
        }}
        title={
          previewArtifact ? (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[#1F2329]">{previewArtifact.filename}</div>
              <div className="font-mono text-[11px] font-normal text-[#8F959E]">
                {formatBytes(previewArtifact.size_bytes)} · {previewArtifact.mime_type}
              </div>
            </div>
          ) : null
        }
        extra={
          previewArtifact ? (
            <div className="flex flex-wrap items-center gap-2">
              {previewHtmlContent !== null && (
                <>
                  <Segmented
                    size="small"
                    value={previewHtmlTab}
                    onChange={(v) => setPreviewHtmlTab(v as 'render' | 'source')}
                    options={[
                      { value: 'render', label: '网页' },
                      {
                        value: 'source',
                        label: (
                          <span className="inline-flex items-center gap-1">
                            <Code2 className="h-3 w-3" />
                            <span>源码</span>
                          </span>
                        ),
                      },
                    ]}
                  />
                  <Button
                    size="small"
                    icon={
                      previewCopied ? (
                        <Check className="h-3.5 w-3.5 text-[#0D9468]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )
                    }
                    onClick={async () => {
                      const ok = await copyTextReliable(previewHtmlContent)
                      if (ok) {
                        setPreviewCopied(true)
                        setTimeout(() => setPreviewCopied(false), 1800)
                      } else {
                        message.error('复制失败：浏览器限制了剪贴板权限')
                      }
                    }}
                  >
                    {previewCopied ? '已复制' : '复制源码'}
                  </Button>
                </>
              )}
              {onAnalyzeArtifact && (
                <Button
                  size="small"
                  icon={<Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />}
                  onClick={() => {
                    const target = previewArtifact
                    const prompt = buildArtifactAnalysisPrompt(target.filename)
                    closePreviewArtifact()
                    onAnalyzeArtifact(target, prompt)
                  }}
                >
                  带此文件问数分析
                </Button>
              )}
              <Button
                type="primary"
                size="small"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() =>
                  downloadWithAuth(previewArtifact.download_url, previewArtifact.filename).catch((e) =>
                    message.error('下载失败：' + (e?.message || '未知错误')),
                  )
                }
              >
                下载文件
              </Button>
            </div>
          ) : null
        }
      >
        {previewArtifact && (
          previewDocxBlob ? (
            <div className="flex-1 overflow-hidden">
              <DocxPreviewPane data={previewDocxBlob} filename={previewArtifact.filename} />
            </div>
          ) : isPdfFile(previewArtifact.filename) && previewBlobUrl ? (
            <iframe src={previewBlobUrl} title={previewArtifact.filename} className="w-full flex-1 border-0 bg-[#F4F5F7]" />
          ) : (previewTextData?.language === 'xlsx_table' && previewTextData.sheets) ||
            (previewTextData && ['csv', 'tsv'].includes(getFileExtension(previewArtifact.filename))) ? (
            (() => {
              const sheets =
                previewTextData?.language === 'xlsx_table' && previewTextData.sheets
                  ? previewTextData.sheets
                  : [parseDelimitedTable(previewTextData?.content || '', previewArtifact.filename)]
              const safeIdx = Math.min(previewSheetIdx, Math.max(0, sheets.length - 1))
              const sheet = sheets[safeIdx]
              const q = previewTableSearch.trim().toLowerCase()
              const header = sheet?.rows?.[0] || []
              const allBody = sheet?.rows?.slice(1) || []
              const filteredBody = q
                ? allBody.filter((r) => r.some((cell) => String(cell ?? '').toLowerCase().includes(q)))
                : allBody
              return (
                <div className="flex flex-1 flex-col overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F8F9FB] px-4 py-2">
                    <Tabs
                      size="small"
                      activeKey={String(safeIdx)}
                      onChange={(k) => setPreviewSheetIdx(Number(k))}
                      tabBarStyle={{ marginBottom: 0 }}
                      items={sheets.map((sh, i) => ({
                        key: String(i),
                        label: `${sh.name} (${sh.total_rows} 行)`,
                      }))}
                    />
                    <div className="flex items-center gap-2">
                      <Input
                        id="artifact-table-filter"
                        name="artifact_table_filter"
                        aria-label="筛选表格行"
                        size="small"
                        allowClear
                        value={previewTableSearch}
                        onChange={(e) => setPreviewTableSearch(e.target.value)}
                        prefix={<SearchOutlined className="text-[#8F959E]" />}
                        placeholder="筛选行内容..."
                        className="w-44"
                      />
                      {q && (
                        <Tag variant="filled" color="success" className="m-0 text-[11px]">
                          匹配 {filteredBody.length}/{allBody.length} 行
                        </Tag>
                      )}
                      {sheet?.truncated && (
                        <span className="text-[11px] text-[#8F959E]">当前预览前 {sheet.rows.length} 行</span>
                      )}
                    </div>
                  </div>
                  <div className="flex-1 overflow-auto bg-white p-4">
                    {!sheet || sheet.rows.length === 0 ? (
                      <Empty description="该工作表暂无数据" />
                    ) : (
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="bg-[#F8F9FB] text-[#1F2329]">
                            <th className="w-10 border border-[#EAECEF] px-2 py-2 text-center font-mono text-[10px] text-[#8F959E]">
                              #
                            </th>
                            {header.map((cell, ci) => (
                              <th key={ci} className="whitespace-nowrap border border-[#EAECEF] px-3 py-2 font-semibold">
                                {cell || `列 ${ci + 1}`}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredBody.length === 0 ? (
                            <tr>
                              <td colSpan={header.length + 1} className="py-8 text-center text-xs text-[#8F959E]">
                                未匹配到包含「{previewTableSearch}」的数据行
                              </td>
                            </tr>
                          ) : (
                            filteredBody.map((row, ri) => (
                              <tr key={ri} className={ri % 2 === 1 ? 'bg-[#FAFAFB]' : 'bg-white'}>
                                <td className="border border-[#EFEFF2] px-2 py-1.5 text-center font-mono text-[10px] text-[#8F959E]">
                                  {ri + 2}
                                </td>
                                {header.map((_, ci) => (
                                  <td key={ci} className="whitespace-nowrap border border-[#EFEFF2] px-3 py-1.5 text-[#1F2329]">
                                    {row[ci] ?? ''}
                                  </td>
                                ))}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )
            })()
          ) : previewTextData ? (
            <div className="flex-1 overflow-auto bg-white p-5">
              {getFileExtension(previewArtifact.filename) === 'md' ? (
                <div className="mx-auto max-w-3xl">
                  <RichMarkdown content={previewTextData.content} />
                </div>
              ) : (
                <HighlightedCodeBlock
                  lang={previewTextData.language || getFileExtension(previewArtifact.filename)}
                  code={previewTextData.content}
                />
              )}
            </div>
          ) : previewHtmlContent !== null ? (
            previewHtmlTab === 'source' ? (
              <div className="flex-1 overflow-auto bg-white p-5">
                <HighlightedCodeBlock lang="html" code={previewHtmlContent} />
              </div>
            ) : (
              <iframe
                srcDoc={previewHtmlContent}
                title={previewArtifact.filename}
                sandbox="allow-scripts allow-forms"
                className="h-full min-h-0 w-full flex-1 border-0 bg-white"
              />
            )
          ) : (
            <iframe
              src={previewBlobUrl || `${previewArtifact.download_url}?inline=1`}
              title={previewArtifact.filename}
              sandbox="allow-scripts"
              className="h-full min-h-0 w-full flex-1 border-0 bg-white"
            />
          )
        )}
      </Drawer>

      {/* ==================== ARCHIVE TO KB MODAL ==================== */}
      <Modal
        open={Boolean(archiveTarget)}
        onCancel={() => setArchiveTarget(null)}
        destroyOnHidden
        width={460}
        title={
          <span className="inline-flex items-center gap-2">
            <BookMarked className="h-4 w-4 text-[#0D9468]" />
            <span>归档至企业知识库</span>
          </span>
        }
        okText={archiving ? '正在解析索引...' : '确认归档入库'}
        cancelText="取消"
        confirmLoading={archiving}
        okButtonProps={{ disabled: !archiveKBId }}
        onOk={async () => {
          if (!archiveTarget || !archiveKBId) return
          setArchiving(true)
          try {
            await apiJSON(`/api/v1/artifacts/${archiveTarget.id}/archive-to-kb`, {
              method: 'POST',
              body: JSON.stringify({
                kb_id: archiveKBId,
                filename: archiveFilename.trim() || archiveTarget.filename,
              }),
            })
            const kbName = availableKBs.find((k) => k.id === archiveKBId)?.name || '知识库'
            message.success(`已成功归档至「${kbName}」并完成切片向量索引`)
            setArchiveTarget(null)
            onReloadGlobal?.()
          } catch (e: any) {
            message.error('归档失败：' + (e?.message || '请确认知识库权限或文件格式'))
          } finally {
            setArchiving(false)
          }
        }}
      >
        {archiveTarget && (
          <div className="space-y-3.5 pt-2 text-xs">
            <p className="m-0 text-[#646A73]">
              将文件「{archiveTarget.filename}」直接解析切片并写入目标知识库，归档后授权部门员工即可在对话中随时检索溯源。
            </p>
            <div>
              <label htmlFor="archive-kb-select" className="mb-1.5 block font-medium text-[#1F2329]">
                目标知识库
              </label>
              <Select
                id="archive-kb-select"
                className="w-full"
                value={archiveKBId}
                onChange={(v) => setArchiveKBId(v)}
                options={availableKBs.map((k) => ({ value: k.id, label: k.name }))}
              />
            </div>
            <div>
              <label htmlFor="archive-doc-name" className="mb-1.5 block font-medium text-[#1F2329]">
                知识库文档标题
              </label>
              <Input
                id="archive-doc-name"
                name="archive_doc_name"
                value={archiveFilename}
                onChange={(e) => setArchiveFilename(e.target.value)}
              />
            </div>
          </div>
        )}
      </Modal>

      {lightboxImg && (
        <ImageLightbox
          src={lightboxImg.src}
          alt={lightboxImg.alt}
          onClose={() => {
            URL.revokeObjectURL(lightboxImg.src)
            setLightboxImg(null)
          }}
          onDownload={() =>
            downloadWithAuth(lightboxImg.downloadUrl, lightboxImg.filename).catch(() =>
              message.error('图片下载失败'),
            )
          }
        />
      )}
    </div>
  )
}
