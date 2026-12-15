import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { describeParserChannel, humanizeRerankMode, pickExpectedEngineLabel } from '../lib/parserLabel'
import { paginateItems } from '../lib/pagination'
import { ActionMenu, OrgPickerField, Pagination, SearchableSelect } from './ui'
import ArtifactFileIcon from './ArtifactFileIcon'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FileUp,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Layers,
  LayoutGrid,
  List,
  Lock,
  Network,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Settings2,
  Sliders,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import {
  DepartmentItem,
  KBChunkItem,
  KBDocItem,
  KBItem,
  ModelItem,
  RAGPluginsConfig,
  RankedHitItem,
  apiHeaders,
  apiJSON,
  downloadWithAuth,
} from '../lib/api'
const DocumentPreviewDrawer = lazy(() => import('./DocumentPreviewDrawer'))
const KBFAQWorkbench = lazy(() => import('./KBFAQWorkbench'))
const KBGapRadarDrawer = lazy(() => import('./KBGapRadarDrawer'))
const KBGraphPanel = lazy(() => import('./KBGraphPanel'))
const KBHealthModal = lazy(() => import('./KBHealthModal'))
const KBImageGalleryPanel = lazy(() => import('./KBImageGalleryPanel'))
const KnowledgeBaseWizardModal = lazy(() => import('./KnowledgeBaseWizardModal'))
const WikiPage = lazy(() => import('./WikiPage'))

function KBPanelLoader() {
  return (
    <div className="flex min-h-[200px] items-center justify-center p-6 text-xs text-[#86909C]">
      <span className="inline-flex items-center gap-2 rounded-full border border-[#EAECEF] bg-white px-4 py-2 shadow-2xs">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#0D9468]" />
        正在按需加载知识库模块...
      </span>
    </div>
  )
}

interface Props {
  models: ModelItem[]
  departments: DepartmentItem[]
  currentUserRole?: string
  initialKbId?: string
  onConsumedInitial?: () => void
  onReloadGlobal?: () => void
}

const SAMPLE_CHUNK_MD = `# 2026 差旅与采购报销规范

## 1. 一线城市住宿标准
北京、上海、广州、深圳住宿标准上限为 550 元/晚，需提供正规增值税专用或普通发票。如遇展会旺季超出上限，须提前在飞书提交特批申请。

## 2. 交通与餐补规则
高铁限二等座，飞机限经济舱；出差餐补统一按 100 元/天随报销单发放，无需餐费发票。

## 3. 分层审批权限
单笔 2000 元以下由直属部门主管审批；2000 元及以上须财务主管复核并提交总经理审批。`

