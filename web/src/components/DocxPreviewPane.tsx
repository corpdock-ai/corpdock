import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

interface DocxPreviewPaneProps {
  data: Blob | ArrayBuffer
  filename?: string
}

export default function DocxPreviewPane({ data, filename }: DocxPreviewPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    async function render() {
      if (!containerRef.current) return
      setLoading(true)
      setError('')
      containerRef.current.innerHTML = ''
      try {
        const mod = await import('docx-preview')
        if (cancelled || !containerRef.current) return
        await mod.renderAsync(data, containerRef.current, undefined, {
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          breakPages: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
        })
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '文档渲染失败')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void render()
    return () => {
      cancelled = true
    }
  }, [data])

  return (
    <div className="relative h-full w-full overflow-auto bg-[#F4F5F7]">
      {loading && (
        <div className="flex h-48 items-center justify-center gap-2 text-xs text-[#71717A]">
          <Loader2 className="h-4 w-4 animate-spin text-[#0D9468]" />
          正在渲染文档{filename ? `：${filename}` : ''}...
        </div>
      )}
      {error && (
        <div className="m-6 rounded-xl border border-[#FEE2E2] bg-white p-5 text-center text-xs text-[#991B1B]">
          Word 预览暂不可用（{error}），请点击右上角下载到本地查看。
        </div>
      )}
      <div ref={containerRef} className="docx-preview-stage min-h-full" />
    </div>
  )
}
