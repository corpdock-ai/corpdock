import { useConfirmAction } from '../lib/confirmDialog'
import { useI18n } from '../i18n/I18nProvider'
import { App as AntApp } from 'antd'
import { useEffect, useMemo, useRef, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import {
  Alert,
  Button,
  Card,
  Drawer,
  Dropdown,
  Empty,
  Input,
  Modal,
  Segmented,
  Select,
  Spin,
  Tabs,
  Tag,
  Tooltip,
  type MenuProps,
} from 'antd'
import {
  DownOutlined,
  ExclamationCircleOutlined,
  SearchOutlined,
} from '@ant-design/icons'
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
  Sparkles,
  UserCheck,
  ZoomIn,
} from 'lucide-react'
import { KBChunkItem, KBDocDetailItem, KBDocRevisionItem, apiJSON } from '../lib/api'
import { describeParserChannel } from '../lib/parserLabel'
import { findBestHighlightBlockIndex } from '../lib/highlightPassage'
import { computeLineDiff } from '../lib/textDiff'
import RichMarkdown from './RichMarkdown'

interface Props {
  kbId: string
  docId: string | null
  highlightQuery?: string
  canManageDocs?: boolean
  onClose: () => void
  onOpenChunks?: () => void
  onOpenRechunk?: () => void
  onUpdated?: () => void
}

