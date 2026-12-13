import { useEffect, useState } from 'react'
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
  X,
} from 'lucide-react'
import { FAQEntryItem, apiJSON, downloadWithAuth } from '../lib/api'
import { Pagination, usePagination } from './ui'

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
    if (!confirm(`确认删除 FAQ「${e.standard_question}」？`)) return
    await apiJSON(`/api/v1/knowledge-bases/${kbId}/faq/entries/${e.id}`, { method: 'DELETE' })
    onNotify('FAQ 条目已删除')
    loadEntries()
    onChanged()
  }

  async function runBatch(dryRun: boolean) {
    try {
      const parsed = JSON.parse(batchJson)
      const res = await apiJSON<any>(`/api/v1/knowledge-bases/${kbId}/faq/batch`, {
        method: 'POST',
        body: JSON.stringify({ mode: batchMode, dry_run: dryRun, entries: parsed }),
      })
      if (dryRun) {
        setDryRunResult(res)
      } else {
        setBatchOpen(false)
        setDryRunResult(null)
        onNotify(`批量导入完成：新增 ${res.added} 条，自动去重跳过 ${res.duplicates} 条`)
        loadEntries()
        onChanged()
      }
    } catch (e: any) {
      onNotify(`JSON 解析或导入失败：${e.message}`)
    }
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#E5E7EB] bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#86909C]" />
            <input
              id="faq-search-keyword"
              name="faq_search_keyword"
              aria-label="搜索 FAQ 标准问、相似问或回答"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadEntries()}
              placeholder="搜索标准问/相似问/回答..."
              className="h-8 w-56 rounded-lg border border-[#E5E7EB] pl-8 pr-2.5 text-xs"
            />
          </div>
          <button
            onClick={() => loadEntries()}
            className="h-8 rounded-lg border border-[#E5E7EB] px-3 text-xs text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            筛选
          </button>
          <button
            onClick={() => setExpandAll((v) => !v)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-xs text-[#4E5969] hover:bg-[#F7F8FA]"
          >
            {expandAll ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandAll ? '收起全部' : '展开全部'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadWithAuth(`/api/v1/knowledge-bases/${kbId}/faq/export?format=csv`, `faq-${kbId}.csv`).catch((e) => onNotify('导出失败: ' + e.message))}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <Download className="h-3.5 w-3.5" />
            导出 CSV
          </button>
          <button
            type="button"
            onClick={() => downloadWithAuth(`/api/v1/knowledge-bases/${kbId}/faq/export?format=json`, `faq-${kbId}.json`).catch((e) => onNotify('导出失败: ' + e.message))}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <Download className="h-3.5 w-3.5" />
            JSON
          </button>
          <button
            onClick={() => {
              setDryRunResult(null)
              setBatchOpen(true)
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-medium text-amber-800 hover:bg-amber-100"
          >
            <Upload className="h-3.5 w-3.5" />
            干跑去重批量导入
          </button>
          <button
            onClick={openCreate}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white hover:bg-[#0B7A56]"
          >
            <Plus className="h-3.5 w-3.5" />
            新建结构化 FAQ
          </button>
        </div>
      </div>

      {/* Tag Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => setSelectedTag('')}
          className={`rounded-full border px-3 py-1 text-xs ${
            selectedTag === ''
              ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
              : 'border-[#E5E7EB] bg-white text-[#4E5969]'
          }`}
        >
          全部标签 ({entries.length})
        </button>
        {Object.entries(tags).map(([t, cnt]) => (
          <button
            key={t}
            onClick={() => setSelectedTag(t)}
            className={`rounded-full border px-3 py-1 text-xs ${
              selectedTag === t
                ? 'border-[#0D9468] bg-[#EEF7F3] font-medium text-[#0B7A56]'
                : 'border-[#E5E7EB] bg-white text-[#4E5969]'
            }`}
          >
            {t} ({cnt})
          </button>
        ))}
      </div>

      {/* FAQ Entry Cards */}
      <div className="space-y-3">
        {faqPager.items.map((e) => (
          <div key={e.id} className="rounded-xl border border-[#E5E7EB] bg-white p-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <HelpCircle className="h-4 w-4 text-amber-600" />
                <span className="text-sm font-semibold text-[#1D2129]">{e.standard_question}</span>
                <span className="rounded bg-[#F2F3F5] px-2 py-0.5 text-[10px] text-[#4E5969]">{e.tag_name}</span>
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700">
                  策略：{e.answer_strategy === 'random' ? '随机返回一条' : '全部返回'}
                </span>
                {e.has_vector && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">
                    <CheckCircle2 className="h-2.5 w-2.5" />
                    语义已索引
                  </span>
                )}
                {e.is_recommended && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                    <Sparkles className="h-2.5 w-2.5" />
                    推荐问答
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={`编辑 FAQ：${e.standard_question}`}
                  onClick={() => openEdit(e)}
                  className="rounded-lg border border-[#E5E7EB] p-1.5 text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`删除 FAQ：${e.standard_question}`}
                  onClick={() => removeEntry(e)}
                  className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {expandAll && (
              <div className="mt-3 space-y-2.5 border-t border-[#F2F3F5] pt-3">
                {e.similar_questions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[#4E5969]">相似问法：</span>
                    {e.similar_questions.map((sq, i) => (
                      <span key={i} className="rounded-md bg-[#EEF7F3] px-2 py-0.5 text-[11px] text-[#0B7A56]">
                        {sq}
                      </span>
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
                      <span key={i} className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] text-rose-700">
                        {nq}
                      </span>
                    ))}
                  </div>
                )}
                <div className="rounded-lg bg-[#F7F8FA] p-3 leading-relaxed text-[#1D2129] whitespace-pre-wrap">
                  {e.answers.join('\n\n')}
                </div>
              </div>
            )}
          </div>
        ))}
        {entries.length === 0 && (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white py-14 text-center text-xs text-[#86909C]">
            本知识库暂无结构化 FAQ 条目；点击「新建结构化 FAQ」可配置标准问、相似问与反例问精准防误召回。
          </div>
        )}
      </div>
      {faqPager.total > faqPager.pageSize && (
        <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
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
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <h2 className="text-sm font-semibold text-[#1D2129]">
                {editId ? '编辑结构化 FAQ' : '新建结构化 FAQ'}
              </h2>
              <button type="button" aria-label="关闭结构化 FAQ 弹窗" onClick={() => setModalOpen(false)} className="text-[#86909C] hover:text-[#1D2129]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3.5 p-6 text-xs">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="faq-std-q" className="mb-1 block font-medium text-[#4E5969]">标准问题 *</label>
                  <input
                    id="faq-std-q"
                    name="faq_std_q"
                    value={stdQ}
                    onChange={(e) => setStdQ(e.target.value)}
                    placeholder="如：加班到很晚打车能报销吗？"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                  />
                </div>
                <div>
                  <label htmlFor="faq-tag-name" className="mb-1 block font-medium text-[#4E5969]">分类标签</label>
                  <input
                    id="faq-tag-name"
                    name="faq_tag_name"
                    value={tagName}
                    onChange={(e) => setTagName(e.target.value)}
                    placeholder="差旅报销"
                    className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="faq-sim-qs" className="mb-1 block font-medium text-[#0B7A56]">相似问法（每行一条，参与向量召回）</label>
                  <textarea
                    id="faq-sim-qs"
                    name="faq_sim_qs"
                    value={simQs}
                    onChange={(e) => setSimQs(e.target.value)}
                    rows={3}
                    placeholder={'晚上加班打车怎么报\n21点半后打车能报销吗'}
                    className="w-full rounded-lg border border-[#E5E7EB] p-2.5"
                  />
                </div>
                <div>
                  <label htmlFor="faq-neg-qs" className="mb-1 block font-medium text-rose-700">
                    反例问题（每行一条，绝不向量化 + 检索时精确过滤！）
                  </label>
                  <textarea
                    id="faq-neg-qs"
                    name="faq_neg_qs"
                    value={negQs}
                    onChange={(e) => setNegQs(e.target.value)}
                    rows={3}
                    placeholder={'周末私人打车能报销吗\n出差去机场打车标准'}
                    className="w-full rounded-lg border border-rose-200 bg-rose-50/30 p-2.5"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="faq-answers-text" className="mb-1 block font-medium text-[#4E5969]">
                  标准回答 *（多条候选回答可用单独一行 <code>---</code> 分隔）
                </label>
                <textarea
                  id="faq-answers-text"
                  name="faq_answers_text"
                  value={answersText}
                  onChange={(e) => setAnswersText(e.target.value)}
                  rows={4}
                  placeholder="工作日加班至 21:30 及以后可凭行程单与发票实报实销。"
                  className="w-full rounded-lg border border-[#E5E7EB] p-3"
                />
              </div>
              <div className="flex flex-wrap items-center gap-5 pt-1">
                <div className="flex items-center gap-2">
                  <label htmlFor="faq-answer-strategy" className="font-medium text-[#4E5969]">多回答策略：</label>
                  <select
                    id="faq-answer-strategy"
                    name="faq_answer_strategy"
                    value={strategy}
                    onChange={(e) => setStrategy(e.target.value as 'all' | 'random')}
                    className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2"
                  >
                    <option value="all">全部返回 (all)</option>
                    <option value="random">随机返回一条 (random)</option>
                  </select>
                </div>
                <label className="flex items-center gap-1.5">
                  <input id="faq-is-rec" name="faq_is_recommended" type="checkbox" checked={isRec} onChange={(e) => setIsRec(e.target.checked)} className="accent-[#0D9468]" />
                  标记推荐问答
                </label>
                <label className="flex items-center gap-1.5">
                  <input id="faq-enabled" name="faq_enabled" type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-[#0D9468]" />
                  启用检索
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-6 py-3.5">
              <button onClick={() => setModalOpen(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                取消
              </button>
              <button
                onClick={saveEntry}
                className="rounded-lg bg-[#0D9468] px-5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                保存并向量化
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BATCH IMPORT MODAL WITH DRY RUN */}
      {batchOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-6 py-4">
              <h2 className="text-sm font-semibold text-[#1D2129]">批量 FAQ 导入（SHA-256 去重预检）</h2>
              <button type="button" aria-label="关闭批量导入弹窗" onClick={() => setBatchOpen(false)} className="text-[#86909C] hover:text-[#1D2129]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-6 text-xs">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5">
                  <input id="faq-batch-append" name="faq_batch_mode" type="radio" checked={batchMode === 'append'} onChange={() => setBatchMode('append')} />
                  增量追加（自动按内容哈希去重）
                </label>
                <label className="flex items-center gap-1.5">
                  <input id="faq-batch-replace" name="faq_batch_mode" type="radio" checked={batchMode === 'replace'} onChange={() => setBatchMode('replace')} />
                  全量覆盖重建
                </label>
              </div>
              <textarea
                id="faq-batch-json"
                name="faq_batch_json"
                aria-label="批量 FAQ 导入 JSON 内容"
                value={batchJson}
                onChange={(e) => setBatchJson(e.target.value)}
                rows={10}
                className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono text-[11px]"
              />
              {dryRunResult && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">
                  预检结果（Dry Run）：总计 {dryRunResult.total} 条 · 将新增 <b>{dryRunResult.would_add}</b> 条 · 内容哈希重复跳过{' '}
                  <b>{dryRunResult.duplicates}</b> 条。
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-6 py-3.5">
              <button onClick={() => setBatchOpen(false)} className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs">
                取消
              </button>
              <button
                onClick={() => runBatch(true)}
                className="rounded-lg border border-[#0D9468] px-4 py-1.5 text-xs font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
              >
                先执行去重预检 (Dry Run)
              </button>
              <button
                onClick={() => runBatch(false)}
                className="rounded-lg bg-[#0D9468] px-5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56]"
              >
                确认写入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
