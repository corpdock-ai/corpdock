import { useEffect, useState } from 'react'
import { Alert, Button, Card, Divider, Space, Spin, Tag } from 'antd'
import {
  BookOpen,
  Bot,
  Check,
  Clock,
  Copy,
  Eye,
  Printer,
  ShieldCheck,
  Wrench,
} from 'lucide-react'
import RichMarkdown from './RichMarkdown'
import {
  DEFAULT_WORKSPACE_BRANDING,
  WorkspaceBranding,
  buildWorkspacePageTitle,
  resolveBrandAccentHex,
} from '../lib/brandPresets'
import { classifyAutoResumePrompt } from '../lib/agentRuntime'
import { compactUsedCitations } from '../lib/citations'

interface ShareItem {
  role: 'user' | 'assistant'
  content: string
  tools?: string[]
  citations?: Array<{
    index?: number
    title?: string
    kb_name?: string
    heading_path?: string
    match_type?: string
  }>
  timestamp?: string
}

interface PublicSharePayload {
  token: string
  title: string
  agent_name: string
  author_name: string
  department_name: string
  include_tools: boolean
  view_count: number
  expires_at?: string | null
  created_at: string
  items: ShareItem[]
}

interface Props {
  token: string
}

export default function ShareSnapshotView({ token }: Props) {
  const [data, setData] = useState<PublicSharePayload | null>(null)
  const [branding, setBranding] = useState<WorkspaceBranding>(DEFAULT_WORKSPACE_BRANDING)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setLoading(true)
    setError('')
    fetch('/api/v1/workspace/branding')
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b && b.company_name) setBranding({ ...DEFAULT_WORKSPACE_BRANDING, ...b })
      })
      .catch(() => {})
    fetch(`/api/v1/public/shares/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(body?.error || `HTTP ${res.status}`)
        }
        setData(body)
      })
      .catch((e: any) => setError(e?.message || '无法加载分享报告'))
      .finally(() => setLoading(false))
  }, [token])

  const accentHex = resolveBrandAccentHex(branding.accent_preset)
  const brandTitle = branding.company_name || '企坞 CorpDock'
  const logoBadge = (branding.company_short || '').trim()

  useEffect(() => {
    document.title = buildWorkspacePageTitle({
      company_name: brandTitle,
      subtitle: data?.title || '只读脱敏分享报告',
    })
  }, [brandTitle, data?.title])

  function copyMarkdown() {
    if (!data) return
    const lines = [
      `# ${data.title}`,
      `> 分享人：${data.author_name}（${data.department_name}） · 智能体：${data.agent_name} · 生成时间：${new Date(data.created_at).toLocaleString()}`,
      '',
    ]
    for (const it of data.items || []) {
      if (it.role === 'user') {
        const auto = classifyAutoResumePrompt(it.content)
        if (auto) {
          lines.push(`> ${auto.label}\n`)
          continue
        }
      }
      lines.push(it.role === 'user' ? `## 提问\n\n${it.content}\n` : `## AI 分析与回复\n\n${it.content}\n`)
    }
    navigator.clipboard?.writeText(lines.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="relative min-h-screen bg-[#F5F6F8] text-[#1F2329]">
      {/* Subtle Enterprise Compliance Diagonal Watermark */}
      {data && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 select-none overflow-hidden"
          style={{
            backgroundImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(
              `<svg xmlns='http://www.w3.org/2000/svg' width='340' height='200'><text x='20' y='110' transform='rotate(-22 170 100)' fill='rgba(24,24,27,0.04)' font-family='sans-serif' font-size='13' font-weight='600'>${brandTitle} 内部只读 · ${data.author_name || '企业成员'}（${data.department_name || '内部'}）</text></svg>`,
            )}")`,
          }}
        />
      )}

      {/* Editorial Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#EAECEF] bg-white/95 backdrop-blur-xs print:hidden">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-6 py-3">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white"
              style={{ backgroundColor: accentHex }}
            >
              {logoBadge ? logoBadge.slice(0, 2) : <Bot className="h-4 w-4" />}
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1F2329]">
                <span>{brandTitle}</span>
                <Tag color="success" variant="filled" className="m-0 text-[11px]">
                  只读脱敏分享快照
                </Tag>
              </div>
              <div className="text-[11px] text-[#646A73]">
                企业内部协作报告 · 仅包含脱敏后的问答、图表与出处引用
              </div>
            </div>
          </div>

          {data && (
            <Space size={8}>
              <Button
                icon={copied ? <Check className="h-3.5 w-3.5 text-[#0D9468]" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={copyMarkdown}
              >
                {copied ? '已复制 MD' : '复制 Markdown'}
              </Button>
              <Button
                type="primary"
                icon={<Printer className="h-3.5 w-3.5" />}
                onClick={() => window.print()}
              >
                打印 / 另存 PDF
              </Button>
            </Space>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-8">
        {loading ? (
          <Card variant="outlined" className="border-[#EAECEF] shadow-none">
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-xs text-[#646A73]">
              <Spin />
              <span>正在加载只读分享报告...</span>
            </div>
          </Card>
        ) : error ? (
          <Card variant="outlined" className="mx-auto max-w-md border-[#EAECEF] shadow-none">
            <div className="space-y-4 py-2">
              <Alert
                type="error"
                showIcon
                title="无法访问该分享链接"
                description={error}
              />
              <div className="flex justify-center">
                <Button type="primary" href="/">
                  返回企坞工作台
                </Button>
              </div>
            </div>
          </Card>
        ) : data ? (
          <div className="space-y-5">
            {/* Editorial Report Header Card */}
            <Card
              variant="outlined"
              className="border-[#EAECEF] shadow-none"
              styles={{ body: { padding: '24px 28px' } }}
            >
              <h1 className="m-0 text-[20px] font-semibold tracking-[-0.01em] text-[#1F2329]">
                {data.title}
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#4E5969]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#0D9468]" />
                  分享人：<strong className="font-medium text-[#1F2329]">{data.author_name}</strong>（
                  {data.department_name}）
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Bot className="h-3.5 w-3.5 text-[#0D9468]" />
                  {data.agent_name}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#646A73]">
                  <Clock className="h-3.5 w-3.5" />
                  {new Date(data.created_at).toLocaleString()}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#646A73]">
                  <Eye className="h-3.5 w-3.5" />
                  已阅读 {data.view_count} 次
                </span>
                {data.expires_at && (
                  <Tag color="warning" variant="filled" className="m-0 text-[11px]">
                    有效期至 {new Date(data.expires_at).toLocaleDateString()}
                  </Tag>
                )}
              </div>
            </Card>

            {/* Conversation Blocks */}
            <div className="space-y-4">
              {(data.items || []).map((item, idx) =>
                item.role === 'user' ? (
                  (() => {
                    const auto = classifyAutoResumePrompt(item.content)
                    if (auto) {
                      return (
                        <div key={idx} className="flex justify-center">
                          <Tag
                            variant="filled"
                            color={auto.approved ? 'success' : 'error'}
                            className="m-0 inline-flex items-center gap-1.5 px-3 py-1 text-[11px]"
                          >
                            <ShieldCheck className="h-3 w-3" />
                            <span>{auto.label}</span>
                          </Tag>
                        </div>
                      )
                    }
                    return (
                      <div key={idx} className="flex justify-end">
                        <div className="max-w-[85%] rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] px-4 py-3 text-sm leading-relaxed text-[#14532D]">
                          {item.content}
                        </div>
                      </div>
                    )
                  })()
                ) : (
                  (() => {
                    const compacted =
                      item.citations && item.citations.length > 0
                        ? compactUsedCitations(item.content, item.citations)
                        : { content: item.content, citations: item.citations || [] }
                    const usedCitations = compacted.citations
                    return (
                      <Card
                        key={idx}
                        variant="outlined"
                        className="border-[#EAECEF] shadow-none"
                        styles={{ body: { padding: '24px 28px' } }}
                      >
                        {item.tools && item.tools.length > 0 && (
                          <div className="mb-4 flex flex-wrap items-center gap-1.5 border-b border-[#EAECEF] pb-3 text-[11px] text-[#646A73]">
                            <Wrench className="h-3.5 w-3.5 text-[#0D9468]" />
                            <span>已调用能力：</span>
                            {item.tools.map((t) => (
                              <Tag key={t} variant="filled" color="success" className="m-0 font-mono text-[10.5px]">
                                {t}
                              </Tag>
                            ))}
                          </div>
                        )}

                        <div className="text-sm leading-relaxed text-[#1F2329]">
                          <RichMarkdown
                            content={compacted.content}
                            citations={usedCitations.map((c, ci) => ({
                              index: c.index ?? ci + 1,
                              title: c.title || '企业文档',
                              kb_name: c.kb_name,
                            }))}
                            onCitationClick={(citNum) => {
                              const el = document.getElementById(`share-cit-${idx}-${citNum}`)
                              if (el) {
                                el.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                el.classList.add('ring-2', 'ring-[#0D9468]', 'bg-[#EEF7F3]')
                                setTimeout(
                                  () => el.classList.remove('ring-2', 'ring-[#0D9468]', 'bg-[#EEF7F3]'),
                                  1800,
                                )
                              }
                            }}
                          />
                        </div>

                        {usedCitations.length > 0 && (
                          <>
                            <Divider className="my-4" />
                            <div>
                              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-[#4E5969]">
                                <BookOpen className="h-3.5 w-3.5 text-[#0D9468]" />
                                参考知识库出处 ({usedCitations.length})
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {usedCitations.map((c, ci) => {
                                  const citNum = c.index ?? ci + 1
                                  return (
                                    <span
                                      key={ci}
                                      id={`share-cit-${idx}-${citNum}`}
                                      className="inline-flex items-center gap-1 rounded-md border border-[#EAECEF] bg-[#F8F9FB] px-2.5 py-1 text-[11px] text-[#4E5969] transition"
                                    >
                                      <span className="font-mono font-semibold text-[#0B7A56]">[{citNum}]</span>
                                      <span>{c.title || '企业文档'}</span>
                                      {c.kb_name && <span className="text-[#86909C]">· {c.kb_name}</span>}
                                    </span>
                                  )
                                })}
                              </div>
                            </div>
                          </>
                        )}
                      </Card>
                    )
                  })()
                ),
              )}
            </div>

            <footer className="pb-6 text-center text-[11px] text-[#86909C]">
              由企坞 CorpDock 生成 · 原始会话与企业凭据受权限隔离保护，请勿擅自外传
            </footer>
          </div>
        ) : null}
      </main>
    </div>
  )
}