export default function DocumentPreviewDrawer({
  kbId,
  docId,
  highlightQuery,
  canManageDocs = true,
  onClose,
  onOpenChunks,
  onOpenRechunk,
  onUpdated,
}: Props) {
  const { t } = useI18n()
  const { message: readerMessage } = AntApp.useApp()
  const confirmAction = useConfirmAction()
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
  const [activeHighlight, setActiveHighlight] = useState('')
  const [highlightFound, setHighlightFound] = useState<boolean | null>(null)
  const readerScrollRef = useRef<HTMLDivElement>(null)

  const locateHighlightPassage = (queryText: string) => {
    const container = readerScrollRef.current
    const needleRaw = queryText.trim()
    if (!container || !needleRaw) {
      setHighlightFound(false)
      return
    }
    container.querySelectorAll('[data-jump-highlight="true"]').forEach((el) => {
      el.removeAttribute('data-jump-highlight')
      el.classList.remove('bg-amber-100/80', 'ring-2', 'ring-amber-400/70', 'rounded-md', 'px-2', 'py-1')
    })
    const blocks = Array.from(container.querySelectorAll('p, li, h1, h2, h3, h4, tr, td, blockquote, pre'))
    const bestIdx = findBestHighlightBlockIndex(
      blocks.map(el => el.tagName === 'TR' ? Array.from(el.children, cell => cell.textContent).join(' ') : el.textContent || ''),
      needleRaw,
    )
    const matched = bestIdx >= 0 ? blocks[bestIdx] : null
    if (matched) {
      matched.setAttribute('data-jump-highlight', 'true')
      matched.classList.add('bg-amber-100/80', 'ring-2', 'ring-amber-400/70', 'rounded-md', 'px-2', 'py-1')
      matched.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setHighlightFound(true)
    } else {
      setHighlightFound(false)
    }
  }

  const renderedMarkdownBody = useMemo(
    () => <RichMarkdown content={doc?.raw_markdown || '*（该文档暂无文本正文）*'} />,
    [doc?.raw_markdown],
  )

  useEffect(() => {
    setHighlightFound(null)
    setActiveHighlight((highlightQuery || '').trim())
  }, [highlightQuery, docId])

  useEffect(() => {
    if (!doc || tab !== 'markdown' || !activeHighlight) return
    const timer = window.setTimeout(() => locateHighlightPassage(activeHighlight), 120)
    return () => window.clearTimeout(timer)
  }, [doc, tab, activeHighlight])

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

  const headings = Array.isArray(doc?.headings) ? doc!.headings : []
  const images = Array.isArray(doc?.images) ? doc!.images : []

  const dirty = editing && (editDraft !== doc?.raw_markdown || !!editChangeNote.trim())
  const busy = savingEdit
  async function allowDiscard() {
    return !busy && (!dirty || await confirmAction({ title: t('reader.discard'), okText: t('reader.drop'), cancelText: t('reader.keep') }))
  }
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const visibleMarkdown = editing ? editDraft : doc?.raw_markdown
  const protectEdits = dirty || savingEdit
  useEffect(() => {
    if (!protectEdits) return
    // Global navigation unmounts the drawer without calling its close handler.
    function preventNavigation(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || !['k', ','].includes(event.key.toLowerCase())) return
      event.preventDefault()
      if (!event.repeat) readerMessage.info({ key: 'reader-editing', content: t('reader.finish') })
    }
    window.addEventListener('keydown', preventNavigation, true)
    return () => window.removeEventListener('keydown', preventNavigation, true)
  }, [protectEdits, readerMessage, t])

  async function copyMarkdown() {
    if (!visibleMarkdown) return
    const ok = await copyTextReliable(visibleMarkdown)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } else {
      setEditNotice('复制失败：请检查浏览器剪贴板权限')
    }
  }

  function exportMarkdown() {
    if (!doc || !visibleMarkdown) return
    const blob = new Blob([visibleMarkdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const base = (doc.filename || 'document').replace(/\.[^.]+$/, '')
    a.href = url
    a.download = editing ? `${base}.draft.md` : `${base}.md`
    a.click()
    URL.revokeObjectURL(url)
    setEditNotice(t('reader.exported', { file: a.download }))
  }

  async function handleRefreshUrl() {
    if (!doc) return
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
  }

  async function handleAutoTag() {
    if (!doc) return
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

  const moreMenuItems: MenuProps['items'] = [
    ...(visibleMarkdown
      ? [
          {
            key: 'export',
            label: t(editing ? 'reader.exportDraft' : 'reader.export'),
            icon: <Download className="h-3.5 w-3.5" />,
            onClick: exportMarkdown,
          },
        ]
      : []),
    ...(canManageDocs && doc && doc.source_url && !editing
      ? [
          {
            key: 'refresh-url',
            label: refreshingUrl ? '同步网页中...' : '同步源网页原文',
            icon: <RefreshCw className={`h-3.5 w-3.5 ${refreshingUrl ? 'animate-spin' : ''}`} />,
            disabled: refreshingUrl,
            onClick: handleRefreshUrl,
          },
        ]
      : []),
    ...(canManageDocs && doc && !editing
      ? [
          {
            key: 'auto-tag',
            label: autoTagging ? '智能打标中...' : '智能提取标签与摘要',
            icon: <Sparkles className="h-3.5 w-3.5 text-[#0D9468]" />,
            disabled: autoTagging,
            onClick: handleAutoTag,
          },
          {
            key: 'governance',
            label: showGovBar ? '收起制度复核栏' : '设置制度责任人与复核期',
            icon: <CalendarClock className="h-3.5 w-3.5" />,
            onClick: () => {
              setGovOwner(doc.owner_name || '')
              setShowGovBar((v) => !v)
            },
          },
        ]
      : []),
    ...(onOpenChunks || onOpenRechunk ? [{ type: 'divider' as const, key: 'div-chunk' }] : []),
    ...(onOpenChunks
      ? [
          {
            key: 'chunks',
            label: '打开切片管理',
            icon: <Eye className="h-3.5 w-3.5" />,
            onClick: onOpenChunks,
          },
        ]
      : []),
    ...(onOpenRechunk
      ? [
          {
            key: 'rechunk',
            label: '一键重切向量',
            icon: <Scissors className="h-3.5 w-3.5" />,
            onClick: onOpenRechunk,
          },
        ]
      : []),
  ]

  const reviewOverdue = doc?.review_due_at ? new Date(doc.review_due_at).getTime() <= Date.now() : false

  return (
    <>
      <Drawer
        open={Boolean(docId)}
        onClose={async () => { if (await allowDiscard()) onClose() }}
        destroyOnHidden
        size={1060}
        styles={{
          header: { padding: '12px 20px' },
          body: { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
        }}
        title={
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0B7A56]">
              <BookOpen className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span data-i18n-ignore="true" className="truncate text-sm font-semibold text-[#1F2329]">
                  {doc?.filename || '加载文档中...'}
                </span>
                {doc?.parser_used && (() => {
                  const ch = describeParserChannel(doc.parser_used, doc.parser_trace)
                  return (
                    <Tooltip title={ch.tooltip}>
                      <Tag
                        variant="filled"
                        color={ch.isFallback ? 'warning' : 'success'}
                        icon={ch.isFallback ? <ExclamationCircleOutlined /> : undefined}
                        className="m-0 shrink-0 text-[10.5px]"
                      >
                        {ch.label === 'Simple 文本' ? t('kb.plainText') : ch.label}
                      </Tag>
                    </Tooltip>
                  )
                })()}
              </div>
              {doc?.source_path && (
                <div data-i18n-ignore="true" title={doc.source_path} className="mt-0.5 truncate text-[11px] font-normal text-[#8F959E]">
                  {doc.source_path}
                </div>
              )}
              {doc && (
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] font-normal text-[#646A73]">
                  <span>{t('reader.chars', { count: doc.char_count })}</span>
                  <span>·</span>
                  <span>
                    {doc.parent_chunk_count && doc.parent_chunk_count > 0
                      ? `${doc.chunk_count} 切片（${doc.vector_count}/${Math.max(0, doc.chunk_count - doc.parent_chunk_count)} 已向量化 · ${doc.parent_chunk_count} 父段落）`
                      : `${doc.chunk_count} 切片（${doc.vector_count} 已向量化）`}
                  </span>
                  {images.length > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-[#0B7A56]">{images.length} 张归档图</span>
                    </>
                  )}
                  {doc.owner_name && (
                    <>
                      <span>·</span>
                      <span>责任人：{doc.owner_name}</span>
                    </>
                  )}
                  {doc.review_due_at && (
                    <Tag variant="filled" color={reviewOverdue ? 'error' : 'success'} className="m-0 text-[10px]">
                      {reviewOverdue ? '已过复核期' : '下次复核'} {doc.review_due_at.slice(0, 10)}
                    </Tag>
                  )}
                </div>
              )}
            </div>
          </div>
        }
        extra={
          <div className="flex items-center gap-2">
            {canManageDocs && doc && tab === 'markdown' && !editing && (
              <Button
                type="primary"
                size="small"
                icon={<Edit3 className="h-3.5 w-3.5" />}
                onClick={() => {
                  setCopied(false)
                  setEditDraft(doc.raw_markdown || '')
                  setEditing(true)
                  setEditNotice('')
                }}
              >
                {t('reader.edit')}
              </Button>
            )}
            <Button
              size="small"
              icon={copied ? <Check className="h-3.5 w-3.5 text-[#0D9468]" /> : <Copy className="h-3.5 w-3.5" />}
              disabled={!visibleMarkdown}
              onClick={copyMarkdown}
            >
              {t(copied ? 'reader.copied' : editing ? 'reader.copyDraft' : 'reader.copy')}
            </Button>
            {moreMenuItems.length > 0 && (
              <Dropdown menu={{ items: moreMenuItems }} trigger={['click']} placement="bottomRight">
                <Button size="small">
                  <span className="inline-flex items-center gap-1">
                    <span>{t('common.more')}</span>
                    <DownOutlined className="text-[10px]" />
                  </span>
                </Button>
              </Dropdown>
            )}
          </div>
        }
      >
        {/* Fallback diagnostics banner */}
        {doc?.parser_trace?.fallback && (() => {
          const ch = describeParserChannel(doc.parser_used, doc.parser_trace)
          return (
            <Alert
              type="warning"
              banner
              showIcon
              title={`解析渠道已自动回退：原配置「${ch.requestedLabel || doc.parser_trace?.fallback_from || '指定引擎'}」失败，已改用「${ch.label.replace(/^回退→/, '')}」完成解析。`}
              description={
                ch.fallbackReason ? (
                  <span className="break-all font-mono text-[11px]">原因：{ch.fallbackReason}</span>
                ) : undefined
              }
            />
          )
        })()}

        {/* Policy Owner & Review Expiry Governance Bar */}
        {doc && showGovBar && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECEF] bg-[#F6FBF9] px-5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <UserCheck className="h-3.5 w-3.5 text-[#0D9468]" />
              <span className="font-medium text-[#1F2329]">制度治理：</span>
              <Input
                id="doc-gov-owner"
                name="doc_gov_owner"
                aria-label="制度责任人"
                size="small"
                value={govOwner}
                onChange={(e) => setGovOwner(e.target.value)}
                placeholder="责任人（如：行政部-王琳）"
                className="w-44"
              />
              <Select
                id="doc-gov-cycle"
                aria-label="复核周期"
                size="small"
                value={govCycleDays}
                onChange={(v) => setGovCycleDays(Number(v))}
                className="w-36"
                options={[
                  { value: 90, label: '每 90 天复核' },
                  { value: 180, label: '每 180 天复核' },
                  { value: 365, label: '每 365 天复核' },
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="primary"
                size="small"
                loading={savingGov}
                icon={<Check className="h-3 w-3" />}
                onClick={async () => {
                  setSavingGov(true)
                  try {
                    const updated = await apiJSON<any>(
                      `/api/v1/knowledge-bases/${kbId}/documents/${doc.id}/governance`,
                      {
                        method: 'PUT',
                        body: JSON.stringify({
                          owner_name: govOwner.trim(),
                          review_cycle_days: govCycleDays,
                          mark_reviewed: true,
                        }),
                      },
                    )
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
                    setEditNotice(
                      `已记录责任人并标记复核有效，下次复核提醒：${(updated.review_due_at || '').slice(0, 10)}`,
                    )
                    setShowGovBar(false)
                    onUpdated?.()
                  } catch (e: any) {
                    setEditNotice('更新失败：' + (e?.message || '仅限部门主管或管理员'))
                  } finally {
                    setSavingGov(false)
                  }
                }}
              >
                {savingGov ? '保存中...' : `标记已复核（+${govCycleDays} 天）`}
              </Button>
              <Button size="small" type="text" onClick={() => setShowGovBar(false)}>
                收起
              </Button>
            </div>
          </div>
        )}

        {/* Parser Channel & Fallback Trace Strip */}
        {doc?.parser_trace && (() => {
          const tr = doc.parser_trace
          const ch = describeParserChannel(doc.parser_used, tr)
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F8F9FB] px-5 py-2 text-[11px] text-[#646A73]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-[#1F2329]">{t('reader.parser')}</span>
                {tr.requested_engine && (
                  <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                    {t('reader.requested', { name: tr.requested_engine })}
                  </Tag>
                )}
                {tr.requested_engine && <span>→</span>}
                <Tag variant="filled" color={ch.isFallback ? 'warning' : 'success'} className="m-0 text-[10.5px]">
                  {t('reader.used', { name: ch.label === 'Simple 文本' ? t('kb.plainText') : ch.label })}
                </Tag>
                {tr.model_version && (
                  <Tag variant="filled" className="m-0 font-mono text-[10.5px]">
                    模型 {tr.model_version}
                  </Tag>
                )}
                {typeof tr.duration_ms === 'number' && tr.duration_ms > 0 && (
                  <span className="font-mono text-[10.5px]">
                    耗时 {tr.duration_ms >= 1000 ? `${(tr.duration_ms / 1000).toFixed(1)}s` : `${tr.duration_ms}ms`}
                  </span>
                )}
                {images.length > 0 && (
                  <span className="font-mono text-[10.5px] text-[#0B7A56]">抽取插图 {images.length} 张</span>
                )}
              </div>
              {ch.isFallback && tr.fallback_reason && (
                <div className="max-w-xl truncate font-mono text-[10.5px] text-[#B45309]" title={tr.fallback_reason}>
                  回退原因：{tr.fallback_reason}
                </div>
              )}
            </div>
          )
        })()}

        {/* Sub-Navigation Tabs */}
        <div className="border-b border-[#EAECEF] bg-white px-5">
          <Tabs
            size="small"
            activeKey={tab}
            onChange={async (key) => {
              if (!await allowDiscard()) return
              setEditing(false)
              setEditChangeNote('')
              const next = key as typeof tab
              setTab(next)
              if (next === 'chunks' && chunks.length === 0 && !loadingChunks) reloadChunks()
              if (next === 'revisions' && revisions.length === 0 && !loadingRevisions) reloadRevisions()
            }}
            tabBarStyle={{ marginBottom: 0 }}
            items={[
              {
                key: 'markdown',
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5" />
                    <span>{t('reader.full')}</span>
                  </span>
                ),
              },
              {
                key: 'images',
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>{t('reader.images', { count: images.length })}</span>
                  </span>
                ),
              },
              {
                key: 'chunks',
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5" />
                    <span>{t('reader.chunks', { count: doc?.chunk_count ?? chunks.length })}</span>
                  </span>
                ),
              },
              {
                key: 'revisions',
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5" />
                    <span>{t('reader.history', { count: revisions.length })}</span>
                  </span>
                ),
              },
            ]}
          />
        </div>

        {/* Main Reader Body */}
        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-xs text-[#646A73]">
            <Spin />
            <span>正在加载解析文档与多模态图集...</span>
          </div>
        ) : !doc ? (
          <div className="flex flex-1 items-center justify-center">
            <Empty description="未能加载文档内容" />
          </div>
        ) : tab === 'revisions' ? (
          <div className="flex min-h-0 flex-1 bg-[#F5F6F8]">
            {loadingRevisions ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 text-xs text-[#646A73]">
                <Spin />
                <span>正在加载历史版本记录...</span>
              </div>
            ) : revisions.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-8">
                <Empty
                  description={
                    <div className="max-w-md text-xs text-[#646A73]">
                      <div className="font-medium text-[#1F2329]">暂无历史修订快照</div>
                      <div className="mt-1">
                        每次点击右上角「在线编辑」修改制度正文后，系统都会自动保留上一版本快照，支持逐行红绿差异对比与一键回滚重索引。
                      </div>
                    </div>
                  }
                />
              </div>
            ) : (() => {
              const selectedRev = revisions.find((r) => r.id === selectedRevId) || revisions[0]
              const diff = computeLineDiff(selectedRev.content || '', doc.raw_markdown || '')
              return (
                <>
                  <aside className="w-64 shrink-0 overflow-y-auto border-r border-[#EAECEF] bg-white p-3.5">
                    <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-[#1F2329]">
                      <span>历史快照时间线</span>
                      <Tag variant="filled" className="m-0 text-[10px]">
                        共 {revisions.length} 版
                      </Tag>
                    </div>
                    <div className="space-y-1.5">
                      {revisions.map((rev) => {
                        const active = rev.id === selectedRev.id
                        return (
                          <button
                            key={rev.id}
                            type="button"
                            onClick={() => setSelectedRevId(rev.id)}
                            className={`w-full rounded-md border p-2.5 text-left transition ${
                              active
                                ? 'border-[#0D9468] bg-[#F6FBF9]'
                                : 'border-[#EAECEF] bg-white hover:border-[#0D9468]/45'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <Tag variant="filled" color="success" className="m-0 font-mono text-[10px]">
                                v{rev.version_num}
                              </Tag>
                              <span className="text-[10px] text-[#8F959E]">
                                {(rev.created_at || '').slice(0, 16).replace('T', ' ')}
                              </span>
                            </div>
                            <div className="mt-1.5 truncate text-xs font-medium text-[#1F2329]">
                              {rev.change_note || '在线修订前自动快照'}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-[#8F959E]">
                              <span className="truncate">{rev.edited_by_name || rev.edited_by || '管理员'}</span>
                              <span>{rev.char_count} 字</span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </aside>

                  <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F8F9FB] px-5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-[#1F2329]">
                          历史快照 v{selectedRev.version_num} → 当前生效版
                        </span>
                        <Tag variant="filled" color="success" className="m-0 font-mono text-[11px]">
                          +{diff.added} 行
                        </Tag>
                        <Tag variant="filled" color="error" className="m-0 font-mono text-[11px]">
                          -{diff.removed} 行
                        </Tag>
                      </div>
                      <div className="flex items-center gap-2">
                        <Segmented
                          size="small"
                          value={revViewMode}
                          onChange={(v) => setRevViewMode(v as 'diff' | 'preview')}
                          options={[
                            { value: 'diff', label: '逐行对比' },
                            { value: 'preview', label: '历史全文' },
                          ]}
                        />
                        {canManageDocs && (
                          <Button
                            type="primary"
                            size="small"
                            loading={rollingBack}
                            icon={<RotateCcw className="h-3 w-3" />}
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
                          >
                            {rollingBack ? '回滚中...' : `回滚至 v${selectedRev.version_num}`}
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5">
                      {revViewMode === 'preview' ? (
                        <RichMarkdown content={selectedRev.content || '*（无内容）*'} />
                      ) : (
                        <div className="overflow-x-auto rounded-md border border-[#EAECEF] font-mono text-[11.5px] leading-relaxed">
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
                              <span className="w-8 shrink-0 select-none text-right text-[10px] text-[#8F959E]">
                                {row.oldLine ?? ''}
                              </span>
                              <span className="w-8 shrink-0 select-none text-right text-[10px] text-[#8F959E]">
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
          <div className="flex min-h-0 flex-1 flex-col bg-[#F5F6F8]">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECEF] bg-white px-5 py-3">
              <Input
                allowClear
                value={chunkQuery}
                onChange={(e) => setChunkQuery(e.target.value)}
                prefix={<SearchOutlined className="text-[#8F959E]" />}
                placeholder="按切片正文或章节标题筛选..."
                className="max-w-sm flex-1"
              />
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const hasParentChild = chunks.some((c) => c.chunk_type === 'parent' || c.chunk_type === 'child')
                  const opts = hasParentChild
                    ? [
                        { value: 'all', label: '全部切片' },
                        { value: 'parent', label: '父段落' },
                        { value: 'child', label: '子切片' },
                        { value: 'image', label: '含图切片' },
                      ]
                    : [
                        { value: 'all', label: '全部切片' },
                        { value: 'text', label: '纯文本切片' },
                        { value: 'image', label: '含图切片' },
                      ]
                  return (
                    <Segmented
                      size="small"
                      value={chunkTypeFilter}
                      onChange={(v) => setChunkTypeFilter(v as typeof chunkTypeFilter)}
                      options={opts}
                    />
                  )
                })()}
                <Button
                  size="small"
                  loading={loadingChunks}
                  icon={<RefreshCw className="h-3 w-3" />}
                  onClick={reloadChunks}
                >
                  刷新
                </Button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              {loadingChunks ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-xs text-[#646A73]">
                  <Spin />
                  <span>正在加载文档语义切片...</span>
                </div>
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
                    <Card variant="outlined" className="border-[#EAECEF] shadow-none">
                      <Empty description="暂无匹配的语义切片" />
                    </Card>
                  )
                }
                return (
                  <div className="space-y-3">
                    {filtered.map((c) => (
                      <Card key={c.id} size="small" variant="outlined" className="border-[#EAECEF] shadow-none">
                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Tag variant="filled" color="success" className="m-0 font-mono text-[11px]">
                              #{c.chunk_index}
                            </Tag>
                            {c.chunk_type && (
                              <Tag
                                variant="filled"
                                color={
                                  c.chunk_type === 'parent'
                                    ? 'purple'
                                    : c.chunk_type === 'child'
                                      ? 'processing'
                                      : c.chunk_type === 'image'
                                        ? 'error'
                                        : c.chunk_type === 'question'
                                          ? 'warning'
                                          : 'default'
                                }
                                className="m-0 text-[10.5px]"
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
                              </Tag>
                            )}
                            {c.heading_path && (
                              <span className="max-w-md truncate font-medium text-[#1F2329]">§ {c.heading_path}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-[#8F959E]">
                            <span>{c.char_count || (c.content || '').length} 字</span>
                            <Tooltip
                              title={
                                c.chunk_type === 'parent'
                                  ? '父子分层容器：不单独生成向量，由子切片命中后自动回溯完整父段落上下文'
                                  : undefined
                              }
                            >
                              <Tag
                                variant="filled"
                                color={c.chunk_type === 'parent' ? 'purple' : c.has_vector ? 'success' : 'warning'}
                                className="m-0 text-[10.5px]"
                              >
                                {c.chunk_type === 'parent' ? '父块容器' : c.has_vector ? '已向量化' : '待向量化'}
                              </Tag>
                            </Tooltip>
                            <Button
                              size="small"
                              type="text"
                              icon={
                                copiedId === c.id ? (
                                  <Check className="h-3 w-3 text-[#0D9468]" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )
                              }
                              onClick={() => {
                                void copyTextReliable(c.content || '').then((ok) => {
                                  if (ok) {
                                    setCopiedId(c.id)
                                    setTimeout(() => setCopiedId(''), 1200)
                                  }
                                })
                              }}
                            >
                              复制
                            </Button>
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
                              className="group relative block w-full shrink-0 overflow-hidden rounded-md border border-[#EAECEF] bg-[#F8F9FB] p-1.5 text-left transition hover:border-[#0D9468] sm:w-44"
                              title="点击放大对照 VLM 视图说明与 OCR"
                            >
                              <img src={c.image_url} alt={`chunk-${c.chunk_index}`} className="mx-auto max-h-32 rounded object-contain" />
                              <span className="mt-1 block text-center text-[10px] font-medium text-[#0B7A56] opacity-80 group-hover:opacity-100">
                                点击放大双栏对照
                              </span>
                            </button>
                          )}
                          <p className="m-0 min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#374151]">
                            {q
                              ? (c.content || '')
                                  .split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
                                  .map((part, idx) =>
                                    part.toLowerCase() === q ? (
                                      <mark key={idx} className="rounded bg-amber-200/80 px-0.5 text-[#1F2329]">
                                        {part}
                                      </mark>
                                    ) : (
                                      part
                                    ),
                                  )
                              : c.content}
                          </p>
                        </div>
                      </Card>
                    ))}
                  </div>
                )
              })()}
            </div>
          </div>
        ) : tab === 'images' ? (
          <div className="flex min-h-0 flex-1 flex-col bg-[#F5F6F8]">
            {images.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECEF] bg-white px-5 py-3">
                <Input
                  allowClear
                  value={imageQuery}
                  onChange={(e) => setImageQuery(e.target.value)}
                  prefix={<SearchOutlined className="text-[#8F959E]" />}
                  placeholder="按 VLM 图像说明、OCR 文字或章节检索图集..."
                  className="max-w-md flex-1"
                />
                <span className="text-xs text-[#646A73]">
                  共 {images.length} 张归档图（点击任意图片可放大对照 VLM 视图说明）
                </span>
              </div>
            )}
            <div className="flex-1 overflow-y-auto p-5">
              {images.length === 0 ? (
                <Card variant="outlined" className="border-[#EAECEF] shadow-none">
                  <Empty description="本文档暂无抽取或上传的多模态图片（上传含图 PDF/DOCX/独立图片且开启 VLM 图像处理后自动归档至 RustFS）。" />
                </Card>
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
                      <Card
                        key={im.chunk_id}
                        size="small"
                        variant="outlined"
                        className="group overflow-hidden border-[#EAECEF] shadow-none"
                        styles={{ body: { padding: 0 } }}
                      >
                        <button
                          type="button"
                          onClick={() => setLightboxImg(im)}
                          className="relative block w-full bg-[#F8F9FB] p-3 text-left"
                        >
                          <img
                            src={im.image_url}
                            alt={`img-${im.chunk_index}`}
                            className="mx-auto max-h-56 rounded-md object-contain"
                          />
                          <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded bg-black/60 px-2 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" />
                            放大对照
                          </span>
                        </button>
                        <div className="space-y-1.5 border-t border-[#EFEFF2] p-3.5 text-xs">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#646A73]">
                            <Tag variant="filled" color="success" className="m-0 font-mono text-[10.5px]">
                              Chunk #{im.chunk_index}
                            </Tag>
                            <div className="flex items-center gap-1.5">
                              {im.heading_path && <span className="max-w-[160px] truncate">§ {im.heading_path}</span>}
                              <Button
                                size="small"
                                type="text"
                                icon={
                                  copiedId === im.chunk_id ? (
                                    <Check className="h-3 w-3 text-[#0D9468]" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )
                                }
                                onClick={() => {
                                  void copyTextReliable(im.caption || '').then((ok) => {
                                    if (ok) {
                                      setCopiedId(im.chunk_id)
                                      setTimeout(() => setCopiedId(''), 1200)
                                    }
                                  })
                                }}
                              >
                                复制说明
                              </Button>
                            </div>
                          </div>
                          <p className="m-0 line-clamp-5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-[#4E5969]">
                            {im.caption || '（已归档原图；开启知识库「VLM 图像处理」并重解析即可生成视觉语义说明与 OCR）'}
                          </p>
                        </div>
                      </Card>
                    ))}
                  </div>
                )
              })()}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 bg-white">
            {/* Optional Left TOC Outline */}
            {headings.length > 0 && (
              <aside className="hidden w-60 shrink-0 overflow-y-auto border-r border-[#EAECEF] bg-[#F8F9FB] p-4 lg:block">
                <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#1F2329]">
                  <ListTree className="h-3.5 w-3.5 text-[#0D9468]" />
                  <span>文档目录结构 ({headings.length})</span>
                </div>
                <div className="space-y-1">
                  {headings.map((h, i) => (
                    <button
                      key={`${h}-${i}`}
                      type="button"
                      onClick={() => scrollToHeading(h, i)}
                      className={`block w-full truncate rounded-md px-2 py-1 text-left text-[11.5px] transition ${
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
                    <div className="mb-1.5 text-[11px] font-semibold text-[#646A73]">文档标签</div>
                    <div className="flex flex-wrap gap-1">
                      {doc.tags.map((tg) => (
                        <Tag key={tg} variant="filled" color="success" className="m-0 text-[10.5px]">
                          #{tg}
                        </Tag>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            )}

            {/* Right Rendered Markdown / Inline Quick Editor */}
            <div ref={readerScrollRef} className="flex-1 overflow-y-auto p-6">
              {activeHighlight && (
                <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/90 px-3.5 py-2 text-xs text-amber-900">
                  <span className="truncate">
                    {t(highlightFound === null ? 'reader.finding' : highlightFound ? 'reader.found' : 'reader.unmatched')}
                    <strong title={activeHighlight} data-i18n-ignore="true">「{activeHighlight}」</strong>
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="small" onClick={() => locateHighlightPassage(activeHighlight)}>
                      {t('reader.relocate')}
                    </Button>
                    <Button
                      size="small"
                      type="text"
                      onClick={() => {
                        setActiveHighlight('')
                        setHighlightFound(false)
                        readerScrollRef.current?.querySelectorAll('[data-jump-highlight="true"]').forEach((el) => {
                          el.removeAttribute('data-jump-highlight')
                          el.classList.remove('bg-amber-100/80', 'ring-2', 'ring-amber-400/70', 'rounded-md', 'px-2', 'py-1')
                        })
                      }}
                    >
                      {t('reader.clearMark')}
                    </Button>
                  </div>
                </div>
              )}
              {editNotice && (
                <Alert
                  type="success"
                  showIcon
                  closable
                  onClose={() => setEditNotice('')}
                  className="mb-4"
                  title={editNotice}
                />
              )}
              {editing ? (
                <div className="flex h-full flex-col space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#1F2329]">{t('reader.editInfo')}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="doc-edit-change-note"
                        name="doc_change_note"
                        aria-label={t('reader.note')}
                        size="small"
                        value={editChangeNote}
                        onChange={(e) => setEditChangeNote(e.target.value)}
                        placeholder={t('reader.hint')}
                        className="w-56"
                      />
                      <Button size="small" onClick={async () => { if (await allowDiscard()) { setEditing(false); setEditChangeNote('') } }}>
                        取消
                      </Button>
                      <Button
                        type="primary"
                        size="small"
                        loading={savingEdit}
                        disabled={!editDraft.trim()}
                        icon={<Save className="h-3.5 w-3.5" />}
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
                      >
                        {t(savingEdit ? 'reader.saving' : 'reader.save')}
                      </Button>
                    </div>
                  </div>
                  <Input.TextArea
                    id="doc-preview-inline-editor"
                    name="doc_inline_markdown"
                    aria-label={t('reader.body')}
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        // A closing export menu can still intercept the drawer's Escape handler.
                        e.stopPropagation()
                        if (e.nativeEvent.isComposing || e.repeat || e.defaultPrevented) return
                        e.preventDefault()
                        void allowDiscard().then(allowed => { if (allowed) onClose() })
                        return
                      }
                      if (e.nativeEvent.isComposing || e.repeat) return
                      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                        e.preventDefault()
                        const saveBtn = readerScrollRef.current?.querySelector('button.ant-btn-primary') as HTMLButtonElement | null
                        if (saveBtn && !saveBtn.disabled) saveBtn.click()
                      }
                    }}
                    rows={22}
                    className="flex-1 font-mono text-xs leading-relaxed"
                  />
                </div>
              ) : (
                <>
                  {doc.summary && (() => {
                    const cleanSummary = doc.summary
                      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
                      .replace(/!\[[^\]]*\]\([^\s)]*$/g, '')
                      .replace(/\$\^\{[^}]*\}\$/g, '')
                      .replace(/\$\^[^\s$]+\$/g, '')
                      .replace(/\$\\(?:dagger|ddagger|ast|star|diamond|clubsuit|spadesuit)\$/g, '')
                      .replace(/^[-*•]\s*$/, '')
                      .replace(/\s+/g, ' ')
                      .trim()
                    if (!cleanSummary || cleanSummary === '-' || cleanSummary === '*') return null
                    return (
                      <Alert
                        type="success"
                        showIcon
                        className="mb-5"
                        title={t('reader.summary')}
                        description={<span className="text-xs leading-relaxed">{cleanSummary}</span>}
                      />
                    )
                  })()}
                  {renderedMarkdownBody}
                </>
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* Global Side-by-Side Image Lightbox */}
      <Modal
        open={Boolean(lightboxImg)}
        onCancel={() => setLightboxImg(null)}
        destroyOnHidden
        footer={null}
        width={960}
        styles={{ body: { padding: 0 } }}
        title={
          lightboxImg ? (
            <div className="flex items-center justify-between gap-2 pr-6">
              <div className="flex min-w-0 items-center gap-2">
                <Tag variant="filled" color="success" className="m-0 font-mono text-xs">
                  Chunk #{lightboxImg.chunk_index}
                </Tag>
                {lightboxImg.heading_path && (
                  <span className="truncate text-xs font-normal text-[#646A73]" title={lightboxImg.heading_path}>
                    § {lightboxImg.heading_path}
                  </span>
                )}
              </div>
              <Button size="small" href={lightboxImg.image_url} target="_blank" rel="noreferrer">
                新窗口原图
              </Button>
            </div>
          ) : null
        }
      >
        {lightboxImg && (
          <div className="grid max-h-[75vh] overflow-hidden md:grid-cols-12">
            <div className="flex items-center justify-center bg-[#111827] p-4 md:col-span-7">
              <img
                src={lightboxImg.image_url}
                alt={`lightbox-${lightboxImg.chunk_index}`}
                className="max-h-[68vh] max-w-full rounded-md object-contain"
              />
            </div>
            <div className="flex max-h-[75vh] flex-col overflow-y-auto border-l border-[#EAECEF] bg-white p-4 text-xs leading-relaxed text-[#374151] md:col-span-5">
              <div className="mb-2 font-semibold text-[#1F2329]">VLM 视觉语义理解与 OCR 说明</div>
              <p className="m-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {lightboxImg.caption || '暂无视觉说明（开启知识库「图像处理」VLM 模型并点击重新解析即可自动生成）。'}
              </p>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}
