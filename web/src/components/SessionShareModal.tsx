import { useEffect, useState } from 'react'
import {
  Ban,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react'
import { apiJSON } from '../lib/api'

interface ShareRecord {
  id: string
  token: string
  share_path: string
  title: string
  include_tools: boolean
  view_count: number
  expires_at?: string | null
  revoked: boolean
  created_at: string
}

interface Props {
  open: boolean
  sessionId: string
  defaultTitle: string
  onClose: () => void
}

export default function SessionShareModal({ open, sessionId, defaultTitle, onClose }: Props) {
  const [title, setTitle] = useState(defaultTitle || '企坞 AI 分析报告')
  const [includeTools, setIncludeTools] = useState(false)
  const [expiresDays, setExpiresDays] = useState(7)
  const [creating, setCreating] = useState(false)
  const [shares, setShares] = useState<ShareRecord[]>([])
  const [copiedToken, setCopiedToken] = useState('')
  const [msg, setMsg] = useState('')

  async function loadShares() {
    if (!sessionId) return
    try {
      const res = await apiJSON<{ items: ShareRecord[] }>(`/api/v1/sessions/${sessionId}/shares`)
      setShares(res.items || [])
    } catch {}
  }

  useEffect(() => {
    if (open && sessionId) {
      setTitle(defaultTitle || '企坞 AI 分析报告')
      setMsg('')
      loadShares()
    }
  }, [open, sessionId, defaultTitle])

  async function handleCreate() {
    if (!sessionId) return
    setCreating(true)
    setMsg('')
    try {
      const res = await apiJSON<{ token: string; share_path: string }>(`/api/v1/sessions/${sessionId}/share`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          include_tools: includeTools,
          expires_days: expiresDays,
        }),
      })
      const fullURL = `${window.location.origin}${res.share_path}`
      navigator.clipboard?.writeText(fullURL)
      setCopiedToken(res.token)
      setMsg('已生成只读脱敏分享链接并复制到剪贴板，可直接发到飞书 / 钉钉 / 企微群！')
      await loadShares()
    } catch (e: any) {
      setMsg(e?.message || '生成分享链接失败')
    } finally {
      setCreating(false)
    }
  }

  async function handleRevoke(token: string) {
    await apiJSON(`/api/v1/shares/${encodeURIComponent(token)}`, { method: 'DELETE' })
    setMsg('分享链接已即时吊销，外部访问将返回失效提示')
    await loadShares()
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#EAECEF] px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
            <Share2 className="h-4 w-4 text-[#0D9468]" />
            分享只读分析报告快照
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          <div className="flex items-start gap-2 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-3 text-[11px] text-[#0B7A56]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0D9468]" />
            <span>
              快照仅保留脱敏后的提问、回答、Mermaid 图表与出处标题；<strong>不会</strong>泄露思维链、原始 SQL 返回行、凭据或您的私密会话历史，且随时可一键吊销。
            </span>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="share-title" className="mb-1 block text-[11px] font-medium text-[#4E5969]">
                报告标题
              </label>
              <input
                id="share-title"
                name="share_title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="h-8 w-full rounded-lg border border-[#E5E7EB] px-2.5 text-xs text-[#1D2129]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="share-expires" className="text-[11px] font-medium text-[#4E5969]">
                  有效期
                </label>
                <select
                  id="share-expires"
                  name="share_expires"
                  value={expiresDays}
                  onChange={(e) => setExpiresDays(Number(e.target.value))}
                  className="h-7 rounded-lg border border-[#E5E7EB] bg-white px-2 text-xs text-[#1D2129]"
                >
                  <option value={1}>24 小时</option>
                  <option value={7}>7 天（推荐）</option>
                  <option value={30}>30 天</option>
                  <option value={0}>长期有效</option>
                </select>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#4E5969]">
                <input
                  id="share-include-tools"
                  name="include_tools"
                  type="checkbox"
                  checked={includeTools}
                  onChange={(e) => setIncludeTools(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#0D9468]"
                />
                展示调用工具名称徽章
              </label>
            </div>

            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0D9468] text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              {creating ? '正在生成脱敏快照...' : '生成并复制只读分享链接'}
            </button>

            {msg && (
              <div className="rounded-lg border border-[#C5E6D8] bg-[#EEF7F3] px-3 py-2 text-[11px] font-medium text-[#0B7A56]">
                {msg}
              </div>
            )}
          </div>

          {shares.length > 0 && (
            <div className="space-y-2 border-t border-[#F2F3F5] pt-3">
              <div className="text-[11px] font-semibold text-[#1D2129]">本会话已生成的分享链接 ({shares.length})</div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {shares.map((sh) => {
                  const full = `${window.location.origin}${sh.share_path}`
                  return (
                    <div
                      key={sh.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#EAECEF] bg-[#FAFAFB] px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-[#1D2129]">{sh.title}</span>
                          {sh.revoked ? (
                            <span className="rounded bg-rose-50 px-1.5 py-0 text-[10px] text-rose-600">已吊销</span>
                          ) : (
                            <span className="rounded bg-[#EEF7F3] px-1.5 py-0 text-[10px] text-[#0B7A56]">生效中</span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[10px] text-[#86909C]">
                          阅读 {sh.view_count} 次 · {new Date(sh.created_at).toLocaleString()}
                        </div>
                      </div>
                      {!sh.revoked && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(full)
                              setCopiedToken(sh.token)
                              setTimeout(() => setCopiedToken(''), 1500)
                            }}
                            className="rounded border border-[#E5E7EB] bg-white p-1 text-[#4E5969] hover:text-[#0B7A56]"
                            title="复制链接"
                          >
                            {copiedToken === sh.token ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
                          </button>
                          <a
                            href={sh.share_path}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded border border-[#E5E7EB] bg-white p-1 text-[#4E5969] hover:text-[#0B7A56]"
                            title="新窗口预览"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleRevoke(sh.token)}
                            className="rounded border border-rose-200 bg-rose-50 p-1 text-rose-600 hover:bg-rose-100"
                            title="即时吊销"
                          >
                            <Ban className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
