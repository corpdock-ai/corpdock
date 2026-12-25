import { diagnosticScore, displayScore } from '../lib/retrievalScores'
import { documentScope, isProcessing, type DocumentStatusFilter, documentProblemKey, uploadOutcome, indexJobState, vectorCoverage, type IndexJob } from '../lib/knowledgeIndex'
import { documentPageSizes, type KnowledgeLocation, type KnowledgeTab } from '../lib/workspacePage'
import { useKnowledgeUploadQueue } from '../lib/useKnowledgeUploadQueue'
import { useConfirmAction } from '../lib/confirmDialog'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import { uploadReceipt, droppedKnowledgeFiles, selectedKnowledgeFiles, type KnowledgeUploadFile } from '../lib/knowledgeUpload'
import { useI18n } from '../i18n/I18nProvider'
import KBChunkHistoryModal from './KBChunkHistoryModal'
import {
  Alert,
  Badge,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Popover,
  Progress,
  Segmented,
  Select,
  Slider,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  type MenuProps,
} from 'antd'
import { describeParserChannel, humanizeRerankMode, pickExpectedEngineLabel } from '../lib/parserLabel'
import { paginateItems } from '../lib/pagination'
import { ActionMenu, FilterToolbar, OrgPickerField, PageHeader, Pagination, SearchableSelect } from './ui'
import ArtifactFileIcon from './ArtifactFileIcon'
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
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
  FolderOpen,
  HelpCircle,
  History,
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
  Tag as TagIcon,
  Trash2,
  Zap,
} from 'lucide-react'
import {
  DepartmentItem,
  KBChunkItem,
  KBDocDetailItem,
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
    <div className="flex min-h-[200px] flex-col items-center justify-center gap-2.5 p-6 text-xs text-[#646A73]">
      <Spin />
      <span>正在按需加载知识库模块...</span>
    </div>
  )
}

