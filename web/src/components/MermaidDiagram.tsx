import { useEffect, useId, useState } from 'react'
import { Code2, Copy, Check, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react'

let mermaidPromise: Promise<typeof import('mermaid')['default']> | null = null

async function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => {
      const m = mod.default
      m.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: 'base',
        themeVariables: {
          primaryColor: '#E6F4EE',
          primaryTextColor: '#1D2129',
          primaryBorderColor: '#047857',
          lineColor: '#4E5969',
          secondaryColor: '#F7F8FA',
          tertiaryColor: '#ECFDF5',
          fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif',
          fontSize: '13px',
        },
        flowchart: { curve: 'basis', htmlLabels: false },
      })
      return m
    })
  }
  return mermaidPromise
}

interface Props {
  chart: string
}

export default function MermaidDiagram({ chart }: Props) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')
  const [showSource, setShowSource] = useState(false)
  const [copied, setCopied] = useState(false)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    let cancelled = false
    async function renderChart() {
      const cleaned = chart.trim()
      if (!cleaned) return
      const renderId = `cd-mmd-${reactId}-${Date.now().toString(36)}`
      try {
        const mermaid = await loadMermaid()
        const res = await mermaid.render(renderId, cleaned)
        if (!cancelled) {
          setSvg(res.svg)
          setError('')
        }
      } catch (e: any) {
        // Guard against Mermaid injecting orphan error containers into document.body
        document.getElementById(`d${renderId}`)?.remove()
        document.getElementById(renderId)?.remove()
        if (!cancelled) {
          setSvg('')
          setError(e?.message || 'Mermaid 语法解析失败')
        }
      }
    }
    renderChart()
    return () => {
      cancelled = true
    }
  }, [chart, reactId])

  function copyCode() {
    navigator.clipboard?.writeText(chart).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xs">
      <div className="flex items-center justify-between border-b border-[#F2F3F5] bg-[#F7F8FA] px-3 py-1.5 text-[11px] text-[#4E5969]">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#1D2129]">
          <span className="h-2 w-2 rounded-full bg-[#047857]" />
          Mermaid 架构与流程图
        </span>
        <div className="flex items-center gap-1">
          {!showSource && svg && (
            <>
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
                className="rounded p-1 hover:bg-white hover:text-[#065F46]"
                title="缩小"
                aria-label="缩小图表"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="w-10 text-center font-mono text-[10px]">{Math.round(scale * 100)}%</span>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(1.8, +(s + 0.15).toFixed(2)))}
                className="rounded p-1 hover:bg-white hover:text-[#065F46]"
                title="放大"
                aria-label="放大图表"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setScale(1)}
                className="rounded p-1 hover:bg-white hover:text-[#065F46]"
                title="重置缩放"
                aria-label="重置图表缩放"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 hover:bg-white hover:text-[#065F46]"
          >
            <Code2 className="h-3 w-3" />
            {showSource ? '图表' : '源码'}
          </button>
          <button
            type="button"
            onClick={copyCode}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 hover:bg-white hover:text-[#065F46]"
          >
            {copied ? <Check className="h-3 w-3 text-[#047857]" /> : <Copy className="h-3 w-3" />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      </div>

      {showSource || error ? (
        <div className="p-3">
          {error && (
            <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
              图表渲染降级提示：{error}（已自动展示 Mermaid 原始代码）
            </div>
          )}
          <pre className="overflow-x-auto rounded-lg bg-[#1D2129] p-3 font-mono text-[11px] leading-relaxed text-slate-100">
            {chart}
          </pre>
        </div>
      ) : svg ? (
        <div className="overflow-x-auto bg-white p-4">
          <div
            className="mx-auto flex justify-center transition-transform"
            style={{ transform: `scale(${scale})`, transformOrigin: 'top center' }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      ) : (
        <div className="py-8 text-center text-xs text-[#86909C]">正在渲染 Mermaid 图表...</div>
      )}
    </div>
  )
}
