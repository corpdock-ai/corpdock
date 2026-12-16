import { useEffect, useState } from 'react'
import { copyTextReliable } from '../lib/clipboard'
import { Button, Empty, Input, Modal, Space, Spin, Tag, Tooltip } from 'antd'
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileText,
  RefreshCw,
  Search,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { apiJSON } from '../lib/api'
import { paginateItems } from '../lib/pagination'
import { FilterToolbar, Pagination } from './ui'

interface GalleryItem {
  id: string
  document_id: string
  filename: string
  heading_path?: string
  image_url: string
  caption: string
  created_at: string
}

interface Props {
  kbId: string
  onOpenDocument?: (docId: string) => void
}

function cleanGalleryCaption(raw?: string): string {
  if (!raw) return ''
  return raw
    .replace(/^【文档插图[:：][^】]*】\s*/g, '')
    .replace(/^视觉语义[:：]\s*/g, '')
    .trim()
}

export default function KBImageGalleryPanel({ kbId, onOpenDocument }: Props) {
  const [items, setItems] = useState<GalleryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(12)
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null)
  const [zoom, setZoom] = useState(1)
  const [copiedId, setCopiedId] = useState('')

  async function loadImages() {
    if (!kbId) return
    setLoading(true)
    try {
      const res = await apiJSON<{ items: GalleryItem[] }>(`/api/v1/knowledge-bases/${kbId}/images`)
      setItems(res.items || [])
    } catch {
      setItems([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setPage(1)
    loadImages()
  }, [kbId])

  const q = keyword.trim().toLowerCase()
  const filtered = items.filter(
    (it) =>
      !q ||
      it.filename.toLowerCase().includes(q) ||
      (it.caption || '').toLowerCase().includes(q) ||
      (it.heading_path || '').toLowerCase().includes(q),
  )
  const paged = paginateItems(filtered, page, pageSize)
  const activeItem = lightboxIdx !== null ? filtered[lightboxIdx] || null : null

  useEffect(() => {
    if (lightboxIdx === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        setLightboxIdx((i) => (i !== null && i > 0 ? i - 1 : i))
        setZoom(1)
      } else if (e.key === 'ArrowRight') {
        setLightboxIdx((i) => (i !== null && i < filtered.length - 1 ? i + 1 : i))
        setZoom(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxIdx, filtered.length])

  return (
    <div className="space-y-3">
      <FilterToolbar
        className="mb-0"
        left={
          <Space size={8}>
            <span className="text-xs font-semibold text-[#1F2329]">图片画廊</span>
            <Tag variant="filled" className="m-0 text-[11px]">
              {items.length} 张图表与插图
            </Tag>
          </Space>
        }
        right={
          <>
            <Input
              id="kb-gallery-search"
              name="kb_gallery_search"
              aria-label="筛选图片说明或来源文档"
              allowClear
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              prefix={<Search className="h-3.5 w-3.5 text-[#8F959E]" />}
              placeholder="搜索文件名或图注..."
              className="w-56"
            />
            <Tooltip title="刷新画廊">
              <Button
                onClick={loadImages}
                icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
              />
            </Tooltip>
          </>
        }
      />

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-black/[0.07] bg-white py-16 text-xs text-[#646A73]">
          <Spin />
          <span>正在加载图片画廊...</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#EAECEF] bg-white py-14">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <div className="space-y-1">
                <div className="text-xs font-medium text-[#1F2329]">
                  {items.length === 0 ? '暂无提取的图片与图表' : '没有匹配的图片'}
                </div>
                <div className="text-[11px] text-[#8F959E]">
                  上传带图表的 PDF、Word 或图片文件后，图片会自动归档于此并支持图文溯源。
                </div>
              </div>
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {paged.items.map((it, idxOnPage) => {
              const caption = cleanGalleryCaption(it.caption)
              const globalIdx = (paged.page - 1) * paged.pageSize + idxOnPage
              return (
                <div
                  key={it.id}
                  className="dock-tile group flex flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white transition hover:border-[#0D9468]/45"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1)
                      setLightboxIdx(globalIdx)
                    }}
                    className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-[#F8F9FB] p-3"
                    title="点击查看大图与 VLM 完整视觉说明"
                  >
                    <img
                      src={it.image_url}
                      alt={caption || it.filename}
                      width={640}
                      height={400}
                      loading="lazy"
                      className="max-h-full max-w-full cursor-zoom-in rounded-md object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                    <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-black/65 px-2 py-0.5 text-[10.5px] font-medium text-white opacity-0 transition group-hover:opacity-100">
                      <Eye className="h-3 w-3" />
                      图文详情
                    </span>
                  </button>

                  <div className="flex flex-1 flex-col justify-between p-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 font-medium text-[#1F2329]">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                        <span className="truncate" title={it.filename}>
                          {it.filename}
                        </span>
                      </div>
                      {caption && (
                        <p className="m-0 line-clamp-2 text-[11.5px] leading-relaxed text-[#646A73]">{caption}</p>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-center justify-between border-t border-[#F0F1F3] pt-2 text-[11px] text-[#8F959E]">
                      <span>{new Date(it.created_at).toLocaleDateString()}</span>
                      {onOpenDocument && it.document_id && (
                        <Button
                          type="link"
                          size="small"
                          className="h-auto px-0 text-[11px]"
                          onClick={() => onOpenDocument(it.document_id)}
                        >
                          查看原文
                          <ArrowUpRight className="ml-0.5 inline h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {filtered.length > 0 && (
            <div className="overflow-hidden rounded-2xl border border-black/[0.07] bg-white">
              <Pagination
                total={paged.total}
                page={paged.page}
                pageSize={paged.pageSize}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size)
                  setPage(1)
                }}
                pageSizeOptions={[12, 24, 48]}
                compact
                unit="张图片"
              />
            </div>
          )}
        </div>
      )}

      {/* Dual-Pane Gallery Lightbox */}
      <Modal
        open={Boolean(activeItem && lightboxIdx !== null)}
        onCancel={() => setLightboxIdx(null)}
        footer={null}
        destroyOnHidden
        width={960}
        styles={{ body: { padding: 0 } }}
      >
        {activeItem && lightboxIdx !== null && (
          <div className="grid max-h-[85vh] overflow-hidden rounded-lg md:grid-cols-12">
            {/* Left: Dark zoomable canvas */}
            <div className="relative flex min-h-[340px] flex-col items-center justify-center overflow-hidden bg-[#111827] p-4 md:col-span-7">
              <div className="flex max-h-[70vh] w-full items-center justify-center overflow-auto">
                <img
                  src={activeItem.image_url}
                  alt={activeItem.filename}
                  style={{ transform: `scale(${zoom})` }}
                  className="max-h-[66vh] max-w-full rounded-md object-contain transition-transform duration-150"
                />
              </div>
              {lightboxIdx > 0 && (
                <Button
                  shape="circle"
                  size="small"
                  aria-label="上一张图片"
                  icon={<ChevronLeft className="h-4 w-4" />}
                  onClick={() => {
                    setLightboxIdx(lightboxIdx - 1)
                    setZoom(1)
                  }}
                  className="absolute left-3 top-1/2 -translate-y-1/2 border-none bg-black/60 text-white hover:bg-black/80"
                />
              )}
              {lightboxIdx < filtered.length - 1 && (
                <Button
                  shape="circle"
                  size="small"
                  aria-label="下一张图片"
                  icon={<ChevronRight className="h-4 w-4" />}
                  onClick={() => {
                    setLightboxIdx(lightboxIdx + 1)
                    setZoom(1)
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 border-none bg-black/60 text-white hover:bg-black/80"
                />
              )}
              <div className="mt-3 flex items-center gap-1.5 rounded-md bg-black/65 px-2.5 py-1 text-[11px] text-white/90">
                <button
                  type="button"
                  aria-label="缩小"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="rounded p-1 hover:bg-white/15"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[44px] text-center font-mono">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  aria-label="放大"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="rounded p-1 hover:bg-white/15"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <span className="mx-1 h-3 w-px bg-white/20" />
                <a
                  href={activeItem.image_url}
                  download={activeItem.filename}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-white/90 hover:bg-white/15"
                >
                  <Download className="h-3 w-3" />
                  下载
                </a>
                <span className="mx-1 h-3 w-px bg-white/20" />
                <span className="font-mono text-white/70">
                  {lightboxIdx + 1} / {filtered.length}
                </span>
              </div>
            </div>

            {/* Right: VLM Visual Explanation + Metadata */}
            <div className="flex max-h-[82vh] flex-col justify-between bg-white p-5 md:col-span-5">
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="border-b border-[#EAECEF] pb-3 pr-6">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-[#1F2329]">
                    <FileText className="h-4 w-4 shrink-0 text-[#0D9468]" />
                    <span className="truncate" title={activeItem.filename}>
                      {activeItem.filename}
                    </span>
                  </div>
                  {activeItem.heading_path && (
                    <div className="mt-1 truncate text-[11px] text-[#646A73]">{activeItem.heading_path}</div>
                  )}
                </div>

                <div className="mt-3 flex min-h-0 flex-1 flex-col">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B7A56]">
                      <Sparkles className="h-3.5 w-3.5" />
                      多模态视觉语义说明 (VLM / OCR)
                    </span>
                    {cleanGalleryCaption(activeItem.caption) && (
                      <Button
                        size="small"
                        icon={<Copy className="h-3 w-3" />}
                        onClick={() => {
                          void copyTextReliable(cleanGalleryCaption(activeItem.caption)).then((ok) => {
                            if (ok) {
                              setCopiedId(activeItem.id)
                              setTimeout(() => setCopiedId(''), 1800)
                            }
                          })
                        }}
                      >
                        {copiedId === activeItem.id ? '已复制' : '复制说明'}
                      </Button>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-3.5 text-xs leading-relaxed text-[#1F2329]">
                    {cleanGalleryCaption(activeItem.caption) ||
                      '（该图片尚未生成视觉说明；在知识库设置中启用图像处理 VLM 模型并重新解析即可自动补充图注。）'}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#EAECEF] pt-3 text-[11px] text-[#646A73]">
                <span>归档日期：{new Date(activeItem.created_at).toLocaleDateString()}</span>
                {onOpenDocument && activeItem.document_id && (
                  <Button
                    type="primary"
                    size="small"
                    onClick={() => {
                      const docId = activeItem.document_id
                      setLightboxIdx(null)
                      onOpenDocument(docId)
                    }}
                  >
                    打开原文预览
                    <ArrowUpRight className="ml-0.5 inline h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
