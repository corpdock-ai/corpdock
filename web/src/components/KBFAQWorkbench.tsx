import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Dropdown,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Tag,
  Tooltip,
  type MenuProps,
} from 'antd'
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  HelpCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import { FAQEntryItem, apiJSON, downloadWithAuth } from '../lib/api'
import { FilterToolbar, Pagination, usePagination } from './ui'

interface Props {
  kbId: string
  onNotify: (msg: string) => void
  onChanged: () => void
}

export default function KBFAQWorkbench({ kbId, onNotify, onChanged }: Props) {
  const [entries, setEntries] = useState<FAQEntryItem[]>([])
  const [tags, setTags] = useState<Record<string, number>>({})
  const [selectedTag, setSelectedTag] = useState('')
  const [keyword, setKeyword] = useState('')
  const [expandAll, setExpandAll] = useState(true)
  const faqPager = usePagination(entries, 10)

  // Single FAQ Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false)
  const [editId, setEditId] = useState('')
  const [stdQ, setStdQ] = useState('')
  const [simQs, setSimQs] = useState('')
  const [negQs, setNegQs] = useState('')
  const [answersText, setAnswersText] = useState('')
  const [strategy, setStrategy] = useState<'all' | 'random'>('all')
  const [tagName, setTagName] = useState('通用制度')
  const [isRec, setIsRec] = useState(true)
  const [enabled, setEnabled] = useState(true)

  // Batch import modal (append / replace + dry_run preview)
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchMode, setBatchMode] = useState<'append' | 'replace'>('append')
  const [batchJson, setBatchJson] = useState(
    JSON.stringify(
      [
        {
          standard_question: '加班到很晚打车能报销吗？',
          similar_questions: ['晚上加班打车怎么报', '21点半后打车报销标准'],
          negative_questions: ['周末私人打车能报销吗', '出差去机场打车标准'],
          answers: ['工作日加班至 21:30 及以后，滴滴/高德打车可凭电子发票与行程单实报实销。'],
          answer_strategy: 'all',
          tag_name: '差旅报销',
        },
      ],
      null,
      2,
    ),
  )
  const [dryRunResult, setDryRunResult] = useState<any>(null)

  async function loadEntries() {
    const qs = new URLSearchParams()
    if (selectedTag) qs.set('tag', selectedTag)
    if (keyword.trim()) qs.set('q', keyword.trim())
    const res = await apiJSON<{ items: FAQEntryItem[]; tags: Record<string, number> }>(
      `/api/v1/knowledge-bases/${kbId}/faq/entries?${qs.toString()}`,
    )
    setEntries(res.items || [])
    setTags(res.tags || {})
  }

  useEffect(() => {
    loadEntries().catch(() => {})
  }, [kbId, selectedTag])

  function openCreate() {
    setEditId('')
    setStdQ('')
    setSimQs('')
    setNegQs('')
    setAnswersText('')
    setStrategy('all')
    setTagName(selectedTag || '通用制度')
    setIsRec(true)
    setEnabled(true)
    setModalOpen(true)
  }

  function openEdit(e: FAQEntryItem) {
    setEditId(e.id)
    setStdQ(e.standard_question)
    setSimQs((e.similar_questions || []).join('\n'))
    setNegQs((e.negative_questions || []).join('\n'))
    setAnswersText((e.answers || []).join('\n---\n'))
    setStrategy((e.answer_strategy as 'all' | 'random') || 'all')
    setTagName(e.tag_name || '未分类')
    setIsRec(e.is_recommended)
    setEnabled(e.enabled)
    setModalOpen(true)
  }

  async function saveEntry() {
    const splitLines = (s: string) =>
      s
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
    const answers = answersText
      .split(/\n---\n/)
      .map((x) => x.trim())
      .filter(Boolean)
    if (!stdQ.trim() || answers.length === 0) {
      onNotify('请填写标准问题和至少一条标准回答')
      return
    }
    const payload = {
      standard_question: stdQ.trim(),
      similar_questions: splitLines(simQs),
      negative_questions: splitLines(negQs),
      answers,
      answer_strategy: strategy,
      tag_name: tagName.trim() || '未分类',
      is_recommended: isRec,
      enabled,
    }
    try {
      if (editId) {
        await apiJSON(`/api/v1/knowledge-bases/${kbId}/faq/entries/${editId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        onNotify('FAQ 条目已更新并重算 1024 维向量（反例问已隔离）')
      } else {
        await apiJSON(`/api/v1/knowledge-bases/${kbId}/faq/entries`, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        onNotify('FAQ 条目已创建并通过 SHA-256 内容哈希去重检验')
      }
      setModalOpen(false)
      loadEntries()
      onChanged()
    } catch (e: any) {
      onNotify(`保存失败：${e.message}`)
    }
  }

  async function removeEntry(e: FAQEntryItem) {
    await apiJSON(`/api/v1/knowledge-bases/${kbId}/faq/entries/${e.id}`, { method: 'DELETE' })
    onNotify('FAQ 条目已删除')
    loadEntries()
    onChanged()
  }

  async function runBatch(dryRun: boolean) {
    setBatchBusy(true)
    try {
      const parsed = JSON.parse(batchJson)
      const res = await apiJSON<any>(`/api/v1/knowledge-bases/${kbId}/faq/batch`, {
        method: 'POST',
        body: JSON.stringify({ mode: batchMode, dry_run: dryRun, entries: parsed }),
      })
      if (dryRun) {
        setDryRunResult(res)
        onNotify(`去重预检完成：可新增 ${res.added ?? 0} 条，重复 ${res.duplicates ?? 0} 条`)
      } else {
        setBatchOpen(false)
        setDryRunResult(null)
        onNotify(`批量导入完成：新增 ${res.added} 条，自动去重跳过 ${res.duplicates} 条`)
        loadEntries()
        onChanged()
      }
    } catch (e: any) {
      onNotify(`JSON 解析或导入失败：${e.message}`)
    } finally {
      setBatchBusy(false)
    }
  }

  const exportMenuItems: MenuProps['items'] = [
    {
      key: 'csv',
      label: '导出 CSV 表格',
      icon: <Download className="h-3.5 w-3.5" />,
      onClick: () =>
        downloadWithAuth(`/api/v1/knowledge-bases/${kbId}/faq/export?format=csv`, `faq-${kbId}.csv`)
          .then(() => onNotify('已导出 FAQ CSV 表格'))
          .catch((e) => onNotify('导出失败: ' + e.message)),
    },
    {
      key: 'json',
      label: '导出 JSON 数据',
      icon: <Download className="h-3.5 w-3.5" />,
      onClick: () =>
        downloadWithAuth(`/api/v1/knowledge-bases/${kbId}/faq/export?format=json`, `faq-${kbId}.json`)
          .then(() => onNotify('已导出 FAQ JSON 数据'))
          .catch((e) => onNotify('导出失败: ' + e.message)),
    },
  ]

  return (
    <div className="space-y-3">
      <FilterToolbar
        className="mb-0"
        left={
          <>
            <Input
              id="faq-search-keyword"
              name="faq_search_keyword"
              aria-label="搜索 FAQ 标准问、相似问或回答"
              allowClear
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onPressEnter={() => loadEntries()}
              prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
              placeholder="搜索标准问 / 相似问 / 回答..."
              className="w-60"
            />
            <Button onClick={() => loadEntries()}>筛选</Button>
            <Button
              icon={expandAll ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              onClick={() => setExpandAll((v) => !v)}
            >
              {expandAll ? '收起全部' : '展开全部'}
            </Button>
          </>
        }
        right={
          <>
            <Dropdown menu={{ items: exportMenuItems }} trigger={['click']}>
              <Button icon={<Download className="h-3.5 w-3.5" />}>导出</Button>
            </Dropdown>
            <Button
              icon={<Upload className="h-3.5 w-3.5" />}
              onClick={() => {
                setDryRunResult(null)
                setBatchOpen(true)
              }}
            >
              干跑去重批量导入
            </Button>
            <Button type="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openCreate}>
              新建结构化 FAQ
            </Button>
          </>
        }
      />

      {/* Tag Filter Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag.CheckableTag
          checked={selectedTag === ''}
          onChange={() => setSelectedTag('')}
          className="rounded-md border border-[#EAECEF] px-2.5 py-0.5 text-xs"
        >
          全部标签 ({entries.length})
        </Tag.CheckableTag>
        {Object.entries(tags).map(([t, cnt]) => (
          <Tag.CheckableTag
            key={t}
            checked={selectedTag === t}
            onChange={() => setSelectedTag(t)}
            className="rounded-md border border-[#EAECEF] px-2.5 py-0.5 text-xs"
          >
            {t} ({cnt})
          </Tag.CheckableTag>
        ))}
      </div>

      {/* FAQ Entry Rows */}
      <div className="space-y-2.5">
        {faqPager.items.map((e) => (
          <div key={e.id} className="rounded-2xl border border-black/[0.07] bg-white p-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <HelpCircle className="h-4 w-4 shrink-0 text-[#0D9468]" />
                <span className="text-sm font-semibold text-[#1F2329]">{e.standard_question}</span>
                <Tag variant="filled" className="m-0 text-[11px]">
                  {e.tag_name}
                </Tag>
                <Tag color="processing" variant="filled" className="m-0 text-[11px]">
                  {e.answer_strategy === 'random' ? '随机返回一条' : '全部返回'}
                </Tag>
                {e.has_vector && (
                  <Tag color="success" variant="filled" className="m-0 inline-flex items-center gap-1 text-[11px]">
                    <CheckCircle2 className="h-3 w-3" />
                    语义已索引
                  </Tag>
                )}
                {e.is_recommended && (
                  <Tag color="warning" variant="filled" className="m-0 inline-flex items-center gap-1 text-[11px]">
                    <Sparkles className="h-3 w-3" />
                    推荐问答
                  </Tag>
                )}
              </div>
              <Space size={4}>
                <Tooltip title="编辑">
                  <Button
                    size="small"
                    type="text"
                    aria-label={`编辑 FAQ：${e.standard_question}`}
                    icon={<Pencil className="h-3.5 w-3.5" />}
                    onClick={() => openEdit(e)}
                  />
                </Tooltip>
                <Popconfirm
                  title={`确认删除 FAQ「${e.standard_question}」？`}
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => removeEntry(e)}
                >
                  <Tooltip title="删除">
                    <Button
                      size="small"
                      type="text"
                      danger
                      aria-label={`删除 FAQ：${e.standard_question}`}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                    />
                  </Tooltip>
                </Popconfirm>
              </Space>
            </div>

            {expandAll && (
              <div className="mt-3 space-y-2.5 border-t border-[#F0F1F3] pt-3">
                {e.similar_questions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[#646A73]">相似问法：</span>
                    {e.similar_questions.map((sq, i) => (
                      <Tag key={i} color="success" variant="filled" className="m-0 text-[11px]">
                        {sq}
                      </Tag>
                    ))}
                  </div>
                )}
                {e.negative_questions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700">
                      <Ban className="h-3 w-3" />
                      反例问（严禁误召回，不参与向量化）：
                    </span>
                    {e.negative_questions.map((nq, i) => (
                      <Tag key={i} color="error" variant="filled" className="m-0 text-[11px]">
                        {nq}
                      </Tag>
                    ))}
                  </div>
                )}
                <div className="whitespace-pre-wrap rounded-md bg-[#F8F9FB] px-3 py-2.5 leading-relaxed text-[#1F2329]">
                  {e.answers.join('\n\n')}
                </div>
              </div>
            )}
          </div>
        ))}
        {entries.length === 0 && (
          <div className="rounded-lg border border-dashed border-[#EAECEF] bg-white py-12">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="本知识库暂无结构化 FAQ 条目；点击「新建结构化 FAQ」可配置标准问、相似问与反例问精准防误召回。"
            />
          </div>
        )}
      </div>

      {faqPager.total > faqPager.pageSize && (
        <div className="overflow-hidden rounded-2xl border border-black/[0.07] bg-white">
          <Pagination
            total={faqPager.total}
            page={faqPager.page}
            pageSize={faqPager.pageSize}
            onPageChange={faqPager.setPage}
            onPageSizeChange={faqPager.setPageSize}
          />
        </div>
      )}

      {/* CREATE / EDIT FAQ MODAL */}
      <Modal
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={saveEntry}
        okText="保存并向量化"
        cancelText="取消"
        destroyOnHidden
        width={680}
        title={editId ? '编辑结构化 FAQ' : '新建结构化 FAQ'}
      >
        <div className="space-y-3.5 pt-2 text-xs">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="faq-std-q" className="mb-1 block font-medium text-[#1F2329]">
                标准问题 *
              </label>
              <Input
                id="faq-std-q"
                name="faq_std_q"
                value={stdQ}
                onChange={(e) => setStdQ(e.target.value)}
                placeholder="如：加班到很晚打车能报销吗？"
              />
            </div>
            <div>
              <label htmlFor="faq-tag-name" className="mb-1 block font-medium text-[#1F2329]">
                分类标签
              </label>
              <Input
                id="faq-tag-name"
                name="faq_tag_name"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="差旅报销"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="faq-sim-qs" className="mb-1 block font-medium text-[#0B7A56]">
                相似问法（每行一条，参与向量召回）
              </label>
              <Input.TextArea
                id="faq-sim-qs"
                name="faq_sim_qs"
                value={simQs}
                onChange={(e) => setSimQs(e.target.value)}
                rows={3}
                placeholder={'晚上加班打车怎么报\n21点半后打车能报销吗'}
              />
            </div>
            <div>
              <label htmlFor="faq-neg-qs" className="mb-1 block font-medium text-rose-700">
                反例问题（每行一条，绝不向量化 + 检索时精确过滤）
              </label>
              <Input.TextArea
                id="faq-neg-qs"
                name="faq_neg_qs"
                value={negQs}
                onChange={(e) => setNegQs(e.target.value)}
                rows={3}
                placeholder={'周末私人打车能报销吗\n出差去机场打车标准'}
              />
            </div>
          </div>
          <div>
            <label htmlFor="faq-answers-text" className="mb-1 block font-medium text-[#1F2329]">
              标准回答 *（多条候选回答可用单独一行 <code>---</code> 分隔）
            </label>
            <Input.TextArea
              id="faq-answers-text"
              name="faq_answers_text"
              value={answersText}
              onChange={(e) => setAnswersText(e.target.value)}
              rows={4}
              placeholder="工作日加班至 21:30 及以后可凭行程单与发票实报实销。"
            />
          </div>
          <div className="flex flex-wrap items-center gap-5 pt-1">
            <div className="flex items-center gap-2">
              <label htmlFor="faq-answer-strategy" className="font-medium text-[#1F2329]">
                多回答策略：
              </label>
              <Select
                id="faq-answer-strategy"
                value={strategy}
                onChange={(val) => setStrategy(val as 'all' | 'random')}
                size="small"
                className="w-44"
                options={[
                  { value: 'all', label: '全部返回 (all)' },
                  { value: 'random', label: '随机返回一条 (random)' },
                ]}
              />
            </div>
            <Checkbox checked={isRec} onChange={(e) => setIsRec(e.target.checked)}>
              标记推荐问答
            </Checkbox>
            <Checkbox checked={enabled} onChange={(e) => setEnabled(e.target.checked)}>
              启用检索
            </Checkbox>
          </div>
        </div>
      </Modal>

      {/* BATCH IMPORT MODAL WITH DRY RUN */}
      <Modal
        open={batchOpen}
        onCancel={() => setBatchOpen(false)}
        destroyOnHidden
        width={680}
        title="批量 FAQ 导入（SHA-256 去重预检）"
        footer={
          <Space size={8}>
            <Button onClick={() => setBatchOpen(false)} disabled={batchBusy}>取消</Button>
            <Button loading={batchBusy} onClick={() => runBatch(true)}>先执行去重预检 (Dry Run)</Button>
            <Button type="primary" loading={batchBusy} onClick={() => runBatch(false)}>
              确认写入
            </Button>
          </Space>
        }
      >
        <div className="space-y-3 pt-2 text-xs">
          <Radio.Group
            value={batchMode}
            onChange={(e) => setBatchMode(e.target.value)}
            options={[
              { value: 'append', label: '增量追加（自动按内容哈希去重）' },
              { value: 'replace', label: '全量覆盖重建' },
            ]}
          />
          <Input.TextArea
            id="faq-batch-json"
            name="faq_batch_json"
            aria-label="批量 FAQ 导入 JSON 内容"
            value={batchJson}
            onChange={(e) => setBatchJson(e.target.value)}
            rows={10}
            className="font-mono text-[11px]"
          />
          {dryRunResult && (
            <Alert
              type="success"
              showIcon
              title={`预检结果（Dry Run）：总计 ${dryRunResult.total} 条 · 将新增 ${dryRunResult.would_add} 条 · 内容哈希重复跳过 ${dryRunResult.duplicates} 条。`}
            />
          )}
        </div>
      </Modal>
    </div>
  )
}
