import { useEffect, useState } from 'react'
import { ArrowUpRight, Eye, FileText, Image as ImageIcon, RefreshCw, Search, X } from 'lucide-react'
import { apiJSON } from '../lib/api'
import { paginateItems } from '../lib/pagination'
import ImageLightbox from './ImageLightbox'
import { Pagination } from './ui'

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
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)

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

  return (
    <div className="space-y-4">
      {/* Slim single-row gallery toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-[#71717A]">
          <span className="font-semibold text-[#18181B]">图片画廊</span>
          <span>·</span>
          <span>{items.length} 张图表与插图</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
            <input
              id="kb-gallery-search"
              name="kb_gallery_search"
              aria-label="筛选图片说明或来源文档"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              placeholder="搜索文件名或图注..."
              className="h-8 w-56 rounded-lg border border-black/[0.09] bg-white pl-8 pr-7 text-xs text-[#18181B] outline-none transition focus:border-[#0D9468]"
            />
            {keyword && (
              <button
                type="button"
                aria-label="清空图片筛选"
                onClick={() => {
                  setKeyword('')
                  setPage(1)
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A1A1AA] hover:text-[#18181B]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={loadImages}
            title="刷新画廊"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/[0.09] bg-white text-[#52525B] transition hover:border-[#0D9468] hover:text-[#0B7A56]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-black/[0.06] bg-white py-20 text-center text-xs text-[#8E95A2]">
          正在加载图片画廊...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/[0.1] bg-white py-20 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F4F5F7] text-[#8E95A2]">
            <ImageIcon className="h-5 w-5" />
          </div>
          <div className="mt-3 text-sm font-medium text-[#18181B]">
            {items.length === 0 ? '暂无提取的图片与图表' : '没有匹配的图片'}
          </div>
          <p className="mt-1 text-xs text-[#8E95A2]">
            上传带图表的 PDF、Word 或图片文件后，图片会自动归档于此并支持图文溯源。
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {paged.items.map((it) => {
              const caption = cleanGalleryCaption(it.caption)
              return (
                <div
                  key={it.id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-black/[0.07] bg-white transition hover:border-[#0D9468]/40 hover:shadow-[0_6px_20px_rgba(16,24,40,0.06)]"
                >
                  <button
                    type="button"
                    onClick={() => setLightbox({ src: it.image_url, alt: it.filename })}
                    className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-[#F7F8FA] p-3"
                    title="点击查看大图"
                  >
                    <img
                      src={it.image_url}
                      alt={caption || it.filename}
                      loading="lazy"
                      className="max-h-full max-w-full cursor-zoom-in rounded-lg object-contain transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[10.5px] font-medium text-white opacity-0 backdrop-blur-xs transition group-hover:opacity-100">
                      <Eye className="h-3 w-3" />
                      查看大图
                    </span>
                  </button>

                  <div className="flex flex-1 flex-col justify-between p-3.5 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 font-medium text-[#18181B]">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                        <span className="truncate" title={it.filename}>
                          {it.filename}
                        </span>
                      </div>
                      {caption && (
                        <p className="line-clamp-2 text-[11.5px] leading-relaxed text-[#52525B]">{caption}</p>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-black/[0.05] pt-2.5 text-[11px] text-[#8E95A2]">
                      <span>{new Date(it.created_at).toLocaleDateString()}</span>
                      {onOpenDocument && it.document_id && (
                        <button
                          type="button"
                          onClick={() => onOpenDocument(it.document_id)}
                          className="inline-flex items-center gap-0.5 font-medium text-[#0B7A56] transition hover:underline"
                        >
                          查看原文
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {filtered.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-black/[0.06] bg-white">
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

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  )
}
