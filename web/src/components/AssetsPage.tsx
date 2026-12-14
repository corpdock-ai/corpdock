import { useEffect, useState } from 'react'
import {
  BookMarked,
  Box,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  KeyRound,
  LayoutGrid,
  List,
  MessageSquare,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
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
import { ActionMenu, Pagination, SearchableSelect, usePagination } from './ui'
import {
  AgentItem,
  ArtifactItem,
  AutomationItem,
  ConnectorItem,
  CredentialItem,
  KBItem,
  RuntimeItem,
  SkillItem,
  XLSXSheetPreview,
  apiHeaders,
  apiJSON,
  downloadWithAuth,
  fetchBlobUrlWithAuth,
  fetchTextWithAuth,
  formatBytes,
} from '../lib/api'

export type AssetsSection = 'skills' | 'connectors' | 'credentials' | 'artifacts' | 'automations' | 'runtimes'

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

export default function AssetsPage({ section, agents, onJumpToSessionTrace, onOpenSession, onAnalyzeArtifact, onReloadGlobal }: Props) {
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [connectors, setConnectors] = useState<ConnectorItem[]>([])
  const [availableKBs, setAvailableKBs] = useState<KBItem[]>([])
  const [archiveTarget, setArchiveTarget] = useState<ArtifactItem | null>(null)
  const [archiveKBId, setArchiveKBId] = useState('')
  const [archiveFilename, setArchiveFilename] = useState('')
  const [archiving, setArchiving] = useState(false)
  const [credentials, setCredentials] = useState<CredentialItem[]>([])
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([])
  const [automations, setAutomations] = useState<AutomationItem[]>([])
  const [runtimes, setRuntimes] = useState<RuntimeItem[]>([])
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState('')

  // Search / filters
  const [keyword, setKeyword] = useState('')
  const [artifactAgentFilter, setArtifactAgentFilter] = useState('')

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [previewSkill, setPreviewSkill] = useState<SkillItem | null>(null)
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
  const [runningAutoId, setRunningAutoId] = useState('')
  const [syncingConnId, setSyncingConnId] = useState('')
  const [testConn, setTestConn] = useState<ConnectorItem | null>(null)
  const [testToolName, setTestToolName] = useState('')
  const [testToolArgs, setTestToolArgs] = useState('{}')
  const [testToolOut, setTestToolOut] = useState('')
  const [callingTool, setCallingTool] = useState(false)

  // Form fields
  const [skillName, setSkillName] = useState('')
  const [skillCat, setSkillCat] = useState('办公效率')
  const [skillDesc, setSkillDesc] = useState('')
  const [skillMD, setSkillMD] = useState('')

  const [connName, setConnName] = useState('')
  const [connURL, setConnURL] = useState('http://localhost:9090/mcp')
  const [connDesc, setConnDesc] = useState('')
  const [connApproval, setConnApproval] = useState('write_data,delete_record')

  const [credName, setCredName] = useState('')
  const [credType, setCredType] = useState('api_key')
  const [credDesc, setCredDesc] = useState('')
  const [credSecret, setCredSecret] = useState('')

  const [autoName, setAutoName] = useState('')
  const [autoAgentId, setAutoAgentId] = useState(agents[0]?.id || 'agent-analyst')
  const [autoCron, setAutoCron] = useState('0 9 * * 1-5')
  const [autoPrompt, setAutoPrompt] = useState('')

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
  }

  async function deleteArtifact(a: ArtifactItem) {
    if (!confirm(`确定彻底删除交付产物「${a.filename}」？（将同步释放对象存储空间，不可恢复）`)) return
    setDeletingArtifactId(a.id)
    try {
      await apiJSON(`/api/v1/artifacts/${a.id}`, { method: 'DELETE' })
      notify(`已清理产物「${a.filename}」并回收存储`)
      refreshAll()
    } catch (e: any) {
      notify('删除失败：' + (e?.message || '未知错误'))
    } finally {
      setDeletingArtifactId('')
    }
  }

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  async function refreshAll() {
    setLoading(true)
    try {
      // Section-scoped fetch avoids 83% redundant requests and prevents non-super_admin
      // users from hitting 403 on /api/v1/credentials when viewing their own artifacts!
      if (section === 'skills') {
        const sk = await apiJSON<{ items: SkillItem[] }>('/api/v1/skills')
        setSkills(sk.items || [])
      } else if (section === 'connectors') {
        const co = await apiJSON<{ items: ConnectorItem[] }>('/api/v1/connectors')
        setConnectors(co.items || [])
      } else if (section === 'credentials') {
        const cr = await apiJSON<{ items: CredentialItem[] }>('/api/v1/credentials')
        setCredentials(cr.items || [])
      } else if (section === 'artifacts') {
        const [ar, kbRes] = await Promise.all([
          apiJSON<{ items: ArtifactItem[] }>('/api/v1/artifacts'),
          apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases').catch(() => ({ items: [] })),
        ])
        setArtifacts(ar.items || [])
        setAvailableKBs(kbRes.items || [])
      } else if (section === 'automations') {
        const au = await apiJSON<{ items: AutomationItem[] }>('/api/v1/automations')
        setAutomations(au.items || [])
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

  async function addSkill() {
    if (!skillName.trim()) return
    await apiJSON('/api/v1/skills', {
      method: 'POST',
      body: JSON.stringify({
        name: skillName.trim(),
        category: skillCat,
        description: skillDesc.trim() || skillName.trim(),
        content_md: skillMD.trim() || `# ${skillName.trim()}\n\n## 执行步骤\n1. 读取输入上下文\n2. 调用沙箱生成标准结果\n`,
      }),
    })
    setSkillName('')
    setSkillDesc('')
    setSkillMD('')
    setShowCreateModal(false)
    notify('企业 Skill 已发布')
    refreshAll()
    onReloadGlobal?.()
  }

  async function addConnector() {
    if (!connName.trim()) return
    const approvalTools = connApproval
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    await apiJSON('/api/v1/connectors', {
      method: 'POST',
      body: JSON.stringify({
        name: connName.trim(),
        description: connDesc.trim() || '企业自定义 MCP 连接器',
        endpoint_url: connURL.trim() || 'http://localhost:9090/mcp',
        tool_allowlist: ['read_data', ...approvalTools],
        require_approval_tools: approvalTools,
      }),
    })
    setConnName('')
    setConnDesc('')
    setShowCreateModal(false)
    notify('MCP 连接器已注册')
    refreshAll()
    onReloadGlobal?.()
  }

  async function addCredential() {
    if (!credName.trim() || !credSecret.trim()) return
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
    notify('凭据已使用 AES-256-GCM 加密入库')
    refreshAll()
  }

  async function handleRotate() {
    if (!rotateTarget || !rotateSecret.trim()) return
    await apiJSON(`/api/v1/credentials/${rotateTarget.id}/rotate`, {
      method: 'POST',
      body: JSON.stringify({ secret_value: rotateSecret.trim() }),
    })
    setRotateTarget(null)
    setRotateSecret('')
    notify('密钥轮换成功，旧密文已覆盖')
    refreshAll()
  }

  async function addAutomation() {
    if (!autoName.trim() || !autoPrompt.trim()) return
    await apiJSON('/api/v1/automations', {
      method: 'POST',
      body: JSON.stringify({
        name: autoName.trim(),
        agent_id: autoAgentId || agents[0]?.id || '',
        cron_expr: autoCron,
        prompt: autoPrompt.trim(),
        push_channels: ['web', 'feishu', 'dingtalk', 'wecom'],
      }),
    })
    setAutoName('')
    setAutoPrompt('')
    setShowCreateModal(false)
    notify('自动化定时任务已创建')
    refreshAll()
  }

  async function runAutomationNow(id: string) {
    setRunningAutoId(id)
    try {
      const res = await apiJSON<{ status: string; trace_id?: string }>(`/api/v1/automations/${id}/run`, {
        method: 'POST',
      })
      notify(`试跑完成（状态: ${res.status}${res.trace_id ? ` · Trace: ${res.trace_id}` : ''}）`)
      refreshAll()
    } catch (e: any) {
      notify(`试跑失败：${e.message}`)
    } finally {
      setRunningAutoId('')
    }
  }

  async function syncConnector(c: ConnectorItem) {
    setSyncingConnId(c.id)
    try {
      const res = await apiJSON<{ ok: boolean; count?: number; server?: string; error?: string }>(
        `/api/v1/connectors/${c.id}/sync`,
        { method: 'POST' },
      )
      notify(res.ok ? `已同步 ${res.server || c.name}：发现 ${res.count ?? 0} 个实时 MCP 工具` : `同步失败：${res.error}`)
      refreshAll()
    } finally {
      setSyncingConnId('')
    }
  }

  async function callConnectorTool() {
    if (!testConn || !testToolName) return
    setCallingTool(true)
    setTestToolOut('')
    try {
      let parsedArgs: Record<string, any> = {}
      try {
        parsedArgs = JSON.parse(testToolArgs || '{}')
      } catch {
        setTestToolOut('参数 JSON 格式不正确')
        return
      }
      const res = await apiJSON<{ ok: boolean; output?: string; error?: string }>(
        `/api/v1/connectors/${testConn.id}/call`,
        {
          method: 'POST',
          body: JSON.stringify({ tool_name: testToolName, arguments: parsedArgs }),
        },
      )
      setTestToolOut(res.ok ? (res.output || '(无输出)') : `调用失败: ${res.error || ''}\n${res.output || ''}`)
    } finally {
      setCallingTool(false)
    }
  }

  async function destroyRuntime(id: string) {
    await apiJSON(`/api/v1/runtimes/${id}`, { method: 'DELETE' })
    notify('沙箱容器已销毁并释放资源')
    refreshAll()
  }

  async function sweepRuntimes() {
    const res = await apiJSON<{ reaped: number; message?: string }>('/api/v1/runtimes/sweep?force_all=1', {
      method: 'POST',
    })
    notify(res.message || `已回收 ${res.reaped} 个闲置沙箱`)
    refreshAll()
  }

  const metaMap: Record<
    AssetsSection,
    { title: string; subtitle: string; createLabel?: string }
  > = {
    skills: {
      title: '技能管理 (Skills)',
      subtitle: '沉淀企业私有 SKILL.md 标准作业流程，一键挂载到多个数字员工，支持标准 Markdown 技能包导入导出。',
      createLabel: '新建 Skill',
    },
    connectors: {
      title: '连接器 (MCP Connectors)',
      subtitle: '通过标准 Model Context Protocol 接入企业 ERP/CRM/数据库，支持读写分级与高危写入人工审批拦截。',
      createLabel: '新建连接器',
    },
    credentials: {
      title: '凭证管理 (AES-256-GCM 保险库)',
      subtitle: '统一加密托管外部 API Key / OAuth Token，沙箱容器永不可见明文，支持一键无感轮换密钥。',
      createLabel: '新增凭据',
    },
    artifacts: {
      title: '文件中心',
      subtitle: '集中查看、预览与下载助手生成的表格、文档、报告与图片。',
    },
    automations: {
      title: '自动化任务 (Cron 定时推送)',
      subtitle: '按 Cron 计划周期唤醒指定智能体产出报表并自动推送到飞书、钉钉、企业微信群，支持随时手动试跑。',
      createLabel: '新建定时任务',
    },
    runtimes: {
      title: '沙箱运行时监控 (Sandbox Runtime)',
      subtitle: '实时观测每个任务会话分配的独立 Docker 隔离容器（CPU/内存配额、挂载目录），支持一键销毁释放。',
    },
  }

  const currentMeta = metaMap[section]
  const kw = keyword.trim().toLowerCase()

  const filteredSkills = skills.filter(
    (s) => !kw || s.name.toLowerCase().includes(kw) || s.category.toLowerCase().includes(kw)
  )
  const filteredConnectors = connectors.filter(
    (c) => !kw || c.name.toLowerCase().includes(kw) || c.endpoint_url.toLowerCase().includes(kw)
  )
  const filteredCredentials = credentials.filter(
    (c) => !kw || c.name.toLowerCase().includes(kw) || c.cred_type.toLowerCase().includes(kw)
  )
  const filteredArtifacts = artifacts.filter(
    (a) =>
      (!kw || a.filename.toLowerCase().includes(kw) || a.session_id.toLowerCase().includes(kw)) &&
      (!artifactAgentFilter || a.agent_id === artifactAgentFilter)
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
  const filteredAutomations = automations.filter(
    (a) => !kw || a.name.toLowerCase().includes(kw) || a.prompt.toLowerCase().includes(kw)
  )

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
        notify('图片加载失败，请直接下载')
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
        notify('Word 预览加载失败，请直接下载')
      }
    } else if (isHtmlFile(a.filename)) {
      try {
        const html = await fetchTextWithAuth(`${a.download_url}?inline=1`)
        setPreviewHtmlContent(html)
      } catch {
        notify('HTML 预览加载失败，请直接下载')
      }
    } else if (isPdfFile(a.filename)) {
      try {
        const blob = await fetchBlobUrlWithAuth(`${a.download_url}?inline=1`)
        setPreviewBlobUrl(blob)
      } catch {
        notify('预览加载失败，请直接下载')
      }
    } else {
      try {
        const data = await apiJSON<any>(`/api/v1/artifacts/${a.id}/preview`)
        setPreviewTextData(data)
      } catch {
        notify('文件预览加载失败')
      }
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 px-6 py-6 sm:px-8">
      {/* Clean Borderless Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]">{currentMeta.title}</h1>
          <p className="text-[13px] text-[#71717A]">{currentMeta.subtitle}</p>
        </div>
        <div className="flex items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          <button
            type="button"
            onClick={() => refreshAll()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
          {section === 'runtimes' && (
            <button
              type="button"
              onClick={sweepRuntimes}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 text-[12.5px] font-medium text-amber-700 hover:bg-amber-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              一键回收闲置沙箱
            </button>
          )}
          {currentMeta.createLabel && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#0A7C57]"
            >
              <Plus className="h-3.5 w-3.5" />
              {currentMeta.createLabel}
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar (non-artifacts sections; artifacts uses a single unified serene toolbar below) */}
      {section !== 'runtimes' && section !== 'artifacts' && (
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
            <input
              id="assets-keyword-filter"
              name="assets_keyword_filter"
              aria-label="输入关键词快速筛选产物与资产"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="输入关键词快速筛选..."
              className="h-9 w-full rounded-xl border border-black/[0.08] bg-white pl-8.5 pr-3 text-[12.5px] text-[#18181B] placeholder:text-[#9CA3AF] shadow-2xs focus:border-[#0D9468] focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* ==================== SKILLS ==================== */}
      {section === 'skills' && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredSkills.map((s) => (
            <div
              key={s.id}
              className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-5 transition hover:border-[#0D9468]/40 hover:shadow-xs"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                      <Sparkles className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[#1D2129]">{s.name}</div>
                      <div className="font-mono text-[11px] text-[#86909C]">
                        {s.slug} · {s.version || 'v1.0.0'}
                      </div>
                    </div>
                  </div>
                  <span className="rounded-full bg-[#F2F3F5] px-2 py-0.5 text-[10px] font-medium text-[#4E5969]">
                    {s.category}
                  </span>
                </div>
                <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#4E5969]">{s.description}</p>
                <pre className="mt-3 max-h-24 overflow-hidden rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] p-2.5 font-mono text-[11px] text-[#4E5969]">
                  {s.content_md}
                </pre>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-[#F2F3F5] pt-3 text-[11px]">
                <span className="rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                  策略: {s.policy_mode || 'auto'}
                </span>
                <button
                  onClick={() => setPreviewSkill(s)}
                  className="inline-flex items-center gap-1 font-medium text-[#0B7A56] hover:underline"
                >
                  <Eye className="h-3.5 w-3.5" />
                  查看 SKILL.md
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ==================== CONNECTORS ==================== */}
      {section === 'connectors' && (
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
              <tr>
                <th className="px-4 py-3 font-medium">连接器名称</th>
                <th className="px-4 py-3 font-medium">协议 / 端点地址</th>
                <th className="px-4 py-3 font-medium">已发现 / 白名单工具</th>
                <th className="px-4 py-3 font-medium">高危审批拦截</th>
                <th className="px-4 py-3 text-right font-medium">状态与操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F3F5]">
              {filteredConnectors.map((c) => {
                const discTools = c.discovered_tools || []
                const displayTools = discTools.length > 0 ? discTools.map((t) => t.name) : (c.tool_allowlist || [])
                const statusColor =
                  c.last_status === 'online'
                    ? 'bg-emerald-50 text-emerald-700'
                    : c.last_status === 'offline'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-[#F2F3F5] text-[#4E5969]'
                return (
                  <tr key={c.id} className="hover:bg-[#F7F8FA]/80">
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                          <Plug className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="font-semibold text-[#1D2129]">{c.name}</div>
                          <div className="text-[11px] text-[#86909C]">{c.description}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#4E5969]">
                        {c.transport || 'streamable_http'}
                      </span>
                      <div className="mt-1 font-mono text-[11px] text-[#0B7A56]">{c.endpoint_url}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1">
                        {displayTools.map((t) => (
                          <span
                            key={t}
                            className="rounded border border-[#E5E7EB] bg-[#FAFAFB] px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                      {discTools.length > 0 && (
                        <div className="mt-1 text-[10px] text-emerald-700">
                          已通过 tools/list 实测发现 {discTools.length} 个工具
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1">
                        {(c.require_approval_tools || []).length === 0 ? (
                          <span className="text-[#86909C]">无需人工审批</span>
                        ) : (
                          c.require_approval_tools.map((t) => (
                            <span
                              key={t}
                              className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-700"
                            >
                              <ShieldAlert className="h-3 w-3" />
                              {t}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${statusColor}`}>
                          {c.last_status === 'online' ? '在线' : c.last_status === 'offline' ? '离线' : '未同步'}
                        </span>
                        <button
                          onClick={() => syncConnector(c)}
                          disabled={syncingConnId === c.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3] disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${syncingConnId === c.id ? 'animate-spin' : ''}`} />
                          同步工具
                        </button>
                        <button
                          onClick={() => {
                            setTestConn(c)
                            setTestToolName(displayTools[0] || '')
                            setTestToolArgs(displayTools[0] === 'read_wiki_structure' ? '{"repoName":"cloudwego/eino"}' : '{}')
                            setTestToolOut('')
                          }}
                          className="rounded-lg bg-[#0D9468] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#0B7A56]"
                        >
                          试调
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <Pagination
            total={credentialsPager.total}
            page={credentialsPager.page}
            pageSize={credentialsPager.pageSize}
            onPageChange={credentialsPager.setPage}
            onPageSizeChange={credentialsPager.setPageSize}
          />
        </div>
      )}

      {/* ==================== CREDENTIALS ==================== */}
      {section === 'credentials' && (
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
              <tr>
                <th className="px-4 py-3 font-medium">凭据名称</th>
                <th className="px-4 py-3 font-medium">类型</th>
                <th className="px-4 py-3 font-medium">脱敏掩码（AES-256-GCM 托管）</th>
                <th className="px-4 py-3 font-medium">状态 / 最近轮换</th>
                <th className="px-4 py-3 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F3F5]">
              {credentialsPager.items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-xs text-[#86909C]">
                    尚未存入企业凭据，点击右上角「新增凭据」安全托管密钥。
                  </td>
                </tr>
              ) : (
                credentialsPager.items.map((cr) => (
                  <tr key={cr.id} className="hover:bg-[#F7F8FA]/80">
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                          <KeyRound className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="font-semibold text-[#1D2129]">{cr.name}</div>
                          <div className="text-[11px] text-[#86909C]">{cr.description || cr.id}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="rounded bg-[#F2F3F5] px-2 py-0.5 font-mono text-[11px] text-[#4E5969]">
                        {cr.cred_type}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-emerald-700">{cr.masked_secret}</td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          {cr.status || 'active'}
                        </span>
                        {(cr as any).needs_rotation ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
                            已用 {(cr as any).age_days} 天 · 建议轮换
                          </span>
                        ) : typeof (cr as any).age_days === 'number' ? (
                          <span className="rounded-full bg-[#F4F5F7] px-2 py-0.5 text-[10.5px] text-[#71717A]">
                            已用 {(cr as any).age_days} 天
                          </span>
                        ) : null}
                      </div>
                      {cr.rotated_at && (
                        <div className="mt-1 font-mono text-[10px] text-[#86909C]">
                          轮换于 {new Date(cr.rotated_at).toLocaleString()}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            setRotateTarget(cr)
                            setRotateSecret('')
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                        >
                          <RotateCw className="h-3 w-3" />
                          轮换密钥
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(`确认永久删除凭据「${cr.name}」？关联连接器将立即失效。`)) return
                            await apiJSON(`/api/v1/credentials/${cr.id}`, { method: 'DELETE' })
                            notify('凭据已删除')
                            refreshAll()
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <Pagination
            total={credentialsPager.total}
            page={credentialsPager.page}
            pageSize={credentialsPager.pageSize}
            onPageChange={credentialsPager.setPage}
            onPageSizeChange={credentialsPager.setPageSize}
          />
        </div>
      )}

      {/* ==================== ARTIFACTS (Google Drive × Claude Artifacts — DESIGN_SYSTEM.md §4.6) ==================== */}
      {section === 'artifacts' && (
        <div className="space-y-4">
          {/* Sleek Borderless Storage Summary Strip */}
          {artifacts.length > 0 && (() => {
            const st = summarizeArtifactStorage(artifacts)
            return (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-[#F7F8FA] px-4 py-2.5 text-xs">
                <span className="flex items-center gap-2 text-[#52525B]">
                  <span>总存储</span>
                  <strong className="font-mono font-semibold tabular-nums text-[#18181B]">
                    {formatBytes(st.totalBytes)}
                  </strong>
                  <span className="text-[#8E95A2]">({st.totalCount} 份文件)</span>
                </span>
                <span className="h-3.5 w-px bg-black/[0.08]" />
                <span className="text-[#52525B]">
                  表格与文档 <strong className="font-mono font-semibold text-[#0B7A56]">{st.officeCount}</strong>
                </span>
                <span className="text-[#52525B]">
                  图表与报告 <strong className="font-mono font-semibold text-[#2563EB]">{st.visualCount}</strong>
                </span>
                <span className="text-[#52525B]">
                  文本与代码 <strong className="font-mono font-semibold text-[#52525B]">{st.codeCount}</strong>
                </span>
              </div>
            )
          })()}

          {/* Single Unified Toolbar Row (Segmented Pills + Search + Agent Filter + Grid/List Toggle) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-[#F4F5F7] p-1 text-[12.5px]">
              {[
                { id: 'all' as const, label: '全部文件' },
                { id: 'office' as const, label: '表格与文档' },
                { id: 'web' as const, label: '报告与图片' },
                { id: 'code' as const, label: '文本与代码' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setArtTypeFilter(t.id)}
                  className={`rounded-lg px-3 py-1 font-medium transition ${
                    artTypeFilter === t.id
                      ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#6B7280] hover:text-[#18181B]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-52">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
                <input
                  id="assets-keyword-filter"
                  name="assets_keyword_filter"
                  aria-label="搜索文件名"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索文件名..."
                  className="h-9 w-full rounded-xl border border-black/[0.08] bg-white pl-8.5 pr-3 text-[12.5px] text-[#18181B] placeholder:text-[#9CA3AF] shadow-2xs focus:border-[#0D9468] focus:outline-none"
                />
              </div>
              <SearchableSelect
                id="assets-agent-filter"
                ariaLabel="按智能体筛选产物"
                size="sm"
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
              <div className="inline-flex h-9 items-center rounded-xl bg-[#F4F5F7] p-1">
                <button
                  type="button"
                  onClick={() => setArtViewMode('grid')}
                  title="卡片网格"
                  aria-label="卡片网格"
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                    artViewMode === 'grid'
                      ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setArtViewMode('list')}
                  title="紧凑列表"
                  aria-label="紧凑列表"
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                    artViewMode === 'list'
                      ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Batch Selection Bar (only visible when items are checked) */}
          {selectedArtIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#EEF7F3] px-4 py-2 text-xs">
              <span className="font-medium text-[#0B7A56]">已勾选 {selectedArtIds.length} 个文件</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={batchZipping}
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
                      notify(`已打包下载 ${selectedArtIds.length} 个文件 (.zip)`)
                      setSelectedArtIds([])
                    } catch (e: any) {
                      notify('打包下载失败：' + (e?.message || '请稍后重试'))
                    } finally {
                      setBatchZipping(false)
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1 text-[11.5px] font-medium text-white hover:bg-[#0A7C57] disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  {batchZipping ? '打包中...' : '打包下载 ZIP'}
                </button>
                <button
                  type="button"
                  disabled={batchDeleting}
                  onClick={async () => {
                    if (!window.confirm(`确认批量删除已勾选的 ${selectedArtIds.length} 个交付文件并回收存储空间？此操作不可撤销。`)) return
                    setBatchDeleting(true)
                    try {
                      const res = await apiJSON<{ deleted_count: number; freed_bytes: number }>('/api/v1/artifacts/batch-delete', {
                        method: 'POST',
                        body: JSON.stringify({ artifact_ids: selectedArtIds }),
                      })
                      notify(`已批量清理 ${res.deleted_count} 个文件，释放 ${formatBytes(res.freed_bytes || 0)}`)
                      setSelectedArtIds([])
                      refreshAll()
                    } catch (e: any) {
                      notify('批量删除失败：' + (e?.message || '请稍后重试'))
                    } finally {
                      setBatchDeleting(false)
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1 text-[11.5px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  {batchDeleting ? '删除中...' : '批量删除'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedArtIds([])}
                  className="px-2 py-1 text-[11.5px] text-[#52525B] hover:text-[#18181B]"
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {artViewMode === 'grid' ? (
            artifactsPager.items.length === 0 ? (
              <div className="cd-card py-16 text-center text-xs text-[#8E95A2]">
                暂无匹配文件，可在对话中让助手生成表格、报告或图表。
              </div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {artifactsPager.items.map((a) => {
                    const isChecked = selectedArtIds.includes(a.id)
                    const isImg = isPreviewableImage(a.filename) || Boolean(a.mime_type?.startsWith('image/'))
                    const canPreview =
                      isImg ||
                      isDocxFile(a.filename) ||
                      isPdfFile(a.filename) ||
                      isHtmlFile(a.filename) ||
                      /\.(md|txt|json|csv|xlsx|py|go|ts|js|yaml|yml|sql|sh)$/i.test(a.filename)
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
                      <div
                        key={a.id}
                        onClick={() => (canPreview ? openArtifactPreview(a) : undefined)}
                        className={`cd-card-interactive group flex flex-col overflow-hidden ${
                          canPreview ? 'cursor-pointer' : ''
                        } ${isChecked ? 'ring-2 ring-[#0D9468]/45' : ''}`}
                      >
                        <div className={`relative flex h-28 items-center justify-center overflow-hidden ${tintBg}`}>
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
                          <span className="absolute right-2.5 bottom-2 rounded-md bg-white/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#52525B] backdrop-blur-xs">
                            {ext}
                          </span>
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute top-2.5 left-2.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg bg-white/90 shadow-2xs transition ${
                              isChecked ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            <input
                              id={`art-grid-sel-${a.id}`}
                              name={`art_grid_sel_${a.id}`}
                              type="checkbox"
                              aria-label={`选择文件 ${a.filename}`}
                              checked={isChecked}
                              onChange={(e) =>
                                setSelectedArtIds((prev) =>
                                  e.target.checked ? [...prev, a.id] : prev.filter((id) => id !== a.id),
                                )
                              }
                              className="accent-[#0D9468]"
                            />
                          </label>
                        </div>

                        <div className="flex flex-1 flex-col justify-between p-3.5">
                          <div>
                            <div
                              className="truncate text-[13px] font-semibold text-[#18181B] group-hover:text-[#0B7A56]"
                              title={a.filename}
                            >
                              {a.filename}
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-[#8E95A2]">
                              <span>{getFileCategoryLabel(a.filename)}</span>
                              <span>·</span>
                              <span className="tabular-nums">{formatBytes(a.size_bytes)}</span>
                            </div>
                          </div>

                          <div
                            className="mt-3 flex items-center justify-between border-t border-black/[0.05] pt-2.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="text-[10.5px] text-[#9CA3AF]">
                              {new Date(a.created_at).toLocaleDateString()}
                            </span>
                            <div className="flex items-center gap-1">
                              {canPreview && (
                                <button
                                  type="button"
                                  onClick={() => openArtifactPreview(a)}
                                  className="rounded-lg bg-[#F4F5F7] px-2.5 py-1 text-[11.5px] font-medium text-[#27272A] transition hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                                >
                                  预览
                                </button>
                              )}
                              <button
                                type="button"
                                title="下载文件"
                                aria-label={`下载 ${a.filename}`}
                                onClick={() =>
                                  downloadWithAuth(a.download_url, a.filename).catch((e) =>
                                    notify('下载失败：' + (e?.message || '未知错误')),
                                  )
                                }
                                className="rounded-lg p-1.5 text-[#52525B] transition hover:bg-[#F4F5F7] hover:text-[#18181B]"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              <ActionMenu
                                ariaLabel={`更多操作 ${a.filename}`}
                                items={[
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
                                    label: '删除文件',
                                    icon: <Trash2 className="h-3.5 w-3.5" />,
                                    danger: true,
                                    dividerBefore: true,
                                    onClick: () => deleteArtifact(a),
                                  },
                                ]}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
                <Pagination
                  total={artifactsPager.total}
                  page={artifactsPager.page}
                  pageSize={artifactsPager.pageSize}
                  onPageChange={artifactsPager.setPage}
                  onPageSizeChange={artifactsPager.setPageSize}
                  pageSizeOptions={[12, 24, 50]}
                />
              </>
            )
          ) : (
          <div className="cd-card overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="border-b border-black/[0.06] bg-[#FAFAFB] text-[#71717A]">
                <tr>
                  <th className="w-9 px-3 py-3">
                    <input
                      id="art-select-all"
                      name="art_select_all"
                      type="checkbox"
                      aria-label="全选当前文件"
                      checked={filteredArtifacts.length > 0 && filteredArtifacts.every((a) => selectedArtIds.includes(a.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedArtIds(filteredArtifacts.slice(0, 50).map((a) => a.id))
                        } else {
                          setSelectedArtIds([])
                        }
                      }}
                      className="accent-[#0D9468]"
                    />
                  </th>
                  <th className="px-4 py-3 font-medium">文件名</th>
                  <th className="px-4 py-3 font-medium">类型与大小</th>
                  <th className="px-4 py-3 font-medium">生成时间</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {(() => {
                  const list = artifactsPager.items
                  if (list.length === 0) {
                    return (
                      <tr>
                        <td colSpan={5} className="py-12 text-center text-xs text-[#8E95A2]">
                          暂无文件
                        </td>
                      </tr>
                    )
                  }
                  return list.map((a) => {
                    const isChecked = selectedArtIds.includes(a.id)
                    const isImg = isPreviewableImage(a.filename) || Boolean(a.mime_type?.startsWith('image/'))
                    const canPreview =
                      isImg ||
                      isDocxFile(a.filename) ||
                      isPdfFile(a.filename) ||
                      isHtmlFile(a.filename) ||
                      /\.(md|txt|json|csv|xlsx|py|go|ts|js|yaml|yml|sql|sh)$/i.test(a.filename)
                    return (
                      <tr key={a.id} className={`transition hover:bg-[#FAFAFB] ${isChecked ? 'bg-[#EEF7F3]/35' : ''}`}>
                        <td className="px-3 py-3">
                          <input
                            id={`art-sel-${a.id}`}
                            name={`art_sel_${a.id}`}
                            type="checkbox"
                            aria-label={`选择文件 ${a.filename}`}
                            checked={isChecked}
                            onChange={(e) =>
                              setSelectedArtIds((prev) =>
                                e.target.checked ? [...prev, a.id] : prev.filter((id) => id !== a.id),
                              )
                            }
                            className="accent-[#0D9468]"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <ArtifactFileIcon filename={a.filename} size="sm" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[#18181B]">{a.filename}</div>
                              <div className="text-[11px] text-[#8E95A2]">{getFileCategoryLabel(a.filename)}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-[#52525B]">{formatBytes(a.size_bytes)}</td>
                        <td className="px-4 py-3 text-[11.5px] text-[#8E95A2]">
                          {new Date(a.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canPreview && (
                              <button
                                type="button"
                                onClick={() => openArtifactPreview(a)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#F4F5F7] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                              >
                                <Eye className="h-3 w-3" />
                                预览
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                downloadWithAuth(a.download_url, a.filename).catch((e) =>
                                  notify('下载失败：' + (e?.message || '未知错误')),
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-black/[0.16] hover:bg-[#FAFAFB]"
                            >
                              <Download className="h-3 w-3" />
                              下载
                            </button>
                            <ActionMenu
                              ariaLabel={`更多操作 ${a.filename}`}
                              items={[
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
                                  label: '删除文件',
                                  icon: <Trash2 className="h-3.5 w-3.5" />,
                                  danger: true,
                                  dividerBefore: true,
                                  onClick: () => deleteArtifact(a),
                                },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    )
                  })
                })()}
              </tbody>
            </table>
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
        </div>
      )}

      {/* ==================== AUTOMATIONS ==================== */}
      {section === 'automations' && (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredAutomations.map((au) => {
            const agentName = agents.find((a) => a.id === au.agent_id)?.name || au.agent_id
            return (
              <div
                key={au.id}
                className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
                        <Clock className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-[#1D2129]">{au.name}</div>
                        <div className="text-[11px] text-[#86909C]">绑定智能体：{agentName}</div>
                      </div>
                    </div>
                    <span className="rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-0.5 font-mono text-[11px] font-medium text-[#0B7A56]">
                      {au.cron_expr}
                    </span>
                  </div>
                  <p className="mt-3 rounded-lg bg-[#F7F8FA] p-3 text-xs leading-relaxed text-[#4E5969]">
                    {au.prompt}
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F3F5] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(au.push_channels || []).map((c) => (
                      <span
                        key={c}
                        className="rounded bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium uppercase text-[#0B7A56]"
                      >
                        {c}
                      </span>
                    ))}
                    {au.last_status && (
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                        最近: {au.last_status}
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => runAutomationNow(au.id)}
                    disabled={runningAutoId === au.id}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    <Play className="h-3 w-3" />
                    {runningAutoId === au.id ? '执行中...' : '立即试跑'}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ==================== RUNTIMES ==================== */}
      {section === 'runtimes' && (
        <div className="overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
              <tr>
                <th className="px-4 py-3 font-medium">沙箱容器 / 驱动</th>
                <th className="px-4 py-3 font-medium">绑定会话 (Session)</th>
                <th className="px-4 py-3 font-medium">资源配额</th>
                <th className="px-4 py-3 font-medium">状态</th>
                <th className="px-4 py-3 font-medium">最近活跃</th>
                <th className="px-4 py-3 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F3F5]">
              {runtimes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-xs text-[#86909C]">
                    当前没有运行中的沙箱容器；触发一次数据分析任务时将自动按需拉起隔离容器。
                  </td>
                </tr>
              ) : (
                runtimes.map((rt) => (
                  <tr key={rt.id} className="hover:bg-[#F7F8FA]/80">
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                          <Box className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="font-mono font-semibold text-[#1D2129]">
                            {(rt.container_id || rt.id).slice(0, 16)}
                          </div>
                          <div className="text-[11px] text-[#86909C]">Driver: {rt.driver}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-[#4E5969]">{rt.session_id}</td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-[#1D2129]">
                      {rt.cpu_limit} vCPU · {rt.memory_mb} MB
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          rt.status === 'running'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-[#F2F3F5] text-[#4E5969]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            rt.status === 'running' ? 'bg-emerald-500' : 'bg-[#86909C]'
                          }`}
                        />
                        {rt.status}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-[#86909C]">
                      {new Date(rt.last_active_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <button
                        onClick={() => destroyRuntime(rt.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3 w-3" />
                        销毁释放
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <Pagination
            total={credentialsPager.total}
            page={credentialsPager.page}
            pageSize={credentialsPager.pageSize}
            onPageChange={credentialsPager.setPage}
            onPageSizeChange={credentialsPager.setPageSize}
          />
        </div>
      )}

      {/* ==================== CREATE MODAL ==================== */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-lg rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">{currentMeta.createLabel}</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="关闭新建弹窗"
                className="rounded-md p-1 text-[#86909C] hover:bg-[#F7F8FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5 text-xs">
              {section === 'skills' && (
                <>
                  <div>
                    <label htmlFor="assets-skill-name" className="mb-1 block font-medium text-[#1D2129]">
                      Skill 名称
                    </label>
                    <input
                      id="assets-skill-name"
                      name="skill_name"
                      value={skillName}
                      onChange={(e) => setSkillName(e.target.value)}
                      placeholder="例如：合同风控审查 SOP"
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="assets-skill-cat" className="mb-1 block font-medium text-[#1D2129]">
                        分类
                      </label>
                      <input
                        id="assets-skill-cat"
                        name="skill_category"
                        value={skillCat}
                        onChange={(e) => setSkillCat(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                      />
                    </div>
                    <div>
                      <label htmlFor="assets-skill-desc" className="mb-1 block font-medium text-[#1D2129]">
                        简介
                      </label>
                      <input
                        id="assets-skill-desc"
                        name="skill_description"
                        value={skillDesc}
                        onChange={(e) => setSkillDesc(e.target.value)}
                        placeholder="一句话描述适用场景"
                        className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="assets-skill-md" className="mb-1 block font-medium text-[#1D2129]">
                      SKILL.md 指令内容
                    </label>
                    <textarea
                      id="assets-skill-md"
                      name="skill_content_md"
                      rows={5}
                      value={skillMD}
                      onChange={(e) => setSkillMD(e.target.value)}
                      placeholder="# Skill 指令内容 (Markdown)..."
                      className="w-full rounded-lg border border-[#E5E7EB] p-2.5 font-mono text-xs text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                    />
                  </div>
                </>
              )}

              {section === 'connectors' && (
                <>
                  <div>
                    <label htmlFor="assets-conn-name" className="mb-1 block font-medium text-[#1D2129]">
                      连接器名称
                    </label>
                    <input
                      id="assets-conn-name"
                      name="connector_name"
                      value={connName}
                      onChange={(e) => setConnName(e.target.value)}
                      placeholder="例如：金蝶云星空 ERP MCP"
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                    />
                  </div>
                  <div>
                    <label htmlFor="assets-conn-url" className="mb-1 block font-medium text-[#1D2129]">
                      MCP Server Endpoint URL
                    </label>
                    <input
                      id="assets-conn-url"
                      name="connector_endpoint_url"
                      value={connURL}
                      onChange={(e) => setConnURL(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                    />
                  </div>
                  <div>
                    <label htmlFor="assets-conn-approval" className="mb-1 block font-medium text-[#1D2129]">
                      需人工审批的高危工具（逗号分隔）
                    </label>
                    <input
                      id="assets-conn-approval"
                      name="connector_approval_tools"
                      value={connApproval}
                      onChange={(e) => setConnApproval(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                    />
                  </div>
                  <div>
                    <label htmlFor="assets-conn-desc" className="mb-1 block font-medium text-[#1D2129]">
                      说明
                    </label>
                    <input
                      id="assets-conn-desc"
                      name="connector_description"
                      value={connDesc}
                      onChange={(e) => setConnDesc(e.target.value)}
                      placeholder="连接器用途说明"
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                    />
                  </div>
                </>
              )}

              {section === 'credentials' && (
                <>
                  <div>
                    <label htmlFor="assets-cred-name" className="mb-1 block font-medium text-[#1D2129]">
                      凭据名称
                    </label>
                    <input
                      id="assets-cred-name"
                      name="credential_name"
                      value={credName}
                      onChange={(e) => setCredName(e.target.value)}
                      placeholder="例如：ERP 生产环境 Token"
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                    />
                  </div>
                  <div>
                    <label htmlFor="assets-cred-type" className="mb-1 block font-medium text-[#1D2129]">
                      凭据类型
                    </label>
                    <select
                      id="assets-cred-type"
                      name="credential_type"
                      value={credType}
                      onChange={(e) => setCredType(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[#1D2129]"
                    >
                      <option value="api_key">API Key</option>
                      <option value="bearer_token">Bearer Token</option>
                      <option value="oauth_client">OAuth Client Secret</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="assets-cred-secret" className="mb-1 block font-medium text-[#1D2129]">
                      密钥明文（自动 AES-256-GCM 加密）
                    </label>
                    <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                      <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                      <input
                        id="assets-cred-secret"
                        name="credential_secret"
                        type="password"
                        autoComplete="new-password"
                        value={credSecret}
                        onChange={(e) => setCredSecret(e.target.value)}
                        placeholder="sk-..."
                        className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                      />
                    </form>
                  </div>
                  <div>
                    <label htmlFor="assets-cred-desc" className="mb-1 block font-medium text-[#1D2129]">
                      用途备注
                    </label>
                    <input
                      id="assets-cred-desc"
                      name="credential_description"
                      value={credDesc}
                      onChange={(e) => setCredDesc(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                    />
                  </div>
                </>
              )}

              {section === 'automations' && (
                <>
                  <div>
                    <label htmlFor="assets-auto-name" className="mb-1 block font-medium text-[#1D2129]">
                      任务名称
                    </label>
                    <input
                      id="assets-auto-name"
                      name="automation_name"
                      value={autoName}
                      onChange={(e) => setAutoName(e.target.value)}
                      placeholder="例如：每日 9 点经营早报"
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-[#1D2129]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="assets-auto-agent" className="mb-1 block font-medium text-[#1D2129]">
                        执行智能体
                      </label>
                      <select
                        id="assets-auto-agent"
                        name="automation_agent_id"
                        value={autoAgentId}
                        onChange={(e) => setAutoAgentId(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[#1D2129]"
                      >
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="assets-auto-cron" className="mb-1 block font-medium text-[#1D2129]">
                        Cron 表达式
                      </label>
                      <input
                        id="assets-auto-cron"
                        name="automation_cron"
                        value={autoCron}
                        onChange={(e) => setAutoCron(e.target.value)}
                        className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="assets-auto-prompt" className="mb-1 block font-medium text-[#1D2129]">
                      自动执行提示词
                    </label>
                    <textarea
                      id="assets-auto-prompt"
                      name="automation_prompt"
                      rows={3}
                      value={autoPrompt}
                      onChange={(e) => setAutoPrompt(e.target.value)}
                      placeholder="请汇总昨日核心业务数据并生成简报推送到管理群..."
                      className="w-full rounded-lg border border-[#E5E7EB] p-2.5 text-[#1D2129]"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-1.5 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA]"
              >
                取消
              </button>
              <button
                onClick={() => {
                  if (section === 'skills') addSkill()
                  else if (section === 'connectors') addConnector()
                  else if (section === 'credentials') addCredential()
                  else if (section === 'automations') addAutomation()
                }}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                确认保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ROTATE CREDENTIAL MODAL ==================== */}
      {rotateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">轮换凭据密钥 · {rotateTarget.name}</h3>
              <button
                type="button"
                onClick={() => setRotateTarget(null)}
                aria-label="关闭凭据轮换弹窗"
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div className="rounded-lg bg-[#F7F8FA] px-3 py-2 text-[#4E5969]">
                当前脱敏掩码：<span className="font-mono text-emerald-700">{rotateTarget.masked_secret}</span>
              </div>
              <div>
                <label htmlFor="assets-rotate-secret" className="mb-1 block font-medium text-[#1D2129]">
                  输入新密钥明文
                </label>
                <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                  <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                  <input
                    id="assets-rotate-secret"
                    name="rotate_secret"
                    type="password"
                    autoComplete="new-password"
                    value={rotateSecret}
                    onChange={(e) => setRotateSecret(e.target.value)}
                    placeholder="输入新密钥，提交后即时重加密生效"
                    className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                  />
                </form>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button
                onClick={() => setRotateTarget(null)}
                className="rounded-lg border border-[#E5E7EB] bg-white px-4 py-1.5 text-xs font-medium text-[#4E5969]"
              >
                取消
              </button>
              <button
                onClick={handleRotate}
                className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                确认轮换
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SKILL PREVIEW MODAL ==================== */}
      {previewSkill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-[#1D2129]">{previewSkill.name}</h3>
                <p className="text-[11px] text-[#86909C]">SKILL.md 定义全文</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewSkill(null)}
                aria-label="关闭 Skill 预览弹窗"
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto whitespace-pre-wrap bg-[#F7F8FA] p-5 font-mono text-xs leading-relaxed text-[#1D2129]">
              {previewSkill.content_md}
            </pre>
          </div>
        </div>
      )}

      {/* ==================== MCP TOOL TEST MODAL ==================== */}
      {testConn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-[#1D2129]">在线试调 MCP 工具 · {testConn.name}</h3>
                <div className="font-mono text-[11px] text-[#86909C]">{testConn.endpoint_url}</div>
              </div>
              <button
                type="button"
                onClick={() => setTestConn(null)}
                aria-label="关闭 MCP 试调弹窗"
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
              <div>
                <label htmlFor="assets-mcp-tool-name" className="mb-1 block font-medium text-[#1D2129]">
                  选择工具
                </label>
                <input
                  id="assets-mcp-tool-name"
                  name="mcp_tool_name"
                  value={testToolName}
                  onChange={(e) => setTestToolName(e.target.value)}
                  placeholder="例如：read_wiki_structure"
                  className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-[#1D2129]"
                />
              </div>
              <div>
                <label htmlFor="assets-mcp-tool-args" className="mb-1 block font-medium text-[#1D2129]">
                  JSON 参数 (arguments)
                </label>
                <textarea
                  id="assets-mcp-tool-args"
                  name="mcp_tool_args"
                  rows={3}
                  value={testToolArgs}
                  onChange={(e) => setTestToolArgs(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] p-2.5 font-mono text-[#1D2129]"
                />
              </div>
              <button
                onClick={callConnectorTool}
                disabled={callingTool}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 py-2 font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {callingTool ? '正在调用远端 MCP...' : '立即发送 JSON-RPC tools/call'}
              </button>
              {testToolOut && (
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3 font-mono text-[11px] text-[#1D2129]">
                  {testToolOut}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== ARTIFACT PREVIEW MODAL ==================== */}
      {previewArtifact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
          <div className="flex h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <div>
                <div className="text-sm font-semibold text-[#1D2129]">{previewArtifact.filename}</div>
                <div className="font-mono text-[11px] text-[#86909C]">
                  {formatBytes(previewArtifact.size_bytes)} · {previewArtifact.mime_type}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {previewHtmlContent !== null && (
                  <>
                    <div className="inline-flex items-center rounded-lg border border-black/[0.08] bg-[#F4F5F7] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewHtmlTab('render')}
                        className={`rounded-md px-2 py-1 font-medium transition ${
                          previewHtmlTab === 'render'
                            ? 'bg-white text-[#18181B] shadow-2xs'
                            : 'text-[#71717A] hover:text-[#18181B]'
                        }`}
                      >
                        网页
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewHtmlTab('source')}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                          previewHtmlTab === 'source'
                            ? 'bg-white text-[#18181B] shadow-2xs'
                            : 'text-[#71717A] hover:text-[#18181B]'
                        }`}
                      >
                        <Code2 className="h-3 w-3" />
                        源码
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(previewHtmlContent).catch(() => {})
                        setPreviewCopied(true)
                        setTimeout(() => setPreviewCopied(false), 1800)
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1.5 text-xs font-medium text-[#3F3F46] hover:bg-[#F7F8FA]"
                    >
                      {previewCopied ? <Check className="h-3.5 w-3.5 text-[#0D9468]" /> : <Copy className="h-3.5 w-3.5" />}
                      {previewCopied ? '已复制' : '复制源码'}
                    </button>
                  </>
                )}
                {onAnalyzeArtifact && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = previewArtifact
                      const prompt = buildArtifactAnalysisPrompt(target.filename)
                      closePreviewArtifact()
                      onAnalyzeArtifact(target, prompt)
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#0D9468]/30 bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#DCF1E8]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    带此文件问数分析
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    downloadWithAuth(previewArtifact.download_url, previewArtifact.filename).catch((e) =>
                      notify('下载失败：' + (e?.message || '未知错误')),
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载文件
                </button>
                <button
                  type="button"
                  aria-label="关闭文件预览"
                  onClick={() => {
                    setPreviewTableSearch('')
                    closePreviewArtifact()
                  }}
                  className="rounded-lg p-1.5 text-[#86909C] hover:bg-[#F7F8FA]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {previewDocxBlob ? (
              <div className="flex-1 overflow-hidden">
                <DocxPreviewPane data={previewDocxBlob} filename={previewArtifact.filename} />
              </div>
            ) : isPdfFile(previewArtifact.filename) && previewBlobUrl ? (
              <iframe src={previewBlobUrl} title={previewArtifact.filename} className="flex-1 w-full bg-[#F4F5F7]" />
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
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] bg-[#F8F9FA] px-4 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sheets.map((sh, i) => (
                          <button
                            key={sh.name + i}
                            type="button"
                            onClick={() => setPreviewSheetIdx(i)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                              safeIdx === i
                                ? 'bg-[#18181B] text-white'
                                : 'border border-black/[0.08] bg-white text-[#52525B] hover:bg-[#F4F5F7]'
                            }`}
                          >
                            {sh.name} ({sh.total_rows} 行 · {header.length} 列)
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#8E95A2]" />
                          <input
                            id="artifact-table-filter"
                            name="artifact_table_filter"
                            aria-label="筛选表格行"
                            value={previewTableSearch}
                            onChange={(e) => setPreviewTableSearch(e.target.value)}
                            placeholder="筛选行内容..."
                            className="h-7 w-40 rounded-lg border border-black/[0.08] bg-white pl-6 pr-2 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                          />
                        </div>
                        {q && (
                          <span className="text-[11px] font-medium text-[#0B7A56]">
                            匹配 {filteredBody.length}/{allBody.length} 行
                          </span>
                        )}
                        {sheet?.truncated && (
                          <span className="text-[11px] text-[#71717A]">当前预览前 {sheet.rows.length} 行</span>
                        )}
                      </div>
                    </div>
                    <div className="flex-1 overflow-auto bg-white p-4">
                      {!sheet || sheet.rows.length === 0 ? (
                        <div className="py-12 text-center text-xs text-[#8E95A2]">该工作表暂无数据</div>
                      ) : (
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="bg-[#F8F9FA] text-[#18181B]">
                              <th className="w-10 border border-black/[0.08] px-2 py-2 text-center font-mono text-[10px] text-[#8E95A2]">
                                #
                              </th>
                              {header.map((cell, ci) => (
                                <th key={ci} className="whitespace-nowrap border border-black/[0.08] px-3 py-2 font-semibold">
                                  {cell || `列 ${ci + 1}`}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {filteredBody.length === 0 ? (
                              <tr>
                                <td colSpan={header.length + 1} className="py-8 text-center text-xs text-[#8E95A2]">
                                  未匹配到包含「{previewTableSearch}」的数据行
                                </td>
                              </tr>
                            ) : (
                              filteredBody.map((row, ri) => (
                                <tr key={ri} className={ri % 2 === 1 ? 'bg-[#FAFAFA]' : 'bg-white'}>
                                  <td className="border border-black/[0.06] px-2 py-1.5 text-center font-mono text-[10px] text-[#A1A1AA]">
                                    {ri + 2}
                                  </td>
                                  {header.map((_, ci) => (
                                    <td key={ci} className="whitespace-nowrap border border-black/[0.06] px-3 py-1.5 text-[#27272A]">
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
            )}
          </div>
        </div>
      )}

      {/* 1-Click Archive Artifact -> Enterprise KB Modal */}
      {archiveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-black/[0.08] bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
                <BookMarked className="h-4 w-4 text-[#0D9468]" />
                <span>归档至企业知识库</span>
              </div>
              <button
                type="button"
                aria-label="关闭归档弹窗"
                onClick={() => setArchiveTarget(null)}
                className="rounded-lg p-1 text-[#8E95A2] hover:bg-black/[0.05]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[#71717A]">
              将文件「{archiveTarget.filename}」直接解析切片并写入目标知识库，归档后授权部门员工即可在对话中随时检索溯源。
            </p>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label htmlFor="archive-kb-select" className="mb-1 block font-medium text-[#27272A]">
                  目标知识库
                </label>
                <select
                  id="archive-kb-select"
                  name="archive_kb_id"
                  value={archiveKBId}
                  onChange={(e) => setArchiveKBId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                >
                  {availableKBs.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="archive-doc-name" className="mb-1 block font-medium text-[#27272A]">
                  知识库文档标题
                </label>
                <input
                  id="archive-doc-name"
                  name="archive_doc_name"
                  value={archiveFilename}
                  onChange={(e) => setArchiveFilename(e.target.value)}
                  className="h-9 w-full rounded-lg border border-black/[0.12] px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchiveTarget(null)}
                className="rounded-lg border border-black/[0.1] px-3 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F5F7]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={archiving || !archiveKBId}
                onClick={async () => {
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
                    notify(`已成功归档至「${kbName}」并完成切片向量索引`)
                    setArchiveTarget(null)
                    onReloadGlobal?.()
                  } catch (e: any) {
                    notify('归档失败：' + (e?.message || '请确认知识库权限或文件格式'))
                  } finally {
                    setArchiving(false)
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <BookMarked className="h-3.5 w-3.5" />
                {archiving ? '正在解析索引...' : '确认归档入库'}
              </button>
            </div>
          </div>
        </div>
      )}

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
              notify('图片下载失败'),
            )
          }
        />
      )}
    </div>
  )
}
