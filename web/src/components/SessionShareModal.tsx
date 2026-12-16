import { useEffect, useState } from 'react'
import { Alert, Button, Divider, Input, Modal, Select, Space, Switch, Tag, Tooltip } from 'antd'
import {
  Ban,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Share2,
  ShieldCheck,
} from 'lucide-react'
import { apiJSON } from '../lib/api'
import { copyTextReliable } from '../lib/clipboard'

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
  const [revokingToken, setRevokingToken] = useState('')
  const [shares, setShares] = useState<ShareRecord[]>([])
  const [copiedToken, setCopiedToken] = useState('')
  const [msg, setMsg] = useState('')

  async function loadShares() {
    if (!sessionId) return
    try {
      const res = await apiJSON<{ items: ShareRecord[] }>(`/api/v1/sessions/${sessionId}/shares`)
      setShares(res.items || [])
    } catch (e: any) {
      setMsg(e?.message ? `加载分享记录失败：${e.message}` : '加载分享记录失败')
    }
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
      const copied = await copyTextReliable(fullURL)
      setCopiedToken(res.token)
      setMsg(
        copied
          ? '已生成只读脱敏分享链接并复制到剪贴板，可直接发到飞书 / 钉钉 / 企微群。'
          : '已生成只读脱敏分享链接（当前环境限制自动复制，请点击下方复制按钮或直接选中链接）。',
      )
      await loadShares()
    } catch (e: any) {
      setMsg(e?.message || '生成分享链接失败')
    } finally {
      setCreating(false)
    }
  }

  async function handleRevoke(token: string) {
    setRevokingToken(token)
    try {
      await apiJSON(`/api/v1/shares/${encodeURIComponent(token)}`, { method: 'DELETE' })
      setMsg('分享链接已即时吊销，外部访问将返回失效提示')
      await loadShares()
    } catch (e: any) {
      setMsg(e?.message ? `吊销失败：${e.message}` : '吊销分享链接失败')
    } finally {
      setRevokingToken('')
    }
  }

  const isErrorMsg = msg.includes('失败')

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
      centered
      width={520}
      title={
        <div className="flex items-center gap-2 text-[14px] font-semibold text-[#1F2329]">
          <Share2 className="h-4 w-4 text-[#0D9468]" />
          <span>分享只读分析报告快照</span>
        </div>
      }
    >
      <div className="mt-3 space-y-4 text-xs">
        <Alert
          type="success"
          showIcon
          icon={<ShieldCheck className="h-4 w-4 text-[#0D9468]" />}
          title={
            <span className="text-[11.5px] leading-relaxed text-[#0B7A56]">
              快照仅保留脱敏后的提问、回答、Mermaid 图表与出处标题；<strong>不会</strong>
              泄露思维链、原始 SQL 返回行、凭据或您的私密会话历史，且随时可一键吊销。
            </span>
          }
        />

        <div className="space-y-3">
          <div>
            <label htmlFor="share-title" className="mb-1.5 block text-xs font-medium text-[#1F2329]">
              报告标题
            </label>
            <Input
              id="share-title"
              name="share_title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="请输入分享报告标题"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="share-expires" className="text-xs font-medium text-[#4E5969]">
                有效期
              </label>
              <Select
                id="share-expires"
                size="small"
                value={expiresDays}
                onChange={(val) => setExpiresDays(Number(val))}
                className="w-32"
                options={[
                  { value: 1, label: '24 小时' },
                  { value: 7, label: '7 天（推荐）' },
                  { value: 30, label: '30 天' },
                  { value: 0, label: '长期有效' },
                ]}
              />
            </div>

            <label
              htmlFor="share-include-tools"
              className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#4E5969]"
            >
              <Switch
                id="share-include-tools"
                size="small"
                checked={includeTools}
                onChange={setIncludeTools}
              />
              <span>展示调用工具名称徽章</span>
            </label>
          </div>

          <Button
            type="primary"
            block
            loading={creating}
            icon={<Link2 className="h-3.5 w-3.5" />}
            onClick={handleCreate}
          >
            {creating ? '正在生成脱敏快照...' : '生成并复制只读分享链接'}
          </Button>

          {msg && (
            <Alert
              type={isErrorMsg ? 'error' : 'success'}
              showIcon
              title={<span className="text-xs">{msg}</span>}
            />
          )}
        </div>

        {shares.length > 0 && (
          <>
            <Divider className="my-3" />
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#1F2329]">
                本会话已生成的分享链接 ({shares.length})
              </div>
              <div className="max-h-52 space-y-1.5 overflow-y-auto">
                {shares.map((sh) => {
                  const full = `${window.location.origin}${sh.share_path}`
                  return (
                    <div
                      key={sh.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-[#FAFAFB] px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-[#1F2329]">{sh.title}</span>
                          <Tag
                            variant="filled"
                            color={sh.revoked ? 'error' : 'success'}
                            className="m-0 text-[10px]"
                          >
                            {sh.revoked ? '已吊销' : '生效中'}
                          </Tag>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#86909C]">
                          阅读 {sh.view_count} 次 · {new Date(sh.created_at).toLocaleString()}
                        </div>
                      </div>
                      {!sh.revoked && (
                        <Space size={4} className="shrink-0">
                          <Tooltip title={copiedToken === sh.token ? '已复制' : '复制链接'}>
                            <Button
                              size="small"
                              type="text"
                              aria-label="复制链接"
                              icon={
                                copiedToken === sh.token ? (
                                  <Check className="h-3.5 w-3.5 text-[#0D9468]" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )
                              }
                              onClick={async () => {
                                const ok = await copyTextReliable(full)
                                if (ok) {
                                  setCopiedToken(sh.token)
                                  setMsg('已复制只读分享链接到剪贴板')
                                  setTimeout(() => setCopiedToken(''), 1500)
                                } else {
                                  setMsg('复制失败，请手动选中链接复制')
                                }
                              }}
                            />
                          </Tooltip>
                          <Tooltip title="新窗口预览">
                            <Button
                              size="small"
                              type="text"
                              aria-label="新窗口预览"
                              href={sh.share_path}
                              target="_blank"
                              rel="noreferrer"
                              icon={<ExternalLink className="h-3.5 w-3.5" />}
                            />
                          </Tooltip>
                          <Tooltip title="即时吊销">
                            <Button
                              size="small"
                              type="text"
                              danger
                              aria-label="即时吊销"
                              loading={revokingToken === sh.token}
                              icon={<Ban className="h-3.5 w-3.5" />}
                              onClick={() => handleRevoke(sh.token)}
                            />
                          </Tooltip>
                        </Space>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
