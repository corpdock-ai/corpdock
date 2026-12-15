import { useEffect, useRef, useState } from 'react'
import { Alert, Spin } from 'antd'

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
    <div className="relative h-full w-full overflow-auto bg-[#F5F6F8]">
      {loading && (
        <div className="flex h-48 items-center justify-center gap-2.5 text-xs text-[#646A73]">
          <Spin size="small" />
          <span>正在渲染文档{filename ? `：${filename}` : ''}...</span>
        </div>
      )}
      {error && (
        <div className="p-6">
          <Alert
            type="error"
            showIcon
            title="Word 预览暂不可用"
            description={`${error}，请点击右上角下载到本地查看。`}
          />
        </div>
      )}
      <div ref={containerRef} className="docx-preview-stage min-h-full" />
    </div>
  )
}
