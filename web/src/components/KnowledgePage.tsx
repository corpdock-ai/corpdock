import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Database,
  Edit3,
  Eye,
  FileText,
  FileUp,
  Globe,
  HelpCircle,
  Layers,
  Lock,
  Network,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Sliders,
  Sparkles,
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
  RAGPluginsConfig,
  RankedHitItem,
  apiJSON,
} from '../lib/api'
import KBFAQWorkbench from './KBFAQWorkbench'
import KBGraphPanel from './KBGraphPanel'

interface Props {
  departments: DepartmentItem[]
  onReloadGlobal?: () => void
}

const SAMPLE_CHUNK_MD = `# 2026 差旅与采购报销规范

## 1. 一线城市住宿标准
北京、上海、广州、深圳住宿标准上限为 550 元/晚，需提供正规增值税专用或普通发票。如遇展会旺季超出上限，须提前在飞书提交特批申请。

## 2. 交通与餐补规则
高铁限二等座，飞机限经济舱；出差餐补统一按 100 元/天随报销单发放，无需餐费发票。

## 3. 分层审批权限
单笔 2000 元以下由直属部门主管审批；2000 元及以上须财务主管复核并提交总经理审批。`

export default function KnowledgePage({ departments, onReloadGlobal }: Props) {
  const [kbs, setKbs] = useState<KBItem[]>([])
  const [selectedKbId, setSelectedKbId] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<'docs' | 'faq' | 'graph' | 'search' | 'settings' | 'plugins'>('docs')
  const [toast, setToast] = useState('')
  const [reindexing, setReindexing] = useState(false)

  // Global plugins view shortcut
  const [showGlobalPlugins, setShowGlobalPlugins] = useState(false)

  // Create KB modal
  const [showCreateKB, setShowCreateKB] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newType, setNewType] = useState<'document' | 'faq'>('document')
  const [newDepts, setNewDepts] = useState<string[]>(['dept-root'])
  const [newParser, setNewParser] = useState('weknora-docreader')
  const [newChunkSize, setNewChunkSize] = useState(600)
  const [newChunkOverlap, setNewChunkOverlap] = useState(100)

  // Detail: Documents & Chunks
  const [docs, setDocs] = useState<KBDocItem[]>([])
  const [uploadingFile, setUploadingFile] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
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

  // Chunk Inspector Modal
  const [inspectDoc, setInspectDoc] = useState<KBDocItem | null>(null)
  const [chunks, setChunks] = useState<KBChunkItem[]>([])
  const [editingChunkId, setEditingChunkId] = useState<string | null>(null)
  const [editingChunkText, setEditingChunkText] = useState('')

  // Detail: Retrieval Playground
  const [query, setQuery] = useState('北京出差住宿上限和开票税号是多少？')
  const [testDept, setTestDept] = useState('dept-root')
  const [testMode, setTestMode] = useState<'hybrid' | 'vector' | 'keyword'>('hybrid')
  const [testTopK, setTestTopK] = useState(5)
  const [testVecW, setTestVecW] = useState(0.65)
  const [testThreshold, setTestThreshold] = useState(0.18)
  const [testMMR, setTestMMR] = useState(true)
  const [testMMRLambda, setTestMMRLambda] = useState(0.7)
  const [testRerank, setTestRerank] = useState(false)
  const [testScopeOnlyCurrent, setTestScopeOnlyCurrent] = useState(false)
  const [searchResult, setSearchResult] = useState<{
    items: RankedHitItem[]
    engine_used: string
    latency_ms: number
  } | null>(null)
  const [searching, setSearching] = useState(false)

  // Detail: Settings form + Live Chunk Debugger (WeKnora KBChunkingDebug!)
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
    setDocs(res.items || [])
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
      setTestRerank(selectedKB.rerank_enabled ?? false)
    }
  }, [selectedKbId, kbs.length])

  async function createKB() {
    if (!newName.trim()) return
    await apiJSON('/api/v1/knowledge-bases', {
      method: 'POST',
      body: JSON.stringify({
        name: newName.trim(),
        description: newDesc.trim() || (newType === 'faq' ? '结构化企业 FAQ 问答库' : '企业部门隔离文档知识库'),
        kb_type: newType,
        allowed_dept_ids: newDepts.length ? newDepts : ['dept-root'],
        parser_driver: newParser,
        chunk_size: newChunkSize,
        chunk_overlap: newChunkOverlap,
        retrieval_mode: 'hybrid',
      }),
    })
    setNewName('')
    setNewDesc('')
    setShowCreateKB(false)
    notify('知识库创建成功')
    refreshKBs()
    onReloadGlobal?.()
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

  async function uploadFile(file: File) {
    if (!selectedKB) return
    setUploadingFile(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/v1/knowledge-bases/${selectedKB.id}/upload`, {
        method: 'POST',
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) {
        notify(`文件解析失败：${data.error || res.statusText}`)
      } else {
        notify(`已通过 ${data.parser} 解析 ${data.filename} 并完成标题重叠切片与 1024 维向量化`)
        loadDocs(selectedKB.id)
        refreshKBs()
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
    notify('文档已完成标题重叠切片与 pgvector 向量化入库')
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
    notify('文档及其切片已删除')
    loadDocs(selectedKB.id)
    refreshKBs()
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
      notify(res.ok ? res.message || 'pgvector 向量重索引完成' : `失败：${res.error}`)
      refreshKBs()
      if (selectedKB) loadDocs(selectedKB.id)
    } finally {
      setReindexing(false)
    }
  }

  async function runRetrievalTest() {
    setSearching(true)
    try {
      const res = await apiJSON<{ items: RankedHitItem[]; engine_used: string; latency_ms: number }>(
        '/api/v1/knowledge-bases/search',
        {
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
            use_rerank: testRerank,
            tags: testTags
              .split(/[,，\s]+/)
              .map((x) => x.trim())
              .filter(Boolean),
            neighbor_window: testNeighborWindow ? 1 : 0,
          }),
        },
      )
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
                type="checkbox"
                checked={plugins.rerank_enabled}
                onChange={(e) => setPlugins({ ...plugins, rerank_enabled: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#165DFF]"
              />
              全局启用
            </label>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#4E5969]">Rerank API Endpoint</label>
              <input
                value={plugins.rerank_base_url}
                onChange={(e) => setPlugins({ ...plugins, rerank_base_url: e.target.value })}
                placeholder="https://api.siliconflow.cn/v1/rerank"
                className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[#4E5969]">Rerank Model</label>
                <input
                  value={plugins.rerank_model}
                  onChange={(e) => setPlugins({ ...plugins, rerank_model: e.target.value })}
                  placeholder="BAAI/bge-reranker-v2-m3"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#4E5969]">
                  API Key {plugins.rerank_has_key ? `(${plugins.rerank_masked_key})` : '(未配置)'}
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={rerankKeyInput}
                  onChange={(e) => setRerankKeyInput(e.target.value)}
                  placeholder="留空则保持原加密密钥"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                onClick={runTestRerank}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-medium text-[#165DFF] hover:bg-[#EDF2FE]"
              >
                <Zap className="h-3.5 w-3.5" />
                测试 Rerank 连通
              </button>
              <button
                onClick={savePlugins}
                className="inline-flex items-center gap-1 rounded-lg bg-[#165DFF] px-4 py-1.5 font-medium text-white hover:bg-[#0E42D2]"
              >
                <Save className="h-3.5 w-3.5" />
                保存插件配置
              </button>
              {rerankTestMsg && <span className="text-[11px] font-medium text-[#165DFF]">{rerankTestMsg}</span>}
            </div>
          </div>
        </div>

        {/* RAGFlow External Adapter Card */}
        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EDF2FE] text-[#165DFF]">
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
                type="checkbox"
                checked={plugins.ragflow_enabled}
                onChange={(e) => setPlugins({ ...plugins, ragflow_enabled: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#165DFF]"
              />
              启用外接
            </label>
          </div>

          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[#4E5969]">RAGFlow Server Base URL</label>
                <input
                  value={plugins.ragflow_base_url}
                  onChange={(e) => setPlugins({ ...plugins, ragflow_base_url: e.target.value })}
                  placeholder="http://127.0.0.1:9380"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#4E5969]">
                  RAGFlow API Key {plugins.ragflow_has_key ? `(${plugins.ragflow_masked_key})` : '(未配置)'}
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={ragflowKeyInput}
                  onChange={(e) => setRagflowKeyInput(e.target.value)}
                  placeholder="ragflow-..."
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#4E5969]">默认映射 Dataset ID（各知识库也可在配置页独立指定）</label>
              <input
                value={plugins.ragflow_default_dataset_id}
                onChange={(e) => setPlugins({ ...plugins, ragflow_default_dataset_id: e.target.value })}
                placeholder="例如：ds-a1b2c3d4（支持一部门一 Dataset 硬隔离映射）"
                className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                onClick={testRAGFlow}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-medium text-[#165DFF] hover:bg-[#EDF2FE]"
              >
                <Zap className="h-3.5 w-3.5" />
                测试连接并拉取 Datasets
              </button>
              <button
                onClick={savePlugins}
                className="inline-flex items-center gap-1 rounded-lg bg-[#165DFF] px-4 py-1.5 font-medium text-white hover:bg-[#0E42D2]"
              >
                <Save className="h-3.5 w-3.5" />
                保存插件配置
              </button>
              {ragflowTestMsg && <span className="text-[11px] font-medium text-[#165DFF]">{ragflowTestMsg}</span>}
            </div>
            {ragflowDatasets.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {ragflowDatasets.map((ds) => (
                  <button
                    key={ds.id}
                    onClick={() => setPlugins({ ...plugins, ragflow_default_dataset_id: ds.id })}
                    className="rounded-lg border border-[#D4E3FC] bg-[#F0F6FF] px-2.5 py-1 text-[11px] text-[#165DFF] hover:bg-[#EDF2FE]"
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

  // ==================== VIEW 2: 4-TAB KB DETAIL WORKBENCH (WeKnora + WorkBuddy Style) ====================
  if (selectedKB) {
    return (
      <div className="mx-auto max-w-[1400px] space-y-5 p-6">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedKbId(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回知识库列表
            </button>
            <div className="flex items-center gap-2.5">
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                  selectedKB.kb_type === 'faq' ? 'bg-amber-50 text-amber-600' : 'bg-[#EDF2FE] text-[#165DFF]'
                }`}
              >
                {selectedKB.kb_type === 'faq' ? <HelpCircle className="h-4 w-4" /> : <Database className="h-4 w-4" />}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base font-semibold text-[#1D2129]">{selectedKB.name}</h1>
                  <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] font-medium text-[#4E5969]">
                    {selectedKB.kb_type === 'faq' ? 'FAQ 问答库' : '文档知识库'}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                    <Lock className="h-2.5 w-2.5" />
                    {selectedKB.allowed_dept_ids.map(deptLabel).join(', ')}
                  </span>
                </div>
                <div className="text-[11px] text-[#86909C]">
                  {selectedKB.doc_count} 篇文档 · {selectedKB.chunk_count ?? 0} 个切片 · 已向量化 {selectedKB.vector_count ?? 0} 个 (1024d pgvector)
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {toast && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {toast}
              </span>
            )}
            <button
              onClick={() => reindexVectors(selectedKB.id)}
              disabled={reindexing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#165DFF] hover:bg-[#EDF2FE] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
              {reindexing ? '向量化中...' : '本库向量重索引'}
            </button>
          </div>
        </div>

        {/* 6 Horizontal Underline Tabs */}
        <div className="flex flex-wrap items-center gap-5 border-b border-[#E5E7EB]">
          {[
            { id: 'docs', label: `文档与切片 (${docs.length})`, icon: FileText },
            { id: 'faq', label: 'FAQ 问答工作台', icon: HelpCircle },
            { id: 'graph', label: '知识图谱 & GraphRAG', icon: Network },
            { id: 'search', label: '召回与 RBAC 调试台', icon: Search },
            { id: 'settings', label: '切片与检索配置', icon: Sliders },
            { id: 'plugins', label: 'Rerank 与 RAGFlow 插件', icon: Plug },
          ].map((t) => {
            const Icon = t.icon
            const active = detailTab === t.id
            return (
              <button
                key={t.id}
                onClick={() => setDetailTab(t.id as any)}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-3 text-xs font-medium transition ${
                  active
                    ? 'border-[#165DFF] text-[#165DFF]'
                    : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            )
          })}
        </div>

        {/* TAB 1: DOCUMENTS & CHUNKS */}
        {detailTab === 'docs' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.xmind,.epub,.html,.htm,.png,.jpg,.jpeg,.webp,.md,.txt,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) uploadFile(f)
                }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingFile}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#165DFF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0E42D2] disabled:opacity-50"
              >
                <FileUp className="h-3.5 w-3.5" />
                {uploadingFile ? 'WeKnora DocReader 解析入库中...' : '上传 PDF / Word / Excel / PPT / XMind / 图片'}
              </button>
              <button
                onClick={() => setShowPasteDoc(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF]"
              >
                <Plus className="h-3.5 w-3.5" />
                粘贴新建文档
              </button>
              <button
                onClick={() => setShowURLModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
              >
                <Globe className="h-3.5 w-3.5" />
                导入网页 URL
              </button>
              <button
                onClick={() => setShowFAQModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-700 hover:bg-amber-100"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                快速导入 FAQ
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[#4E5969]">
                  <tr>
                    <th className="px-4 py-3 font-medium">文档名称 / 自动摘要</th>
                    <th className="px-4 py-3 font-medium">类型 / 解析器</th>
                    <th className="px-4 py-3 font-medium">切片 / 向量覆盖</th>
                    <th className="px-4 py-3 font-medium">字数 / 入库时间</th>
                    <th className="px-4 py-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F3F5]">
                  {docs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-xs text-[#86909C]">
                        本知识库暂无文档，请点击上方按钮上传文件或批量导入 FAQ。
                      </td>
                    </tr>
                  ) : (
                    docs.map((d) => (
                      <tr key={d.id} className="hover:bg-[#F7F8FA]/80">
                        <td className="max-w-md px-4 py-3.5">
                          <div className="flex items-center gap-2">
                            <BookOpen className="h-4 w-4 shrink-0 text-[#165DFF]" />
                            <span className="font-semibold text-[#1D2129]">{d.filename}</span>
                          </div>
                          {d.summary && (
                            <div className="mt-1 line-clamp-1 text-[11px] text-[#86909C]">{d.summary}</div>
                          )}
                          {(d.tags?.length || d.source_url) && (
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              {(d.tags || []).map((tg) => (
                                <span
                                  key={tg}
                                  className="rounded bg-[#EDF2FE] px-1.5 py-0.5 text-[10px] font-medium text-[#165DFF]"
                                >
                                  #{tg}
                                </span>
                              ))}
                              {d.source_url && (
                                <span className="truncate font-mono text-[10px] text-indigo-600">
                                  URL: {d.source_url}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              d.doc_type === 'faq'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-[#EDF2FE] text-[#165DFF]'
                            }`}
                          >
                            {d.doc_type === 'faq' ? 'FAQ 问答' : '结构化文档'}
                          </span>
                          <div className="mt-1 font-mono text-[10px] text-[#86909C]">{d.parser_used}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-mono">
                          <span className="font-semibold text-[#1D2129]">{d.chunk_count}</span> 切片
                          <div className="text-[10px] text-emerald-700">
                            {d.vector_count}/{d.chunk_count} 已向量化
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-mono text-[11px] text-[#86909C]">
                          <div>{d.char_count} 字</div>
                          <div className="text-[10px]">{new Date(d.created_at).toLocaleString()}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2.5 whitespace-nowrap">
                            <button
                              onClick={() => openChunkInspector(d)}
                              className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-[#165DFF] hover:underline"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              切片
                            </button>
                            <button
                              onClick={() => {
                                setTagEditDoc(d)
                                setTagInput((d.tags || []).join(', '))
                              }}
                              className="inline-flex items-center gap-1 whitespace-nowrap text-[#4E5969] hover:text-[#165DFF]"
                            >
                              <Tag className="h-3 w-3" />
                              标签
                            </button>
                            <button
                              onClick={() => {
                                setRechunkDoc(d)
                                setRechunkSize(selectedKB.chunk_size || 600)
                                setRechunkOverlap(selectedKB.chunk_overlap || 100)
                                setRechunkSep(d.custom_separator || '')
                              }}
                              className="inline-flex items-center gap-1 whitespace-nowrap text-indigo-600 hover:underline"
                            >
                              <Scissors className="h-3 w-3" />
                              重切
                            </button>
                            <button
                              onClick={() => deleteDoc(d.id)}
                              className="whitespace-nowrap text-rose-600 hover:underline"
                            >
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 1B: WEKNORA DEDICATED FAQ WORKBENCH */}
        {detailTab === 'faq' && (
          <KBFAQWorkbench
            kbId={selectedKB.id}
            onNotify={notify}
            onChanged={() => {
              loadDocs(selectedKB.id)
              refreshKBs()
            }}
          />
        )}

        {/* TAB 1C: LIGHTWEIGHT PG17 KNOWLEDGE GRAPH */}
        {detailTab === 'graph' && <KBGraphPanel kbId={selectedKB.id} onNotify={notify} />}

        {/* TAB 2: RETRIEVAL & RBAC PLAYGROUND */}
        {detailTab === 'search' && (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Tuning Panel */}
            <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5 text-xs lg:col-span-4">
              <div className="font-semibold text-[#1D2129]">检索参数与权限隔离调试</div>
              <div>
                <label className="mb-1 block font-medium text-[#4E5969]">测试查询问题</label>
                <textarea
                  rows={3}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] p-2.5 text-[#1D2129] focus:border-[#165DFF] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#4E5969]">模拟员工部门（验证 SQL 硬隔离）</label>
                <select
                  value={testDept}
                  onChange={(e) => setTestDept(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[#1D2129]"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">检索模式</label>
                  <select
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
                  <label className="mb-1 block font-medium text-[#4E5969]">返回 TopK</label>
                  <input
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
                  <span>向量权重 / 关键词权重</span>
                  <span className="font-mono text-[#165DFF]">
                    {testVecW.toFixed(2)} / {(1 - testVecW).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={testVecW}
                  onChange={(e) => setTestVecW(parseFloat(e.target.value))}
                  className="w-full accent-[#165DFF]"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[#4E5969]">
                  <span>最低相似度阈值（支持自动降级）</span>
                  <span className="font-mono text-[#165DFF]">{testThreshold.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.8}
                  step={0.02}
                  value={testThreshold}
                  onChange={(e) => setTestThreshold(parseFloat(e.target.value))}
                  className="w-full accent-[#165DFF]"
                />
              </div>
              <div className="space-y-2 border-t border-[#F2F3F5] pt-3">
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    type="checkbox"
                    checked={testMMR}
                    onChange={(e) => setTestMMR(e.target.checked)}
                    className="accent-[#165DFF]"
                  />
                  启用 MMR 多样性去重 (λ={testMMRLambda})
                </label>
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    type="checkbox"
                    checked={testRerank}
                    onChange={(e) => setTestRerank(e.target.checked)}
                    className="accent-[#165DFF]"
                  />
                  启用外部 Rerank 模型二次精排
                </label>
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    type="checkbox"
                    checked={testNeighborWindow}
                    onChange={(e) => setTestNeighborWindow(e.target.checked)}
                    className="accent-[#165DFF]"
                  />
                  启用邻域上下文扩展（自动拼接前后切片 #k±1）
                </label>
                <label className="flex items-center gap-2 text-[#1D2129]">
                  <input
                    type="checkbox"
                    checked={testScopeOnlyCurrent}
                    onChange={(e) => setTestScopeOnlyCurrent(e.target.checked)}
                    className="accent-[#165DFF]"
                  />
                  仅检索当前知识库（取消则跨所有授权库）
                </label>
                <div className="pt-1">
                  <label className="mb-1 block font-medium text-[#4E5969]">按标签过滤（逗号分隔，可选）</label>
                  <input
                    value={testTags}
                    onChange={(e) => setTestTags(e.target.value)}
                    placeholder="如：差旅报销, 2026制度"
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                  />
                </div>
              </div>
              <button
                onClick={runRetrievalTest}
                disabled={searching}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#165DFF] py-2.5 text-xs font-medium text-white hover:bg-[#0E42D2] disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" />
                {searching ? '混合检索中...' : '运行召回实测'}
              </button>
            </div>

            {/* Right Hit Results with Full Score Breakdown */}
            <div className="space-y-3 lg:col-span-8">
              {searchResult && (
                <div className="flex flex-wrap items-center justify-between rounded-xl border border-[#D4E3FC] bg-[#F0F6FF] px-4 py-2.5 text-xs">
                  <span className="font-medium text-[#1D2129]">
                    执行引擎：<span className="font-mono text-[#165DFF]">{searchResult.engine_used}</span>
                  </span>
                  <span className="font-mono text-[#4E5969]">
                    命中 {searchResult.items.length} 条 · 耗时 {searchResult.latency_ms}ms
                  </span>
                </div>
              )}

              {!searchResult ? (
                <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white py-20 text-center text-xs text-[#86909C]">
                  调整左侧参数并点击「运行召回实测」，即可直观查看每条切片的向量分、pg_trgm 关键词分、RRF 融合分与 FAQ 加权明细。
                </div>
              ) : searchResult.items.length === 0 ? (
                <div className="rounded-xl border border-[#E5E7EB] bg-white py-16 text-center text-xs text-[#86909C]">
                  未命中任何片段（可能被部门 RBAC 硬隔离拦截或未达相似度阈值）。
                </div>
              ) : (
                searchResult.items.map((h, i) => (
                  <div key={h.chunk_id || i} className="space-y-2 rounded-xl border border-[#E5E7EB] bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded bg-[#165DFF] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                          [{i + 1}]
                        </span>
                        <span className="font-semibold text-[#1D2129]">{h.title}</span>
                        {h.heading_path && (
                          <span className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                            § {h.heading_path}
                          </span>
                        )}
                        <span className="rounded bg-[#EDF2FE] px-1.5 py-0.5 text-[10px] font-medium text-[#165DFF]">
                          {h.match_type}
                        </span>
                        {h.faq_boosted && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                            FAQ 优先加权
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-xs font-semibold text-emerald-700">
                        综合分 {h.score.toFixed(3)}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#4E5969]">{h.content}</p>
                    {h.neighbor_context && (
                      <div className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-2.5 text-[11px] leading-relaxed text-[#4E5969] whitespace-pre-wrap">
                        <div className="mb-1 font-semibold text-indigo-700">邻域扩展上下文 (#k±1)</div>
                        {h.neighbor_context}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 border-t border-[#F2F3F5] pt-2 font-mono text-[10px] text-[#86909C]">
                      <span>向量分: {h.vector_score.toFixed(3)}</span>
                      <span>关键词(pg_trgm): {h.keyword_score.toFixed(3)}</span>
                      <span>RRF: {h.rrf_score.toFixed(3)}</span>
                      {h.rerank_score > 0 && <span className="text-violet-600">Rerank: {h.rerank_score.toFixed(3)}</span>}
                      <span className="ml-auto">库: {h.kb_name}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: WEKNORA-GRADE CHUNKING & RETRIEVAL SETTINGS + LIVE CHUNKING DEBUGGER */}
        {detailTab === 'settings' && (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Settings Form */}
            <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5 text-xs lg:col-span-6">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] pb-3">
                <span className="text-sm font-semibold text-[#1D2129]">知识库切片、检索与权限配置</span>
                <button
                  onClick={() => deleteKB(selectedKB.id)}
                  className="text-rose-600 hover:underline"
                >
                  删除该知识库
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">知识库名称</label>
                  <input
                    value={cfgForm.name || ''}
                    onChange={(e) => setCfgForm({ ...cfgForm, name: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">知识库类型</label>
                  <select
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
                <label className="mb-1 block font-medium text-[#4E5969]">部门硬隔离可见范围 (SQL RBAC)</label>
                <div className="flex flex-wrap gap-2">
                  {departments.map((d) => {
                    const checked = (cfgForm.allowed_dept_ids || []).includes(d.id)
                    return (
                      <label
                        key={d.id}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 ${
                          checked ? 'border-[#165DFF] bg-[#EDF2FE] text-[#165DFF]' : 'border-[#E5E7EB] text-[#4E5969]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const cur = cfgForm.allowed_dept_ids || []
                            const next = checked ? cur.filter((x) => x !== d.id) : [...cur, d.id]
                            setCfgForm({ ...cfgForm, allowed_dept_ids: next.length ? next : ['dept-root'] })
                          }}
                          className="accent-[#165DFF]"
                        />
                        {d.name}
                      </label>
                    )
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 rounded-xl border border-[#F2F3F5] bg-[#FAFAFB] p-3.5">
                <div>
                  <div className="mb-1 flex justify-between font-medium text-[#4E5969]">
                    <span>切片大小 (Chunk Size)</span>
                    <span className="font-mono text-[#165DFF]">{cfgForm.chunk_size || 600} 字</span>
                  </div>
                  <input
                    type="range"
                    min={200}
                    max={1500}
                    step={50}
                    value={cfgForm.chunk_size || 600}
                    onChange={(e) => setCfgForm({ ...cfgForm, chunk_size: Number(e.target.value) })}
                    className="w-full accent-[#165DFF]"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between font-medium text-[#4E5969]">
                    <span>重叠窗口 (Overlap)</span>
                    <span className="font-mono text-[#165DFF]">{cfgForm.chunk_overlap || 100} 字</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={300}
                    step={20}
                    value={cfgForm.chunk_overlap || 100}
                    onChange={(e) => setCfgForm({ ...cfgForm, chunk_overlap: Number(e.target.value) })}
                    className="w-full accent-[#165DFF]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">默认检索模式</label>
                  <select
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
                  <label className="mb-1 block font-medium text-[#4E5969]">文档解析器</label>
                  <select
                    value={cfgForm.parser_driver || 'weknora-docreader'}
                    onChange={(e) => setCfgForm({ ...cfgForm, parser_driver: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 text-[#1D2129]"
                  >
                    <option value="weknora-docreader">WeKnora DocReader (MIT 独立引擎)</option>
                    <option value="mineru">MinerU (OCR 扫描件)</option>
                    <option value="docling">Docling</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">Embedding 模型</label>
                  <input
                    value={cfgForm.embedding_model || 'text-embedding-3-small'}
                    onChange={(e) => setCfgForm({ ...cfgForm, embedding_model: e.target.value })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">FAQ 精准加权系数</label>
                  <input
                    type="number"
                    step="0.05"
                    value={cfgForm.faq_score_boost ?? 1.25}
                    onChange={(e) => setCfgForm({ ...cfgForm, faq_score_boost: parseFloat(e.target.value) || 1.25 })}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono text-[#1D2129]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">外接 RAGFlow Dataset ID（可选）</label>
                  <input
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
                    type="checkbox"
                    checked={cfgForm.mmr_enabled ?? true}
                    onChange={(e) => setCfgForm({ ...cfgForm, mmr_enabled: e.target.checked })}
                    className="accent-[#165DFF]"
                  />
                  开启 MMR 多样性去重
                </label>
                <label className="flex items-center gap-2 font-medium text-[#1D2129]">
                  <input
                    type="checkbox"
                    checked={cfgForm.rerank_enabled ?? false}
                    onChange={(e) => setCfgForm({ ...cfgForm, rerank_enabled: e.target.checked })}
                    className="accent-[#165DFF]"
                  />
                  开启外部 Rerank 精排
                </label>
              </div>

              <button
                onClick={saveKBSettings}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#165DFF] px-5 py-2 font-medium text-white hover:bg-[#0E42D2]"
              >
                <Save className="h-3.5 w-3.5" />
                保存知识库配置
              </button>
            </div>

            {/* Right: WeKnora-Style Live Chunking Debugger */}
            <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-5 text-xs lg:col-span-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold text-[#1D2129]">
                  <Scissors className="h-4 w-4 text-[#165DFF]" />
                  实时切片预览调试器 (WeKnora 同款)
                </div>
                <button
                  onClick={runChunkPreview}
                  className="rounded-lg bg-[#EDF2FE] px-3 py-1.5 font-medium text-[#165DFF] hover:bg-[#dce6fd]"
                >
                  预览当前滑块切分效果
                </button>
              </div>
              <textarea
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
                        <span className="font-semibold text-[#165DFF]">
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
                <button onClick={() => setInspectDoc(null)} className="text-[#86909C] hover:text-[#1D2129]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto bg-[#F5F7FA] p-5 text-xs">
                {chunks.map((ch) => {
                  const isEditing = editingChunkId === ch.id
                  return (
                    <div
                      key={ch.id}
                      className={`rounded-xl border bg-white p-4 ${
                        ch.enabled ? 'border-[#E5E7EB]' : 'border-dashed border-amber-300 opacity-70'
                      }`}
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-[#EDF2FE] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#165DFF]">
                            #{ch.chunk_index}
                          </span>
                          {ch.heading_path && (
                            <span className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">
                              § {ch.heading_path}
                            </span>
                          )}
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              ch.has_vector ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {ch.has_vector ? '1024d 向量 ✓' : '待向量化'}
                          </span>
                          <span className="font-mono text-[10px] text-[#86909C]">{ch.char_count} 字</span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <button
                            onClick={() => saveChunkEdit(ch, ch.content, !ch.enabled)}
                            className="text-[11px] text-[#4E5969] hover:text-[#165DFF]"
                          >
                            {ch.enabled ? '停用切片' : '重新启用'}
                          </button>
                          <button
                            onClick={() => {
                              setEditingChunkId(ch.id)
                              setEditingChunkText(ch.content)
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#165DFF] hover:underline"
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
                            rows={4}
                            value={editingChunkText}
                            onChange={(e) => setEditingChunkText(e.target.value)}
                            className="w-full rounded-lg border border-[#165DFF] p-2.5 text-xs text-[#1D2129]"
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
                              className="rounded-lg bg-[#165DFF] px-3 py-1 text-xs font-medium text-white"
                            >
                              保存并重算向量
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="whitespace-pre-wrap leading-relaxed text-[#4E5969]">{ch.content}</div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ==================== PASTE DOC MODAL ==================== */}
        {showPasteDoc && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-xl rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
                <h3 className="text-sm font-semibold text-[#1D2129]">粘贴新建 Markdown 文档</h3>
                <button onClick={() => setShowPasteDoc(false)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <input
                  value={docFilename}
                  onChange={(e) => setDocFilename(e.target.value)}
                  placeholder="文档名称（如：2026采购合规制度.md）"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                />
                <textarea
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
                <button onClick={uploadPasteDoc} className="rounded-lg bg-[#165DFF] px-4 py-1.5 text-xs font-medium text-white">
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
                <button onClick={() => setShowURLModal(false)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">目标公开网页 URL *</label>
                  <input
                    value={importURL}
                    onChange={(e) => setImportURL(e.target.value)}
                    placeholder="https://docs.example.com/policy"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">文档标签（逗号分隔，可选）</label>
                  <input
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
                  className="rounded-lg bg-[#165DFF] px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50"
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
                <button onClick={() => setTagEditDoc(null)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-5 text-xs">
                <label className="mb-1 block font-medium text-[#4E5969]">标签（逗号分隔）</label>
                <input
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
                  className="rounded-lg bg-[#165DFF] px-4 py-1.5 text-xs font-medium text-white"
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
                <button onClick={() => setRechunkDoc(null)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block font-medium text-[#4E5969]">切片字数</label>
                    <input
                      type="number"
                      value={rechunkSize}
                      onChange={(e) => setRechunkSize(Number(e.target.value) || 600)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-[#4E5969]">重叠字数</label>
                    <input
                      type="number"
                      value={rechunkOverlap}
                      onChange={(e) => setRechunkOverlap(Number(e.target.value) || 100)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#4E5969]">
                    自定义分隔符（选填，如 <code>---</code> 或 <code>\n\n</code>；留空则按 Markdown 标题切分）
                  </label>
                  <input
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
                  className="rounded-lg bg-[#165DFF] px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  {rechunking ? '重切向量化中...' : '立即重切'}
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
                <button onClick={() => setShowFAQModal(false)} className="text-[#86909C]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5 text-xs">
                <input
                  value={faqFilename}
                  onChange={(e) => setFaqFilename(e.target.value)}
                  placeholder="批次名称"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                />
                <textarea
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
                <button onClick={importFAQ} className="rounded-lg bg-[#165DFF] px-4 py-1.5 text-xs font-medium text-white">
                  解析并向量化导入
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ==================== VIEW 1: KNOWLEDGE BASES LIST GRID ====================
  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#1D2129]">企业知识库中心 (Agentic RAG · v1.0 全功能版)</h1>
          <p className="mt-0.5 max-w-2xl text-xs text-[#86909C]">
            单机 PG17 原生实现 pgvector + pg_trgm 中文混合检索、FAQ 相似问/反例问隔离、Web URL 抓取、邻域上下文扩展与纯 PG 轻量知识图谱；大客户可一键外接 Rerank / RAGFlow。
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {toast && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {toast}
            </span>
          )}
          <button
            onClick={() => setShowGlobalPlugins((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
              showGlobalPlugins
                ? 'border-[#165DFF] bg-[#EDF2FE] text-[#165DFF]'
                : 'border-[#E5E7EB] bg-white text-[#1D2129] hover:border-[#165DFF] hover:text-[#165DFF]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Rerank / RAGFlow 外接插件
          </button>
          <button
            onClick={() => reindexVectors()}
            disabled={reindexing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#165DFF] hover:bg-[#EDF2FE] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
            {reindexing ? '向量化中...' : '全库向量重索引'}
          </button>
          <button
            onClick={() => setShowCreateKB(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#165DFF] px-4 py-2 text-xs font-medium text-white shadow-xs hover:bg-[#0E42D2]"
          >
            <Plus className="h-3.5 w-3.5" />
            新建知识库
          </button>
        </div>
      </div>

      {showGlobalPlugins && renderPluginsPanel()}

      {/* KB Cards Grid */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {kbs.map((kb) => {
          const isFAQ = kb.kb_type === 'faq'
          return (
            <div
              key={kb.id}
              onClick={() => {
                setSelectedKbId(kb.id)
                setDetailTab('docs')
              }}
              className="group cursor-pointer rounded-xl border border-[#E5E7EB] bg-white p-5 transition hover:border-[#165DFF]/60 hover:shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      isFAQ ? 'bg-amber-50 text-amber-600' : 'bg-[#EDF2FE] text-[#165DFF]'
                    }`}
                  >
                    {isFAQ ? <HelpCircle className="h-5 w-5" /> : <Database className="h-5 w-5" />}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1D2129] group-hover:text-[#165DFF]">
                      {kb.name}
                    </div>
                    <div className="text-[11px] text-[#86909C]">
                      {kb.doc_count} 篇文档 · {kb.chunk_count ?? 0} 切片 · {kb.vector_count ?? 0} 向量
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                  <Lock className="h-2.5 w-2.5" />
                  {kb.allowed_dept_ids.map(deptLabel).join(', ')}
                </span>
              </div>

              <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#4E5969]">
                {kb.description || '企业部门隔离知识库'}
              </p>

              <div className="mt-4 flex flex-wrap gap-1.5 border-t border-[#F2F3F5] pt-3 font-mono text-[10px] text-[#4E5969]">
                <span className="rounded bg-[#F7F8FA] px-2 py-0.5">
                  {isFAQ ? 'FAQ 1.25x' : `切片 ${kb.chunk_size ?? 600}±${kb.chunk_overlap ?? 100}`}
                </span>
                <span className="rounded bg-[#F7F8FA] px-2 py-0.5">
                  {kb.retrieval_mode || 'hybrid'} {kb.mmr_enabled !== false ? '+MMR' : ''}
                </span>
                <span className="rounded bg-[#F7F8FA] px-2 py-0.5">{kb.parser_driver}</span>
                {kb.external_dataset_id && (
                  <span className="rounded bg-[#EDF2FE] px-2 py-0.5 text-[#165DFF]">RAGFlow 映射</span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {/* Create KB Modal */}
      {showCreateKB && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-lg rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#F2F3F5] px-5 py-4">
              <h3 className="text-sm font-semibold text-[#1D2129]">新建企业隔离知识库</h3>
              <button onClick={() => setShowCreateKB(false)} className="text-[#86909C]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3.5 p-5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">知识库名称</label>
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="例如：销售话术与合同库"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">知识库类型</label>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as any)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[#1D2129]"
                  >
                    <option value="document">文档知识库 (PDF/Word/MD)</option>
                    <option value="faq">FAQ 问答库 (1.25x 精准优先)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#1D2129]">简介</label>
                <input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="说明本库覆盖哪些制度或业务文档"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[#1D2129]"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#1D2129]">授权可见部门 (SQL 硬隔离)</label>
                <div className="flex flex-wrap gap-2">
                  {departments.map((d) => {
                    const checked = newDepts.includes(d.id)
                    return (
                      <label
                        key={d.id}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                          checked ? 'border-[#165DFF] bg-[#EDF2FE] text-[#165DFF]' : 'border-[#E5E7EB] text-[#4E5969]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewDepts(checked ? newDepts.filter((x) => x !== d.id) : [...newDepts, d.id])
                          }
                          className="accent-[#165DFF]"
                        />
                        {d.name}
                      </label>
                    )
                  })}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">解析引擎</label>
                  <select
                    value={newParser}
                    onChange={(e) => setNewParser(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 text-[#1D2129]"
                  >
                    <option value="weknora-docreader">WeKnora DocReader (默认)</option>
                    <option value="mineru">MinerU (OCR)</option>
                    <option value="docling">Docling</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">切片字数</label>
                  <input
                    type="number"
                    value={newChunkSize}
                    onChange={(e) => setNewChunkSize(Number(e.target.value) || 600)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#1D2129]">重叠字数</label>
                  <input
                    type="number"
                    value={newChunkOverlap}
                    onChange={(e) => setNewChunkOverlap(Number(e.target.value) || 100)}
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono text-[#1D2129]"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#F2F3F5] px-5 py-3.5">
              <button onClick={() => setShowCreateKB(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]">
                取消
              </button>
              <button onClick={createKB} className="rounded-lg bg-[#165DFF] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0E42D2]">
                创建知识库
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
