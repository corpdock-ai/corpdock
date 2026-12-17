import { useEffect, useId, useState } from 'react'
import { Alert, Button, Modal, Space, Spin, Tooltip } from 'antd'
import { Check, Code2, Copy, Download, Maximize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { copyTextReliable } from '../lib/clipboard'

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
          primaryColor: '#EEF7F3',
          primaryTextColor: '#1F2329',
          primaryBorderColor: '#0D9468',
          lineColor: '#4E5969',
          secondaryColor: '#F8F9FB',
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
  const [fullscreenOpen, setFullscreenOpen] = useState(false)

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
    function downloadSVG() {
    if (!svg) return
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-diagram-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.svg`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return () => {
      cancelled = true
    }
  }, [chart, reactId])

  async function copyCode() {
    const ok = await copyTextReliable(chart)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
  }

  function downloadSVG() {
    if (!svg) return
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-diagram-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.svg`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <>
      <div className="my-4 overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] bg-[#F8F9FB] px-3 py-1.5 text-[11px] text-[#4E5969]">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#1F2329]">
            <span className="h-2 w-2 rounded-full bg-[#0D9468]" />
            Mermaid 架构与流程图
          </span>
          <Space size={2}>
            {!showSource && svg && (
              <>
                <Tooltip title="缩小">
                  <Button
                    type="text"
                    size="small"
                    aria-label="缩小图表"
                    icon={<ZoomOut className="h-3.5 w-3.5" />}
                    onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
                  />
                </Tooltip>
                <span className="inline-block w-10 text-center font-mono text-[11px] text-[#646A73]">
                  {Math.round(scale * 100)}%
                </span>
                <Tooltip title="放大">
                  <Button
                    type="text"
                    size="small"
                    aria-label="放大图表"
                    icon={<ZoomIn className="h-3.5 w-3.5" />}
                    onClick={() => setScale((s) => Math.min(1.8, +(s + 0.15).toFixed(2)))}
                  />
                </Tooltip>
                <Tooltip title="重置缩放">
                  <Button
                    type="text"
                    size="small"
                    aria-label="重置图表缩放"
                    icon={<RotateCcw className="h-3 w-3" />}
                    onClick={() => setScale(1)}
                  />
                </Tooltip>
                <Tooltip title="下载矢量 SVG 图表">
                  <Button
                    type="text"
                    size="small"
                    aria-label="下载 SVG 图表"
                    icon={<Download className="h-3 w-3" />}
                    onClick={downloadSVG}
                  />
                </Tooltip>
                <Tooltip title="全屏查看">
                  <Button
                    type="text"
                    size="small"
                    aria-label="全屏查看图表"
                    icon={<Maximize2 className="h-3 w-3" />}
                    onClick={() => setFullscreenOpen(true)}
                  />
                </Tooltip>
              </>
            )}
            <Button
              type="text"
              size="small"
              icon={<Code2 className="h-3 w-3" />}
              onClick={() => setShowSource((v) => !v)}
              className="text-[11px] text-[#4E5969]"
            >
              {showSource ? '图表' : '源码'}
            </Button>
            <Button
              type="text"
              size="small"
              icon={copied ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
              onClick={copyCode}
              className="text-[11px] text-[#4E5969]"
            >
              {copied ? '已复制' : '复制'}
            </Button>
          </Space>
        </div>

        {showSource || error ? (
          <div className="space-y-2.5 p-3">
            {error && (
              <Alert
                type="warning"
                showIcon
                title={
                  <span className="text-[11.5px]">
                    图表渲染降级提示：{error}（已自动展示 Mermaid 原始代码）
                  </span>
                }
              />
            )}
            <pre className="m-0 overflow-x-auto rounded-md bg-[#1F2329] p-3 font-mono text-[11.5px] leading-relaxed text-slate-100">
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
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#646A73]">
            <Spin size="small" />
            <span>正在渲染 Mermaid 图表...</span>
          </div>
        )}
      </div>

      <Modal
        open={fullscreenOpen}
        onCancel={() => setFullscreenOpen(false)}
        footer={null}
        destroyOnHidden
        centered
        width="88vw"
        title="Mermaid 架构与流程图"
      >
        <div className="max-h-[75vh] overflow-auto bg-white p-4">
          <div
            className="mx-auto flex justify-center"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      </Modal>
    </>
  )
}
