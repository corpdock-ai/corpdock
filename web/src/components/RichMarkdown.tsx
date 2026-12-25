import { useI18n } from '../i18n/I18nProvider'
import { Children, ReactNode, Suspense, cloneElement, isValidElement, lazy, useMemo, useRef, useState } from 'react'
import { Button, Spin, Tooltip } from 'antd'
import { copyTextReliable } from '../lib/clipboard'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { splitTextWithCitations } from '../lib/citations'
import { preprocessMarkdownMath } from '../lib/markdownMath'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import plaintext from 'highlight.js/lib/languages/plaintext'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import { Check, Copy, Download } from 'lucide-react'
import { neutralizeCSVFormulaCell } from '../lib/traceAnalytics'
import ImageLightbox from './ImageLightbox'

const MermaidDiagram = lazy(() => import('./MermaidDiagram'))

hljs.registerLanguage('bash', bash)
hljs.registerLanguage('sh', bash)
hljs.registerLanguage('shell', bash)
hljs.registerLanguage('css', css)
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerLanguage('go', go)
hljs.registerLanguage('golang', go)
hljs.registerLanguage('ini', ini)
hljs.registerLanguage('toml', ini)
hljs.registerLanguage('java', java)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('js', javascript)
hljs.registerLanguage('jsx', javascript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('md', markdown)
hljs.registerLanguage('plaintext', plaintext)
hljs.registerLanguage('text', plaintext)
hljs.registerLanguage('txt', plaintext)
hljs.registerLanguage('python', python)
hljs.registerLanguage('py', python)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('rs', rust)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('ts', typescript)
hljs.registerLanguage('tsx', typescript)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('html', xml)
hljs.registerLanguage('svg', xml)
hljs.registerLanguage('yaml', yaml)
hljs.registerLanguage('yml', yaml)

export function highlightCodeHTML(code: string, lang?: string): string {
  const normalized = (lang || '').trim().toLowerCase()
  try {
    if (normalized && hljs.getLanguage(normalized)) {
      return hljs.highlight(code, { language: normalized, ignoreIllegals: true }).value
    }
    if (code.length <= 24000) {
      return hljs.highlightAuto(code).value
    }
  } catch {
    // fall through to escaped plaintext
  }
  return code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function HighlightedCodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const highlighted = useMemo(() => highlightCodeHTML(code, lang), [code, lang])
  const label = (lang || '').trim() || 'code'

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[#EAECEF] bg-[#F8F9FB]">
      <div className="flex items-center justify-between border-b border-[#EAECEF] bg-[#F2F3F5]/70 px-3.5 py-1.5 text-[11px] text-[#646A73]">
        <span className="font-mono font-medium lowercase tracking-wide text-[#4E5969]">{label}</span>
        <Button
          type="text"
          size="small"
          icon={copied ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
          onClick={() => {
            void copyTextReliable(code).then((ok) => {
              if (ok) {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              }
            })
          }}
          className="h-6 px-2 text-[11px] text-[#4E5969]"
        >
          {copied ? '已复制' : '复制'}
        </Button>
      </div>
      <pre className="m-0 overflow-x-auto px-3.5 py-3 font-mono text-[12.5px] leading-[1.6]">
        <code className="chat-hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
      </pre>
    </div>
  )
}

function CopyableMarkdownTable({ children }: { children?: ReactNode }) {
  const tableRef = useRef<HTMLTableElement | null>(null)
  const [copied, setCopied] = useState(false)

  const handleCopyTSV = () => {
    const el = tableRef.current
    if (!el) return
    const rows = Array.from(el.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th, td'))
        .map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
        .join('\t'),
    )
    if (rows.length > 0) {
      void copyTextReliable(rows.join('\n')).then((ok) => {
        if (ok) {
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        }
      })
    }
  }

  const handleDownloadCSV = () => {
    const el = tableRef.current
    if (!el) return
    const rows = Array.from(el.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th, td'))
        .map((cell) => neutralizeCSVFormulaCell((cell.textContent || '').replace(/\s+/g, ' ').trim()))
        .join(','),
    )
    if (rows.length === 0) return
    const csv = '\uFEFF' + rows.join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `corpdock-table-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="group/tbl relative my-3 overflow-hidden rounded-lg border border-[#EAECEF] bg-white">
      <div className="flex items-center justify-end gap-1 border-b border-[#F2F3F5] bg-[#F8F9FB] px-2.5 py-1">
        <Tooltip title="复制为表格数据（可直接粘贴至 Excel / 飞书表格）">
          <Button
            type="text"
            size="small"
            icon={copied ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
            onClick={handleCopyTSV}
            className="h-6 px-2 text-[11px] text-[#4E5969]"
          >
            {copied ? '已复制表格' : '复制表格'}
          </Button>
        </Tooltip>
        <Tooltip title="导出为 UTF-8 CSV（已防公式注入，Excel 直接打开不乱码）">
          <Button
            type="text"
            size="small"
            icon={<Download className="h-3 w-3" />}
            onClick={handleDownloadCSV}
            className="h-6 px-2 text-[11px] text-[#4E5969]"
          >
            导出 CSV
          </Button>
        </Tooltip>
      </div>
      <div className="overflow-x-auto">
        <table ref={tableRef} className="w-full border-collapse text-left text-[13px]">
          {children}
        </table>
      </div>
    </div>
  )
}

export interface MarkdownCitation {
  index: number
  title: string
  heading_path?: string
  content?: string
  kb_name?: string
  score?: number
}

interface RichMarkdownProps {
  content: string
  citations?: MarkdownCitation[]
  activeCitationIndex?: number
  onCitationClick?: (citationIndex: number) => void
  onImageClick?: (src: string, alt?: string) => void
}

export default function RichMarkdown({
  content,
  citations,
  activeCitationIndex,
  onCitationClick,
  onImageClick,
}: RichMarkdownProps) {
  const { t } = useI18n()
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt?: string } | null>(null)

  const citationMap = useMemo(() => {
    const map = new Map<number, MarkdownCitation>()
    if (!citations || citations.length === 0) return map
    citations.forEach((c, idx) => {
      const n = typeof c.index === 'number' && c.index > 0 ? c.index : idx + 1
      if (!map.has(n)) map.set(n, c)
    })
    return map
  }, [citations])

  const validCitationIndices = useMemo(() => new Set(citationMap.keys()), [citationMap])
  const preparedContent = useMemo(() => preprocessMarkdownMath(content), [content])

  const renderWithCitations = (node: ReactNode): ReactNode => {
    if (validCitationIndices.size === 0 || node === null || node === undefined || typeof node === 'boolean') {
      return node
    }
    if (typeof node === 'string') {
      if (!node.includes('[')) return node
      const tokens = splitTextWithCitations(node, validCitationIndices)
      if (tokens.length === 1 && tokens[0].kind === 'text') return node
      return tokens.map((tok, i) => {
        if (tok.kind === 'text') return tok.value
        const meta = citationMap.get(tok.index)
        const isActive = activeCitationIndex === tok.index
        const snippet = meta?.content ? meta.content.replace(/\s+/g, ' ').slice(0, 96) : ''
        const tooltipNode = meta ? (
          <div className="max-w-xs space-y-1 text-[11px]">
            <div data-i18n-ignore="true" className="font-medium [overflow-wrap:anywhere]">
              [{tok.index}] {meta.title}
              {meta.heading_path ? ` · ${meta.heading_path}` : ''}
            </div>
            {meta.kb_name && <div className="text-[10.5px] opacity-75">{t('refs.kb')} · <span data-i18n-ignore="true">{meta.kb_name}</span></div>}
            {snippet && (
              <div data-i18n-ignore="true" className="opacity-85 [overflow-wrap:anywhere]">
                {snippet}
                {meta.content && meta.content.length > 96 ? '…' : ''}
              </div>
            )}
            <div className="opacity-70">{t('refs.locateHint')}</div>
          </div>
        ) : (
          t('refs.locate', { index: tok.index })
        )
        return (
          <Tooltip key={`cit-${tok.index}-${i}`} title={tooltipNode}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onCitationClick?.(tok.index)
              }}
              aria-label={`${t('refs.locate', { index: tok.index })}${meta?.title ? ` · ${meta.title}` : ''}`}
              className={`mx-[2px] inline-flex h-[18px] min-w-[18px] -translate-y-[1.5px] cursor-pointer items-center justify-center rounded-md border px-1 align-baseline font-mono text-[10.5px] font-semibold leading-none transition ${
                isActive
                  ? 'border-[#0D9468] bg-[#0D9468] text-white'
                  : 'border-[#0D9468]/25 bg-[#EEF7F3] text-[#0B7A56] hover:border-[#0D9468] hover:bg-[#0D9468] hover:text-white'
              }`}
            >
              {tok.index}
            </button>
          </Tooltip>
        )
      })
    }
    if (Array.isArray(node)) {
      return Children.map(node, (child) => renderWithCitations(child))
    }
    if (isValidElement(node)) {
      // Never touch code blocks, links, images, or KaTeX math
      if (
        typeof node.type === 'string' &&
        (node.type === 'code' ||
          node.type === 'pre' ||
          node.type === 'a' ||
          node.type === 'img' ||
          node.type === 'button')
      ) {
        return node
      }
      const props = node.props as { children?: ReactNode; className?: string }
      if (props?.className && String(props.className).includes('katex')) {
        return node
      }
      if (props?.children !== undefined) {
        return cloneElement(node, undefined, renderWithCitations(props.children))
      }
    }
    return node
  }

  return (
    <>
      <div data-i18n-ignore="true" className="space-y-2.5 text-[14px] leading-[1.72] text-[#27272A]">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
          components={{
            h1({ children }) {
              return (
                <h1 className="mt-5 mb-2.5 border-b border-[#EAECEF] pb-1.5 text-[18px] font-semibold tracking-[-0.01em] text-[#1F2329] first:mt-0">
                  {renderWithCitations(children)}
                </h1>
              )
            },
            h2({ children }) {
              return (
                <h2 className="mt-4 mb-2 text-[16px] font-semibold tracking-[-0.01em] text-[#1F2329] first:mt-0">
                  {renderWithCitations(children)}
                </h2>
              )
            },
            h3({ children }) {
              return (
                <h3 className="mt-3.5 mb-1.5 text-[14.5px] font-semibold text-[#1F2329] first:mt-0">
                  {renderWithCitations(children)}
                </h3>
              )
            },
            h4({ children }) {
              return (
                <h4 className="mt-3 mb-1 text-[13.5px] font-semibold text-[#27272A] first:mt-0">
                  {renderWithCitations(children)}
                </h4>
              )
            },
            p({ children }) {
              return (
                <p className="my-2 leading-[1.72] text-[#27272A] first:mt-0 last:mb-0">
                  {renderWithCitations(children)}
                </p>
              )
            },
            strong({ children }) {
              return <strong className="font-semibold text-[#1F2329]">{renderWithCitations(children)}</strong>
            },
            em({ children }) {
              return <em className="italic">{renderWithCitations(children)}</em>
            },
            ul({ children }) {
              return <ul className="my-2 list-disc space-y-1.5 pl-5 text-[#27272A]">{children}</ul>
            },
            ol({ children }) {
              return <ol className="my-2 list-decimal space-y-1.5 pl-5 text-[#27272A]">{children}</ol>
            },
            li({ children }) {
              return <li className="leading-[1.68] marker:text-[#86909C]">{renderWithCitations(children)}</li>
            },
            blockquote({ children }) {
              return (
                <blockquote className="my-3 rounded-r-md border-l-[3px] border-[#0D9468]/45 bg-[#F8F9FB] px-3.5 py-2 text-[13.5px] text-[#4E5969]">
                  {renderWithCitations(children)}
                </blockquote>
              )
            },
            table({ children }) {
              return <CopyableMarkdownTable>{children}</CopyableMarkdownTable>
            },
            thead({ children }) {
              return <thead className="border-b border-[#EAECEF] bg-[#F8F9FB] text-[#4E5969]">{children}</thead>
            },
            th({ children }) {
              return (
                <th className="whitespace-nowrap px-3.5 py-2 font-semibold text-[#1F2329]">
                  {renderWithCitations(children)}
                </th>
              )
            },
            td({ children }) {
              return (
                <td className="border-t border-[#F2F3F5] px-3.5 py-2 text-[#4E5969]">
                  {renderWithCitations(children)}
                </td>
              )
            },
            a({ href, children }) {
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#0B7A56] underline decoration-[#0D9468]/35 underline-offset-2 transition hover:text-[#0A7C57] hover:decoration-[#0D9468]"
                >
                  {children}
                </a>
              )
            },
            img({ src, alt }) {
              if (!src) return null
              return (
                <button
                  type="button"
                  onClick={() => {
                    if (onImageClick) onImageClick(src, alt)
                    else setLightboxImage({ src, alt })
                  }}
                  className="group my-2.5 block max-w-[85%] cursor-zoom-in overflow-hidden rounded-lg border border-[#EAECEF] bg-[#F8F9FB] p-0 text-left transition hover:border-[#0D9468]/40"
                  title="点击查看大图"
                >
                  <img
                    src={src}
                    alt={alt || '图片'}
                    className="max-h-[300px] w-auto max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.01]"
                    loading="lazy"
                  />
                </button>
              )
            },
            hr() {
              return <hr className="my-4 border-0 border-t border-[#EAECEF]" />
            },
            pre({ children }) {
              return <>{children}</>
            },
            code({ className, children, ...props }) {
              const m = /language-([\w-]+)/.exec(className || '')
              const str = String(children).replace(/\n$/, '')
              const isBlock = Boolean(m) || str.includes('\n')
              if (m && m[1].toLowerCase() === 'mermaid') {
                return (
                  <Suspense
                    fallback={
                      <div className="my-2 flex items-center gap-2 rounded-lg border border-[#EAECEF] bg-[#F8F9FB] px-3.5 py-2.5 text-xs text-[#646A73]">
                        <Spin size="small" />
                        <span>正在渲染图表...</span>
                      </div>
                    }
                  >
                    <MermaidDiagram chart={str} />
                  </Suspense>
                )
              }
              if (isBlock) {
                return <HighlightedCodeBlock lang={m?.[1] || ''} code={str} />
              }
              return (
                <code
                  className="rounded-md bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[0.88em] text-[#1F2329]"
                  {...props}
                >
                  {children}
                </code>
              )
            },
          }}
        >
          {preparedContent}
        </ReactMarkdown>
      </div>
      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage.src}
          alt={lightboxImage.alt}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </>
  )
}
