import { useEffect, useState } from 'react'
import { Button, Tooltip } from 'antd'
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
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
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
        <div className="max-w-[70vw] truncate rounded-md bg-black/55 px-3 py-1.5 text-xs font-medium text-white/95 backdrop-blur-md">
          {alt || '图片预览'}
        </div>
        <Tooltip title="关闭 (Esc)">
          <Button
            type="text"
            aria-label="关闭图片预览"
            onClick={onClose}
            icon={<X className="h-4 w-4 text-white" />}
            className="flex h-8 w-8 items-center justify-center rounded-md bg-black/55 text-white hover:!bg-black/75 hover:!text-white"
          />
        </Tooltip>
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
          className="max-h-[80vh] max-w-[88vw] select-none rounded-lg object-contain shadow-2xl transition-transform duration-150"
          draggable={false}
        />
      </div>

      {/* Crisp Floating Lightbox Toolbar */}
      <div
        className="fixed bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-white/15 bg-[#1F2329]/90 px-2 py-1.5 text-xs text-white/90 shadow-xl backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        <Tooltip title="缩小 (-)">
          <Button
            type="text"
            size="small"
            aria-label="缩小"
            onClick={() => setScale((s) => Math.max(0.5, +(s - 0.25).toFixed(2)))}
            icon={<ZoomOut className="h-3.5 w-3.5 text-white/90" />}
            className="text-white hover:!bg-white/15 hover:!text-white"
          />
        </Tooltip>
        <Tooltip title="还原大小 (0)">
          <Button
            type="text"
            size="small"
            onClick={() => {
              setScale(1)
              setRotation(0)
            }}
            className="min-w-[48px] font-mono text-[11px] text-white/90 hover:!bg-white/15 hover:!text-white"
          >
            {Math.round(scale * 100)}%
          </Button>
        </Tooltip>
        <Tooltip title="放大 (+)">
          <Button
            type="text"
            size="small"
            aria-label="放大"
            onClick={() => setScale((s) => Math.min(3, +(s + 0.25).toFixed(2)))}
            icon={<ZoomIn className="h-3.5 w-3.5 text-white/90" />}
            className="text-white hover:!bg-white/15 hover:!text-white"
          />
        </Tooltip>

        <span className="mx-1 h-3.5 w-px bg-white/20" />

        <Tooltip title="顺时针旋转 90° (R)">
          <Button
            type="text"
            size="small"
            aria-label="旋转"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            icon={<RotateCw className="h-3.5 w-3.5 text-white/90" />}
            className="text-white hover:!bg-white/15 hover:!text-white"
          />
        </Tooltip>

        <span className="mx-1 h-3.5 w-px bg-white/20" />

        {onDownload ? (
          <Button
            type="text"
            size="small"
            aria-label="下载原图"
            onClick={onDownload}
            icon={<Download className="h-3.5 w-3.5 text-white/90" />}
            className="text-xs text-white/90 hover:!bg-white/15 hover:!text-white"
          >
            下载
          </Button>
        ) : (
          <Button
            type="text"
            size="small"
            href={src}
            download={alt || 'image'}
            icon={<Download className="h-3.5 w-3.5 text-white/90" />}
            className="text-xs text-white/90 hover:!bg-white/15 hover:!text-white"
          >
            下载
          </Button>
        )}
      </div>
    </div>
  )
}
