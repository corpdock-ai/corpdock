import type { WikiLocation } from '../lib/workspacePage'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmAction } from '../lib/confirmDialog'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Alert,
  Breadcrumb,
  Button,
  Drawer,
  Empty,
  Input,
  Modal,
  Popover,
  Progress,
  Segmented,
  Select,
  Space,
  Statistic,
  Tag,
  Tooltip,
} from 'antd'
import {
  AlertTriangle,
  Bold,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Database,
  Download,
  Edit3,
  FileText,
  GitBranch,
  GitCompare,
  Heading2,
  History,
  Link2,
  Lock,
  MessageSquare,
  PanelRight,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  KBItem,
  WikiLintReportItem,
  WikiPageItem,
  WikiRevisionItem,
  WikiSpaceItem,
  apiHeaders,
  apiJSON,
  downloadWithAuth,
} from '../lib/api'
import MermaidDiagram from './MermaidDiagram'
import WikiBacklinkGraph from './WikiBacklinkGraph'
import WikiRevisionDiffModal from './WikiRevisionDiffModal'
import { preprocessWikiLinks } from '../lib/wikiLinks'
import { preprocessMarkdownMath } from '../lib/markdownMath'
import { ActionMenu, SearchableSelect } from './ui'

interface Props {
  kbs: KBItem[]
  onLocationChange?: (location?: WikiLocation) => void
  initialSpaceId?: string
  initialPageId?: string
  embeddedKbId?: string
  embeddedKbName?: string
  onConsumedInitial?: () => void
  onAskAboutPage?: (title: string, prompt: string) => void
  onReloadGlobal: () => void
}

const PAGE_TYPE_BADGE: Record<string, { label: string; tagColor: string }> = {
  overview: { label: '总览', tagColor: 'blue' },
  architecture: { label: '架构', tagColor: 'geekblue' },
  module: { label: '模块', tagColor: 'purple' },
  policy: { label: '制度', tagColor: 'green' },
  process: { label: '流程', tagColor: 'gold' },
  guide: { label: '指南', tagColor: 'cyan' },
  concept: { label: '条目', tagColor: 'default' },
  reference: { label: '参考', tagColor: 'cyan' },
}

