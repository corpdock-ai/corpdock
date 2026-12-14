import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { KBItem, apiJSON } from '../lib/api'

interface GapItem {
  trace_id: string
  question: string
  answer_snippet: string
  reason: string
  reason_label: string
  user_name: string
  created_at: string
}

interface Props {
  open: boolean
  kbs: KBItem[]
  onClose: () => void
  onFixed?: () => void
}

export default function KBGapRadarDrawer({ open, kbs, onClose, onFixed }: Props) {
  const [gaps, setGaps] = useState<GapItem[]>([])
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState('')
  const [draft, setDraft] = useState<{ question: string; answer: string; kbId: string } | null>(null)
  const [saving, setSaving] = useState(false)

  function notify(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  async function loadGaps() {
    setLoading(true)
    try {
      const res = await apiJSON<{ items: GapItem[] }>('/api/v1/knowledge-bases/gaps')
      setGaps(res.items || [])
    } catch (e: any) {
      notify('加载知识盲区失败：' + (e?.message || '请确认管理员权限'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) loadGaps()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const defaultKbId = kbs.find((k) => k.kb_type === 'faq')?.id || kbs[0]?.id || ''

  async function saveFaq() {
    if (!draft || !draft.kbId || !draft.question.trim() || !draft.answer.trim()) return
    setSaving(true)
    try {
      await apiJSON(`/api/v1/knowledge-bases/${encodeURIComponent(draft.kbId)}/faq/entries`, {
        method: 'POST',
        body: JSON.stringify({
          standard_question: draft.question.trim(),
          similar_questions: [],
          answers: [draft.answer.trim()],
          answer_strategy: 'all',
        }),
      })
      setDraft(null)
      notify('已补录为标准问答，员工再次提问将直接命中！')
      onFixed?.()
    } catch (e: any) {
      notify('补录失败：' + (e?.message || '请稍后重试'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-[460px] flex-col border-l border-black/[0.08] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div>
              <div className="text-sm font-semibold text-[#18181B]">知识盲区雷达</div>
              <div className="text-[11px] text-[#8E95A2]">自动收集未答出或被标记不准确的员工提问</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={loadGaps}
              disabled={loading}
              aria-label="刷新知识盲区"
              className="rounded-lg p-1.5 text-[#71717A] hover:bg-black/[0.04] hover:text-[#18181B]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭知识盲区抽屉"
              className="rounded-lg p-1.5 text-[#71717A] hover:bg-black/[0.04] hover:text-[#18181B]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {toast && (
          <div className="mx-5 mt-3 flex items-center gap-1.5 rounded-xl border border-[#C5E6D8] bg-[#EEF7F3] px-3 py-2 text-xs font-medium text-[#0B7A56]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          {draft && (
            <div className="space-y-3 rounded-2xl border border-[#0D9468]/35 bg-[#F6FBF9] p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-[#0B7A56]">
                  <Sparkles className="h-3.5 w-3.5" />
                  一键补录为标准问答
                </span>
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="text-[11px] text-[#71717A] hover:text-[#18181B]"
                >
                  取消
                </button>
              </div>
              <div>
                <label htmlFor="kb-gap-target-kb" className="mb-1 block font-medium text-[#3F3F46]">
                  存入知识库
                </label>
                <select
                  id="kb-gap-target-kb"
                  name="kb_gap_target_kb"
                  value={draft.kbId}
                  onChange={(e) => setDraft({ ...draft, kbId: e.target.value })}
                  className="h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs"
                >
                  {kbs.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="kb-gap-question" className="mb-1 block font-medium text-[#3F3F46]">
                  标准问题
                </label>
                <input
                  id="kb-gap-question"
                  name="kb_gap_question"
                  value={draft.question}
                  onChange={(e) => setDraft({ ...draft, question: e.target.value })}
                  className="h-8 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="kb-gap-answer" className="mb-1 block font-medium text-[#3F3F46]">
                  官方标准答案
                </label>
                <textarea
                  id="kb-gap-answer"
                  name="kb_gap_answer"
                  rows={4}
                  value={draft.answer}
                  onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
                  placeholder="请输入准确、简洁的制度口径或办理指引..."
                  className="w-full rounded-lg border border-black/[0.1] bg-white p-2.5 text-xs"
                />
              </div>
              <button
                type="button"
                disabled={saving || !draft.kbId || !draft.question.trim() || !draft.answer.trim()}
                onClick={saveFaq}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0D9468] py-2 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {saving ? '保存中...' : '确认入库'}
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-[#8E95A2]">正在扫描近 60 天未命中提问...</div>
          ) : gaps.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-black/[0.1] bg-[#F8F9FA] px-5 py-12 text-center">
              <CheckCircle2 className="mx-auto h-7 w-7 text-[#0D9468]" />
              <div className="mt-2 text-xs font-semibold text-[#18181B]">知识库覆盖很完整</div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#71717A]">
                近期没有员工标记不准确或检索未命中的提问。一旦出现知识盲区，系统会自动聚合到这里，支持 1 键补录。
              </p>
            </div>
          ) : (
            gaps.map((g) => (
              <div
                key={g.trace_id}
                className="space-y-2 rounded-2xl border border-black/[0.08] bg-white p-4 transition hover:border-[#0D9468]/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
                    {g.reason_label}
                  </span>
                  <span className="text-[10.5px] text-[#8E95A2]">
                    {g.user_name} · {new Date(g.created_at).toLocaleDateString()}
                  </span>
                </div>
                <div className="text-xs font-semibold text-[#18181B]">{g.question}</div>
                {g.answer_snippet && (
                  <p className="line-clamp-2 rounded-lg bg-[#F8F9FA] px-2.5 py-1.5 text-[11px] text-[#71717A]">
                    当时回答：{g.answer_snippet}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      question: g.question,
                      answer: '',
                      kbId: defaultKbId,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#0D9468]/35 bg-[#EEF7F3] px-3 py-1.5 text-[11px] font-medium text-[#0B7A56] hover:bg-[#DFF2E9]"
                >
                  <Plus className="h-3 w-3" />
                  补录为标准问答
                </button>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  )
}