export default function KnowledgePage({ models, departments, currentUserRole, initialKbId, onConsumedInitial, onReloadGlobal }: Props) {
  const [kbs, setKbs] = useState<KBItem[]>([])
  const [kbPage, setKbPage] = useState(1)
  const [kbPageSize, setKbPageSize] = useState(12)
  const [docPage, setDocPage] = useState(1)
  const [docPageSize, setDocPageSize] = useState(15)
  const [selectedKbId, setSelectedKbId] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<'docs' | 'wiki' | 'graph' | 'images' | 'faq' | 'search' | 'settings' | 'plugins'>('docs')
  const [kbSwitcherOpen, setKbSwitcherOpen] = useState(false)
  const [kbInfoOpen, setKbInfoOpen] = useState(false)
  const [addDocMenuOpen, setAddDocMenuOpen] = useState(false)
  const [docViewMode, setDocViewMode] = useState<'list' | 'grid'>('list')
  const [toast, setToast] = useState('')
  const [reindexing, setReindexing] = useState(false)
  const [gapDrawerOpen, setGapDrawerOpen] = useState(false)
  const [permMatrixOpen, setPermMatrixOpen] = useState(false)

  useEffect(() => {
    if (!permMatrixOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setPermMatrixOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [permMatrixOpen])
  const [permMatrixLoading, setPermMatrixLoading] = useState(false)
  const [permMatrixData, setPermMatrixData] = useState<{
    departments: Array<{ id: string; name: string }>
    knowledge_bases: Array<{
      id: string
      name: string
      kb_type: string
      doc_count: number
      chunk_count: number
      is_company_wide: boolean
      dept_access: Record<string, boolean>
    }>
    company_wide_count: number
    isolated_count: number
  } | null>(null)

  async function openPermissionMatrix() {
    setPermMatrixOpen(true)
    setPermMatrixLoading(true)
    try {
      const res = await apiJSON<any>('/api/v1/knowledge-bases/permission-matrix')
      setPermMatrixData(res)
    } catch (e: any) {
      notify('加载权限矩阵失败：' + (e?.message || '仅管理员可查看'))
    } finally {
      setPermMatrixLoading(false)
    }
  }
  const [healthModalOpen, setHealthModalOpen] = useState(false)
  const [gapCount, setGapCount] = useState(0)
  const isAdmin = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'

  useEffect(() => {
    if (initialKbId && kbs.some((k) => k.id === initialKbId)) {
      setSelectedKbId(initialKbId)
      onConsumedInitial?.()
    }
  }, [initialKbId, kbs])

  useEffect(() => {
    if (!isAdmin) return
    apiJSON<{ total: number }>('/api/v1/knowledge-bases/gaps')
      .then((res) => setGapCount(res.total || 0))
      .catch(() => {})
  }, [isAdmin])

  // Global plugins view shortcut
  const [showGlobalPlugins, setShowGlobalPlugins] = useState(false)

  // Clean KB list filtering, sorting & local favorites
  const [kbScopeTab, setKbScopeTab] = useState<'all' | 'fav' | 'company' | 'dept'>('all')
  const [kbSortBy, setKbSortBy] = useState<'recent' | 'docs' | 'name'>('recent')
  const [kbKeyword, setKbKeyword] = useState('')
  const [favKbIds, setFavKbIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('corpdock_fav_kbs_v1')
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })

  function toggleFavKB(id: string) {
    setFavKbIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      try {
        localStorage.setItem('corpdock_fav_kbs_v1', JSON.stringify(next))
      } catch {}
      return next
    })
  }

  // v2.0 10-Tab Create / Edit KB Wizard Modal (Screenshot 3 Parity)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardMode, setWizardMode] = useState<'create' | 'edit'>('create')
  const [wizardKB, setWizardKB] = useState<KBItem | null>(null)

  // Detail: Documents, Batch Upload Queue, Drag-Drop, Filters & Batch Ops
  const [docs, setDocs] = useState<KBDocItem[]>([])
  const [uploadingFile, setUploadingFile] = useState(false)
  const [dragOverDocs, setDragOverDocs] = useState(false)
  const [docSearch, setDocSearch] = useState('')
  const [docTypeFilter, setDocTypeFilter] = useState<'all' | 'document' | 'faq'>('all')
  const [docTagFilter, setDocTagFilter] = useState('')
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([])
  const [reparsingDocId, setReparsingDocId] = useState<string | null>(null)
  const [showBatchTagModal, setShowBatchTagModal] = useState(false)
  const [batchTagInput, setBatchTagInput] = useState('')
  const [batchTagMode, setBatchTagMode] = useState<'append' | 'replace'>('append')
  const [showMoveDocsModal, setShowMoveDocsModal] = useState(false)
  const [moveTargetKBId, setMoveTargetKBId] = useState('')
  const [moveMode, setMoveMode] = useState<'move' | 'copy'>('move')
  const [batchBusy, setBatchBusy] = useState(false)
  const [reviewRadar, setReviewRadar] = useState<{
    overdue_count: number
    due_soon_count: number
    unassigned_count: number
    items: Array<{
      doc_id: string
      kb_id: string
      kb_name: string
      filename: string
      owner_name: string
      review_due_at: string
      days_left: number
      status: 'overdue' | 'due_soon'
    }>
  } | null>(null)

  const loadReviewRadar = () => {
    apiJSON<{
      overdue_count: number
      due_soon_count: number
      unassigned_count: number
      items: Array<{
        doc_id: string
        kb_id: string
        kb_name: string
        filename: string
        owner_name: string
        review_due_at: string
        days_left: number
        status: 'overdue' | 'due_soon'
      }>
    }>('/api/v1/knowledge-bases/review-radar')
      .then((res) => setReviewRadar(res))
      .catch(() => {})
  }

  useEffect(() => {
    loadReviewRadar()
  }, [])

  async function batchMarkSelectedDocsReviewed(days = 180) {
    if (!selectedKB || selectedDocIds.length === 0) return
    setBatchBusy(true)
    try {
      const res = await apiJSON<{ updated_count: number }>(
        `/api/v1/knowledge-bases/${selectedKB.id}/documents/batch-review`,
        {
          method: 'POST',
          body: JSON.stringify({ doc_ids: selectedDocIds, review_cycle_days: days }),
        },
      )
      notify(`已批量复核 ${res.updated_count} 篇制度文档，复核有效期延长 ${days} 天`)
      setSelectedDocIds([])
      loadDocs(selectedKB.id)
      loadReviewRadar()
    } catch (err: any) {
      notify('批量复核失败：' + (err?.message || '未知错误'))
    } finally {
      setBatchBusy(false)
    }
  }

  async function quickRenewRadarDoc(kbId: string, docId: string, filename: string) {
    try {
      await apiJSON(`/api/v1/knowledge-bases/${kbId}/documents/batch-review`, {
        method: 'POST',
        body: JSON.stringify({ doc_ids: [docId], review_cycle_days: 180 }),
      })
      notify(`已将《${filename}》标记为已复核（+180天）`)
      loadReviewRadar()
      if (selectedKB?.id === kbId) loadDocs(kbId)
    } catch (err: any) {
      notify('复核更新失败：' + (err?.message || '未知错误'))
    }
  }
  const [uploadQueue, setUploadQueue] = useState<
    Array<{ name: string; status: 'pending' | 'uploading' | 'done' | 'error'; detail?: string; fallback?: boolean; fallbackReason?: string }>
  >([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const zipImportInputRef = useRef<HTMLInputElement>(null)
  const [importingZip, setImportingZip] = useState(false)
  const [showPasteDoc, setShowPasteDoc] = useState(false)
  const [docFilename, setDocFilename] = useState('')
  const [docContent, setDocContent] = useState('')

  // FAQ import modal
  const [showFAQModal, setShowFAQModal] = useState(false)
  const [faqFilename, setFaqFilename] = useState('企业FAQ导入.csv')
  const [faqRawText, setFaqRawText] = useState(
    'Q: 年假怎么申请，有多少天？\nA: 入职满 1 年享 5 天带薪年假，需提前 3 天在飞书/钉钉发起请假审批。\n\nQ: 采购办公设备找谁？\nA: 5000 元以下联系行政部采购，5000 元及以上需提交 IT+财务双审批。',
  )

  // v0.8 URL import + Document Tags + One-Click Re-Chunk modal
  const [showURLModal, setShowURLModal] = useState(false)
  const [importURL, setImportURL] = useState('')
  const [importURLTags, setImportURLTags] = useState('')
  const [importingURL, setImportingURL] = useState(false)

  const [rechunkDoc, setRechunkDoc] = useState<KBDocItem | null>(null)
  const [rechunkSize, setRechunkSize] = useState(600)
  const [rechunkOverlap, setRechunkOverlap] = useState(100)
  const [rechunkSep, setRechunkSep] = useState('')
  const [rechunking, setRechunking] = useState(false)

  const [tagEditDoc, setTagEditDoc] = useState<KBDocItem | null>(null)
  const [tagInput, setTagInput] = useState('')

  // Retrieval v0.8 controls
  const [testTags, setTestTags] = useState('')
  const [testNeighborWindow, setTestNeighborWindow] = useState(true)

  // Chunk Inspector Modal & Document Preview Drawer
  const [inspectDoc, setInspectDoc] = useState<KBDocItem | null>(null)
  const [previewDoc, setPreviewDoc] = useState<KBDocItem | null>(null)
  const [chunks, setChunks] = useState<KBChunkItem[]>([])
  const [editingChunkId, setEditingChunkId] = useState<string | null>(null)
  const [editingChunkText, setEditingChunkText] = useState('')
  const [chunkSearch, setChunkSearch] = useState('')
  const [chunkStatusFilter, setChunkStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all')
  const [chunkTypeFilter, setChunkTypeFilter] = useState<string>('all')

  // Detail: Retrieval Playground
  const [query, setQuery] = useState('北京出差住宿上限和开票税号是多少？')
  const [testDept, setTestDept] = useState('dept-root')
  const [testMode, setTestMode] = useState<'hybrid' | 'vector' | 'keyword'>('hybrid')
  const [testTopK, setTestTopK] = useState(5)
  const [testVecW, setTestVecW] = useState(0.65)
  const [testThreshold, setTestThreshold] = useState(0.18)
  const [testMMR, setTestMMR] = useState(true)
  const [testMMRLambda, setTestMMRLambda] = useState(0.7)
  const [testRerankMode, setTestRerankMode] = useState<'auto' | 'remote' | 'llm' | 'local' | 'off'>('auto')
  const [testHyDE, setTestHyDE] = useState(false)
  const [testScopeOnlyCurrent, setTestScopeOnlyCurrent] = useState(false)
  const [searchResult, setSearchResult] = useState<{
    items: RankedHitItem[]
    engine_used: string
    rerank_driver?: string
    hyde_used?: boolean
    latency_ms: number
  } | null>(null)
  const [searching, setSearching] = useState(false)
  const [diagCopied, setDiagCopied] = useState(false)

  // Detail: Settings form + Live Chunk Debugger
  const [cfgForm, setCfgForm] = useState<Partial<KBItem>>({})
  const [previewSample, setPreviewSample] = useState(SAMPLE_CHUNK_MD)
  const [previewChunks, setPreviewChunks] = useState<
    Array<{ chunk_index: number; heading_path: string; content: string; char_count: number }>
  >([])
  const [previewHeadings, setPreviewHeadings] = useState<string[]>([])

  // Global RAG Plugins (Rerank + RAGFlow)
  const [plugins, setPlugins] = useState<RAGPluginsConfig>({
    rerank_enabled: false,
    rerank_base_url: 'https://api.siliconflow.cn/v1/rerank',
    rerank_model: 'BAAI/bge-reranker-v2-m3',
    rerank_has_key: false,
    rerank_masked_key: '',
    ragflow_enabled: false,
    ragflow_base_url: 'http://127.0.0.1:9380',
    ragflow_has_key: false,
    ragflow_masked_key: '',
    ragflow_default_dataset_id: '',
  })
  const [rerankKeyInput, setRerankKeyInput] = useState('')
  const [ragflowKeyInput, setRagflowKeyInput] = useState('')
  const [rerankTestMsg, setRerankTestMsg] = useState('')
  const [ragflowTestMsg, setRagflowTestMsg] = useState('')
  const [ragflowDatasets, setRagflowDatasets] = useState<Array<{ id: string; name: string; document_count: number }>>(
    [],
  )

  const selectedKB = kbs.find((k) => k.id === selectedKbId) || null
  const deptLabel = (id: string) => departments.find((d) => d.id === id)?.name || id

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3200)
  }

  async function refreshKBs() {
    const res = await apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases')
    setKbs(res.items || [])
  }

  async function loadPlugins() {
    try {
      const cfg = await apiJSON<RAGPluginsConfig>('/api/v1/rag/plugins')
      setPlugins(cfg)
    } catch {
      // ignore
    }
  }

  async function loadDocs(kbId: string) {
    const res = await apiJSON<{ items: KBDocItem[] }>(`/api/v1/knowledge-bases/${kbId}/documents`)
    const list = res.items || []
    setDocs(list)
    setSelectedDocIds((prev) => prev.filter((id) => list.some((d) => d.id === id)))
  }

  useEffect(() => {
    refreshKBs().catch(() => {})
    loadPlugins().catch(() => {})
  }, [])

  useEffect(() => {
    if (selectedKB) {
      setCfgForm({ ...selectedKB })
      loadDocs(selectedKB.id).catch(() => {})
      setTestMode((selectedKB.retrieval_mode as any) || 'hybrid')
      setTestVecW(selectedKB.vector_weight ?? 0.65)
      setTestThreshold(selectedKB.similarity_threshold ?? 0.18)
      setTestMMR(selectedKB.mmr_enabled ?? true)
      setTestMMRLambda(selectedKB.mmr_lambda ?? 0.7)
      setTestRerankMode((selectedKB.advanced_config?.rerank_mode as any) || (selectedKB.rerank_enabled ? 'auto' : 'local'))
      setTestHyDE(!!selectedKB.advanced_config?.enable_hyde)
    }
  }, [selectedKbId, kbs.length])

  function openCreateWizard() {
    setWizardMode('create')
    setWizardKB(null)
    setWizardOpen(true)
  }

  function openEditWizard(kb: KBItem) {
    setWizardMode('edit')
    setWizardKB(kb)
    setWizardOpen(true)
  }

  async function saveKBSettings() {
    if (!selectedKB) return
    await apiJSON(`/api/v1/knowledge-bases/${selectedKB.id}`, {
      method: 'PUT',
      body: JSON.stringify(cfgForm),
    })
    notify('知识库切片、检索与权限配置已保存')
    refreshKBs()
    onReloadGlobal?.()
  }

  async function deleteKB(id: string) {
    await apiJSON(`/api/v1/knowledge-bases/${id}`, { method: 'DELETE' })
    setSelectedKbId(null)
    notify('知识库已删除')
    refreshKBs()
    onReloadGlobal?.()
  }

  async function uploadFiles(files: FileList | File[]) {
    if (!selectedKB) return
    const list = Array.from(files)
    if (list.length === 0) return
    setUploadingFile(true)
    setUploadQueue(list.map((f) => ({ name: f.name, status: 'pending' })))
    let successCount = 0
    try {
      for (let idx = 0; idx < list.length; idx++) {
        const file = list[idx]
        const expectedChannel = pickExpectedEngineLabel(file.name, selectedKB.parser_engine_rules)
        setUploadQueue((prev) =>
          prev.map((it, i) =>
            i === idx ? { ...it, status: 'uploading', detail: `解析中（渠道：${expectedChannel}）...` } : it,
          ),
        )
        try {
          const fd = new FormData()
          fd.append('file', file)
          const res = await fetch(`/api/v1/knowledge-bases/${selectedKB.id}/upload`, {
            method: 'POST',
            headers: apiHeaders(),
            body: fd,
          })
          const data = await res.json()
          if (!res.ok) {
            setUploadQueue((prev) =>
              prev.map((it, i) =>
                i === idx ? { ...it, status: 'error', detail: data.error || res.statusText } : it,
              ),
            )
          } else {
            successCount++
            const chunkCnt = data.chunk_count ?? data.chunks ?? 0
            const imgCnt = data.images_count ?? data.images ?? 0
            const ch = describeParserChannel(data.parser_used || data.parser, data.parser_trace)
            const durMs = data.parser_trace?.duration_ms
            const durText = durMs && durMs > 0 ? (durMs >= 1000 ? ` · ${(durMs / 1000).toFixed(1)}s` : ` · ${durMs}ms`) : ''
            const detail = ch.isFallback
              ? `${ch.requestedLabel || '原渠道'}失败，${ch.label} · ${chunkCnt} 切片${imgCnt ? ` · ${imgCnt} 图` : ''}${durText}`
              : `${ch.label} · ${chunkCnt} 切片${imgCnt ? ` · ${imgCnt} 图` : ''}${durText}`
            setUploadQueue((prev) =>
              prev.map((it, i) =>
                i === idx
                  ? { ...it, status: 'done', detail, fallback: ch.isFallback, fallbackReason: ch.fallbackReason }
                  : it,
              ),
            )
          }
        } catch (err: any) {
          setUploadQueue((prev) =>
            prev.map((it, i) => (i === idx ? { ...it, status: 'error', detail: err?.message || '网络异常' } : it)),
          )
        }
      }
      if (successCount > 0) {
        notify(`批量解析入库完成：成功 ${successCount}/${list.length} 份文件`)
        loadDocs(selectedKB.id)
        refreshKBs()
        onReloadGlobal?.()
      } else {
        notify('文件解析失败，请查看队列中的错误提示')
      }
    } finally {
      setUploadingFile(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function uploadPasteDoc() {
    if (!selectedKB || !docFilename.trim() || !docContent.trim()) return
    await apiJSON(`/api/v1/knowledge-bases/${selectedKB.id}/documents`, {
      method: 'POST',
      body: JSON.stringify({ filename: docFilename.trim(), content: docContent.trim() }),
    })
    setDocFilename('')
    setDocContent('')
    setShowPasteDoc(false)
    notify('文档已完成智能切片与语义索引入库')
    loadDocs(selectedKB.id)
    refreshKBs()
  }

  async function importFAQ() {
    if (!selectedKB || !faqRawText.trim()) return
    const res = await apiJSON<{ count: number; message?: string }>(`/api/v1/knowledge-bases/${selectedKB.id}/faq/import`, {
      method: 'POST',
      body: JSON.stringify({ filename: faqFilename.trim(), raw_text: faqRawText }),
    })
    setShowFAQModal(false)
    notify(res.message || `已导入 ${res.count} 条 FAQ`)
    loadDocs(selectedKB.id)
    refreshKBs()
  }

  async function deleteDoc(docId: string) {
    if (!selectedKB) return
    await apiJSON(`/api/v1/knowledge-bases/${selectedKB.id}/documents/${docId}`, { method: 'DELETE' })
    notify('文档及其切片与对象存储归档已删除')
    loadDocs(selectedKB.id)
    refreshKBs()
  }

  async function reparseDoc(doc: KBDocItem) {
    if (!selectedKB) return
    setReparsingDocId(doc.id)
    try {
      const res = await apiJSON<{ parser: string; parser_used?: string; parser_trace?: any; chunk_count: number; images_count?: number }>(
        `/api/v1/knowledge-bases/${selectedKB.id}/documents/${doc.id}/reparse`,
        { method: 'POST' },
      )
      const ch = describeParserChannel(res.parser_used || res.parser, res.parser_trace)
      const fbNote = ch.isFallback && ch.fallbackReason ? `（回退原因：${ch.fallbackReason}）` : ''
      notify(
        `《${doc.filename}》重解析完成：${ch.isFallback ? `⚠ ${ch.label}` : ch.label} · ${res.chunk_count} 切片${res.images_count ? ` · ${res.images_count} 图` : ''}${fbNote}`,
      )
      loadDocs(selectedKB.id)
      refreshKBs()
    } catch (e: any) {
      notify(`重解析失败：${e?.message || '未知错误'}`)
    } finally {
      setReparsingDocId(null)
    }
  }

  async function batchDeleteSelectedDocs() {
    if (!selectedKB || selectedDocIds.length === 0) return
    if (!window.confirm(`确认批量删除已勾选的 ${selectedDocIds.length} 篇文档及其所有切片和对象存储原件？此操作不可撤销。`)) {
      return
    }
    setBatchBusy(true)
    try {
      const res = await apiJSON<{ deleted_count: number; object_gc_count?: number }>(
        `/api/v1/knowledge-bases/${selectedKB.id}/documents/batch-delete`,
        {
          method: 'POST',
          body: JSON.stringify({ doc_ids: selectedDocIds }),
        },
      )
      setSelectedDocIds([])
      notify(`已批量删除 ${res.deleted_count} 篇文档${res.object_gc_count ? `（回收 ${res.object_gc_count} 个对象原件）` : ''}`)
      loadDocs(selectedKB.id)
      refreshKBs()
      onReloadGlobal?.()
    } catch (e: any) {
      notify(`批量删除失败：${e?.message || '权限不足或网络异常'}`)
    } finally {
      setBatchBusy(false)
    }
  }

  async function applyBatchTags() {
    if (!selectedKB || selectedDocIds.length === 0) return
    const tags = batchTagInput
      .split(/[,，\s]+/)
      .map((s) => s.trim().replace(/^#/, ''))
      .filter(Boolean)
    if (tags.length === 0 && batchTagMode === 'append') {
      notify('请输入至少一个标签名称')
      return
    }
    setBatchBusy(true)
    try {
      const res = await apiJSON<{ updated_count: number }>(
        `/api/v1/knowledge-bases/${selectedKB.id}/documents/batch-tags`,
        {
          method: 'POST',
          body: JSON.stringify({ doc_ids: selectedDocIds, tags, mode: batchTagMode }),
        },
      )
      setShowBatchTagModal(false)
      setBatchTagInput('')
      notify(`已为 ${res.updated_count} 篇文档${batchTagMode === 'replace' ? '覆写' : '追加'}标签`)
      loadDocs(selectedKB.id)
    } catch (e: any) {
      notify(`批量打标失败：${e?.message || '未知错误'}`)
    } finally {
      setBatchBusy(false)
    }
  }

  async function applyMoveOrCopyDocs() {
    if (!selectedKB || selectedDocIds.length === 0) return
    if (!moveTargetKBId || moveTargetKBId === selectedKB.id) {
      notify('请选择一个不同的目标知识库')
      return
    }
    setBatchBusy(true)
    try {
      const res = await apiJSON<{
        processed_count: number
        chunks_transferred: number
        target_kb_name: string
      }>(`/api/v1/knowledge-bases/${selectedKB.id}/documents/move`, {
        method: 'POST',
        body: JSON.stringify({
          doc_ids: selectedDocIds,
          target_kb_id: moveTargetKBId,
          mode: moveMode,
        }),
      })
      setShowMoveDocsModal(false)
      setSelectedDocIds([])
      notify(
        `已${moveMode === 'move' ? '移动' : '复制'} ${res.processed_count} 篇文档至「${res.target_kb_name}」（完整保留 ${res.chunks_transferred} 段向量索引，零重算开销）`,
      )
      loadDocs(selectedKB.id)
      refreshKBs()
      onReloadGlobal?.()
    } catch (e: any) {
      notify(`跨库${moveMode === 'move' ? '移动' : '复制'}失败：${e?.message || '权限不足或网络异常'}`)
    } finally {
      setBatchBusy(false)
    }
  }

  async function openChunkInspector(doc: KBDocItem) {
    setInspectDoc(doc)
    setEditingChunkId(null)
    const res = await apiJSON<{ items: KBChunkItem[] }>(
      `/api/v1/knowledge-bases/${doc.kb_id}/documents/${doc.id}/chunks`,
    )
    setChunks(res.items || [])
  }

  async function saveChunkEdit(ch: KBChunkItem, newText: string, enabled: boolean) {
    await apiJSON(`/api/v1/knowledge-bases/${ch.kb_id}/chunks/${ch.id}`, {
      method: 'PUT',
      body: JSON.stringify({ content: newText, enabled }),
    })
    setEditingChunkId(null)
    notify('切片已更新并自动重新计算 1024 维向量')
    if (inspectDoc) openChunkInspector(inspectDoc)
  }

  async function deleteChunk(ch: KBChunkItem) {
    await apiJSON(`/api/v1/knowledge-bases/${ch.kb_id}/chunks/${ch.id}`, { method: 'DELETE' })
    notify('切片已删除')
    if (inspectDoc) openChunkInspector(inspectDoc)
    if (selectedKB) loadDocs(selectedKB.id)
    refreshKBs()
  }

  async function reindexVectors(kbId?: string) {
    setReindexing(true)
    try {
      const url = kbId ? `/api/v1/knowledge-bases/reindex?kb_id=${kbId}` : '/api/v1/knowledge-bases/reindex'
      const res = await apiJSON<{ ok: boolean; message?: string; error?: string }>(url, { method: 'POST' })
      notify(res.ok ? res.message || '本库语义重索引完成' : `失败：${res.error}`)
      refreshKBs()
      if (selectedKB) loadDocs(selectedKB.id)
    } finally {
      setReindexing(false)
    }
  }

  async function importKBZipArchive(file: File) {
    if (!selectedKB) return
    setImportingZip(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/v1/knowledge-bases/${selectedKB.id}/import-zip`, {
        method: 'POST',
        headers: apiHeaders(),
        body: fd,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        notify(`ZIP 导入失败：${data.error || res.statusText}`)
      } else {
        notify(data.message || `已批量导入 ${data.imported_docs ?? 0} 篇文档`)
        loadDocs(selectedKB.id)
        refreshKBs()
        onReloadGlobal?.()
      }
    } finally {
      setImportingZip(false)
      if (zipImportInputRef.current) zipImportInputRef.current.value = ''
    }
  }

  async function runRetrievalTest() {
    setSearching(true)
    try {
      const res = await apiJSON<{
        items: RankedHitItem[]
        engine_used: string
        rerank_driver?: string
        hyde_used?: boolean
        latency_ms: number
      }>('/api/v1/knowledge-bases/search', {
        method: 'POST',
        body: JSON.stringify({
          query,
          user_dept_ids: [testDept],
          kb_ids: testScopeOnlyCurrent && selectedKB ? [selectedKB.id] : [],
          retrieval_mode: testMode,
          top_k: testTopK,
          vector_weight: testVecW,
          keyword_weight: Number((1 - testVecW).toFixed(2)),
          similarity_threshold: testThreshold,
          use_mmr: testMMR,
          mmr_lambda: testMMRLambda,
          use_rerank: testRerankMode !== 'off',
          rerank_mode: testRerankMode,
          use_hyde: testHyDE,
          enable_hyde: testHyDE,
          tags: testTags
            .split(/[,，\s]+/)
            .map((x) => x.trim())
            .filter(Boolean),
          neighbor_window: testNeighborWindow ? 1 : 0,
        }),
      })
      setSearchResult(res)
    } finally {
      setSearching(false)
    }
  }

  async function runChunkPreview() {
    const res = await apiJSON<{ chunks: any[]; headings: string[] }>('/api/v1/rag/chunk-preview', {
      method: 'POST',
      body: JSON.stringify({
        filename: '示例制度文档.md',
        content: previewSample,
        chunk_size: cfgForm.chunk_size || 600,
        chunk_overlap: cfgForm.chunk_overlap || 100,
      }),
    })
    setPreviewChunks(res.chunks || [])
    setPreviewHeadings(res.headings || [])
  }

  async function savePlugins() {
    await apiJSON('/api/v1/rag/plugins', {
      method: 'PUT',
      body: JSON.stringify({
        rerank_enabled: plugins.rerank_enabled,
        rerank_base_url: plugins.rerank_base_url,
        rerank_model: plugins.rerank_model,
        rerank_api_key: rerankKeyInput,
        ragflow_enabled: plugins.ragflow_enabled,
        ragflow_base_url: plugins.ragflow_base_url,
        ragflow_api_key: ragflowKeyInput,
        ragflow_default_dataset_id: plugins.ragflow_default_dataset_id,
      }),
    })
    setRerankKeyInput('')
    setRagflowKeyInput('')
    notify('Rerank 精排与 RAGFlow 外接插件配置已加密保存')
    loadPlugins()
  }

  async function runTestRerank() {
    setRerankTestMsg('测试中...')
    const res = await apiJSON<{ ok: boolean; message?: string; error?: string }>('/api/v1/rag/rerank/test', {
      method: 'POST',
      body: JSON.stringify({
        rerank_base_url: plugins.rerank_base_url,
        rerank_model: plugins.rerank_model,
        rerank_api_key: rerankKeyInput,
      }),
    })
    setRerankTestMsg(res.ok ? res.message || '连通成功' : `失败: ${res.error}`)
  }

  async function testRAGFlow() {
    setRagflowTestMsg('连接 RAGFlow 中...')
    const res = await apiJSON<{ ok: boolean; datasets?: any[]; message?: string; error?: string }>(
      '/api/v1/rag/ragflow/test',
      {
        method: 'POST',
        body: JSON.stringify({
          ragflow_base_url: plugins.ragflow_base_url,
          ragflow_api_key: ragflowKeyInput,
        }),
      },
    )
    setRagflowTestMsg(res.ok ? res.message || '连通成功' : `失败: ${res.error}`)
    setRagflowDatasets(res.datasets || [])
  }

  function renderPluginsPanel() {
    return (
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Rerank API Card */}
        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1D2129]">可插拔外部 Rerank 精排引擎</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[#86909C]">
                  支持 SiliconFlow / 阿里云百炼 / Jina / vLLM 的 BGE-Reranker-v2-M3，未开启时自动走零耗时本地 RRF+MMR
                </div>
              </div>
            </div>
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1 text-xs font-medium text-[#1D2129]">
              <input
                id="kbp-rerank-enabled"
                name="rerank_enabled"
                type="checkbox"
                checked={plugins.rerank_enabled}
                onChange={(e) => setPlugins({ ...plugins, rerank_enabled: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#0D9468]"
              />
              全局启用
            </label>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label htmlFor="kbp-rerank-url" className="mb-1 block font-medium text-[#4E5969]">Rerank API Endpoint</label>
              <input
                id="kbp-rerank-url"
                name="rerank_base_url"
                value={plugins.rerank_base_url}
                onChange={(e) => setPlugins({ ...plugins, rerank_base_url: e.target.value })}
                placeholder="https://api.siliconflow.cn/v1/rerank"
                className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="kbp-rerank-model" className="mb-1 block font-medium text-[#4E5969]">Rerank Model</label>
                <input
                  id="kbp-rerank-model"
                  name="rerank_model"
                  value={plugins.rerank_model}
                  onChange={(e) => setPlugins({ ...plugins, rerank_model: e.target.value })}
                  placeholder="BAAI/bge-reranker-v2-m3"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                />
              </div>
              <div>
                <label htmlFor="kbp-rerank-key" className="mb-1 block font-medium text-[#4E5969]">
                  API Key {plugins.rerank_has_key ? `(${plugins.rerank_masked_key})` : '(未配置)'}
                </label>
                <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                  <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                  <input
                    id="kbp-rerank-key"
                    name="rerank_api_key"
                    type="password"
                    autoComplete="new-password"
                    value={rerankKeyInput}
                    onChange={(e) => setRerankKeyInput(e.target.value)}
                    placeholder="留空则保持原加密密钥"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </form>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                onClick={runTestRerank}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                <Zap className="h-3.5 w-3.5" />
                测试 Rerank 连通
              </button>
              <button
                onClick={savePlugins}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-4 py-1.5 font-medium text-white hover:bg-[#0B7A56]"
              >
                <Save className="h-3.5 w-3.5" />
                保存插件配置
              </button>
              {rerankTestMsg && <span className="text-[11px] font-medium text-[#0B7A56]">{rerankTestMsg}</span>}
            </div>
          </div>
        </div>

        {/* RAGFlow External Adapter Card */}
        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0B7A56]">
                <Plug className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1D2129]">外接重型 RAG 引擎：RAGFlow REST 适配器</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[#86909C]">
                  2C4G 小机默认用内置 PG17 精装 RAG；若有 16G+ 独立机 / 复杂扫描件，在「模块空间」切 ragflow 即可热切换
                </div>
              </div>
            </div>
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1 text-xs font-medium text-[#1D2129]">
              <input
                id="kbp-ragflow-enabled"
                name="ragflow_enabled"
                type="checkbox"
                checked={plugins.ragflow_enabled}
                onChange={(e) => setPlugins({ ...plugins, ragflow_enabled: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#0D9468]"
              />
              启用外接
            </label>
          </div>

          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="kbp-ragflow-url" className="mb-1 block font-medium text-[#4E5969]">RAGFlow Server Base URL</label>
                <input
                  id="kbp-ragflow-url"
                  name="ragflow_base_url"
                  value={plugins.ragflow_base_url}
                  onChange={(e) => setPlugins({ ...plugins, ragflow_base_url: e.target.value })}
                  placeholder="http://127.0.0.1:9380"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                />
              </div>
              <div>
                <label htmlFor="kbp-ragflow-key" className="mb-1 block font-medium text-[#4E5969]">
                  RAGFlow API Key {plugins.ragflow_has_key ? `(${plugins.ragflow_masked_key})` : '(未配置)'}
                </label>
                <form onSubmit={(e) => e.preventDefault()} autoComplete="off" className="contents">
                  <input type="text" name="hidden_username" autoComplete="username" value="corpdock-secret" readOnly hidden aria-hidden="true" tabIndex={-1} />
                  <input
                    id="kbp-ragflow-key"
                    name="ragflow_api_key"
                    type="password"
                    autoComplete="new-password"
                    value={ragflowKeyInput}
                    onChange={(e) => setRagflowKeyInput(e.target.value)}
                    placeholder="ragflow-..."
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </form>
              </div>
            </div>
            <div>
              <label htmlFor="kbp-ragflow-ds" className="mb-1 block font-medium text-[#4E5969]">默认映射 Dataset ID（各知识库也可在配置页独立指定）</label>
              <input
                id="kbp-ragflow-ds"
                name="ragflow_default_dataset_id"
                value={plugins.ragflow_default_dataset_id}
                onChange={(e) => setPlugins({ ...plugins, ragflow_default_dataset_id: e.target.value })}
                placeholder="例如：ds-a1b2c3d4（支持一部门一 Dataset 硬隔离映射）"
                className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                onClick={testRAGFlow}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                <Zap className="h-3.5 w-3.5" />
                测试连接并拉取 Datasets
              </button>
              <button
                onClick={savePlugins}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-4 py-1.5 font-medium text-white hover:bg-[#0B7A56]"
              >
                <Save className="h-3.5 w-3.5" />
                保存插件配置
              </button>
              {ragflowTestMsg && <span className="text-[11px] font-medium text-[#0B7A56]">{ragflowTestMsg}</span>}
            </div>
            {ragflowDatasets.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {ragflowDatasets.map((ds) => (
                  <button
                    key={ds.id}
                    onClick={() => setPlugins({ ...plugins, ragflow_default_dataset_id: ds.id })}
                    className="rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1 text-[11px] text-[#0B7A56] hover:bg-[#EEF7F3]"
                  >
                    {ds.name} ({ds.document_count} 文档) · 点击选用
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  // ==================== VIEW 2: SERENE KB DETAIL WORKBENCH (WeKnora v0.9.1 inspired) ====================
  if (selectedKB) {
    const searchableChunks = Math.max(0, (selectedKB.chunk_count ?? 0) - (selectedKB.parent_chunk_count ?? 0))
    const vectorPct = searchableChunks
      ? Math.min(100, Math.round(((selectedKB.vector_count ?? 0) / searchableChunks) * 100))
      : 100
    const primaryTabs: Array<{ id: 'docs' | 'wiki' | 'graph' | 'images' | 'faq'; label: string; icon: any }> =
      selectedKB.kb_type === 'faq'
        ? [
            { id: 'faq', label: '问答', icon: HelpCircle },
            { id: 'docs', label: '文档', icon: FileText },
            { id: 'wiki', label: 'Wiki', icon: BookOpen },
            { id: 'graph', label: '图谱', icon: Network },
            { id: 'images', label: '画廊', icon: ImageIcon },
          ]
        : [
            { id: 'docs', label: '文档', icon: FileText },
            { id: 'wiki', label: 'Wiki', icon: BookOpen },
            { id: 'graph', label: '图谱', icon: Network },
            { id: 'images', label: '画廊', icon: ImageIcon },
          ]
    const secondaryToolLabel: Record<string, string> = {
      faq: '常见问题管理',
      search: '检索与权限调试',
      settings: '分段与重排调试',
      plugins: '高级检索扩展',
    }
    const isSecondaryTool =
      detailTab === 'search' ||
      detailTab === 'settings' ||
      detailTab === 'plugins' ||
      (selectedKB.kb_type !== 'faq' && detailTab === 'faq')

    return (
      <div className="mx-auto max-w-[1440px] space-y-4 px-6 py-4">
        {/* Hidden ZIP import input kept accessible from Info popover */}
        <input
          id="kbp-zip-import"
          name="kb_zip_import"
          aria-label="导入知识库 ZIP 压缩包"
          ref={zipImportInputRef}
          type="file"
          accept=".zip"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) importKBZipArchive(f)
          }}
        />
        <input
          id="kbp-file-upload"
          name="kb_file_upload"
          aria-label="上传知识库文档文件"
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.xmind,.epub,.html,.htm,.mhtml,.mht,.eml,.png,.jpg,.jpeg,.webp,.gif,.bmp,.mp3,.wav,.m4a,.flac,.ogg,.md,.txt,.csv,.tsv"
          className="hidden"
          onChange={(e) => {
            const files = e.target.files
            if (files && files.length > 0) uploadFiles(files)
          }}
        />

        {/* SERENE SINGLE-ROW BREADCRUMB + PILL VIEW SWITCHER (WeKnora v0.9.1 Style) */}
        <div className="space-y-1.5 border-b border-black/[0.06] pb-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Left: Breadcrumb + KB Switcher + Segmented Pill Switcher + Info & Settings Icons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedKbId(null)
                  setKbSwitcherOpen(false)
                  setKbInfoOpen(false)
                }}
                className="text-[15px] font-medium text-[#71717A] transition hover:text-[#18181B]"
              >
                知识库
              </button>
              <ChevronRight className="h-4 w-4 text-[#C4C4CC]" />

              {/* Quick KB Switcher Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setKbSwitcherOpen((v) => !v)
                    setKbInfoOpen(false)
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[15px] font-semibold text-[#18181B] transition hover:bg-black/[0.04]"
                >
                  <span className="max-w-[260px] truncate">{selectedKB.name}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-[#8E95A2]" />
                </button>
                {kbSwitcherOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setKbSwitcherOpen(false)} />
                    <div className="absolute left-0 top-10 z-40 w-72 overflow-hidden rounded-xl border border-black/[0.09] bg-white p-1.5 shadow-xl">
                      <div className="px-2.5 py-1 text-[10.5px] font-medium text-[#8E95A2]">切换知识库</div>
                      <div className="max-h-64 space-y-0.5 overflow-y-auto">
                        {kbs.map((k) => (
                          <button
                            key={k.id}
                            type="button"
                            onClick={() => {
                              setSelectedKbId(k.id)
                              setDetailTab(k.kb_type === 'faq' ? 'faq' : 'docs')
                              setKbSwitcherOpen(false)
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                              k.id === selectedKB.id
                                ? 'bg-[#EEF7F3] font-semibold text-[#0B7A56]'
                                : 'text-[#27272A] hover:bg-[#F4F5F7]'
                            }`}
                          >
                            <span className="truncate">{k.name}</span>
                            <span className="shrink-0 font-mono text-[10.5px] text-[#8E95A2]">{k.doc_count} 篇</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <ChevronRight className="h-4 w-4 text-[#C4C4CC]" />

              {/* Primary 4-Pill Segmented Switcher: 文档 | Wiki | 图谱 | 画廊 */}
              <div className="inline-flex items-center gap-0.5 rounded-xl bg-[#F2F3F5] p-1">
                {primaryTabs.map((t) => {
                  const Icon = t.icon
                  const active = detailTab === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDetailTab(t.id)}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                        active
                          ? 'bg-white text-[#0B7A56] shadow-2xs ring-1 ring-black/[0.04]'
                          : 'text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  )
                })}
              </div>

              {/* Info & Ops Popover Button (ⓘ) */}
              <div className="relative">
                <button
                  type="button"
                  aria-label="知识库概览与运维操作"
                  title="概览指标、体检与导入导出"
                  onClick={() => {
                    setKbInfoOpen((v) => !v)
                    setKbSwitcherOpen(false)
                  }}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                    kbInfoOpen
                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                      : 'text-[#71717A] hover:bg-black/[0.05] hover:text-[#18181B]'
                  }`}
                >
                  <Info className="h-4 w-4" />
                </button>
                {kbInfoOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setKbInfoOpen(false)} />
                    <div className="absolute right-0 top-10 z-40 w-[340px] max-w-[calc(100vw-32px)] space-y-3 rounded-2xl border border-black/[0.09] bg-white p-4 text-xs shadow-xl lg:left-0 lg:right-auto">
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-2.5">
                        <span className="font-semibold text-[#18181B]">知识库状态与配置概览</span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                          <Lock className="h-2.5 w-2.5" />
                          {selectedKB.allowed_dept_ids.map(deptLabel).join(', ')}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="rounded-xl bg-[#FAFAFB] p-2.5">
                          <div className="text-[#8E95A2]">向量索引覆盖</div>
                          <div className="mt-0.5 font-mono text-sm font-bold text-[#0B7A56]">
                            {vectorPct}%{' '}
                            <span className="text-[10px] font-normal text-[#8E95A2]">
                              ({selectedKB.vector_count ?? 0}/{searchableChunks}
                              {(selectedKB.parent_chunk_count ?? 0) > 0 ? ` · ${selectedKB.parent_chunk_count} 父块` : ''})
                            </span>
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#FAFAFB] p-2.5">
                          <div className="text-[#8E95A2]">分块策略</div>
                          <div className="mt-0.5 font-semibold text-[#18181B]">
                            {selectedKB.chunking_config?.enable_parent_child ? '父子分层' : '标题重叠'}
                          </div>
                          <div className="font-mono text-[10px] text-[#8E95A2]">
                            {selectedKB.chunk_size ?? 600}±{selectedKB.chunk_overlap ?? 100}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 text-[10.5px]">
                        <span className="rounded-md bg-[#EEF7F3] px-2 py-0.5 font-medium text-[#0B7A56]">
                          {humanizeRerankMode(selectedKB.advanced_config?.rerank_mode)}
                        </span>
                        {selectedKB.image_processing_config?.enabled && (
                          <span className="rounded-md bg-rose-50 px-2 py-0.5 font-medium text-rose-700">图片识别已开</span>
                        )}
                        {selectedKB.graph_config?.enabled && (
                          <span className="rounded-md bg-violet-50 px-2 py-0.5 font-medium text-violet-700">关联图谱已开</span>
                        )}
                      </div>

                      <div className="space-y-1 border-t border-black/[0.06] pt-2.5">
                        <div className="px-1 text-[10.5px] font-medium text-[#8E95A2]">运维与迁移操作</div>
                        <button
                          type="button"
                          onClick={() => {
                            setKbInfoOpen(false)
                            setHealthModalOpen(true)
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7]"
                        >
                          <Activity className="h-3.5 w-3.5 text-[#0D9468]" />
                          知识体检（查重、过期与覆盖率）
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={reindexing}
                            onClick={() => {
                              setKbInfoOpen(false)
                              reindexVectors(selectedKB.id)
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7] disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 text-[#0D9468] ${reindexing ? 'animate-spin' : ''}`} />
                            {reindexing ? '本库向量重索引中...' : '本库向量重索引'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={importingZip}
                          onClick={() => {
                            setKbInfoOpen(false)
                            zipImportInputRef.current?.click()
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7] disabled:opacity-50"
                        >
                          <FileArchive className="h-3.5 w-3.5 text-[#52525B]" />
                          {importingZip ? '导入 ZIP 中...' : '批量导入 ZIP 归档'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setKbInfoOpen(false)
                            downloadWithAuth(
                              `/api/v1/knowledge-bases/${selectedKB.id}/export`,
                              `corpdock-kb-${selectedKB.id}.zip`,
                            )
                              .then(() => notify('已导出知识库全量备份 ZIP（含文档、FAQ 与图谱）'))
                              .catch((e) => notify('导出失败：' + e.message))
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7]"
                        >
                          <Download className="h-3.5 w-3.5 text-[#52525B]" />
                          导出知识库完整备份 ZIP
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setKbInfoOpen(false)
                            downloadWithAuth(
                              `/api/v1/knowledge-bases/${selectedKB.id}/documents/export-csv`,
                              `corpdock-kb-${selectedKB.id}-ledger.csv`,
                            )
                              .then(() => notify('知识库文档与制度复核台账 CSV 已导出（UTF-8 BOM）'))
                              .catch((e) => notify('导出台账失败：' + e.message))
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7]"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5 text-[#52525B]" />
                          导出制度复核台账 CSV
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Settings Icon Button (⚙️) */}
              {isAdmin && (
                <button
                  type="button"
                  aria-label="知识库设置"
                  title="知识库设置（10 标签向导）"
                  onClick={() => openEditWizard(selectedKB)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#71717A] transition hover:bg-black/[0.05] hover:text-[#18181B]"
                >
                  <Settings2 className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Right: Toast + Debug/Advanced Tools Menu */}
            <div className="flex items-center gap-2">
              {toast && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {toast}
                </span>
              )}
              {isSecondaryTool && (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D9468]/25 bg-[#EEF7F3] px-2.5 py-1 text-xs font-medium text-[#0B7A56]">
                  {secondaryToolLabel[detailTab]}
                  <button
                    type="button"
                    onClick={() => setDetailTab(selectedKB.kb_type === 'faq' ? 'faq' : 'docs')}
                    className="ml-0.5 rounded hover:bg-white/70"
                    title="返回文档"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              <ActionMenu
                ariaLabel="调试与高级工具"
                items={[
                  ...(selectedKB.kb_type !== 'faq'
                    ? [
                        {
                          label: '常见问题 (FAQ) 工作台',
                          icon: <HelpCircle className="h-3.5 w-3.5" />,
                          onClick: () => setDetailTab('faq'),
                        },
                      ]
                    : []),
                  {
                    label: '检索与权限隔离调试',
                    icon: <Search className="h-3.5 w-3.5" />,
                    onClick: () => setDetailTab('search'),
                  },
                  {
                    label: '分段策略在线调试',
                    icon: <Sliders className="h-3.5 w-3.5" />,
                    onClick: () => setDetailTab('settings'),
                  },
                  {
                    label: '高级检索扩展 (RAGFlow / Rerank)',
                    icon: <Plug className="h-3.5 w-3.5" />,
                    onClick: () => setDetailTab('plugins'),
                  },
                ]}
              />
            </div>
          </div>

          {/* Quiet 1-line subtitle */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E95A2]">
            <span className="truncate">{selectedKB.description || '支持拖拽上传多格式文档、自动分块、Wiki 整理与图谱关联检索。'}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-[#0B7A56]">
              <Lock className="h-3 w-3" />
              {selectedKB.allowed_dept_ids.map(deptLabel).join(', ')}
            </span>
          </div>
        </div>

        {/* TAB: EMBEDDED KB WIKI */}
        {detailTab === 'wiki' && (
          <Suspense fallback={<KBPanelLoader />}>
            <WikiPage
              kbs={kbs}
              embeddedKbId={selectedKB.id}
              embeddedKbName={selectedKB.name}
              onReloadGlobal={() => {
                refreshKBs()
                onReloadGlobal?.()
              }}
            />
          </Suspense>
        )}

        {/* TAB: DOCUMENT IMAGE GALLERY */}
        {detailTab === 'images' && (
          <Suspense fallback={<KBPanelLoader />}>
            <KBImageGalleryPanel
              kbId={selectedKB.id}
              onOpenDocument={(docId) => {
                const found = docs.find((d) => d.id === docId)
                setPreviewDoc(found || ({ id: docId, kb_id: selectedKB.id, filename: '' } as any))
              }}
            />
          </Suspense>
        )}

        {/* TAB: DOCUMENTS & CHUNKS (Serene single-row toolbar + clean table/grid) */}
        {detailTab === 'docs' && (() => {
          const allTags = Array.from(new Set(docs.flatMap((d) => d.tags || []))).sort()
          const q = docSearch.trim().toLowerCase()
          const filteredDocs = docs.filter((d) => {
            if (docTypeFilter !== 'all') {
              const dt = d.doc_type === 'faq' ? 'faq' : 'document'
              if (dt !== docTypeFilter) return false
            }
            if (docTagFilter && !(d.tags || []).includes(docTagFilter)) return false
            if (q) {
              const hay = `${d.filename} ${d.summary || ''} ${d.parser_used || ''} ${(d.tags || []).join(' ')}`.toLowerCase()
              if (!hay.includes(q)) return false
            }
            return true
          })
          const allFilteredSelected =
            filteredDocs.length > 0 && filteredDocs.every((d) => selectedDocIds.includes(d.id))
          const pagedDocs = paginateItems(filteredDocs, docPage, docPageSize)
          return (
          <div
            className={`relative space-y-3.5 rounded-xl transition ${dragOverDocs ? 'ring-2 ring-[#0D9468] ring-offset-2' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              if (!dragOverDocs) setDragOverDocs(true)
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return
              setDragOverDocs(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragOverDocs(false)
              const dropped = e.dataTransfer?.files
              if (dropped && dropped.length > 0) uploadFiles(dropped)
            }}
          >
            {dragOverDocs && (
              <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#0D9468] bg-[#EEF7F3]/92 backdrop-blur-[1px]">
                <FileUp className="h-8 w-8 text-[#0D9468]" />
                <div className="mt-2 text-sm font-semibold text-[#0B7A56]">松手即可批量解析入库</div>
                <div className="mt-1 text-xs text-[#0D9468]">支持 PDF / Word / Excel / PPT / 图片 / 音频 / Markdown 多文件并发入库</div>
              </div>
            )}

            {/* Single-Row Serene Document Toolbar (matches WeKnora v0.9.1!) */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#18181B]">{selectedKB.name}</span>
                <span className="text-[#8E95A2]">{docs.length} 个文档</span>
                {allTags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pl-1">
                    {docTagFilter && (
                      <button
                        type="button"
                        onClick={() => setDocTagFilter('')}
                        className="rounded-full border border-black/[0.08] px-2 py-0.5 text-[10.5px] text-[#52525B] hover:bg-[#F4F5F7]"
                      >
                        全部标签
                      </button>
                    )}
                    {allTags.slice(0, 6).map((tg) => (
                      <button
                        key={tg}
                        type="button"
                        onClick={() => setDocTagFilter(docTagFilter === tg ? '' : tg)}
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
                          docTagFilter === tg
                            ? 'bg-[#0D9468] text-white'
                            : 'bg-[#EEF7F3] text-[#0B7A56] hover:bg-[#D1FAE5]'
                        }`}
                      >
                        #{tg}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
                  <input
                    id="kb-doc-search"
                    name="kb-doc-search"
                    aria-label="检索文档名称、摘要或标签"
                    value={docSearch}
                    onChange={(e) => {
                      setDocSearch(e.target.value)
                      setDocPage(1)
                    }}
                    placeholder="搜索文档名称..."
                    className="h-8 w-48 rounded-lg border border-black/[0.09] bg-white pl-8 pr-7 text-xs text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#0D9468] focus:outline-none"
                  />
                  {docSearch && (
                    <button
                      type="button"
                      onClick={() => setDocSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A1A1AA] hover:text-[#18181B]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="inline-flex rounded-lg border border-black/[0.08] bg-[#F7F8FA] p-0.5 text-[11px]">
                  {(
                    [
                      ['all', '全部'],
                      ['document', '文档'],
                      ['faq', 'FAQ'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setDocTypeFilter(k)
                        setDocPage(1)
                      }}
                      className={`rounded-md px-2 py-1 font-medium transition ${
                        docTypeFilter === k ? 'bg-white text-[#0B7A56] shadow-2xs' : 'text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Grid / List View Switcher */}
                <div className="inline-flex rounded-lg border border-black/[0.08] bg-white p-0.5">
                  <button
                    type="button"
                    aria-label="卡片视图"
                    title="卡片视图"
                    onClick={() => setDocViewMode('grid')}
                    className={`rounded-md p-1.5 transition ${
                      docViewMode === 'grid' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#8E95A2] hover:text-[#18181B]'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="列表视图"
                    title="列表视图"
                    onClick={() => setDocViewMode('list')}
                    className={`rounded-md p-1.5 transition ${
                      docViewMode === 'list' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#8E95A2] hover:text-[#18181B]'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Unified Primary Green "+ 添加文档" Split/Dropdown Button */}
                <div className="relative">
                  <button
                    type="button"
                    disabled={uploadingFile}
                    onClick={() => setAddDocMenuOpen((v) => !v)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 text-xs font-medium text-white shadow-2xs transition hover:bg-[#0B7A56] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {uploadingFile ? '解析入库中...' : '添加文档'}
                    <ChevronDown className="h-3 w-3 opacity-80" />
                  </button>
                  {addDocMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setAddDocMenuOpen(false)} />
                      <div className="absolute right-0 top-10 z-40 w-56 overflow-hidden rounded-xl border border-black/[0.09] bg-white p-1.5 shadow-xl">
                        <button
                          type="button"
                          onClick={() => {
                            setAddDocMenuOpen(false)
                            fileInputRef.current?.click()
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                        >
                          <FileUp className="h-3.5 w-3.5 text-[#0D9468]" />
                          <div>
                            <div className="font-medium">上传本地文件</div>
                            <div className="text-[10px] text-[#8E95A2]">PDF / Word / Excel / 图片多选</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddDocMenuOpen(false)
                            setShowPasteDoc(true)
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#F4F5F7]"
                        >
                          <FileText className="h-3.5 w-3.5 text-[#52525B]" />
                          <div>
                            <div className="font-medium">粘贴 / 新建文档</div>
                            <div className="text-[10px] text-[#8E95A2]">直接输入制度或 Markdown</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddDocMenuOpen(false)
                            setShowURLModal(true)
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#F4F5F7]"
                        >
                          <Globe className="h-3.5 w-3.5 text-indigo-600" />
                          <div>
                            <div className="font-medium">导入网页 URL</div>
                            <div className="text-[10px] text-[#8E95A2]">自动抓取正文并切片入库</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddDocMenuOpen(false)
                            setShowFAQModal(true)
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-[#18181B] hover:bg-[#F4F5F7]"
                        >
                          <HelpCircle className="h-3.5 w-3.5 text-amber-600" />
                          <div>
                            <div className="font-medium">快速导入 FAQ</div>
                            <div className="text-[10px] text-[#8E95A2]">批量导入标准问答对</div>
                          </div>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Batch Selection Bar (only shown when items are checked) */}
            {selectedDocIds.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C5E6D8] bg-[#EEF7F3]/70 px-3.5 py-2 text-xs">
                <span className="font-medium text-[#0B7A56]">已勾选 {selectedDocIds.length} 篇文档</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={() => {
                      setBatchTagMode('append')
                      setBatchTagInput('')
                      setShowBatchTagModal(true)
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#0D9468]/30 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                  >
                    <Tag className="h-3 w-3" />
                    批量打标
                  </button>
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={() => batchMarkSelectedDocsReviewed(180)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#0D9468]/30 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3] disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        批量复核 (+180天)
                      </button>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={() => {
                          const firstOther = kbs.find((k) => k.id !== selectedKB.id)
                          setMoveTargetKBId(firstOther?.id || '')
                          setMoveMode('move')
                          setShowMoveDocsModal(true)
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#0D9468]/30 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                      >
                        <ArrowRightLeft className="h-3 w-3" />
                        移动/复制
                      </button>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={batchDeleteSelectedDocs}
                        className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        批量删除
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedDocIds([])}
                    className="text-[11px] text-[#52525B] hover:text-[#18181B]"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {uploadQueue.length > 0 && (
              <div className="rounded-xl border border-black/[0.07] bg-white p-3.5 text-xs">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-[#18181B]">
                    批量上传队列 ({uploadQueue.filter((q) => q.status === 'done').length}/{uploadQueue.length})
                  </span>
                  {!uploadingFile && (
                    <button
                      onClick={() => setUploadQueue([])}
                      className="text-[11px] text-[#8E95A2] hover:text-[#18181B]"
                    >
                      收起记录
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {uploadQueue.map((item, i) => (
                    <div
                      key={`${item.name}-${i}`}
                      className={`rounded-lg px-3 py-1.5 ${item.fallback ? 'border border-amber-200 bg-amber-50/70' : 'bg-[#FAFAFB]'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-[#18181B]">{item.name}</span>
                        <span
                          className={`shrink-0 font-mono text-[11px] ${
                            item.status === 'done'
                              ? item.fallback
                                ? 'text-amber-800'
                                : 'text-[#0B7A56]'
                              : item.status === 'error'
                                ? 'text-rose-600'
                                : item.status === 'uploading'
                                  ? 'text-amber-600'
                                  : 'text-[#8E95A2]'
                          }`}
                        >
                          {item.status === 'pending' && '等待中'}
                          {item.status === 'uploading' && (item.detail || '解析中...')}
                          {item.status === 'done' && `${item.fallback ? '⚠' : '✓'} ${item.detail || '完成'}`}
                          {item.status === 'error' && `✕ ${item.detail || '失败'}`}
                        </span>
                      </div>
                      {item.fallback && item.fallbackReason && (
                        <div className="mt-1 break-all font-mono text-[10.5px] text-amber-800">
                          回退原因：{item.fallbackReason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* DOCUMENT VIEW: CLEAN GRID OR SERENE TABLE */}
            {docViewMode === 'grid' ? (
              <div className="space-y-3">
                {filteredDocs.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-black/[0.1] bg-white py-20 text-center text-xs text-[#8E95A2]">
                    {docs.length === 0
                      ? '本知识库暂无文档，可直接将本地文件拖拽到此区域，或点击右上角「添加文档」。'
                      : '没有符合当前筛选条件的文档。'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                    {pagedDocs.items.map((d) => {
                      const isReparsing = reparsingDocId === d.id
                      return (
                        <div
                          key={d.id}
                          className="group flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-white p-4 transition hover:border-[#0D9468]/40 hover:shadow-sm"
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setPreviewDoc(d)}
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              >
                                <ArtifactFileIcon filename={d.filename} className="h-9 w-9 shrink-0" />
                                <div className="min-w-0">
                                  <div className="truncate text-[13px] font-semibold text-[#18181B] group-hover:text-[#0B7A56]">
                                    {d.filename}
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-[#8E95A2]">
                                    {d.chunk_count} 切片 · {new Date(d.created_at).toLocaleDateString()}
                                  </div>
                                </div>
                              </button>
                              <ActionMenu
                                ariaLabel={`更多操作 ${d.filename}`}
                                items={[
                                  { label: '在线阅读原文', icon: <BookOpen className="h-3.5 w-3.5" />, onClick: () => setPreviewDoc(d) },
                                  { label: '查看文本切片', icon: <Eye className="h-3.5 w-3.5" />, onClick: () => openChunkInspector(d) },
                                  {
                                    label: '编辑文档标签',
                                    icon: <Tag className="h-3.5 w-3.5" />,
                                    onClick: () => {
                                      setTagEditDoc(d)
                                      setTagInput((d.tags || []).join(', '))
                                    },
                                  },
                                  ...(d.object_key
                                    ? [
                                        {
                                          label: isReparsing ? '重新解析中...' : '重新解析原文件',
                                          icon: <RefreshCw className={`h-3.5 w-3.5 ${isReparsing ? 'animate-spin' : ''}`} />,
                                          disabled: isReparsing,
                                          onClick: () => reparseDoc(d),
                                        },
                                      ]
                                    : []),
                                  {
                                    label: '自定义重切分',
                                    icon: <Scissors className="h-3.5 w-3.5" />,
                                    onClick: () => {
                                      setRechunkDoc(d)
                                      setRechunkSize(selectedKB.chunk_size || 600)
                                      setRechunkOverlap(selectedKB.chunk_overlap || 100)
                                      setRechunkSep(d.custom_separator || '')
                                    },
                                  },
                                  { label: '删除文档', icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, dividerBefore: true, onClick: () => deleteDoc(d.id) },
                                ]}
                              />
                            </div>
                            {d.summary && (
                              <p className="line-clamp-2 text-[11.5px] leading-relaxed text-[#52525B]">{d.summary}</p>
                            )}
                          </div>
                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-2.5 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 text-[#0B7A56]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#0D9468]" />
                              已完成
                            </span>
                            {(() => {
                              const ch = describeParserChannel(d.parser_used, d.parser_trace)
                              return (
                                <span
                                  className={`max-w-[170px] truncate rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${ch.badgeClass}`}
                                  title={ch.tooltip}
                                >
                                  {ch.isFallback ? `⚠ ${ch.label}` : ch.label}
                                </span>
                              )
                            })()}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
                {filteredDocs.length > 0 && (
                  <div className="overflow-hidden rounded-xl border border-black/[0.06] bg-white">
                    <Pagination
                      total={pagedDocs.total}
                      page={pagedDocs.page}
                      pageSize={docPageSize}
                      onPageChange={setDocPage}
                      onPageSizeChange={(sz) => {
                        setDocPageSize(sz)
                        setDocPage(1)
                      }}
                      pageSizeOptions={[15, 30, 60]}
                      compact
                      unit="篇文档"
                    />
                  </div>
                )}
              </div>
            ) : (
            <div className="overflow-hidden rounded-2xl border border-black/[0.07] bg-white">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] text-left text-xs">
                  <thead className="border-b border-black/[0.06] bg-[#FAFAFB] text-[11.5px] text-[#8E95A2]">
                    <tr>
                      <th className="w-10 px-4 py-3">
                        <input
                          id="kbp-select-all-docs"
                          name="kb_select_all_docs"
                          type="checkbox"
                          aria-label="全选当前筛选文档"
                          checked={allFilteredSelected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedDocIds(Array.from(new Set([...selectedDocIds, ...filteredDocs.map((d) => d.id)])))
                            } else {
                              const fSet = new Set(filteredDocs.map((d) => d.id))
                              setSelectedDocIds((prev) => prev.filter((id) => !fSet.has(id)))
                            }
                          }}
                          className="accent-[#0D9468]"
                        />
                      </th>
                      <th className="px-4 py-3 font-medium">文件名</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">标签</th>
                      <th className="px-4 py-3 font-medium whitespace-nowrap">状态</th>
                      <th className="px-4 py-3 text-right font-medium whitespace-nowrap">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {filteredDocs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-16 text-center text-xs text-[#8E95A2]">
                          {docs.length === 0
                            ? '本知识库暂无文档，可直接将本地 PDF/Office/图片拖拽到此区域，或点击右上角「添加文档」。'
                            : '没有符合当前筛选条件的文档，请清空关键词或标签筛选。'}
                        </td>
                      </tr>
                    ) : (
                      pagedDocs.items.map((d) => {
                        const isChecked = selectedDocIds.includes(d.id)
                        const isReparsing = reparsingDocId === d.id
                        return (
                        <tr key={d.id} className={`transition hover:bg-[#FAFAFB] ${isChecked ? 'bg-[#EEF7F3]/30' : ''}`}>
                          <td className="px-4 py-3.5 align-middle">
                            <input
                              id={`kbp-doc-select-${d.id}`}
                              name={`kb_doc_select_${d.id}`}
                              type="checkbox"
                              aria-label={`选择文档 ${d.filename}`}
                              checked={isChecked}
                              onChange={(e) =>
                                setSelectedDocIds((prev) =>
                                  e.target.checked ? [...prev, d.id] : prev.filter((id) => id !== d.id),
                                )
                              }
                              className="accent-[#0D9468]"
                            />
                          </td>
                          <td className="max-w-lg px-4 py-3.5">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc(d)}
                              className="group flex items-center gap-3 text-left"
                              title="点击在线阅读全文与多模态归档图集"
                            >
                              <ArtifactFileIcon filename={d.filename} className="h-9 w-9 shrink-0" />
                              <div className="min-w-0">
                                <div className="truncate text-[13px] font-medium text-[#18181B] group-hover:text-[#0B7A56]">
                                  {d.filename}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#8E95A2]">
                                  <span>{d.source_url ? '网页导入' : d.doc_type === 'faq' ? 'FAQ' : '上传'}</span>
                                  <span>·</span>
                                  <span>{new Date(d.created_at).toLocaleString()}</span>
                                  <span>·</span>
                                  <span>{d.chunk_count} 切片</span>
                                  {d.char_count > 0 && (
                                    <>
                                      <span>·</span>
                                      <span>{d.char_count} 字</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </button>
                          </td>
                          <td className="px-4 py-3.5 align-middle">
                            <div className="flex flex-wrap items-center gap-1">
                              {(d.tags || []).map((tg) => (
                                <button
                                  key={tg}
                                  type="button"
                                  onClick={() => setDocTagFilter(docTagFilter === tg ? '' : tg)}
                                  className="rounded-md bg-[#EEF7F3] px-2 py-0.5 text-[10.5px] font-medium text-[#0B7A56] hover:bg-[#D1FAE5]"
                                >
                                  #{tg}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => {
                                  setTagEditDoc(d)
                                  setTagInput((d.tags || []).join(', '))
                                }}
                                className="rounded-md border border-dashed border-black/[0.12] px-2 py-0.5 text-[10.5px] text-[#8E95A2] transition hover:border-[#0D9468] hover:text-[#0B7A56]"
                              >
                                + 添加标签
                              </button>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 align-middle">
                            {(() => {
                              const ch = describeParserChannel(d.parser_used, d.parser_trace)
                              const docSearchable = Math.max(0, d.chunk_count - (d.parent_chunk_count ?? 0))
                              return (
                                <>
                                  <div
                                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#27272A]"
                                    title={`向量覆盖 ${d.vector_count}/${docSearchable}${d.parent_chunk_count ? `（含 ${d.parent_chunk_count} 父段落容器）` : ''}\n${ch.tooltip}`}
                                  >
                                    <span className={`h-1.5 w-1.5 rounded-full ${ch.isFallback ? 'bg-amber-500' : 'bg-[#0D9468]'}`} />
                                    <span>已完成</span>
                                    <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${ch.badgeClass}`}>
                                      {ch.isFallback ? `⚠ ${ch.label}` : ch.label}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 text-[10.5px] text-[#8E95A2]">
                                    {d.vector_count}/{docSearchable} 已向量化
                                    {(d.parent_chunk_count ?? 0) > 0 ? ` · ${d.parent_chunk_count} 父块` : ''}
                                  </div>
                                  {ch.isFallback && ch.fallbackReason && (
                                    <div
                                      className="mt-0.5 max-w-[240px] truncate text-[10px] text-amber-700"
                                      title={ch.fallbackReason}
                                    >
                                      原因：{ch.fallbackReason}
                                    </div>
                                  )}
                                </>
                              )
                            })()}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-right align-middle">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewDoc(d)}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2.5 text-xs font-medium text-[#27272A] transition hover:border-[#0D9468] hover:text-[#0B7A56]"
                              >
                                阅读
                              </button>
                              <ActionMenu
                                ariaLabel={`更多操作 ${d.filename}`}
                                items={[
                                  {
                                    label: '查看文本切片',
                                    icon: <Eye className="h-3.5 w-3.5" />,
                                    onClick: () => openChunkInspector(d),
                                  },
                                  {
                                    label: '编辑文档标签',
                                    icon: <Tag className="h-3.5 w-3.5" />,
                                    onClick: () => {
                                      setTagEditDoc(d)
                                      setTagInput((d.tags || []).join(', '))
                                    },
                                  },
                                  ...(d.object_key
                                    ? [
                                        {
                                          label: isReparsing ? '重新解析中...' : '重新解析原文件',
                                          icon: <RefreshCw className={`h-3.5 w-3.5 ${isReparsing ? 'animate-spin' : ''}`} />,
                                          disabled: isReparsing,
                                          onClick: () => reparseDoc(d),
                                        },
                                      ]
                                    : []),
                                  {
                                    label: '自定义重切分',
                                    icon: <Scissors className="h-3.5 w-3.5" />,
                                    onClick: () => {
                                      setRechunkDoc(d)
                                      setRechunkSize(selectedKB.chunk_size || 600)
                                      setRechunkOverlap(selectedKB.chunk_overlap || 100)
                                      setRechunkSep(d.custom_separator || '')
                                    },
                                  },
                                  {
                                    label: '删除文档',
                                    icon: <Trash2 className="h-3.5 w-3.5" />,
                                    danger: true,
                                    dividerBefore: true,
                                    onClick: () => deleteDoc(d.id),
                                  },
                                ]}
                              />
                            </div>
                          </td>
                        </tr>
                      )})
                    )}
                  </tbody>
                </table>
              </div>
              <Pagination
                total={filteredDocs.length}
                page={pagedDocs.page}
                pageSize={docPageSize}
                onPageChange={setDocPage}
                onPageSizeChange={(sz) => {
                  setDocPageSize(sz)
                  setDocPage(1)
                }}
                pageSizeOptions={[15, 30, 60]}
                unit="篇文档"
              />
            </div>
            )}
          </div>
          )
        })()}

        {/* TAB 1B: DEDICATED FAQ WORKBENCH */}
        {detailTab === 'faq' && (
          <Suspense fallback={<KBPanelLoader />}>
            <KBFAQWorkbench
              kbId={selectedKB.id}
              onNotify={notify}
              onChanged={() => {
                loadDocs(selectedKB.id)
                refreshKBs()
              }}
            />
          </Suspense>
        )}

        {/* TAB 1C: LIGHTWEIGHT PG17 KNOWLEDGE GRAPH */}
        {detailTab === 'graph' && (
          <Suspense fallback={<KBPanelLoader />}>
            <KBGraphPanel kbId={selectedKB.id} onNotify={notify} />
          </Suspense>
        )}

        {/* TAB 2: RETRIEVAL & RBAC PLAYGROUND */}
        {detailTab === 'search' && (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Tuning Panel */}
            <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5 text-xs lg:col-span-4">
              <div className="font-semibold text-[#1D2129]">检索参数与权限隔离调试</div>
              <div>
                <label htmlFor="kbp-test-query" className="mb-1 block font-medium text-[#4E5969]">测试查询问题</label>
                <textarea
                  id="kbp-test-query"
                  name="kb_test_query"
                  rows={3}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] p-2.5 text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="kbp-test-dept" className="mb-1 block font-medium text-[#4E5969]">模拟员工部门（验证 SQL 硬隔离）</label>
                <SearchableSelect
                  id="kbp-test-dept"
                  ariaLabel="模拟员工部门"
                  value={testDept}
                  onChange={(val) => setTestDept(val)}
                  placeholder="选择测试部门..."
                  searchPlaceholder="搜索部门..."
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="kbp-test-mode" className="mb-1 block font-medium text-[#4E5969]">检索模式</label>
                  <select
                    id="kbp-test-mode"
                    name="kb_test_mode"
                    value={testMode}
                    onChange={(e) => setTestMode(e.target.value as any)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 text-[#1D2129]"
                  >
                    <option value="hybrid">混合 (RRF)</option>
                    <option value="vector">纯语义向量</option>
                    <option value="keyword">纯中文关键词</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="kbp-test-topk" className="mb-1 block font-medium text-[#4E5969]">返回 TopK</label>
                  <input
                    id="kbp-test-topk"
                    name="kb_test_topk"
                    type="number"
                    min={1}
                    max={20}
                    value={testTopK}
                    onChange={(e) => setTestTopK(Number(e.target.value) || 5)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
                  />
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[#4E5969]">
                  <label htmlFor="kbp-test-vecw">向量权重 / 关键词权重</label>
                  <span className="font-mono text-[#0B7A56]">
                    {testVecW.toFixed(2)} / {(1 - testVecW).toFixed(2)}
                  </span>
                </div>
                <input
                  id="kbp-test-vecw"
                  name="kb_test_vecw"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={testVecW}
                  onChange={(e) => setTestVecW(parseFloat(e.target.value))}
                  className="w-full accent-[#0D9468]"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[#4E5969]">
                  <label htmlFor="kbp-test-threshold">最低相似度阈值（支持自动降级）</label>
                  <span className="font-mono text-[#0B7A56]">{testThreshold.toFixed(2)}</span>
                </div>
                <input
                  id="kbp-test-threshold"
                  name="kb_test_threshold"
                  type="range"
                  min={0}
                  max={0.8}
                  step={0.02}
                  value={testThreshold}
                  onChange={(e) => setTestThreshold(parseFloat(e.target.value))}
                  className="w-full accent-[#0D9468]"
                />
              </div>
              <div className="space-y-2.5 border-t border-[#F2F3F5] pt-3">
                <div>
                  <label htmlFor="kbp-test-rerank-mode" className="mb-1 block font-medium text-[#4E5969]">重排精排引擎（Composite Reranker）</label>
                  <select
                    id="kbp-test-rerank-mode"
                    name="kb_test_rerank_mode"
                    value={testRerankMode}
                    onChange={(e) => setTestRerankMode(e.target.value as any)}
                    className="h-8 w-full rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs text-[#1D2129]"
                  >
                    <option value="auto">自动择优（远程 Cross-Encoder → LLM → 本地精排）</option>
                    <option value="remote">仅外部 Rerank API（BGE / Jina / 百炼）</option>
                    <option value="llm">零边车 LLM 语义精排（复用当前对话模型）</option>
                    <option value="local">零延迟本地中文双字复合精排</option>
                    <option value="off">关闭精排（纯 RRF 融合）</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    id="kbp-test-hyde"
                    name="kb_test_hyde"
                    type="checkbox"
                    checked={testHyDE}
                    onChange={(e) => setTestHyDE(e.target.checked)}
                    className="accent-[#0D9468]"
                  />
                  启用 HyDE 假设答案增强检索（适合短问题/口语提问）
                </label>
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    id="kbp-test-mmr"
                    name="kb_test_mmr"
                    type="checkbox"
                    checked={testMMR}
                    onChange={(e) => setTestMMR(e.target.checked)}
                    className="accent-[#0D9468]"
                  />
                  启用 MMR 多样性去重 (λ={testMMRLambda})
                </label>
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    id="kbp-test-neighbor"
                    name="kb_test_neighbor"
                    type="checkbox"
                    checked={testNeighborWindow}
                    onChange={(e) => setTestNeighborWindow(e.target.checked)}
                    className="accent-[#0D9468]"
                  />
                  启用邻域上下文扩展（自动拼接前后切片 #k±1）
                </label>
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    id="kbp-test-scope"
                    name="kb_test_scope"
                    type="checkbox"
                    checked={testScopeOnlyCurrent}
                    onChange={(e) => setTestScopeOnlyCurrent(e.target.checked)}
                    className="accent-[#0D9468]"
                  />
                  仅检索当前知识库（取消则跨所有授权库）
                </label>
                <div className="pt-1">
                  <label htmlFor="kbp-test-tags" className="mb-1 block font-medium text-[#4E5969]">按标签过滤（逗号分隔，可选）</label>
                  <input
                    id="kbp-test-tags"
                    name="kb_test_tags"
                    value={testTags}
                    onChange={(e) => setTestTags(e.target.value)}
                    placeholder="如：差旅报销, 2026制度"
                    className="h-8 w-full rounded-lg border border-[#EAECEF] px-2.5 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1.5 border-t border-[#F2F3F5] pt-2.5">
                <div className="text-[11px] font-medium text-[#4E5969]">一键场景策略预设</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    {
                      label: '精准制度',
                      hint: '重关键词+高阈值',
                      apply: () => {
                        setTestMode('hybrid')
                        setTestVecW(0.4)
                        setTestThreshold(0.25)
                        setTestMMR(false)
                        setTestHyDE(false)
                      },
                    },
                    {
                      label: '均衡推荐',
                      hint: '混合+MMR去重',
                      apply: () => {
                        setTestMode('hybrid')
                        setTestVecW(0.65)
                        setTestThreshold(0.15)
                        setTestMMR(true)
                        setTestHyDE(false)
                      },
                    },
                    {
                      label: '语义拓展',
                      hint: '重向量+HyDE+邻域',
                      apply: () => {
                        setTestMode('hybrid')
                        setTestVecW(0.8)
                        setTestThreshold(0.1)
                        setTestMMR(true)
                        setTestHyDE(true)
                        setTestNeighborWindow(true)
                      },
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      title={preset.hint}
                      onClick={preset.apply}
                      className="rounded-lg border border-[#EAECEF] bg-[#F8F9FA] px-2 py-1.5 text-[11px] font-medium text-[#1D2129] transition hover:border-[#0D9468] hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                onClick={runRetrievalTest}
                disabled={searching}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0D9468] py-2.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                {searching ? '混合检索与精排中...' : '运行召回实测'}
              </button>
            </div>

            {/* Right Hit Results with Full Score Breakdown */}
            <div className="space-y-3 lg:col-span-8">
              {searchResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C5E6D8] bg-[#EEF7F3]/60 px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[#1D2129]">
                      执行引擎：<span className="font-mono text-[#0B7A56]">{searchResult.engine_used}</span>
                    </span>
                    {searchResult.rerank_driver && (
                      <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-violet-700">
                        精排引擎：{searchResult.rerank_driver}
                      </span>
                    )}
                    {searchResult.hyde_used && (
                      <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-amber-700">
                        HyDE ✓
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[#4E5969]">
                      命中 {searchResult.items.length} 条 · 耗时 {searchResult.latency_ms}ms
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const payload = {
                          query,
                          params: {
                            dept: testDept,
                            mode: testMode,
                            top_k: testTopK,
                            vector_weight: testVecW,
                            threshold: testThreshold,
                            mmr: testMMR,
                            rerank: testRerankMode,
                            hyde: testHyDE,
                            neighbor_window: testNeighborWindow ? 1 : 0,
                          },
                          engine_used: searchResult.engine_used,
                          rerank_driver: searchResult.rerank_driver || '',
                          latency_ms: searchResult.latency_ms,
                          hit_count: searchResult.items.length,
                          hits: searchResult.items.map((h, idx) => ({
                            rank: idx + 1,
                            title: h.title,
                            heading_path: h.heading_path,
                            match_type: h.match_type,
                            score: Number(h.score.toFixed(4)),
                            vector_score: Number(h.vector_score.toFixed(4)),
                            keyword_score: Number(h.keyword_score.toFixed(4)),
                            rrf_score: Number(h.rrf_score.toFixed(4)),
                            rerank_score: Number(h.rerank_score.toFixed(4)),
                          })),
                        }
                        navigator.clipboard?.writeText(JSON.stringify(payload, null, 2))
                        setDiagCopied(true)
                        setTimeout(() => setDiagCopied(false), 2000)
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-white px-2 py-0.5 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                    >
                      {diagCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {diagCopied ? '已复制诊断' : '复制诊断 JSON'}
                    </button>
                  </div>
                </div>
              )}

              {!searchResult ? (
                <div className="rounded-xl border border-dashed border-[#EAECEF] bg-white py-20 text-center text-xs text-[#86909C]">
                  调整左侧参数并点击「运行召回实测」，即可直观查看每条切片的语义向量分、关键词匹配分、融合排序分、父块溯源与精排明细。
                </div>
              ) : searchResult.items.length === 0 ? (
                <div className="rounded-xl border border-[#EAECEF] bg-white py-16 text-center text-xs text-[#86909C]">
                  未命中任何片段（可能被部门 RBAC 硬隔离拦截或未达相似度阈值）。
                </div>
              ) : (
                searchResult.items.map((h, i) => (
                  <div key={h.chunk_id || i} className="space-y-2 rounded-xl border border-[#EAECEF] bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded bg-[#0D9468] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                          [{i + 1}]
                        </span>
                        <span className="font-semibold text-[#1D2129]">{h.title}</span>
                        {h.heading_path && (
                          <span className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                            § {h.heading_path}
                          </span>
                        )}
                        <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                          {h.match_type}
                        </span>
                        {h.parent_resolved && (
                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                            父块溯源 Small-to-Big
                          </span>
                        )}
                        {h.faq_boosted && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                            FAQ 优先加权
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#0B7A56]">
                        综合分 {h.score.toFixed(3)}
                      </span>
                    </div>
                    {h.image_url && (
                      <a href={h.image_url} target="_blank" rel="noreferrer" className="block">
                        <img
                          src={h.image_url}
                          alt={h.title}
                          className="max-h-44 rounded-lg border border-[#EAECEF] bg-[#FAFAFA] object-contain"
                        />
                      </a>
                    )}
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#4E5969]">{h.content}</p>
                    {h.neighbor_context && (
                      <div className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-2.5 text-[11px] leading-relaxed text-[#4E5969] whitespace-pre-wrap">
                        <div className="mb-1 font-semibold text-indigo-700">邻域扩展上下文 (#k±1)</div>
                        {h.neighbor_context}
                      </div>
                    )}
                    <div className="space-y-2 border-t border-[#F2F3F5] pt-2.5">
                      <div className="grid gap-2 sm:grid-cols-3 text-[10px]">
                        {[
                          { label: '向量语义', val: h.vector_score, color: 'bg-[#0D9468]' },
                          { label: '关键词匹配', val: h.keyword_score, color: 'bg-teal-600' },
                          { label: h.rerank_score > 0 ? 'Rerank 精排' : 'RRF 融合', val: h.rerank_score > 0 ? h.rerank_score : Math.min(1, h.rrf_score * 30), raw: h.rerank_score > 0 ? h.rerank_score : h.rrf_score, color: 'bg-violet-600' },
                        ].map((m) => (
                          <div key={m.label} className="space-y-0.5">
                            <div className="flex items-center justify-between font-mono text-[#86909C]">
                              <span>{m.label}</span>
                              <span className="text-[#1D2129]">{(m.raw ?? m.val).toFixed(3)}</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F2F3F5]">
                              <div
                                className={`h-full rounded-full ${m.color}`}
                                style={{ width: `${Math.min(100, Math.max(4, Math.round(m.val * 100)))}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#86909C]">
                        <span>知识库：{h.kb_name} · doc_id: {h.document_id}</span>
                        {h.document_id && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDoc({
                                id: h.document_id,
                                kb_id: h.kb_id || selectedKB.id,
                                filename: h.title,
                                doc_type: 'document',
                                parser_used: '',
                                chunk_count: 0,
                                vector_count: 0,
                                char_count: 0,
                                status: 'indexed',
                                created_at: '',
                              } as KBDocItem)
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[#C5E6D8] bg-[#F6FBF9] px-2 py-0.5 font-sans text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                          >
                            <Eye className="h-3 w-3" />
                            阅读原文
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: CHUNKING & RETRIEVAL SETTINGS + LIVE CHUNKING DEBUGGER */}
        {detailTab === 'settings' && (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Settings Form */}
            <div className="space-y-4 rounded-xl border border-[#EAECEF] bg-white p-5 text-xs lg:col-span-6">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] pb-3">
                <span className="text-sm font-semibold text-[#1D2129]">知识库快捷配置</span>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => openEditWizard(selectedKB)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#EEF7F3] px-2.5 py-1 text-[11px] font-medium text-[#0B7A56] hover:bg-[#DFF0E8]"
                  >
                    <Settings2 className="h-3 w-3" />
                    打开 10 标签完整设置向导
                  </button>
                  <button
                    onClick={() => deleteKB(selectedKB.id)}
                    className="text-rose-600 hover:underline"
                  >
                    删除该知识库
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="kbp-cfg-name" className="mb-1 block font-medium text-[#4E5969]">知识库名称</label>
                  <input
                    id="kbp-cfg-name"
                    name="kb_cfg_name"
                    value={cfgForm.name || ''}
                    onChange={(e) => setCfgForm({ ...cfgForm, name: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                  />
                </div>
                <div>
                  <label htmlFor="kbp-cfg-type" className="mb-1 block font-medium text-[#4E5969]">知识库类型</label>
                  <select
                    id="kbp-cfg-type"
                    name="kb_cfg_type"
                    value={cfgForm.kb_type || 'document'}
                    onChange={(e) => setCfgForm({ ...cfgForm, kb_type: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[#1D2129]"
                  >
                    <option value="document">文档知识库 (Header-Aware 切片)</option>
                    <option value="faq">FAQ 问答库 (1.25x 精准优先)</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="mb-1.5 block font-medium text-[#4E5969]">部门硬隔离可见范围 (SQL RBAC)</div>
                <OrgPickerField
                  mode="departments"
                  departments={departments}
                  selectedDepartmentIds={cfgForm.allowed_dept_ids || ['dept-root']}
                  onChange={(sel) =>
                    setCfgForm({
                      ...cfgForm,
                      allowed_dept_ids: sel.departmentIds.length > 0 ? sel.departmentIds : ['dept-root'],
                    })
                  }
                  modalTitle="选择可访问该知识库的部门"
                  modalSubtitle="仅所选部门（含子部门）成员可通过检索或对话访问此知识库文档"
                />
              </div>

              <div className="grid grid-cols-2 gap-4 rounded-xl border border-[#F2F3F5] bg-[#FAFAFB] p-3.5">
                <div>
                  <div className="mb-1 flex justify-between font-medium text-[#4E5969]">
                    <label htmlFor="kbp-cfg-chunk-size">切片大小 (Chunk Size)</label>
                    <span className="font-mono text-[#0B7A56]">{cfgForm.chunk_size || 600} 字</span>
                  </div>
                  <input
                    id="kbp-cfg-chunk-size"
                    name="kb_cfg_chunk_size"
                    type="range"
                    min={200}
                    max={1500}
                    step={50}
                    value={cfgForm.chunk_size || 600}
                    onChange={(e) => setCfgForm({ ...cfgForm, chunk_size: Number(e.target.value) })}
                    className="w-full accent-[#0D9468]"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between font-medium text-[#4E5969]">
                    <label htmlFor="kbp-cfg-chunk-overlap">重叠窗口 (Overlap)</label>
                    <span className="font-mono text-[#0B7A56]">{cfgForm.chunk_overlap || 100} 字</span>
                  </div>
                  <input
                    id="kbp-cfg-chunk-overlap"
                    name="kb_cfg_chunk_overlap"
                    type="range"
                    min={0}
                    max={300}
                    step={20}
                    value={cfgForm.chunk_overlap || 100}
                    onChange={(e) => setCfgForm({ ...cfgForm, chunk_overlap: Number(e.target.value) })}
                    className="w-full accent-[#0D9468]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="kbp-cfg-retrieval" className="mb-1 block font-medium text-[#4E5969]">默认检索模式</label>
                  <select
                    id="kbp-cfg-retrieval"
                    name="kb_cfg_retrieval_mode"
                    value={cfgForm.retrieval_mode || 'hybrid'}
                    onChange={(e) => setCfgForm({ ...cfgForm, retrieval_mode: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 text-[#1D2129]"
                  >
                    <option value="hybrid">混合 (RRF)</option>
                    <option value="vector">纯语义向量</option>
                    <option value="keyword">纯中文关键词</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="kbp-cfg-parser" className="mb-1 block font-medium text-[#4E5969]">文档解析器</label>
                  <select
                    id="kbp-cfg-parser"
                    name="kb_cfg_parser_driver"
                    value={cfgForm.parser_driver || 'weknora-docreader'}
                    onChange={(e) => setCfgForm({ ...cfgForm, parser_driver: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 text-[#1D2129]"
                  >
                    <option value="weknora-docreader">内置多格式文档解析引擎</option>
                    <option value="mineru">MinerU (OCR 扫描件)</option>
                    <option value="docling">Docling</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="kbp-cfg-embedding" className="mb-1 block font-medium text-[#4E5969]">Embedding 模型</label>
                  <input
                    id="kbp-cfg-embedding"
                    name="kb_cfg_embedding_model"
                    value={cfgForm.embedding_model || 'text-embedding-3-small'}
                    onChange={(e) => setCfgForm({ ...cfgForm, embedding_model: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="kbp-cfg-faq-boost" className="mb-1 block font-medium text-[#4E5969]">FAQ 精准加权系数</label>
                  <input
                    id="kbp-cfg-faq-boost"
                    name="kb_cfg_faq_boost"
                    type="number"
                    step="0.05"
                    value={cfgForm.faq_score_boost ?? 1.25}
                    onChange={(e) => setCfgForm({ ...cfgForm, faq_score_boost: parseFloat(e.target.value) || 1.25 })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </div>
                <div>
                  <label htmlFor="kbp-cfg-ext-ds" className="mb-1 block font-medium text-[#4E5969]">外接 RAGFlow Dataset ID（可选）</label>
                  <input
                    id="kbp-cfg-ext-ds"
                    name="kb_cfg_external_dataset_id"
                    value={cfgForm.external_dataset_id || ''}
                    onChange={(e) => setCfgForm({ ...cfgForm, external_dataset_id: e.target.value })}
                    placeholder="切 RAGFlow 插件时按库映射"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <label className="flex items-center gap-2 font-medium text-[#1D2129]">
                  <input
                    id="kbp-cfg-mmr"
                    name="kb_cfg_mmr_enabled"
                    type="checkbox"
                    checked={cfgForm.mmr_enabled ?? true}
                    onChange={(e) => setCfgForm({ ...cfgForm, mmr_enabled: e.target.checked })}
                    className="accent-[#0D9468]"
                  />
                  开启 MMR 多样性去重
                </label>
                <label className="flex items-center gap-2 font-medium text-[#1D2129]">
                  <input
                    id="kbp-cfg-rerank"
                    name="kb_cfg_rerank_enabled"
                    type="checkbox"
                    checked={cfgForm.rerank_enabled ?? false}
                    onChange={(e) => setCfgForm({ ...cfgForm, rerank_enabled: e.target.checked })}
                    className="accent-[#0D9468]"
                  />
                  开启外部 Rerank 精排
                </label>
              </div>

              <button
                onClick={saveKBSettings}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-5 py-2 font-medium text-white hover:bg-[#0B7A56]"
              >
                <Save className="h-3.5 w-3.5" />
                保存知识库配置
              </button>
            </div>

            {/* Right: Live Chunking Debugger */}
            <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-5 text-xs lg:col-span-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold text-[#1D2129]">
                  <Scissors className="h-4 w-4 text-[#0B7A56]" />
                  实时分段预览调试器
                </div>
                <button
                  onClick={runChunkPreview}
                  className="rounded-lg bg-[#EEF7F3] px-3 py-1.5 font-medium text-[#0B7A56] hover:bg-[#DFF0E8]"
                >
                  预览当前滑块切分效果
                </button>
              </div>
              <textarea
                id="kbp-chunk-preview-sample"
                name="kb_chunk_preview_sample"
                aria-label="实时切片预览示例文本"
                rows={5}
                value={previewSample}
                onChange={(e) => setPreviewSample(e.target.value)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] p-2.5 font-mono text-[11px] text-[#1D2129]"
              />
              {previewHeadings.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-[#86909C]">自动提取目录 TOC：</span>
                  {previewHeadings.map((h) => (
                    <span key={h} className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                      {h}
                    </span>
                  ))}
                </div>
              )}
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {previewChunks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#E5E7EB] py-8 text-center text-[#86909C]">
                    调整左侧「切片大小 / 重叠窗口」滑块后点击上方预览按钮，立即查看带「# 章节面包屑」的真实切分效果。
                  </div>
                ) : (
                  previewChunks.map((ch) => (
                    <div key={ch.chunk_index} className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-3">
                      <div className="mb-1 flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-[#0B7A56]">
                          Chunk #{ch.chunk_index} · {ch.heading_path || '正文'}
                        </span>
                        <span className="font-mono text-[#86909C]">{ch.char_count} 字符</span>
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-[#4E5969]">
                        {ch.content}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: RERANK & RAGFLOW PLUGINS */}
        {detailTab === 'plugins' && renderPluginsPanel()}

        {/* ==================== CHUNK INSPECTOR MODAL ==================== */}
        {inspectDoc && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
            <div className="flex h-[84vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#1D2129]">切片浏览器 · {inspectDoc.filename}</h3>
                  <p className="text-[11px] text-[#86909C]">
                    共 {chunks.length} 个切片；支持在线修改正文（保存后自动重新向量化）、启用/禁用或删除噪点切片
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="关闭切片浏览器"
                  onClick={() => {
                    setInspectDoc(null)
                    setChunkSearch('')
                    setChunkStatusFilter('all')
                    setChunkTypeFilter('all')
                  }}
                  className="text-[#86909C] hover:text-[#1D2129]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {(() => {
                const kw = chunkSearch.trim().toLowerCase()
                const enabledCnt = chunks.filter((c) => c.enabled).length
                const disabledCnt = chunks.length - enabledCnt
                const filteredChunks = chunks.filter((c) => {
                  if (chunkStatusFilter === 'enabled' && !c.enabled) return false
                  if (chunkStatusFilter === 'disabled' && c.enabled) return false
                  if (chunkTypeFilter !== 'all' && (c.chunk_type || 'text') !== chunkTypeFilter) return false
                  if (!kw) return true
                  return (
                    (c.content || '').toLowerCase().includes(kw) ||
                    (c.heading_path || '').toLowerCase().includes(kw) ||
                    String(c.chunk_index).includes(kw)
                  )
                })
                return (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-white px-5 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#86909C]" />
                          <input
                            id="kb-chunk-search"
                            name="kb_chunk_search"
                            aria-label="按关键词或章节筛选切片"
                            value={chunkSearch}
                            onChange={(e) => setChunkSearch(e.target.value)}
                            placeholder="搜索切片正文、章节或序号..."
                            className="h-7 w-56 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] pr-2.5 pl-8 text-xs text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                          />
                        </div>
                        <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-[11px]">
                          {[
                            { id: 'all', label: `全部 (${chunks.length})` },
                            { id: 'enabled', label: `已启用 (${enabledCnt})` },
                            { id: 'disabled', label: `已停用 (${disabledCnt})` },
                          ].map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => setChunkStatusFilter(st.id as any)}
                              className={`rounded-md px-2 py-0.5 font-medium transition ${
                                chunkStatusFilter === st.id
                                  ? 'bg-white text-[#0B7A56] shadow-2xs'
                                  : 'text-[#4E5969] hover:text-[#1D2129]'
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                        <select
                          id="kb-chunk-type-filter"
                          name="kb_chunk_type_filter"
                          aria-label="按切片类型筛选"
                          value={chunkTypeFilter}
                          onChange={(e) => setChunkTypeFilter(e.target.value)}
                          className="h-7 rounded-lg border border-[#E5E7EB] bg-white px-2 text-[11px] text-[#4E5969] focus:border-[#0D9468] focus:outline-none"
                        >
                          <option value="all">全部类型</option>
                          <option value="text">正文切片</option>
                          <option value="parent">父段落</option>
                          <option value="child">子切片</option>
                          <option value="image">图文图片</option>
                          <option value="question">关联问法</option>
                        </select>
                      </div>
                      <span className="text-[11px] text-[#86909C]">
                        显示 <strong className="text-[#1D2129]">{filteredChunks.length}</strong> / {chunks.length} 个切片
                      </span>
                    </div>
                    <div className="flex-1 space-y-3 overflow-y-auto bg-[#F5F7FA] p-5 text-xs">
                      {filteredChunks.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white py-14 text-center text-xs text-[#86909C]">
                          未找到匹配的切片内容
                          {(chunkSearch || chunkStatusFilter !== 'all' || chunkTypeFilter !== 'all') && (
                            <button
                              type="button"
                              onClick={() => {
                                setChunkSearch('')
                                setChunkStatusFilter('all')
                                setChunkTypeFilter('all')
                              }}
                              className="ml-2 font-medium text-[#0B7A56] hover:underline"
                            >
                              清空筛选
                            </button>
                          )}
                        </div>
                      ) : (
                        filteredChunks.map((ch) => {
                  const isEditing = editingChunkId === ch.id
                  return (
                    <div
                      key={ch.id}
                      className={`rounded-xl border bg-white p-4 ${
                        ch.enabled ? 'border-[#E5E7EB]' : 'border-dashed border-amber-300 opacity-70'
                      }`}
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B7A56]">
                            #{ch.chunk_index}
                          </span>
                          {ch.chunk_type && ch.chunk_type !== 'text' && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                ch.chunk_type === 'parent'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : ch.chunk_type === 'child'
                                    ? 'bg-sky-50 text-sky-700'
                                    : ch.chunk_type === 'image'
                                      ? 'bg-rose-50 text-rose-700'
                                      : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {ch.chunk_type === 'parent'
                                ? '父段落'
                                : ch.chunk_type === 'child'
                                  ? '子切片'
                                  : ch.chunk_type === 'image'
                                    ? '图文图片'
                                    : ch.chunk_type === 'question'
                                      ? '关联问法'
                                      : ch.chunk_type}
                            </span>
                          )}
                          {ch.heading_path && (
                            <span className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                              § {ch.heading_path}
                            </span>
                          )}
                          <span
                            title={
                              ch.chunk_type === 'parent'
                                ? '父子分层容器：不单独生成向量，由子切片命中后自动回溯完整父段落上下文'
                                : undefined
                            }
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              ch.chunk_type === 'parent'
                                ? 'bg-indigo-50 text-indigo-700'
                                : ch.has_vector
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {ch.chunk_type === 'parent' ? '父块容器' : ch.has_vector ? '已索引 ✓' : '待索引'}
                          </span>
                          <span className="font-mono text-[10px] text-[#86909C]">{ch.char_count} 字</span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <button
                            onClick={() => saveChunkEdit(ch, ch.content, !ch.enabled)}
                            className="text-[11px] text-[#4E5969] hover:text-[#0B7A56]"
                          >
                            {ch.enabled ? '停用切片' : '重新启用'}
                          </button>
                          <button
                            onClick={() => {
                              setEditingChunkId(ch.id)
                              setEditingChunkText(ch.content)
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0B7A56] hover:underline"
                          >
                            <Edit3 className="h-3 w-3" />
                            编辑
                          </button>
                          <button
                            onClick={() => deleteChunk(ch)}
                            className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:underline"
                          >
                            <Trash2 className="h-3 w-3" />
                            删除
                          </button>
                        </div>
                      </div>

                      {isEditing ? (
                        <div className="space-y-2">
                          <textarea
                            id="kbp-edit-chunk-text"
                            name="kb_edit_chunk_text"
                            aria-label="编辑切片正文"
                            rows={4}
                            value={editingChunkText}
                            onChange={(e) => setEditingChunkText(e.target.value)}
                            className="w-full rounded-lg border border-[#0D9468] p-2.5 text-xs text-[#1D2129]"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              onClick={() => setEditingChunkId(null)}
                              className="rounded-lg border border-[#E5E7EB] px-3 py-1 text-xs text-[#4E5969]"
                            >
                              取消
                            </button>
                            <button
                              onClick={() => saveChunkEdit(ch, editingChunkText, ch.enabled)}
                              className="rounded-lg bg-[#0D9468] px-3 py-1 text-xs font-medium text-white"
                            >
                              保存并重算向量
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {ch.context_header && (
                            <div className="rounded bg-[#FAFAFA] px-2.5 py-1 text-[10px] text-[#86909C]">
                              上下文面包屑：{ch.context_header}
                            </div>
                          )}
                          {ch.image_url && (
                            <a href={ch.image_url} target="_blank" rel="noreferrer" className="inline-block">
                              <img
                                src={ch.image_url}
                                alt={`chunk-${ch.chunk_index}`}
                                className="max-h-48 rounded-lg border border-[#EAECEF] bg-[#FAFAFA] object-contain"
                              />
                            </a>
                          )}
                          <div className="whitespace-pre-wrap leading-relaxed text-[#4E5969]">{ch.content}</div>
                        </div>
                      )}
                    </div>
                  )
                })
                      )}
                    </div>
                  </>
                )
              })()}
            </div>
          </div>
        )}

        {/* ==================== PASTE DOC MODAL ==================== */}
        {showPasteDoc && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-xl rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <h3 className="text-sm font-semibold text-[#1D2129]">粘贴新建 Markdown 文档</h3>
                <button type="button" aria-label="关闭粘贴新建文档弹窗" onClick={() => setShowPasteDoc(false)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <input
                  id="kbp-paste-filename"
                  name="kb_paste_filename"
                  aria-label="粘贴文档名称"
                  value={docFilename}
                  onChange={(e) => setDocFilename(e.target.value)}
                  placeholder="文档名称（如：2026采购合规制度.md）"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                />
                <textarea
                  id="kbp-paste-content"
                  name="kb_paste_content"
                  aria-label="粘贴 Markdown 原文"
                  rows={8}
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  placeholder="粘贴含 # / ## 标题层级的 Markdown 原文，将自动按本库设置的切片与重叠窗口切分并 1024 维向量化..."
                  className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono text-[#1D2129]"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
                <button onClick={() => setShowPasteDoc(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]">
                  取消
                </button>
                <button onClick={uploadPasteDoc} className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white">
                  切片并入库
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== URL IMPORT MODAL (SSRF-GUARDED) ==================== */}
        {showURLModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-lg rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#1D2129]">网页 URL 安全抓取导入</h3>
                  <p className="text-[11px] text-[#86909C]">
                    自动拦截内网/云元数据 SSRF 地址，正文去噪转 Markdown 并完成标题重叠切片 + 向量化
                  </p>
                </div>
                <button type="button" aria-label="关闭网页抓取导入弹窗" onClick={() => setShowURLModal(false)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div>
                  <label htmlFor="kbp-import-url" className="mb-1 block font-medium text-[#4E5969]">目标公开网页 URL *</label>
                  <input
                    id="kbp-import-url"
                    name="kb_import_url"
                    value={importURL}
                    onChange={(e) => setImportURL(e.target.value)}
                    placeholder="https://docs.example.com/policy"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="kbp-import-url-tags" className="mb-1 block font-medium text-[#4E5969]">文档标签（逗号分隔，可选）</label>
                  <input
                    id="kbp-import-url-tags"
                    name="kb_import_url_tags"
                    value={importURLTags}
                    onChange={(e) => setImportURLTags(e.target.value)}
                    placeholder="官方文档, 2026"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
                <button onClick={() => setShowURLModal(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                  取消
                </button>
                <button
                  disabled={importingURL || !importURL.trim()}
                  onClick={async () => {
                    setImportingURL(true)
                    try {
                      const tags = importURLTags
                        .split(/[,，]/)
                        .map((x) => x.trim())
                        .filter(Boolean)
                      const res = await apiJSON<{ filename: string; chars: number }>(
                        `/api/v1/knowledge-bases/${selectedKB.id}/import-url`,
                        { method: 'POST', body: JSON.stringify({ url: importURL.trim(), tags }) },
                      )
                      setShowURLModal(false)
                      setImportURL('')
                      setImportURLTags('')
                      notify(`网页抓取入库成功：${res.filename} (${res.chars} 字)`)
                      loadDocs(selectedKB.id)
                      refreshKBs()
                    } catch (e: any) {
                      notify(`抓取失败或被安全拦截：${e.message}`)
                    } finally {
                      setImportingURL(false)
                    }
                  }}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  {importingURL ? '安全抓取解析中...' : '抓取并切片入库'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== DOCUMENT TAGS MODAL ==================== */}
        {tagEditDoc && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
            <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <h3 className="text-sm font-semibold text-[#1D2129]">编辑文档标签 · {tagEditDoc.filename}</h3>
                <button type="button" aria-label="关闭编辑文档标签弹窗" onClick={() => setTagEditDoc(null)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-5 text-xs">
                <label htmlFor="kbp-doc-tags-input" className="mb-1 block font-medium text-[#4E5969]">标签（逗号分隔）</label>
                <input
                  id="kbp-doc-tags-input"
                  name="kb_doc_tags_input"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  placeholder="财务制度, 2026新版, 全员必读"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3">
                <button onClick={() => setTagEditDoc(null)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                  取消
                </button>
                <button
                  onClick={async () => {
                    const tags = tagInput
                      .split(/[,，]/)
                      .map((x) => x.trim())
                      .filter(Boolean)
                    await apiJSON(`/api/v1/knowledge-bases/${selectedKB.id}/documents/${tagEditDoc.id}/tags`, {
                      method: 'PUT',
                      body: JSON.stringify({ tags }),
                    })
                    setTagEditDoc(null)
                    notify('文档标签已更新')
                    loadDocs(selectedKB.id)
                  }}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white"
                >
                  保存标签
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== ONE-CLICK RE-CHUNK MODAL ==================== */}
        {rechunkDoc && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
            <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <h3 className="text-sm font-semibold text-[#1D2129]">按新参数一键重切 · {rechunkDoc.filename}</h3>
                <button type="button" aria-label="关闭一键重切弹窗" onClick={() => setRechunkDoc(null)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="kbp-rechunk-size" className="mb-1 block font-medium text-[#4E5969]">切片字数</label>
                    <input
                      id="kbp-rechunk-size"
                      name="kb_rechunk_size"
                      type="number"
                      value={rechunkSize}
                      onChange={(e) => setRechunkSize(Number(e.target.value) || 600)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="kbp-rechunk-overlap" className="mb-1 block font-medium text-[#4E5969]">重叠字数</label>
                    <input
                      id="kbp-rechunk-overlap"
                      name="kb_rechunk_overlap"
                      type="number"
                      value={rechunkOverlap}
                      onChange={(e) => setRechunkOverlap(Number(e.target.value) || 100)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="kbp-rechunk-sep" className="mb-1 block font-medium text-[#4E5969]">
                    自定义分隔符（选填，如 <code>---</code> 或 <code>\n\n</code>；留空则按 Markdown 标题切分）
                  </label>
                  <input
                    id="kbp-rechunk-sep"
                    name="kb_rechunk_sep"
                    value={rechunkSep}
                    onChange={(e) => setRechunkSep(e.target.value)}
                    placeholder="---"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3">
                <button onClick={() => setRechunkDoc(null)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                  取消
                </button>
                <button
                  disabled={rechunking}
                  onClick={async () => {
                    setRechunking(true)
                    try {
                      const res = await apiJSON<{ chunk_count: number }>(
                        `/api/v1/knowledge-bases/${selectedKB.id}/documents/${rechunkDoc.id}/rechunk`,
                        {
                          method: 'POST',
                          body: JSON.stringify({
                            chunk_size: rechunkSize,
                            chunk_overlap: rechunkOverlap,
                            custom_separator: rechunkSep,
                          }),
                        },
                      )
                      setRechunkDoc(null)
                      notify(`文档一键重切完成：生成 ${res.chunk_count} 个新切片并已重新向量化`)
                      loadDocs(selectedKB.id)
                      refreshKBs()
                    } finally {
                      setRechunking(false)
                    }
                  }}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  {rechunking ? '重切向量化中...' : '立即重切'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== MOVE / COPY DOCS ACROSS KBS MODAL ==================== */}
        {showMoveDocsModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#1D2129]">跨知识库移动 / 复制（已选 {selectedDocIds.length} 篇）</h3>
                  <p className="text-[11px] text-[#86909C]">事务级迁移文档与已有向量索引，零重解析、零模型 Token 费用</p>
                </div>
                <button type="button" aria-label="关闭跨库移动弹窗" onClick={() => setShowMoveDocsModal(false)} className="text-[#86909C] hover:text-[#1D2129]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4 p-5 text-xs">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setMoveMode('move')}
                    className={`flex-1 rounded-lg border px-3 py-2 text-left transition ${
                      moveMode === 'move'
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] text-[#4E5969]'
                    }`}
                  >
                    <div className="font-semibold">无损移动</div>
                    <div className="mt-0.5 text-[10px] opacity-80">从当前库迁出，适合纠正传错部门库</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoveMode('copy')}
                    className={`flex-1 rounded-lg border px-3 py-2 text-left transition ${
                      moveMode === 'copy'
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] text-[#4E5969]'
                    }`}
                  >
                    <div className="font-semibold">跨库复制</div>
                    <div className="mt-0.5 text-[10px] opacity-80">保留原库副本，在另一部门库同步复用</div>
                  </button>
                </div>
                <div>
                  <label htmlFor="kbp-move-target-select" className="mb-1.5 block font-medium text-[#4E5969]">
                    选择目标知识库
                  </label>
                  <select
                    id="kbp-move-target-select"
                    name="move_target_kb_id"
                    value={moveTargetKBId}
                    onChange={(e) => setMoveTargetKBId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                  >
                    <option value="">-- 请选择目标知识库 --</option>
                    {kbs
                      .filter((k) => k.id !== selectedKB.id)
                      .map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.name}（{k.doc_count} 篇文档）
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setShowMoveDocsModal(false)}
                  className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969] hover:bg-[#F7F8FA]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={batchBusy || !moveTargetKBId}
                  onClick={applyMoveOrCopyDocs}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  {batchBusy ? '处理中...' : moveMode === 'move' ? '确认无损移动' : '确认跨库复制'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== BATCH TAG MODAL ==================== */}
        {showBatchTagModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-md rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#1D2129]">批量文档标签（已选 {selectedDocIds.length} 篇）</h3>
                  <p className="text-[11px] text-[#86909C]">用逗号或空格分隔多个标签，便于 Agent 与检索台按标签精准隔离</p>
                </div>
                <button type="button" aria-label="关闭批量标签弹窗" onClick={() => setShowBatchTagModal(false)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setBatchTagMode('append')}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium ${
                      batchTagMode === 'append'
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] text-[#4E5969]'
                    }`}
                  >
                    追加合并标签
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchTagMode('replace')}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium ${
                      batchTagMode === 'replace'
                        ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                        : 'border-[#E5E7EB] text-[#4E5969]'
                    }`}
                  >
                    全量覆写标签
                  </button>
                </div>
                <input
                  id="kbp-batch-tag-input"
                  name="kb_batch_tag_input"
                  aria-label="批量文档标签"
                  value={batchTagInput}
                  onChange={(e) => setBatchTagInput(e.target.value)}
                  placeholder="例如：2026新规, 财务制度, 必读"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
                <button
                  onClick={() => setShowBatchTagModal(false)}
                  className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
                >
                  取消
                </button>
                <button
                  disabled={batchBusy}
                  onClick={applyBatchTags}
                  className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                >
                  {batchBusy ? '保存中...' : '确认应用'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== FAQ IMPORT MODAL ==================== */}
        {showFAQModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-xl rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#1D2129]">批量导入企业 FAQ 问答对</h3>
                  <p className="text-[11px] text-[#86909C]">支持 `Q: / A:` 文本格式或两列 CSV（`问题,答案`），命中时享有 1.25x 优先加权</p>
                </div>
                <button type="button" aria-label="关闭 FAQ 导入弹窗" onClick={() => setShowFAQModal(false)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <input
                  id="kbp-faq-filename"
                  name="kb_faq_filename"
                  aria-label="FAQ 批次名称"
                  value={faqFilename}
                  onChange={(e) => setFaqFilename(e.target.value)}
                  placeholder="批次名称"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                />
                <textarea
                  id="kbp-faq-raw-text"
                  name="kb_faq_raw_text"
                  aria-label="FAQ 批量导入正文"
                  rows={8}
                  value={faqRawText}
                  onChange={(e) => setFaqRawText(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono text-[#1D2129]"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
                <button onClick={() => setShowFAQModal(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]">
                  取消
                </button>
                <button onClick={importFAQ} className="rounded-lg bg-[#0D9468] px-4 py-1.5 text-xs font-medium text-white">
                  解析并向量化导入
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Document Online Reader Drawer (Markdown + Mermaid + TOC + Archived Images) */}
        {previewDoc && (
          <Suspense fallback={null}>
            <DocumentPreviewDrawer
              kbId={previewDoc.kb_id || selectedKB.id}
              docId={previewDoc.id}
              canManageDocs={isAdmin}
              onClose={() => setPreviewDoc(null)}
              onUpdated={() => {
                loadDocs(selectedKB.id)
                refreshKBs()
              }}
              onOpenChunks={() => {
                const target = previewDoc
                setPreviewDoc(null)
                openChunkInspector(target)
              }}
              onOpenRechunk={() => {
                const target = previewDoc
                setPreviewDoc(null)
                setRechunkDoc(target)
                setRechunkSize(selectedKB.chunk_size || 600)
                setRechunkOverlap(selectedKB.chunk_overlap || 100)
                setRechunkSep(target.custom_separator || '')
              }}
            />
          </Suspense>
        )}

        {/* 10-Tab Knowledge Base Edit Wizard Modal */}
        {healthModalOpen && (
          <Suspense fallback={null}>
            <KBHealthModal
              kbId={selectedKB.id}
              kbName={selectedKB.name}
              open={healthModalOpen}
              onClose={() => setHealthModalOpen(false)}
              onReindex={() => reindexVectors(selectedKB.id)}
            />
          </Suspense>
        )}
        {wizardOpen && (
          <Suspense fallback={null}>
            <KnowledgeBaseWizardModal
              open={wizardOpen}
              mode={wizardMode}
              initialKB={wizardKB}
              models={models}
              departments={departments}
              currentUserRole={currentUserRole}
              onClose={() => setWizardOpen(false)}
              onSaved={() => {
                notify(wizardMode === 'create' ? '知识库创建成功' : '知识库 10 项全量配置已更新')
                refreshKBs()
                onReloadGlobal?.()
              }}
            />
          </Suspense>
        )}
      </div>
    )
  }

  // ==================== VIEW 1: KNOWLEDGE BASES LIST GRID (DESIGN_SYSTEM.md §4.3) ====================
  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 px-6 py-6 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#18181B]">知识库</h1>
          <p className="max-w-2xl text-[13px] text-[#71717A]">
            上传并管理公司文档、制度与常见问题，按部门权限自动隔离。
          </p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#EEF7F3] px-3 py-1.5 text-xs font-medium text-[#0B7A56]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={openPermissionMatrix}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB]"
            >
              <Lock className="h-3.5 w-3.5 text-[#0D9468]" />
              权限矩阵
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setGapDrawerOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-amber-300 hover:bg-amber-50/50"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              知识盲区
              {gapCount > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0 text-[10px] font-semibold text-white">
                  {gapCount}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowGlobalPlugins((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-[12.5px] font-medium shadow-2xs transition ${
              showGlobalPlugins
                ? 'border-[#0D9468]/40 bg-[#EEF7F3] text-[#0B7A56]'
                : 'border-black/[0.09] bg-white text-[#3F3F46] hover:border-black/[0.16] hover:bg-[#FAFAFB]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            检索设置
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => reindexVectors()}
              disabled={reindexing}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-black/[0.09] bg-white px-3.5 text-[12.5px] font-medium text-[#3F3F46] shadow-2xs transition hover:border-black/[0.16] hover:bg-[#FAFAFB] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
              {reindexing ? '向量化中...' : '全库重索引'}
            </button>
          )}
          <button
            type="button"
            onClick={openCreateWizard}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0D9468] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#0A7C57]"
          >
            <Plus className="h-3.5 w-3.5" />
            新建知识库
          </button>
        </div>
      </div>

      {showGlobalPlugins && renderPluginsPanel()}

      {/* Clean Filter, Favorites & Sort Bar */}
      {(() => {
        const companyCount = kbs.filter((k) => (k.allowed_dept_ids || []).includes('dept-root')).length
        const deptCount = kbs.length - companyCount
        const favCount = kbs.filter((k) => favKbIds.includes(k.id)).length
        const kw = kbKeyword.trim().toLowerCase()
        const visibleKBs = kbs
          .filter((k) => {
            if (kbScopeTab === 'fav' && !favKbIds.includes(k.id)) return false
            if (kbScopeTab === 'company' && !(k.allowed_dept_ids || []).includes('dept-root')) return false
            if (kbScopeTab === 'dept' && (k.allowed_dept_ids || []).includes('dept-root')) return false
            if (kw && !k.name.toLowerCase().includes(kw) && !(k.description || '').toLowerCase().includes(kw)) {
              return false
            }
            return true
          })
          .sort((a, b) => {
            if (kbSortBy === 'docs') return (b.doc_count || 0) - (a.doc_count || 0)
            if (kbSortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN')
            const fa = favKbIds.includes(a.id) ? 1 : 0
            const fb = favKbIds.includes(b.id) ? 1 : 0
            if (fa !== fb) return fb - fa
            return (b.doc_count || 0) - (a.doc_count || 0)
          })

        return (
          <>
            {reviewRadar && (reviewRadar.overdue_count > 0 || reviewRadar.due_soon_count > 0) && (
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    <span>企业制度复核提醒</span>
                    {reviewRadar.overdue_count > 0 && (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10.5px] font-medium text-rose-700">
                        已超期 {reviewRadar.overdue_count} 篇
                      </span>
                    )}
                    {reviewRadar.due_soon_count > 0 && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
                        30 日内到期 {reviewRadar.due_soon_count} 篇
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-amber-800/80">
                    及时复核可防止旧报销/人事制度误导员工问答
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {reviewRadar.items.slice(0, 6).map((item) => (
                    <div
                      key={`${item.kb_id}-${item.doc_id}`}
                      className="inline-flex items-center gap-2 rounded-lg border border-amber-200/70 bg-white px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedKbId(item.kb_id)
                          setDetailTab('docs')
                        }}
                        className="max-w-[200px] truncate font-medium text-[#18181B] hover:text-[#0B7A56]"
                        title={`${item.kb_name} · ${item.filename}`}
                      >
                        {item.filename}
                      </button>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          item.status === 'overdue'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {item.status === 'overdue' ? `超期 ${Math.abs(item.days_left)} 天` : `${item.days_left} 天后到期`}
                      </span>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => quickRenewRadarDoc(item.kb_id, item.doc_id, item.filename)}
                          className="rounded-md bg-[#EEF7F3] px-1.5 py-0.5 text-[10.5px] font-medium text-[#0B7A56] hover:bg-[#D9EFE5]"
                        >
                          已复核
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-black/[0.07] bg-[#F8F9FA] p-1 text-xs">
                {[
                  { id: 'all' as const, label: '全部', count: kbs.length },
                  { id: 'fav' as const, label: '收藏', count: favCount },
                  { id: 'company' as const, label: '全公司', count: companyCount },
                  { id: 'dept' as const, label: '部门专属', count: deptCount },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setKbScopeTab(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                      kbScopeTab === t.id
                        ? 'bg-white text-[#0B7A56] shadow-2xs'
                        : 'text-[#52525B] hover:text-[#18181B]'
                    }`}
                  >
                    <span>{t.label}</span>
                    <span className="text-[10.5px] opacity-70">{t.count}</span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
                  <input
                    id="kb-list-search"
                    name="kb_list_search"
                    aria-label="搜索知识库"
                    value={kbKeyword}
                    onChange={(e) => setKbKeyword(e.target.value)}
                    placeholder="搜索知识库..."
                    className="h-8 w-44 rounded-lg border border-black/[0.09] bg-white pl-8 pr-2.5 text-xs text-[#18181B] outline-none focus:border-[#0D9468]"
                  />
                </div>
                <select
                  id="kb-list-sort"
                  name="kb_list_sort"
                  aria-label="知识库排序方式"
                  value={kbSortBy}
                  onChange={(e) => setKbSortBy(e.target.value as any)}
                  className="h-8 rounded-lg border border-black/[0.09] bg-white px-2.5 text-xs text-[#52525B] outline-none focus:border-[#0D9468]"
                >
                  <option value="recent">排序 · 默认优先</option>
                  <option value="docs">排序 · 文档最多</option>
                  <option value="name">排序 · 按名称</option>
                </select>
              </div>
            </div>

            {/* Clean White KB Cards Grid */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {paginateItems(visibleKBs, kbPage, kbPageSize).items.map((kb) => {
                const isFAQ = kb.kb_type === 'faq'
                const isFav = favKbIds.includes(kb.id)
                const hasVLM = !!kb.image_processing_config?.enabled
                const hasWiki = !!kb.index_wiki
                const hasGraph = !!kb.graph_config?.enabled
                return (
                  <div
                    key={kb.id}
                    onClick={() => {
                      setSelectedKbId(kb.id)
                      setDetailTab('docs')
                    }}
                    className="cd-card-interactive group relative flex min-w-0 cursor-pointer flex-col justify-between p-5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                              isFAQ ? 'bg-amber-50 text-amber-600' : 'bg-[#EEF7F3] text-[#0B7A56]'
                            }`}
                          >
                            {isFAQ ? <HelpCircle className="h-5 w-5" /> : <Database className="h-5 w-5" />}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-[#18181B] group-hover:text-[#0B7A56]">
                              {kb.name}
                            </div>
                            <div className="mt-0.5 truncate text-[11.5px] text-[#8E95A2]">
                              {kb.doc_count} 篇文档 · {kb.chunk_count ?? 0} 段内容
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleFavKB(kb.id)
                            }}
                            title={isFav ? '取消收藏' : '收藏知识库'}
                            aria-label={isFav ? `取消收藏 ${kb.name}` : `收藏 ${kb.name}`}
                            className={`rounded-lg p-1.5 transition ${
                              isFav
                                ? 'text-amber-500 hover:bg-amber-50'
                                : 'text-[#A1A1AA] opacity-0 hover:bg-black/[0.04] hover:text-amber-500 group-hover:opacity-100'
                            }`}
                          >
                            <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              openEditWizard(kb)
                            }}
                            title="知识库设置"
                            aria-label={`设置 ${kb.name}`}
                            className="rounded-lg p-1.5 text-[#8E95A2] opacity-0 transition hover:bg-black/[0.04] hover:text-[#18181B] group-hover:opacity-100"
                          >
                            <Settings2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#52525B]">
                        {kb.description || '企业部门资料知识库'}
                      </p>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-3 text-[11px] text-[#71717A]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                          {isFAQ ? '问答库' : '文档库'}
                        </span>
                        {hasVLM && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">
                            <ImageIcon className="h-2.5 w-2.5" />
                            图文识别
                          </span>
                        )}
                        {hasWiki && (
                          <span className="rounded-full bg-[#EEF7F3] px-2 py-0.5 text-[#0B7A56]">团队文档</span>
                        )}
                        {hasGraph && (
                          <span className="rounded-full bg-[#F4F5F7] px-2 py-0.5 text-[#52525B]">关联图谱</span>
                        )}
                      </div>
                      <span
                        title={kb.allowed_dept_ids.map(deptLabel).join(', ')}
                        className="inline-flex max-w-[140px] items-center gap-1 truncate text-[10.5px] text-[#8E95A2]"
                      >
                        <Lock className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{kb.allowed_dept_ids.map(deptLabel).join(', ')}</span>
                      </span>
                    </div>
                  </div>
                )
              })}

              {/* Dashed + Create KB Card */}
              <button
                type="button"
                onClick={openCreateWizard}
                className="flex min-h-[168px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-black/[0.15] bg-white/70 p-5 text-[#71717A] transition hover:border-[#0D9468] hover:bg-[#F6FBF9] hover:text-[#0B7A56]"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F4F5F7]">
                  <Plus className="h-4 w-4" />
                </span>
                <span className="text-xs font-medium">新建知识库</span>
                <span className="text-[11px] text-[#A1A1AA]">支持文档、常见问题与图文资料</span>
              </button>
            </div>
            {visibleKBs.length > kbPageSize && (
              <div className="overflow-hidden rounded-xl border border-black/[0.08] bg-white">
                <Pagination
                  total={visibleKBs.length}
                  page={paginateItems(visibleKBs, kbPage, kbPageSize).page}
                  pageSize={kbPageSize}
                  onPageChange={setKbPage}
                  onPageSizeChange={(sz) => {
                    setKbPageSize(sz)
                    setKbPage(1)
                  }}
                  pageSizeOptions={[12, 24, 48]}
                />
              </div>
            )}
          </>
        )
      })()}

      {gapDrawerOpen && (
        <Suspense fallback={null}>
          <KBGapRadarDrawer
            open={gapDrawerOpen}
            kbs={kbs}
            onClose={() => setGapDrawerOpen(false)}
            onFixed={() => {
              refreshKBs()
              onReloadGlobal?.()
            }}
          />
        </Suspense>
      )}

      {/* Enterprise KB x Department RBAC Permission Audit Matrix Modal (Sprint 103) */}
      {permMatrixOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setPermMatrixOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-[#18181B]">知识库 × 部门权限审计矩阵</div>
                  <div className="text-[11px] text-[#71717A]">
                    核验全员共享与部门硬隔离边界，支持一键导出合规审计 CSV
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadWithAuth(
                      '/api/v1/knowledge-bases/permission-matrix?format=csv',
                      `corpdock-kb-permissions-${new Date().toISOString().slice(0, 10)}.csv`,
                    ).catch((e) => notify('导出失败：' + (e?.message || '')))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出权限矩阵 CSV
                </button>
                <button
                  type="button"
                  aria-label="关闭权限审计矩阵"
                  onClick={() => setPermMatrixOpen(false)}
                  className="rounded-lg p-1.5 text-[#71717A] hover:bg-black/[0.04]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-5 text-xs">
              {permMatrixLoading ? (
                <div className="py-12 text-center text-[#8E95A2]">正在聚合知识库与部门权限矩阵...</div>
              ) : !permMatrixData ? (
                <div className="py-12 text-center text-[#8E95A2]">暂无权限矩阵数据</div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#EEF7F3] px-2.5 py-0.5 font-medium text-[#0B7A56]">
                      全员共享：{permMatrixData.company_wide_count} 个库
                    </span>
                    <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800">
                      部门隔离：{permMatrixData.isolated_count} 个库
                    </span>
                    <span className="text-[11px] text-[#71717A]">
                      覆盖 {permMatrixData.departments.length} 个组织部门 · {permMatrixData.knowledge_bases.length} 个知识库
                    </span>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-[#EAECEF]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#EAECEF] bg-[#F8F9FA] text-[#52525B]">
                        <tr>
                          <th className="whitespace-nowrap px-3.5 py-2.5 font-medium">知识库</th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-medium">文档 / 切片</th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-medium">范围</th>
                          {permMatrixData.departments.map((d) => (
                            <th key={d.id} className="whitespace-nowrap px-3 py-2.5 text-center font-medium">
                              {d.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F3F5]">
                        {permMatrixData.knowledge_bases.map((kb) => (
                          <tr key={kb.id} className="hover:bg-[#FAFAFB]">
                            <td className="px-3.5 py-2.5 font-medium text-[#18181B]">{kb.name}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-[#71717A]">
                              {kb.doc_count} 篇 · {kb.chunk_count} 片
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                  kb.is_company_wide
                                    ? 'bg-[#EEF7F3] text-[#0B7A56]'
                                    : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {kb.is_company_wide ? '全员共享' : '部门隔离'}
                              </span>
                            </td>
                            {permMatrixData.departments.map((d) => (
                              <td key={d.id} className="px-3 py-2.5 text-center">
                                {kb.dept_access?.[d.id] ? (
                                  <span className="inline-flex rounded-md bg-[#EEF7F3] px-2 py-0.5 text-[10.5px] font-semibold text-[#0B7A56]">
                                    ✓ 可读
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-[#C4C8D0]">— 隔离</span>
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 10-Tab Knowledge Base Create / Edit Wizard Modal */}
      {wizardOpen && (
        <Suspense fallback={null}>
          <KnowledgeBaseWizardModal
            open={wizardOpen}
            mode={wizardMode}
            initialKB={wizardKB}
            models={models}
            departments={departments}
            currentUserRole={currentUserRole}
            onClose={() => setWizardOpen(false)}
            onSaved={(createdId) => {
              notify(wizardMode === 'create' ? '知识库创建成功' : '知识库 10 项全量配置已更新')
              refreshKBs()
              onReloadGlobal?.()
              if (wizardMode === 'create' && createdId) {
                setSelectedKbId(createdId)
                setDetailTab('docs')
              }
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
