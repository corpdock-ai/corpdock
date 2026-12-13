import { useEffect, useState } from 'react'
import { Eye, FileText, Image as ImageIcon, RefreshCw, Search } from 'lucide-react'
import { apiJSON } from '../lib/api'
import ImageLightbox from './ImageLightbox'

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

export default function KBImageGalleryPanel({ kbId, onOpenDocument }: Props) {
  const [items, setItems] = useState<GalleryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [keyword, setKeyword] = useState('')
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[#71717A]">
          集中浏览本知识库文档中提取的图表与插图（共 {items.length} 张），点击图片可放大查看或直达原文。
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]" />
            <input
              id="kb-gallery-search"
              name="kb_gallery_search"
              aria-label="筛选图片说明或来源文档"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="按文件名或图注筛选..."
              className="h-8 w-48 rounded-lg border border-black/[0.09] bg-white pl-8 pr-2.5 text-xs text-[#18181B] outline-none focus:border-[#0D9468]"
            />
          </div>
          <button
            type="button"
            onClick={loadImages}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-black/[0.09] bg-white px-2.5 text-xs text-[#52525B] hover:bg-[#F4F5F7]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-black/[0.07] bg-white py-16 text-center text-xs text-[#8E95A2]">
          正在加载图片资料...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/[0.12] bg-white py-14 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F4F5F7] text-[#8E95A2]">
            <ImageIcon className="h-5 w-5" />
          </div>
          <div className="mt-3 text-sm font-medium text-[#18181B]">
            {items.length === 0 ? '本知识库暂无提取的图片资料' : '没有匹配的图片'}
          </div>
          <p className="mt-1 text-xs text-[#8E95A2]">
            上传包含图表的 PDF、Word 或直接上传图片文件后，图片会自动归档到这里并支持图文检索。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((it) => (
            <div
              key={it.id}
              className="group flex flex-col overflow-hidden rounded-xl border border-black/[0.08] bg-white transition hover:border-[#0D9468]/45 hover:shadow-sm"
            >
              <button
                type="button"
                onClick={() => setLightbox({ src: it.image_url, alt: `${it.filename}` })}
                className="relative flex h-44 w-full items-center justify-center overflow-hidden bg-[#F8F9FA] p-2"
                title="点击查看大图"
              >
                <img
                  src={it.image_url}
                  alt={it.caption || it.filename}
                  loading="lazy"
                  className="max-h-full max-w-full cursor-zoom-in rounded-lg object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                />
                <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
                  <Eye className="h-3 w-3" />
                  放大
                </span>
              </button>
              <div className="flex flex-1 flex-col justify-between p-3.5 text-xs">
                <div>
                  <div className="flex items-center gap-1.5 font-medium text-[#18181B]">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                    <span className="truncate">{it.filename}</span>
                  </div>
                  {it.heading_path && (
                    <div className="mt-0.5 truncate text-[10.5px] text-[#8E95A2]">章节：{it.heading_path}</div>
                  )}
                  {it.caption && (
                    <p className="mt-2 line-clamp-3 text-[11.5px] leading-relaxed text-[#52525B]">{it.caption}</p>
                  )}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-black/[0.05] pt-2.5 text-[11px] text-[#8E95A2]">
                  <span>{new Date(it.created_at).toLocaleDateString()}</span>
                  {onOpenDocument && it.document_id && (
                    <button
                      type="button"
                      onClick={() => onOpenDocument(it.document_id)}
                      className="font-medium text-[#0B7A56] hover:underline"
                    >
                      查看原文档 →
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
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
