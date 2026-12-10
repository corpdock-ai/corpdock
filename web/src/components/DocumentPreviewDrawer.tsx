import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  Copy,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers,
  ListTree,
  Scissors,
  X,
} from 'lucide-react'
import { KBDocDetailItem, apiJSON } from '../lib/api'
import RichMarkdown from './RichMarkdown'

interface Props {
  kbId: string
  docId: string | null
  onClose: () => void
  onOpenChunks?: () => void
  onOpenRechunk?: () => void
}

export default function DocumentPreviewDrawer({
  kbId,
  docId,
  onClose,
  onOpenChunks,
  onOpenRechunk,
}: Props) {
  const [doc, setDoc] = useState<KBDocDetailItem | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'markdown' | 'images'>('markdown')
  const [copied, setCopied] = useState(false)
  const [activeHeadingIdx, setActiveHeadingIdx] = useState<number | null>(null)
  const readerScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!docId) {
      setDoc(null)
      return
    }
    setLoading(true)
    setTab('markdown')
    setActiveHeadingIdx(null)
    apiJSON<KBDocDetailItem>(`/api/v1/knowledge-bases/${kbId}/documents/${docId}`)
      .then((res) => setDoc(res))
      .catch(() => setDoc(null))
      .finally(() => setLoading(false))
  }, [kbId, docId])

  useEffect(() => {
    if (!docId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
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
                {doc?.parser_used && (
                  <span className="shrink-0 rounded bg-[#F5F6F8] px-2 py-0.5 font-mono text-[10px] text-[#4E5969]">
                    {doc.parser_used}
                  </span>
                )}
              </div>
              {doc && (
                <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-[11px] text-[#86909C]">
                  <span>{doc.char_count} 字符</span>
                  <span>·</span>
                  <span>
                    {doc.chunk_count} 切片（{doc.vector_count} 已向量化）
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
                      <span className="font-mono text-[10px]">RustFS 原件已归档</span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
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
        ) : tab === 'images' ? (
          <div className="flex-1 overflow-y-auto bg-[#FAFAFA] p-6">
            {images.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#EAECEF] bg-white py-20 text-center text-xs text-[#86909C]">
                本文档暂无抽取或上传的多模态图片（上传含图 PDF/DOCX/独立图片且开启 VLM 图像处理后自动归档至 RustFS）。
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {images.map((im) => (
                  <div
                    key={im.chunk_id}
                    className="overflow-hidden rounded-xl border border-[#EAECEF] bg-white"
                  >
                    <a href={im.image_url} target="_blank" rel="noreferrer" className="block bg-[#FAFAFA] p-3">
                      <img
                        src={im.image_url}
                        alt={`img-${im.chunk_index}`}
                        className="mx-auto max-h-56 rounded-lg object-contain"
                      />
                    </a>
                    <div className="space-y-1 border-t border-[#F2F3F5] p-3.5 text-xs">
                      <div className="flex items-center justify-between text-[11px] text-[#86909C]">
                        <span className="font-mono font-semibold text-[#0B7A56]">Chunk #{im.chunk_index}</span>
                        {im.heading_path && <span className="truncate">§ {im.heading_path}</span>}
                      </div>
                      <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-[#4E5969]">
                        {im.caption}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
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

            {/* Right Rendered Markdown */}
            <div ref={readerScrollRef} className="flex-1 overflow-y-auto p-7">
              {doc.summary && (
                <div className="mb-5 rounded-xl border border-[#C5E6D8] bg-[#EEF7F3]/45 px-4 py-3 text-xs leading-relaxed text-[#14532D]">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold text-[#0B7A56]">
                    <Layers className="h-3.5 w-3.5" />
                    自动摘要
                  </div>
                  {doc.summary}
                </div>
              )}
              <RichMarkdown content={doc.raw_markdown || '*（该文档暂无文本正文）*'} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
