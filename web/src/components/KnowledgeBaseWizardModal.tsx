import { useEffect, useState } from 'react'
import {
  Box,
  Check,
  Database,
  FileSearch,
  HardDrive,
  Image as ImageIcon,
  Info,
  Network,
  Play,
  Plus,
  Scissors,
  Settings2,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react'
import { DepartmentItem, KBItem, ModelItem, ParserCatalogItem, apiJSON } from '../lib/api'

interface Props {
  open: boolean
  mode: 'create' | 'edit'
  initialKB?: KBItem | null
  models: ModelItem[]
  departments: DepartmentItem[]
  currentUserRole?: string
  onClose: () => void
  onSaved: (kbId?: string) => void
}

type WizardTab =
  | 'basic'
  | 'models'
  | 'vector'
  | 'parser'
  | 'chunking'
  | 'image'
  | 'audio'
  | 'graph'
  | 'advanced'
  | 'storage'

const NAV_GROUPS: Array<{
  title: string
  items: Array<{ id: WizardTab; label: string; icon: any }>
}> = [
  {
    title: '基础',
    items: [
      { id: 'basic', label: '基本信息', icon: Info },
      { id: 'models', label: '模型配置', icon: Box },
      { id: 'vector', label: '向量存储', icon: Database },
    ],
  },
  {
    title: '索引与解析',
    items: [
      { id: 'parser', label: '解析引擎', icon: FileSearch },
      { id: 'chunking', label: '分块设置', icon: Scissors },
      { id: 'image', label: '图像处理', icon: ImageIcon },
      { id: 'audio', label: '音频处理', icon: Volume2 },
      { id: 'graph', label: '知识图谱', icon: Network },
      { id: 'advanced', label: '高级设置', icon: Settings2 },
    ],
  },
  {
    title: '存储与数据',
    items: [{ id: 'storage', label: '存储引擎', icon: HardDrive }],
  },
]

const FILE_TYPE_GROUPS = [
  {
    group: 'pdf',
    label: 'PDF 文档',
    extensions: ['pdf'],
    options: [
      { value: 'builtin', label: '内置 DocReader（推荐 · 表格/图片完整保留）' },
      { value: 'opendataloader', label: 'OpenDataLoader（多栏学术/财报版面）' },
      { value: 'markitdown', label: 'MarkItDown（快速纯文本）' },
      { value: 'mineru', label: 'MinerU（自部署公式/扫描件）' },
      { value: 'mineru_cloud', label: 'MinerU Cloud API' },
    ],
  },
  {
    group: 'office',
    label: 'Office 办公文档',
    extensions: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'],
    options: [
      { value: 'builtin', label: '内置 DocReader（推荐 · 支持内嵌图抽取）' },
      { value: 'markitdown', label: 'MarkItDown（轻量转换）' },
    ],
  },
  {
    group: 'text',
    label: 'Markdown / 网页 / 思维导图',
    extensions: ['md', 'markdown', 'txt', 'csv', 'html', 'htm', 'epub', 'xmind'],
    options: [
      { value: 'simple', label: 'Simple（Go 进程内极速直读）' },
      { value: 'builtin', label: '内置 DocReader（适配 EPUB / XMind）' },
    ],
  },
  {
    group: 'image',
    label: '图片文档',
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tiff'],
    options: [
      { value: 'builtin', label: '内置 DocReader + VLM 多模态理解' },
      { value: 'paddleocr_vl', label: 'PaddleOCR-VL 自部署服务' },
      { value: 'paddleocr_vl_cloud', label: 'PaddleOCR-VL Cloud API' },
    ],
  },
]

const SAMPLE_CHUNK_MD = `# 2026 企业差旅与采购规范

## 1. 住宿与交通标准
一线城市（北上广深）住宿标准上限 550 元/晚；新一线及二线城市上限 400 元/晚。高铁限二等座，飞机限经济舱，出差餐补统一按 100 元/天发放。

## 2. 办公设备采购限额表
| 设备类别 | 审批人 | 单台上限 | 周期 |
| --- | --- | --- | --- |
| 办公笔记本 | IT主管+财务 | 12000元 | 3年 |
| 研发工作站 | CTO+财务 | 24000元 | 3年 |
| 27寸4K显示器 | 部门主管 | 2500元 | 4年 |`

export default function KnowledgeBaseWizardModal({
  open,
  mode,
  initialKB,
  models,
  departments,
  currentUserRole,
  onClose,
  onSaved,
}: Props) {
  const [tab, setTab] = useState<WizardTab>('basic')
  const [saving, setSaving] = useState(false)
  const [errMsg, setErrMsg] = useState('')
  const [catalogEngines, setCatalogEngines] = useState<ParserCatalogItem[]>([])
  const [storageDriver, setStorageDriver] = useState('rustfs (rustfs:9000/corpdock)')

  // 1. Basic
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [kbType, setKbType] = useState<'document' | 'faq'>('document')
  const [indexRAG, setIndexRAG] = useState(true)
  const [indexWiki, setIndexWiki] = useState(false)
  const [allowedDepts, setAllowedDepts] = useState<string[]>(['dept-root'])

  // 2. Models
  const [embeddingModelId, setEmbeddingModelId] = useState('')
  const [llmModelId, setLlmModelId] = useState('')
  const [rerankModelId, setRerankModelId] = useState('')
  const [vlmModelId, setVlmModelId] = useState('')
  const [asrModelId, setAsrModelId] = useState('')

  // 3. Vector / Retrieval
  const [retrievalMode, setRetrievalMode] = useState('hybrid')
  const [vectorWeight, setVectorWeight] = useState(0.65)
  const [keywordWeight, setKeywordWeight] = useState(0.35)
  const [simThreshold, setSimThreshold] = useState(0.16)
  const [mmrEnabled, setMmrEnabled] = useState(true)
  const [mmrLambda, setMmrLambda] = useState(0.7)
  const [faqBoost, setFaqBoost] = useState(1.25)

  // 4. Parser Rules
  const [parserRules, setParserRules] = useState<Array<{ group: string; extensions: string[]; engine: string }>>([
    { group: 'pdf', extensions: ['pdf'], engine: 'builtin' },
    { group: 'office', extensions: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'], engine: 'builtin' },
    { group: 'text', extensions: ['md', 'markdown', 'txt', 'csv', 'html', 'htm', 'epub', 'xmind'], engine: 'simple' },
    { group: 'image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tiff'], engine: 'builtin' },
  ])

  // 5. Chunking
  const [chunkStrategy, setChunkStrategy] = useState('auto')
  const [chunkSize, setChunkSize] = useState(600)
  const [chunkOverlap, setChunkOverlap] = useState(100)
  const [enableParentChild, setEnableParentChild] = useState(false)
  const [parentChunkSize, setParentChunkSize] = useState(2400)
  const [childChunkSize, setChildChunkSize] = useState(400)
  const [preserveTables, setPreserveTables] = useState(true)
  const [enableContextPrefix, setEnableContextPrefix] = useState(true)
  const [previewSample, setPreviewSample] = useState(SAMPLE_CHUNK_MD)
  const [previewUnits, setPreviewUnits] = useState<any[]>([])
  const [previewing, setPreviewing] = useState(false)

  // 6. Image Processing (VLM)
  const [imgEnabled, setImgEnabled] = useState(true)
  const [imgPipeline, setImgPipeline] = useState('smart_vlm_ocr')
  const [imgMaxPerDoc, setImgMaxPerDoc] = useState(12)
  const [imgCustomPrompt, setImgCustomPrompt] = useState('')

  // 7. Audio Processing (ASR)
  const [audioEnabled, setAudioEnabled] = useState(false)
  const [audioLang, setAudioLang] = useState('zh')
  const [audioPrompt, setAudioPrompt] = useState('')

  // 8. Knowledge Graph
  const [graphEnabled, setGraphEnabled] = useState(true)
  const [graphAutoExtract, setGraphAutoExtract] = useState(false)
  const [graphMode, setGraphMode] = useState('llm')
  const [entityTypes, setEntityTypes] = useState<string[]>([
    '组织/部门',
    '人物/角色',
    '制度/规范',
    '流程/审批',
    '金额/标准',
    '系统/工具',
    '风险条款',
    '文档',
  ])
  const [relationTypes, setRelationTypes] = useState<string[]>([
    '属于',
    '负责',
    '审批',
    '适用于',
    '限制',
    '触发',
    '包含',
    '关联',
  ])
  const [newEntityTag, setNewEntityTag] = useState('')
  const [newRelTag, setNewRelTag] = useState('')
  const [graphInstructions, setGraphInstructions] = useState('')
  const [graphMaxHops, setGraphMaxHops] = useState(2)
  const [graphAutoFuse, setGraphAutoFuse] = useState(true)
  const [recommendingTags, setRecommendingTags] = useState(false)

  // 9. Advanced Retrieval & Answer Enhancement
  const [enableQuestionGen, setEnableQuestionGen] = useState(false)
  const [questionCount, setQuestionCount] = useState(3)
  const [questionInstr, setQuestionInstr] = useState('')
  const [enableHyDE, setEnableHyDE] = useState(false)
  const [enableQueryExpansion, setEnableQueryExpansion] = useState(true)
  const [enableParentResolve, setEnableParentResolve] = useState(true)
  const [enableNeighborExpand, setEnableNeighborExpand] = useState(true)
  const [rerankMode, setRerankMode] = useState('auto')
  const [rerankThreshold, setRerankThreshold] = useState(0.2)
  const [wikiBoost, setWikiBoost] = useState(1.3)

  useEffect(() => {
    if (!open) return
    setTab('basic')
    setErrMsg('')
    setPreviewUnits([])

    apiJSON<{ engines: ParserCatalogItem[] }>('/api/v1/parser/engines')
      .then((r) => setCatalogEngines(r.engines || []))
      .catch(() => {})
    if (!currentUserRole || currentUserRole === 'super_admin') {
      apiJSON<any>('/api/v1/storage/settings')
        .then((s) => {
          if (s?.active_driver) setStorageDriver(s.active_driver)
        })
        .catch(() => {})
    } else {
      setStorageDriver('平台激活对象存储（由企业超管统一托管）')
    }

    if (mode === 'edit' && initialKB) {
      setName(initialKB.name || '')
      setDesc(initialKB.description || '')
      setKbType(initialKB.kb_type === 'faq' ? 'faq' : 'document')
      setIndexRAG(initialKB.index_rag !== false)
      setIndexWiki(!!initialKB.index_wiki)
      setAllowedDepts(initialKB.allowed_dept_ids?.length ? initialKB.allowed_dept_ids : ['dept-root'])
      setEmbeddingModelId(initialKB.embedding_model_id || '')
      setLlmModelId(initialKB.llm_model_id || '')
      setRerankModelId(initialKB.rerank_model_id || '')
      setVlmModelId(initialKB.vlm_model_id || initialKB.image_processing_config?.vlm_model_id || '')
      setAsrModelId(initialKB.asr_model_id || initialKB.audio_processing_config?.asr_model_id || '')
      setRetrievalMode(initialKB.retrieval_mode || 'hybrid')
      setVectorWeight(initialKB.vector_weight ?? 0.65)
      setKeywordWeight(initialKB.keyword_weight ?? 0.35)
      setSimThreshold(initialKB.similarity_threshold ?? 0.16)
      setMmrEnabled(initialKB.mmr_enabled !== false)
      setMmrLambda(initialKB.mmr_lambda ?? 0.7)
      setFaqBoost(initialKB.faq_score_boost ?? 1.25)
      if (Array.isArray(initialKB.parser_engine_rules) && initialKB.parser_engine_rules.length > 0) {
        setParserRules(initialKB.parser_engine_rules)
      }
      const cc = initialKB.chunking_config || {}
      setChunkStrategy(cc.strategy || 'auto')
      setChunkSize(cc.chunk_size || initialKB.chunk_size || 600)
      setChunkOverlap(cc.chunk_overlap ?? initialKB.chunk_overlap ?? 100)
      setEnableParentChild(!!cc.enable_parent_child)
      setParentChunkSize(cc.parent_chunk_size || 2400)
      setChildChunkSize(cc.child_chunk_size || 400)
      setPreserveTables(cc.preserve_tables !== false)
      setEnableContextPrefix(cc.enable_context_prefix !== false)

      const ic = initialKB.image_processing_config || {}
      setImgEnabled(ic.enabled !== false)
      setImgPipeline(ic.pipeline || 'smart_vlm_ocr')
      setImgMaxPerDoc(ic.max_images_per_doc || 12)
      setImgCustomPrompt(ic.custom_prompt || '')

      const ac = initialKB.audio_processing_config || {}
      setAudioEnabled(!!ac.enabled)
      setAudioLang(ac.language || 'zh')
      setAudioPrompt(ac.prompt || '')

      const gc = initialKB.graph_config || {}
      setGraphEnabled(gc.enabled !== false)
      setGraphAutoExtract(!!gc.auto_extract_on_upload)
      setGraphMode(gc.mode || 'llm')
      if (Array.isArray(gc.entity_types) && gc.entity_types.length > 0) setEntityTypes(gc.entity_types)
      if (Array.isArray(gc.relation_types) && gc.relation_types.length > 0) setRelationTypes(gc.relation_types)
      setGraphInstructions(gc.custom_instructions || '')
      setGraphMaxHops(gc.max_hops || 2)
      setGraphAutoFuse(gc.auto_fuse !== false)

      const adv = initialKB.advanced_config || {}
      setEnableQuestionGen(!!adv.enable_question_gen)
      setQuestionCount(adv.question_count || 3)
      setQuestionInstr(adv.question_instructions || '')
      setEnableHyDE(!!adv.enable_hyde)
      setEnableQueryExpansion(adv.enable_query_expansion !== false)
      setEnableParentResolve(adv.enable_parent_resolve !== false)
      setEnableNeighborExpand(adv.enable_neighbor_expand !== false)
      setRerankMode(adv.rerank_mode || 'auto')
      setRerankThreshold(adv.rerank_threshold ?? 0.2)
      setWikiBoost(adv.wiki_boost_factor ?? 1.3)
    } else {
      setName('')
      setDesc('')
      setKbType('document')
      setIndexRAG(true)
      setIndexWiki(false)
      setAllowedDepts(['dept-root'])
      setEnableParentChild(false)
      setChunkStrategy('auto')
      setChunkSize(600)
      setChunkOverlap(100)
      setImgEnabled(true)
      setAudioEnabled(false)
      setGraphEnabled(true)
      setGraphAutoExtract(false)
      setEnableQuestionGen(false)
      setEnableHyDE(false)
      setRerankMode('auto')
    }
  }, [open, mode, initialKB])

  if (!open) return null

  const chatModels = models.filter((m) => (m.model_type || 'chat') === 'chat')
  const embModels = models.filter((m) => m.model_type === 'embedding')
  const rerankModels = models.filter((m) => m.model_type === 'rerank')
  const vlmModels = models.filter((m) => m.model_type === 'vlm' || m.capabilities?.supports_vision)
  const audioModels = models.filter((m) => m.model_type === 'audio')

  const engineAvailMap = Object.fromEntries(catalogEngines.map((e) => [e.id, e.available]))

  function updateRuleEngine(group: string, engine: string) {
    setParserRules((prev) => prev.map((r) => (r.group === group ? { ...r, engine } : r)))
  }

  async function runChunkPreview() {
    setPreviewing(true)
    try {
      const res = await apiJSON<{ chunks: any[] }>('/api/v1/rag/chunk-preview', {
        method: 'POST',
        body: JSON.stringify({
          filename: `${name || '示例文档'}.md`,
          content: previewSample,
          strategy: chunkStrategy,
          chunk_size: chunkSize,
          chunk_overlap: chunkOverlap,
          enable_parent_child: enableParentChild,
          parent_chunk_size: parentChunkSize,
          child_chunk_size: childChunkSize,
          preserve_tables: preserveTables,
          enable_context_prefix: enableContextPrefix,
        }),
      })
      setPreviewUnits(res.chunks || [])
    } finally {
      setPreviewing(false)
    }
  }

  async function recommendGraphTags() {
    setRecommendingTags(true)
    try {
      const res = await apiJSON<{ entity_types: string[]; relation_types: string[] }>(
        '/api/v1/knowledge-bases/recommend-graph-tags',
        {
          method: 'POST',
          body: JSON.stringify({ name: name || '企业通用知识库', description: desc }),
        },
      )
      if (res.entity_types?.length) setEntityTypes(res.entity_types)
      if (res.relation_types?.length) setRelationTypes(res.relation_types)
    } finally {
      setRecommendingTags(false)
    }
  }

  async function handleSubmit() {
    if (!name.trim()) {
      setTab('basic')
      setErrMsg('请填写知识库名称')
      return
    }
    if (!indexRAG && !indexWiki) {
      setTab('basic')
      setErrMsg('请至少勾选一种索引策略（RAG 检索或 Wiki 知识库）')
      return
    }
    setErrMsg('')
    setSaving(true)
    try {
      const payload = {
        name: name.trim(),
        description: desc.trim(),
        kb_type: kbType,
        allowed_dept_ids: allowedDepts.length ? allowedDepts : ['dept-root'],
        parser_driver: 'weknora-docreader',
        embedding_driver: 'openai-compat',
        embedding_model:
          embModels.find((m) => m.id === embeddingModelId)?.model_id || 'text-embedding-3-small',
        chunk_size: chunkSize,
        chunk_overlap: chunkOverlap,
        retrieval_mode: retrievalMode,
        vector_weight: vectorWeight,
        keyword_weight: keywordWeight,
        similarity_threshold: simThreshold,
        rerank_enabled: rerankMode !== 'off',
        mmr_enabled: mmrEnabled,
        mmr_lambda: mmrLambda,
        faq_score_boost: faqBoost,
        index_rag: indexRAG,
        index_wiki: indexWiki,
        embedding_model_id: embeddingModelId,
        llm_model_id: llmModelId,
        rerank_model_id: rerankModelId,
        vlm_model_id: vlmModelId,
        asr_model_id: asrModelId,
        parser_engine_rules: parserRules,
        chunking_config: {
          strategy: chunkStrategy,
          chunk_size: chunkSize,
          chunk_overlap: chunkOverlap,
          separators: ['\n\n', '\n', '。', '！', '？'],
          enable_parent_child: enableParentChild,
          parent_chunk_size: parentChunkSize,
          child_chunk_size: childChunkSize,
          preserve_tables: preserveTables,
          enable_context_prefix: enableContextPrefix,
        },
        image_processing_config: {
          enabled: imgEnabled,
          pipeline: imgPipeline,
          vlm_model_id: vlmModelId,
          custom_prompt: imgCustomPrompt,
          max_images_per_doc: imgMaxPerDoc,
        },
        audio_processing_config: {
          enabled: audioEnabled,
          asr_model_id: asrModelId,
          language: audioLang,
          prompt: audioPrompt,
        },
        graph_config: {
          enabled: graphEnabled,
          auto_extract_on_upload: graphAutoExtract,
          mode: graphMode,
          entity_types: entityTypes,
          relation_types: relationTypes,
          custom_instructions: graphInstructions,
          max_hops: graphMaxHops,
          auto_fuse: graphAutoFuse,
        },
        advanced_config: {
          enable_question_gen: enableQuestionGen,
          question_count: questionCount,
          question_instructions: questionInstr,
          enable_hyde: enableHyDE,
          enable_query_expansion: enableQueryExpansion,
          enable_parent_resolve: enableParentResolve,
          enable_neighbor_expand: enableNeighborExpand,
          rerank_mode: rerankMode,
          rerank_threshold: rerankThreshold,
          wiki_boost_factor: wikiBoost,
        },
      }

      if (mode === 'edit' && initialKB) {
        await apiJSON(`/api/v1/knowledge-bases/${initialKB.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        onSaved(initialKB.id)
      } else {
        const created = await apiJSON<{ id: string }>('/api/v1/knowledge-bases', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        onSaved(created.id)
      }
      onClose()
    } catch (e: any) {
      setErrMsg(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="relative flex h-[84vh] w-[94vw] max-w-[980px] overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation Rail (Exact Screenshot 3 Parity!) */}
        <aside className="flex w-[210px] shrink-0 flex-col border-r border-[#EAECEF] bg-[#FAFAFA]">
          <div className="px-5 pt-5 pb-3 text-[15px] font-semibold text-[#1D2129]">
            {mode === 'create' ? '新建知识库' : '知识库设置'}
          </div>
          <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-5">
            {NAV_GROUPS.map((grp) => (
              <div key={grp.title}>
                <div className="mb-1 px-2.5 text-[11px] font-medium text-[#9CA3AF]">{grp.title}</div>
                <div className="space-y-0.5">
                  {grp.items.map((item) => {
                    const Icon = item.icon
                    const active = tab === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTab(item.id)}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                          active
                            ? 'bg-[#EEF7F3] font-semibold text-[#0B7A56]'
                            : 'text-[#4E5969] hover:bg-[#EFEFEF]/70 hover:text-[#1D2129]'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#0D9468]' : 'text-[#86909C]'}`} />
                        <span>{item.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        {/* Right Content Area + Sticky Bottom Actions */}
        <div className="flex min-w-0 flex-1 flex-col bg-white">
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭知识库向导"
            className="absolute top-4 right-4 z-10 rounded-lg p-1.5 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
            {errMsg && (
              <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                {errMsg}
              </div>
            )}

            {/* 1. BASIC INFO (Exact Screenshot 3 Layout!) */}
            {tab === 'basic' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">基本信息</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">设置知识库的名称、类型、索引策略与部门可见范围</p>
                </div>

                {/* KB Type Segmented Toggle */}
                <div>
                  <div className="mb-2 block text-xs font-semibold text-[#1D2129]">
                    知识库类型 <span className="text-rose-500">*</span>
                  </div>
                  <div className="inline-flex overflow-hidden rounded-lg border border-[#E5E7EB]">
                    {[
                      { id: 'document', label: '文档' },
                      { id: 'faq', label: '问答' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setKbType(opt.id as any)}
                        className={`px-4 py-1.5 text-xs font-medium transition ${
                          kbType === opt.id
                            ? 'bg-[#0D9468] text-white'
                            : 'bg-white text-[#4E5969] hover:bg-[#F7F8FA]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#86909C]">
                    问答 (FAQ) 类型适合高频标准问答并享反例隔离与优先加权；文档类型支持全格式解析、父子分块与 Living Wiki。
                  </p>
                </div>

                {/* Indexing Strategy Selectable Cards (RAG + Wiki NEW!) */}
                <div>
                  <div className="mb-1 block text-xs font-semibold text-[#1D2129]">
                    索引策略 <span className="text-rose-500">*</span>
                  </div>
                  <p className="mb-2.5 text-[11px] text-[#86909C]">
                    配置文档上传后的处理管道，可以独立开启或关闭每种索引方式
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setIndexRAG((v) => !v)}
                      className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-left transition ${
                        indexRAG
                          ? 'border-[#0D9468] bg-[#F2FBF6]'
                          : 'border-[#EAECEF] bg-white hover:border-[#D1D5DB]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          indexRAG ? 'border-[#0D9468] bg-[#0D9468] text-white' : 'border-[#D1D5DB] bg-white'
                        }`}
                      >
                        {indexRAG && <Check className="h-3 w-3" />}
                      </span>
                      <div>
                        <div className="text-xs font-semibold text-[#1D2129]">RAG 检索</div>
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          对文档进行分块、向量化和关键词索引，支持混合检索
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIndexWiki((v) => !v)}
                      className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-left transition ${
                        indexWiki
                          ? 'border-[#0D9468] bg-[#F2FBF6]'
                          : 'border-[#EAECEF] bg-white hover:border-[#D1D5DB]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          indexWiki ? 'border-[#0D9468] bg-[#0D9468] text-white' : 'border-[#D1D5DB] bg-white'
                        }`}
                      >
                        {indexWiki && <Check className="h-3 w-3" />}
                      </span>
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1D2129]">
                          <span>Wiki 知识库</span>
                          <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[9px] font-semibold text-[#0B7A56]">
                            NEW
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          自动创建互相关联的 Living Wiki 空间，构建结构化知识体系
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Name & Description */}
                <div>
                  <label htmlFor="kbw-name" className="mb-1.5 block text-xs font-semibold text-[#1D2129]">
                    知识库名称 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="kbw-name"
                    name="kb_name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="请输入知识库名称"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-xs focus:border-[#0D9468] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="kbw-desc" className="mb-1.5 block text-xs font-semibold text-[#1D2129]">知识库描述</label>
                  <div className="relative">
                    <textarea
                      id="kbw-desc"
                      name="kb_desc"
                      value={desc}
                      maxLength={200}
                      rows={3}
                      onChange={(e) => setDesc(e.target.value)}
                      placeholder="请输入知识库描述（可选）"
                      className="w-full rounded-lg border border-[#E5E7EB] p-3 text-xs focus:border-[#0D9468] focus:outline-none"
                    />
                    <span className="absolute right-2.5 bottom-2 text-[10px] text-[#9CA3AF]">
                      {desc.length}/200
                    </span>
                  </div>
                </div>

                {/* CorpDock Enterprise Dept RBAC */}
                <div>
                  <div className="mb-1.5 block text-xs font-semibold text-[#1D2129]">
                    企业部门权限范围（SQL 硬隔离）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {departments.map((d) => {
                      const active = allowedDepts.includes(d.id)
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() =>
                            setAllowedDepts((prev) =>
                              prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                            active
                              ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                              : 'border-[#E5E7EB] bg-white text-[#4E5969]'
                          }`}
                        >
                          {d.name}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* 2. MODEL CONFIG */}
            {tab === 'models' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">模型配置</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    为当前知识库绑定专用 Embedding、总结/图谱 LLM 与 ReRank 模型（留空则自动复用系统默认模型）
                  </p>
                </div>

                <div className="space-y-4 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs">
                  <div>
                    <label htmlFor="kbw-emb-model" className="mb-1 block font-medium text-[#1D2129]">Embedding 向量模型</label>
                    <select
                      id="kbw-emb-model"
                      name="embedding_model_id"
                      value={embeddingModelId}
                      onChange={(e) => setEmbeddingModelId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs"
                    >
                      <option value="">自动使用系统默认 Embedding（1024d）</option>
                      {embModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.model_id} · {m.dimensions || 1024}d)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="kbw-llm-model" className="mb-1 block font-medium text-[#1D2129]">
                      对话 / 摘要 / 知识图谱 / HyDE 模型
                    </label>
                    <select
                      id="kbw-llm-model"
                      name="llm_model_id"
                      value={llmModelId}
                      onChange={(e) => setLlmModelId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs"
                    >
                      <option value="">自动使用系统默认对话模型</option>
                      {chatModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.model_id})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="kbw-rerank-model" className="mb-1 block font-medium text-[#1D2129]">ReRank 重排模型</label>
                    <select
                      id="kbw-rerank-model"
                      name="rerank_model_id"
                      value={rerankModelId}
                      onChange={(e) => setRerankModelId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs"
                    >
                      <option value="">自动匹配（优先已配置 ReRank API → 本地复合重排）</option>
                      {rerankModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.model_id})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* 3. VECTOR STORE & RETRIEVAL */}
            {tab === 'vector' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">向量存储与召回参数</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    由 PostgreSQL 17（pgvector 1024d + pg_trgm 中文混合 + 2-Hop GraphRAG）提供部门 SQL 硬隔离检索
                  </p>
                </div>

                <div className="rounded-xl border border-[#0D9468]/40 bg-[#F2FBF6] p-4 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-[#1D2129]">
                    <Database className="h-4 w-4 text-[#0D9468]" />
                    PostgreSQL 17 · pgvector + pg_trgm
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">DEFAULT</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#4E5969]">
                    单机低内存稳定运行，支持余弦相似度、中文三元组字面匹配、RRF 融合与 MMR 多样性去重
                  </p>
                </div>

                <div className="grid gap-4 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs sm:grid-cols-2">
                  <div>
                    <label htmlFor="kbw-retrieval-mode" className="mb-1 block font-medium text-[#4E5969]">默认检索模式</label>
                    <select
                      id="kbw-retrieval-mode"
                      name="retrieval_mode"
                      value={retrievalMode}
                      onChange={(e) => setRetrievalMode(e.target.value)}
                      className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                    >
                      <option value="hybrid">混合检索 RRF（向量 + 中文关键词 · 推荐）</option>
                      <option value="vector">纯语义向量 (pgvector)</option>
                      <option value="keyword">纯中文关键词 (pg_trgm + FTS)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="kbw-sim-threshold" className="mb-1 block font-medium text-[#4E5969]">
                      最低相关性阈值（支持自动降级）：{simThreshold.toFixed(2)}
                    </label>
                    <input
                      id="kbw-sim-threshold"
                      name="similarity_threshold"
                      type="range"
                      min={0.05}
                      max={0.8}
                      step={0.01}
                      value={simThreshold}
                      onChange={(e) => setSimThreshold(parseFloat(e.target.value))}
                      className="w-full accent-[#0D9468]"
                    />
                  </div>
                  <div>
                    <label htmlFor="kbw-vec-weight" className="mb-1 block font-medium text-[#4E5969]">
                      向量权重 / 关键词权重：{vectorWeight.toFixed(2)} / {keywordWeight.toFixed(2)}
                    </label>
                    <input
                      id="kbw-vec-weight"
                      name="vector_weight"
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={vectorWeight}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value)
                        setVectorWeight(v)
                        setKeywordWeight(Number((1 - v).toFixed(2)))
                      }}
                      className="w-full accent-[#0D9468]"
                    />
                  </div>
                  <div>
                    <label htmlFor="kbw-mmr-lambda" className="mb-1 block font-medium text-[#4E5969]">
                      MMR 去重系数 λ：{mmrLambda.toFixed(2)}
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        id="kbw-mmr-enabled"
                        name="mmr_enabled"
                        type="checkbox"
                        aria-label="启用 MMR 多样性去重"
                        className="h-4 w-4 accent-[#0D9468]"
                        checked={mmrEnabled}
                        onChange={(e) => setMmrEnabled(e.target.checked)}
                      />
                      <input
                        id="kbw-mmr-lambda"
                        name="mmr_lambda"
                        type="range"
                        min={0.3}
                        max={1.0}
                        step={0.05}
                        disabled={!mmrEnabled}
                        value={mmrLambda}
                        onChange={(e) => setMmrLambda(parseFloat(e.target.value))}
                        className="flex-1 accent-[#0D9468]"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="kbw-faq-boost" className="mb-1 block font-medium text-[#4E5969]">FAQ 精准优先加权系数</label>
                    <input
                      id="kbw-faq-boost"
                      name="faq_score_boost"
                      type="number"
                      step={0.05}
                      min={1}
                      max={2}
                      value={faqBoost}
                      onChange={(e) => setFaqBoost(parseFloat(e.target.value) || 1.25)}
                      className="h-8 w-32 rounded-lg border border-[#E5E7EB] bg-white px-2.5 font-mono"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 4. PARSER ENGINE RULES (Per File-Type Group) */}
            {tab === 'parser' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">解析引擎规则</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    为不同文件格式分别指定最合适的解析引擎（均由可插拔 WeKnora DocReader gRPC 统一路由，失败自动回退内置引擎）
                  </p>
                </div>

                <div className="space-y-3">
                  {FILE_TYPE_GROUPS.map((grp) => {
                    const curEngine = parserRules.find((r) => r.group === grp.group)?.engine || grp.options[0].value
                    return (
                      <div
                        key={grp.group}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EAECEF] bg-white p-4"
                      >
                        <div>
                          <div className="text-xs font-semibold text-[#1D2129]">{grp.label}</div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {grp.extensions.map((ext) => (
                              <span
                                key={ext}
                                className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[10px] text-[#4E5969]"
                              >
                                .{ext}
                              </span>
                            ))}
                          </div>
                        </div>
                        <select
                          id={`kbw-parser-${grp.group}`}
                          name={`parser_${grp.group}`}
                          aria-label={`${grp.label}解析引擎`}
                          value={curEngine}
                          onChange={(e) => updateRuleEngine(grp.group, e.target.value)}
                          className="h-9 w-72 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                        >
                          {grp.options.map((opt) => {
                            const avail = engineAvailMap[opt.value]
                            return (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                                {avail === false ? ' [需先配置]' : ''}
                              </option>
                            )
                          })}
                        </select>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* 5. CHUNKING SETTINGS (4 Strategies + Parent-Child + Contextual + Live Debugger!) */}
            {tab === 'chunking' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">分块设置</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    支持智能标题分块、表格/代码块防截断、Small-to-Big 父子分层分块与 Contextual Retrieval 上下文前缀
                  </p>
                </div>

                <div className="space-y-4 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="kbw-chunk-strategy" className="mb-1 block font-medium text-[#1D2129]">分块策略</label>
                      <select
                        id="kbw-chunk-strategy"
                        name="chunk_strategy"
                        value={chunkStrategy}
                        onChange={(e) => setChunkStrategy(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                      >
                        <option value="auto">智能自适应（auto · 推荐）</option>
                        <option value="heading">Markdown 标题层级分块（heading）</option>
                        <option value="heuristic">语义段落与句末标点分块（heuristic）</option>
                        <option value="fixed">固定窗口滑动分块（fixed）</option>
                      </select>
                    </div>
                    <div className="flex items-end gap-4 pb-1">
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          id="kbw-preserve-tables"
                          name="preserve_tables"
                          type="checkbox"
                          className="h-4 w-4 accent-[#0D9468]"
                          checked={preserveTables}
                          onChange={(e) => setPreserveTables(e.target.checked)}
                        />
                        表格/代码块防断
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          id="kbw-context-prefix"
                          name="enable_context_prefix"
                          type="checkbox"
                          className="h-4 w-4 accent-[#0D9468]"
                          checked={enableContextPrefix}
                          onChange={(e) => setEnableContextPrefix(e.target.checked)}
                        />
                        上下文前缀增强
                      </label>
                    </div>
                  </div>

                  {/* Parent-Child Hierarchical Toggle */}
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#EAECEF] bg-white px-4 py-3">
                    <div>
                      <div className="font-semibold text-[#1D2129]">
                        开启父子分层分块（Parent-Child · Small-to-Big）
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#86909C]">
                        用小字块（{childChunkSize} 字）做高精度向量命中，召回后自动还原完整大父块（{parentChunkSize} 字）给大模型阅读
                      </div>
                    </div>
                    <input
                      id="kbw-parent-child"
                      name="enable_parent_child"
                      type="checkbox"
                      className="h-4 w-4 accent-[#0D9468]"
                      checked={enableParentChild}
                      onChange={(e) => setEnableParentChild(e.target.checked)}
                    />
                  </label>

                  {enableParentChild ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="kbw-parent-size" className="mb-1 block font-medium text-[#4E5969]">
                          父块大小：{parentChunkSize} 字符
                        </label>
                        <input
                          id="kbw-parent-size"
                          name="parent_chunk_size"
                          type="range"
                          min={800}
                          max={6000}
                          step={200}
                          value={parentChunkSize}
                          onChange={(e) => setParentChunkSize(Number(e.target.value))}
                          className="w-full accent-[#0D9468]"
                        />
                      </div>
                      <div>
                        <label htmlFor="kbw-child-size" className="mb-1 block font-medium text-[#4E5969]">
                          子块大小（向量索引）：{childChunkSize} 字符
                        </label>
                        <input
                          id="kbw-child-size"
                          name="child_chunk_size"
                          type="range"
                          min={150}
                          max={1000}
                          step={50}
                          value={childChunkSize}
                          onChange={(e) => setChildChunkSize(Number(e.target.value))}
                          className="w-full accent-[#0D9468]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="kbw-chunk-size" className="mb-1 block font-medium text-[#4E5969]">
                          分块大小：{chunkSize} 字符
                        </label>
                        <input
                          id="kbw-chunk-size"
                          name="chunk_size"
                          type="range"
                          min={200}
                          max={3000}
                          step={50}
                          value={chunkSize}
                          onChange={(e) => setChunkSize(Number(e.target.value))}
                          className="w-full accent-[#0D9468]"
                        />
                      </div>
                      <div>
                        <label htmlFor="kbw-chunk-overlap" className="mb-1 block font-medium text-[#4E5969]">
                          相邻重叠：{chunkOverlap} 字符
                        </label>
                        <input
                          id="kbw-chunk-overlap"
                          name="chunk_overlap"
                          type="range"
                          min={0}
                          max={400}
                          step={20}
                          value={chunkOverlap}
                          onChange={(e) => setChunkOverlap(Number(e.target.value))}
                          className="w-full accent-[#0D9468]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Interactive Chunking Debugger */}
                <div className="space-y-2.5 rounded-xl border border-[#EAECEF] bg-white p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <label htmlFor="kbw-preview-sample" className="font-semibold text-[#1D2129]">实时分块效果调试器</label>
                    <button
                      type="button"
                      disabled={previewing}
                      onClick={runChunkPreview}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-[11px] font-medium text-white hover:bg-[#0B7A56]"
                    >
                      <Play className="h-3 w-3" />
                      {previewing ? '预览中...' : '实时试切'}
                    </button>
                  </div>
                  <textarea
                    id="kbw-preview-sample"
                    name="preview_sample"
                    rows={4}
                    value={previewSample}
                    onChange={(e) => setPreviewSample(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E7EB] p-2.5 font-mono text-[11px]"
                  />
                  {previewUnits.length > 0 && (
                    <div className="max-h-48 space-y-2 overflow-y-auto pt-1">
                      {previewUnits.map((u, idx) => (
                        <div
                          key={idx}
                          className={`rounded-lg border p-2.5 text-[11px] ${
                            u.chunk_type === 'parent'
                              ? 'border-[#0D9468]/40 bg-[#F2FBF6]'
                              : u.chunk_type === 'child'
                                ? 'ml-4 border-[#EAECEF] bg-[#FAFAFA]'
                                : 'border-[#EAECEF] bg-[#FAFAFA]'
                          }`}
                        >
                          <div className="mb-1 flex items-center gap-2 text-[10px] text-[#64748B]">
                            <span className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-[#1D2129]">
                              #{idx + 1} · {u.chunk_type || 'text'}
                            </span>
                            {u.heading_path && <span className="truncate">{u.heading_path}</span>}
                            <span className="ml-auto font-mono">{(u.content || '').length} 字</span>
                          </div>
                          {u.context_header && (
                            <div className="mb-1 text-[10px] text-[#0B7A56]">{u.context_header}</div>
                          )}
                          <div className="line-clamp-3 whitespace-pre-wrap text-[#1D2129]">{u.content}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 6. IMAGE PROCESSING (VLM Multimodal Caption + OCR) */}
            {tab === 'image' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">图像处理（多模态 VLM 识图与 OCR）</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    自动提取上传图片及 PDF/Word/PPT 内嵌插图并归档至对象存储，调用视觉 VLM 模型生成语义描述与 OCR 文字一并入库检索
                  </p>
                </div>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#EAECEF] bg-white px-4 py-3.5">
                  <div>
                    <div className="text-xs font-semibold text-[#1D2129]">启用文档插图与独立图片 VLM 多模态解析</div>
                    <div className="mt-0.5 text-[11px] text-[#86909C]">
                      让员工可以直接用文字搜到 PDF 财报图表、系统架构图与截图里的关键信息
                    </div>
                  </div>
                  <input
                    id="kbw-img-enabled"
                    name="img_enabled"
                    type="checkbox"
                    className="h-4 w-4 accent-[#0D9468]"
                    checked={imgEnabled}
                    onChange={(e) => setImgEnabled(e.target.checked)}
                  />
                </label>

                {imgEnabled && (
                  <div className="space-y-4 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs">
                    <div>
                      <label htmlFor="kbw-img-pipeline" className="mb-1 block font-medium text-[#1D2129]">视觉处理管线</label>
                      <select
                        id="kbw-img-pipeline"
                        name="img_pipeline"
                        value={imgPipeline}
                        onChange={(e) => setImgPipeline(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                      >
                        <option value="smart_vlm_ocr">智能双路（VLM 图表语义理解 + 结构化 OCR 提取 · 推荐）</option>
                        <option value="vlm_caption">快速视觉摘要（仅生成图片语义描述）</option>
                        <option value="ocr_only">纯文字提取（逐字 OCR 扫描件/表格）</option>
                      </select>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="kbw-vlm-model" className="mb-1 block font-medium text-[#1D2129]">视觉模型 (VLM)</label>
                        <select
                          id="kbw-vlm-model"
                          name="vlm_model_id"
                          value={vlmModelId}
                          onChange={(e) => setVlmModelId(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                        >
                          <option value="">自动匹配已配置的视觉 VLM 模型</option>
                          {vlmModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.model_id})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="kbw-img-max" className="mb-1 block font-medium text-[#1D2129]">单文档最多解析插图数</label>
                        <input
                          id="kbw-img-max"
                          name="img_max_per_doc"
                          type="number"
                          min={1}
                          max={50}
                          value={imgMaxPerDoc}
                          onChange={(e) => setImgMaxPerDoc(Number(e.target.value) || 12)}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="kbw-img-prompt" className="mb-1 block font-medium text-[#1D2129]">自定义识图提示词（可选）</label>
                      <textarea
                        id="kbw-img-prompt"
                        name="img_custom_prompt"
                        rows={2}
                        value={imgCustomPrompt}
                        onChange={(e) => setImgCustomPrompt(e.target.value)}
                        placeholder="例如：重点提取财务报表中的年份、营收数字和同比增速"
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 7. AUDIO PROCESSING (ASR) */}
            {tab === 'audio' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">音频处理（语音转写 ASR）</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    上传会议录音（.mp3 / .wav / .m4a / .flac）后自动调用 Whisper / SenseVoice 兼容接口转写为 Markdown 并入库检索
                  </p>
                </div>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#EAECEF] bg-white px-4 py-3.5">
                  <div>
                    <div className="text-xs font-semibold text-[#1D2129]">启用音频自动转写入库</div>
                    <div className="mt-0.5 text-[11px] text-[#86909C]">
                      需先在「设置 → 模型管理 → 语音」添加 Whisper / SenseVoice 兼容模型
                    </div>
                  </div>
                  <input
                    id="kbw-audio-enabled"
                    name="audio_enabled"
                    type="checkbox"
                    className="h-4 w-4 accent-[#0D9468]"
                    checked={audioEnabled}
                    onChange={(e) => setAudioEnabled(e.target.checked)}
                  />
                </label>

                {audioEnabled && (
                  <div className="space-y-3.5 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="kbw-asr-model" className="mb-1 block font-medium text-[#1D2129]">语音识别模型 (ASR)</label>
                        <select
                          id="kbw-asr-model"
                          name="asr_model_id"
                          value={asrModelId}
                          onChange={(e) => setAsrModelId(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                        >
                          <option value="">自动使用默认语音模型</option>
                          {audioModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.model_id})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="kbw-audio-lang" className="mb-1 block font-medium text-[#1D2129]">识别语种</label>
                        <select
                          id="kbw-audio-lang"
                          name="audio_lang"
                          value={audioLang}
                          onChange={(e) => setAudioLang(e.target.value)}
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                        >
                          <option value="zh">中文（zh）</option>
                          <option value="en">英文（en）</option>
                          <option value="">自动检测</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="kbw-audio-prompt" className="mb-1 block font-medium text-[#1D2129]">专业热词提示（可选）</label>
                      <input
                        id="kbw-audio-prompt"
                        name="audio_prompt"
                        value={audioPrompt}
                        onChange={(e) => setAudioPrompt(e.target.value)}
                        placeholder="例如：CorpDock、企坞、Eino、RustFS、差旅报销"
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 8. KNOWLEDGE GRAPH (Customizable Entity & Relation Tags + AI Recommend!) */}
            {tab === 'graph' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-[#1D2129]">知识图谱</h3>
                    <p className="mt-0.5 text-xs text-[#86909C]">
                      自定义企业领域实体与关系类型，支持文档上传自动构图及 PG17 2-Hop GraphRAG 跨文档多跳推理
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={recommendingTags}
                    onClick={recommendGraphTags}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#0D9468]/50 bg-[#F2FBF6] px-3 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {recommendingTags ? 'AI 推荐中...' : 'AI 推荐领域标签'}
                  </button>
                </div>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#EAECEF] bg-white px-4 py-3">
                  <div>
                    <div className="text-xs font-semibold text-[#1D2129]">启用知识图谱抽取与 2-Hop GraphRAG</div>
                    <div className="mt-0.5 text-[11px] text-[#86909C]">
                      检索时自动沿实体关系多跳扩展，召回跨文档隐性关联切片
                    </div>
                  </div>
                  <input
                    id="kbw-graph-enabled"
                    name="graph_enabled"
                    type="checkbox"
                    className="h-4 w-4 accent-[#0D9468]"
                    checked={graphEnabled}
                    onChange={(e) => setGraphEnabled(e.target.checked)}
                  />
                </label>

                {graphEnabled && (
                  <div className="space-y-4 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="kbw-graph-mode" className="mb-1 block font-medium text-[#4E5969]">抽取方式</label>
                        <select
                          id="kbw-graph-mode"
                          name="graph_mode"
                          value={graphMode}
                          onChange={(e) => setGraphMode(e.target.value)}
                          className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2"
                        >
                          <option value="llm">LLM 深度实体关系抽取</option>
                          <option value="rule">离线规则抽取（零 Token）</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="kbw-graph-hops" className="mb-1 block font-medium text-[#4E5969]">多跳深度</label>
                        <select
                          id="kbw-graph-hops"
                          name="graph_max_hops"
                          value={graphMaxHops}
                          onChange={(e) => setGraphMaxHops(Number(e.target.value))}
                          className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2"
                        >
                          <option value={1}>1-Hop</option>
                          <option value={2}>2-Hop（推荐）</option>
                        </select>
                      </div>
                      <div className="flex flex-col justify-end gap-1.5 pb-1">
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            id="kbw-graph-auto-extract"
                            name="graph_auto_extract"
                            type="checkbox"
                            className="accent-[#0D9468]"
                            checked={graphAutoExtract}
                            onChange={(e) => setGraphAutoExtract(e.target.checked)}
                          />
                          上传文档自动构图
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5">
                          <input
                            id="kbw-graph-auto-fuse"
                            name="graph_auto_fuse"
                            type="checkbox"
                            className="accent-[#0D9468]"
                            checked={graphAutoFuse}
                            onChange={(e) => setGraphAutoFuse(e.target.checked)}
                          />
                          自动融合进 RRF 检索
                        </label>
                      </div>
                    </div>

                    {/* Entity Type Tags */}
                    <div>
                      <label htmlFor="kbw-new-entity-tag" className="mb-1.5 block font-medium text-[#1D2129]">实体类型标签</label>
                      <div className="flex flex-wrap gap-1.5">
                        {entityTypes.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded-md border border-[#0D9468]/30 bg-white px-2 py-0.5 text-[11px] text-[#1D2129]"
                          >
                            {tag}
                            <button
                              type="button"
                              aria-label={`移除实体类型 ${tag}`}
                              onClick={() => setEntityTypes((prev) => prev.filter((x) => x !== tag))}
                              className="text-[#9CA3AF] hover:text-rose-500"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        <div className="inline-flex items-center gap-1">
                          <input
                            id="kbw-new-entity-tag"
                            name="new_entity_tag"
                            value={newEntityTag}
                            onChange={(e) => setNewEntityTag(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && newEntityTag.trim()) {
                                e.preventDefault()
                                if (!entityTypes.includes(newEntityTag.trim())) {
                                  setEntityTypes([...entityTypes, newEntityTag.trim()])
                                }
                                setNewEntityTag('')
                              }
                            }}
                            placeholder="+ 添加实体类型"
                            className="h-6 w-28 rounded-md border border-dashed border-[#D1D5DB] bg-white px-2 text-[11px]"
                          />
                          <button
                            type="button"
                            aria-label="添加实体类型"
                            onClick={() => {
                              if (newEntityTag.trim() && !entityTypes.includes(newEntityTag.trim())) {
                                setEntityTypes([...entityTypes, newEntityTag.trim()])
                                setNewEntityTag('')
                              }
                            }}
                            className="rounded-md bg-white p-1 text-[#0D9468] hover:bg-[#EEF7F3]"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Relation Type Tags */}
                    <div>
                      <label htmlFor="kbw-new-rel-tag" className="mb-1.5 block font-medium text-[#1D2129]">关系类型标签</label>
                      <div className="flex flex-wrap gap-1.5">
                        {relationTypes.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded-md border border-[#0D9468]/30 bg-white px-2 py-0.5 text-[11px] text-[#1D2129]"
                          >
                            {tag}
                            <button
                              type="button"
                              aria-label={`移除关系类型 ${tag}`}
                              onClick={() => setRelationTypes((prev) => prev.filter((x) => x !== tag))}
                              className="text-[#9CA3AF] hover:text-rose-500"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        <input
                          id="kbw-new-rel-tag"
                          name="new_rel_tag"
                          value={newRelTag}
                          onChange={(e) => setNewRelTag(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newRelTag.trim()) {
                              e.preventDefault()
                              if (!relationTypes.includes(newRelTag.trim())) {
                                setRelationTypes([...relationTypes, newRelTag.trim()])
                              }
                              setNewRelTag('')
                            }
                          }}
                          placeholder="+ 添加关系类型"
                          className="h-6 w-28 rounded-md border border-dashed border-[#D1D5DB] bg-white px-2 text-[11px]"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="kbw-graph-instructions" className="mb-1 block font-medium text-[#1D2129]">自定义抽取指导（可选）</label>
                      <textarea
                        id="kbw-graph-instructions"
                        name="graph_instructions"
                        rows={2}
                        value={graphInstructions}
                        onChange={(e) => setGraphInstructions(e.target.value)}
                        placeholder="例如：重点抽取合同甲方/乙方、付款节点金额、违约金比例及审批负责人"
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white p-2.5 text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 9. ADVANCED SETTINGS (Question Gen + HyDE + Pluggable 3-Mode Rerank + Wiki Boost!) */}
            {tab === 'advanced' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">高级检索与召回增强</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    组合 2026 主流开源 RAG 增强技术——全链路可插拔，哪块效果不满意直接一键切换
                  </p>
                </div>

                <div className="space-y-3 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] p-5 text-xs">
                  {/* Composite Reranker Mode */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="kbw-rerank-mode" className="mb-1 block font-semibold text-[#1D2129]">可插拔 Rerank 精排模式</label>
                      <select
                        id="kbw-rerank-mode"
                        name="rerank_mode"
                        value={rerankMode}
                        onChange={(e) => setRerankMode(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5"
                      >
                        <option value="auto">智能自适应（优先远程 Cross-Encoder → 本地复合兜底）</option>
                        <option value="remote">远程 Cross-Encoder（BGE-Reranker / Qwen3 / Jina）</option>
                        <option value="llm">零外部服务 LLM Listwise 精排（用对话模型重排）</option>
                        <option value="local">零延迟本地复合重排（中文 Bigram + 精确词覆盖）</option>
                        <option value="off">关闭 Rerank（仅用 RRF 融合排序）</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="kbw-wiki-boost" className="mb-1 block font-semibold text-[#1D2129]">
                        Wiki 活文档加权系数：{wikiBoost.toFixed(1)}x
                      </label>
                      <input
                        id="kbw-wiki-boost"
                        name="wiki_boost_factor"
                        type="range"
                        min={1.0}
                        max={2.0}
                        step={0.1}
                        value={wikiBoost}
                        onChange={(e) => setWikiBoost(parseFloat(e.target.value))}
                        className="mt-2 w-full accent-[#0D9468]"
                      />
                    </div>
                  </div>

                  {/* Toggle switches */}
                  {[
                    {
                      key: 'enable_hyde',
                      checked: enableHyDE,
                      onChange: setEnableHyDE,
                      title: 'HyDE 假想文档检索增强',
                      desc: '面对模糊短问句时，先生成一段假想答案再做向量检索，大幅提升概念型问题召回率',
                    },
                    {
                      key: 'enable_parent_resolve',
                      checked: enableParentResolve,
                      onChange: setEnableParentResolve,
                      title: '父子切片自动回溯（Small-to-Big）',
                      desc: '命中细粒度子块/问句块后自动还原完整父章节上下文给智能体推理',
                    },
                    {
                      key: 'enable_query_expansion',
                      checked: enableQueryExpansion,
                      onChange: setEnableQueryExpansion,
                      title: '低召回多词查询扩展',
                      desc: '初筛命中不足时自动拆词并行补搜，避免长中文问句漏召回',
                    },
                    {
                      key: 'enable_neighbor_expand',
                      checked: enableNeighborExpand,
                      onChange: setEnableNeighborExpand,
                      title: '命中片段自动携带 ±1 邻域上下文',
                      desc: '防止跨段落表格或条件条款断章取义',
                    },
                  ].map((sw) => (
                    <label
                      key={sw.key}
                      className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-[#EAECEF] bg-white px-4 py-2.5"
                    >
                      <div>
                        <div className="font-medium text-[#1D2129]">{sw.title}</div>
                        <div className="mt-0.5 text-[11px] text-[#86909C]">{sw.desc}</div>
                      </div>
                      <input
                        id={`kbw-adv-${sw.key}`}
                        name={sw.key}
                        type="checkbox"
                        className="h-4 w-4 accent-[#0D9468]"
                        checked={sw.checked}
                        onChange={(e) => sw.onChange(e.target.checked)}
                      />
                    </label>
                  ))}

                  {/* Synthetic Question Generation */}
                  <div className="rounded-xl border border-[#EAECEF] bg-white p-3.5">
                    <label className="flex cursor-pointer items-center justify-between">
                      <div>
                        <div className="font-semibold text-[#1D2129]">文档入库自动生成模拟提问（Question Generation）</div>
                        <div className="mt-0.5 text-[11px] text-[#86909C]">
                          为每个核心章节自动生成 1~5 个员工口语高频提问并建立独立问句向量索引
                        </div>
                      </div>
                      <input
                        id="kbw-question-gen"
                        name="enable_question_gen"
                        type="checkbox"
                        className="h-4 w-4 accent-[#0D9468]"
                        checked={enableQuestionGen}
                        onChange={(e) => setEnableQuestionGen(e.target.checked)}
                      />
                    </label>
                    {enableQuestionGen && (
                      <div className="mt-3 grid gap-3 border-t border-[#F2F3F5] pt-3 sm:grid-cols-3">
                        <div>
                          <label htmlFor="kbw-question-count" className="mb-1 block text-[11px] text-[#4E5969]">每段生成问题数</label>
                          <input
                            id="kbw-question-count"
                            name="question_count"
                            type="number"
                            min={1}
                            max={10}
                            value={questionCount}
                            onChange={(e) => setQuestionCount(Number(e.target.value) || 3)}
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 font-mono"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label htmlFor="kbw-question-instr" className="mb-1 block text-[11px] text-[#4E5969]">面向受众/生成提示（可选）</label>
                          <input
                            id="kbw-question-instr"
                            name="question_instructions"
                            value={questionInstr}
                            onChange={(e) => setQuestionInstr(e.target.value)}
                            placeholder="例如：面向销售与财务同事，侧重报销上限与审批人"
                            className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 10. STORAGE ENGINE */}
            {tab === 'storage' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[#1D2129]">存储引擎</h3>
                  <p className="mt-0.5 text-xs text-[#86909C]">
                    该知识库上传的原始文档与解析提取的内嵌图片将自动归档至平台激活的 S3 兼容对象存储
                  </p>
                </div>
                <div className="rounded-xl border border-[#0D9468]/40 bg-[#F2FBF6] p-4 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-[#1D2129]">
                    <HardDrive className="h-4 w-4 text-[#0D9468]" />
                    当前激活存储：{storageDriver}
                  </div>
                  <div className="mt-2 space-y-1 font-mono text-[11px] text-[#4E5969]">
                    <div>原文件归档路径：kb-docs/{initialKB?.id || '<kb-id>'}/</div>
                    <div>文档插图归档路径：kb-images/&lt;batch-id&gt;/</div>
                  </div>
                  <p className="mt-2 text-[11px] text-[#64748B]">
                    如需切换至阿里云 OSS / 腾讯云 COS / AWS S3 或执行全量数据迁移，请前往「设置 → 存储引擎」。
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Sticky Footer Actions Matching Screenshot 3! */}
          <div className="flex items-center justify-end gap-2.5 border-t border-[#EAECEF] bg-white px-7 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#4E5969] hover:bg-[#F7F8FA]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSubmit}
              className="h-9 rounded-lg bg-[#0D9468] px-5 text-xs font-medium text-white transition hover:bg-[#0B7A56] disabled:opacity-50"
            >
              {saving ? '保存中...' : mode === 'create' ? '创建知识库' : '保存设置'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