interface Props {
  models: ModelItem[]
  departments: DepartmentItem[]
  currentUserRole?: string
  initialKbId?: string
  initialKbTab?: KnowledgeTab
  initialPagination?: KnowledgeLocation['pagination']
  initialFocusDocId?: string
  onLocationChange?: (location?: KnowledgeLocation) => void
  initialDocId?: string
  initialHighlightQuery?: string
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

export default function KnowledgePage({
  models,
  departments,
  currentUserRole,
  initialKbId,
  initialKbTab,
  initialPagination,
  initialFocusDocId,
  onLocationChange,
  initialDocId,
  initialHighlightQuery,
  onConsumedInitial,
  onReloadGlobal,
}: Props) {
  const confirmAction = useConfirmAction()
  const [kbs, setKbs] = useState<KBItem[]>([])
  const [kbPage, setKbPage] = useState(1)
  const [kbPageSize, setKbPageSize] = useState(12)
  const [docPage, setDocPage] = useState(1)
  const [docPageSize, setDocPageSize] = useState(initialPagination?.pageSize ?? documentPageSizes[0])
  const restoreDocPage = useRef<number | undefined>(undefined)
  const [focusedDoc, setFocusedDoc] = useState<{ id: string } | null>(null)
  const focusedButton = useRef<HTMLButtonElement>(null)
  const [selectedKbId, setSelectedKbId] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<KnowledgeTab>('docs')
  const [kbInfoOpen, setKbInfoOpen] = useState(false)
  const [docViewMode, setDocViewMode] = useState<'list' | 'grid'>('list')
  const [toast, setToast] = useState<{ text: string; level: 'success' | 'warning' | 'error' }>()
  const toastTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])
  const [reindexing, setReindexing] = useState(false)
  const [gapDrawerOpen, setGapDrawerOpen] = useState(false)
  const [permMatrixOpen, setPermMatrixOpen] = useState(false)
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
      notifyFailure('加载权限矩阵失败：' + (e?.message || '仅管理员可查看'))
    } finally {
      setPermMatrixLoading(false)
    }
  }

  const [healthModalOpen, setHealthModalOpen] = useState(false)
  const [gapCount, setGapCount] = useState(0)
  const { t } = useI18n()
  const isAdmin = !currentUserRole || currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'

  const [pendingJumpDoc, setPendingJumpDoc] = useState<{ kbId: string; docId: string; query?: string; focusOnly?: boolean } | null>(null)
  const [previewHighlightQuery, setPreviewHighlightQuery] = useState<string>('')

  useEffect(() => {
    if (initialKbId && kbs.some((k) => k.id === initialKbId)) {
      setSelectedKbId(initialKbId)
      setDetailTab(initialKbTab || 'docs')
      resetDocumentFilters()
      restoreDocPage.current = initialPagination?.page
      const docId = initialFocusDocId || initialDocId
      setPendingJumpDoc(docId
        ? { kbId: initialKbId, docId, query: initialHighlightQuery, focusOnly: !!initialFocusDocId }
        : null)
      if (docId && selectedKbId === initialKbId) {
        void loadDocs(initialKbId).catch(() => {})
      }
      onConsumedInitial?.()
    }
  }, [initialKbId, initialKbTab, initialPagination, initialFocusDocId, initialDocId, initialHighlightQuery, kbs])


  useEffect(() => {
    if (!isAdmin) return
    apiJSON<{ total: number }>('/api/v1/knowledge-bases/gaps')
      .then((res) => setGapCount(res.total || 0))
      .catch(() => {})
  }, [isAdmin])

  const [showGlobalPlugins, setShowGlobalPlugins] = useState(false)

  // KB list filtering, sorting & local favorites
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

  // 10-Tab Create / Edit KB Wizard Modal
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardMode, setWizardMode] = useState<'create' | 'edit'>('create')
  const [wizardKB, setWizardKB] = useState<KBItem | null>(null)

  // Detail: Documents, Batch Upload Queue, Drag-Drop, Filters & Batch Ops
  const [docs, setDocs] = useState<KBDocItem[]>([])

  useEffect(() => {
    if (!pendingJumpDoc) return
    if (selectedKbId !== pendingJumpDoc.kbId) {
      setPendingJumpDoc(null)
      return
    }
    const index = docs.findIndex((d) => d.id === pendingJumpDoc.docId)
    if (index < 0) return
    setDocPage(Math.floor(index / docPageSize) + 1)
    if (pendingJumpDoc.focusOnly) {
      setFocusedDoc({ id: pendingJumpDoc.docId })
    } else {
      setPreviewHighlightQuery(pendingJumpDoc.query || '')
      setPreviewDoc(docs[index])
    }
    setPendingJumpDoc(null)
  }, [pendingJumpDoc, selectedKbId, docs, docPageSize])

  useEffect(() => {
    if (!focusedDoc) return
    const frame = requestAnimationFrame(() => focusedButton.current?.scrollIntoView({ block: 'center' }))
    const timer = window.setTimeout(() => setFocusedDoc(null), 4000)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [focusedDoc])
  const [dragOverDocs, setDragOverDocs] = useState(false)
  const [docSearch, setDocSearch] = useState('')
  const [docTypeFilter, setDocTypeFilter] = useState<'all' | 'document' | 'faq'>('all')
  const [docTagFilter, setDocTagFilter] = useState('')

  const [docStatus, setDocStatus] = useState<DocumentStatusFilter>('all')
  const hasDocFilters = Boolean(docSearch.trim() || docTagFilter || docTypeFilter !== 'all' || docStatus !== 'all')
  const savedDocPage = hasDocFilters ? 1 : docPage
  useEffect(() => {
    if (!initialKbId) onLocationChange?.(selectedKbId
      ? { id: selectedKbId, tab: detailTab, pagination: { page: savedDocPage, pageSize: docPageSize } }
      : undefined)
  }, [selectedKbId, detailTab, initialKbId, onLocationChange, savedDocPage, docPageSize])

  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([])
  const [reparsingDocId, setReparsingDocId] = useState<string | null>(null)
  const [retryingFailedDocs, setRetryingFailedDocs] = useState(false)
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
      notifyFailure('批量复核失败：' + (err?.message || '未知错误'))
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
      notifyFailure('复核更新失败：' + (err?.message || '未知错误'))
    }
  }

  const { uploadQueue, setUploadQueue, uploadingFile, beginUpload, endUpload } = useKnowledgeUploadQueue(selectedKbId)
  const documentsById = new Map(docs.map(d => [d.id, d]))
  const outcomes = uploadQueue.map(item => item.documentId ? uploadOutcome(documentsById.get(item.documentId)) : undefined)
  const { visible: filteredDocs, retryable: retryableDocs, counts: docCounts } = useMemo(
    () => documentScope(docs, { search: docSearch, tag: docTagFilter, type: docTypeFilter, status: docStatus }),
    [docs, docSearch, docTagFilter, docTypeFilter, docStatus],
  )
  // A poll can move selected documents out of the active status filter.
  useEffect(() => {
    if (docStatus === 'all') return
    const visibleIds = new Set(filteredDocs.map(d => d.id))
    setSelectedDocIds(ids => ids.every(id => visibleIds.has(id)) ? ids : ids.filter(id => visibleIds.has(id)))
  }, [filteredDocs, docStatus])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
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

  // URL import + Document Tags + One-Click Re-Chunk modal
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

  // Retrieval controls
  const [testTags, setTestTags] = useState('')
  const [testDocIds, setTestDocIds] = useState<string[]>([])
  const [disablingHitId, setDisablingHitId] = useState('')
  const [testNeighborWindow, setTestNeighborWindow] = useState(true)

  // Chunk Inspector Modal & Document Preview Drawer
  const [inspectDoc, setInspectDoc] = useState<KBDocItem | null>(null)
  const [previewDoc, setPreviewDoc] = useState<KBDocItem | null>(null)
  const [chunks, setChunks] = useState<KBChunkItem[]>([])
  const [historyChunk, setHistoryChunk] = useState<KBChunkItem | null>(null)
  const [editingChunkId, setEditingChunkId] = useState<string | null>(null)
  const [busyChunkId, setBusyChunkId] = useState<string | null>(null)
  const [editingChunkText, setEditingChunkText] = useState('')
  const [showAddChunkForm, setShowAddChunkForm] = useState(false)
  const [newChunkHeading, setNewChunkHeading] = useState('')
  const [newChunkContent, setNewChunkContent] = useState('')
  const [creatingChunk, setCreatingChunk] = useState(false)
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
  const [comparingBaseline, setComparingBaseline] = useState(false)
  const [baselineResult, setBaselineResult] = useState<{
    items: RankedHitItem[]
    latency_ms: number
  } | null>(null)
  const [promoteEvalOpen, setPromoteEvalOpen] = useState(false)
  const [evalSuites, setEvalSuites] = useState<Array<{ id: string; name: string; description?: string; agent_id?: string; model_provider_id?: string; cases?: any[] }>>([])
  const [promoteSuiteId, setPromoteSuiteId] = useState('')
  const [promoteCaseName, setPromoteCaseName] = useState('')
  const [promotePrompt, setPromotePrompt] = useState('')
  const [promoteMustContain, setPromoteMustContain] = useState('')
  const [promotingEval, setPromotingEval] = useState(false)

  // Detail: Settings form + Live Chunk Debugger
  const [cfgForm, setCfgForm] = useState<Partial<KBItem>>({})
  const [previewSample, setPreviewSample] = useState(SAMPLE_CHUNK_MD)
  const [previewDocId, setPreviewDocId] = useState<string>('')
  const [previewDocName, setPreviewDocName] = useState<string>('示例制度文档.md')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewChunks, setPreviewChunks] = useState<
    Array<{
      index?: number
      chunk_index?: number
      chunk_type?: string
      heading_path?: string
      content: string
      char_count?: number
    }>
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

  function feedback() {
    if (!toast) return null
    const Icon = toast.level === 'success' ? CheckCircle2 : AlertTriangle
    return (
      <Tag role="status" color={toast.level} variant="filled" className="m-0 inline-flex max-w-sm items-center gap-1 whitespace-normal break-all text-xs">
        <Icon className="h-3.5 w-3.5 shrink-0" />
        {toast.text}
      </Tag>
    )
  }

  function notify(msg: string, level: 'success' | 'warning' | 'error' = 'success') {
    setToast({ text: msg, level })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(undefined), 3200)
  }

  function notifyFailure(msg: string) {
    notify(msg, 'error')
  }

  async function refreshKBs(): Promise<KBItem[]> {
    const res = await apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases')
    const items = res.items || []
    setKbs(items)
    return items
  }

  async function loadPlugins() {
    try {
      const cfg = await apiJSON<RAGPluginsConfig>('/api/v1/rag/plugins')
      setPlugins(cfg)
    } catch {
      // ignore
    }
  }

  const currentKb = useRef(selectedKbId)
  currentKb.current = selectedKbId
  const [docLoad, setDocLoad] = useState<'loading' | 'ready' | 'error'>('loading')
  const docRequest = useRef<AbortController | null>(null)
  const pageSizeRef = useRef(docPageSize)
  pageSizeRef.current = docPageSize
  useEffect(() => () => {
    docRequest.current?.abort()
    docRequest.current = null
  }, [selectedKbId])

  async function loadDocs(kbId: string) {
    if (currentKb.current !== kbId) return
    docRequest.current?.abort()
    const request = new AbortController()
    docRequest.current = request
    const timeout = window.setTimeout(() => request.abort(), 30000)
    let res: { items: KBDocItem[] }
    try {
      res = await apiJSON(`/api/v1/knowledge-bases/${kbId}/documents`, { signal: request.signal })
      if (docRequest.current !== request || currentKb.current !== kbId) return
    } catch {
      if (docRequest.current === request && currentKb.current === kbId) setDocLoad('error')
      return
    } finally {
      window.clearTimeout(timeout)
      if (docRequest.current === request) docRequest.current = null
    }
    setDocLoad('ready')
    const list = res.items || []
    if (docs.some(isProcessing) &&
        !list.some(isProcessing)) {
      void refreshKBs().catch(() => {})
    }
    setDocs(list)
    setDocPage(page => Math.min(page, Math.max(1, Math.ceil(list.length / pageSizeRef.current))))
    setSelectedDocIds((prev) => prev.filter((id) => list.some((d) => d.id === id)))
  }

  useEffect(() => {
    refreshKBs().catch(() => {})
    loadPlugins().catch(() => {})
  }, [])

  function resetDocumentSelection() {
    setSelectedDocIds([])
    setDocPage(1)
  }

  function resetDocumentFilters() {
    resetDocumentSelection()
    setDocSearch('')
    setDocTagFilter('')
    setDocTypeFilter('all')
    setDocStatus('all')
  }

  useEffect(() => {
    setDocs([])
    setDocLoad('loading')
    resetDocumentFilters()
    setFocusedDoc(null)
    if (selectedKbId && restoreDocPage.current) {
      setDocPage(restoreDocPage.current)
      restoreDocPage.current = undefined
    }
  }, [selectedKbId])

  // A batch may have begun on a previous mount. Refresh the currently visible list on each receipt.
  const receivedCount = uploadQueue.filter(item => item.status === 'done').length
  const activeLibrary = selectedKB?.id
  useEffect(() => {
    if (activeLibrary) void loadDocs(activeLibrary).catch(() => {})
  }, [activeLibrary, receivedCount])

  useEffect(() => {
    if (selectedKB) {
      setCfgForm({ ...selectedKB })
      setTestDocIds([])
      setTestMode((selectedKB.retrieval_mode as any) || 'hybrid')
      setTestVecW(selectedKB.vector_weight ?? 0.65)
      setTestThreshold(selectedKB.similarity_threshold ?? 0.18)
      setTestMMR(selectedKB.mmr_enabled ?? true)
      setTestMMRLambda(selectedKB.mmr_lambda ?? 0.7)
      setTestRerankMode(
        (selectedKB.advanced_config?.rerank_mode as any) || (selectedKB.rerank_enabled ? 'auto' : 'local'),
      )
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
    const kbId = selectedKB.id
    try {
      await apiJSON(`/api/v1/knowledge-bases/${kbId}`, {
        method: 'PUT',
        body: JSON.stringify(cfgForm),
      })
      notify('知识库切片、检索与权限配置已保存')
      const updatedList = await refreshKBs()
      const freshKB = updatedList.find((k) => k.id === kbId)
      if (freshKB) {
        setCfgForm({ ...freshKB })
        setTestMode((freshKB.retrieval_mode as any) || 'hybrid')
        setTestVecW(freshKB.vector_weight ?? 0.65)
        setTestThreshold(freshKB.similarity_threshold ?? 0.18)
        setTestMMR(freshKB.mmr_enabled ?? true)
        setTestMMRLambda(freshKB.mmr_lambda ?? 0.7)
        setTestRerankMode(
          (freshKB.advanced_config?.rerank_mode as any) || (freshKB.rerank_enabled ? 'auto' : 'local'),
        )
        setTestHyDE(!!freshKB.advanced_config?.enable_hyde)
      }
      onReloadGlobal?.()
    } catch (err: any) {
      notifyFailure('保存知识库配置失败：' + (err?.message || '请检查权限或参数'))
    }
  }

  async function deleteKB(id: string) {
    try {
      await apiJSON(`/api/v1/knowledge-bases/${id}`, { method: 'DELETE' })
      setSelectedKbId(null)
      notify('知识库已删除')
      refreshKBs()
      onReloadGlobal?.()
    } catch (err: any) {
      notifyFailure(err?.message || '删除知识库失败')
    }
  }

  async function uploadFiles(list: KnowledgeUploadFile[], retrySlot?: number) {
    if (!selectedKB || list.length === 0) return
    const signal = beginUpload()
    if (!signal) return
    if (currentKb.current === selectedKB.id) resetDocumentFilters()
    if (retrySlot === undefined) {
      setUploadQueue(list.map(({ file, sourcePath }, slot) => ({ slot, name: sourcePath || file.name, status: 'pending' })))
    } else {
      setUploadQueue(prev => prev.map(it => it.slot === retrySlot
        ? { slot: it.slot, name: it.name, status: 'pending' } : it))
    }
    let successCount = 0
    try {
      for (let idx = 0; idx < list.length; idx++) {
        if (signal.aborted) return
        const slot = retrySlot ?? idx
        const { file, sourcePath } = list[idx]
        const expectedChannel = pickExpectedEngineLabel(file.name, selectedKB.parser_engine_rules)
        setUploadQueue((prev) =>
          prev.map(it =>
            it.slot === slot ? { ...it, status: 'uploading', detail: `上传中（渠道：${expectedChannel}）...` } : it,
          ),
        )
        try {
          const fd = new FormData()
          fd.append('file', file)
          if (sourcePath) fd.append('source_path', sourcePath)
          const res = await fetch(`/api/v1/knowledge-bases/${selectedKB.id}/upload?background=1`, {
            method: 'POST',
            signal,
            headers: apiHeaders(),
            body: fd,
          })
          const data = await res.json().catch(() => null)
          if (signal.aborted) return
          const receipt = uploadReceipt(res.status, data)
          if (receipt !== 'accepted') {
            const detail = data?.error || res.statusText || t('kb.processingError')
            setUploadQueue((prev) =>
              prev.map(it =>
                it.slot === slot ? {
                  ...it, status: 'error', detail: typeof detail === 'string' ? detail : t('kb.processingError'),
                  unconfirmed: receipt === 'verify', retry: receipt === 'retry' ? list[idx] : undefined,
                } : it,
              ),
            )
          } else {
            successCount++
            if (res.status === 202) {
              setUploadQueue(prev => prev.map(it => it.slot === slot
                ? { ...it, status: 'done', documentId: data.id, detail: t('kb.uploadReceived') } : it))
              continue
            }
            const chunkCnt = data.chunk_count ?? data.chunks ?? 0
            const imgCnt = data.images_count ?? data.images ?? 0
            const ch = describeParserChannel(data.parser_used || data.parser, data.parser_trace)
            const durMs = data.parser_trace?.duration_ms
            const durText =
              durMs && durMs > 0 ? (durMs >= 1000 ? ` · ${(durMs / 1000).toFixed(1)}s` : ` · ${durMs}ms`) : ''
            const detail = ch.isFallback
              ? `${ch.requestedLabel || '原渠道'}失败，${ch.label} · ${chunkCnt} 切片${imgCnt ? ` · ${imgCnt} 图` : ''}${durText}`
              : `${ch.label} · ${chunkCnt} 切片${imgCnt ? ` · ${imgCnt} 图` : ''}${durText}`
            setUploadQueue((prev) =>
              prev.map(it =>
                it.slot === slot
                  ? { ...it, status: 'done', detail, fallback: ch.isFallback, fallbackReason: ch.fallbackReason }
                  : it,
              ),
            )
          }
        } catch {
          if (signal.aborted) return
          setUploadQueue((prev) =>
            prev.map(it => (it.slot === slot ? { ...it, status: 'error', unconfirmed: true } : it)),
          )
        }
      }
      if (successCount < list.length) {
        window.dispatchEvent(new CustomEvent('corpdock:upload-error', { detail: {
          id: 'upload-' + Date.now(), kind: 'document', level: 'error',
          title: t('kb.sendError') + ' · ' + selectedKB.name,
          summary: t('kb.sendFailures', { total: list.length, failed: list.length - successCount }),
          created_at: new Date().toISOString(), target_nav: 'knowledge', target_id: selectedKB.id,
        } }))
      }
      if (successCount > 0) {
        void refreshKBs().catch(() => {})
        onReloadGlobal?.()
      }
    } finally {
      endUpload()
      if (currentKb.current === selectedKB.id) {
        if (fileInputRef.current) fileInputRef.current.value = ''
        if (folderInputRef.current) folderInputRef.current.value = ''
      }
    }
  }

  async function uploadPasteDoc() {
    if (!selectedKB || !docFilename.trim() || !docContent.trim()) {
      notify('请完整填写文档标题与正文内容', 'warning')
      return
    }
    try {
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
    } catch (e: any) {
      notifyFailure('文档入库失败：' + (e?.message || '请稍后重试'))
    }
  }

  async function importFAQ() {
    if (!selectedKB || !faqRawText.trim()) {
      notify('请先粘贴或输入 FAQ 问答内容', 'warning')
      return
    }
    try {
      const res = await apiJSON<{ count: number; message?: string }>(
        `/api/v1/knowledge-bases/${selectedKB.id}/faq/import`,
        {
          method: 'POST',
          body: JSON.stringify({ filename: faqFilename.trim(), raw_text: faqRawText }),
        },
      )
      setShowFAQModal(false)
      notify(res.message || `已导入 ${res.count} 条 FAQ`)
      loadDocs(selectedKB.id)
      refreshKBs()
    } catch (e: any) {
      notifyFailure('导入 FAQ 失败：' + (e?.message || '请检查格式或权限'))
    }
  }

  function confirmDocumentDeletion(items: KBDocItem[]) {
    return confirmAction({
      title: t('kb.removeDocs', { count: items.length }),
      content: (
        <>
          <p>{t('kb.removeInfo')}</p>
          <ul className="mt-2 max-h-48 list-disc overflow-y-auto pl-5" data-i18n-ignore="true">
            {items.map(item => <li key={item.id} className="break-all">{item.filename}</li>)}
          </ul>
        </>
      ),
      okText: t('common.delete'),
      danger: true,
    })
  }

  async function deleteDoc(item: KBDocItem) {
    const docId = item.id
    if (!selectedKB || !isAdmin) return
    try {
      const confirmed = await confirmDocumentDeletion([item])
      if (!confirmed) return
      await apiJSON(`/api/v1/knowledge-bases/${selectedKB.id}/documents/${docId}`, { method: 'DELETE' })
      setUploadQueue(prev => prev.filter(item => item.documentId !== docId))
      notify(t('kb.removeDone', { count: 1 }))
      loadDocs(selectedKB.id)
      refreshKBs()
    } catch (e: any) {
      notifyFailure('删除文档失败：' + (e?.message || '请稍后重试'))
    }
  }

  // Auto-poll document list while any document in the active KB is indexing/pending so progress updates live
  useEffect(() => {
    if (!selectedKbId) return
    const hasIndexing = docs.some(isProcessing)
    if (!hasIndexing && docLoad !== 'error') return
    const timer = window.setInterval(() => {
      // A slow response must be allowed to finish before the next poll.
      if (!docRequest.current) void loadDocs(selectedKbId)
    }, docLoad === 'error' ? 15000 : 4000)
    return () => window.clearInterval(timer)
  }, [selectedKbId, docs, docLoad])

  async function retryMatchingDocs() {
    if (!selectedKB || !isAdmin || docLoad !== 'ready' || retryingFailedDocs || reparsingDocId) return
    const failed = retryableDocs
    if (failed.length === 0) return
    setRetryingFailedDocs(true)
    let okCount = 0
    try {
      for (const d of failed) {
        setReparsingDocId(d.id)
        try {
          await apiJSON(`/api/v1/knowledge-bases/${selectedKB.id}/documents/${d.id}/reparse?retry=1`, { method: 'POST' })
          okCount++
        } catch {
          // continue remaining failed docs
        }
      }
      const result = t('kb.retryBatch', { done: okCount, total: failed.length })
      notify(result, okCount === failed.length ? 'success' : 'warning')
      await loadDocs(selectedKB.id)
      refreshKBs()
    } finally {
      setReparsingDocId(null)
      setRetryingFailedDocs(false)
    }
  }

  function processingStatus(d: KBDocItem, fallback: boolean) {
    if (isProcessing(d)) {
      return <Badge status="processing" text={d.status === 'pending' ? t('kb.queued') : t('kb.working')} />
    }
    if (d.status === 'failed' || d.status === 'error') {
      return (
        <span onClick={e => e.stopPropagation()}>
          <Tooltip title={t(documentProblemKey(d))}>
            <Badge status="error" text={t('kb.processingError')} />
          </Tooltip>
          {isAdmin && d.object_key && (
            <Button size="small" type="link" disabled={retryingFailedDocs || !!reparsingDocId} loading={reparsingDocId === d.id} onClick={() => reparseDoc(d)}>
              {t('kb.retry')}
            </Button>
          )}
        </span>
      )
    }
    if (vectorCoverage(d).missing > 0) {
      return <Tooltip title={t('kb.vectorHelp')}><Badge status="warning" text={t('kb.vectorMissing')} /></Tooltip>
    }
    return <Badge status={fallback ? 'warning' : 'success'} text="已完成" />
  }

  async function reparseDoc(doc: KBDocItem) {
    if (!selectedKB) return
    setReparsingDocId(doc.id)
    try {
      if (doc.status === 'failed' || doc.status === 'error') {
        await apiJSON(`/api/v1/knowledge-bases/${selectedKB.id}/documents/${doc.id}/reparse?retry=1`, { method: 'POST' })
        notify(t('kb.retryCopy'))
        await loadDocs(selectedKB.id)
        return
      }
      if (doc.status === 'pending' || doc.status === 'indexing') return

      const res = await apiJSON<{
        parser: string
        parser_used?: string
        parser_trace?: any
        chunk_count: number
        images_count?: number
      }>(`/api/v1/knowledge-bases/${selectedKB.id}/documents/${doc.id}/reparse`, { method: 'POST' })
      const ch = describeParserChannel(res.parser_used || res.parser, res.parser_trace)
      const fbNote = ch.isFallback && ch.fallbackReason ? `（回退原因：${ch.fallbackReason}）` : ''
      notify(
        `《${doc.filename}》重解析完成：${ch.isFallback ? `回退 ${ch.label}` : ch.label} · ${res.chunk_count} 切片${res.images_count ? ` · ${res.images_count} 图` : ''}${fbNote}`,
      )
      loadDocs(selectedKB.id)
      refreshKBs()
    } catch (e: any) {
      notifyFailure(`重解析失败：${e?.message || '未知错误'}`)
    } finally {
      setReparsingDocId(null)
    }
  }

  async function batchDeleteSelectedDocs() {
    if (!selectedKB || !isAdmin || batchBusy || selectedDocIds.length === 0) return
    const ids = new Set(selectedDocIds)
    const selected = docs.filter(doc => ids.has(doc.id))
    if (selected.length !== ids.size || !await confirmDocumentDeletion(selected)) return
    if (currentKb.current !== selectedKB.id) return
    setBatchBusy(true)
    try {
      const res = await apiJSON<{ deleted_count: number; object_gc_count?: number }>(
        `/api/v1/knowledge-bases/${selectedKB.id}/documents/batch-delete`,
        {
          method: 'POST',
          body: JSON.stringify({ doc_ids: selectedDocIds }),
        },
      )
      if (res.deleted_count === selectedDocIds.length) {
        setUploadQueue(prev => prev.filter(item => !item.documentId || !selectedDocIds.includes(item.documentId)))
      }
      setSelectedDocIds([])
      notify(
        t('kb.removeDone', { count: res.deleted_count }) +
          (res.object_gc_count ? t('kb.objectsReclaimed', { count: res.object_gc_count }) : ''),
      )
      loadDocs(selectedKB.id)
      refreshKBs()
      onReloadGlobal?.()
    } catch (e: any) {
      notifyFailure(`批量删除失败：${e?.message || '权限不足或网络异常'}`)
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
      notify('请输入至少一个标签名称', 'warning')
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
      notifyFailure(`批量打标失败：${e?.message || '未知错误'}`)
    } finally {
      setBatchBusy(false)
    }
  }

  async function applyMoveOrCopyDocs() {
    if (!selectedKB || selectedDocIds.length === 0) return
    if (!moveTargetKBId || moveTargetKBId === selectedKB.id) {
      notify('请选择一个不同的目标知识库', 'warning')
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
      notifyFailure(`跨库${moveMode === 'move' ? '移动' : '复制'}失败：${e?.message || '权限不足或网络异常'}`)
    } finally {
      setBatchBusy(false)
    }
  }

  async function openChunkInspector(doc: KBDocItem) {
    setInspectDoc(doc)
    setEditingChunkId(null)
    setShowAddChunkForm(false)
    setNewChunkHeading('')
    setNewChunkContent('')
    try {
      const res = await apiJSON<{ items: KBChunkItem[] }>(
        `/api/v1/knowledge-bases/${doc.kb_id}/documents/${doc.id}/chunks`,
      )
      setChunks(res.items || [])
    } catch (e: any) {
      notifyFailure(`加载文档切片失败：${e?.message || '请稍后重试'}`)
    }
  }

  async function createManualChunk() {
    if (!inspectDoc) return
    const text = newChunkContent.trim()
    if (!text) {
      notify('请输入补充切片正文', 'warning')
      return
    }
    setCreatingChunk(true)
    try {
      await apiJSON(`/api/v1/knowledge-bases/${inspectDoc.kb_id}/documents/${inspectDoc.id}/chunks`, {
        method: 'POST',
        body: JSON.stringify({
          heading_path: newChunkHeading.trim(),
          content: text,
        }),
      })
      setNewChunkHeading('')
      setNewChunkContent('')
      setShowAddChunkForm(false)
      notify('已手工补增切片并完成 1024 维向量索引')
      await openChunkInspector(inspectDoc)
      if (selectedKB) loadDocs(selectedKB.id)
      refreshKBs()
    } catch (e: any) {
      notifyFailure(`补增切片失败：${e?.message || '需部门主管或超管权限'}`)
    } finally {
      setCreatingChunk(false)
    }
  }

  async function saveChunkEdit(ch: KBChunkItem, newText: string, enabled: boolean) {
    setBusyChunkId(ch.id)
    try {
      await apiJSON(`/api/v1/knowledge-bases/${ch.kb_id}/chunks/${ch.id}`, {
        method: 'PUT',
        body: JSON.stringify({ content: newText, enabled, expected_content: ch.content, expected_enabled: ch.enabled }),
      })
      setEditingChunkId(null)
      notify(newText !== ch.content && ch.chunk_type !== 'parent' ? '切片已更新并自动重新计算 1024 维向量' : '切片已更新')
      if (inspectDoc) await openChunkInspector(inspectDoc)
    } catch (e: any) {
      notifyFailure(`更新切片失败：${e?.message || '需部门主管或超管权限'}`)
    } finally {
      setBusyChunkId(null)
    }
  }

  async function deleteChunk(ch: KBChunkItem) {
    setBusyChunkId(ch.id)
    try {
      await apiJSON(`/api/v1/knowledge-bases/${ch.kb_id}/chunks/${ch.id}`, { method: 'DELETE' })
      notify('切片已删除')
      if (inspectDoc) await openChunkInspector(inspectDoc)
      if (selectedKB) loadDocs(selectedKB.id)
      refreshKBs()
    } catch (e: any) {
      notifyFailure(`删除切片失败：${e?.message || '需部门主管或超管权限'}`)
    } finally {
      setBusyChunkId(null)
    }
  }

  async function pollReindexStatus(jobId: string, kbId?: string) {
    const statusUrl = kbId
      ? `/api/v1/knowledge-bases/reindex/status?kb_id=${encodeURIComponent(kbId)}`
      : '/api/v1/knowledge-bases/reindex/status'
    let misses = 0
    for (let i = 0; i < 450; i++) {
      await new Promise((r) => setTimeout(r, 2000))
      const st = await apiJSON<{ job?: IndexJob }>(statusUrl).catch(() => null)
      const j = st?.job
      const state = indexJobState(j, jobId)
      if (state === 'unknown') {
        if (++misses >= 3) return notify(t('kb.jobUnknown'), 'warning')
        continue
      }
      misses = 0
      if (state === 'complete') {
        notify(j?.result?.message || '语义向量重索引已完成')
        refreshKBs()
        if (selectedKB) loadDocs(selectedKB.id)
        return
      }
      if (state === 'failed') {
        notifyFailure(`失败：${j?.error || j?.message || '后台重算向量失败'}`)
        return
      }
    }
    notify(t('kb.jobUnknown'), 'warning')
  }

  async function reindexVectors(kbId?: string) {
    setReindexing(true)
    try {
      const url = kbId
        ? `/api/v1/knowledge-bases/reindex?kb_id=${encodeURIComponent(kbId)}&async=true`
        : '/api/v1/knowledge-bases/reindex?async=true'
      const res = await apiJSON<{ ok: boolean; async?: boolean; job?: IndexJob; message?: string; error?: string }>(url, {
        method: 'POST',
      })
      if (!res.ok) {
        notifyFailure(`失败：${res.error || '重算启动失败'}`)
        return
      }
      if (res.async) {
        notify('已在后台启动语义向量重算（刷新页面不中断）...')
        if (!res.job?.id) return notify(t('kb.jobUnknown'), 'warning')
        await pollReindexStatus(res.job.id, kbId)
      } else {
        notify(res.message || '本库语义重索引完成')
        refreshKBs()
        if (selectedKB) loadDocs(selectedKB.id)
      }
    } catch {
      notify(t('kb.jobUnknown'), 'warning')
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
        notifyFailure(`ZIP 导入失败：${data.error || res.statusText}`)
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
    setBaselineResult(null)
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
          doc_ids: testDocIds,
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

  async function runBaselineCompare() {
    if (!query.trim()) return
    setComparingBaseline(true)
    try {
      const res = await apiJSON<{ items: RankedHitItem[]; latency_ms: number }>('/api/v1/knowledge-bases/search', {
        method: 'POST',
        body: JSON.stringify({
          query,
          user_dept_ids: [testDept],
          kb_ids: testScopeOnlyCurrent && selectedKB ? [selectedKB.id] : [],
          doc_ids: testDocIds,
          retrieval_mode: testMode,
          top_k: testTopK,
          vector_weight: testVecW,
          keyword_weight: Number((1 - testVecW).toFixed(2)),
          similarity_threshold: testThreshold,
          use_mmr: testMMR,
          mmr_lambda: testMMRLambda,
          use_rerank: false,
          rerank_mode: 'off',
          use_hyde: false,
          enable_hyde: false,
          tags: testTags
            .split(/[,，\s]+/)
            .map((x) => x.trim())
            .filter(Boolean),
          neighbor_window: testNeighborWindow ? 1 : 0,
        }),
      })
      setBaselineResult({ items: res.items || [], latency_ms: res.latency_ms || 0 })
    } finally {
      setComparingBaseline(false)
    }
  }

  async function openPromoteSearchToEval() {
    setPromoteCaseName(`${selectedKB?.name || '知识库'} · ${query.trim().slice(0, 18)}`)
    setPromotePrompt(query.trim())
    setPromoteMustContain('')
    setPromoteEvalOpen(true)
    try {
      const res = await apiJSON<{ items: any[] }>('/api/v1/evals/suites')
      const list = res.items || []
      setEvalSuites(list)
      if (list.length > 0) setPromoteSuiteId(list[0].id)
    } catch {
      setEvalSuites([])
    }
  }

  async function submitPromoteSearchToEval() {
    const target = evalSuites.find((s) => s.id === promoteSuiteId)
    if (!target || !promotePrompt.trim()) {
      notify('请选择目标评测集并填写测试提问', 'warning')
      return
    }
    setPromotingEval(true)
    try {
      const tokens = promoteMustContain
        .split(/[,，\n]/)
        .map((x) => x.trim())
        .filter(Boolean)
      const nextCase = {
        id: `case-kb-${Date.now().toString(36).slice(-4)}`,
        name: promoteCaseName.trim() || '知识库召回回归用例',
        prompt: promotePrompt.trim(),
        must_contain: tokens,
        must_not_contain: [],
      }
      const merged = [...(target.cases || []), nextCase]
      await apiJSON(`/api/v1/evals/suites/${target.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: target.name,
          description: target.description || '',
          agent_id: target.agent_id || '',
          model_provider_id: target.model_provider_id || '',
          cases: merged,
        }),
      })
      setPromoteEvalOpen(false)
      notify(`已沉淀至评测集「${target.name}」（共 ${merged.length} 条回归用例）`)
    } catch (e: any) {
      notifyFailure(`沉淀失败：${e?.message || '请确认已创建评测集且拥有管理权限'}`)
    } finally {
      setPromotingEval(false)
    }
  }

  async function runChunkPreview(sampleOverride?: string, filenameOverride?: string) {
    const content = (sampleOverride ?? previewSample).trim()
    if (!content) return
    setPreviewLoading(true)
    try {
      const cc = (cfgForm as any)?.chunking_config || {}
      const res = await apiJSON<{ chunks: any[]; headings: string[] }>('/api/v1/rag/chunk-preview', {
        method: 'POST',
        body: JSON.stringify({
          filename: filenameOverride || previewDocName || '示例制度文档.md',
          content,
          strategy: cc.strategy || '',
          chunk_size: cfgForm.chunk_size || cc.chunk_size || 600,
          chunk_overlap: cfgForm.chunk_overlap ?? cc.chunk_overlap ?? 100,
          separators: Array.isArray(cc.separators) ? cc.separators : undefined,
          enable_parent_child: Boolean(cc.enable_parent_child),
          parent_chunk_size: cc.parent_chunk_size || 0,
          child_chunk_size: cc.child_chunk_size || 0,
          preserve_tables: typeof cc.preserve_tables === 'boolean' ? cc.preserve_tables : true,
          enable_context_prefix: typeof cc.enable_context_prefix === 'boolean' ? cc.enable_context_prefix : true,
        }),
      })
      setPreviewChunks(res.chunks || [])
      setPreviewHeadings(res.headings || [])
    } finally {
      setPreviewLoading(false)
    }
  }

  async function loadDocForChunkPreview(docId: string) {
    setPreviewDocId(docId)
    if (!docId || !selectedKB) {
      setPreviewDocName('示例制度文档.md')
      setPreviewSample(SAMPLE_CHUNK_MD)
      return
    }
    setPreviewLoading(true)
    try {
      const detail = await apiJSON<KBDocDetailItem>(
        `/api/v1/knowledge-bases/${selectedKB.id}/documents/${docId}`,
      )
      const fullText = (detail.raw_markdown || '').trim()
      if (!fullText) {
        notify('该文档暂无可预览的解析正文', 'warning')
        return
      }
      const truncated = fullText.length > 24000 ? fullText.slice(0, 24000) : fullText
      setPreviewDocName(detail.filename || '知识库文档.md')
      setPreviewSample(truncated)
      await runChunkPreview(truncated, detail.filename || '知识库文档.md')
      if (fullText.length > 24000) {
        notify(`已载入「${detail.filename}」前 24,000 字进行实时切片预览`)
      }
    } catch (e: any) {
      notifyFailure('载入文档原文失败：' + (e?.message || '请稍后重试'))
    } finally {
      setPreviewLoading(false)
    }
  }

  async function savePlugins() {
    try {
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
    } catch (err: any) {
      notifyFailure('保存插件配置失败：' + (err?.message || '仅超管可保存，请检查服务地址合规性'))
    }
  }

  async function runTestRerank() {
    setRerankTestMsg('测试中...')
    try {
      const res = await apiJSON<{ ok: boolean; message?: string; error?: string }>('/api/v1/rag/rerank/test', {
        method: 'POST',
        body: JSON.stringify({
          rerank_base_url: plugins.rerank_base_url,
          rerank_model: plugins.rerank_model,
          rerank_api_key: rerankKeyInput,
        }),
      })
      setRerankTestMsg(res.ok ? res.message || '连通成功' : `失败: ${res.error}`)
    } catch (err: any) {
      setRerankTestMsg(`失败: ${err?.message || '请求被拒绝或网络异常'}`)
    }
  }

  async function testRAGFlow() {
    setRagflowTestMsg('连接 RAGFlow 中...')
    try {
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
    } catch (err: any) {
      setRagflowTestMsg(`失败: ${err?.message || '请求被拒绝或网络异常'}`)
      setRagflowDatasets([])
    }
  }

  function renderPluginsPanel() {
    return (
      <div className="max-w-3xl">
        {/* Rerank API Card */}
        <Card
          variant="outlined"
          size="small"
          className="border-[#EAECEF] shadow-none"
          title={
            <div className="flex items-center gap-2 py-0.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-violet-50 text-violet-600">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
              <span className="text-sm font-semibold text-[#1F2329]">可插拔外部 Rerank 精排引擎</span>
            </div>
          }
          extra={
            <Space size={6}>
              <span className="text-xs text-[#646A73]">全局启用</span>
              <Switch
                size="small"
                checked={plugins.rerank_enabled}
                onChange={(checked) => setPlugins({ ...plugins, rerank_enabled: checked })}
              />
            </Space>
          }
        >
          <div className="space-y-3 text-xs">
            <p className="m-0 text-[11.5px] leading-relaxed text-[#646A73]">
              支持 SiliconFlow / 阿里云百炼 / Jina / vLLM 的 BGE-Reranker-v2-M3，未开启时自动走零耗时本地 RRF+MMR
            </p>
            <div>
              <label htmlFor="kbp-rerank-url" className="mb-1 block font-medium text-[#1F2329]">
                Rerank API Endpoint
              </label>
              <Input
                id="kbp-rerank-url"
                name="rerank_base_url"
                value={plugins.rerank_base_url}
                onChange={(e) => setPlugins({ ...plugins, rerank_base_url: e.target.value })}
                placeholder="https://api.siliconflow.cn/v1/rerank"
                className="font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="kbp-rerank-model" className="mb-1 block font-medium text-[#1F2329]">
                  Rerank Model
                </label>
                <Input
                  id="kbp-rerank-model"
                  name="rerank_model"
                  value={plugins.rerank_model}
                  onChange={(e) => setPlugins({ ...plugins, rerank_model: e.target.value })}
                  placeholder="BAAI/bge-reranker-v2-m3"
                  className="font-mono"
                />
              </div>
              <div>
                <label htmlFor="kbp-rerank-key" className="mb-1 block font-medium text-[#1F2329]">
                  API Key {plugins.rerank_has_key ? `(${plugins.rerank_masked_key})` : '(未配置)'}
                </label>
                <Input.Password
                  id="kbp-rerank-key"
                  name="rerank_api_key"
                  autoComplete="new-password"
                  value={rerankKeyInput}
                  onChange={(e) => setRerankKeyInput(e.target.value)}
                  placeholder="留空则保持原加密密钥"
                  className="font-mono"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button size="small" icon={<Zap className="h-3.5 w-3.5" />} onClick={runTestRerank}>
                测试 Rerank 连通
              </Button>
              <Button size="small" type="primary" icon={<Save className="h-3.5 w-3.5" />} onClick={savePlugins}>
                保存插件配置
              </Button>
              {rerankTestMsg && (
                <Tag color={rerankTestMsg.includes('失败') ? 'error' : 'success'} variant="filled" className="m-0">
                  {rerankTestMsg}
                </Tag>
              )}
            </div>
          </div>
        </Card>
      </div>
    )
  }

  // ==================== VIEW 2: KB DETAIL WORKBENCH ====================
  if (selectedKB) {
    const kbCoverage = vectorCoverage(selectedKB)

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

    const kbSwitcherMenu: MenuProps['items'] = kbs.map((k) => ({
      key: k.id,
      label: (
        <div className="flex items-center justify-between gap-4 text-xs">
          <span data-i18n-ignore="true" className={k.id === selectedKB.id ? 'font-semibold text-[#0B7A56]' : 'text-[#1F2329]'}>{k.name}</span>
          <span className="font-mono text-[11px] text-[#8F959E]">{k.doc_count} 篇</span>
        </div>
      ),
      onClick: () => {
        setSelectedKbId(k.id)
        setDetailTab(k.kb_type === 'faq' ? 'faq' : 'docs')
      },
    }))

    const addDocMenuItems: MenuProps['items'] = [
      {
        key: 'upload',
        icon: <FileUp className="h-3.5 w-3.5 text-[#0D9468]" />,
        label: (
          <div>
            <div className="text-xs font-medium text-[#1F2329]">上传本地文件</div>
            <div className="text-[10.5px] text-[#8F959E]">PDF / Word / Excel / 图片多选</div>
          </div>
        ),
        onClick: () => fileInputRef.current?.click(),
      },
      {
        key: 'folder',
        icon: <FolderOpen className="h-3.5 w-3.5 text-[#0D9468]" />,
        label: (
          <div>
            <div className="text-xs font-medium text-[#1F2329]">{t('kbFolder.upload')}</div>
            <div className="text-[10.5px] text-[#8F959E]">{t('kbFolder.desc')}</div>
          </div>
        ),
        onClick: () => folderInputRef.current?.click(),
      },
      {
        key: 'paste',
        icon: <FileText className="h-3.5 w-3.5 text-[#4E5969]" />,
        label: (
          <div>
            <div className="text-xs font-medium text-[#1F2329]">粘贴 / 新建文档</div>
            <div className="text-[10.5px] text-[#8F959E]">直接输入制度或 Markdown</div>
          </div>
        ),
        onClick: () => setShowPasteDoc(true),
      },
      {
        key: 'url',
        icon: <Globe className="h-3.5 w-3.5 text-indigo-600" />,
        label: (
          <div>
            <div className="text-xs font-medium text-[#1F2329]">导入网页 URL</div>
            <div className="text-[10.5px] text-[#8F959E]">自动抓取正文并切片入库</div>
          </div>
        ),
        onClick: () => setShowURLModal(true),
      },
      {
        key: 'faq',
        icon: <HelpCircle className="h-3.5 w-3.5 text-amber-600" />,
        label: (
          <div>
            <div className="text-xs font-medium text-[#1F2329]">快速导入 FAQ</div>
            <div className="text-[10.5px] text-[#8F959E]">批量导入标准问答对</div>
          </div>
        ),
        onClick: () => setShowFAQModal(true),
      },
    ]

    const infoPopoverContent = (
      <div className="w-[320px] space-y-3 text-xs">
        <div className="flex items-center justify-between border-b border-[#EAECEF] pb-2">
          <span className="font-semibold text-[#1F2329]">知识库状态与配置概览</span>
          <Tag color="success" variant="filled" className="m-0 inline-flex items-center gap-1 text-[10.5px]">
            <Lock className="h-2.5 w-2.5" />
            {selectedKB.allowed_dept_ids.map(deptLabel).join(', ')}
          </Tag>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-md bg-[#F8F9FB] p-2.5">
            <div className="text-[#8F959E]">向量索引覆盖</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-[#0D9468]">
              {kbCoverage.percent === null ? t('kb.noVectors') : (
                <>
                  {kbCoverage.percent}%{' '}
                  <span className="text-[10px] font-normal text-[#8F959E]">
                    ({kbCoverage.embedded}/{kbCoverage.eligible})
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="rounded-md bg-[#F8F9FB] p-2.5">
            <div className="text-[#8F959E]">分块策略</div>
            <div className="mt-0.5 font-semibold text-[#1F2329]">
              {selectedKB.chunking_config?.enable_parent_child ? '父子分层' : '标题重叠'}
            </div>
            <div className="font-mono text-[10px] text-[#8F959E]">
              {selectedKB.chunk_size ?? 600}±{selectedKB.chunk_overlap ?? 100}
            </div>
          </div>
        </div>
        <Space size={4} wrap>
          <Tag color="success" variant="filled" className="m-0 text-[10.5px]">
            {humanizeRerankMode(selectedKB.advanced_config?.rerank_mode)}
          </Tag>
          {selectedKB.image_processing_config?.enabled && (
            <Tag variant="filled" className="m-0 text-[10.5px]">
              图片识别已开
            </Tag>
          )}
          {selectedKB.graph_config?.enabled && (
            <Tag variant="filled" className="m-0 text-[10.5px]">
              关联图谱已开
            </Tag>
          )}
        </Space>
        <div className="space-y-1 border-t border-[#EAECEF] pt-2">
          <div className="px-1 text-[10.5px] font-medium text-[#8F959E]">运维与迁移操作</div>
          <Button
            type="text"
            size="small"
            block
            className="justify-start text-xs"
            icon={<Activity className="h-3.5 w-3.5 text-[#0D9468]" />}
            onClick={() => {
              setKbInfoOpen(false)
              setHealthModalOpen(true)
            }}
          >
            知识体检（查重、过期与覆盖率）
          </Button>
          {isAdmin && (
            <Button
              type="text"
              size="small"
              block
              disabled={reindexing}
              className="justify-start text-xs"
              icon={<RefreshCw className={`h-3.5 w-3.5 text-[#0D9468] ${reindexing ? 'animate-spin' : ''}`} />}
              onClick={() => {
                setKbInfoOpen(false)
                reindexVectors(selectedKB.id)
              }}
            >
              {reindexing ? '本库向量重索引中...' : '本库向量重索引'}
            </Button>
          )}
          <Button
            type="text"
            size="small"
            block
            disabled={importingZip}
            className="justify-start text-xs"
            icon={<FileArchive className="h-3.5 w-3.5 text-[#646A73]" />}
            onClick={() => {
              setKbInfoOpen(false)
              zipImportInputRef.current?.click()
            }}
          >
            {importingZip ? '导入 ZIP 中...' : '批量导入 ZIP 归档'}
          </Button>
          <Button
            type="text"
            size="small"
            block
            className="justify-start text-xs"
            icon={<Download className="h-3.5 w-3.5 text-[#646A73]" />}
            onClick={() => {
              setKbInfoOpen(false)
              downloadWithAuth(
                `/api/v1/knowledge-bases/${selectedKB.id}/export`,
                `corpdock-kb-${selectedKB.id}.zip`,
              )
                .then(() => notify('已导出知识库全量备份 ZIP（含文档、FAQ 与图谱）'))
                .catch((e) => notifyFailure('导出失败：' + e.message))
            }}
          >
            导出知识库完整备份 ZIP
          </Button>
          <Button
            type="text"
            size="small"
            block
            className="justify-start text-xs"
            icon={<FileSpreadsheet className="h-3.5 w-3.5 text-[#646A73]" />}
            onClick={() => {
              setKbInfoOpen(false)
              downloadWithAuth(
                `/api/v1/knowledge-bases/${selectedKB.id}/documents/export-csv`,
                `corpdock-kb-${selectedKB.id}-ledger.csv`,
              )
                .then(() => notify('知识库文档与制度复核台账 CSV 已导出（UTF-8 BOM）'))
                .catch((e) => notifyFailure('导出台账失败：' + e.message))
            }}
          >
            导出制度复核台账 CSV
          </Button>
        </div>
      </div>
    )

    return (
      <div className="dock-page">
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
            if (files && files.length > 0) void uploadFiles(selectedKnowledgeFiles(files))
          }}
        />

        <input
          id="kbp-folder-upload"
          ref={folderInputRef}
          type="file"
          multiple
          {...{ webkitdirectory: '' }}
          aria-label={t('kbFolder.upload')}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void uploadFiles(selectedKnowledgeFiles(e.target.files))
          }}
        />

        {/* SINGLE-ROW BREADCRUMB + SEGMENTED TAB SWITCHER */}
        <div className="space-y-1.5 border-b border-[#EAECEF] pb-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Breadcrumb
                items={[
                  {
                    title: (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedKbId(null)
                          setKbInfoOpen(false)
                        }}
                        className="text-sm font-medium text-[#646A73] transition hover:text-[#1F2329]"
                      >
                        知识库
                      </button>
                    ),
                  },
                  {
                    title: (
                      <Dropdown menu={{ items: kbSwitcherMenu }} trigger={['click']}>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-sm font-semibold text-[#1F2329] transition hover:bg-black/[0.04]"
                        >
                          <span data-i18n-ignore="true" className="max-w-[240px] truncate">{selectedKB.name}</span>
                          <ChevronDown className="h-3.5 w-3.5 text-[#8F959E]" />
                        </button>
                      </Dropdown>
                    ),
                  },
                ]}
              />

              <Segmented
                size="small"
                value={isSecondaryTool ? undefined : detailTab}
                onChange={(val) => setDetailTab(val as any)}
                options={primaryTabs.map((t) => {
                  const Icon = t.icon
                  return {
                    value: t.id,
                    label: (
                      <span className="inline-flex items-center gap-1.5">
                        <Icon className="h-3.5 w-3.5" />
                        {t.label}
                      </span>
                    ),
                  }
                })}
              />
            </div>

            <Space size={6} wrap>
              {feedback()}
              {isSecondaryTool && (
                <Tag
                  color="success"
                  variant="filled"
                  closable
                  onClose={() => setDetailTab(selectedKB.kb_type === 'faq' ? 'faq' : 'docs')}
                  className="m-0 text-xs"
                >
                  {secondaryToolLabel[detailTab]}
                </Tag>
              )}
              <Popover
                open={kbInfoOpen}
                onOpenChange={setKbInfoOpen}
                trigger="click"
                placement="bottomRight"
                content={infoPopoverContent}
              >
                <Button
                  size="small"
                  type={kbInfoOpen ? 'default' : 'text'}
                  aria-label="知识库概览与运维操作"
                  title="概览指标、体检与导入导出"
                  icon={<Info className="h-4 w-4" />}
                />
              </Popover>
              {isAdmin && (
                <Tooltip title="知识库设置">
                  <Button
                    size="small"
                    type="text"
                    aria-label="知识库设置"
                    icon={<Settings2 className="h-4 w-4" />}
                    onClick={() => openEditWizard(selectedKB)}
                  />
                </Tooltip>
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
                    label: '精排模型配置 (Rerank)',
                    icon: <Plug className="h-3.5 w-3.5" />,
                    onClick: () => setDetailTab('plugins'),
                  },
                ]}
              />
            </Space>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[#646A73]">
            <span className="truncate">
              {selectedKB.description || '支持拖拽上传多格式文档、自动分块、Wiki 整理与图谱关联检索。'}
            </span>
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
            <KBImageGalleryPanel key={selectedKB.id}
              kbId={selectedKB.id}
              onOpenDocument={(docId, highlightHint) => {
                const found = docs.find((d) => d.id === docId)
                setPreviewHighlightQuery(highlightHint || '')
                setPreviewDoc(found || ({ id: docId, kb_id: selectedKB.id, filename: '' } as any))
              }}
            />
          </Suspense>
        )}

        {/* TAB: DOCUMENTS & CHUNKS */}
        {detailTab === 'docs' &&
          (() => {
            const allTags = Array.from(new Set(docs.flatMap((d) => d.tags || []))).sort()
            const pagedDocs = paginateItems(filteredDocs, docPage, docPageSize)
            const listError = docLoad === 'error' && (
              <Alert
                type="warning" showIcon
                title={t(docs.length ? 'kb.docsStale' : 'kb.docsError')}
                action={<Button size="small" onClick={() => {
                  setDocLoad('loading')
                  void loadDocs(selectedKB.id)
                }}>{t('kb.retry')}</Button>}
              />
            )
            const emptyDocs = listError || (docLoad === 'loading'
              ? <span role="status">{t('common.loading')}</span>
              : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t(docs.length ? 'kb.docsNoMatch' : 'kb.docsEmpty')} />)

            return (
              <div
                className={`relative space-y-3 rounded-lg transition ${dragOverDocs ? 'ring-2 ring-[#0D9468] ring-offset-2' : ''}`}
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
                  if (uploadingFile) return
                  void droppedKnowledgeFiles(e.dataTransfer).then(uploadFiles).catch(() => notifyFailure(t('kbFolder.readFailed')))
                }}
              >
                {dragOverDocs && (
                  <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-[#0D9468] bg-[#EEF7F3]/95">
                    <FileUp className="h-8 w-8 text-[#0D9468]" />
                    <div className="mt-2 text-sm font-semibold text-[#0B7A56]">松手即可批量解析入库</div>
                    <div className="mt-1 text-xs text-[#0D9468]">
                      {t('kbFolder.dropHint')}
                    </div>
                  </div>
                )}

                <FilterToolbar
                  className="mb-0"
                  left={
                    <>
                      <Tag variant="filled" className="m-0 text-[11px]">
                        {docLoad !== 'ready' && !docs.length ? '—'
                          : hasDocFilters ? t('kb.matches', { count: filteredDocs.length, total: docs.length })
                          : docs.length === 1 ? t('kb.oneDoc') : t('kb.docCount', { count: docs.length })}
                      </Tag>
                      {allTags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pl-1">
                          {docTagFilter && (
                            <Tag
                              closable
                              onClose={() => { resetDocumentSelection(); setDocTagFilter('') }}
                              color="success"
                              variant="filled"
                              className="m-0 text-[11px]"
                            >
                              #{docTagFilter}
                            </Tag>
                          )}
                          {allTags
                            .filter((tg) => tg !== docTagFilter)
                            .slice(0, 5)
                            .map((tg) => (
                              <Tag.CheckableTag
                                key={tg}
                                checked={false}
                                onChange={() => { resetDocumentSelection(); setDocTagFilter(tg) }}
                                className="m-0 rounded border border-[#EAECEF] bg-[#F8F9FB] text-[11px]"
                              >
                                #{tg}
                              </Tag.CheckableTag>
                            ))}
                        </div>
                      )}
                    </>
                  }
                  right={
                    <>
                      <Input
                        id="kb-doc-search"
                        name="kb-doc-search"
                        aria-label={t('kb.searchDocs')}
                        allowClear
                        value={docSearch}
                        onChange={(e) => {
                          setDocSearch(e.target.value)
                          resetDocumentSelection()
                        }}
                        prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                        placeholder={t('kb.quickSearch')}
                        title={t('kb.searchDocs')}
                        className="w-48"
                      />
                      <Segmented
                        size="small"
                        value={docTypeFilter}
                        onChange={(val) => {
                          setDocTypeFilter(val as typeof docTypeFilter)
                          resetDocumentSelection()
                        }}
                        options={[
                          { value: 'all', label: '全部' },
                          { value: 'document', label: '文档' },
                          { value: 'faq', label: 'FAQ' },
                        ]}
                      />
                      <Segmented
                        size="small"
                        value={docViewMode}
                        onChange={(val) => { setSelectedDocIds([]); setDocViewMode(val as 'list' | 'grid') }}
                        options={[
                          { value: 'list', title: t('kb.listView'), label: <span className="sr-only">{t('kb.listView')}</span>, icon: <List className="h-3.5 w-3.5" /> },
                          { value: 'grid', title: t('kb.gridView'), label: <span className="sr-only">{t('kb.gridView')}</span>, icon: <LayoutGrid className="h-3.5 w-3.5" /> },
                        ]}
                      />
                      <Dropdown menu={{ items: addDocMenuItems }} trigger={['click']} disabled={uploadingFile}>
                        <Button type="primary" loading={uploadingFile} icon={<Plus className="h-3.5 w-3.5" />}>
                          {uploadingFile ? t('kb.sending') : '添加文档'}
                        </Button>
                      </Dropdown>
                    </>
                  }
                />

                {/* Batch Selection Bar */}
                {selectedDocIds.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C5E6D8] bg-[#EEF7F3]/75 px-3.5 py-2 text-xs">
                    <span className="font-medium text-[#0B7A56]">{t('kb.selectedDocs', { count: selectedDocIds.length })}</span>
                    <Space size={6} wrap>
                      <Button
                        size="small"
                        disabled={batchBusy}
                        icon={<TagIcon className="h-3 w-3" />}
                        onClick={() => {
                          setBatchTagMode('append')
                          setBatchTagInput('')
                          setShowBatchTagModal(true)
                        }}
                      >
                        批量打标
                      </Button>
                      {isAdmin && (
                        <>
                          <Button
                            size="small"
                            disabled={batchBusy}
                            icon={<CheckCircle2 className="h-3 w-3" />}
                            onClick={() => batchMarkSelectedDocsReviewed(180)}
                          >
                            批量复核 (+180天)
                          </Button>
                          <Button
                            size="small"
                            disabled={batchBusy}
                            icon={<ArrowRightLeft className="h-3 w-3" />}
                            onClick={() => {
                              const firstOther = kbs.find((k) => k.id !== selectedKB.id)
                              setMoveTargetKBId(firstOther?.id || '')
                              setMoveMode('move')
                              setShowMoveDocsModal(true)
                            }}
                          >
                            移动/复制
                          </Button>
                          <Button size="small" danger disabled={batchBusy} icon={<Trash2 className="h-3 w-3" />} onClick={batchDeleteSelectedDocs}>
                            批量删除
                          </Button>
                        </>
                      )}
                      <Button size="small" type="text" onClick={() => setSelectedDocIds([])}>
                        取消
                      </Button>
                    </Space>
                  </div>
                )}

                {uploadQueue.length > 0 && (
                  <Card
                    variant="outlined"
                    size="small"
                    className="border-[#EAECEF] shadow-none"
                    title={
                      <span className="text-xs font-semibold text-[#1F2329]">
                        {t('kb.queueSummary', { done: receivedCount, total: uploadQueue.length })}
                      </span>
                    }
                    extra={
                      !uploadingFile ? (
                        <Button size="small" type="link" onClick={() => setUploadQueue([])}>
                          {t('kb.clearQueue')}
                        </Button>
                      ) : null
                    }
                  >
                    <div className="max-h-56 space-y-1.5 overflow-y-auto text-xs">
                      {uploadQueue.map((item, i) => (
                        <div
                          key={`${item.name}-${item.slot}`}
                          className={`rounded-md px-3 py-1.5 ${
                            item.fallback ? 'border border-amber-200 bg-amber-50/60' : 'bg-[#F8F9FB]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span data-i18n-ignore="true" title={item.name} className="mr-auto truncate font-medium text-[#1F2329]">{item.name}</span>
                            <Tag
                              color={outcomes[i]?.tone ?? (
                                item.status === 'done'
                                  ? item.fallback
                                    ? 'warning'
                                    : 'success'
                                  : item.status === 'error'
                                    ? 'error'
                                    : item.status === 'uploading'
                                      ? 'processing'
                                      : 'default'
                              )}
                              variant="filled"
                              className="m-0 max-w-[60%] whitespace-normal break-words text-[11px]"
                            >
                              {outcomes[i] ? t(outcomes[i].key)
                                : item.status === 'pending' ? t('kb.waitingToSend')
                                : item.status === 'uploading' ? t('kb.sending')
                                : item.unconfirmed ? t('kb.unknownReceipt')
                                : item.detail || t(item.status === 'done' ? 'kb.complete' : 'kb.processingError')}
                            </Tag>
                            {item.retry && (
                              <Button type="link" size="small" disabled={uploadingFile} title={t('kb.retryFileHint')}
                                onClick={() => item.retry && void uploadFiles([item.retry], item.slot)}>
                                {t('kb.retryTransfer')}
                              </Button>
                            )}
                            {item.unconfirmed && (
                              <Button type="link" size="small" onClick={() => {
                                resetDocumentFilters()
                                setDocSearch(item.name.split('/').pop() || item.name)
                                void loadDocs(selectedKB.id)
                                notify(t('kb.checkingReceipt'))
                              }}>
                                {t('kb.checkReceipt')}
                              </Button>
                            )}
                          </div>
                          {item.fallback && item.fallbackReason && (
                            <div className="mt-1 break-all font-mono text-[10.5px] text-amber-800">
                              回退原因：{item.fallbackReason}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                {filteredDocs.length > 0 && listError}
                {(docCounts.failed > 0 || docCounts.processing > 0 || hasDocFilters) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label={t('kb.filterStatus')}>
                    {(['all', 'processing', 'failed'] as const).map(status => {
                      const active = docStatus === status
                      if (status !== 'all' && !active && !docCounts[status]) return null
                      const label = status === 'all' ? t('kb.all') : status === 'processing' ? t('kb.working') : t('kb.processingError')
                      return (
                        <button key={status} type="button" aria-pressed={active}
                          className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#0B7A56] ${active
                            ? 'border-[#B1DFCD] bg-[#EAF8F1] text-[#086B4D]'
                            : 'border-[#E5E7EB] bg-white text-[#52525B] hover:bg-[#F7F8FA]'}`}
                          onClick={() => { if (!active) { setDocStatus(status); resetDocumentSelection() } }}>
                          {status !== 'all' && <span aria-hidden className={`size-1.5 rounded-full ${status === 'failed' ? 'bg-[#D94841]' : 'bg-[#3973C5]'}`} />}
                          {label} <span className="tabular-nums">{docCounts[status]}</span>
                        </button>
                      )
                    })}
                    {hasDocFilters && <Button type="link" size="small" onClick={resetDocumentFilters}>{t('kb.clearFilters')}</Button>}
                    {docLoad === 'ready' && docCounts.processing > 0 && (
                      <span className="text-[#666D78]" title={t('kb.progress', { count: docCounts.processing })}>{t('kb.progressShort')}</span>
                    )}
                    {isAdmin && retryableDocs.length > 0 && (
                      <Button size="small" className="ml-auto" loading={retryingFailedDocs}
                        disabled={!!reparsingDocId || docLoad !== 'ready'} onClick={retryMatchingDocs}>
                        {t('kb.retryMatching', { count: retryableDocs.length })}
                      </Button>
                    )}
                  </div>
                )}

                {/* DOCUMENT VIEW: GRID OR ANTD TABLE */}
                {docViewMode === 'grid' ? (
                  <div className="space-y-3">
                    {filteredDocs.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-[#EAECEF] bg-white py-16">
                        {emptyDocs}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                        {pagedDocs.items.map((d) => {
                          const isReparsing = reparsingDocId === d.id
                          const ch = describeParserChannel(d.parser_used, d.parser_trace)
                          return (
                            <div
                              key={d.id}
                              className="group flex flex-col justify-between rounded-lg border border-[#EAECEF] bg-white p-4 transition hover:border-[#0D9468]/45"
                            >
                              <div className="space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  <button
                                    type="button"
                                    disabled={isProcessing(d)}
                                    onClick={() => {
                                      setPreviewHighlightQuery('')
                                      setPreviewDoc(d)
                                    }}
                                    ref={focusedDoc?.id === d.id ? focusedButton : undefined}
                                    className={`flex min-w-0 flex-1 items-center gap-2.5 text-left ${focusedDoc?.id === d.id ? 'rounded bg-emerald-50 ring-2 ring-emerald-500' : ''}`}
                                  >
                                    <ArtifactFileIcon filename={d.filename} className="h-9 w-9 shrink-0" />
                                    <div className="min-w-0">
                                      <div data-i18n-ignore="true" className="truncate text-[13px] font-semibold text-[#1F2329] group-hover:text-[#0B7A56]">
                                        {d.filename}
                                      </div>
                                      {d.source_path && (
                                        <div data-i18n-ignore="true" title={d.source_path} className="mt-0.5 truncate text-[11px] text-[#8F959E]">
                                          {d.source_path.slice(0, d.source_path.lastIndexOf('/'))}
                                        </div>
                                      )}
                                      <div className="mt-0.5 text-[11px] text-[#8F959E]">
                                        {d.chunk_count === 1 ? t('kb.oneChunk') : t('kb.chunkCount', { count: d.chunk_count })} · {new Date(d.created_at).toLocaleDateString()}
                                      </div>
                                    </div>
                                  </button>
                                  <ActionMenu
                                    ariaLabel={t('kb.moreActions', { name: d.filename })}
                                    items={[
                                      {
                                        label: '在线阅读原文',
                                        disabled: isProcessing(d),
                                        icon: <BookOpen className="h-3.5 w-3.5" />,
                                        onClick: () => {
                                          setPreviewHighlightQuery('')
                                          setPreviewDoc(d)
                                        },
                                      },
                                      {
                                        label: '查看文本切片',
                                        disabled: isProcessing(d),
                                        icon: <Eye className="h-3.5 w-3.5" />,
                                        onClick: () => openChunkInspector(d),
                                      },
                                      {
                                        label: '编辑文档标签',
                                        icon: <TagIcon className="h-3.5 w-3.5" />,
                                        onClick: () => {
                                          setTagEditDoc(d)
                                          setTagInput((d.tags || []).join(', '))
                                        },
                                      },
                                      ...(d.object_key
                                        ? [
                                            {
                                              label: isReparsing ? '重新解析中...' : '重新解析原文件',
                                              icon: (
                                                <RefreshCw
                                                  className={`h-3.5 w-3.5 ${isReparsing ? 'animate-spin' : ''}`}
                                                />
                                              ),
                                              disabled: isReparsing || isProcessing(d),
                                              onClick: () => reparseDoc(d),
                                            },
                                          ]
                                        : []),
                                      {
                                        label: '自定义重切分',
                                        disabled: isProcessing(d),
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
                                        onClick: () => deleteDoc(d),
                                      },
                                    ]}
                                  />
                                </div>
                                {d.summary && (
                                  <p className="m-0 line-clamp-2 text-[11.5px] leading-relaxed text-[#646A73]">
                                    {d.summary}
                                  </p>
                                )}
                              </div>
                              <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#F0F1F3] pt-2.5 text-[11px]">
                                {processingStatus(d, ch.isFallback)}
                                <Tooltip title={ch.tooltip}>
                                  <Tag
                                    color={ch.isFallback ? 'warning' : 'default'}
                                    variant="filled"
                                    className="m-0 max-w-[170px] truncate text-[10.5px]"
                                  >
                                    {d.parser_used === 'background' ? t('kb.worker') : ch.label === 'Simple 文本' ? t('kb.plainText') : ch.label}
                                  </Tag>
                                </Tooltip>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                    {filteredDocs.length > 0 && (
                      <div className="overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
                        <Pagination
                          total={pagedDocs.total}
                          page={pagedDocs.page}
                          pageSize={docPageSize}
                          onPageChange={setDocPage}
                          onPageSizeChange={(sz) => {
                            setDocPageSize(sz)
                            setDocPage(1)
                          }}
                          pageSizeOptions={documentPageSizes}
                          compact
                          unit="篇文档"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
                    <Table<KBDocItem>
                      rowKey="id"
                      size="small"
                      dataSource={pagedDocs.items}
                      pagination={false}
                      scroll={{ x: 760 }}
                      locale={{
                        emptyText: emptyDocs,
                      }}
                      rowSelection={{
                        preserveSelectedRowKeys: true,
                        selectedRowKeys: selectedDocIds,
                        onChange: (keys) => setSelectedDocIds(keys.map(String)),
                      }}
                      columns={[
                        {
                          title: '文件名',
                          dataIndex: 'filename',
                          key: 'filename',
                          render: (_: any, d) => (
                            <button
                              type="button"
                              disabled={isProcessing(d)}
                              onClick={() => {
                                setPreviewHighlightQuery('')
                                setPreviewDoc(d)
                              }}
                              ref={focusedDoc?.id === d.id ? focusedButton : undefined}
                              className={`group flex max-w-md items-center gap-3 text-left ${focusedDoc?.id === d.id ? 'rounded bg-emerald-50 ring-2 ring-emerald-500' : ''}`}
                              title="点击在线阅读全文与多模态归档图集"
                            >
                              <ArtifactFileIcon filename={d.filename} className="h-8 w-8 shrink-0" />
                              <div className="min-w-0">
                                <div data-i18n-ignore="true" className="truncate text-[13px] font-medium text-[#1F2329] group-hover:text-[#0B7A56]">
                                  {d.filename}
                                </div>
                                {d.source_path && (
                                  <div data-i18n-ignore="true" title={d.source_path} className="mt-0.5 truncate text-[11px] text-[#8F959E]">
                                    {d.source_path.slice(0, d.source_path.lastIndexOf('/'))}
                                  </div>
                                )}
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#8F959E]">
                                  <span>
                                    {d.doc_type === 'wiki_sync'
                                      ? 'Wiki 同步'
                                      : d.source_url
                                        ? '网页导入'
                                        : d.doc_type === 'faq'
                                          ? 'FAQ'
                                          : '上传'}
                                  </span>
                                  <span>·</span>
                                  <span>{new Date(d.created_at).toLocaleString()}</span>
                                  <span>·</span>
                                  <span>{d.chunk_count === 1 ? t('kb.oneChunk') : t('kb.chunkCount', { count: d.chunk_count })}</span>
                                  {d.char_count > 0 && (
                                    <>
                                      <span>·</span>
                                      <span>{d.char_count} 字</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </button>
                          ),
                        },
                        {
                          title: '标签',
                          key: 'tags',
                          width: 210,
                          render: (_: any, d) => (
                            <div className="flex flex-wrap items-center gap-1">
                              {(d.tags || []).map((tg) => (
                                <Tag
                                  key={tg}
                                  color="success"
                                  variant="filled"
                                  className="m-0 cursor-pointer text-[10.5px]"
                                  onClick={() => { resetDocumentSelection(); setDocTagFilter(docTagFilter === tg ? '' : tg) }}
                                >
                                  #{tg}
                                </Tag>
                              ))}
                              <Button
                                size="small"
                                type="dashed"
                                className="h-5 px-1.5 text-[10.5px]"
                                onClick={() => {
                                  setTagEditDoc(d)
                                  setTagInput((d.tags || []).join(', '))
                                }}
                              >
                                {t('kb.addTag')}
                              </Button>
                            </div>
                          ),
                        },
                        {
                          title: '状态',
                          key: 'status',
                          width: 210,
                          render: (_: any, d) => {
                            const ch = describeParserChannel(d.parser_used, d.parser_trace)
                            const coverage = vectorCoverage(d)
                            return (
                              <div>
                                <div
                                  className="flex items-center gap-1.5 text-xs"
                                  title={`向量覆盖 ${coverage.embedded}/${coverage.eligible}${d.parent_chunk_count ? `（含 ${d.parent_chunk_count} 父段落容器）` : ''}\n${ch.tooltip}`}
                                >
                                  {processingStatus(d, ch.isFallback)}
                                  <Tag
                                    color={ch.isFallback ? 'warning' : 'default'}
                                    variant="filled"
                                    className="m-0 text-[10px]"
                                  >
                                    {d.parser_used === 'background' ? t('kb.worker') : ch.label === 'Simple 文本' ? t('kb.plainText') : ch.label}
                                  </Tag>
                                </div>
                                {coverage.eligible > 0 && <div className="mt-0.5 text-[10.5px] text-[#8F959E]">
                                  {t('kb.coverage', { count: coverage.embedded, total: coverage.eligible })}
                                  {(d.parent_chunk_count ?? 0) > 0 ? ` · ${d.parent_chunk_count} 父块` : ''}
                                </div>}
                                {ch.isFallback && ch.fallbackReason && (
                                  <div
                                    className="mt-0.5 max-w-[200px] truncate text-[10px] text-amber-700"
                                    title={ch.fallbackReason}
                                  >
                                    原因：{ch.fallbackReason}
                                  </div>
                                )}
                              </div>
                            )
                          },
                        },
                        {
                          title: '操作',
                          key: 'actions',
                          align: 'right',
                          width: 110,
                          render: (_: any, d) => {
                            const isReparsing = reparsingDocId === d.id
                            return (
                              <Space size={4}>
                                <Button
                                  size="small"
                                  disabled={isProcessing(d)}
                                  onClick={() => {
                                    setPreviewHighlightQuery('')
                                    setPreviewDoc(d)
                                  }}
                                >
                                  阅读
                                </Button>
                                <ActionMenu
                                  ariaLabel={t('kb.moreActions', { name: d.filename })}
                                  items={[
                                    {
                                      label: '查看文本切片',
                                      disabled: isProcessing(d),
                                      icon: <Eye className="h-3.5 w-3.5" />,
                                      onClick: () => openChunkInspector(d),
                                    },
                                    {
                                      label: '编辑文档标签',
                                      icon: <TagIcon className="h-3.5 w-3.5" />,
                                      onClick: () => {
                                        setTagEditDoc(d)
                                        setTagInput((d.tags || []).join(', '))
                                      },
                                    },
                                    ...(d.object_key
                                      ? [
                                          {
                                            label: isReparsing ? '重新解析中...' : '重新解析原文件',
                                            icon: (
                                              <RefreshCw
                                                className={`h-3.5 w-3.5 ${isReparsing ? 'animate-spin' : ''}`}
                                              />
                                            ),
                                            disabled: isReparsing || isProcessing(d),
                                            onClick: () => reparseDoc(d),
                                          },
                                        ]
                                      : []),
                                    {
                                      label: '自定义重切分',
                                      disabled: isProcessing(d),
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
                                      onClick: () => deleteDoc(d),
                                    },
                                  ]}
                                />
                              </Space>
                            )
                          },
                        },
                      ]}
                    />
                    <Pagination
                      total={filteredDocs.length}
                      page={pagedDocs.page}
                      pageSize={docPageSize}
                      onPageChange={setDocPage}
                      onPageSizeChange={(sz) => {
                        setDocPageSize(sz)
                        setDocPage(1)
                      }}
                      pageSizeOptions={documentPageSizes}
                      unit="篇文档"
                    />
                  </div>
                )}
              </div>
            )
          })()}

        {/* TAB: DEDICATED FAQ WORKBENCH */}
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

        {/* TAB: KNOWLEDGE GRAPH */}
        {detailTab === 'graph' && (
          <Suspense fallback={<KBPanelLoader />}>
            <KBGraphPanel key={selectedKB.id} canManage={isAdmin} kbId={selectedKB.id} onNotify={notify} />
          </Suspense>
        )}

        {/* TAB: RETRIEVAL & RBAC PLAYGROUND */}
        {detailTab === 'search' && (
          <div className="grid gap-4 lg:grid-cols-12">
            <Card
              variant="outlined"
              size="small"
              className="border-[#EAECEF] shadow-none lg:col-span-4"
              title={<span className="text-xs font-semibold text-[#1F2329]">检索参数与权限隔离调试</span>}
            >
              <div className="space-y-3.5 text-xs">
                <div>
                  <label htmlFor="kbp-test-query" className="mb-1 block font-medium text-[#1F2329]">
                    测试查询问题
                  </label>
                  <Input.TextArea
                    id="kbp-test-query"
                    name="kb_test_query"
                    rows={3}
                    placeholder="输入要测试的业务问题（按 ⌘/Ctrl + Enter 快速检索）"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !searching) {
                        e.preventDefault()
                        runRetrievalTest()
                      }
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="kbp-test-dept" className="mb-1 block font-medium text-[#1F2329]">
                    模拟员工部门（验证 SQL 硬隔离）
                  </label>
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
                    <label htmlFor="kbp-test-mode" className="mb-1 block font-medium text-[#1F2329]">
                      检索模式
                    </label>
                    <Select
                      id="kbp-test-mode"
                      value={testMode}
                      onChange={(val) => setTestMode(val as any)}
                      className="w-full"
                      options={[
                        { value: 'hybrid', label: '混合 (RRF)' },
                        { value: 'vector', label: '纯语义向量' },
                        { value: 'keyword', label: '纯中文关键词' },
                      ]}
                    />
                  </div>
                  <div>
                    <label htmlFor="kbp-test-topk" className="mb-1 block font-medium text-[#1F2329]">
                      返回 TopK
                    </label>
                    <InputNumber
                      id="kbp-test-topk"
                      min={1}
                      max={20}
                      value={testTopK}
                      onChange={(val) => setTestTopK(Number(val) || 5)}
                      className="w-full font-mono"
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-0.5 flex justify-between text-[#4E5969]">
                    <span>向量权重 / 关键词权重</span>
                    <span className="font-mono text-[#0D9468]">
                      {testVecW.toFixed(2)} / {(1 - testVecW).toFixed(2)}
                    </span>
                  </div>
                  <Slider min={0} max={1} step={0.05} value={testVecW} onChange={setTestVecW} />
                </div>
                <div>
                  <div className="mb-0.5 flex justify-between text-[#4E5969]">
                    <span>最低相似度阈值（支持自动降级）</span>
                    <span className="font-mono text-[#0D9468]">{testThreshold.toFixed(2)}</span>
                  </div>
                  <Slider min={0} max={0.8} step={0.02} value={testThreshold} onChange={setTestThreshold} />
                </div>
                <div className="space-y-2 border-t border-[#F0F1F3] pt-3">
                  <div>
                    <label htmlFor="kbp-test-rerank-mode" className="mb-1 block font-medium text-[#1F2329]">
                      重排精排引擎（Composite Reranker）
                    </label>
                    <Select
                      id="kbp-test-rerank-mode"
                      value={testRerankMode}
                      onChange={(val) => setTestRerankMode(val as any)}
                      className="w-full"
                      options={[
                        { value: 'auto', label: '自动择优（远程 → LLM → 本地精排）' },
                        { value: 'remote', label: '仅外部 Rerank API' },
                        { value: 'llm', label: '零边车 LLM 语义精排' },
                        { value: 'local', label: '零延迟本地中文双字复合精排' },
                        { value: 'off', label: '关闭精排（纯 RRF 融合）' },
                      ]}
                    />
                  </div>
                  <Checkbox checked={testHyDE} onChange={(e) => setTestHyDE(e.target.checked)}>
                    启用 HyDE 假设答案增强检索
                  </Checkbox>
                  <Checkbox checked={testMMR} onChange={(e) => setTestMMR(e.target.checked)}>
                    启用 MMR 多样性去重 (λ={testMMRLambda})
                  </Checkbox>
                  <Checkbox checked={testNeighborWindow} onChange={(e) => setTestNeighborWindow(e.target.checked)}>
                    启用邻域上下文扩展 (#k±1)
                  </Checkbox>
                  <Checkbox checked={testScopeOnlyCurrent} onChange={(e) => setTestScopeOnlyCurrent(e.target.checked)}>
                    仅检索当前知识库（取消则跨所有授权库）
                  </Checkbox>
                  <div className="pt-1">
                    <label htmlFor="kbp-test-docs" className="mb-1 block font-medium text-[#1F2329]">
                      按指定文档限定（多选，可选）
                    </label>
                    <Select
                      id="kbp-test-docs"
                      mode="multiple"
                      allowClear
                      size="small"
                      maxTagCount="responsive"
                      className="w-full"
                      value={testDocIds}
                      onChange={(vals) => setTestDocIds(vals)}
                      placeholder="默认检索全部已索引文档..."
                      optionFilterProp="label"
                      options={docs
                        .filter((d) => d.doc_type !== 'faq')
                        .map((d) => ({ value: d.id, label: d.filename }))}
                    />
                  </div>
                  <div className="pt-1">
                    <label htmlFor="kbp-test-tags" className="mb-1 block font-medium text-[#1F2329]">
                      按标签过滤（逗号分隔，可选）
                    </label>
                    <Input
                      id="kbp-test-tags"
                      name="kb_test_tags"
                      size="small"
                      value={testTags}
                      onChange={(e) => setTestTags(e.target.value)}
                      placeholder="如：差旅报销, 2026制度"
                    />
                  </div>
                </div>
                <div className="space-y-1.5 border-t border-[#F0F1F3] pt-2.5">
                  <div className="text-[11px] font-medium text-[#646A73]">一键场景策略预设</div>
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
                      <Tooltip key={preset.label} title={preset.hint}>
                        <Button size="small" onClick={preset.apply}>
                          {preset.label}
                        </Button>
                      </Tooltip>
                    ))}
                  </div>
                </div>
                <Button
                  type="primary"
                  block
                  loading={searching}
                  icon={<Search className="h-3.5 w-3.5" />}
                  onClick={runRetrievalTest}
                >
                  {searching ? '混合检索与精排中...' : '运行召回实测'}
                </Button>
              </div>
            </Card>

            <div className="space-y-3 lg:col-span-8">
              {searchResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C5E6D8] bg-[#EEF7F3]/70 px-4 py-2.5 text-xs">
                  <Space size={6} wrap>
                    <span className="font-medium text-[#1F2329]">
                      执行引擎：<span className="font-mono text-[#0B7A56]">{searchResult.engine_used}</span>
                    </span>
                    {searchResult.rerank_driver && (
                      <Tag color="purple" variant="filled" className="m-0 font-mono text-[10.5px]">
                        精排：{searchResult.rerank_driver}
                      </Tag>
                    )}
                    {searchResult.hyde_used && (
                      <Tag color="warning" variant="filled" className="m-0 font-mono text-[10.5px]">
                        HyDE 已启用
                      </Tag>
                    )}
                  </Space>
                  <Space size={6} wrap>
                    <span className="font-mono text-[#4E5969]">
                      命中 {searchResult.items.length} 条 · 耗时 {searchResult.latency_ms}ms
                    </span>
                    {searchResult.rerank_driver && searchResult.rerank_driver !== 'off' && (
                      <Button
                        size="small"
                        loading={comparingBaseline}
                        onClick={runBaselineCompare}
                      >
                        对比无精排 A/B
                      </Button>
                    )}
                    <Button size="small" onClick={openPromoteSearchToEval}>
                      加入评测集
                    </Button>
                    <Button
                      size="small"
                      icon={diagCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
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
                            score: diagnosticScore(h.score),
                            vector_score: diagnosticScore(h.vector_score),
                            keyword_score: diagnosticScore(h.keyword_score),
                            rrf_score: diagnosticScore(h.rrf_score),
                            rerank_score: diagnosticScore(h.rerank_score),
                          })),
                        }
                        void copyTextReliable(JSON.stringify(payload, null, 2)).then((ok) => {
                          if (ok) {
                            setDiagCopied(true)
                            setTimeout(() => setDiagCopied(false), 2000)
                          }
                        })
                      }}
                    >
                      {diagCopied ? '已复制诊断' : '复制诊断 JSON'}
                    </Button>
                  </Space>
                </div>
              )}

              {searchResult && baselineResult && (
                <div className="rounded-lg border border-[#D8E5FA] bg-[#F5F9FF] px-4 py-3 text-xs">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#1F2329]">
                      Rerank 精排 A/B 对比（Top-3 排名变化 · 精排耗时差{' '}
                      <span className="font-mono text-[#0B7A56]">
                        {searchResult.latency_ms - baselineResult.latency_ms >= 0 ? '+' : ''}
                        {searchResult.latency_ms - baselineResult.latency_ms}ms
                      </span>
                      ）
                    </span>
                    <Button size="small" type="text" onClick={() => setBaselineResult(null)}>
                      收起对比
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    <div className="rounded border border-[#E5E7EB] bg-white p-2.5">
                      <div className="mb-1.5 text-[11px] font-medium text-[#646A73]">
                        无精排基线（纯 RRF · {baselineResult.latency_ms}ms）
                      </div>
                      {baselineResult.items.slice(0, 3).map((b, bi) => (
                        <div key={`base-${b.chunk_id}-${bi}`} className="truncate py-0.5 text-[11.5px] text-[#4E5969]">
                          <span className="mr-1.5 font-mono text-[#8F959E]">#{bi + 1}</span>
                          {b.title}
                          {b.heading_path ? ` · ${b.heading_path}` : ''}
                        </div>
                      ))}
                      {baselineResult.items.length === 0 && <div className="text-[11px] text-[#8F959E]">无命中</div>}
                    </div>
                    <div className="rounded border border-[#C5E6D8] bg-white p-2.5">
                      <div className="mb-1.5 text-[11px] font-medium text-[#0B7A56]">
                        开启精排后（{searchResult.rerank_driver} · {searchResult.latency_ms}ms）
                      </div>
                      {searchResult.items.slice(0, 3).map((cur, ci) => {
                        const prevIdx = baselineResult.items.findIndex((b) => b.chunk_id === cur.chunk_id)
                        const delta = prevIdx >= 0 ? prevIdx - ci : null
                        return (
                          <div key={`cur-${cur.chunk_id}-${ci}`} className="flex items-center justify-between gap-2 py-0.5 text-[11.5px] text-[#1F2329]">
                            <span className="truncate">
                              <span className="mr-1.5 font-mono font-semibold text-[#0D9468]">#{ci + 1}</span>
                              {cur.title}
                              {cur.heading_path ? ` · ${cur.heading_path}` : ''}
                            </span>
                            {delta === null ? (
                              <Tag color="success" variant="filled" className="m-0 shrink-0 text-[10px]">
                                新进 Top3
                              </Tag>
                            ) : delta > 0 ? (
                              <Tag color="success" variant="filled" className="m-0 shrink-0 font-mono text-[10px]">
                                ↑+{delta}
                              </Tag>
                            ) : delta < 0 ? (
                              <Tag color="warning" variant="filled" className="m-0 shrink-0 font-mono text-[10px]">
                                ↓{delta}
                              </Tag>
                            ) : (
                              <Tag variant="filled" className="m-0 shrink-0 font-mono text-[10px]">
                                持平
                              </Tag>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )}

              {!searchResult ? (
                <div className="rounded-lg border border-dashed border-[#EAECEF] bg-white py-16">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="调整左侧参数并点击「运行召回实测」，即可直观查看每条切片的语义向量分、关键词匹配分、融合排序分与精排明细。"
                  />
                </div>
              ) : searchResult.items.length === 0 ? (
                <div className="rounded-lg border border-[#EAECEF] bg-white py-16">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="未命中任何片段（可能被部门 RBAC 硬隔离拦截或未达相似度阈值）。"
                  />
                </div>
              ) : (
                searchResult.items.map((h, i) => (
                  <Card key={[h.chunk_id, i].join("-")} variant="outlined" size="small" className="border-[#EAECEF] shadow-none">
                    <div className="space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Space size={6} wrap>
                          <Tag color="success" variant="solid" className="m-0 font-mono text-[10.5px]">
                            [{i + 1}]
                          </Tag>
                          <span className="font-semibold text-[#1F2329]">{h.title}</span>
                          {h.heading_path && (
                            <Tag variant="filled" className="m-0 text-[10.5px]">
                              § {h.heading_path}
                            </Tag>
                          )}
                          <Tag color="success" variant="filled" className="m-0 text-[10.5px]">
                            {h.match_type}
                          </Tag>
                          {h.parent_resolved && (
                            <Tag color="geekblue" variant="filled" className="m-0 text-[10.5px]">
                              父块溯源 Small-to-Big
                            </Tag>
                          )}
                          {h.faq_boosted && (
                            <Tag color="warning" variant="filled" className="m-0 text-[10.5px]">
                              FAQ 优先加权
                            </Tag>
                          )}
                        </Space>
                        <span className="font-mono text-xs font-semibold text-[#0D9468]">
                          综合分 {displayScore(h.score)}
                        </span>
                      </div>
                      {h.image_url && (
                        <a href={h.image_url} target="_blank" rel="noreferrer" className="block">
                          <img
                            src={h.image_url}
                            alt={h.title}
                            className="max-h-44 rounded-md border border-[#EAECEF] bg-[#F8F9FB] object-contain"
                          />
                        </a>
                      )}
                      <p data-i18n-ignore="true" className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed text-[#4E5969]">{h.content}</p>
                      {h.neighbor_context && (
                        <div className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md bg-[#F8F9FB] p-2.5 text-[11px] leading-relaxed text-[#4E5969]">
                          <div className="mb-1 font-semibold text-indigo-700">邻域扩展上下文 (#k±1)</div>
                          {h.neighbor_context}
                        </div>
                      )}
                      <div className="space-y-2 border-t border-[#F0F1F3] pt-2.5">
                        <div className="grid gap-3 sm:grid-cols-3 text-[10.5px]">
                          {[
                            { label: '向量语义', val: h.vector_score, color: '#0D9468' },
                            { label: '关键词匹配', val: h.keyword_score, color: '#0F766E' },
                            {
                              label: h.rerank_score > 0 ? 'Rerank 精排' : 'RRF 融合',
                              val: h.rerank_score > 0 ? h.rerank_score : Number.isFinite(h.rrf_score) ? Math.min(1, h.rrf_score * 30) : NaN,
                              raw: h.rerank_score > 0 ? h.rerank_score : h.rrf_score,
                              color: '#7C3AED',
                            },
                          ].map((m) => (
                            <div key={m.label}>
                              <div className="flex items-center justify-between font-mono text-[#8F959E]">
                                <span>{m.label}</span>
                                <span className="text-[#1F2329]">{displayScore(m.raw ?? m.val)}</span>
                              </div>
                              <Progress
                                percent={Number.isFinite(m.val) ? Math.min(100, Math.max(0, Math.round(m.val * 100))) : 0}
                                size="small"
                                showInfo={false}
                                strokeColor={m.color}
                                className="mb-0"
                              />
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-[#8F959E]">
                          <span>
                            知识库：{h.kb_name} · doc_id: {h.document_id}
                          </span>
                          <Space size={6}>
                            {h.chunk_id && (h.kb_id || selectedKB?.id) && (
                              <Popconfirm
                                title="屏蔽此干扰切片？"
                                description="屏蔽后该切片不再参与检索召回，可随时在「查看文本切片」中重新启用。"
                                okText="屏蔽"
                                cancelText="取消"
                                onConfirm={async () => {
                                  const targetKBId = h.kb_id || selectedKB?.id
                                  if (!targetKBId || !h.chunk_id) return
                                  setDisablingHitId(h.chunk_id)
                                  try {
                                    await apiJSON(
                                      `/api/v1/knowledge-bases/${targetKBId}/chunks/${encodeURIComponent(h.chunk_id)}`,
                                      {
                                        method: 'PUT',
                                        body: JSON.stringify({ content: '', enabled: false }),
                                      },
                                    )
                                    setSearchResult((prev) =>
                                      prev
                                        ? { ...prev, items: prev.items.filter((x) => x.chunk_id !== h.chunk_id) }
                                        : prev,
                                    )
                                    notify('已屏蔽该干扰切片，后续检索将自动跳过')
                                  } catch (e: any) {
                                    notifyFailure(e?.message || '屏蔽切片失败')
                                  } finally {
                                    setDisablingHitId('')
                                  }
                                }}
                              >
                                <Button
                                  size="small"
                                  loading={disablingHitId === h.chunk_id}
                                >
                                  屏蔽此切片
                                </Button>
                              </Popconfirm>
                            )}
                            {h.document_id && (
                              <Button
                                size="small"
                                icon={<Eye className="h-3 w-3" />}
                                onClick={() => {
                                  setPreviewHighlightQuery(h.content?.slice(0, 140) || query || '')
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
                                }}
                              >
                                阅读原文
                              </Button>
                            )}
                          </Space>
                        </div>
                      </div>
                    </div>
                  </Card>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB: QUICK SETTINGS + LIVE CHUNKING DEBUGGER */}
        {detailTab === 'settings' && (
          <div className="grid gap-4 lg:grid-cols-12">
            <Card
              variant="outlined"
              size="small"
              className="border-[#EAECEF] shadow-none lg:col-span-6"
              title={<span className="text-xs font-semibold text-[#1F2329]">知识库快捷配置</span>}
              extra={
                <Space size={8}>
                  <Button
                    size="small"
                    icon={<Settings2 className="h-3 w-3" />}
                    onClick={() => openEditWizard(selectedKB)}
                  >
                    10 标签完整设置
                  </Button>
                  <Popconfirm
                    title={`确认删除知识库「${selectedKB.name}」及其所有文档？`}
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => deleteKB(selectedKB.id)}
                  >
                    <Button size="small" type="link" danger>
                      删除该知识库
                    </Button>
                  </Popconfirm>
                </Space>
              }
            >
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="kbp-cfg-name" className="mb-1 block font-medium text-[#1F2329]">
                      知识库名称
                    </label>
                    <Input
                      id="kbp-cfg-name"
                      name="kb_cfg_name"
                      value={cfgForm.name || ''}
                      onChange={(e) => setCfgForm({ ...cfgForm, name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor="kbp-cfg-type" className="mb-1 block font-medium text-[#1F2329]">
                      知识库类型
                    </label>
                    <Select
                      id="kbp-cfg-type"
                      value={cfgForm.kb_type || 'document'}
                      onChange={(val) => setCfgForm({ ...cfgForm, kb_type: val })}
                      className="w-full"
                      options={[
                        { value: 'document', label: '文档知识库 (Header-Aware 切片)' },
                        { value: 'faq', label: 'FAQ 问答库 (1.25x 精准优先)' },
                      ]}
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 font-medium text-[#1F2329]">部门硬隔离可见范围 (SQL RBAC)</div>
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

                <div className="grid grid-cols-2 gap-4 rounded-lg bg-[#F8F9FB] p-3.5">
                  <div>
                    <div className="mb-0.5 flex justify-between font-medium text-[#1F2329]">
                      <span>切片大小 (Chunk Size)</span>
                      <span className="font-mono text-[#0D9468]">{cfgForm.chunk_size || 600} 字</span>
                    </div>
                    <Slider
                      min={200}
                      max={1500}
                      step={50}
                      value={cfgForm.chunk_size || 600}
                      onChange={(val) => setCfgForm({ ...cfgForm, chunk_size: val })}
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between font-medium text-[#1F2329]">
                      <span>重叠窗口 (Overlap)</span>
                      <span className="font-mono text-[#0D9468]">{cfgForm.chunk_overlap || 100} 字</span>
                    </div>
                    <Slider
                      min={0}
                      max={300}
                      step={20}
                      value={cfgForm.chunk_overlap || 100}
                      onChange={(val) => setCfgForm({ ...cfgForm, chunk_overlap: val })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="kbp-cfg-retrieval" className="mb-1 block font-medium text-[#1F2329]">
                      默认检索模式
                    </label>
                    <Select
                      id="kbp-cfg-retrieval"
                      value={cfgForm.retrieval_mode || 'hybrid'}
                      onChange={(val) => setCfgForm({ ...cfgForm, retrieval_mode: val })}
                      className="w-full"
                      options={[
                        { value: 'hybrid', label: '混合 (RRF)' },
                        { value: 'vector', label: '纯语义向量' },
                        { value: 'keyword', label: '纯中文关键词' },
                      ]}
                    />
                  </div>
                  <div>
                    <label htmlFor="kbp-cfg-parser" className="mb-1 block font-medium text-[#1F2329]">
                      文档解析器
                    </label>
                    <Select
                      id="kbp-cfg-parser"
                      value={cfgForm.parser_driver || 'weknora-docreader'}
                      onChange={(val) => setCfgForm({ ...cfgForm, parser_driver: val })}
                      className="w-full"
                      options={[
                        { value: 'weknora-docreader', label: '内置多格式解析引擎' },
                        { value: 'mineru', label: 'MinerU (OCR 扫描件)' },
                        { value: 'docling', label: 'Docling' },
                      ]}
                    />
                  </div>
                  <div>
                    <label htmlFor="kbp-cfg-embedding" className="mb-1 block font-medium text-[#1F2329]">
                      Embedding 模型
                    </label>
                    <Input
                      id="kbp-cfg-embedding"
                      name="kb_cfg_embedding_model"
                      value={cfgForm.embedding_model || 'text-embedding-3-small'}
                      onChange={(e) => setCfgForm({ ...cfgForm, embedding_model: e.target.value })}
                      className="font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="kbp-cfg-faq-boost" className="mb-1 block font-medium text-[#1F2329]">
                      FAQ 精准加权系数
                    </label>
                    <InputNumber
                      id="kbp-cfg-faq-boost"
                      step={0.05}
                      value={cfgForm.faq_score_boost ?? 1.25}
                      onChange={(val) => setCfgForm({ ...cfgForm, faq_score_boost: Number(val) || 1.25 })}
                      className="w-full font-mono"
                    />
                  </div>
                </div>

                <Space size={20} wrap>
                  <Checkbox
                    checked={cfgForm.mmr_enabled ?? true}
                    onChange={(e) => setCfgForm({ ...cfgForm, mmr_enabled: e.target.checked })}
                  >
                    开启 MMR 多样性去重
                  </Checkbox>
                  <Checkbox
                    checked={cfgForm.rerank_enabled ?? false}
                    onChange={(e) => setCfgForm({ ...cfgForm, rerank_enabled: e.target.checked })}
                  >
                    开启外部 Rerank 精排
                  </Checkbox>
                </Space>

                <div>
                  <Button type="primary" icon={<Save className="h-3.5 w-3.5" />} onClick={saveKBSettings}>
                    保存知识库配置
                  </Button>
                </div>
              </div>
            </Card>

            <Card
              variant="outlined"
              size="small"
              className="border-[#EAECEF] shadow-none lg:col-span-6"
              title={
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1F2329]">
                  <Scissors className="h-3.5 w-3.5 text-[#0D9468]" />
                  实时分段预览调试器
                  {previewChunks.length > 0 && (
                    <Tag variant="filled" color="success" className="m-0 font-mono text-[10px]">
                      {previewChunks.length} 片 · 均{' '}
                      {Math.round(
                        previewChunks.reduce((acc, c) => acc + (c.char_count || (c.content || '').length), 0) /
                          previewChunks.length,
                      )}{' '}
                      字
                    </Tag>
                  )}
                </span>
              }
              extra={
                <Button size="small" loading={previewLoading} onClick={() => runChunkPreview()}>
                  预览当前滑块切分效果
                </Button>
              }
            >
              <div className="space-y-3 text-xs">
                {docs.filter((d) => (d.status === 'indexed' || d.status === 'ready') && d.doc_type !== 'faq').length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="shrink-0 text-[11px] font-medium text-[#646A73]">载入本库真实文档：</span>
                    <Select
                      size="small"
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      className="min-w-[220px] flex-1"
                      placeholder="默认使用内置示例文本，或选择本库真实文档预览切片"
                      value={previewDocId || undefined}
                      onChange={(val) => loadDocForChunkPreview(val || '')}
                      options={docs
                        .filter((d) => (d.status === 'indexed' || d.status === 'ready') && d.doc_type !== 'faq')
                        .slice(0, 60)
                        .map((d) => ({
                          value: d.id,
                          label: `${d.filename} (${d.chunk_count} 片)`,
                        }))}
                    />
                  </div>
                )}
                <Input.TextArea
                  id="kbp-chunk-preview-sample"
                  name="kb_chunk_preview_sample"
                  aria-label="实时切片预览示例文本"
                  rows={5}
                  value={previewSample}
                  onChange={(e) => setPreviewSample(e.target.value)}
                  className="font-mono text-[11px]"
                />
                {previewHeadings.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#646A73]">自动提取目录 TOC：</span>
                    {previewHeadings.map((h) => (
                      <Tag key={h} variant="filled" className="m-0 text-[10.5px]">
                        {h}
                      </Tag>
                    ))}
                  </div>
                )}
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {previewChunks.length === 0 ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="调整左侧「切片大小 / 重叠窗口」滑块后点击上方预览按钮，立即查看真实切分效果。"
                    />
                  ) : (
                    previewChunks.map((ch, idx) => {
                      const num = (ch.chunk_index ?? ch.index ?? idx) + 1
                      return (
                        <div key={`preview-${num}-${idx}`} className="rounded-md border border-[#EAECEF] bg-[#F8F9FB] p-3">
                          <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B7A56]">
                              <span>
                                Chunk #{num} · {ch.heading_path || '正文'}
                              </span>
                              {(ch.chunk_type === 'parent' || ch.chunk_type === 'child') && (
                                <Tag
                                  variant="filled"
                                  color={ch.chunk_type === 'parent' ? 'blue' : 'cyan'}
                                  className="m-0 text-[10px]"
                                >
                                  {ch.chunk_type === 'parent' ? '父块' : '子块'}
                                </Tag>
                              )}
                            </span>
                            <span className="shrink-0 font-mono text-[#8F959E]">
                              {ch.char_count || (ch.content || '').length} 字符
                            </span>
                          </div>
                          <pre className="m-0 whitespace-pre-wrap font-sans text-[11.5px] leading-relaxed text-[#4E5969]">
                            {ch.content}
                          </pre>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </Card>
          </div>
        )}

        {/* TAB: PLUGINS */}
        {detailTab === 'plugins' && renderPluginsPanel()}

        {/* ==================== CHUNK INSPECTOR MODAL ==================== */}
        <Modal
          open={Boolean(inspectDoc)}
          onCancel={() => {
            setInspectDoc(null)
            setChunkSearch('')
            setChunkStatusFilter('all')
            setChunkTypeFilter('all')
          }}
          footer={null}
          destroyOnHidden
          width={880}
          title={
            inspectDoc ? (
              <div>
                <div className="text-sm font-semibold text-[#1F2329]">切片浏览器 · {inspectDoc.filename}</div>
                <div className="text-[11px] font-normal text-[#646A73]">
                  共 {chunks.length} 个切片；支持在线修改正文（保存后自动重新向量化）、启用/禁用或删除噪点切片
                </div>
              </div>
            ) : null
          }
          styles={{ body: { paddingTop: 12 } }}
        >
          {inspectDoc &&
            (() => {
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
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <Space size={8} wrap>
                      <Input
                        id="kb-chunk-search"
                        name="kb_chunk_search"
                        aria-label="按关键词或章节筛选切片"
                        size="small"
                        allowClear
                        value={chunkSearch}
                        onChange={(e) => setChunkSearch(e.target.value)}
                        prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                        placeholder="搜索切片正文、章节或序号..."
                        className="w-56"
                      />
                      <Segmented
                        size="small"
                        value={chunkStatusFilter}
                        onChange={(val) => setChunkStatusFilter(val as any)}
                        options={[
                          { value: 'all', label: `全部 (${chunks.length})` },
                          { value: 'enabled', label: `已启用 (${enabledCnt})` },
                          { value: 'disabled', label: `已停用 (${disabledCnt})` },
                        ]}
                      />
                      <Select
                        id="kb-chunk-type-filter"
                        size="small"
                        value={chunkTypeFilter}
                        onChange={setChunkTypeFilter}
                        className="w-28"
                        options={[
                          { value: 'all', label: '全部类型' },
                          { value: 'text', label: '正文切片' },
                          { value: 'parent', label: '父段落' },
                          { value: 'child', label: '子切片' },
                          { value: 'image', label: '图文图片' },
                          { value: 'question', label: '关联问法' },
                        ]}
                      />
                    </Space>
                    <Space size={8}>
                      <span className="text-[11px] text-[#646A73]">
                        显示 <strong className="text-[#1F2329]">{filteredChunks.length}</strong> / {chunks.length} 个切片
                      </span>
                      <Button
                        size="small"
                        type={showAddChunkForm ? 'default' : 'primary'}
                        icon={<Plus className="h-3.5 w-3.5" />}
                        onClick={() => setShowAddChunkForm((v) => !v)}
                      >
                        {showAddChunkForm ? '收起补录' : '补增切片'}
                      </Button>
                    </Space>
                  </div>

                  {showAddChunkForm && (
                    <div className="space-y-2 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] p-3 text-xs">
                      <div className="font-medium text-[#0B7A56]">手工补增补充切片（保存后立即计算 1024 维检索向量）</div>
                      <Input
                        id="kb-add-chunk-heading"
                        size="small"
                        value={newChunkHeading}
                        onChange={(e) => setNewChunkHeading(e.target.value)}
                        placeholder="章节标题 / 语境路径（可选，如：第三章 > 补充修订条款）"
                      />
                      <Input.TextArea
                        id="kb-add-chunk-content"
                        rows={3}
                        value={newChunkContent}
                        onChange={(e) => setNewChunkContent(e.target.value)}
                        placeholder="输入需要补充的业务规则、指标口径或最新纠偏正文..."
                      />
                      <div className="flex justify-end gap-2">
                        <Button size="small" onClick={() => setShowAddChunkForm(false)} disabled={creatingChunk}>
                          取消
                        </Button>
                        <Button
                          size="small"
                          type="primary"
                          loading={creatingChunk}
                          onClick={() => void createManualChunk()}
                        >
                          保存并向量化
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="max-h-[60vh] space-y-2.5 overflow-y-auto rounded-lg bg-[#F5F6F8] p-3 text-xs">
                    {filteredChunks.length === 0 ? (
                      <div className="rounded-md bg-white py-12">
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配的切片内容" />
                      </div>
                    ) : (
                      filteredChunks.map((ch) => {
                        const isEditing = editingChunkId === ch.id
                        return (
                          <div
                            key={ch.id}
                            className={`rounded-lg border bg-white p-3.5 ${
                              ch.enabled ? 'border-[#EAECEF]' : 'border-dashed border-amber-300 opacity-75'
                            }`}
                          >
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                              <Space size={6} wrap>
                                <Tag color="success" variant="filled" className="m-0 font-mono text-[10.5px]">
                                  #{ch.chunk_index}
                                </Tag>
                                {ch.chunk_type && ch.chunk_type !== 'text' && (
                                  <Tag
                                    color={
                                      ch.chunk_type === 'parent'
                                        ? 'geekblue'
                                        : ch.chunk_type === 'child'
                                          ? 'blue'
                                          : ch.chunk_type === 'image'
                                            ? 'magenta'
                                            : 'gold'
                                    }
                                    variant="filled"
                                    className="m-0 text-[10.5px]"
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
                                  </Tag>
                                )}
                                {ch.heading_path && (
                                  <Tag variant="filled" className="m-0 text-[10.5px]">
                                    § {ch.heading_path}
                                  </Tag>
                                )}
                                <Tag
                                  color={
                                    ch.chunk_type === 'parent'
                                      ? 'geekblue'
                                      : ch.has_vector
                                        ? 'success'
                                        : 'warning'
                                  }
                                  variant="filled"
                                  className="m-0 text-[10.5px]"
                                >
                                  {ch.chunk_type === 'parent' ? '父块容器' : ch.has_vector ? '已索引' : '待索引'}
                                </Tag>
                                <span className="font-mono text-[10.5px] text-[#8F959E]">{ch.char_count} 字</span>
                              </Space>
                              <Space size={4}>
                                <Button
                                  size="small"
                                  type="text"
                                  loading={busyChunkId === ch.id}
                                  onClick={() => saveChunkEdit(ch, ch.content, !ch.enabled)}
                                >
                                  {ch.enabled ? '停用' : '启用'}
                                </Button>
                                <Button
                                  size="small"
                                  type="text"
                                  disabled={busyChunkId === ch.id}
                                  icon={<Edit3 className="h-3 w-3" />}
                                  onClick={() => {
                                    setEditingChunkId(ch.id)
                                    setEditingChunkText(ch.content)
                                  }}
                                >
                                  编辑
                                </Button>
                                {isAdmin && (
                                  <ActionMenu items={[
                                    { label: t('chunkHistory.title'), icon: <History className="h-3.5 w-3.5" />, onClick: () => setHistoryChunk(ch), disabled: busyChunkId === ch.id },
                                    { label: t('common.delete'), icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onClick: () => deleteChunk(ch), disabled: busyChunkId === ch.id },
                                  ]} />
                                )}
                              </Space>
                            </div>

                            {isEditing ? (
                              <div className="space-y-2">
                                <Input.TextArea
                                  id="kbp-edit-chunk-text"
                                  name="kb_edit_chunk_text"
                                  aria-label="编辑切片正文"
                                  rows={4}
                                  value={editingChunkText}
                                  onChange={(e) => setEditingChunkText(e.target.value)}
                                />
                                <div className="flex justify-end gap-2">
                                  <Button size="small" onClick={() => setEditingChunkId(null)}>
                                    取消
                                  </Button>
                                  <Button
                                    size="small"
                                    type="primary"
                                    loading={busyChunkId === ch.id}
                                    disabled={!editingChunkText.trim() || editingChunkText === ch.content}
                                    onClick={() => saveChunkEdit(ch, editingChunkText, ch.enabled)}
                                  >
                                    保存并重算向量
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {ch.context_header && (
                                  <div className="rounded bg-[#F8F9FB] px-2.5 py-1 text-[10.5px] text-[#646A73]">
                                    上下文面包屑：{ch.context_header}
                                  </div>
                                )}
                                {ch.image_url && (
                                  <a href={ch.image_url} target="_blank" rel="noreferrer" className="inline-block">
                                    <img
                                      src={ch.image_url}
                                      alt={`chunk-${ch.chunk_index}`}
                                      className="max-h-48 rounded-md border border-[#EAECEF] bg-[#F8F9FB] object-contain"
                                    />
                                  </a>
                                )}
                                <div data-i18n-ignore="true" className="whitespace-pre-wrap leading-relaxed text-[#4E5969]">{ch.content}</div>
                              </div>
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              )
            })()}
        </Modal>

        {historyChunk && (
          <KBChunkHistoryModal
            key={historyChunk.id}
            chunk={historyChunk}
            onClose={() => setHistoryChunk(null)}
            onChanged={() => { if (inspectDoc) void openChunkInspector(inspectDoc) }}
          />
        )}

        {/* ==================== PASTE DOC MODAL ==================== */}
        <Modal
          open={showPasteDoc}
          onCancel={() => setShowPasteDoc(false)}
          onOk={uploadPasteDoc}
          okText="切片并入库"
          cancelText="取消"
          destroyOnHidden
          width={560}
          title="粘贴新建 Markdown 文档"
        >
          <div className="space-y-3 pt-2 text-xs">
            <Input
              id="kbp-paste-filename"
              name="kb_paste_filename"
              aria-label="粘贴文档名称"
              value={docFilename}
              onChange={(e) => setDocFilename(e.target.value)}
              placeholder="文档名称（如：2026采购合规制度.md）"
            />
            <Input.TextArea
              id="kbp-paste-content"
              name="kb_paste_content"
              aria-label="粘贴 Markdown 原文"
              rows={8}
              value={docContent}
              onChange={(e) => setDocContent(e.target.value)}
              placeholder="粘贴含 # / ## 标题层级的 Markdown 原文，将自动按本库设置的切片与重叠窗口切分并 1024 维向量化..."
              className="font-mono"
            />
          </div>
        </Modal>

        {/* ==================== URL IMPORT MODAL ==================== */}
        <Modal
          open={showURLModal}
          onCancel={() => setShowURLModal(false)}
          confirmLoading={importingURL}
          okText={importingURL ? '安全抓取解析中...' : '抓取并切片入库'}
          cancelText="取消"
          okButtonProps={{ disabled: !importURL.trim() }}
          destroyOnHidden
          width={520}
          title="网页 URL 安全抓取导入"
          onOk={async () => {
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
              notifyFailure(`抓取失败或被安全拦截：${e.message}`)
            } finally {
              setImportingURL(false)
            }
          }}
        >
          <div className="space-y-3 pt-2 text-xs">
            <Alert
              type="info"
              showIcon
              title="自动拦截内网/云元数据 SSRF 地址，正文去噪转 Markdown 并完成标题重叠切片 + 向量化"
            />
            <div>
              <label htmlFor="kbp-import-url" className="mb-1 block font-medium text-[#1F2329]">
                目标公开网页 URL *
              </label>
              <Input
                id="kbp-import-url"
                name="kb_import_url"
                value={importURL}
                onChange={(e) => setImportURL(e.target.value)}
                placeholder="https://docs.example.com/policy"
                className="font-mono"
              />
            </div>
            <div>
              <label htmlFor="kbp-import-url-tags" className="mb-1 block font-medium text-[#1F2329]">
                文档标签（逗号分隔，可选）
              </label>
              <Input
                id="kbp-import-url-tags"
                name="kb_import_url_tags"
                value={importURLTags}
                onChange={(e) => setImportURLTags(e.target.value)}
                placeholder="官方文档, 2026"
              />
            </div>
          </div>
        </Modal>

        {/* ==================== DOCUMENT TAGS MODAL ==================== */}
        <Modal
          open={Boolean(tagEditDoc)}
          onCancel={() => setTagEditDoc(null)}
          okText="保存标签"
          cancelText="取消"
          destroyOnHidden
          width={440}
          title={tagEditDoc ? `编辑文档标签 · ${tagEditDoc.filename}` : '编辑文档标签'}
          onOk={async () => {
            if (!tagEditDoc) return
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
        >
          <div className="pt-2 text-xs">
            <label htmlFor="kbp-doc-tags-input" className="mb-1.5 block font-medium text-[#1F2329]">
              标签（逗号分隔）
            </label>
            <Input
              id="kbp-doc-tags-input"
              name="kb_doc_tags_input"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="财务制度, 2026新版, 全员必读"
            />
          </div>
        </Modal>

        {/* ==================== ONE-CLICK RE-CHUNK MODAL ==================== */}
        <Modal
          open={Boolean(rechunkDoc)}
          onCancel={() => setRechunkDoc(null)}
          confirmLoading={rechunking}
          okText={rechunking ? '重切向量化中...' : '立即重切'}
          cancelText="取消"
          destroyOnHidden
          width={460}
          title={rechunkDoc ? `按新参数一键重切 · ${rechunkDoc.filename}` : '一键重切'}
          onOk={async () => {
            if (!rechunkDoc) return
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
        >
          <div className="space-y-3 pt-2 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="kbp-rechunk-size" className="mb-1 block font-medium text-[#1F2329]">
                  切片字数
                </label>
                <InputNumber
                  id="kbp-rechunk-size"
                  value={rechunkSize}
                  onChange={(val) => setRechunkSize(Number(val) || 600)}
                  className="w-full font-mono"
                />
              </div>
              <div>
                <label htmlFor="kbp-rechunk-overlap" className="mb-1 block font-medium text-[#1F2329]">
                  重叠字数
                </label>
                <InputNumber
                  id="kbp-rechunk-overlap"
                  value={rechunkOverlap}
                  onChange={(val) => setRechunkOverlap(Number(val) || 100)}
                  className="w-full font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="kbp-rechunk-sep" className="mb-1 block font-medium text-[#1F2329]">
                自定义分隔符（选填，如 <code>---</code> 或 <code>\n\n</code>；留空按标题切分）
              </label>
              <Input
                id="kbp-rechunk-sep"
                name="kb_rechunk_sep"
                value={rechunkSep}
                onChange={(e) => setRechunkSep(e.target.value)}
                placeholder="---"
                className="font-mono"
              />
            </div>
          </div>
        </Modal>

        {/* ==================== MOVE / COPY DOCS ACROSS KBS MODAL ==================== */}
        <Modal
          open={showMoveDocsModal}
          onCancel={() => setShowMoveDocsModal(false)}
          onOk={applyMoveOrCopyDocs}
          confirmLoading={batchBusy}
          okButtonProps={{ disabled: !moveTargetKBId }}
          okText={moveMode === 'move' ? '确认无损移动' : '确认跨库复制'}
          cancelText="取消"
          destroyOnHidden
          width={460}
          title={`跨知识库移动 / 复制（已选 ${selectedDocIds.length} 篇）`}
        >
          <div className="space-y-3.5 pt-2 text-xs">
            <Alert type="info" showIcon title="事务级迁移文档与已有向量索引，零重解析、零模型 Token 费用" />
            <Segmented
              block
              value={moveMode}
              onChange={(val) => setMoveMode(val as 'move' | 'copy')}
              options={[
                { value: 'move', label: '无损移动（从当前库迁出）' },
                { value: 'copy', label: '跨库复制（保留原库副本）' },
              ]}
            />
            <div>
              <label htmlFor="kbp-move-target-select" className="mb-1.5 block font-medium text-[#1F2329]">
                选择目标知识库
              </label>
              <Select
                id="kbp-move-target-select"
                value={moveTargetKBId || undefined}
                onChange={setMoveTargetKBId}
                placeholder="请选择目标知识库"
                className="w-full"
                options={kbs
                  .filter((k) => k.id !== selectedKB.id)
                  .map((k) => ({ value: k.id, label: `${k.name}（${k.doc_count} 篇文档）` }))}
              />
            </div>
          </div>
        </Modal>

        {/* ==================== BATCH TAG MODAL ==================== */}
        <Modal
          open={showBatchTagModal}
          onCancel={() => setShowBatchTagModal(false)}
          onOk={applyBatchTags}
          confirmLoading={batchBusy}
          okText="确认应用"
          cancelText="取消"
          destroyOnHidden
          width={440}
          title={`批量文档标签（已选 ${selectedDocIds.length} 篇）`}
        >
          <div className="space-y-3 pt-2 text-xs">
            <Segmented
              block
              value={batchTagMode}
              onChange={(val) => setBatchTagMode(val as 'append' | 'replace')}
              options={[
                { value: 'append', label: '追加合并标签' },
                { value: 'replace', label: '全量覆写标签' },
              ]}
            />
            <Input
              id="kbp-batch-tag-input"
              name="kb_batch_tag_input"
              aria-label="批量文档标签"
              value={batchTagInput}
              onChange={(e) => setBatchTagInput(e.target.value)}
              placeholder="例如：2026新规, 财务制度, 必读"
            />
          </div>
        </Modal>

        {/* ==================== FAQ IMPORT MODAL ==================== */}
        <Modal
          open={showFAQModal}
          onCancel={() => setShowFAQModal(false)}
          onOk={importFAQ}
          okText="解析并向量化导入"
          cancelText="取消"
          destroyOnHidden
          width={560}
          title="批量导入企业 FAQ 问答对"
        >
          <div className="space-y-3 pt-2 text-xs">
            <Alert type="info" showIcon title="支持 Q: / A: 文本格式或两列 CSV（问题,答案），命中时享有 1.25x 优先加权" />
            <Input
              id="kbp-faq-filename"
              name="kb_faq_filename"
              aria-label="FAQ 批次名称"
              value={faqFilename}
              onChange={(e) => setFaqFilename(e.target.value)}
              placeholder="批次名称"
            />
            <Input.TextArea
              id="kbp-faq-raw-text"
              name="kb_faq_raw_text"
              aria-label="FAQ 批量导入正文"
              rows={8}
              value={faqRawText}
              onChange={(e) => setFaqRawText(e.target.value)}
              className="font-mono"
            />
          </div>
        </Modal>

        {/* Document Online Reader Drawer */}
        {previewDoc && (
          <Suspense fallback={null}>
            <DocumentPreviewDrawer
              kbId={previewDoc.kb_id || selectedKB.id}
              docId={previewDoc.id}
              highlightQuery={previewHighlightQuery}
              canManageDocs={isAdmin}
              onClose={() => {
                setPreviewDoc(null)
                setPreviewHighlightQuery('')
              }}
              onUpdated={() => {
                loadDocs(selectedKB.id)
                refreshKBs()
              }}
              onOpenChunks={() => {
                const target = previewDoc
                setPreviewDoc(null)
                setPreviewHighlightQuery('')
                openChunkInspector(target)
              }}
              onOpenRechunk={() => {
                const target = previewDoc
                setPreviewDoc(null)
                setPreviewHighlightQuery('')
                setRechunkDoc(target)
                setRechunkSize(selectedKB.chunk_size || 600)
                setRechunkOverlap(selectedKB.chunk_overlap || 100)
                setRechunkSep(target.custom_separator || '')
              }}
            />
          </Suspense>
        )}

        {promoteEvalOpen && (
          <Modal
            open={promoteEvalOpen}
            onCancel={() => setPromoteEvalOpen(false)}
            title="沉淀检索测试题为回归评测用例"
            okText="写入评测集"
            cancelText="取消"
            confirmLoading={promotingEval}
            onOk={submitPromoteSearchToEval}
            destroyOnHidden
          >
            <div className="space-y-3 text-xs">
              <div>
                <div className="mb-1 font-medium text-[#1F2329]">目标评测集</div>
                <Select
                  className="w-full"
                  placeholder={evalSuites.length === 0 ? '暂无评测集，请先在「工具箱 -> 效果评测」创建' : '选择评测集'}
                  value={promoteSuiteId || undefined}
                  onChange={setPromoteSuiteId}
                  options={evalSuites.map((s) => ({
                    value: s.id,
                    label: `${s.name}（现有 ${(s.cases || []).length} 条）`,
                  }))}
                />
              </div>
              <div>
                <div className="mb-1 font-medium text-[#1F2329]">用例名称</div>
                <Input value={promoteCaseName} onChange={(e) => setPromoteCaseName(e.target.value)} />
              </div>
              <div>
                <div className="mb-1 font-medium text-[#1F2329]">测试提问</div>
                <Input.TextArea rows={2} value={promotePrompt} onChange={(e) => setPromotePrompt(e.target.value)} />
              </div>
              <div>
                <div className="mb-1 font-medium text-[#1F2329]">回答必含关键词（可选，逗号分隔）</div>
                <Input
                  placeholder="例如：450元, 一线城市, 财务审批"
                  value={promoteMustContain}
                  onChange={(e) => setPromoteMustContain(e.target.value)}
                />
              </div>
            </div>
          </Modal>
        )}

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
                notify(t(wizardMode === 'create' ? 'kb.libraryCreated' : 'kb.librarySaved'))
                refreshKBs()
                onReloadGlobal?.()
              }}
            />
          </Suspense>
        )}
      </div>
    )
  }

  // ==================== VIEW 1: KNOWLEDGE BASES LIST GRID (MaxKB-inspired) ====================
  const listToolsMenu: MenuProps['items'] = [
    ...(isAdmin
      ? [
          {
            key: 'perm',
            label: '部门权限审计矩阵',
            icon: <Lock className="h-3.5 w-3.5" />,
            onClick: openPermissionMatrix,
          },
        ]
      : []),
    {
      key: 'plugins',
      label: showGlobalPlugins ? '收起精排模型配置' : '全局精排配置 (Rerank)',
      icon: <Layers className="h-3.5 w-3.5" />,
      onClick: () => setShowGlobalPlugins((v) => !v),
    },
    ...(isAdmin
      ? [
          {
            key: 'reindex',
            label: reindexing ? '全库重索引中...' : '全库向量重索引',
            icon: <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />,
            disabled: reindexing,
            onClick: () => reindexVectors(),
          },
        ]
      : []),
  ]

  return (
    <div className="dock-page">
      <PageHeader
        className="mb-0"
        title="知识库"
        subtitle="上传并管理公司文档、制度与常见问题，按部门权限自动隔离。"
        extra={
          <>
            {feedback()}
            {isAdmin && (
              <Badge count={gapCount} size="small" offset={[-4, 2]}>
                <Button icon={<AlertTriangle className="h-3.5 w-3.5 text-amber-500" />} onClick={() => setGapDrawerOpen(true)}>
                  知识盲区
                </Button>
              </Badge>
            )}
            <Dropdown menu={{ items: listToolsMenu }} trigger={['click']}>
              <Button icon={<Settings2 className="h-3.5 w-3.5" />}>治理与设置</Button>
            </Dropdown>
            <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openCreateWizard}>
              新建知识库
            </Button>
          </>
        }
      />

      {showGlobalPlugins && renderPluginsPanel()}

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
              <Alert
                type="warning"
                showIcon
                icon={<AlertTriangle className="h-4 w-4" />}
                title={
                  <Space size={8} wrap>
                    <span className="font-semibold">企业制度复核提醒</span>
                    {reviewRadar.overdue_count > 0 && (
                      <Tag color="error" variant="filled" className="m-0 text-[11px]">
                        已超期 {reviewRadar.overdue_count} 篇
                      </Tag>
                    )}
                    {reviewRadar.due_soon_count > 0 && (
                      <Tag color="warning" variant="filled" className="m-0 text-[11px]">
                        30 日内到期 {reviewRadar.due_soon_count} 篇
                      </Tag>
                    )}
                    <span className="text-[11px] font-normal text-[#646A73]">
                      及时复核可防止旧报销/人事制度误导员工问答
                    </span>
                  </Space>
                }
                description={
                  <div className="mt-2 flex flex-wrap gap-2">
                    {reviewRadar.items.slice(0, 6).map((item) => (
                      <div
                        key={`${item.kb_id}-${item.doc_id}`}
                        className="inline-flex items-center gap-2 rounded-md border border-[#EAECEF] bg-white px-2.5 py-1 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedKbId(item.kb_id)
                            setDetailTab('docs')
                          }}
                          className="max-w-[180px] truncate font-medium text-[#1F2329] hover:text-[#0D9468]"
                          title={`${item.kb_name} · ${item.filename}`}
                        >
                          {item.filename}
                        </button>
                        <Tag
                          color={item.status === 'overdue' ? 'error' : 'warning'}
                          variant="filled"
                          className="m-0 text-[10.5px]"
                        >
                          {item.status === 'overdue'
                            ? `超期 ${Math.abs(item.days_left)} 天`
                            : `${item.days_left} 天后到期`}
                        </Tag>
                        {isAdmin && (
                          <Button
                            size="small"
                            type="link"
                            className="h-auto px-0 text-[11px]"
                            onClick={() => quickRenewRadarDoc(item.kb_id, item.doc_id, item.filename)}
                          >
                            已复核
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                }
              />
            )}

            <FilterToolbar
              className="mb-0"
              left={
                <Segmented
                  size="small"
                  value={kbScopeTab}
                  onChange={(val) => {
                    setKbScopeTab(val as any)
                    setKbPage(1)
                  }}
                  options={[
                    { value: 'all', label: `全部 (${kbs.length})` },
                    { value: 'fav', label: `收藏 (${favCount})` },
                    { value: 'company', label: `全公司 (${companyCount})` },
                    { value: 'dept', label: `部门专属 (${deptCount})` },
                  ]}
                />
              }
              right={
                <>
                  <Input
                    id="kb-list-search"
                    name="kb_list_search"
                    aria-label="搜索知识库"
                    allowClear
                    value={kbKeyword}
                    onChange={(e) => {
                      setKbKeyword(e.target.value)
                      setKbPage(1)
                    }}
                    prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
                    placeholder="搜索知识库..."
                    className="w-48"
                  />
                  <Select
                    id="kb-list-sort"
                    value={kbSortBy}
                    onChange={(val) => setKbSortBy(val as any)}
                    className="w-36"
                    options={[
                      { value: 'recent', label: '排序 · 默认优先' },
                      { value: 'docs', label: '排序 · 文档最多' },
                      { value: 'name', label: '排序 · 按名称' },
                    ]}
                  />
                </>
              }
            />

            {/* Knowledge library */}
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
                    className="dock-tile group relative flex min-w-0 cursor-pointer flex-col justify-between rounded-2xl border border-black/[0.07] bg-white p-5 shadow-xs"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className={`flex size-11 shrink-0 items-center justify-center rounded-[14px] ${
                              isFAQ ? 'bg-amber-50 text-amber-600' : 'bg-[#EEF7F3] text-[#0D9468]'
                            }`}
                          >
                            {isFAQ ? <HelpCircle className="h-4 w-4" /> : <Database className="h-4 w-4" />}
                          </div>
                          <div className="min-w-0">
                            <div data-i18n-ignore="true" className="truncate text-sm font-semibold text-[#1F2329] group-hover:text-[#0D9468]">
                              {kb.name}
                            </div>
                            <div className="mt-0.5 truncate text-[11.5px] text-[#8F959E]">
                              {kb.doc_count} 篇文档 · {kb.chunk_count ?? 0} 段内容
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Tooltip title={isFav ? '取消收藏' : '收藏知识库'}>
                            <Button
                              size="small"
                              type="text"
                              aria-label={isFav ? `取消收藏 ${kb.name}` : `收藏 ${kb.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleFavKB(kb.id)
                              }}
                              className={isFav ? 'text-amber-500' : 'opacity-0 group-hover:opacity-100'}
                              icon={<Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />}
                            />
                          </Tooltip>
                          <Tooltip title="知识库设置">
                            <Button
                              size="small"
                              type="text"
                              aria-label={`设置 ${kb.name}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                openEditWizard(kb)
                              }}
                              className="opacity-0 group-hover:opacity-100"
                              icon={<Settings2 className="h-3.5 w-3.5" />}
                            />
                          </Tooltip>
                        </div>
                      </div>

                      <p className="mt-3 mb-0 line-clamp-2 text-xs leading-relaxed text-[#646A73]">
                        {kb.description || '企业部门资料知识库'}
                      </p>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F1F3] pt-3 text-[11px]">
                      <Space size={4} wrap>
                        <Tag variant="filled" className="m-0 text-[10.5px]">
                          {isFAQ ? '问答库' : '文档库'}
                        </Tag>
                        {hasWiki && (
                          <Tag color="success" variant="filled" className="m-0 text-[10.5px]">
                            Wiki
                          </Tag>
                        )}
                        {hasGraph && (
                          <Tag variant="filled" className="m-0 text-[10.5px]">
                            图谱
                          </Tag>
                        )}
                        {hasVLM && (
                          <Tag variant="filled" className="m-0 inline-flex items-center gap-0.5 text-[10.5px]">
                            <ImageIcon className="h-2.5 w-2.5" />
                            图文
                          </Tag>
                        )}
                      </Space>
                      <span
                        title={kb.allowed_dept_ids.map(deptLabel).join(', ')}
                        className="inline-flex max-w-[140px] items-center gap-1 truncate text-[11px] text-[#8F959E]"
                      >
                        <Lock className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{kb.allowed_dept_ids.map(deptLabel).join(', ')}</span>
                      </span>
                    </div>
                  </div>
                )
              })}

              {visibleKBs.length === 0 && (kbKeyword.trim() || kbScopeTab !== 'all') ? (
                <Card className="col-span-full">
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配项">
                    <Button onClick={() => {
                      setKbKeyword('')
                      setKbScopeTab('all')
                      setKbPage(1)
                    }}>重置</Button>
                  </Empty>
                </Card>
              ) : kbs.length === 0 && (
                <button
                  type="button"
                  onClick={openCreateWizard}
                  className="col-span-full flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#D0D5DD] bg-white/80 p-5 text-[#646A73] transition hover:border-[#0D9468] hover:bg-[#F6FBF9] hover:text-[#0B7A56]"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#F2F3F5]">
                    <Plus className="h-4 w-4" />
                  </span>
                  <span className="text-xs font-medium">新建知识库</span>
                  <span className="text-[11px] text-[#8F959E]">支持文档、常见问题与图文资料</span>
                </button>
              )}
            </div>

            {visibleKBs.length > kbPageSize && (
              <div className="overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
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

      {/* Enterprise KB x Department RBAC Permission Audit Matrix Modal */}
      <Modal
        open={permMatrixOpen}
        onCancel={() => setPermMatrixOpen(false)}
        footer={null}
        destroyOnHidden
        width={920}
        title={
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0D9468]">
                <Lock className="h-4 w-4" />
              </span>
              <div>
                <div className="text-sm font-semibold text-[#1F2329]">知识库 × 部门权限审计矩阵</div>
                <div className="text-[11px] font-normal text-[#646A73]">
                  核验全员共享与部门硬隔离边界，支持一键导出合规审计 CSV
                </div>
              </div>
            </div>
            <Button
              size="small"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() =>
                downloadWithAuth(
                  '/api/v1/knowledge-bases/permission-matrix?format=csv',
                  `corpdock-kb-permissions-${new Date().toISOString().slice(0, 10)}.csv`,
                ).catch((e) => notifyFailure('导出失败：' + (e?.message || '')))
              }
            >
              导出权限矩阵 CSV
            </Button>
          </div>
        }
        styles={{ body: { maxHeight: '72vh', overflowY: 'auto', paddingTop: 12 } }}
      >
        {permMatrixLoading ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-14 text-xs text-[#646A73]">
            <Spin />
            <span>正在聚合知识库与部门权限矩阵...</span>
          </div>
        ) : !permMatrixData ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无权限矩阵数据" />
        ) : (
          <div className="space-y-3 text-xs">
            <Space size={8} wrap>
              <Tag color="success" variant="filled" className="m-0">
                全员共享：{permMatrixData.company_wide_count} 个库
              </Tag>
              <Tag color="warning" variant="filled" className="m-0">
                部门隔离：{permMatrixData.isolated_count} 个库
              </Tag>
              <span className="text-[11px] text-[#646A73]">
                覆盖 {permMatrixData.departments.length} 个组织部门 · {permMatrixData.knowledge_bases.length} 个知识库
              </span>
            </Space>
            <Table
              rowKey="id"
              size="small"
              bordered
              pagination={false}
              scroll={{ x: 'max-content' }}
              dataSource={permMatrixData.knowledge_bases}
              columns={[
                {
                  title: '知识库',
                  dataIndex: 'name',
                  key: 'name',
                  fixed: 'left',
                  render: (val: string) => <span className="font-medium text-[#1F2329]">{val}</span>,
                },
                {
                  title: '文档 / 切片',
                  key: 'counts',
                  render: (_: any, kb: any) => (
                    <span className="font-mono text-[11px] text-[#646A73]">
                      {kb.doc_count} 篇 · {kb.chunk_count} 片
                    </span>
                  ),
                },
                {
                  title: '范围',
                  key: 'scope',
                  render: (_: any, kb: any) => (
                    <Tag color={kb.is_company_wide ? 'success' : 'warning'} variant="filled" className="m-0 text-[10.5px]">
                      {kb.is_company_wide ? '全员共享' : '部门隔离'}
                    </Tag>
                  ),
                },
                ...permMatrixData.departments.map((d) => ({
                  title: d.name,
                  key: d.id,
                  align: 'center' as const,
                  render: (_: any, kb: any) =>
                    kb.dept_access?.[d.id] ? (
                      <Tag color="success" variant="filled" className="m-0 text-[10.5px]">
                        可读
                      </Tag>
                    ) : (
                      <span className="text-[11px] text-[#C4C8D0]">— 隔离</span>
                    ),
                })),
              ]}
            />
          </div>
        )}
      </Modal>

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
              notify(t(wizardMode === 'create' ? 'kb.libraryCreated' : 'kb.librarySaved'))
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
