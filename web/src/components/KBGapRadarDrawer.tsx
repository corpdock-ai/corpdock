import { useEffect, useState } from 'react'
import { Alert, Button, Drawer, Empty, Input, Select, Spin, Tag, Tooltip } from 'antd'
import { AlertTriangle, CheckCircle2, Plus, RefreshCw, Sparkles } from 'lucide-react'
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

  const defaultKbId = kbs.find((k) => k.kb_type === 'faq')?.id || kbs[0]?.id || ''

  async function saveFaq() {
    if (!draft || !draft.kbId || !draft.question.trim() || !draft.answer.trim()) {
      notify('请选择目标知识库并填写标准问题与答案')
      return
    }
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
      notify('已补录为标准问答并消除该知识盲区，员工再次提问将直接命中！')
      await loadGaps()
      onFixed?.()
    } catch (e: any) {
      notify('补录失败：' + (e?.message || '请稍后重试'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      destroyOnHidden
      size={480}
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
            <AlertTriangle className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#1F2329]">知识盲区雷达</div>
            <div className="text-[11px] font-normal text-[#646A73]">自动收集未答出或被标记不准确的员工提问</div>
          </div>
        </div>
      }
      extra={
        <Tooltip title="刷新知识盲区">
          <Button
            size="small"
            type="text"
            onClick={loadGaps}
            disabled={loading}
            aria-label="刷新知识盲区"
            icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
          />
        </Tooltip>
      }
      styles={{ body: { padding: 16 } }}
    >
      <div className="space-y-3">
        {toast && (
          <Alert
            type={toast.includes('失败') ? 'error' : 'success'}
            showIcon
            title={toast}
            closable
            onClose={() => setToast('')}
          />
        )}

        {draft && (
          <div className="space-y-3 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-[#0B7A56]">
                <Sparkles className="h-3.5 w-3.5" />
                一键补录为标准问答
              </span>
              <Button type="link" size="small" onClick={() => setDraft(null)} className="px-0 text-[#646A73]">
                取消
              </Button>
            </div>
            <div>
              <label htmlFor="kb-gap-target-kb" className="mb-1 block font-medium text-[#1F2329]">
                存入知识库
              </label>
              <Select
                id="kb-gap-target-kb"
                value={draft.kbId}
                onChange={(val) => setDraft({ ...draft, kbId: val })}
                className="w-full"
                size="small"
                options={kbs.map((k) => ({ value: k.id, label: k.name }))}
              />
            </div>
            <div>
              <label htmlFor="kb-gap-question" className="mb-1 block font-medium text-[#1F2329]">
                标准问题
              </label>
              <Input
                id="kb-gap-question"
                name="kb_gap_question"
                size="small"
                value={draft.question}
                onChange={(e) => setDraft({ ...draft, question: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="kb-gap-answer" className="mb-1 block font-medium text-[#1F2329]">
                官方标准答案
              </label>
              <Input.TextArea
                id="kb-gap-answer"
                name="kb_gap_answer"
                rows={4}
                value={draft.answer}
                onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
                placeholder="请输入准确、简洁的制度口径或办理指引..."
              />
            </div>
            <Button
              type="primary"
              block
              loading={saving}
              disabled={!draft.kbId || !draft.question.trim() || !draft.answer.trim()}
              onClick={saveFaq}
              icon={<Plus className="h-3.5 w-3.5" />}
            >
              确认入库
            </Button>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-14 text-xs text-[#646A73]">
            <Spin />
            <span>正在扫描近 60 天未命中提问...</span>
          </div>
        ) : gaps.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#EAECEF] bg-[#F8F9FB] px-5 py-12 text-center">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1F2329]">
                    <CheckCircle2 className="h-4 w-4 text-[#0D9468]" />
                    知识库覆盖很完整
                  </div>
                  <p className="m-0 text-[11px] leading-relaxed text-[#646A73]">
                    近期没有员工标记不准确或检索未命中的提问。一旦出现知识盲区，系统会自动聚合到这里，支持 1 键补录。
                  </p>
                </div>
              }
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            {gaps.map((g) => (
              <div
                key={g.trace_id}
                className="space-y-2 rounded-lg border border-[#EAECEF] bg-white p-3.5 transition hover:border-[#0D9468]/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <Tag color="warning" variant="filled" className="m-0 text-[11px]">
                    {g.reason_label}
                  </Tag>
                  <span className="text-[11px] text-[#8F959E]">
                    {g.user_name} · {new Date(g.created_at).toLocaleDateString()}
                  </span>
                </div>
                <div className="text-xs font-semibold text-[#1F2329]">{g.question}</div>
                {g.answer_snippet && (
                  <p className="m-0 line-clamp-2 rounded-md bg-[#F8F9FB] px-2.5 py-1.5 text-[11px] text-[#646A73]">
                    当时回答：{g.answer_snippet}
                  </p>
                )}
                <Button
                  size="small"
                  icon={<Plus className="h-3 w-3" />}
                  onClick={() =>
                    setDraft({
                      question: g.question,
                      answer: '',
                      kbId: defaultKbId,
                    })
                  }
                >
                  补录为标准问答
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Drawer>
  )
}