export default function WikiPage({
  kbs,
  onLocationChange,
  initialSpaceId,
  initialPageId,
  embeddedKbId,
  embeddedKbName,
  onConsumedInitial,
  onAskAboutPage,
  onReloadGlobal,
}: Props) {
  const confirmAction = useConfirmAction()
  const [spaces, setSpaces] = useState<WikiSpaceItem[]>([])
  const [activeSpaceId, setActiveSpaceId] = useState('')
  const [loadedPageSpace, setLoadedPageSpace] = useState('')
  const [spacesLoaded, setSpacesLoaded] = useState(false)
  const currentSpace = useRef(activeSpaceId)
  currentSpace.current = activeSpaceId
  const pageRequest = useRef(0)
  const [pages, setPages] = useState<WikiPageItem[]>([])
  const [activePageId, setActivePageId] = useState('')
  const [revisions, setRevisions] = useState<WikiRevisionItem[]>([])
  const [lintReport, setLintReport] = useState<WikiLintReportItem | null>(null)
  const [rightTab, setRightTab] = useState<'links' | 'revisions' | 'lint'>('links')
  const [showInspector, setShowInspector] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [centerMode, setCenterMode] = useState<'reader' | 'graph'>('reader')
  const [pageSearch, setPageSearch] = useState('')
  const [diffRevision, setDiffRevision] = useState<WikiRevisionItem | null>(null)

  // Editor state
  const [editing, setEditing] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editMD, setEditMD] = useState('')
  const [savingPage, setSavingPage] = useState(false)
  const [restoringRev, setRestoringRev] = useState<number | null>(null)
  const [splitPreview, setSplitPreview] = useState(true)
  const [showLinkPicker, setShowLinkPicker] = useState(false)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const readingArticleRef = useRef<HTMLElement | null>(null)

  function insertMarkdown(before: string, after = '', placeholder = '') {
    const el = editorRef.current
    if (!el) {
      setEditMD((prev) => `${prev}${before}${placeholder}${after}`)
      return
    }
    const start = el.selectionStart ?? editMD.length
    const end = el.selectionEnd ?? editMD.length
    const selected = editMD.slice(start, end) || placeholder
    const next = editMD.slice(0, start) + before + selected + after + editMD.slice(end)
    setEditMD(next)
    requestAnimationFrame(() => {
      el.focus()
      const cursor = start + before.length + selected.length + after.length
      el.setSelectionRange(cursor, cursor)
    })
  }

  // Generation & Creation modals
  const [generating, setGenerating] = useState(false)
  const [forceOverwrite, setForceOverwrite] = useState(false)
  const [granularity, setGranularity] = useState('standard')
  const [showCreateSpace, setShowCreateSpace] = useState(false)
  const [newSpace, setNewSpace] = useState({
    name: '',
    description: '',
    source_type: 'kb' as 'kb' | 'code',
    kb_id: kbs[0]?.id || 'kb-company',
    code_repo_name: '',
    granularity: 'standard',
  })
  const [showCreatePage, setShowCreatePage] = useState(false)
  const [newPageTitle, setNewPageTitle] = useState('')
  const [toast, setToast] = useState('')

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 4200)
  }

  const activeSpace = useMemo(() => spaces.find((s) => s.id === activeSpaceId) || null, [spaces, activeSpaceId])
  const activePage = useMemo(() => pages.find((p) => p.id === activePageId) || null, [pages, activePageId])
  const filteredPages = useMemo(() => {
    const kw = pageSearch.trim().toLowerCase()
    if (!kw) return pages
    return pages.filter(
      (p) =>
        p.title.toLowerCase().includes(kw) ||
        p.slug.toLowerCase().includes(kw) ||
        p.page_type.toLowerCase().includes(kw),
    )
  }, [pages, pageSearch])

  async function loadSpaces(preferId?: string) {
    const res = await apiJSON<{ items: WikiSpaceItem[] }>('/api/v1/wikis')
    const list = res.items || []
    setSpaces(list)
    setSpacesLoaded(true)
    if (embeddedKbId) {
      const bound = list.find((s) => s.kb_id === embeddedKbId)
      if (preferId && list.some((s) => s.id === preferId)) {
        setActiveSpaceId(preferId)
      } else if (bound) {
        setActiveSpaceId(bound.id)
      } else {
        setActiveSpaceId('')
        setPages([])
        setActivePageId('')
      }
      return
    }
    if (preferId && list.some((s) => s.id === preferId)) {
      setActiveSpaceId(preferId)
    } else if (!activeSpaceId && list.length > 0) {
      setActiveSpaceId(list[0].id)
    }
  }

  async function loadPages(spaceId: string, preferPageId?: string) {
    if (!spaceId) return
    const request = ++pageRequest.current
    const res = await apiJSON<{ items: WikiPageItem[] }>(`/api/v1/wikis/${spaceId}/pages`)
    const list = res.items || []
    if (request !== pageRequest.current || currentSpace.current !== spaceId) return
    setLoadedPageSpace(spaceId)
    setPages(list)
    if (preferPageId && list.some((p) => p.id === preferPageId)) {
      setActivePageId(preferPageId)
    } else if (list.length > 0 && (!activePageId || !list.some((p) => p.id === activePageId))) {
      setActivePageId(list[0].id)
    } else if (list.length === 0) {
      setActivePageId('')
    }
  }

  async function loadRevisions(spaceId: string, pageId: string) {
    if (!spaceId || !pageId) {
      setRevisions([])
      return
    }
    const res = await apiJSON<{ items: WikiRevisionItem[] }>(
      `/api/v1/wikis/${spaceId}/pages/${pageId}/revisions`,
    )
    setRevisions(res.items || [])
  }

  async function runLint(spaceId: string) {
    if (!spaceId) return
    const res = await apiJSON<WikiLintReportItem>(`/api/v1/wikis/${spaceId}/lint`)
    setLintReport(res)
  }

  useEffect(() => {
    loadSpaces(initialSpaceId).catch(() => {})
  }, [embeddedKbId])

  const [genJob, setGenJob] = useState<{
    id: string
    status: string
    progress_pct: number
    stage: string
    message: string
    error?: string
    result?: {
      pages_created?: number
      pages_updated?: number
      synced_kb_chunks?: number
      note?: string
    }
  } | null>(null)
  const wikiPollRef = useRef<number | null>(null)

  function stopWikiPolling() {
    if (wikiPollRef.current !== null) {
      window.clearInterval(wikiPollRef.current)
      wikiPollRef.current = null
    }
  }

  async function pollWikiStatus(spaceId: string, notifyOnFinish: boolean) {
    if (!spaceId) return
    try {
      const st = await apiJSON<{ running: boolean; job: any }>(`/api/v1/wikis/${spaceId}/generate/status`)
      if (!st.job) {
        setGenJob(null)
        setGenerating(false)
        stopWikiPolling()
        return
      }
      setGenJob(st.job)
      if (st.running) {
        setGenerating(true)
        if (wikiPollRef.current === null) {
          wikiPollRef.current = window.setInterval(() => {
            pollWikiStatus(spaceId, true)
          }, 1500)
        }
      } else {
        setGenerating(false)
        stopWikiPolling()
        if (notifyOnFinish) {
          if (st.job.status === 'completed') {
            const res = st.job.result || {}
            notify(res.note || `Wiki 后台生成完成：新建 ${res.pages_created ?? 0} 页 · 更新 ${res.pages_updated ?? 0} 页`)
            await loadSpaces(spaceId)
            await loadPages(spaceId)
            await runLint(spaceId)
          } else if (st.job.status === 'failed') {
            notify(`Wiki 后台生成失败：${st.job.error || st.job.message || '未知错误'}`)
          }
        }
      }
    } catch {}
  }

  useEffect(() => {
    stopWikiPolling()
    setGenJob(null)
    if (!activeSpaceId) return
    setEditing(false)
    loadPages(activeSpaceId).catch(() => {})
    runLint(activeSpaceId).catch(() => {})
    pollWikiStatus(activeSpaceId, false).catch(() => {})
    return () => stopWikiPolling()
  }, [activeSpaceId])

  useEffect(() => {
    if ((!initialPageId && !initialSpaceId) || !spacesLoaded) return
    if (initialSpaceId && initialSpaceId !== activeSpaceId) {
      if (spaces.some(space => space.id === initialSpaceId)) setActiveSpaceId(initialSpaceId)
      else onConsumedInitial?.()
      return
    }
    if (initialPageId && activeSpaceId) {
      if (activeSpaceId !== loadedPageSpace) return
      if (pages.some(page => page.id === initialPageId)) setActivePageId(initialPageId)
    }
    onConsumedInitial?.()
  }, [initialPageId, initialSpaceId, pages, spaces, spacesLoaded, activeSpaceId, loadedPageSpace])

  useEffect(() => {
    if (initialSpaceId || initialPageId || !spacesLoaded || (activeSpaceId && activeSpaceId !== loadedPageSpace)) return
    onLocationChange?.(activeSpaceId ? { spaceId: activeSpaceId, pageId: activePageId || undefined } : undefined)
  }, [activeSpaceId, activePageId, loadedPageSpace, initialPageId, initialSpaceId, spacesLoaded, onLocationChange])

  useEffect(() => {
    if (activeSpaceId && activePageId) {
      loadRevisions(activeSpaceId, activePageId).catch(() => {})
    }
  }, [activeSpaceId, activePageId])

  async function handleCreateSpace() {
    if (!newSpace.name.trim()) {
      notify('请先填写 Wiki 空间名称')
      return
    }
    try {
      const res = await apiJSON<{ id: string }>('/api/v1/wikis', {
        method: 'POST',
        body: JSON.stringify(newSpace),
      })
      setShowCreateSpace(false)
      setNewSpace({
        name: '',
        description: '',
        source_type: 'kb',
        kb_id: kbs[0]?.id || 'kb-company',
        code_repo_name: '',
        granularity: 'standard',
      })
      notify('已创建企业 Wiki 空间')
      await loadSpaces(res.id)
    } catch (err: any) {
      notify(`创建 Wiki 空间失败：${err?.message || '请稍后重试'}`)
    }
  }

  async function handleDeleteSpace(id: string) {
    if (!(await confirmAction({ title: '确认删除该 Wiki 空间及其所有页面和历史版本？' }))) return
    try {
      await apiJSON(`/api/v1/wikis/${id}`, { method: 'DELETE' })
      setActiveSpaceId('')
      setPages([])
      setActivePageId('')
      notify('已删除 Wiki 空间')
      loadSpaces()
    } catch (err: any) {
      notify(err?.message || '删除 Wiki 空间失败')
    }
  }

  async function handleUploadCodeZip(file: File) {
    if (!activeSpaceId) return
    const fd = new FormData()
    fd.append('file', file)
    try {
      const res = await fetch(`/api/v1/wikis/${activeSpaceId}/upload-code`, {
        method: 'POST',
        headers: apiHeaders(),
        body: fd,
      })
      if (!res.ok) {
        const errObj = await res.json().catch(() => null)
        notify('代码包上传失败：' + (errObj?.error || `HTTP ${res.status}`))
        return
      }
      const data = await res.json()
      notify(`已上传并归档私有代码包到 ${data.storage_provider || '对象存储'}（扫描 ${data.source_files} 个源码文件）`)
      await loadSpaces(activeSpaceId)
    } catch (e: any) {
      notify('代码包上传失败：' + (e?.message || '网络异常，请稍后重试'))
    }
  }

  async function handleGenerateWiki() {
    if (!activeSpaceId) return
    setGenerating(true)
    try {
      const res = await apiJSON<{
        async?: boolean
        attached?: boolean
        job?: any
        mode_used?: string
        pages_created?: number
        pages_updated?: number
        pages_skipped_human_lock?: number
        mermaid_diagrams?: number
        note?: string
      }>(`/api/v1/wikis/${activeSpaceId}/generate`, {
        method: 'POST',
        body: JSON.stringify({ force: forceOverwrite, granularity, async: true }),
      })
      if (res.async && res.job) {
        setGenJob(res.job)
        notify(res.attached ? '已接入正在后台运行的 Wiki 合成任务（刷新页面不中断）' : '已启动后台 Wiki 合成任务（刷新或切换页面不影响执行）')
        stopWikiPolling()
        const sid = activeSpaceId
        wikiPollRef.current = window.setInterval(() => {
          pollWikiStatus(sid, true)
        }, 1500)
        return
      }
      notify(res.note || `生成完成：新建 ${res.pages_created} 页 · 更新 ${res.pages_updated} 页`)
      await loadSpaces(activeSpaceId)
      await loadPages(activeSpaceId)
      await runLint(activeSpaceId)
      setGenerating(false)
    } catch (e: any) {
      notify(`生成失败：${e?.message || e}`)
      setGenerating(false)
    }
  }

  async function handleCreateManualPage() {
    if (!activeSpaceId || !newPageTitle.trim()) {
      notify('请先填写新建页面标题')
      return
    }
    try {
      const res = await apiJSON<{ id: string }>(`/api/v1/wikis/${activeSpaceId}/pages`, {
        method: 'POST',
        body: JSON.stringify({
          title: newPageTitle,
          parent_slug: 'overview',
          page_type: 'concept',
          content_md: `# ${newPageTitle}\n\n请在此编写条目内容，可使用 \`[[其他页面标题]]\` 建立双向链接，或插入 \`\`\`mermaid 流程图。\n`,
        }),
      })
      setShowCreatePage(false)
      setNewPageTitle('')
      await loadPages(activeSpaceId, res.id)
      await runLint(activeSpaceId)
      notify('已新建手工 Wiki 页面')
    } catch (err: any) {
      notify(`新建页面失败：${err?.message || '请稍后重试'}`)
    }
  }

  function startEdit() {
    if (!activePage) return
    setEditTitle(activePage.title)
    setEditMD(activePage.content_md)
    setEditing(true)
  }

  async function handleSavePage() {
    if (!activeSpaceId || !activePage) return
    setSavingPage(true)
    try {
      const updated = await apiJSON<WikiPageItem>(`/api/v1/wikis/${activeSpaceId}/pages/${activePage.id}`, {
        method: 'PUT',
        body: JSON.stringify({ title: editTitle, content_md: editMD }),
      })
      setEditing(false)
      await loadPages(activeSpaceId, updated.id)
      await loadRevisions(activeSpaceId, updated.id)
      await runLint(activeSpaceId)
      notify(`已保存人工修订（v${updated.revision}，已开启人工编辑保护锁）`)
    } finally {
      setSavingPage(false)
    }
  }

  async function handleRestoreRevision(rev: number) {
    if (!activeSpaceId || !activePage) return
    setRestoringRev(rev)
    try {
      const restored = await apiJSON<WikiPageItem>(
        `/api/v1/wikis/${activeSpaceId}/pages/${activePage.id}/restore`,
        { method: 'POST', body: JSON.stringify({ revision: rev }) },
      )
      await loadPages(activeSpaceId, restored.id)
      await loadRevisions(activeSpaceId, restored.id)
      notify(`已回滚至历史版本 v${rev}（生成新版本 v${restored.revision}）`)
    } catch (e: any) {
      notify(`回滚失败：${e?.message || '请稍后重试'}`)
    } finally {
      setRestoringRev(null)
    }
  }

  async function handleSyncToKB() {
    if (!activeSpaceId) return
    const res = await apiJSON<{ kb_id: string; pages_synced: number }>(
      `/api/v1/wikis/${activeSpaceId}/sync-to-kb`,
      { method: 'POST', body: JSON.stringify({ kb_id: activeSpace?.kb_id || 'kb-company' }) },
    )
    onReloadGlobal()
    notify(`已将 ${res.pages_synced} 篇 Wiki 页面同步写入知识库 [${res.kb_id}] 供智能体 RAG 检索`)
  }

  function jumpToWikiTarget(target: string) {
    const low = target.toLowerCase().trim()
    const match = pages.find((p) => p.title.toLowerCase() === low || p.slug.toLowerCase() === low)
    if (match) {
      setActivePageId(match.id)
      setEditing(false)
    } else {
      setNewPageTitle(target.trim())
      setShowCreatePage(true)
      notify(`双向链接目标「${target}」尚未创建，已为你预填标题，点击左侧「添加」即可补齐`)
    }
  }

  async function handleQuickBootstrapKBWiki() {
    if (!embeddedKbId) return
    setGenerating(true)
    try {
      const created = await apiJSON<{ id: string }>('/api/v1/wikis', {
        method: 'POST',
        body: JSON.stringify({
          name: `${embeddedKbName || '知识库'} Wiki`,
          description: `从知识库自动整理的团队活文档空间`,
          source_type: 'kb',
          kb_id: embeddedKbId,
          granularity,
        }),
      })
      await loadSpaces(created.id)
      const gen = await apiJSON<{ async?: boolean; job?: any; pages_created?: number }>(
        `/api/v1/wikis/${created.id}/generate`,
        {
          method: 'POST',
          body: JSON.stringify({ granularity, force: false, async: true }),
        },
      )
      if (gen.async && gen.job) {
        setGenJob(gen.job)
        notify('已为本知识库创建空间并启动后台 Wiki 合成（刷新不中断）')
        stopWikiPolling()
        wikiPollRef.current = window.setInterval(() => {
          pollWikiStatus(created.id, true)
        }, 1500)
        return
      }
      await loadPages(created.id)
      await runLint(created.id)
      notify(`已为本知识库创建并生成 ${gen.pages_created ?? 0} 篇 Wiki 文档`)
      setGenerating(false)
    } catch (e: any) {
      notify('创建 Wiki 失败：' + (e?.message || '请稍后重试'))
      setGenerating(false)
    }
  }

  const groupedPages = useMemo(() => {
    const order = ['overview', 'policy', 'process', 'guide', 'architecture', 'module', 'concept', 'reference']
    const map = new Map<string, WikiPageItem[]>()
    for (const p of filteredPages) {
      const k = p.page_type || 'concept'
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(p)
    }
    const keys = Array.from(map.keys()).sort((a, b) => {
      const ia = order.indexOf(a)
      const ib = order.indexOf(b)
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
    })
    return keys.map((k) => ({
      type: k,
      label: PAGE_TYPE_BADGE[k]?.label || '文档',
      items: map.get(k) || [],
    }))
  }, [filteredPages])

  return (
    <div className={embeddedKbId ? 'space-y-3' : 'flex h-full flex-col bg-white'}>
      {toast && (
        <div className="fixed right-6 bottom-6 z-50 rounded-lg border border-[#EAECEF] bg-[#1F2329] px-4 py-2.5 text-xs text-white shadow-lg">
          {toast}
        </div>
      )}

      {/* Standalone Top Toolbar */}
      {!embeddedKbId && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#EAECEF] bg-white px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0D9468]">
              <BookOpen className="h-4 w-4" />
            </div>
            <SearchableSelect
              id="wiki-space-select"
              ariaLabel="切换企业 Wiki 空间"
              size="sm"
              className="w-72"
              value={activeSpaceId}
              onChange={(val) => setActiveSpaceId(val)}
              placeholder="选择 Wiki 空间..."
              searchPlaceholder="搜索空间名称..."
              options={spaces.map((s) => ({
                value: s.id,
                label: s.name,
                sublabel: s.source_type === 'code' ? '代码仓 DeepWiki' : '知识库 Wiki',
                badge: `${s.page_count} 页`,
              }))}
            />
            <Button size="small" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setShowCreateSpace(true)}>
              新建空间
            </Button>
          </div>

          {activeSpace && (
            <Space size={8} wrap>
              {activeSpace.source_type === 'code' && (
                <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-2.5 text-xs font-medium text-violet-700 hover:bg-violet-100">
                  <Upload className="h-3.5 w-3.5" />
                  {activeSpace.code_object_key ? '更新代码仓 .zip' : '上传代码仓 .zip'}
                  <input
                    id="wiki-code-zip-upload"
                    name="code_zip_upload"
                    aria-label="上传私有代码仓 ZIP"
                    type="file"
                    accept=".zip"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) handleUploadCodeZip(f)
                      e.target.value = ''
                    }}
                  />
                </label>
              )}
              <Select
                id="wiki-granularity-select"
                size="small"
                className="w-32"
                value={granularity}
                onChange={setGranularity}
                options={[
                  { value: 'focused', label: '精简版 (3页)' },
                  { value: 'standard', label: '标准版 (4-5页)' },
                  { value: 'exhaustive', label: '详尽版 (6+页)' },
                ]}
              />
              <Button
                size="small"
                type={centerMode === 'graph' ? 'default' : 'text'}
                icon={<GitBranch className="h-3.5 w-3.5" />}
                onClick={() => setCenterMode((m) => (m === 'graph' ? 'reader' : 'graph'))}
              >
                {centerMode === 'graph' ? '返回正文' : '双链图谱'}
              </Button>
              <Button
                size="small"
                type="primary"
                loading={generating}
                icon={<Sparkles className="h-3.5 w-3.5" />}
                onClick={handleGenerateWiki}
              >
                {generating ? '整理生成中...' : '一键生成 / 更新'}
              </Button>
              <ActionMenu
                ariaLabel="更多 Wiki 空间操作"
                items={[
                  {
                    label: forceOverwrite ? '覆盖人工编辑锁（已开启）' : '覆盖人工编辑锁（未开启）',
                    icon: <Lock className="h-3.5 w-3.5" />,
                    onClick: () => setForceOverwrite((v) => !v),
                  },
                  {
                    label: '同步回知识库 RAG',
                    icon: <Database className="h-3.5 w-3.5" />,
                    onClick: handleSyncToKB,
                  },
                  {
                    label: '导出全部 Markdown ZIP',
                    icon: <Download className="h-3.5 w-3.5" />,
                    onClick: async () => {
                      try {
                        await downloadWithAuth(`/api/v1/wikis/${activeSpace.id}/export`, `corpdock-wiki-${activeSpace.id}.zip`)
                        notify('已开始下载 Wiki Markdown 归档 ZIP')
                      } catch (e: any) {
                        notify('导出失败：' + (e?.message || e))
                      }
                    },
                  },
                  {
                    label: '删除当前 Wiki 空间',
                    icon: <Trash2 className="h-3.5 w-3.5" />,
                    danger: true,
                    dividerBefore: true,
                    onClick: () => handleDeleteSpace(activeSpace.id),
                  },
                ]}
              />
            </Space>
          )}
        </div>
      )}

      {genJob && (genJob.status === 'running' || genJob.status === 'queued') && (
        <div className="border-b border-[#BCE8D7] bg-[#F2FBF7] px-5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[#0B6E4F]">
              <Tag variant="filled" color="success" className="m-0">
                后台持久化生成中 · 刷新不中断
              </Tag>
              <span>{genJob.message || '正在后台规划并撰写 Living Wiki 页面...'}</span>
            </div>
            <span className="font-mono text-xs font-semibold text-[#0D9468]">{genJob.progress_pct}%</span>
          </div>
          <Progress
            percent={genJob.progress_pct}
            status="active"
            showInfo={false}
            size="small"
            strokeColor="#0D9468"
            className="mt-1 mb-0"
          />
        </div>
      )}
      {genJob && genJob.status === 'failed' && (
        <div className="px-5 pt-2">
          <Alert
            type="error"
            showIcon
            closable
            onClose={() => setGenJob(null)}
            title="上次后台 Wiki 生成失败"
            description={genJob.error || genJob.message}
          />
        </div>
      )}

      {/* Embedded Empty State */}
      {embeddedKbId && !activeSpace ? (
        <div className="flex min-h-[460px] flex-col items-center justify-center rounded-lg border border-[#EAECEF] bg-white px-6 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
            <BookOpen className="h-5 w-5" />
          </div>
          <div className="mt-3 text-base font-semibold text-[#1F2329]">
            为「{embeddedKbName || '当前知识库'}」整理团队 Wiki
          </div>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#646A73]">
            自动提炼本知识库中的全部文档，合成带结构化目录、Mermaid 流程图与 [[双向链接]] 的团队活文档，支持人工编辑锁定与版本追溯。
          </p>
          <div className="mt-5 flex items-center gap-2">
            <Select
              id="wiki-embedded-granularity"
              className="w-36"
              value={granularity}
              onChange={setGranularity}
              options={[
                { value: 'focused', label: '精简版 (3页)' },
                { value: 'standard', label: '标准版 (4-5页)' },
                { value: 'exhaustive', label: '详尽版 (6+页)' },
              ]}
            />
            <Button
              type="primary"
              loading={generating}
              icon={<Sparkles className="h-3.5 w-3.5" />}
              onClick={handleQuickBootstrapKBWiki}
            >
              {generating ? '正在生成 Wiki...' : '一键整理生成 Wiki'}
            </Button>
          </div>
        </div>
      ) : (
        /* Pure Editorial 2-Pane Split: Light-gray left tree + pure white borderless reading canvas */
        <div
          className={`relative flex overflow-hidden bg-white ${
            embeddedKbId ? 'min-h-[calc(100vh-205px)] rounded-lg border border-[#EAECEF]' : 'min-h-0 flex-1'
          }`}
        >
          {/* LEFT SIDEBAR: Clean Borderless Tree */}
          {activeSpace && (
          <aside className="flex w-[264px] shrink-0 flex-col border-r border-black/[0.07] bg-[#FAFAFB]">
            <div className="space-y-3 border-b border-black/[0.07] p-4">
              <Input
                id="wiki-page-search"
                name="wiki_page_search"
                size="small"
                allowClear
                value={pageSearch}
                onChange={(e) => setPageSearch(e.target.value)}
                prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                placeholder="搜索 Wiki 页面..."
              />

              <div className="flex items-center justify-between px-0.5 text-[11px]">
                <span className="font-medium text-[#646A73]">
                  目录索引 <span className="ml-1 font-mono text-[#8F959E]">{pages.length}</span>
                </span>
                <Space size={2}>
                  {embeddedKbId && activeSpace && (
                    <Tooltip title="根据知识库最新文档重新整理 Wiki">
                      <Button
                        size="small"
                        type="text"
                        loading={generating}
                        icon={<RefreshCw className="h-3 w-3" />}
                        onClick={handleGenerateWiki}
                        className="h-6 px-1.5 text-[11px] text-[#0D9468]"
                      >
                        整理
                      </Button>
                    </Tooltip>
                  )}
                  <Button
                    size="small"
                    type="text"
                    icon={<Plus className="h-3 w-3" />}
                    onClick={() => setShowCreatePage((v) => !v)}
                    className="h-6 px-1.5 text-[11px] text-[#4E5969]"
                  >
                    新建
                  </Button>
                </Space>
              </div>

              {showCreatePage && (
                <Space.Compact size="small" className="w-full">
                  <Input
                    id="wiki-new-page-title"
                    name="wiki_new_page_title"
                    aria-label="新建 Wiki 页面标题"
                    value={newPageTitle}
                    onChange={(e) => setNewPageTitle(e.target.value)}
                    onPressEnter={handleCreateManualPage}
                    placeholder="输入页面标题..."
                  />
                  <Button type="primary" onClick={handleCreateManualPage}>
                    添加
                  </Button>
                </Space.Compact>
              )}
            </div>

            {/* Grouped Collapsible Tree */}
            <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
              {filteredPages.length === 0 ? (
                pages.length > 0 && (
                  <div className="py-10 text-center text-xs text-[#747C89]">未找到匹配的页面</div>
                )
              ) : (
                groupedPages.map((grp) => {
                  const isCollapsed = !!collapsedGroups[grp.type]
                  return (
                    <div key={grp.type} className="space-y-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({ ...prev, [grp.type]: !prev[grp.type] }))
                        }
                        className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-[11px] font-medium text-[#646A73] transition hover:bg-black/[0.04] hover:text-[#1F2329]"
                      >
                        <span className="flex items-center gap-1">
                          {isCollapsed ? (
                            <ChevronRight className="h-3 w-3 opacity-70" />
                          ) : (
                            <ChevronDown className="h-3 w-3 opacity-70" />
                          )}
                          {grp.label}
                        </span>
                        <span className="font-mono text-[10px] text-[#8F959E]">{grp.items.length}</span>
                      </button>
                      {!isCollapsed && (
                        <div className="space-y-0.5 pl-2">
                          {grp.items.map((p) => {
                            const active = p.id === activePageId
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  setActivePageId(p.id)
                                  setEditing(false)
                                  setCenterMode('reader')
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition ${
                                  active
                                    ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                                    : 'text-[#4E5969] hover:bg-black/[0.04] hover:text-[#1F2329]'
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-1.5 truncate">
                                  <FileText
                                    className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#0D9468]' : 'text-[#8F959E]'}`}
                                  />
                                  <span className="truncate">{p.title}</span>
                                </span>
                                {p.is_human_edited && (
                                  <Tooltip title="人工编辑已锁定">
                                    <span className="shrink-0 text-amber-600">
                                      <Lock className="h-2.5 w-2.5" />
                                    </span>
                                  </Tooltip>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            {lintReport && (
              <button
                type="button"
                onClick={() => {
                  setRightTab('lint')
                  setShowInspector(true)
                  if (activeSpaceId) runLint(activeSpaceId)
                }}
                className="flex items-center justify-between border-t border-[#EAECEF] px-3.5 py-2.5 text-[11px] text-[#4E5969] transition hover:bg-white hover:text-[#0D9468]"
              >
                <span className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${lintReport.health_score >= 85 ? 'text-[#0D9468]' : 'text-amber-500'}`}
                  />
                  文档完整度
                </span>
                <span className="font-mono font-semibold text-[#1F2329]">{lintReport.health_score}/100</span>
              </button>
            )}
          </aside>
          )}

          {/* CENTER PURE WHITE BORDERLESS READING / WRITING CANVAS */}
          <div className="min-w-0 flex-1 overflow-y-auto bg-white">
            {centerMode === 'graph' ? (
              <div className="space-y-3 p-6">
                <div className="flex items-center justify-between border-b border-[#EAECEF] pb-3">
                  <div>
                    <h2 className="m-0 text-sm font-semibold text-[#1F2329]">双链关系图谱 · {activeSpace?.name}</h2>
                    <p className="mt-0.5 mb-0 text-[11px] text-[#646A73]">
                      实时映射本空间全部 [[双向链接]]、枢纽页、孤立节点与待补齐断链
                    </p>
                  </div>
                  <Button size="small" onClick={() => setCenterMode('reader')}>
                    返回正文阅读
                  </Button>
                </div>
                <WikiBacklinkGraph
                  pages={pages}
                  activePageId={activePageId}
                  onSelectPage={(pid) => {
                    setActivePageId(pid)
                    setEditing(false)
                    setCenterMode('reader')
                  }}
                  onCreateMissingTarget={(title) => {
                    setNewPageTitle(title)
                    setShowCreatePage(true)
                    notify(`已为断裂双链「${title}」预填新建页标题，点击左侧「添加」即可补齐`)
                  }}
                />
              </div>
            ) : !activePage ? (
              <div className="flex h-full items-center justify-center py-24">
                <div className="flex flex-col items-center gap-4 text-center">
                  <span className="flex size-14 items-center justify-center rounded-2xl bg-[#EEF7F3] text-[#0B7A56]">
                    <BookOpen size={26} />
                  </span>
                  <p className="m-0 text-[15px] font-medium text-[#52525B]">
                    {!activeSpace ? '创建空间，开始整理团队文档' : pages.length ? '请在左侧目录选择一个 Wiki 页面开始阅读' : '在这个空间创建第一篇文档'}
                  </p>
                  {!activeSpace && !embeddedKbId && (
                    <Button type="primary" onClick={() => setShowCreateSpace(true)}>新建空间</Button>
                  )}
                  {activeSpace && !pages.length && !showCreatePage && (
                    <Button type="primary" onClick={() => setShowCreatePage(true)}>新建文档</Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-[900px] px-10 py-10">
                {/* Clean Top Breadcrumb + Minimal Action Bar */}
                <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F1F3] pb-3">
                  <Breadcrumb
                    items={[
                      { title: activeSpace?.name || 'Wiki 空间' },
                      { title: PAGE_TYPE_BADGE[activePage.page_type]?.label || '条目' },
                      { title: activePage.title },
                    ]}
                  />

                  <Space size={4}>
                    {editing ? (
                      <>
                        <Button
                          size="small"
                          type="primary"
                          loading={savingPage}
                          icon={<Save className="h-3.5 w-3.5" />}
                          onClick={handleSavePage}
                        >
                          保存
                        </Button>
                        <Button size="small" onClick={() => setEditing(false)}>
                          取消
                        </Button>
                      </>
                    ) : (
                      <>
                        <Tooltip title="在线编辑此页">
                          <Button
                            size="small"
                            type="text"
                            icon={<Edit3 className="h-3.5 w-3.5" />}
                            onClick={startEdit}
                          />
                        </Tooltip>
                        <Tooltip title={`历史版本 (${revisions.length})`}>
                          <Button
                            size="small"
                            type={showInspector && rightTab === 'revisions' ? 'default' : 'text'}
                            icon={<History className="h-3.5 w-3.5" />}
                            onClick={() => {
                              setRightTab('revisions')
                              setShowInspector((v) => (rightTab === 'revisions' ? !v : true))
                            }}
                          />
                        </Tooltip>
                        <Tooltip title="反链、溯源与质量体检">
                          <Button
                            size="small"
                            type={showInspector && rightTab !== 'revisions' ? 'default' : 'text'}
                            icon={<PanelRight className="h-3.5 w-3.5" />}
                            onClick={() => {
                              setRightTab('links')
                              setShowInspector((v) => (rightTab === 'links' ? !v : true))
                            }}
                          />
                        </Tooltip>
                        <ActionMenu
                          ariaLabel="更多页面操作"
                          items={[
                            ...(onAskAboutPage
                              ? [
                                  {
                                    label: '基于本页发起 AI 提问',
                                    icon: <MessageSquare className="h-3.5 w-3.5" />,
                                    onClick: () =>
                                      onAskAboutPage(
                                        activePage.title,
                                        `请结合团队文档《${activePage.title}》的内容，帮我用通俗易懂的要点解答实操注意事项：`,
                                      ),
                                  },
                                ]
                              : []),
                            {
                              label: '查看空间双链图谱',
                              icon: <GitBranch className="h-3.5 w-3.5" />,
                              onClick: () => setCenterMode('graph'),
                            },
                            {
                              label: '打印 / 另存为 PDF',
                              icon: <Printer className="h-3.5 w-3.5" />,
                              onClick: () => {
                                const win = window.open('', '_blank', 'width=940,height=760')
                                if (!win) return
                                const esc = (s: string) =>
                                  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                                const renderedBody =
                                  readingArticleRef.current?.innerHTML ||
                                  `<pre>${esc(activePage.content_md || '')}</pre>`
                                const docStyle = `body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;max-width:820px;margin:32px auto;padding:0 24px;color:#1F2329;line-height:1.75}h1{font-size:24px;margin:0 0 8px;border-bottom:2px solid #0D9468;padding-bottom:8px}h2{font-size:18px;margin:24px 0 10px;border-bottom:1px solid #EAECEF;padding-bottom:6px}h3{font-size:15px;margin:18px 0 8px}p{margin:8px 0}ul,ol{padding-left:20px;margin:8px 0}table{width:100%;border-collapse:collapse;margin:14px 0;font-size:13px}th,td{border:1px solid #EAECEF;padding:8px 10px;text-align:left}th{background:#F8F9FB;font-weight:600}blockquote{margin:12px 0;padding:8px 14px;border-left:4px solid #0D9468;background:#EEF7F3}code{background:#F4F5F7;padding:2px 5px;border-radius:4px;font-size:12.5px}pre{white-space:pre-wrap;background:#1F2329;color:#F8FAFC;padding:14px;border-radius:8px;overflow:auto}pre code{background:transparent;color:inherit;padding:0}svg{max-width:100%;height:auto}.meta{font-size:12px;color:#86909C;margin-bottom:20px}button{display:none!important}@media print{body{margin:12mm auto}}`
                                win.document.write(
                                  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><title>${esc(activePage.title)} - 企坞团队文档</title><style>${docStyle}</style></head><body><h1>${esc(activePage.title)}</h1><div class="meta">企坞 CorpDock 团队文档 · v${activePage.revision} · 最近更新：${esc(activePage.last_editor)} · 导出时间：${new Date().toLocaleString()}</div><article>${renderedBody}</article><script>setTimeout(()=>window.print(),300)</script></body></html>`,
                                )
                                win.document.close()
                              },
                            },
                            {
                              label: '导出离线 HTML 手册',
                              icon: <Download className="h-3.5 w-3.5" />,
                              onClick: () => {
                                const esc = (s: string) =>
                                  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                                const renderedBody =
                                  readingArticleRef.current?.innerHTML ||
                                  `<pre>${esc(activePage.content_md || '')}</pre>`
                                const docStyle = `body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;max-width:860px;margin:32px auto;padding:0 24px;color:#1F2329;line-height:1.8;background:#FAFAFA}.card{background:#FFF;border:1px solid #E5E7EB;border-radius:12px;padding:32px 36px}h1{font-size:24px;margin:0 0 8px;color:#18181B;border-bottom:2px solid #0D9468;padding-bottom:10px}h2{font-size:18px;margin:24px 0 10px;border-bottom:1px solid #EAECEF;padding-bottom:6px}h3{font-size:15px;margin:18px 0 8px}p{margin:10px 0}ul,ol{padding-left:20px;margin:8px 0}table{width:100%;border-collapse:collapse;margin:14px 0;font-size:13px}th,td{border:1px solid #EAECEF;padding:8px 10px;text-align:left}th{background:#F8F9FB;font-weight:600}blockquote{margin:12px 0;padding:8px 14px;border-left:4px solid #0D9468;background:#EEF7F3}code{background:#F4F5F7;padding:2px 5px;border-radius:4px;font-size:12.5px}pre{white-space:pre-wrap;background:#1F2329;color:#F8FAFC;padding:16px;border-radius:8px;overflow:auto}pre code{background:transparent;color:inherit;padding:0}svg{max-width:100%;height:auto}.meta{font-size:12px;color:#71717A;margin-bottom:20px}.foot{margin-top:24px;text-align:center;font-size:11.5px;color:#A1A1AA}article button{display:none!important}`
                                const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${esc(activePage.title)} - 企坞离线员工手册</title><style>${docStyle}</style></head><body><div class="card"><h1>${esc(activePage.title)}</h1><div class="meta">企坞 CorpDock 离线团队文档 · 版本 v${activePage.revision} · 维护人：${esc(activePage.last_editor)} · 导出时间：${new Date().toLocaleString()}</div><article>${renderedBody}</article></div><div class="foot">由企坞（CorpDock）企业级 AI 办公工作台导出，可离线阅读与传阅</div></body></html>`
                                const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
                                const url = URL.createObjectURL(blob)
                                const a = document.createElement('a')
                                a.href = url
                                a.download = `${(activePage.slug || activePage.title || 'wiki-handbook').replace(/[^\w\u4e00-\u9fa5-]+/g, '-')}.html`
                                a.click()
                                URL.revokeObjectURL(url)
                                notify(`已导出图文离线 HTML 手册：《${activePage.title}》`)
                              },
                            },
                          ]}
                        />
                      </>
                    )}
                  </Space>
                </div>

                {/* Editorial Header */}
                {!editing && (
                  <div className="mb-6">
                    <h1 className="m-0 text-2xl font-bold tracking-[-0.02em] text-[#1F2329]">{activePage.title}</h1>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-[#8F959E]">
                      <Tag
                        color={PAGE_TYPE_BADGE[activePage.page_type]?.tagColor || 'default'}
                        variant="filled"
                        className="m-0 text-[11px]"
                      >
                        {PAGE_TYPE_BADGE[activePage.page_type]?.label || '条目'}
                      </Tag>
                      <Tag variant="filled" className="m-0 font-mono text-[11px]">
                        v{activePage.revision}
                      </Tag>
                      {activePage.is_human_edited && (
                        <Tag color="warning" variant="filled" className="m-0 inline-flex items-center gap-1 text-[11px]">
                          <Lock className="h-2.5 w-2.5" />
                          人工锁
                        </Tag>
                      )}
                      <span>更新于 {new Date(activePage.updated_at).toLocaleString()}</span>
                    </div>
                  </div>
                )}

                {editing ? (
                  <div className="space-y-3">
                    <Input
                      id="wiki-edit-page-title"
                      name="wiki_edit_page_title"
                      aria-label="编辑 Wiki 页面标题"
                      size="large"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="font-semibold"
                      placeholder="页面标题"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAECEF] bg-[#F8F9FB] px-2.5 py-1.5">
                      <Space size={2} wrap>
                        <Button
                          size="small"
                          type="text"
                          icon={<Heading2 className="h-3.5 w-3.5" />}
                          onClick={() => insertMarkdown('\n## ', '\n', '二级章节标题')}
                        >
                          标题
                        </Button>
                        <Button
                          size="small"
                          type="text"
                          icon={<Bold className="h-3.5 w-3.5" />}
                          onClick={() => insertMarkdown('**', '**', '重点内容')}
                        >
                          粗体
                        </Button>
                        <Button
                          size="small"
                          type="text"
                          icon={<Code2 className="h-3.5 w-3.5" />}
                          onClick={() => insertMarkdown('\n```bash\n', '\n```\n', '# 示例命令')}
                        >
                          代码块
                        </Button>
                        <Button
                          size="small"
                          type="text"
                          icon={<Table2 className="h-3.5 w-3.5" />}
                          onClick={() =>
                            insertMarkdown(
                              '\n| 项目 | 责任人 | 说明 |\n| --- | --- | --- |\n| ',
                              ' | 负责人 | 补充说明 |\n',
                              '示例条目',
                            )
                          }
                        >
                          表格
                        </Button>
                        <Button
                          size="small"
                          type="text"
                          icon={<GitBranch className="h-3.5 w-3.5" />}
                          onClick={() =>
                            insertMarkdown(
                              '\n```mermaid\nflowchart LR\n  A["发起申请"] --> B["部门审核"] --> C["归档执行"]\n```\n',
                            )
                          }
                        >
                          Mermaid
                        </Button>
                        <Popover
                          open={showLinkPicker}
                          onOpenChange={setShowLinkPicker}
                          trigger="click"
                          placement="bottomLeft"
                          content={
                            <div className="max-h-56 w-56 overflow-y-auto">
                              <div className="px-2 py-1 text-[10.5px] font-semibold text-[#8F959E]">
                                选择目标 Wiki 页面
                              </div>
                              {pages
                                .filter((p) => p.id !== activePage.id)
                                .map((p) => (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => {
                                      insertMarkdown(`[[${p.title}]]`)
                                      setShowLinkPicker(false)
                                    }}
                                    className="block w-full truncate rounded-md px-2 py-1.5 text-left text-xs text-[#1F2329] hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                                  >
                                    [[{p.title}]]
                                  </button>
                                ))}
                              {pages.filter((p) => p.id !== activePage.id).length === 0 && (
                                <div className="px-2 py-2 text-[11px] text-[#8F959E]">暂无其他页面</div>
                              )}
                            </div>
                          }
                        >
                          <Button size="small" type="text" icon={<Link2 className="h-3.5 w-3.5" />}>
                            插入双链
                          </Button>
                        </Popover>
                      </Space>
                      <Button
                        size="small"
                        type={splitPreview ? 'default' : 'text'}
                        icon={<Columns2 className="h-3.5 w-3.5" />}
                        onClick={() => setSplitPreview((v) => !v)}
                      >
                        {splitPreview ? '分屏预览中' : '开启分屏预览'}
                      </Button>
                    </div>

                    <div className={splitPreview ? 'grid gap-3 xl:grid-cols-2' : ''}>
                      <textarea
                        id="wiki-edit-page-markdown"
                        name="wiki_edit_page_markdown"
                        aria-label="Wiki Markdown 正文编辑器"
                        ref={editorRef}
                        value={editMD}
                        onChange={(e) => setEditMD(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                            e.preventDefault()
                            handleSavePage()
                          }
                        }}
                        rows={22}
                        className="w-full rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-3 font-mono text-xs leading-relaxed text-[#1F2329] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                      />
                      {splitPreview && (
                        <div className="max-h-[468px] overflow-y-auto rounded-lg border border-[#EAECEF] bg-white p-4">
                          <div className="mb-2 border-b border-[#F0F1F3] pb-1 text-[10.5px] font-semibold text-[#8F959E]">
                            实时渲染预览
                          </div>
                          <article className="max-w-none text-xs text-[#1F2329] [&_blockquote]:my-2 [&_blockquote]:border-l-4 [&_blockquote]:border-[#0D9468] [&_blockquote]:bg-[#EEF7F3]/45 [&_blockquote]:px-3 [&_blockquote]:py-1.5 [&_code]:rounded [&_code]:bg-[#F2F3F5] [&_code]:px-1 [&_code]:font-mono [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_p]:my-1.5 [&_p]:leading-6 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-[#1F2329] [&_pre]:p-3 [&_pre]:text-[11px] [&_pre]:text-slate-100 [&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[#EAECEF] [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-[#EAECEF] [&_th]:bg-[#F8F9FB] [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-4">
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              urlTransform={(url) => {
                                const trimmed = (url || '').trim()
                                if (/^(wiki:\/\/|https?:\/\/|mailto:|\/|#)/i.test(trimmed)) return trimmed
                                return ''
                              }}
                              components={{
                                code({ className, children, ...props }) {
                                  const match = /language-(\w+)/.exec(className || '')
                                  const codeStr = String(children).replace(/\n$/, '')
                                  if (match && match[1].toLowerCase() === 'mermaid') {
                                    return <MermaidDiagram chart={codeStr} />
                                  }
                                  return (
                                    <code className={className} {...props}>
                                      {children}
                                    </code>
                                  )
                                },
                                a({ href, children }) {
                                  if (href && href.startsWith('wiki://')) {
                                    return (
                                      <span className="mx-0.5 inline-flex items-center gap-0.5 rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[11px] font-medium text-[#0B7A56]">
                                        <Link2 className="h-2.5 w-2.5" />
                                        {children}
                                      </span>
                                    )
                                  }
                                  return <span className="text-[#0B7A56] underline">{children}</span>
                                },
                              }}
                            >
                              {preprocessMarkdownMath(preprocessWikiLinks(editMD || '*空白文档*'))}
                            </ReactMarkdown>
                          </article>
                        </div>
                      )}
                    </div>
                    <div className="text-[11px] text-[#8F959E]">
                      提示：按{' '}
                      <kbd className="rounded border border-[#EAECEF] bg-[#F8F9FB] px-1 font-mono text-[10px]">⌘S</kbd>{' '}
                      快速保存修订；支持标准 Markdown、<code>[[页面标题]]</code> 双向链接与{' '}
                      <code>```mermaid</code> 架构图代码块。
                    </div>
                  </div>
                ) : (
                  <>
                    <article
                      ref={readingArticleRef}
                      data-i18n-ignore="true"
                      className="max-w-none text-[15px] leading-[1.9] text-[#1F2329] [&_blockquote]:my-3.5 [&_blockquote]:rounded-r-md [&_blockquote]:border-l-4 [&_blockquote]:border-[#0D9468] [&_blockquote]:bg-[#EEF7F3]/45 [&_blockquote]:px-4 [&_blockquote]:py-2.5 [&_code]:rounded [&_code]:bg-[#F4F5F7] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12.5px] [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mt-7 [&_h2]:mb-3 [&_h2]:border-b [&_h2]:border-[#F0F1F3] [&_h2]:pb-2 [&_h2]:text-[16.5px] [&_h2]:font-semibold [&_h2]:text-[#1F2329] [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-[14.5px] [&_h3]:font-semibold [&_li]:my-1.5 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2.5 [&_p]:leading-7 [&_pre]:my-3.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[#1F2329] [&_pre]:p-4 [&_pre]:text-xs [&_pre]:text-slate-100 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-slate-100 [&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[#EAECEF] [&_td]:px-3 [&_td]:py-2 [&_td]:text-xs [&_th]:border [&_th]:border-[#EAECEF] [&_th]:bg-[#F8F9FB] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-5"
                    >
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        urlTransform={(url) => {
                          const trimmed = (url || '').trim()
                          if (/^(wiki:\/\/|https?:\/\/|mailto:|\/|#)/i.test(trimmed)) return trimmed
                          return ''
                        }}
                        components={{
                          pre({ children, ...props }) {
                            const child: any = Array.isArray(children) ? children[0] : children
                            const cls = String(child?.props?.className || '')
                            if (/language-mermaid/i.test(cls)) {
                              return <div className="my-4">{children}</div>
                            }
                            return <pre {...props}>{children}</pre>
                          },
                          code({ className, children, ...props }) {
                            const match = /language-(\w+)/.exec(className || '')
                            const codeStr = String(children).replace(/\n$/, '')
                            if (match && match[1].toLowerCase() === 'mermaid') {
                              return <MermaidDiagram chart={codeStr} />
                            }
                            return (
                              <code className={className} {...props}>
                                {children}
                              </code>
                            )
                          },
                          a({ href, children, ...props }) {
                            if (href && href.startsWith('wiki://')) {
                              const target = decodeURIComponent(href.slice('wiki://'.length))
                              return (
                                <button
                                  type="button"
                                  onClick={() => jumpToWikiTarget(target)}
                                  className="mx-0.5 inline font-medium text-[#0B7A56] underline decoration-[#0D9468]/45 underline-offset-4 transition hover:text-[#0D9468] hover:decoration-[#0D9468]"
                                >
                                  {children}
                                </button>
                              )
                            }
                            return (
                              <a
                                href={href}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[#0B7A56] underline underline-offset-2"
                                {...props}
                              >
                                {children}
                              </a>
                            )
                          },
                        }}
                      >
                        {preprocessMarkdownMath(
                          preprocessWikiLinks(
                            (activePage.content_md || '').replace(
                              new RegExp(`^#\\s+${activePage.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n+`),
                              '',
                            ),
                          ),
                        )}
                      </ReactMarkdown>
                    </article>

                    {/* Footer Backlinks & Source Docs Strip */}
                    {((activePage.backlinks && activePage.backlinks.length > 0) ||
                      (activePage.source_refs && activePage.source_refs.length > 0)) && (
                      <div className="mt-10 space-y-2.5 border-t border-[#EAECEF] pt-5 text-xs">
                        {activePage.backlinks && activePage.backlinks.length > 0 && (
                          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
                            <span className="w-16 shrink-0 text-[#8F959E]">被链接</span>
                            <div className="flex flex-wrap gap-x-4 gap-y-1">
                              {activePage.backlinks.map((bl) => (
                                <button
                                  key={bl.page_id}
                                  type="button"
                                  onClick={() => setActivePageId(bl.page_id)}
                                  className="font-medium text-[#0B7A56] underline decoration-[#0D9468]/40 underline-offset-4 hover:decoration-[#0D9468]"
                                >
                                  {bl.title}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        {activePage.source_refs && activePage.source_refs.length > 0 && (
                          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
                            <span className="w-16 shrink-0 text-[#8F959E]">来源文档</span>
                            <div className="flex flex-wrap gap-x-4 gap-y-1">
                              {activePage.source_refs.map((ref, idx) => (
                                <span
                                  key={idx}
                                  title={ref.excerpt || ref.filename}
                                  className="font-medium text-[#0B7A56] underline decoration-[#0D9468]/40 underline-offset-4"
                                >
                                  {ref.filename}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ON-DEMAND RIGHT INSPECTOR DRAWER */}
      <Drawer
        open={showInspector}
        onClose={() => setShowInspector(false)}
        size={360}
        destroyOnHidden
        title="页面检视与质量体检"
        styles={{ body: { padding: 16 } }}
      >
        <div className="space-y-4">
          <Segmented
            block
            size="small"
            value={rightTab}
            onChange={(val) => {
              const t = val as 'links' | 'revisions' | 'lint'
              setRightTab(t)
              if (t === 'lint' && activeSpaceId) runLint(activeSpaceId)
            }}
            options={[
              { value: 'links', label: '反链溯源' },
              { value: 'revisions', label: `历史 (${revisions.length})` },
              { value: 'lint', label: '体检' },
            ]}
          />

          {rightTab === 'links' && activePage && (
            <div className="space-y-4 text-xs">
              <div>
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-[#1F2329]">
                  <Link2 className="h-3.5 w-3.5 text-[#0D9468]" />
                  谁引用了本页 ({activePage.backlinks?.length || 0})
                </div>
                {activePage.backlinks && activePage.backlinks.length > 0 ? (
                  <div className="space-y-1.5">
                    {activePage.backlinks.map((bl) => (
                      <button
                        key={bl.page_id}
                        type="button"
                        onClick={() => setActivePageId(bl.page_id)}
                        className="flex w-full items-center justify-between rounded-md border border-[#EAECEF] bg-[#F8F9FB] px-2.5 py-1.5 text-left transition hover:border-[#0D9468] hover:text-[#0B7A56]"
                      >
                        <span className="truncate font-medium">{bl.title}</span>
                        <span className="text-[10.5px] text-[#8F959E]">{bl.page_type}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#8F959E]">暂无其他页面指向本页</div>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-[#1F2329]">
                  <Code2 className="h-3.5 w-3.5 text-[#0D9468]" />
                  本页引用了 ({activePage.outbound_links?.length || 0})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(activePage.outbound_links || []).map((t) => (
                    <Tag
                      key={t}
                      color="success"
                      variant="filled"
                      className="m-0 cursor-pointer text-[11px]"
                      onClick={() => jumpToWikiTarget(t)}
                    >
                      [[{t}]]
                    </Tag>
                  ))}
                  {(!activePage.outbound_links || activePage.outbound_links.length === 0) && (
                    <span className="text-[11px] text-[#8F959E]">无双向出链</span>
                  )}
                </div>
              </div>

              <div>
                <div className="mb-2 font-semibold text-[#1F2329]">
                  源文档 / 源码溯源 ({activePage.source_refs?.length || 0})
                </div>
                <div className="space-y-1.5">
                  {(activePage.source_refs || []).map((ref, idx) => (
                    <div key={idx} className="rounded-md border border-[#EAECEF] bg-[#F8F9FB] p-2.5">
                      <div className="flex items-center justify-between gap-1 font-medium text-[#1F2329]">
                        <span className="truncate">
                          [{idx + 1}] {ref.filename}
                        </span>
                        {ref.line && (
                          <Tag color="purple" variant="filled" className="m-0 font-mono text-[10px]">
                            {ref.line}
                          </Tag>
                        )}
                      </div>
                      {ref.excerpt && <div className="mt-1 text-[10.5px] text-[#646A73]">{ref.excerpt}</div>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {rightTab === 'revisions' && (
            <div className="space-y-2.5 text-xs">
              {revisions.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={`当前处于初始版本 v${activePage?.revision || 1}；编辑保存或重新生成后将自动保留完整快照。`}
                />
              ) : (
                revisions.map((rv) => (
                  <div key={rv.id} className="rounded-md border border-[#EAECEF] bg-[#F8F9FB] p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[#1F2329]">v{rv.revision}</span>
                      <Tag variant="filled" className="m-0 text-[10px]">
                        {rv.edit_source}
                      </Tag>
                    </div>
                    <div className="mt-1 text-[11px] text-[#646A73]">
                      {rv.editor} · {new Date(rv.created_at).toLocaleString()}
                    </div>
                    <Space size={6} className="mt-2">
                      <Button
                        size="small"
                        icon={<GitCompare className="h-3 w-3" />}
                        onClick={() => setDiffRevision(rv)}
                      >
                        对比差异
                      </Button>
                      <Button
                        size="small"
                        loading={restoringRev === rv.revision}
                        icon={<RotateCcw className="h-3 w-3" />}
                        onClick={() => handleRestoreRevision(rv.revision)}
                      >
                        回滚
                      </Button>
                    </Space>
                  </div>
                ))
              )}
            </div>
          )}

          {rightTab === 'lint' && lintReport && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-3">
                <Statistic
                  title={<span className="text-[11px] text-[#646A73]">空间健康评分</span>}
                  value={lintReport.health_score}
                  suffix="/ 100"
                  styles={{ content: { fontSize: 20, fontWeight: 700, color: '#0D9468' } }}
                />
                <Space size={6}>
                  <Button
                    size="small"
                    icon={<Download className="h-3 w-3" />}
                    onClick={() =>
                      activeSpaceId &&
                      downloadWithAuth(
                        `/api/v1/wikis/${activeSpaceId}/lint?format=csv`,
                        `corpdock-wiki-lint-${activeSpaceId}.csv`,
                      )
                        .then(() => notify('已导出团队文档质量体检清单 CSV'))
                        .catch((e) => notify('导出失败：' + (e?.message || '')))
                    }
                  >
                    CSV
                  </Button>
                  <Tooltip title="重新体检">
                    <Button
                      size="small"
                      icon={<RefreshCw className="h-3 w-3" />}
                      onClick={() => activeSpaceId && runLint(activeSpaceId)}
                    />
                  </Tooltip>
                </Space>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-md bg-[#F8F9FB] px-2.5 py-2">
                  断链数：<strong className="text-rose-600">{lintReport.broken_links}</strong>
                </div>
                <div className="rounded-md bg-[#F8F9FB] px-2.5 py-2">
                  孤立页：<strong className="text-amber-700">{lintReport.orphan_pages}</strong>
                </div>
                <div className="rounded-md bg-[#F8F9FB] px-2.5 py-2">
                  双向链：<strong>{lintReport.total_links}</strong>
                </div>
                <div className="rounded-md bg-[#F8F9FB] px-2.5 py-2">
                  Mermaid：<strong>{lintReport.mermaid_diagrams}</strong>
                </div>
              </div>
              <div className="space-y-1.5">
                {lintReport.issues.length === 0 ? (
                  <Alert type="success" showIcon title="所有页面链接完整、无孤立节点、架构图齐全！" />
                ) : (
                  lintReport.issues.map((iss, idx) => (
                    <Alert
                      key={idx}
                      type={iss.severity === 'error' ? 'error' : iss.severity === 'warning' ? 'warning' : 'info'}
                      showIcon
                      icon={
                        iss.severity === 'error' ? (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        )
                      }
                      title={iss.message}
                    />
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </Drawer>

      {/* CREATE SPACE MODAL */}
      <Modal
        open={showCreateSpace}
        onCancel={() => setShowCreateSpace(false)}
        onOk={handleCreateSpace}
        okText="确认创建"
        cancelText="取消"
        destroyOnHidden
        width={520}
        title="新建双源企业 Wiki 空间"
      >
        <div className="space-y-3.5 pt-2 text-xs">
          <div>
            <label htmlFor="wiki-source-type" className="mb-1 block font-medium text-[#1F2329]">
              生成数据源模式
            </label>
            <Select
              id="wiki-source-type"
              value={newSpace.source_type}
              onChange={(val) => setNewSpace({ ...newSpace, source_type: val as 'kb' | 'code' })}
              className="w-full"
              options={[
                { value: 'kb', label: '从公司知识库自动整理团队文档' },
                { value: 'code', label: '私有代码仓 ZIP → DeepWiki (Semble 离线)' },
              ]}
            />
          </div>
          <div>
            <label htmlFor="wiki-space-name" className="mb-1 block font-medium text-[#1F2329]">
              空间名称 *
            </label>
            <Input
              id="wiki-space-name"
              name="wiki_space_name"
              value={newSpace.name}
              onChange={(e) => setNewSpace({ ...newSpace, name: e.target.value })}
              placeholder={newSpace.source_type === 'code' ? '如：核心订单微服务 DeepWiki' : '如：销售制度与操作手册 Wiki'}
            />
          </div>
          {newSpace.source_type === 'kb' ? (
            <div>
              <label htmlFor="wiki-source-kb" className="mb-1 block font-medium text-[#1F2329]">
                绑定源知识库
              </label>
              <Select
                id="wiki-source-kb"
                value={newSpace.kb_id}
                onChange={(val) => setNewSpace({ ...newSpace, kb_id: val })}
                className="w-full"
                options={kbs.map((k) => ({ value: k.id, label: k.name }))}
              />
            </div>
          ) : (
            <div>
              <label htmlFor="wiki-code-repo" className="mb-1 block font-medium text-[#1F2329]">
                代码仓库名
              </label>
              <Input
                id="wiki-code-repo"
                name="wiki_code_repo"
                value={newSpace.code_repo_name}
                onChange={(e) => setNewSpace({ ...newSpace, code_repo_name: e.target.value })}
                placeholder="如：corpdock-billing-service"
              />
            </div>
          )}
        </div>
      </Modal>

      <WikiRevisionDiffModal
        open={Boolean(diffRevision)}
        revision={diffRevision}
        currentTitle={activePage?.title || ''}
        currentRevision={activePage?.revision || 1}
        currentMD={activePage?.content_md || ''}
        onClose={() => setDiffRevision(null)}
        onRestore={(rev) => handleRestoreRevision(rev)}
      />
    </div>
  )
}
