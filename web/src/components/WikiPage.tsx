import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AlertTriangle,
  Bold,
  BookOpen,
  CheckCircle2,
  Code2,
  Columns2,
  Database,
  Download,
  Edit3,
  FileCode2,
  FileText,
  GitBranch,
  GitCompare,
  Heading2,
  History,
  Link2,
  Lock,
  MessageSquare,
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

interface Props {
  kbs: KBItem[]
  initialPageId?: string
  onConsumedInitial?: () => void
  onAskAboutPage?: (title: string, prompt: string) => void
  onReloadGlobal: () => void
}

const PAGE_TYPE_BADGE: Record<string, { label: string; cls: string }> = {
  overview: { label: '总览', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  architecture: { label: '架构', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  module: { label: '模块', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  policy: { label: '制度', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  process: { label: '流程', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  guide: { label: '指南', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  concept: { label: '条目', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  reference: { label: '参考', cls: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
}

// Converts [[Page Title]] or [[Page Title|Label]] into standard markdown links with corpdock-wiki:// scheme
function preprocessWikiLinks(md: string): string {
  return md.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
    const label = (alias || target).trim()
    return `[${label}](wiki://${encodeURIComponent(target.trim())})`
  })
}

export default function WikiPage({ kbs, initialPageId, onConsumedInitial, onAskAboutPage, onReloadGlobal }: Props) {
  const [spaces, setSpaces] = useState<WikiSpaceItem[]>([])
  const [activeSpaceId, setActiveSpaceId] = useState('')
  const [pages, setPages] = useState<WikiPageItem[]>([])
  const [activePageId, setActivePageId] = useState('')
  const [revisions, setRevisions] = useState<WikiRevisionItem[]>([])
  const [lintReport, setLintReport] = useState<WikiLintReportItem | null>(null)
  const [rightTab, setRightTab] = useState<'links' | 'revisions' | 'lint'>('links')
  const [centerMode, setCenterMode] = useState<'reader' | 'graph'>('reader')
  const [pageSearch, setPageSearch] = useState('')
  const [diffRevision, setDiffRevision] = useState<WikiRevisionItem | null>(null)

  // Editor state
  const [editing, setEditing] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editMD, setEditMD] = useState('')
  const [savingPage, setSavingPage] = useState(false)
  const [splitPreview, setSplitPreview] = useState(true)
  const [showLinkPicker, setShowLinkPicker] = useState(false)
  const editorRef = useRef<HTMLTextAreaElement>(null)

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
    if (preferId && list.some((s) => s.id === preferId)) {
      setActiveSpaceId(preferId)
    } else if (!activeSpaceId && list.length > 0) {
      setActiveSpaceId(list[0].id)
    }
  }

  async function loadPages(spaceId: string, preferPageId?: string) {
    if (!spaceId) return
    const res = await apiJSON<{ items: WikiPageItem[] }>(`/api/v1/wikis/${spaceId}/pages`)
    const list = res.items || []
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
    loadSpaces().catch(() => {})
  }, [])

  useEffect(() => {
    if (!activeSpaceId) return
    setEditing(false)
    loadPages(activeSpaceId).catch(() => {})
    runLint(activeSpaceId).catch(() => {})
  }, [activeSpaceId])

  useEffect(() => {
    if (initialPageId && pages.some((p) => p.id === initialPageId)) {
      setActivePageId(initialPageId)
      onConsumedInitial?.()
    }
  }, [initialPageId, pages])

  useEffect(() => {
    if (activeSpaceId && activePageId) {
      loadRevisions(activeSpaceId, activePageId).catch(() => {})
    }
  }, [activeSpaceId, activePageId])

  async function handleCreateSpace() {
    if (!newSpace.name.trim()) return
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
  }

  async function handleDeleteSpace(id: string) {
    if (!confirm('确认删除该 Wiki 空间及其所有页面和历史版本？')) return
    await apiJSON(`/api/v1/wikis/${id}`, { method: 'DELETE' })
    setActiveSpaceId('')
    setPages([])
    setActivePageId('')
    notify('已删除 Wiki 空间')
    loadSpaces()
  }

  async function handleUploadCodeZip(file: File) {
    if (!activeSpaceId) return
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch(`/api/v1/wikis/${activeSpaceId}/upload-code`, {
      method: 'POST',
      headers: apiHeaders(),
      body: fd,
    })
    if (!res.ok) {
      notify('代码包上传失败：' + (await res.text()))
      return
    }
    const data = await res.json()
    notify(`已上传并归档私有代码包到 ${data.storage_provider || '对象存储'}（扫描 ${data.source_files} 个源码文件）`)
    await loadSpaces(activeSpaceId)
  }

  async function handleGenerateWiki() {
    if (!activeSpaceId) return
    setGenerating(true)
    try {
      const res = await apiJSON<{
        mode_used: string
        pages_created: number
        pages_updated: number
        pages_skipped_human_lock: number
        mermaid_diagrams: number
        note: string
      }>(`/api/v1/wikis/${activeSpaceId}/generate`, {
        method: 'POST',
        body: JSON.stringify({ force: forceOverwrite, granularity }),
      })
      notify(res.note || `生成完成：新建 ${res.pages_created} 页 · 更新 ${res.pages_updated} 页`)
      await loadSpaces(activeSpaceId)
      await loadPages(activeSpaceId)
      await runLint(activeSpaceId)
    } catch (e: any) {
      notify(`生成失败：${e?.message || e}`)
    } finally {
      setGenerating(false)
    }
  }

  async function handleCreateManualPage() {
    if (!activeSpaceId || !newPageTitle.trim()) return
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
    const restored = await apiJSON<WikiPageItem>(
      `/api/v1/wikis/${activeSpaceId}/pages/${activePage.id}/restore`,
      { method: 'POST', body: JSON.stringify({ revision: rev }) },
    )
    await loadPages(activeSpaceId, restored.id)
    await loadRevisions(activeSpaceId, restored.id)
    notify(`已回滚至历史版本 v${rev}（生成新版本 v${restored.revision}）`)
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

  return (
    <div className="mx-auto max-w-[1480px] space-y-4 p-6">
      {toast && (
        <div className="fixed right-6 bottom-6 z-50 rounded-xl border border-[#0D9468]/30 bg-[#1D2129] px-4 py-2.5 text-xs text-white shadow-lg">
          {toast}
        </div>
      )}

      {/* Top Wiki Space Header & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0B7A56]">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[#1D2129]">团队文档中心</span>
              <span className="rounded-full border border-[#0D9468]/25 bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                知识库文档 + 项目代码文档
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <select
                id="wiki-space-select"
                name="wiki_space"
                aria-label="切换企业 Wiki 空间"
                value={activeSpaceId}
                onChange={(e) => setActiveSpaceId(e.target.value)}
                className="h-7 max-w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-xs font-medium text-[#1D2129]"
              >
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.source_type === 'code' ? '[代码仓 DeepWiki] ' : '[知识库 Wiki] '}
                    {s.name} ({s.page_count} 页)
                  </option>
                ))}
              </select>
              <button
                onClick={() => setShowCreateSpace((v) => !v)}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Plus className="h-3.5 w-3.5" />
                新建空间
              </button>
              {activeSpace && (
                <button
                  onClick={() => handleDeleteSpace(activeSpace.id)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-transparent px-2 text-xs text-[#86909C] hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  title="删除当前空间"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right Actions */}
        {activeSpace && (
          <div className="flex flex-wrap items-center gap-2">
            {activeSpace.source_type === 'code' && (
              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 text-xs font-medium text-violet-700 hover:bg-violet-100">
                <Upload className="h-3.5 w-3.5" />
                {activeSpace.code_object_key ? '更新代码仓 .zip' : '上传私有代码仓 .zip'}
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
            <select
              id="wiki-granularity-select"
              name="wiki_granularity"
              aria-label="Wiki 生成粒度"
              value={granularity}
              onChange={(e) => setGranularity(e.target.value)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2 text-xs"
              title="Wiki 生成粒度"
            >
              <option value="focused">精简版 (3页)</option>
              <option value="standard">标准版 (4-5页)</option>
              <option value="exhaustive">详尽版 (6+页)</option>
            </select>
            <label htmlFor="wiki-force-overwrite" className="inline-flex items-center gap-1 text-[11px] text-[#4E5969]">
              <input
                id="wiki-force-overwrite"
                name="wiki_force_overwrite"
                type="checkbox"
                checked={forceOverwrite}
                onChange={(e) => setForceOverwrite(e.target.checked)}
              />
              覆盖人工锁
            </label>
            <button
              onClick={handleGenerateWiki}
              disabled={generating}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
            >
              <Sparkles className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} />
              {generating ? '整理生成中...' : '一键生成 / 更新文档'}
            </button>
            <button
              onClick={handleSyncToKB}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
              title="将当前 Wiki 全部页面同步写入知识库 RAG"
            >
              <Database className="h-3.5 w-3.5" />
              同步回知识库
            </button>
            <button
              type="button"
              onClick={() => setCenterMode((m) => (m === 'graph' ? 'reader' : 'graph'))}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                centerMode === 'graph'
                  ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                  : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]'
              }`}
              title="可视化查看当前空间的全部双链关系、枢纽页、孤立页与待补齐断链"
            >
              <GitBranch className="h-3.5 w-3.5" />
              {centerMode === 'graph' ? '返回正文阅读' : '双链图谱'}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await downloadWithAuth(`/api/v1/wikis/${activeSpace.id}/export`, `corpdock-wiki-${activeSpace.id}.zip`)
                  notify('已开始下载 Wiki Markdown 归档 ZIP')
                } catch (e: any) {
                  notify('导出失败：' + (e?.message || e))
                }
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
              title="导出全部 Markdown ZIP 并自动归档到对象存储"
            >
              <Download className="h-3.5 w-3.5" />
              导出 ZIP
            </button>
          </div>
        )}
      </div>

      {/* Create Space Drawer */}
      {showCreateSpace && (
        <div className="space-y-3 rounded-2xl border border-[#0D9468]/30 bg-[#EEF7F3]/35 p-4">
          <div className="text-xs font-semibold text-[#1D2129]">新建双源企业 Wiki 空间</div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="wiki-source-type" className="mb-1 block text-[11px] font-medium text-[#4E5969]">生成数据源模式</label>
              <select
                id="wiki-source-type"
                name="wiki_source_type"
                value={newSpace.source_type}
                onChange={(e) => setNewSpace({ ...newSpace, source_type: e.target.value as any })}
                className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
              >
                <option value="kb">从公司知识库自动整理团队文档</option>
                <option value="code">私有代码仓 ZIP → DeepWiki (Semble 离线)</option>
              </select>
            </div>
            <div>
              <label htmlFor="wiki-space-name" className="mb-1 block text-[11px] font-medium text-[#4E5969]">空间名称</label>
              <input
                id="wiki-space-name"
                name="wiki_space_name"
                value={newSpace.name}
                onChange={(e) => setNewSpace({ ...newSpace, name: e.target.value })}
                placeholder={newSpace.source_type === 'code' ? '如：核心订单微服务 DeepWiki' : '如：销售制度与操作手册 Wiki'}
                className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
              />
            </div>
            {newSpace.source_type === 'kb' ? (
              <div>
                <label htmlFor="wiki-source-kb" className="mb-1 block text-[11px] font-medium text-[#4E5969]">绑定源知识库</label>
                <select
                  id="wiki-source-kb"
                  name="wiki_source_kb"
                  value={newSpace.kb_id}
                  onChange={(e) => setNewSpace({ ...newSpace, kb_id: e.target.value })}
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                >
                  {kbs.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="wiki-code-repo" className="mb-1 block text-[11px] font-medium text-[#4E5969]">代码仓库名</label>
                <input
                  id="wiki-code-repo"
                  name="wiki_code_repo"
                  value={newSpace.code_repo_name}
                  onChange={(e) => setNewSpace({ ...newSpace, code_repo_name: e.target.value })}
                  placeholder="如：corpdock-billing-service"
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                />
              </div>
            )}
            <div className="flex items-end gap-2">
              <button
                onClick={handleCreateSpace}
                className="h-8 flex-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                确认创建
              </button>
              <button
                onClick={() => setShowCreateSpace(false)}
                className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#4E5969]"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Space Progress Bar */}
      {activeSpace && activeSpace.progress_note && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] px-4 py-2 text-xs text-[#4E5969]">
          <div className="flex items-center gap-2">
            {activeSpace.source_type === 'code' ? (
              <FileCode2 className="h-3.5 w-3.5 text-violet-600" />
            ) : (
              <BookOpen className="h-3.5 w-3.5 text-[#0B7A56]" />
            )}
            <span>{activeSpace.progress_note}</span>
          </div>
          {lintReport && (
            <button
              onClick={() => setRightTab('lint')}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                lintReport.health_score >= 90
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              <CheckCircle2 className="h-3 w-3" />
              文档完整度 {lintReport.health_score}/100 · {lintReport.mermaid_diagrams} 张架构图
            </button>
          )}
        </div>
      )}

      {/* 3-Pane Wiki Workbench */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* LEFT PANE: Page Tree */}
        <div className="space-y-2.5 rounded-2xl border border-[#E5E7EB] bg-white p-3.5 lg:col-span-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#1D2129]">文档目录 ({pages.length})</span>
            <button
              onClick={() => setShowCreatePage((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#0B7A56] hover:bg-[#EEF7F3]"
            >
              <Plus className="h-3 w-3" />
              新建页
            </button>
          </div>

          {showCreatePage && (
            <div className="flex gap-1.5">
              <input
                id="wiki-new-page-title"
                name="wiki_new_page_title"
                aria-label="新建 Wiki 页面标题"
                value={newPageTitle}
                onChange={(e) => setNewPageTitle(e.target.value)}
                placeholder="输入页面标题..."
                className="h-7 flex-1 rounded-lg border border-[#E5E7EB] px-2 text-xs"
              />
              <button
                onClick={handleCreateManualPage}
                className="h-7 rounded-lg bg-[#0D9468] px-2.5 text-xs text-white"
              >
                添加
              </button>
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86909C]" />
            <input
              id="wiki-page-search"
              name="wiki_page_search"
              value={pageSearch}
              onChange={(e) => setPageSearch(e.target.value)}
              placeholder="筛选目录页..."
              className="h-7 w-full rounded-lg border border-[#EAECEF] bg-[#F7F8FA] pl-7 pr-2 text-xs text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="max-h-[560px] space-y-1 overflow-y-auto pr-1">
            {filteredPages.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#86909C]">
                {pages.length === 0
                  ? activeSpace?.source_type === 'code'
                    ? '请先上传代码仓 .zip 并点击「一键生成 Wiki」'
                    : '点击右上角「一键生成 Wiki」自动合成活文档'
                  : '未找到匹配的 Wiki 页面'}
              </div>
            ) : (
              filteredPages.map((p) => {
                const active = p.id === activePageId
                const badge = PAGE_TYPE_BADGE[p.page_type] || PAGE_TYPE_BADGE.concept
                const isChild = p.parent_slug !== '' && p.slug !== 'overview'
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      setActivePageId(p.id)
                      setEditing(false)
                    }}
                    className={`flex w-full items-start justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition ${
                      isChild ? 'pl-5' : ''
                    } ${
                      active
                        ? 'border-[#0D9468] bg-[#EEF7F3]/65 font-semibold text-[#0B7A56]'
                        : 'border-transparent text-[#1D2129] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <span className="truncate">{p.title}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-normal text-[#86909C]">
                        <span className={`rounded border px-1 py-0 text-[9px] ${badge.cls}`}>{badge.label}</span>
                        <span>v{p.revision}</span>
                        {p.mermaid_count > 0 && <span className="text-indigo-600">· {p.mermaid_count} 图</span>}
                        {p.is_human_edited && (
                          <span className="inline-flex items-center gap-0.5 text-amber-700" title="人工编辑保护锁">
                            <Lock className="h-2.5 w-2.5" />
                            人工锁
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* CENTER PANE: Rich Markdown + Mermaid.js Viewer / Inline Editor / Visual Backlink Graph */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 lg:col-span-6">
          {centerMode === 'graph' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] pb-2.5">
                <div>
                  <h2 className="text-sm font-bold text-[#1D2129]">双链知识图谱 · {activeSpace?.name}</h2>
                  <p className="text-[11px] text-[#86909C]">实时映射本空间全部 `[[双向链接]]`、枢纽页、孤立节点与断裂引用</p>
                </div>
                <button
                  type="button"
                  onClick={() => setCenterMode('reader')}
                  className="rounded-lg border border-[#EAECEF] px-2.5 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                >
                  切回正文
                </button>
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
            <div className="py-24 text-center text-xs text-[#86909C]">请在左侧选择一个 Wiki 页面阅读或编辑</div>
          ) : (
            <div className="space-y-4">
              {/* Page Meta Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F2F3F5] pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-[#1D2129]">{activePage.title}</h2>
                    <span className="rounded-full bg-[#F2F3F5] px-2 py-0.5 font-mono text-[10px] text-[#4E5969]">
                      v{activePage.revision} · {activePage.last_edit_source === 'human' ? '人工修订' : activePage.last_edit_source === 'chat' ? '对话沉淀' : 'AI 生成'}
                    </span>
                    {activePage.is_human_edited && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] text-amber-800">
                        <Lock className="h-2.5 w-2.5" />
                        人工编辑已锁定（重生成默认不覆盖）
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-[#86909C]">
                    最近更新：{activePage.last_editor} · {new Date(activePage.updated_at).toLocaleString()}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {editing ? (
                    <>
                      <button
                        onClick={handleSavePage}
                        disabled={savingPage}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingPage ? '保存中...' : '保存修订'}
                      </button>
                      <button
                        onClick={() => setEditing(false)}
                        className="h-8 rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#4E5969]"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      {onAskAboutPage && (
                        <button
                          type="button"
                          onClick={() =>
                            onAskAboutPage(
                              activePage.title,
                              `请结合团队文档《${activePage.title}》的内容，帮我用通俗易懂的要点解答实操注意事项：`,
                            )
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#0D9468]/35 bg-[#EEF7F3] px-3 text-xs font-medium text-[#0B7A56] hover:bg-[#DCF1E8]"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          基于本页提问
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const win = window.open('', '_blank', 'width=900,height=720')
                          if (!win) return
                          const esc = (s: string) =>
                            s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                          win.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><title>${esc(activePage.title)} - 企坞团队文档</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;max-width:780px;margin:32px auto;padding:0 24px;color:#1D2129;line-height:1.75}h1{font-size:22px;border-bottom:2px solid #0D9468;padding-bottom:8px}pre{white-space:pre-wrap;font-family:inherit;font-size:13px;background:#F8F9FA;padding:16px;border-radius:10px;border:1px solid #EAECEF}.meta{font-size:12px;color:#86909C;margin-bottom:18px}@media print{body{margin:12mm auto}}</style></head><body><h1>${esc(activePage.title)}</h1><div class="meta">企坞 CorpDock 团队文档 · v${activePage.revision} · 最近更新：${esc(activePage.last_editor)} · 导出时间：${new Date().toLocaleString()}</div><pre>${esc(activePage.content_md || '')}</pre><script>setTimeout(()=>window.print(),250)</script></body></html>`)
                          win.document.close()
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                        title="打印或另存为 PDF 文档"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        打印/PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const esc = (s: string) =>
                            s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                          const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${esc(activePage.title)} - 企坞离线员工手册</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;max-width:820px;margin:32px auto;padding:0 24px;color:#18181B;line-height:1.8;background:#FAFAFA}.card{background:#FFF;border:1px solid #E5E7EB;border-radius:16px;padding:32px 36px;box-shadow:0 2px 12px rgba(0,0,0,.03)}h1{font-size:24px;margin:0 0 8px;color:#18181B;border-bottom:2px solid #0D9468;padding-bottom:10px}.meta{font-size:12px;color:#71717A;margin-bottom:20px}pre{white-space:pre-wrap;font-family:inherit;font-size:14px;background:#F8F9FA;padding:18px 20px;border-radius:10px;border:1px solid #EAECEF}.foot{margin-top:24px;text-align:center;font-size:11.5px;color:#A1A1AA}</style></head><body><div class="card"><h1>${esc(activePage.title)}</h1><div class="meta">企坞 CorpDock 离线团队文档 · 版本 v${activePage.revision} · 维护人：${esc(activePage.last_editor)} · 导出时间：${new Date().toLocaleString()}</div><pre>${esc(activePage.content_md || '')}</pre></div><div class="foot">由企坞（CorpDock）企业级 AI 办公工作台导出，可离线阅读与传阅</div></body></html>`
                          const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
                          const url = URL.createObjectURL(blob)
                          const a = document.createElement('a')
                          a.href = url
                          a.download = `${(activePage.slug || activePage.title || 'wiki-handbook').replace(/[^\w\u4e00-\u9fa5-]+/g, '-')}.html`
                          a.click()
                          URL.revokeObjectURL(url)
                          notify(`已导出离线员工手册 HTML：《${activePage.title}》`)
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                        title="导出单文件离线 HTML 手册，无需登录即可直接打开或发群传阅"
                      >
                        <Download className="h-3.5 w-3.5" />
                        离线 HTML
                      </button>
                      <button
                        type="button"
                        onClick={startEdit}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        在线编辑
                      </button>
                    </>
                  )}
                </div>
              </div>

              {editing ? (
                <div className="space-y-3">
                  <input
                    id="wiki-edit-page-title"
                    name="wiki_edit_page_title"
                    aria-label="编辑 Wiki 页面标题"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-sm font-semibold focus:border-[#0D9468] focus:outline-none"
                    placeholder="页面标题"
                  />
                  {/* Markdown Quick-Formatting Toolbar + [[Bi-directional Link]] Picker + Split Preview Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#EAECEF] bg-[#F7F8FA] px-2.5 py-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => insertMarkdown('\n## ', '\n', '二级章节标题')}
                        title="插入二级标题"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[#4E5969] hover:bg-white hover:text-[#0B7A56]"
                      >
                        <Heading2 className="h-3.5 w-3.5" />
                        标题
                      </button>
                      <button
                        type="button"
                        onClick={() => insertMarkdown('**', '**', '重点内容')}
                        title="加粗文本"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[#4E5969] hover:bg-white hover:text-[#0B7A56]"
                      >
                        <Bold className="h-3.5 w-3.5" />
                        粗体
                      </button>
                      <button
                        type="button"
                        onClick={() => insertMarkdown('\n```bash\n', '\n```\n', '# 示例命令')}
                        title="插入代码块"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[#4E5969] hover:bg-white hover:text-[#0B7A56]"
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        代码块
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          insertMarkdown(
                            '\n| 项目 | 责任人 | 说明 |\n| --- | --- | --- |\n| ',
                            ' | 负责人 | 补充说明 |\n',
                            '示例条目',
                          )
                        }
                        title="插入标准 3 列表格"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[#4E5969] hover:bg-white hover:text-[#0B7A56]"
                      >
                        <Table2 className="h-3.5 w-3.5" />
                        表格
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          insertMarkdown(
                            '\n```mermaid\nflowchart LR\n  A["发起申请"] --> B["部门审核"] --> C["归档执行"]\n```\n',
                          )
                        }
                        title="插入 Mermaid 流程图模板"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[#4E5969] hover:bg-white hover:text-[#0B7A56]"
                      >
                        <GitBranch className="h-3.5 w-3.5" />
                        Mermaid
                      </button>
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setShowLinkPicker((v) => !v)}
                          title="插入指向其他 Wiki 页面的 [[双链]]"
                          className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium ${
                            showLinkPicker
                              ? 'bg-[#EEF7F3] text-[#0B7A56]'
                              : 'text-[#4E5969] hover:bg-white hover:text-[#0B7A56]'
                          }`}
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          插入双链
                        </button>
                        {showLinkPicker && (
                          <div className="absolute left-0 top-8 z-30 max-h-56 w-56 overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white p-1.5 shadow-lg">
                            <div className="px-2 py-1 text-[10px] font-semibold text-[#86909C]">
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
                                  className="block w-full truncate rounded-lg px-2 py-1.5 text-left text-xs text-[#1D2129] hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                                >
                                  [[{p.title}]]
                                </button>
                              ))}
                            {pages.filter((p) => p.id !== activePage.id).length === 0 && (
                              <div className="px-2 py-2 text-[11px] text-[#86909C]">暂无其他页面</div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSplitPreview((v) => !v)}
                      className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition ${
                        splitPreview
                          ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                          : 'border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#0D9468]'
                      }`}
                    >
                      <Columns2 className="h-3.5 w-3.5" />
                      {splitPreview ? '分屏预览中' : '开启分屏预览'}
                    </button>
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
                      className="w-full rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 font-mono text-xs leading-relaxed text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                    />
                    {splitPreview && (
                      <div className="max-h-[468px] overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white p-4">
                        <div className="mb-2 border-b border-[#F2F3F5] pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#86909C]">
                          实时渲染预览
                        </div>
                        <article className="max-w-none text-xs text-[#1D2129] [&_blockquote]:my-2 [&_blockquote]:border-l-4 [&_blockquote]:border-[#0D9468] [&_blockquote]:bg-[#EEF7F3]/45 [&_blockquote]:px-3 [&_blockquote]:py-1.5 [&_code]:rounded [&_code]:bg-[#F2F3F5] [&_code]:px-1 [&_code]:font-mono [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_p]:my-1.5 [&_p]:leading-6 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[#1D2129] [&_pre]:p-3 [&_pre]:text-[11px] [&_pre]:text-slate-100 [&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[#E5E7EB] [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-[#E5E7EB] [&_th]:bg-[#F7F8FA] [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-4">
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
                            {preprocessWikiLinks(editMD || '*空白文档*')}
                          </ReactMarkdown>
                        </article>
                      </div>
                    )}
                  </div>
                  <div className="text-[11px] text-[#86909C]">
                    提示：按 <kbd className="rounded border border-[#E5E7EB] bg-[#F7F8FA] px-1 font-mono text-[10px]">⌘S</kbd> 快速保存修订；支持标准 Markdown、<code>[[页面标题]]</code> 双向链接与 <code>```mermaid</code> 架构图代码块。
                  </div>
                </div>
              ) : (
                <article className="max-w-none text-sm text-[#1D2129] [&_blockquote]:my-3 [&_blockquote]:rounded-r-lg [&_blockquote]:border-l-4 [&_blockquote]:border-[#0D9468] [&_blockquote]:bg-[#EEF7F3]/45 [&_blockquote]:px-3.5 [&_blockquote]:py-2 [&_code]:rounded [&_code]:bg-[#F2F3F5] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_h1]:mb-3 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mt-5 [&_h2]:mb-2.5 [&_h2]:border-b [&_h2]:border-[#F2F3F5] [&_h2]:pb-1.5 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-sm [&_h3]:font-semibold [&_li]:my-1 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_p]:leading-7 [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-[#1D2129] [&_pre]:p-3.5 [&_pre]:text-xs [&_pre]:text-slate-100 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-slate-100 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[#E5E7EB] [&_td]:px-2.5 [&_td]:py-1.5 [&_td]:text-xs [&_th]:border [&_th]:border-[#E5E7EB] [&_th]:bg-[#F7F8FA] [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5">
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
                      a({ href, children, ...props }) {
                        if (href && href.startsWith('wiki://')) {
                          const target = decodeURIComponent(href.slice('wiki://'.length))
                          return (
                            <button
                              type="button"
                              onClick={() => jumpToWikiTarget(target)}
                              className="mx-0.5 inline-flex items-center gap-0.5 rounded bg-[#EEF7F3] px-1.5 py-0.5 text-xs font-medium text-[#0B7A56] hover:bg-[#0D9468] hover:text-white"
                            >
                              <Link2 className="h-3 w-3" />
                              {children}
                            </button>
                          )
                        }
                        return (
                          <a href={href} target="_blank" rel="noreferrer" {...props}>
                            {children}
                          </a>
                        )
                      },
                    }}
                  >
                    {preprocessWikiLinks(activePage.content_md)}
                  </ReactMarkdown>
                </article>
              )}
            </div>
          )}
        </div>

        {/* RIGHT PANE: Backlinks & Citations | Revision History | Wiki Lint */}
        <div className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-4 lg:col-span-3">
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F7F8FA] p-1 text-[11px]">
            <button
              onClick={() => setRightTab('links')}
              className={`rounded-md py-1 font-medium ${
                rightTab === 'links' ? 'bg-white text-[#0B7A56] shadow-2xs' : 'text-[#4E5969]'
              }`}
            >
              反链与溯源
            </button>
            <button
              onClick={() => setRightTab('revisions')}
              className={`rounded-md py-1 font-medium ${
                rightTab === 'revisions' ? 'bg-white text-[#0B7A56] shadow-2xs' : 'text-[#4E5969]'
              }`}
            >
              历史 ({revisions.length})
            </button>
            <button
              onClick={() => {
                setRightTab('lint')
                if (activeSpaceId) runLint(activeSpaceId)
              }}
              className={`rounded-md py-1 font-medium ${
                rightTab === 'lint' ? 'bg-white text-[#0B7A56] shadow-2xs' : 'text-[#4E5969]'
              }`}
            >
              质量体检
            </button>
          </div>

          {rightTab === 'links' && activePage && (
            <div className="space-y-4 text-xs">
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#1D2129]">
                  <Link2 className="h-3.5 w-3.5 text-[#0B7A56]" />
                  谁引用了本页 ({activePage.backlinks?.length || 0})
                </div>
                {activePage.backlinks && activePage.backlinks.length > 0 ? (
                  <div className="space-y-1">
                    {activePage.backlinks.map((bl) => (
                      <button
                        key={bl.page_id}
                        onClick={() => setActivePageId(bl.page_id)}
                        className="flex w-full items-center justify-between rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] px-2.5 py-1.5 text-left hover:border-[#0D9468] hover:text-[#0B7A56]"
                      >
                        <span className="truncate font-medium">{bl.title}</span>
                        <span className="text-[10px] text-[#86909C]">{bl.page_type}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#86909C]">暂无其他页面指向本页</div>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#1D2129]">
                  <Code2 className="h-3.5 w-3.5 text-emerald-600" />
                  本页引用了 ({activePage.outbound_links?.length || 0})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(activePage.outbound_links || []).map((t) => (
                    <button
                      key={t}
                      onClick={() => jumpToWikiTarget(t)}
                      className="rounded-md bg-[#EEF7F3] px-2 py-0.5 text-[11px] text-[#0B7A56] hover:bg-[#0D9468] hover:text-white"
                    >
                      [[{t}]]
                    </button>
                  ))}
                  {(!activePage.outbound_links || activePage.outbound_links.length === 0) && (
                    <span className="text-[11px] text-[#86909C]">无双向出链</span>
                  )}
                </div>
              </div>

              <div>
                <div className="mb-1.5 font-semibold text-[#1D2129]">
                  源文档 / 源码溯源 ({activePage.source_refs?.length || 0})
                </div>
                <div className="space-y-1.5">
                  {(activePage.source_refs || []).map((ref, idx) => (
                    <div key={idx} className="rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] p-2">
                      <div className="flex items-center justify-between gap-1 font-medium text-[#1D2129]">
                        <span className="truncate">
                          [{idx + 1}] {ref.filename}
                        </span>
                        {ref.line && <span className="font-mono text-[10px] text-violet-600">{ref.line}</span>}
                      </div>
                      {ref.excerpt && <div className="mt-1 text-[10px] text-[#86909C]">{ref.excerpt}</div>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {rightTab === 'revisions' && (
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#1D2129]">
                <History className="h-3.5 w-3.5 text-[#0B7A56]" />
                历史版本记录
              </div>
              {revisions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#E5E7EB] p-4 text-center text-[11px] text-[#86909C]">
                  当前处于初始版本 v{activePage?.revision || 1}；编辑保存或重新生成后将自动保留完整快照。
                </div>
              ) : (
                revisions.map((rv) => (
                  <div key={rv.id} className="rounded-lg border border-[#F2F3F5] bg-[#F7F8FA] p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[#1D2129]">v{rv.revision}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-[#4E5969]">{rv.edit_source}</span>
                    </div>
                    <div className="mt-1 text-[10px] text-[#86909C]">
                      {rv.editor} · {new Date(rv.created_at).toLocaleString()}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDiffRevision(rv)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-[#F6FBF9] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                      >
                        <GitCompare className="h-2.5 w-2.5" />
                        对比差异
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRestoreRevision(rv.revision)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        回滚到此版本
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {rightTab === 'lint' && lintReport && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3">
                <div>
                  <div className="text-[11px] text-[#86909C]">空间健康评分</div>
                  <div className="text-xl font-bold text-[#1D2129]">{lintReport.health_score} / 100</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      activeSpaceId &&
                      downloadWithAuth(
                        `/api/v1/wikis/${activeSpaceId}/lint?format=csv`,
                        `corpdock-wiki-lint-${activeSpaceId}.csv`,
                      )
                        .then(() => notify('已导出团队文档质量体检清单 CSV'))
                        .catch((e) => notify('导出失败：' + (e?.message || '')))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                    title="导出质量体检问题清单 CSV"
                  >
                    <Download className="h-3 w-3" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => activeSpaceId && runLint(activeSpaceId)}
                    className="rounded-lg border border-[#E5E7EB] bg-white p-1.5 text-[#4E5969] hover:text-[#0B7A56]"
                    title="重新体检"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-[#F7F8FA] p-2">
                  断链数：<strong className="text-rose-600">{lintReport.broken_links}</strong>
                </div>
                <div className="rounded-lg bg-[#F7F8FA] p-2">
                  孤立页：<strong className="text-amber-700">{lintReport.orphan_pages}</strong>
                </div>
                <div className="rounded-lg bg-[#F7F8FA] p-2">
                  双向链：<strong>{lintReport.total_links}</strong>
                </div>
                <div className="rounded-lg bg-[#F7F8FA] p-2">
                  Mermaid：<strong>{lintReport.mermaid_diagrams}</strong>
                </div>
              </div>
              <div className="max-h-[340px] space-y-1.5 overflow-y-auto">
                {lintReport.issues.length === 0 ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-700">
                    所有页面链接完整、无孤立节点、架构图齐全！
                  </div>
                ) : (
                  lintReport.issues.map((iss, idx) => (
                    <div
                      key={idx}
                      className={`flex items-start gap-2 rounded-lg border p-2 text-[11px] ${
                        iss.severity === 'error'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : iss.severity === 'warning'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {iss.severity === 'error' ? (
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{iss.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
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
