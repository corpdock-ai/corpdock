import { useEffect, useState } from 'react'
import { Download, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react'

interface ImageLightboxProps {
  src: string
  alt?: string
  onClose: () => void
  onDownload?: () => void
}

export default function ImageLightbox({ src, alt, onClose, onDownload }: ImageLightboxProps) {
  const [scale, setScale] = useState(1)
  const [rotation, setRotation] = useState(0)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === '+' || e.key === '=') setScale((s) => Math.min(3, +(s + 0.25).toFixed(2)))
      else if (e.key === '-') setScale((s) => Math.max(0.5, +(s - 0.25).toFixed(2)))
      else if (e.key === '0') {
        setScale(1)
        setRotation(0)
      } else if (e.key.toLowerCase() === 'r') {
        setRotation((r) => (r + 90) % 360)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={alt || '图片预览'}
      onClick={onClose}
    >
      {/* Top bar */}
      <div
        className="pointer-events-auto fixed top-4 right-5 left-5 flex items-center justify-between gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="max-w-[70vw] truncate rounded-full bg-black/45 px-3.5 py-1.5 text-xs font-medium text-white/90 backdrop-blur-md">
          {alt || '图片预览'}
        </div>
        <button
          type="button"
          onClick={onClose}
          title="关闭 (Esc)"
          aria-label="关闭图片预览"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white/90 backdrop-blur-md transition hover:bg-black/65"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* Image stage */}
      <div
        className="flex max-h-[82vh] max-w-[92vw] items-center justify-center overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onWheel={(e) => {
          e.preventDefault()
          const delta = e.deltaY < 0 ? 0.15 : -0.15
          setScale((s) => Math.max(0.5, Math.min(3, +(s + delta).toFixed(2))))
        }}
      >
        <img
          src={src}
          alt={alt || '图片预览'}
          style={{
            transform: `scale(${scale}) rotate(${rotation}deg)`,
          }}
          className="max-h-[80vh] max-w-[88vw] rounded-xl object-contain shadow-2xl transition-transform duration-150 select-none"
          draggable={false}
        />
      </div>

      {/* Floating WeKnora-style toolbar */}
      <div
        className="fixed bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/12 bg-[#18181B]/85 px-2.5 py-1.5 text-xs text-white/90 shadow-xl backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setScale((s) => Math.max(0.5, +(s - 0.25).toFixed(2)))}
          title="缩小 (-)"
          aria-label="缩小"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-white/15"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setScale(1)
            setRotation(0)
          }}
          title="还原大小 (0)"
          className="min-w-[44px] rounded-full px-2 py-1 text-center font-mono text-[11px] transition hover:bg-white/15"
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          type="button"
          onClick={() => setScale((s) => Math.min(3, +(s + 0.25).toFixed(2)))}
          title="放大 (+)"
          aria-label="放大"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-white/15"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <span className="mx-1 h-3.5 w-px bg-white/15" />
        <button
          type="button"
          onClick={() => setRotation((r) => (r + 90) % 360)}
          title="顺时针旋转 90° (R)"
          aria-label="旋转"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-white/15"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        {onDownload ? (
          <>
            <span className="mx-1 h-3.5 w-px bg-white/15" />
            <button
              type="button"
              onClick={onDownload}
              title="下载原图"
              aria-label="下载原图"
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition hover:bg-white/15"
            >
              <Download className="h-3.5 w-3.5" />
              下载
            </button>
          </>
        ) : (
          <>
            <span className="mx-1 h-3.5 w-px bg-white/15" />
            <a
              href={src}
              download={alt || 'image'}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition hover:bg-white/15"
            >
              <Download className="h-3.5 w-3.5" />
              下载
            </a>
          </>
        )}
      </div>
    </div>
  )
}
