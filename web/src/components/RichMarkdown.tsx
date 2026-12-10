import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy } from 'lucide-react'
import MermaidDiagram from './MermaidDiagram'

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-[#EAECEF] bg-[#FAFAFA]">
      <div className="flex items-center justify-between border-b border-[#EAECEF] bg-[#F5F6F8] px-3 py-1 text-[11px] text-[#6B7280]">
        <span className="font-mono font-medium uppercase">{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(code)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white hover:text-[#1D2129]"
        >
          {copied ? <Check className="h-3 w-3 text-[#047857]" /> : <Copy className="h-3 w-3" />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[12px] leading-relaxed text-[#1D2129]">
        <code>{code}</code>
      </pre>
    </div>
  )
}

export default function RichMarkdown({ content }: { content: string }) {
  return (
    <div className="space-y-2.5 text-[13.5px] leading-relaxed text-[#1D2129]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1({ children }) {
            return (
              <h1 className="mt-4 mb-2 border-b border-[#EAECEF] pb-1.5 text-lg font-bold text-[#1D2129] first:mt-0">
                {children}
              </h1>
            )
          },
          h2({ children }) {
            return (
              <h2 className="mt-4 mb-1.5 text-[15px] font-bold text-[#1D2129] first:mt-0">
                {children}
              </h2>
            )
          },
          h3({ children }) {
            return (
              <h3 className="mt-3 mb-1 text-[14px] font-semibold text-[#1D2129] first:mt-0">
                {children}
              </h3>
            )
          },
          p({ children }) {
            return <p className="my-1.5 leading-[1.7] text-[#374151]">{children}</p>
          },
          ul({ children }) {
            return <ul className="my-1.5 list-disc space-y-1 pl-5 text-[#374151]">{children}</ul>
          },
          ol({ children }) {
            return <ol className="my-1.5 list-decimal space-y-1 pl-5 text-[#374151]">{children}</ol>
          },
          li({ children }) {
            return <li className="leading-[1.65]">{children}</li>
          },
          blockquote({ children }) {
            return (
              <blockquote className="my-2.5 rounded-r-xl border-l-3 border-[#047857] bg-[#F2FAF6] px-3.5 py-2 text-[13px] text-[#14532D]">
                {children}
              </blockquote>
            )
          },
          table({ children }) {
            return (
              <div className="my-2.5 overflow-x-auto rounded-xl border border-[#EAECEF]">
                <table className="w-full border-collapse text-left text-xs">{children}</table>
              </div>
            )
          },
          thead({ children }) {
            return <thead className="border-b border-[#EAECEF] bg-[#FAFAFA] text-[#4E5969]">{children}</thead>
          },
          th({ children }) {
            return <th className="px-3 py-2 font-semibold whitespace-nowrap">{children}</th>
          },
          td({ children }) {
            return <td className="border-t border-[#F2F3F5] px-3 py-2 text-[#374151]">{children}</td>
          },
          a({ href, children }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[#065F46] underline decoration-[#047857]/40 underline-offset-2 hover:decoration-[#047857]"
              >
                {children}
              </a>
            )
          },
          img({ src, alt }) {
            return (
              <a href={src} target="_blank" rel="noreferrer" className="my-2 inline-block">
                <img
                  src={src}
                  alt={alt || 'image'}
                  className="max-h-72 rounded-xl border border-[#EAECEF] bg-[#FAFAFA] object-contain"
                />
              </a>
            )
          },
          hr() {
            return <hr className="my-3 border-[#EAECEF]" />
          },
          pre({ children }) {
            return <>{children}</>
          },
          code({ className, children, ...props }) {
            const m = /language-([\w-]+)/.exec(className || '')
            const str = String(children).replace(/\n$/, '')
            const isBlock = Boolean(m) || str.includes('\n')
            if (m && m[1].toLowerCase() === 'mermaid') {
              return <MermaidDiagram chart={str} />
            }
            if (isBlock) {
              return <CodeBlock lang={m?.[1] || ''} code={str} />
            }
            return (
              <code
                className="rounded bg-[#F3F4F6] px-1.5 py-0.5 font-mono text-[12px] text-[#065F46]"
                {...props}
              >
                {children}
              </code>
            )
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
