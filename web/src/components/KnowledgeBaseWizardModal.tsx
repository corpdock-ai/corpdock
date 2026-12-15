import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Divider,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Select,
  Slider,
  Space,
  Steps,
  Switch,
  Tag,
} from 'antd'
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
} from 'lucide-react'
import { DepartmentItem, KBItem, ModelItem, ParserCatalogItem, apiJSON } from '../lib/api'
import { BrandIcon, OrgPickerField, SearchableSelect, detectModelBrand } from './ui'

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

const WIZARD_STAGE_MAP: Record<WizardTab, number> = {
  basic: 0,
  models: 1,
  vector: 1,
  parser: 2,
  chunking: 2,
  image: 3,
  audio: 3,
  graph: 3,
  advanced: 3,
  storage: 3,
}

const STAGE_FIRST_TAB: WizardTab[] = ['basic', 'models', 'parser', 'graph']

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
  const [imgMaxPerDoc, setImgMaxPerDoc] = useState(18)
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
      setImgMaxPerDoc(ic.max_images_per_doc || 18)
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
    <Modal
      open={open}
      onCancel={onClose}
      destroyOnHidden
      width={1020}
      footer={null}
      styles={{ body: { padding: 0 } }}
    >
      <div className="flex h-[82vh] max-h-[760px] overflow-hidden rounded-lg bg-white">
        {/* Left Navigation Rail */}
        <aside className="flex w-[204px] shrink-0 flex-col border-r border-[#EAECEF] bg-[#F8F9FB]">
          <div className="border-b border-[#EAECEF] px-5 py-4 text-[15px] font-semibold text-[#1F2329]">
            {mode === 'create' ? '新建知识库' : '知识库设置'}
          </div>
          <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
            {NAV_GROUPS.map((grp) => (
              <div key={grp.title}>
                <div className="mb-1 px-2.5 text-[11px] font-medium text-[#8F959E]">{grp.title}</div>
                <div className="space-y-0.5">
                  {grp.items.map((item) => {
                    const Icon = item.icon
                    const active = tab === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTab(item.id)}
                        className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                          active
                            ? 'bg-[#EEF7F3] font-semibold text-[#0B7A56]'
                            : 'text-[#4E5969] hover:bg-black/[0.04] hover:text-[#1F2329]'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#0D9468]' : 'text-[#8F959E]'}`} />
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
          {mode === 'create' && (
            <div className="border-b border-[#EAECEF] px-7 py-3 pr-12">
              <Steps
                size="small"
                current={WIZARD_STAGE_MAP[tab]}
                onChange={(idx) => setTab(STAGE_FIRST_TAB[idx] || 'basic')}
                items={[
                  { title: '基本信息' },
                  { title: '模型与检索' },
                  { title: '解析与分块' },
                  { title: '多模态与图谱' },
                ]}
              />
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
            {errMsg && <Alert type="error" showIcon title={errMsg} className="mb-4" closable onClose={() => setErrMsg('')} />}

            {/* 1. BASIC INFO */}
            {tab === 'basic' && (
              <div className="space-y-5 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">基本信息</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">设置知识库的名称、类型、索引策略与部门可见范围</p>
                </div>

                <div>
                  <div className="mb-2 font-semibold text-[#1F2329]">
                    知识库类型 <span className="text-rose-500">*</span>
                  </div>
                  <Segmented
                    value={kbType}
                    onChange={(val) => setKbType(val as 'document' | 'faq')}
                    options={[
                      { value: 'document', label: '文档知识库' },
                      { value: 'faq', label: '问答知识库 (FAQ)' },
                    ]}
                  />
                  <p className="mt-1.5 mb-0 text-[11px] text-[#8F959E]">
                    问答 (FAQ) 类型适合高频标准问答并享反例隔离与优先加权；文档类型支持全格式解析、父子分块与团队文档。
                  </p>
                </div>

                <div>
                  <div className="mb-1 font-semibold text-[#1F2329]">
                    索引策略 <span className="text-rose-500">*</span>
                  </div>
                  <p className="mt-0 mb-2.5 text-[11px] text-[#8F959E]">
                    配置文档上传后的处理管道，可以独立开启或关闭每种索引方式
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setIndexRAG((v) => !v)}
                      className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-left transition ${
                        indexRAG ? 'border-[#0D9468] bg-[#F2FBF6]' : 'border-[#EAECEF] bg-white hover:border-[#D0D5DD]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          indexRAG ? 'border-[#0D9468] bg-[#0D9468] text-white' : 'border-[#D0D5DD] bg-white'
                        }`}
                      >
                        {indexRAG && <Check className="h-3 w-3" />}
                      </span>
                      <div>
                        <div className="text-xs font-semibold text-[#1F2329]">RAG 检索</div>
                        <div className="mt-0.5 text-[11px] text-[#646A73]">
                          对文档进行分块、向量化和关键词索引，支持混合检索
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIndexWiki((v) => !v)}
                      className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-left transition ${
                        indexWiki ? 'border-[#0D9468] bg-[#F2FBF6]' : 'border-[#EAECEF] bg-white hover:border-[#D0D5DD]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          indexWiki ? 'border-[#0D9468] bg-[#0D9468] text-white' : 'border-[#D0D5DD] bg-white'
                        }`}
                      >
                        {indexWiki && <Check className="h-3 w-3" />}
                      </span>
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1F2329]">
                          <span>Wiki 知识库</span>
                          <Tag color="success" variant="filled" className="m-0 text-[10px]">
                            NEW
                          </Tag>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#646A73]">
                          自动创建互相关联的团队文档空间，构建结构化知识体系
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="kbw-name" className="mb-1.5 block font-semibold text-[#1F2329]">
                    知识库名称 <span className="text-rose-500">*</span>
                  </label>
                  <Input
                    id="kbw-name"
                    name="kb_name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="请输入知识库名称"
                  />
                </div>

                <div>
                  <label htmlFor="kbw-desc" className="mb-1.5 block font-semibold text-[#1F2329]">
                    知识库描述
                  </label>
                  <Input.TextArea
                    id="kbw-desc"
                    name="kb_desc"
                    value={desc}
                    maxLength={200}
                    showCount
                    rows={3}
                    onChange={(e) => setDesc(e.target.value)}
                    placeholder="请输入知识库描述（可选）"
                  />
                </div>

                <div>
                  <div className="mb-1.5 font-semibold text-[#1F2329]">企业部门权限范围（SQL 硬隔离）</div>
                  <OrgPickerField
                    mode="departments"
                    departments={departments}
                    selectedDepartmentIds={allowedDepts}
                    onChange={(sel) =>
                      setAllowedDepts(sel.departmentIds.length > 0 ? sel.departmentIds : ['dept-root'])
                    }
                    modalTitle="选择知识库可见部门"
                    modalSubtitle="支持按部门搜索与多选，底层自动做 SQL 级部门隔离"
                  />
                </div>
              </div>
            )}

            {/* 2. MODEL CONFIG */}
            {tab === 'models' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">模型配置</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    为当前知识库绑定专用 Embedding、总结/图谱 LLM 与 ReRank 模型（留空则自动复用系统默认模型）
                  </p>
                </div>

                <div className="space-y-4 rounded-lg bg-[#F8F9FB] p-5">
                  <div>
                    <label htmlFor="kbw-emb-model" className="mb-1.5 block font-medium text-[#1F2329]">
                      Embedding 向量模型
                    </label>
                    <SearchableSelect
                      id="kbw-emb-model"
                      ariaLabel="选择 Embedding 向量模型"
                      allowClear
                      clearLabel="自动使用系统默认向量模型"
                      placeholder="自动使用系统默认向量模型"
                      searchPlaceholder="搜索向量模型..."
                      value={embeddingModelId}
                      onChange={(val) => setEmbeddingModelId(val)}
                      options={embModels.map((m) => ({
                        value: m.id,
                        label: m.name,
                        sublabel: m.model_id,
                        badge: `${m.dimensions || 1024}d`,
                        icon: <BrandIcon brand={detectModelBrand(m.name, m.model_id, m.base_url)} size={14} />,
                      }))}
                    />
                  </div>

                  <div>
                    <label htmlFor="kbw-llm-model" className="mb-1.5 block font-medium text-[#1F2329]">
                      对话 / 摘要 / 知识图谱 / HyDE 模型
                    </label>
                    <Select
                      id="kbw-llm-model"
                      value={llmModelId}
                      onChange={(val) => setLlmModelId(val)}
                      className="w-full"
                      options={[
                        { value: '', label: '自动使用系统默认对话模型' },
                        ...chatModels.map((m) => ({ value: m.id, label: `${m.name} (${m.model_id})` })),
                      ]}
                    />
                  </div>

                  <div>
                    <label htmlFor="kbw-rerank-model" className="mb-1.5 block font-medium text-[#1F2329]">
                      ReRank 重排模型
                    </label>
                    <Select
                      id="kbw-rerank-model"
                      value={rerankModelId}
                      onChange={(val) => setRerankModelId(val)}
                      className="w-full"
                      options={[
                        { value: '', label: '自动匹配（优先已配置 ReRank API → 本地复合重排）' },
                        ...rerankModels.map((m) => ({ value: m.id, label: `${m.name} (${m.model_id})` })),
                      ]}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 3. VECTOR STORE & RETRIEVAL */}
            {tab === 'vector' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">向量存储与召回参数</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    由内置 PostgreSQL 17（语义向量 + 中文关键词混合 + 多跳关联推理）提供部门权限硬隔离检索
                  </p>
                </div>

                <Alert
                  type="success"
                  showIcon
                  icon={<Database className="h-4 w-4" />}
                  title="PostgreSQL 17 · 语义向量 + 中文混合检索（默认引擎）"
                  description="单机低内存稳定运行，支持余弦相似度、中文三元组字面匹配、RRF 融合与 MMR 多样性去重"
                />

                <div className="grid gap-4 rounded-lg bg-[#F8F9FB] p-5 sm:grid-cols-2">
                  <div>
                    <label htmlFor="kbw-retrieval-mode" className="mb-1.5 block font-medium text-[#1F2329]">
                      默认检索模式
                    </label>
                    <Select
                      id="kbw-retrieval-mode"
                      value={retrievalMode}
                      onChange={(val) => setRetrievalMode(val)}
                      className="w-full"
                      options={[
                        { value: 'hybrid', label: '混合检索（语义向量 + 中文关键词 · 推荐）' },
                        { value: 'vector', label: '纯语义向量检索' },
                        { value: 'keyword', label: '纯中文关键词检索' },
                      ]}
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between font-medium text-[#1F2329]">
                      <span>最低相关性阈值（支持自动降级）</span>
                      <span className="font-mono text-[#0D9468]">{simThreshold.toFixed(2)}</span>
                    </div>
                    <Slider min={0.05} max={0.8} step={0.01} value={simThreshold} onChange={setSimThreshold} />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between font-medium text-[#1F2329]">
                      <span>向量权重 / 关键词权重</span>
                      <span className="font-mono text-[#0D9468]">
                        {vectorWeight.toFixed(2)} / {keywordWeight.toFixed(2)}
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={1}
                      step={0.05}
                      value={vectorWeight}
                      onChange={(v) => {
                        setVectorWeight(v)
                        setKeywordWeight(Number((1 - v).toFixed(2)))
                      }}
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between font-medium text-[#1F2329]">
                      <Space size={6}>
                        <Switch size="small" checked={mmrEnabled} onChange={setMmrEnabled} />
                        <span>MMR 多样性去重 λ</span>
                      </Space>
                      <span className="font-mono text-[#0D9468]">{mmrLambda.toFixed(2)}</span>
                    </div>
                    <Slider
                      min={0.3}
                      max={1.0}
                      step={0.05}
                      disabled={!mmrEnabled}
                      value={mmrLambda}
                      onChange={setMmrLambda}
                    />
                  </div>
                  <div>
                    <label htmlFor="kbw-faq-boost" className="mb-1.5 block font-medium text-[#1F2329]">
                      FAQ 精准优先加权系数
                    </label>
                    <InputNumber
                      id="kbw-faq-boost"
                      step={0.05}
                      min={1}
                      max={2}
                      value={faqBoost}
                      onChange={(val) => setFaqBoost(Number(val) || 1.25)}
                      className="w-36 font-mono"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 4. PARSER ENGINE RULES */}
            {tab === 'parser' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">解析引擎规则</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    为不同文件格式分别指定最合适的解析引擎（支持按文件类型自动选择最佳解析方式，失败自动回退）
                  </p>
                </div>

                <div className="divide-y divide-[#EAECEF] rounded-lg border border-[#EAECEF] bg-white">
                  {FILE_TYPE_GROUPS.map((grp) => {
                    const curEngine = parserRules.find((r) => r.group === grp.group)?.engine || grp.options[0].value
                    return (
                      <div key={grp.group} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                        <div>
                          <div className="font-semibold text-[#1F2329]">{grp.label}</div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {grp.extensions.map((ext) => (
                              <Tag key={ext} variant="filled" className="m-0 font-mono text-[10px]">
                                .{ext}
                              </Tag>
                            ))}
                          </div>
                        </div>
                        <Select
                          id={`kbw-parser-${grp.group}`}
                          value={curEngine}
                          onChange={(val) => updateRuleEngine(grp.group, val)}
                          className="w-72"
                          options={grp.options.map((opt) => ({
                            value: opt.value,
                            label: `${opt.label}${engineAvailMap[opt.value] === false ? ' [需先配置]' : ''}`,
                          }))}
                        />
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* 5. CHUNKING SETTINGS */}
            {tab === 'chunking' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">分块设置</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    支持智能标题分块、表格/代码块防截断、Small-to-Big 父子分层分块与 Contextual Retrieval 上下文前缀
                  </p>
                </div>

                <div className="space-y-4 rounded-lg bg-[#F8F9FB] p-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="kbw-chunk-strategy" className="mb-1.5 block font-medium text-[#1F2329]">
                        分块策略
                      </label>
                      <Select
                        id="kbw-chunk-strategy"
                        value={chunkStrategy}
                        onChange={setChunkStrategy}
                        className="w-full"
                        options={[
                          { value: 'auto', label: '智能自适应（auto · 推荐）' },
                          { value: 'heading', label: 'Markdown 标题层级分块（heading）' },
                          { value: 'heuristic', label: '语义段落与句末标点分块（heuristic）' },
                          { value: 'fixed', label: '固定窗口滑动分块（fixed）' },
                        ]}
                      />
                    </div>
                    <div className="flex items-end gap-5 pb-1">
                      <Checkbox checked={preserveTables} onChange={(e) => setPreserveTables(e.target.checked)}>
                        表格/代码块防断
                      </Checkbox>
                      <Checkbox checked={enableContextPrefix} onChange={(e) => setEnableContextPrefix(e.target.checked)}>
                        上下文前缀增强
                      </Checkbox>
                    </div>
                  </div>

                  <Divider className="my-2" />

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-semibold text-[#1F2329]">
                        开启父子分层分块（Parent-Child · Small-to-Big）
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#646A73]">
                        用小字块（{childChunkSize} 字）做高精度向量命中，召回后自动还原完整大父块（{parentChunkSize} 字）给大模型阅读
                      </div>
                    </div>
                    <Switch checked={enableParentChild} onChange={setEnableParentChild} />
                  </div>

                  {enableParentChild ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex justify-between font-medium text-[#1F2329]">
                          <span>父块大小</span>
                          <span className="font-mono text-[#0D9468]">{parentChunkSize} 字符</span>
                        </div>
                        <Slider min={800} max={6000} step={200} value={parentChunkSize} onChange={setParentChunkSize} />
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between font-medium text-[#1F2329]">
                          <span>子块大小（向量索引）</span>
                          <span className="font-mono text-[#0D9468]">{childChunkSize} 字符</span>
                        </div>
                        <Slider min={150} max={1000} step={50} value={childChunkSize} onChange={setChildChunkSize} />
                      </div>
                    </div>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex justify-between font-medium text-[#1F2329]">
                          <span>分块大小</span>
                          <span className="font-mono text-[#0D9468]">{chunkSize} 字符</span>
                        </div>
                        <Slider min={200} max={3000} step={50} value={chunkSize} onChange={setChunkSize} />
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between font-medium text-[#1F2329]">
                          <span>相邻重叠</span>
                          <span className="font-mono text-[#0D9468]">{chunkOverlap} 字符</span>
                        </div>
                        <Slider min={0} max={400} step={20} value={chunkOverlap} onChange={setChunkOverlap} />
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Interactive Chunking Debugger */}
                <div className="space-y-2.5 rounded-lg border border-[#EAECEF] bg-white p-4">
                  <div className="flex items-center justify-between">
                    <label htmlFor="kbw-preview-sample" className="font-semibold text-[#1F2329]">
                      实时分块效果调试器
                    </label>
                    <Button
                      size="small"
                      type="primary"
                      loading={previewing}
                      icon={<Play className="h-3 w-3" />}
                      onClick={runChunkPreview}
                    >
                      {previewing ? '预览中...' : '实时试切'}
                    </Button>
                  </div>
                  <Input.TextArea
                    id="kbw-preview-sample"
                    name="preview_sample"
                    rows={4}
                    value={previewSample}
                    onChange={(e) => setPreviewSample(e.target.value)}
                    className="font-mono text-[11px]"
                  />
                  {previewUnits.length > 0 && (
                    <div className="max-h-48 space-y-2 overflow-y-auto pt-1">
                      {previewUnits.map((u, idx) => (
                        <div
                          key={idx}
                          className={`rounded-md border p-2.5 text-[11px] ${
                            u.chunk_type === 'parent'
                              ? 'border-[#C5E6D8] bg-[#F2FBF6]'
                              : u.chunk_type === 'child'
                                ? 'ml-4 border-[#EAECEF] bg-[#F8F9FB]'
                                : 'border-[#EAECEF] bg-[#F8F9FB]'
                          }`}
                        >
                          <div className="mb-1 flex items-center gap-2 text-[10.5px] text-[#646A73]">
                            <Tag variant="filled" className="m-0 font-mono text-[10px]">
                              #{idx + 1} · {u.chunk_type || 'text'}
                            </Tag>
                            {u.heading_path && <span className="truncate">{u.heading_path}</span>}
                            <span className="ml-auto font-mono">{(u.content || '').length} 字</span>
                          </div>
                          {u.context_header && <div className="mb-1 text-[10.5px] text-[#0B7A56]">{u.context_header}</div>}
                          <div className="line-clamp-3 whitespace-pre-wrap text-[#1F2329]">{u.content}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 6. IMAGE PROCESSING */}
            {tab === 'image' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">图像处理（多模态 VLM 识图与 OCR）</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    自动提取上传图片及 PDF/Word/PPT 内嵌插图并归档至对象存储，调用视觉 VLM 模型生成语义描述与 OCR 文字一并入库检索
                  </p>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-[#EAECEF] bg-white px-4 py-3">
                  <div>
                    <div className="font-semibold text-[#1F2329]">启用文档插图与独立图片 VLM 多模态解析</div>
                    <div className="mt-0.5 text-[11px] text-[#646A73]">
                      让员工可以直接用文字搜到 PDF 财报图表、系统架构图与截图里的关键信息
                    </div>
                  </div>
                  <Switch checked={imgEnabled} onChange={setImgEnabled} />
                </div>

                {imgEnabled && (
                  <div className="space-y-4 rounded-lg bg-[#F8F9FB] p-5">
                    <div>
                      <label htmlFor="kbw-img-pipeline" className="mb-1.5 block font-medium text-[#1F2329]">
                        视觉处理管线
                      </label>
                      <Select
                        id="kbw-img-pipeline"
                        value={imgPipeline}
                        onChange={setImgPipeline}
                        className="w-full"
                        options={[
                          { value: 'smart_vlm_ocr', label: '智能双路（VLM 图表语义理解 + 结构化 OCR 提取 · 推荐）' },
                          { value: 'vlm_caption', label: '快速视觉摘要（仅生成图片语义描述）' },
                          { value: 'ocr_only', label: '纯文字提取（逐字 OCR 扫描件/表格）' },
                        ]}
                      />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="kbw-vlm-model" className="mb-1.5 block font-medium text-[#1F2329]">
                          视觉模型 (VLM)
                        </label>
                        <Select
                          id="kbw-vlm-model"
                          value={vlmModelId}
                          onChange={setVlmModelId}
                          className="w-full"
                          options={[
                            { value: '', label: '自动匹配已配置的视觉 VLM 模型' },
                            ...vlmModels.map((m) => ({ value: m.id, label: `${m.name} (${m.model_id})` })),
                          ]}
                        />
                      </div>
                      <div>
                        <label htmlFor="kbw-img-max" className="mb-1.5 block font-medium text-[#1F2329]">
                          单文档最多解析插图数
                        </label>
                        <InputNumber
                          id="kbw-img-max"
                          min={1}
                          max={50}
                          value={imgMaxPerDoc}
                          onChange={(val) => setImgMaxPerDoc(Number(val) || 12)}
                          className="w-full font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="kbw-img-prompt" className="mb-1.5 block font-medium text-[#1F2329]">
                        自定义识图提示词（可选）
                      </label>
                      <Input.TextArea
                        id="kbw-img-prompt"
                        name="img_custom_prompt"
                        rows={2}
                        value={imgCustomPrompt}
                        onChange={(e) => setImgCustomPrompt(e.target.value)}
                        placeholder="例如：重点提取财务报表中的年份、营收数字和同比增速"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 7. AUDIO PROCESSING */}
            {tab === 'audio' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">音频处理（语音转写 ASR）</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    上传会议录音（.mp3 / .wav / .m4a / .flac）后自动调用 Whisper / SenseVoice 兼容接口转写为 Markdown 并入库检索
                  </p>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-[#EAECEF] bg-white px-4 py-3">
                  <div>
                    <div className="font-semibold text-[#1F2329]">启用音频自动转写入库</div>
                    <div className="mt-0.5 text-[11px] text-[#646A73]">
                      需先在「设置 → 模型管理 → 语音」添加 Whisper / SenseVoice 兼容模型
                    </div>
                  </div>
                  <Switch checked={audioEnabled} onChange={setAudioEnabled} />
                </div>

                {audioEnabled && (
                  <div className="space-y-3.5 rounded-lg bg-[#F8F9FB] p-5">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="kbw-asr-model" className="mb-1.5 block font-medium text-[#1F2329]">
                          语音识别模型 (ASR)
                        </label>
                        <Select
                          id="kbw-asr-model"
                          value={asrModelId}
                          onChange={setAsrModelId}
                          className="w-full"
                          options={[
                            { value: '', label: '自动使用默认语音模型' },
                            ...audioModels.map((m) => ({ value: m.id, label: `${m.name} (${m.model_id})` })),
                          ]}
                        />
                      </div>
                      <div>
                        <label htmlFor="kbw-audio-lang" className="mb-1.5 block font-medium text-[#1F2329]">
                          识别语种
                        </label>
                        <Select
                          id="kbw-audio-lang"
                          value={audioLang}
                          onChange={setAudioLang}
                          className="w-full"
                          options={[
                            { value: 'zh', label: '中文（zh）' },
                            { value: 'en', label: '英文（en）' },
                            { value: '', label: '自动检测' },
                          ]}
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="kbw-audio-prompt" className="mb-1.5 block font-medium text-[#1F2329]">
                        专业热词提示（可选）
                      </label>
                      <Input
                        id="kbw-audio-prompt"
                        name="audio_prompt"
                        value={audioPrompt}
                        onChange={(e) => setAudioPrompt(e.target.value)}
                        placeholder="例如：CorpDock、企坞、Eino、RustFS、差旅报销"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 8. KNOWLEDGE GRAPH */}
            {tab === 'graph' && (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="m-0 text-base font-semibold text-[#1F2329]">知识图谱</h3>
                    <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                      自定义企业领域实体与关系类型，支持文档上传自动构图及 PG17 多跳关联推理跨文档多跳推理
                    </p>
                  </div>
                  <Button
                    size="small"
                    loading={recommendingTags}
                    icon={<Sparkles className="h-3.5 w-3.5" />}
                    onClick={recommendGraphTags}
                  >
                    {recommendingTags ? 'AI 推荐中...' : 'AI 推荐领域标签'}
                  </Button>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-[#EAECEF] bg-white px-4 py-3">
                  <div>
                    <div className="font-semibold text-[#1F2329]">启用知识图谱抽取与多跳关联推理</div>
                    <div className="mt-0.5 text-[11px] text-[#646A73]">
                      检索时自动沿实体关系多跳扩展，召回跨文档隐性关联切片
                    </div>
                  </div>
                  <Switch checked={graphEnabled} onChange={setGraphEnabled} />
                </div>

                {graphEnabled && (
                  <div className="space-y-4 rounded-lg bg-[#F8F9FB] p-5">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="kbw-graph-mode" className="mb-1.5 block font-medium text-[#1F2329]">
                          抽取方式
                        </label>
                        <Select
                          id="kbw-graph-mode"
                          value={graphMode}
                          onChange={setGraphMode}
                          className="w-full"
                          options={[
                            { value: 'llm', label: 'LLM 深度实体关系抽取' },
                            { value: 'rule', label: '离线规则抽取（零 Token）' },
                          ]}
                        />
                      </div>
                      <div>
                        <label htmlFor="kbw-graph-hops" className="mb-1.5 block font-medium text-[#1F2329]">
                          多跳深度
                        </label>
                        <Select
                          id="kbw-graph-hops"
                          value={graphMaxHops}
                          onChange={(val) => setGraphMaxHops(Number(val))}
                          className="w-full"
                          options={[
                            { value: 1, label: '1-Hop' },
                            { value: 2, label: '2-Hop（推荐）' },
                          ]}
                        />
                      </div>
                      <div className="flex flex-col justify-end gap-1.5 pb-0.5">
                        <Checkbox checked={graphAutoExtract} onChange={(e) => setGraphAutoExtract(e.target.checked)}>
                          上传文档自动构图
                        </Checkbox>
                        <Checkbox checked={graphAutoFuse} onChange={(e) => setGraphAutoFuse(e.target.checked)}>
                          自动融合进 RRF 检索
                        </Checkbox>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="kbw-new-entity-tag" className="mb-1.5 block font-medium text-[#1F2329]">
                        实体类型标签
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {entityTypes.map((tag) => (
                          <Tag
                            key={tag}
                            closable
                            onClose={() => setEntityTypes((prev) => prev.filter((x) => x !== tag))}
                            className="m-0 bg-white"
                          >
                            {tag}
                          </Tag>
                        ))}
                        <Space.Compact size="small">
                          <Input
                            id="kbw-new-entity-tag"
                            name="new_entity_tag"
                            value={newEntityTag}
                            onChange={(e) => setNewEntityTag(e.target.value)}
                            onPressEnter={() => {
                              if (newEntityTag.trim() && !entityTypes.includes(newEntityTag.trim())) {
                                setEntityTypes([...entityTypes, newEntityTag.trim()])
                                setNewEntityTag('')
                              }
                            }}
                            placeholder="添加实体类型"
                            className="w-28"
                          />
                          <Button
                            aria-label="添加实体类型"
                            icon={<Plus className="h-3 w-3" />}
                            onClick={() => {
                              if (newEntityTag.trim() && !entityTypes.includes(newEntityTag.trim())) {
                                setEntityTypes([...entityTypes, newEntityTag.trim()])
                                setNewEntityTag('')
                              }
                            }}
                          />
                        </Space.Compact>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="kbw-new-rel-tag" className="mb-1.5 block font-medium text-[#1F2329]">
                        关系类型标签
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {relationTypes.map((tag) => (
                          <Tag
                            key={tag}
                            closable
                            onClose={() => setRelationTypes((prev) => prev.filter((x) => x !== tag))}
                            className="m-0 bg-white"
                          >
                            {tag}
                          </Tag>
                        ))}
                        <Space.Compact size="small">
                          <Input
                            id="kbw-new-rel-tag"
                            name="new_rel_tag"
                            value={newRelTag}
                            onChange={(e) => setNewRelTag(e.target.value)}
                            onPressEnter={() => {
                              if (newRelTag.trim() && !relationTypes.includes(newRelTag.trim())) {
                                setRelationTypes([...relationTypes, newRelTag.trim()])
                                setNewRelTag('')
                              }
                            }}
                            placeholder="添加关系类型"
                            className="w-28"
                          />
                          <Button
                            aria-label="添加关系类型"
                            icon={<Plus className="h-3 w-3" />}
                            onClick={() => {
                              if (newRelTag.trim() && !relationTypes.includes(newRelTag.trim())) {
                                setRelationTypes([...relationTypes, newRelTag.trim()])
                                setNewRelTag('')
                              }
                            }}
                          />
                        </Space.Compact>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="kbw-graph-instructions" className="mb-1.5 block font-medium text-[#1F2329]">
                        自定义抽取指导（可选）
                      </label>
                      <Input.TextArea
                        id="kbw-graph-instructions"
                        name="graph_instructions"
                        rows={2}
                        value={graphInstructions}
                        onChange={(e) => setGraphInstructions(e.target.value)}
                        placeholder="例如：重点抽取合同甲方/乙方、付款节点金额、违约金比例及审批负责人"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 9. ADVANCED SETTINGS */}
            {tab === 'advanced' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">高级检索与召回增强</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    组合主流开源 RAG 增强技术——全链路可插拔，按需开关
                  </p>
                </div>

                <div className="space-y-4 rounded-lg bg-[#F8F9FB] p-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="kbw-rerank-mode" className="mb-1.5 block font-semibold text-[#1F2329]">
                        可插拔 Rerank 精排模式
                      </label>
                      <Select
                        id="kbw-rerank-mode"
                        value={rerankMode}
                        onChange={setRerankMode}
                        className="w-full"
                        options={[
                          { value: 'auto', label: '智能自适应（优先远程 Cross-Encoder → 本地兜底）' },
                          { value: 'remote', label: '远程 Cross-Encoder（BGE-Reranker / Qwen3 / Jina）' },
                          { value: 'llm', label: '零外部服务 LLM Listwise 精排' },
                          { value: 'local', label: '零延迟本地复合重排（中文 Bigram + 精确词覆盖）' },
                          { value: 'off', label: '关闭 Rerank（仅用 RRF 融合排序）' },
                        ]}
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between font-semibold text-[#1F2329]">
                        <span>Wiki 活文档加权系数</span>
                        <span className="font-mono text-[#0D9468]">{wikiBoost.toFixed(1)}x</span>
                      </div>
                      <Slider min={1.0} max={2.0} step={0.1} value={wikiBoost} onChange={setWikiBoost} />
                    </div>
                  </div>

                  <div className="divide-y divide-[#EAECEF] rounded-lg border border-[#EAECEF] bg-white">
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
                      <div key={sw.key} className="flex items-center justify-between gap-4 px-4 py-3">
                        <div>
                          <div className="font-medium text-[#1F2329]">{sw.title}</div>
                          <div className="mt-0.5 text-[11px] text-[#646A73]">{sw.desc}</div>
                        </div>
                        <Switch checked={sw.checked} onChange={sw.onChange} />
                      </div>
                    ))}

                    <div className="px-4 py-3">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <div className="font-medium text-[#1F2329]">文档入库自动生成模拟提问（Question Generation）</div>
                          <div className="mt-0.5 text-[11px] text-[#646A73]">
                            为每个核心章节自动生成 1~5 个员工口语高频提问并建立独立问句向量索引
                          </div>
                        </div>
                        <Switch checked={enableQuestionGen} onChange={setEnableQuestionGen} />
                      </div>
                      {enableQuestionGen && (
                        <div className="mt-3 grid gap-3 border-t border-[#F0F1F3] pt-3 sm:grid-cols-3">
                          <div>
                            <label htmlFor="kbw-question-count" className="mb-1 block text-[11px] text-[#646A73]">
                              每段生成问题数
                            </label>
                            <InputNumber
                              id="kbw-question-count"
                              min={1}
                              max={10}
                              value={questionCount}
                              onChange={(val) => setQuestionCount(Number(val) || 3)}
                              className="w-full font-mono"
                              size="small"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label htmlFor="kbw-question-instr" className="mb-1 block text-[11px] text-[#646A73]">
                              面向受众/生成提示（可选）
                            </label>
                            <Input
                              id="kbw-question-instr"
                              size="small"
                              name="question_instructions"
                              value={questionInstr}
                              onChange={(e) => setQuestionInstr(e.target.value)}
                              placeholder="例如：面向销售与财务同事，侧重报销上限与审批人"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 10. STORAGE ENGINE */}
            {tab === 'storage' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="m-0 text-base font-semibold text-[#1F2329]">存储引擎</h3>
                  <p className="mt-0.5 mb-0 text-xs text-[#646A73]">
                    该知识库上传的原始文档与解析提取的内嵌图片将自动归档至平台激活的 S3 兼容对象存储
                  </p>
                </div>
                <Alert
                  type="success"
                  showIcon
                  icon={<HardDrive className="h-4 w-4" />}
                  title={`当前激活存储：${storageDriver}`}
                  description={
                    <div className="mt-1 space-y-1 text-[11px]">
                      <div className="font-mono text-[#4E5969]">
                        原文件归档路径：kb-docs/{initialKB?.id || '<kb-id>'}/
                      </div>
                      <div className="font-mono text-[#4E5969]">
                        文档插图归档路径：kb-images/&lt;batch-id&gt;/
                      </div>
                      <div className="pt-1 text-[#646A73]">
                        如需切换至阿里云 OSS / 腾讯云 COS / AWS S3 或执行全量数据迁移，请前往「设置 → 存储引擎」。
                      </div>
                    </div>
                  }
                />
              </div>
            )}
          </div>

          {/* Sticky Footer Actions */}
          <div className="flex items-center justify-end gap-2 border-t border-[#EAECEF] bg-white px-7 py-3.5">
            <Button onClick={onClose}>取消</Button>
            <Button type="primary" loading={saving} onClick={handleSubmit}>
              {mode === 'create' ? '创建知识库' : '保存设置'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
