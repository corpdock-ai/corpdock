import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  Image as ImageIcon,
  Layers,
  ListTree,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Sparkles,
  UserCheck,
  X,
  ZoomIn,
} from 'lucide-react'
import { KBChunkItem, KBDocDetailItem, KBDocRevisionItem, apiJSON } from '../lib/api'
import { describeParserChannel } from '../lib/parserLabel'
import { computeLineDiff } from '../lib/textDiff'
import RichMarkdown from './RichMarkdown'

interface Props {
  kbId: string
  docId: string | null
  canManageDocs?: boolean
  onClose: () => void
  onOpenChunks?: () => void
  onOpenRechunk?: () => void
  onUpdated?: () => void
}

export default function DocumentPreviewDrawer({
  kbId,
  docId,
  canManageDocs = true,
  onClose,
  onOpenChunks,
  onOpenRechunk,
  onUpdated,
}: Props) {
  const [doc, setDoc] = useState<KBDocDetailItem | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'markdown' | 'images' | 'chunks' | 'revisions'>('markdown')
  const [chunks, setChunks] = useState<KBChunkItem[]>([])
  const [loadingChunks, setLoadingChunks] = useState(false)
  const [chunkQuery, setChunkQuery] = useState('')
  const [chunkTypeFilter, setChunkTypeFilter] = useState<'all' | 'text' | 'image' | 'parent' | 'child'>('all')
  const [imageQuery, setImageQuery] = useState('')
  const [lightboxImg, setLightboxImg] = useState<KBDocDetailItem['images'][number] | null>(null)
  const [copiedId, setCopiedId] = useState<string>('')
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState('')
  const [editChangeNote, setEditChangeNote] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editNotice, setEditNotice] = useState('')
  const [revisions, setRevisions] = useState<KBDocRevisionItem[]>([])
  const [loadingRevisions, setLoadingRevisions] = useState(false)
  const [selectedRevId, setSelectedRevId] = useState<string>('')
  const [revViewMode, setRevViewMode] = useState<'diff' | 'preview'>('diff')
  const [rollingBack, setRollingBack] = useState(false)
  const [showGovBar, setShowGovBar] = useState(false)
  const [govOwner, setGovOwner] = useState('')
  const [govCycleDays, setGovCycleDays] = useState(180)
  const [savingGov, setSavingGov] = useState(false)
  const [autoTagging, setAutoTagging] = useState(false)
  const [refreshingUrl, setRefreshingUrl] = useState(false)
  const [activeHeadingIdx, setActiveHeadingIdx] = useState<number | null>(null)
  const readerScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!docId) {
      setDoc(null)
      setEditing(false)
      setEditNotice('')
      return
    }
    setLoading(true)
    setEditing(false)
    setEditChangeNote('')
    setEditNotice('')
    setTab('markdown')
    setChunks([])
    setChunkQuery('')
    setChunkTypeFilter('all')
    setImageQuery('')
    setLightboxImg(null)
    setActiveHeadingIdx(null)
    setRevisions([])
    setSelectedRevId('')
    apiJSON<KBDocDetailItem>(`/api/v1/knowledge-bases/${kbId}/documents/${docId}`)
      .then((res) => {
        setDoc(res)
        setGovOwner(res.owner_name || '')
      })
      .catch(() => setDoc(null))
      .finally(() => setLoading(false))
    setLoadingRevisions(true)
    apiJSON<{ items: KBDocRevisionItem[] }>(`/api/v1/knowledge-bases/${kbId}/documents/${docId}/revisions`)
      .then((res) => {
        const list = res.items || []
        setRevisions(list)
        if (list.length > 0) setSelectedRevId(list[0].id)
      })
      .catch(() => setRevisions([]))
      .finally(() => setLoadingRevisions(false))
  }, [kbId, docId])

  async function reloadChunks() {
    if (!docId) return
    setLoadingChunks(true)
    try {
      const res = await apiJSON<{ items: KBChunkItem[] }>(
        `/api/v1/knowledge-bases/${kbId}/documents/${docId}/chunks`,
      )
      setChunks(res.items || [])
    } catch {
      setChunks([])
    } finally {
      setLoadingChunks(false)
    }
  }

  async function reloadRevisions() {
    if (!docId) return
    setLoadingRevisions(true)
    try {
      const res = await apiJSON<{ items: KBDocRevisionItem[] }>(
        `/api/v1/knowledge-bases/${kbId}/documents/${docId}/revisions`,
      )
      const list = res.items || []
      setRevisions(list)
      if (list.length > 0) setSelectedRevId(list[0].id)
    } catch {
      setRevisions([])
    } finally {
      setLoadingRevisions(false)
    }
  }

  useEffect(() => {
    if (!docId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [docId, onClose])

  if (!docId) return null

  const headings = Array.isArray(doc?.headings) ? doc!.headings : []
  const images = Array.isArray(doc?.images) ? doc!.images : []

  function copyMarkdown() {
    if (!doc?.raw_markdown) return
    navigator.clipboard?.writeText(doc.raw_markdown)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  function scrollToHeading(headingText: string, idx: number) {
    setActiveHeadingIdx(idx)
    const container = readerScrollRef.current
    if (!container) return
    const cleanTarget = headingText.replace(/^#+\s*/, '').trim().toLowerCase()
    const nodes = Array.from(container.querySelectorAll('h1, h2, h3, h4')) as HTMLElement[]
    const exact = nodes.find((el) => (el.textContent || '').trim().toLowerCase() === cleanTarget)
    const partial =
      exact ||
      nodes.find((el) => {
        const txt = (el.textContent || '').trim().toLowerCase()
        return txt.includes(cleanTarget) || cleanTarget.includes(txt)
      }) ||
      nodes[idx]
    if (partial) {
      partial.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-5xl flex-col border-l border-[#EAECEF] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Clean Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECEF] px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF7F3] text-[#0B7A56]">
              <BookOpen className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-semibold text-[#1D2129]">
                  {doc?.filename || '加载文档中...'}
                </h3>
                {doc?.parser_used && (() => {
                  const ch = describeParserChannel(doc.parser_used, doc.parser_trace)
                  return (
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-medium ${ch.badgeClass}`}
                      title={ch.tooltip}
                    >
                      {ch.isFallback ? `⚠ ${ch.label}` : ch.label}
                    </span>
                  )
                })()}
              </div>
              {doc && (
                <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-[11px] text-[#86909C]">
                  <span>{doc.char_count} 字符</span>
                  <span>·</span>
                  <span>
                    {doc.parent_chunk_count && doc.parent_chunk_count > 0
                      ? `${doc.chunk_count} 切片（${doc.vector_count}/${Math.max(0, doc.chunk_count - doc.parent_chunk_count)} 可检索已向量化 · ${doc.parent_chunk_count} 父段落）`
                      : `${doc.chunk_count} 切片（${doc.vector_count} 已向量化）`}
                  </span>
                  {images.length > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-[#0B7A56]">{images.length} 张归档图</span>
                    </>
                  )}
                  {doc.object_key && (
                    <>
                      <span>·</span>
                      <span className="text-[10px]">原件已安全归档</span>
                    </>
                  )}
                  {doc.owner_name && (
                    <>
                      <span>·</span>
                      <span className="text-[#4E5969]">责任人：{doc.owner_name}</span>
                    </>
                  )}
                  {doc.review_due_at && (
                    <>
                      <span>·</span>
                      <span
                        className={
                          new Date(doc.review_due_at).getTime() <= Date.now()
                            ? 'font-medium text-rose-600'
                            : 'text-[#0B7A56]'
                        }
                      >
                        {new Date(doc.review_due_at).getTime() <= Date.now() ? '⚠️ 已过复核期' : '下次复核'}{' '}
                        {doc.review_due_at.slice(0, 10)}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {canManageDocs && doc && doc.source_url && !editing && (
              <button
                type="button"
                disabled={refreshingUrl}
                onClick={async () => {
                  setRefreshingUrl(true)
                  setEditNotice('')
                  try {
                    const res = await apiJSON<{
                      changed: boolean
                      raw_markdown?: string
                      char_count?: number
                      chunk_count?: number
                      message?: string
                    }>(`/api/v1/knowledge-bases/${kbId}/documents/${doc.id}/refresh-url`, { method: 'POST' })
                    if (res.changed && res.raw_markdown) {
                      setDoc((prev) =>
                        prev
                          ? {
                              ...prev,
                              raw_markdown: res.raw_markdown!,
                              char_count: res.char_count ?? prev.char_count,
                              chunk_count: res.chunk_count ?? prev.chunk_count,
                            }
                          : prev,
                      )
                      reloadRevisions()
                      onUpdated?.()
                    }
                    setEditNotice(res.message || '网页原文同步完成')
                  } catch (e: any) {
                    setEditNotice('同步网页失败：' + (e?.message || '请稍后重试'))
                  } finally {
                    setRefreshingUrl(false)
                  }
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
                title={`重新抓取源网页并自动保留历史快照：${doc.source_url}`}
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[#0D9468] ${refreshingUrl ? 'animate-spin' : ''}`} />
                {refreshingUrl ? '同步中...' : '同步网页'}
              </button>
            )}
            {canManageDocs && doc && !editing && (
              <button
                type="button"
                disabled={autoTagging}
                onClick={async () => {
                  setAutoTagging(true)
                  try {
                    const res = await apiJSON<{ tags: string[]; added_tags: string[]; summary: string }>(
                      `/api/v1/knowledge-bases/${kbId}/documents/${doc.id}/auto-tag`,
                      { method: 'POST' },
                    )
                    setDoc((prev) => (prev ? { ...prev, tags: res.tags, summary: res.summary } : prev))
                    setEditNotice(
                      res.added_tags.length > 0
                        ? `智能打标完成：新增标签 ${res.added_tags.map((t) => `#${t}`).join(' ')}`
                        : `标签已是最新（${res.tags.map((t) => `#${t}`).join(' ')}）`,
                    )
                    onUpdated?.()
                  } catch (e: any) {
                    setEditNotice('智能打标失败：' + (e?.message || '权限不足'))
                  } finally {
                    setAutoTagging(false)
                  }
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#EAECEF] bg-white px-2.5 text-xs font-medium text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
                title="自动提取文档业务领域标签与摘要（零积分消耗）"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />
                {autoTagging ? '打标中...' : '智能打标'}
              </button>
            )}
            {canManageDocs && doc && !editing && (
              <button
                type="button"
                onClick={() => {
                  setGovOwner(doc.owner_name || '')
                  setShowGovBar((v) => !v)
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
                  showGovBar
                    ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                    : 'border-[#EAECEF] bg-white text-[#4E5969] hover:border-[#0D9468] hover:text-[#0B7A56]'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                制度复核
              </button>
            )}
            {canManageDocs && doc && tab === 'markdown' && !editing && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(doc.raw_markdown || '')
                  setEditing(true)
                  setEditNotice('')
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#0D9468]/35 bg-[#EEF7F3] px-3 text-xs font-medium text-[#0B7A56] hover:bg-[#DFF2E9]"
              >
                <Edit3 className="h-3.5 w-3.5" />
                在线编辑
              </button>
            )}
            {onOpenChunks && (
              <button
                type="button"
                onClick={onOpenChunks}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Eye className="h-3.5 w-3.5" />
                切片管理
              </button>
            )}
            {onOpenRechunk && (
              <button
                type="button"
                onClick={onOpenRechunk}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 text-xs font-medium text-[#1D2129] hover:border-[#0D9468] hover:text-[#0B7A56]"
              >
                <Scissors className="h-3.5 w-3.5" />
                一键重切
              </button>
            )}
            <button
              type="button"
              onClick={copyMarkdown}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 text-xs font-medium text-[#4E5969] hover:bg-[#FAFAFA]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#0D9468]" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已复制' : '复制全文'}
            </button>
            {doc?.raw_markdown && (
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([doc.raw_markdown || ''], { type: 'text/markdown;charset=utf-8' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  const base = (doc.filename || 'document').replace(/\.[^.]+$/, '')
                  a.href = url
                  a.download = `${base}.md`
                  a.click()
                  URL.revokeObjectURL(url)
                }}
                title="下载该文档的 Markdown 全文"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 text-xs font-medium text-[#4E5969] hover:bg-[#FAFAFA]"
              >
                <Download className="h-3.5 w-3.5" />
                导出 .md
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭文档预览"
              className="rounded-lg p-1.5 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Fallback diagnostics banner when configured engine failed and fell back */}
        {doc?.parser_trace?.fallback && (() => {
          const ch = describeParserChannel(doc.parser_used, doc.parser_trace)
          return (
            <div className="border-b border-amber-200 bg-amber-50/90 px-6 py-2.5 text-xs text-amber-900">
              <span className="font-semibold">
                ⚠ 解析渠道已自动回退：原配置「{ch.requestedLabel || doc.parser_trace?.fallback_from || '指定引擎'}」失败，已改用「{ch.label.replace(/^回退→/, '')}」完成解析。
              </span>
              {ch.fallbackReason && (
                <span className="ml-2 break-all font-mono text-[11px] text-amber-800">
                  原因：{ch.fallbackReason}
                </span>
              )}
            </div>
          )
        })()}

        {/* Policy Owner & Review Expiry Governance Bar */}
        {doc && showGovBar && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#C5E6D8] bg-[#F5FBF8] px-6 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <UserCheck className="h-3.5 w-3.5 text-[#0D9468]" />
              <span className="font-medium text-[#1D2129]">制度治理：</span>
              <input
                id="doc-gov-owner"
                name="doc_gov_owner"
                aria-label="制度责任人"
                value={govOwner}
                onChange={(e) => setGovOwner(e.target.value)}
                placeholder="责任人（如：行政部-王琳）"
                className="h-7 w-44 rounded-lg border border-[#D1D5DB] bg-white px-2.5 text-xs text-[#1D2129] focus:border-[#0D9468] focus:outline-none"
              />
              <select
                id="doc-gov-cycle"
                name="doc_gov_cycle"
                aria-label="复核周期"
                value={govCycleDays}
                onChange={(e) => setGovCycleDays(Number(e.target.value))}
                className="h-7 rounded-lg border border-[#D1D5DB] bg-white px-2 text-xs text-[#1D2129]"
              >
                <option value={90}>每 90 天复核</option>
                <option value={180}>每 180 天复核</option>
                <option value={365}>每 365 天复核</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingGov}
                onClick={async () => {
                  setSavingGov(true)
                  try {
                    const updated = await apiJSON<any>(`/api/v1/knowledge-bases/${kbId}/documents/${doc.id}/governance`, {
                      method: 'PUT',
                      body: JSON.stringify({
                        owner_name: govOwner.trim(),
                        review_cycle_days: govCycleDays,
                        mark_reviewed: true,
                      }),
                    })
                    setDoc((prev) =>
                      prev
                        ? {
                            ...prev,
                            owner_name: updated.owner_name,
                            review_due_at: updated.review_due_at,
                            last_reviewed_at: updated.last_reviewed_at,
                          }
                        : prev,
                    )
                    setEditNotice(`已记录责任人并标记复核有效，下次复核提醒：${(updated.review_due_at || '').slice(0, 10)}`)
                    setShowGovBar(false)
                    onUpdated?.()
                  } catch (e: any) {
                    setEditNotice('更新失败：' + (e?.message || '仅限部门主管或管理员'))
                  } finally {
                    setSavingGov(false)
                  }
                }}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
              >
                <Check className="h-3 w-3" />
                {savingGov ? '保存中...' : `标记已复核（+${govCycleDays} 天）`}
              </button>
              <button
                type="button"
                onClick={() => setShowGovBar(false)}
                className="text-[11px] text-[#4E5969] hover:text-[#1D2129]"
              >
                收起
              </button>
            </div>
          </div>
        )}

        {/* Parser Channel & Fallback Trace Strip (RAGFlow/WeKnora Diagnostics) */}
        {doc?.parser_trace && (() => {
          const tr = doc.parser_trace
          const ch = describeParserChannel(doc.parser_used, tr)
          return (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-b px-6 py-2 text-[11px] ${
                ch.isFallback
                  ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                  : 'border-[#EAECEF] bg-[#F8FAFC] text-[#4E5969]'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#1D2129]">解析通道链路：</span>
                {tr.requested_engine && (
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] border border-black/[0.06]">
                    请求 {tr.requested_engine}
                  </span>
                )}
                {tr.requested_engine && <span>→</span>}
                <span className={`rounded px-1.5 py-0.5 font-medium ${ch.badgeClass}`}>
                  实际命中 {ch.label}
                </span>
                {tr.model_version && (
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#52525B] border border-black/[0.06]">
                    模型 {tr.model_version}
                  </span>
                )}
                {typeof tr.duration_ms === 'number' && tr.duration_ms > 0 && (
                  <span className="font-mono text-[10.5px] text-[#71717A]">
                    耗时 {tr.duration_ms >= 1000 ? `${(tr.duration_ms / 1000).toFixed(1)}s` : `${tr.duration_ms}ms`}
                  </span>
                )}
                {images.length > 0 && (
                  <span className="font-mono text-[10.5px] text-[#0B7A56]">
                    抽取插图 {images.length} 张
                  </span>
                )}
              </div>
              {ch.isFallback && tr.fallback_reason && (
                <div className="max-w-xl truncate font-mono text-[10.5px] text-amber-800" title={tr.fallback_reason}>
                  回退原因：{tr.fallback_reason}
                </div>
              )}
            </div>
          )
        })()}

        {/* Sub-Navigation Tabs */}
        <div className="flex items-center gap-5 border-b border-[#EAECEF] bg-[#FAFAFA] px-6">
          <button
            type="button"
            onClick={() => setTab('markdown')}
            className={`inline-flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition ${
              tab === 'markdown'
                ? 'border-[#0D9468] text-[#0B7A56]'
                : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            解析全文预览（Markdown / 表格 / Mermaid）
          </button>
          <button
            type="button"
            onClick={() => setTab('images')}
            className={`inline-flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition ${
              tab === 'images'
                ? 'border-[#0D9468] text-[#0B7A56]'
                : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            多模态归档图集 ({images.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('chunks')
              if (chunks.length === 0 && !loadingChunks) reloadChunks()
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition ${
              tab === 'chunks'
                ? 'border-[#0D9468] text-[#0B7A56]'
                : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            语义切片 ({doc?.chunk_count ?? chunks.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('revisions')
              if (revisions.length === 0 && !loadingRevisions) reloadRevisions()
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition ${
              tab === 'revisions'
                ? 'border-[#0D9468] text-[#0B7A56]'
                : 'border-transparent text-[#4E5969] hover:text-[#1D2129]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            历史版本 ({revisions.length})
          </button>
        </div>

        {/* Main Reader Body */}
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-xs text-[#86909C]">
            正在加载解析文档与多模态图集...
          </div>
        ) : !doc ? (
          <div className="flex flex-1 items-center justify-center text-xs text-[#86909C]">
            未能加载文档内容
          </div>
        ) : tab === 'revisions' ? (
          <div className="flex min-h-0 flex-1 bg-[#FAFAFA]">
            {loadingRevisions ? (
              <div className="flex flex-1 items-center justify-center text-xs text-[#86909C]">
                正在加载历史版本记录...
              </div>
            ) : revisions.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                <History className="h-8 w-8 text-[#C9CDD4]" />
                <div className="text-sm font-medium text-[#1D2129]">暂无历史修订快照</div>
                <p className="max-w-md text-xs leading-relaxed text-[#86909C]">
                  每次点击右上角「在线编辑」修改制度正文后，系统都会自动保留上一版本快照，支持逐行红绿差异对比与一键回滚重索引。
                </p>
              </div>
            ) : (() => {
              const selectedRev = revisions.find((r) => r.id === selectedRevId) || revisions[0]
              const diff = computeLineDiff(selectedRev.content || '', doc.raw_markdown || '')
              return (
                <>
                  <aside className="w-64 shrink-0 overflow-y-auto border-r border-[#EAECEF] bg-white p-3.5">
                    <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold text-[#4E5969]">
                      <span>历史快照时间线</span>
                      <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[10px] font-normal text-[#86909C]">
                        共 {revisions.length} 版
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {revisions.map((rev) => {
                        const active = rev.id === selectedRev.id
                        return (
                          <button
                            key={rev.id}
                            type="button"
                            onClick={() => setSelectedRevId(rev.id)}
                            className={`w-full rounded-xl border p-2.5 text-left transition ${
                              active
                                ? 'border-[#0D9468] bg-[#F5FBF8]'
                                : 'border-[#EAECEF] bg-white hover:border-[#C5E6D8]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B7A56]">
                                v{rev.version_num}
                              </span>
                              <span className="text-[10px] text-[#86909C]">
                                {(rev.created_at || '').slice(0, 16).replace('T', ' ')}
                              </span>
                            </div>
                            <div className="mt-1 truncate text-[11.5px] font-medium text-[#1D2129]">
                              {rev.change_note || '在线修订前自动快照'}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between text-[10px] text-[#86909C]">
                              <span className="truncate">{rev.edited_by_name || rev.edited_by || '管理员'}</span>
                              <span>{rev.char_count} 字</span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </aside>

                  <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#FAFAFA] px-5 py-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-[#1D2129]">
                          历史快照 v{selectedRev.version_num} → 当前生效版
                        </span>
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700">
                          +{diff.added} 行
                        </span>
                        <span className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-rose-600">
                          -{diff.removed} 行
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="inline-flex rounded-lg border border-[#EAECEF] bg-white p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setRevViewMode('diff')}
                            className={`rounded-md px-2.5 py-1 font-medium ${
                              revViewMode === 'diff' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#4E5969]'
                            }`}
                          >
                            逐行对比
                          </button>
                          <button
                            type="button"
                            onClick={() => setRevViewMode('preview')}
                            className={`rounded-md px-2.5 py-1 font-medium ${
                              revViewMode === 'preview' ? 'bg-[#EEF7F3] text-[#0B7A56]' : 'text-[#4E5969]'
                            }`}
                          >
                            历史全文
                          </button>
                        </div>
                        {canManageDocs && (
                          <button
                            type="button"
                            disabled={rollingBack}
                            onClick={async () => {
                              setRollingBack(true)
                              setEditNotice('')
                              try {
                                const res = await apiJSON<{
                                  restored_version: number
                                  char_count: number
                                  chunk_count: number
                                  raw_markdown: string
                                }>(
                                  `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/documents/${encodeURIComponent(doc.id)}/revisions/${encodeURIComponent(selectedRev.id)}/rollback`,
                                  { method: 'POST' },
                                )
                                setDoc({
                                  ...doc,
                                  raw_markdown: res.raw_markdown,
                                  char_count: res.char_count,
                                  chunk_count: res.chunk_count || doc.chunk_count,
                                })
                                setEditNotice(
                                  `已回滚至历史版本 v${res.restored_version} 并自动重切为 ${res.chunk_count} 个语义切片`,
                                )
                                setTab('markdown')
                                reloadRevisions()
                                onUpdated?.()
                              } catch (e: any) {
                                setEditNotice('回滚失败：' + (e?.message || '权限不足'))
                              } finally {
                                setRollingBack(false)
                              }
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {rollingBack ? '回滚中...' : `回滚至 v${selectedRev.version_num}`}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5">
                      {revViewMode === 'preview' ? (
                        <RichMarkdown content={selectedRev.content || '*（无内容）*'} />
                      ) : (
                        <div className="overflow-x-auto rounded-xl border border-[#EAECEF] font-mono text-[11.5px] leading-relaxed">
                          {diff.rows.map((row, idx) => (
                            <div
                              key={idx}
                              className={`flex gap-3 px-3 py-0.5 ${
                                row.kind === 'add'
                                  ? 'bg-emerald-50/90 text-emerald-900'
                                  : row.kind === 'del'
                                    ? 'bg-rose-50/90 text-rose-900'
                                    : 'bg-white text-[#4E5969]'
                              }`}
                            >
                              <span className="w-8 shrink-0 select-none text-right text-[10px] text-[#A1A1AA]">
                                {row.oldLine ?? ''}
                              </span>
                              <span className="w-8 shrink-0 select-none text-right text-[10px] text-[#A1A1AA]">
                                {row.newLine ?? ''}
                              </span>
                              <span className="w-3 shrink-0 select-none font-bold">
                                {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}
                              </span>
                              <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{row.text || ' '}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )
            })()}
          </div>
        ) : tab === 'chunks' ? (
          <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAFA]">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECEF] bg-white px-6 py-3">
              <div className="relative min-w-[220px] flex-1 max-w-md">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86909C]" />
                <input
                  value={chunkQuery}
                  onChange={(e) => setChunkQuery(e.target.value)}
                  placeholder="按切片正文或章节标题筛选..."
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] pl-8 pr-3 text-xs text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-1.5 text-[11px]">
                {(() => {
                  const hasParentChild = chunks.some((c) => c.chunk_type === 'parent' || c.chunk_type === 'child')
                  const opts: Array<{ id: 'all' | 'parent' | 'child' | 'text' | 'image'; label: string }> = hasParentChild
                    ? [
                        { id: 'all', label: '全部切片' },
                        { id: 'parent', label: '父段落' },
                        { id: 'child', label: '子切片' },
                        { id: 'image', label: '含图切片' },
                      ]
                    : [
                        { id: 'all', label: '全部切片' },
                        { id: 'text', label: '纯文本切片' },
                        { id: 'image', label: '含图切片' },
                      ]
                  return opts.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setChunkTypeFilter(opt.id)}
                      className={`rounded-lg px-2.5 py-1 font-medium transition ${
                        chunkTypeFilter === opt.id
                          ? 'bg-[#0D9468] text-white'
                          : 'border border-[#E5E7EB] bg-white text-[#4E5969] hover:border-[#0D9468]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))
                })()}
                <button
                  type="button"
                  onClick={reloadChunks}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[#4E5969] hover:border-[#0D9468]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingChunks ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              {loadingChunks ? (
                <div className="py-16 text-center text-xs text-[#86909C]">正在加载文档语义切片...</div>
              ) : (() => {
                const q = chunkQuery.trim().toLowerCase()
                const filtered = chunks.filter((c) => {
                  const hasImg = Boolean(c.image_url) || c.chunk_type === 'image'
                  if (chunkTypeFilter === 'image' && !hasImg) return false
                  if (chunkTypeFilter === 'text' && hasImg) return false
                  if (chunkTypeFilter === 'parent' && c.chunk_type !== 'parent') return false
                  if (chunkTypeFilter === 'child' && c.chunk_type !== 'child') return false
                  if (!q) return true
                  return (
                    (c.content || '').toLowerCase().includes(q) ||
                    (c.heading_path || '').toLowerCase().includes(q)
                  )
                })
                if (filtered.length === 0) {
                  return (
                    <div className="rounded-xl border border-dashed border-[#EAECEF] bg-white py-16 text-center text-xs text-[#86909C]">
                      暂无匹配的语义切片
                    </div>
                  )
                }
                return (
                  <div className="space-y-3">
                    {filtered.map((c) => (
                      <div key={c.id} className="rounded-xl border border-[#EAECEF] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 font-mono font-semibold text-[#0B7A56]">
                              #{c.chunk_index}
                            </span>
                            {c.chunk_type && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                  c.chunk_type === 'parent'
                                    ? 'bg-indigo-50 text-indigo-700'
                                    : c.chunk_type === 'child'
                                      ? 'bg-sky-50 text-sky-700'
                                      : c.chunk_type === 'image'
                                        ? 'bg-rose-50 text-rose-700'
                                        : c.chunk_type === 'question'
                                          ? 'bg-amber-50 text-amber-700'
                                          : 'bg-[#F2F3F5] text-[#4E5969]'
                                }`}
                              >
                                {c.chunk_type === 'parent'
                                  ? '父段落'
                                  : c.chunk_type === 'child'
                                    ? '子切片'
                                    : c.chunk_type === 'image'
                                      ? '图文图片'
                                      : c.chunk_type === 'question'
                                        ? '关联问法'
                                        : '正文'}
                              </span>
                            )}
                            {c.heading_path && (
                              <span className="max-w-md truncate font-medium text-[#1D2129]">§ {c.heading_path}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[10.5px] text-[#86909C]">
                            <span>{c.char_count || (c.content || '').length} 字</span>
                            <span
                              title={
                                c.chunk_type === 'parent'
                                  ? '父子分层容器：不单独生成向量，由子切片命中后自动回溯完整父段落上下文'
                                  : undefined
                              }
                              className={`rounded-full px-2 py-0.5 font-medium ${
                                c.chunk_type === 'parent'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : c.has_vector
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {c.chunk_type === 'parent' ? '父块容器' : c.has_vector ? '已向量化' : '待向量化'}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(c.content || '')
                                setCopiedId(c.id)
                                setTimeout(() => setCopiedId(''), 1200)
                              }}
                              className="inline-flex items-center gap-1 rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[#4E5969] hover:border-[#0D9468]"
                            >
                              {copiedId === c.id ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
                              复制
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-col gap-3 sm:flex-row">
                          {c.image_url && (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxImg({
                                  chunk_id: c.id,
                                  chunk_index: c.chunk_index,
                                  heading_path: c.heading_path || '',
                                  image_url: c.image_url!,
                                  caption: c.content || '',
                                })
                              }
                              className="group relative block w-full shrink-0 overflow-hidden rounded-lg border border-[#EAECEF] bg-[#FAFAFA] p-1.5 text-left transition hover:border-[#0D9468] sm:w-44"
                              title="点击放大对照 VLM 视图说明与 OCR"
                            >
                              <img src={c.image_url} alt={`chunk-${c.chunk_index}`} className="mx-auto max-h-32 rounded object-contain" />
                              <span className="mt-1 block text-center text-[10px] font-medium text-[#0B7A56] opacity-80 group-hover:opacity-100">
                                点击放大双栏对照
                              </span>
                            </button>
                          )}
                          <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#374151]">
                            {q
                              ? (c.content || '').split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')).map((part, idx) =>
                                  part.toLowerCase() === q ? (
                                    <mark key={idx} className="rounded bg-amber-200/80 px-0.5 text-[#18181B]">
                                      {part}
                                    </mark>
                                  ) : (
                                    part
                                  ),
                                )
                              : c.content}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              })()}
            </div>
          </div>
        ) : tab === 'images' ? (
          <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAFA]">
            {images.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECEF] bg-white px-6 py-3">
                <div className="relative min-w-[220px] flex-1 max-w-md">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86909C]" />
                  <input
                    value={imageQuery}
                    onChange={(e) => setImageQuery(e.target.value)}
                    placeholder="按 VLM 图像说明、OCR 文字或章节检索图集..."
                    className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] pl-8 pr-3 text-xs text-[#1D2129] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                  />
                </div>
                <span className="text-[11px] text-[#86909C]">
                  共 {images.length} 张归档图（点击任意图片可放大对照 VLM 视图说明）
                </span>
              </div>
            )}
            <div className="flex-1 overflow-y-auto p-6">
              {images.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#EAECEF] bg-white py-20 text-center text-xs text-[#86909C]">
                  本文档暂无抽取或上传的多模态图片（上传含图 PDF/DOCX/独立图片且开启 VLM 图像处理后自动归档至 RustFS）。
                </div>
              ) : (() => {
                const iq = imageQuery.trim().toLowerCase()
                const filteredImgs = images.filter(
                  (im) =>
                    !iq ||
                    (im.caption || '').toLowerCase().includes(iq) ||
                    (im.heading_path || '').toLowerCase().includes(iq),
                )
                return (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {filteredImgs.map((im) => (
                      <div
                        key={im.chunk_id}
                        className="group overflow-hidden rounded-xl border border-[#EAECEF] bg-white transition hover:border-[#0D9468]/40"
                      >
                        <button
                          type="button"
                          onClick={() => setLightboxImg(im)}
                          className="relative block w-full bg-[#FAFAFA] p-3 text-left"
                        >
                          <img
                            src={im.image_url}
                            alt={`img-${im.chunk_index}`}
                            className="mx-auto max-h-56 rounded-lg object-contain"
                          />
                          <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" />
                            放大对照
                          </span>
                        </button>
                        <div className="space-y-1.5 border-t border-[#F2F3F5] p-3.5 text-xs">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#86909C]">
                            <span className="font-mono font-semibold text-[#0B7A56]">Chunk #{im.chunk_index}</span>
                            <div className="flex items-center gap-2">
                              {im.heading_path && <span className="max-w-[160px] truncate">§ {im.heading_path}</span>}
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(im.caption || '')
                                  setCopiedId(im.chunk_id)
                                  setTimeout(() => setCopiedId(''), 1200)
                                }}
                                className="inline-flex items-center gap-0.5 rounded border border-[#E5E7EB] px-1.5 py-0.5 text-[10px] text-[#4E5969] hover:border-[#0D9468]"
                              >
                                {copiedId === im.chunk_id ? <Check className="h-2.5 w-2.5 text-[#0D9468]" /> : <Copy className="h-2.5 w-2.5" />}
                                复制说明
                              </button>
                            </div>
                          </div>
                          <p className="line-clamp-5 whitespace-pre-wrap text-[11px] leading-relaxed text-[#4E5969]">
                            {im.caption || '（已归档原图；开启知识库「VLM 图像处理」并重解析即可生成视觉语义说明与 OCR）'}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              })()}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* Optional Left TOC Outline */}
            {headings.length > 0 && (
              <aside className="hidden w-60 shrink-0 overflow-y-auto border-r border-[#EAECEF] bg-[#FAFAFA] p-4 lg:block">
                <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#4E5969]">
                  <ListTree className="h-3.5 w-3.5 text-[#0D9468]" />
                  文档目录结构 ({headings.length})
                </div>
                <div className="space-y-1">
                  {headings.map((h, i) => (
                    <button
                      key={`${h}-${i}`}
                      type="button"
                      onClick={() => scrollToHeading(h, i)}
                      className={`block w-full truncate rounded-md px-2 py-1 text-left text-[11px] transition ${
                        activeHeadingIdx === i
                          ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                          : 'text-[#4E5969] hover:bg-white hover:text-[#0B7A56]'
                      }`}
                      title={`跳转到章节：${h}`}
                    >
                      {h}
                    </button>
                  ))}
                </div>
                {doc.tags && doc.tags.length > 0 && (
                  <div className="mt-5 border-t border-[#EAECEF] pt-3">
                    <div className="mb-1.5 text-[10px] font-semibold text-[#86909C]">文档标签</div>
                    <div className="flex flex-wrap gap-1">
                      {doc.tags.map((tg) => (
                        <span
                          key={tg}
                          className="rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]"
                        >
                          #{tg}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            )}

            {/* Right Rendered Markdown / Inline Quick Editor */}
            <div ref={readerScrollRef} className="flex-1 overflow-y-auto p-7">
              {editNotice && (
                <div className="mb-4 rounded-xl border border-[#C5E6D8] bg-[#EEF7F3] px-4 py-2.5 text-xs font-medium text-[#0B7A56]">
                  {editNotice}
                </div>
              )}
              {editing ? (
                <div className="flex h-full flex-col space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#18181B]">在线修改文档正文（自动留存历史快照并重索引）</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id="doc-edit-change-note"
                        name="doc_change_note"
                        aria-label="本次修订说明"
                        value={editChangeNote}
                        onChange={(e) => setEditChangeNote(e.target.value)}
                        placeholder="修订说明（可选，如：更新2026差旅标准）"
                        className="h-8 w-56 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setEditing(false)}
                        className="rounded-lg border border-black/[0.1] bg-white px-3 py-1.5 text-xs text-[#52525B] hover:bg-[#F4F5F7]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit || !editDraft.trim()}
                        onClick={async () => {
                          if (!doc) return
                          setSavingEdit(true)
                          setEditNotice('')
                          try {
                            const res = await apiJSON<{
                              char_count: number
                              chunk_count: number
                              snapshot_version?: number
                            }>(
                              `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/documents/${encodeURIComponent(doc.id)}/content`,
                              {
                                method: 'PUT',
                                body: JSON.stringify({
                                  content: editDraft,
                                  change_note: editChangeNote.trim(),
                                }),
                              },
                            )
                            setDoc({
                              ...doc,
                              raw_markdown: editDraft,
                              char_count: res.char_count,
                              chunk_count: res.chunk_count || doc.chunk_count,
                            })
                            setEditing(false)
                            setEditChangeNote('')
                            setEditNotice(
                              res.snapshot_version
                                ? `已保存更新并重切为 ${res.chunk_count} 个语义切片（旧版已留存为 v${res.snapshot_version}）`
                                : `已保存更新并自动重切为 ${res.chunk_count} 个语义切片`,
                            )
                            reloadRevisions()
                            onUpdated?.()
                          } catch (e: any) {
                            setEditNotice('保存失败：' + (e?.message || '请确认拥有管理员或部门主管权限'))
                          } finally {
                            setSavingEdit(false)
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9468] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingEdit ? '保存并重索引中...' : '保存并重索引'}
                      </button>
                    </div>
                  </div>
                  <textarea
                    id="doc-preview-inline-editor"
                    name="doc_inline_markdown"
                    aria-label="在线编辑文档 Markdown 正文"
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    rows={22}
                    className="min-h-[420px] w-full flex-1 rounded-xl border border-black/[0.12] bg-[#FAFAFB] p-4 font-mono text-xs leading-relaxed text-[#18181B] focus:border-[#0D9468] focus:bg-white focus:outline-none"
                  />
                </div>
              ) : (
                <>
                  {doc.summary && (() => {
                    const cleanSummary = doc.summary
                      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
                      .replace(/!\[[^\]]*\]\([^\s)]*$/g, '')
                      .replace(/^[-*•]\s*$/, '')
                      .replace(/\s+/g, ' ')
                      .trim()
                    if (!cleanSummary || cleanSummary === '-' || cleanSummary === '*') return null
                    return (
                      <div className="mb-5 rounded-xl border border-[#C5E6D8] bg-[#EEF7F3]/45 px-4 py-3 text-xs leading-relaxed text-[#14532D]">
                        <div className="mb-1 flex items-center gap-1.5 font-semibold text-[#0B7A56]">
                          <Layers className="h-3.5 w-3.5" />
                          自动摘要
                        </div>
                        {cleanSummary}
                      </div>
                    )
                  })()}
                  <RichMarkdown content={doc.raw_markdown || '*（该文档暂无文本正文）*'} />
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Global Side-by-Side Image Lightbox (callable from BOTH 语义切片 & 多模态归档图集) */}
      {lightboxImg && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setLightboxImg(null)}
        >
          <div
            className="grid max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-2xl md:grid-cols-12"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-center bg-[#111827] p-4 md:col-span-7">
              <img
                src={lightboxImg.image_url}
                alt={`lightbox-${lightboxImg.chunk_index}`}
                className="max-h-[80vh] max-w-full rounded-lg object-contain"
              />
            </div>
            <div className="flex min-h-0 min-w-0 max-h-[90vh] flex-col overflow-hidden border-l border-[#EAECEF] bg-white md:col-span-5">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#EAECEF] px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-xs font-semibold text-[#0B7A56]">
                    Chunk #{lightboxImg.chunk_index}
                  </div>
                  {lightboxImg.heading_path && (
                    <div className="truncate text-[11px] text-[#86909C]" title={lightboxImg.heading_path}>
                      § {lightboxImg.heading_path}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <a
                    href={lightboxImg.image_url}
                    target="_blank"
                    rel="noreferrer"
                    className="whitespace-nowrap rounded-lg border border-[#E5E7EB] px-2.5 py-1 text-[11px] text-[#4E5969] hover:border-[#0D9468]"
                  >
                    新窗口原图
                  </a>
                  <button
                    type="button"
                    aria-label="关闭图片放大对照"
                    onClick={() => setLightboxImg(null)}
                    className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs leading-relaxed text-[#374151]">
                <div className="mb-2 text-[11px] font-semibold text-[#1D2129]">VLM 视觉语义理解与 OCR 说明</div>
                <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {lightboxImg.caption || '暂无视觉说明（开启知识库「图像处理」VLM 模型并点击重新解析即可自动生成）。'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
