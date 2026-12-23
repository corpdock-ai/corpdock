import { ReplyBuffer } from '../lib/chatSession'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Drawer, Input, Modal, Segmented, Select, Tag, Tooltip } from 'antd'
import { Think, Welcome } from '@ant-design/x'
import RichMarkdown, { HighlightedCodeBlock } from './RichMarkdown'
import { copyTextReliable } from '../lib/clipboard'
import { newClientSessionId, chatDraftKey } from '../lib/clientSession'
import DocumentPreviewDrawer from './DocumentPreviewDrawer'
import ArtifactFileIcon, {
  getFileCategoryLabel,
  getFileExtension,
  isDocxFile,
  isExcelFile,
  isHtmlFile,
  isPdfFile,
  isPreviewableImage,
  isTextCodeFile,
} from './ArtifactFileIcon'
import ImageLightbox from './ImageLightbox'
import DocxPreviewPane from './DocxPreviewPane'
import {
  AlertCircle,
  Archive,
  AtSign,
  BookMarked,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ClipboardList,
  Code2,
  Copy,
  Cpu,
  Database,
  Download,
  Eye,
  FileSearch,
  FileText,
  FolderOpen,
  GitFork,
  Globe,
  Hand,
  History,
  Info,
  KeyRound,
  ListTodo,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Pin,
  Network,
  PanelRight,
  Paperclip,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Slash,
  Sparkles,
  Square,
  Table2,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Unlock,
  Users,
  X,
  Zap,
} from 'lucide-react'
import {
  AgentEvent,
  AgentItem,
  CitationItem,
  CustomCommandItem,
  KBItem,
  ModelItem,
  SkillItem,
  XLSXSheetPreview,
  apiHeaders,
  apiJSON,
  downloadWithAuth,
  fetchBlobUrlWithAuth,
  fetchTextWithAuth,
  formatBytes,
} from '../lib/api'
import { OFFICE_PROMPT_CATEGORIES, OFFICE_PROMPT_TEMPLATES } from '../lib/promptTemplates'
import { buildContextualFollowups, formatAnswerWithAttribution } from '../lib/chatFollowups'
import {
  classifyAutoResumePrompt,
  countPendingApprovals,
  extractLatestTodoPlan,
  formatApprovalIntent,
  formatApprovalKindMeta,
  formatDurationMs,
  formatElapsedWait,
  formatTodoPlanMarkdown,
  formatTokenCount,
  getComposerPlaceholder,
  parseSlashCompactCommand,
  parseSlashMaxCommand,
  parseSlashPinCommand,
  summarizeToolArgs,
} from '../lib/agentRuntime'
import { compactUsedCitations, groupCitationsByDocument } from '../lib/citations'
import { useConfirmAction } from '../lib/confirmDialog'
import {
  VoiceRecognitionInstance,
  appendDictatedText,
  getSpeechRecognitionCtor,
  isVoiceDictationSupported,
  resolveSpeechLang,
} from '../lib/voiceInput'

interface Props {
  agent?: AgentItem
  modelProviderId?: string
  models?: ModelItem[]
  onSelectModel?: (modelId: string) => void
  sessionId: string
  onSessionChange: (id: string) => void
  events: AgentEvent[]
  onEventsChange: React.Dispatch<React.SetStateAction<AgentEvent[]>>
  onCompleted?: () => void
  onForkedSession?: (newSessionId: string) => void
  onNewSession?: () => void
  compact?: boolean
  headerTitle?: string
  kbs?: KBItem[]
  skills?: SkillItem[]
  prefillPrompt?: string
  prefillSkillSlug?: string
  prefillKbIds?: string[]
  onConsumedPrefill?: () => void
  currentUserId: string
  currentUserRole?: string
}

type ToolBlock = {
  kind: 'tool'
  callId?: string
  tool: string
  args: string
  result?: string
  meta?: Record<string, any>
  step?: number
  parallel?: boolean
  batchSize?: number
}

type DisplayBlock =
  | { kind: 'user'; content: string; seq?: number; images?: string[]; steered?: boolean }
  | { kind: 'thinking'; content: string }
  | ToolBlock
  | { kind: 'approval'; content: string; meta: Record<string, any> }
  | { kind: 'compaction'; content: string; meta: Record<string, any> }
  | { kind: 'artifact'; artifact: Record<string, any> }
  | {
      kind: 'message'
      content: string
      meta?: Record<string, any>
      seq?: number
      traceId?: string
      doneMeta?: Record<string, any>
      citations?: CitationItem[]
    }
  | { kind: 'error'; content: string }

function buildDisplayBlocks(events: AgentEvent[]): DisplayBlock[] {
  const blocks: DisplayBlock[] = []
  let pendingCitations: CitationItem[] = []

  for (const ev of events) {
    const seq = ev.seq ?? (typeof ev.metadata?.seq === 'number' ? ev.metadata.seq : undefined)
    if (ev.type === 'user' && ev.content) {
      pendingCitations = []
      const imgs = Array.isArray(ev.metadata?.images) ? (ev.metadata.images as string[]) : undefined
      const steered = Boolean(ev.metadata?.steered)
      blocks.push({ kind: 'user', content: ev.content, seq, images: imgs && imgs.length > 0 ? imgs : undefined, steered })
    } else if (ev.type === 'thinking' && ev.content) {
      const prev = blocks[blocks.length - 1]
      if (prev && prev.kind === 'thinking') {
        prev.content = `${prev.content}\n\n${ev.content}`
      } else {
        blocks.push({ kind: 'thinking', content: ev.content })
      }
    } else if (ev.type === 'approval_required') {
      blocks.push({ kind: 'approval', content: ev.content || '', meta: ev.metadata || {} })
    } else if (ev.type === 'compaction') {
      blocks.push({ kind: 'compaction', content: ev.content || '', meta: ev.metadata || {} })
    } else if (ev.type === 'tool_call') {
      blocks.push({
        kind: 'tool',
        callId: ev.metadata?.call_id ? String(ev.metadata.call_id) : undefined,
        tool: ev.content || String(ev.metadata?.tool ?? 'tool'),
        args: String(ev.metadata?.args ?? JSON.stringify(ev.metadata ?? {}, null, 2)),
        step: Number(ev.metadata?.step ?? 0) || undefined,
        parallel: Boolean(ev.metadata?.parallel),
        batchSize: Number(ev.metadata?.batch_size ?? 0) || undefined,
      })
    } else if (ev.type === 'tool_result') {
      const cits = ev.metadata?.meta?.citations || ev.metadata?.citations
      if (Array.isArray(cits) && cits.length > 0) {
        pendingCitations = cits
      }
      const evCallId = ev.metadata?.call_id ? String(ev.metadata.call_id) : ''
      const evTool = String(ev.metadata?.tool ?? '')
      let attached = false
      if (evCallId) {
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i]
          if (b.kind === 'tool' && b.result === undefined && b.callId === evCallId) {
            b.result = ev.content ?? ''
            b.meta = ev.metadata
            if (ev.metadata?.parallel) b.parallel = true
            attached = true
            break
          }
        }
      }
      if (!attached && evTool) {
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i]
          if (b.kind === 'tool' && b.result === undefined && b.tool === evTool) {
            b.result = ev.content ?? ''
            b.meta = ev.metadata
            if (ev.metadata?.parallel) b.parallel = true
            attached = true
            break
          }
        }
      }
      if (!attached) {
        for (let i = blocks.length - 1; i >= 0; i--) {
          const b = blocks[i]
          if (b.kind === 'tool' && b.result === undefined) {
            b.result = ev.content ?? ''
            b.meta = ev.metadata
            if (ev.metadata?.parallel) b.parallel = true
            attached = true
            break
          }
        }
      }
      if (!attached) {
        blocks.push({
          kind: 'tool',
          tool: evTool || 'tool',
          args: '{}',
          result: ev.content ?? '',
          meta: ev.metadata,
          parallel: Boolean(ev.metadata?.parallel),
        })
      }
    } else if (ev.type === 'artifact' && ev.metadata) {
      blocks.push({ kind: 'artifact', artifact: ev.metadata })
    } else if (ev.type === 'message' && ev.content) {
      const rawCits = Array.isArray(ev.metadata?.citations)
        ? (ev.metadata.citations as CitationItem[])
        : pendingCitations
      const compacted = rawCits.length > 0 ? compactUsedCitations(ev.content, rawCits) : null
      blocks.push({
        kind: 'message',
        content: compacted ? compacted.content : ev.content,
        meta: ev.metadata,
        seq,
        citations: compacted && compacted.citations.length > 0 ? compacted.citations : undefined,
      })
      pendingCitations = []
    } else if (ev.type === 'done' && ev.metadata) {
      for (let i = blocks.length - 1; i >= 0; i--) {
        const b = blocks[i]
        if (b.kind === 'message') {
          if (ev.metadata.trace_id) b.traceId = String(ev.metadata.trace_id)
          b.doneMeta = ev.metadata
          if (seq && (!b.seq || seq > b.seq)) b.seq = seq
          break
        }
      }
    } else if (ev.type === 'error' && ev.content) {
      blocks.push({ kind: 'error', content: ev.content })
    }
  }
  return blocks
}

function parseUserAttachments(content: string): { text: string; files: string[] } {
  const m = content.match(/\n\n\[已上传到沙箱 \/workspace\/uploads\/ 的附件:\s*([^\]]+)\]\s*$/)
  if (!m) return { text: content, files: [] }
  const text = content.slice(0, m.index).trim()
  const files = m[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return { text, files }
}

function ApprovalCard({
  sessionId,
  content,
  meta,
  onResolved,
  onResume,
}: {
  sessionId?: string
  content: string
  meta: Record<string, any>
  onResolved?: () => void
  onResume?: (resumePrompt: string) => void
}) {
  const initialStatus =
    meta.approval_status === 'approved'
      ? 'approved'
      : meta.approval_status === 'rejected'
        ? 'rejected'
        : 'pending'
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected'>(initialStatus)
  const [busy, setBusy] = useState(false)
  const [resultText, setResultText] = useState(String(meta.result_output || ''))
  const [errorText, setErrorText] = useState('')
  const [rejectOpen, setRejectOpen] = useState(false)
  const [guidance, setGuidance] = useState('')
  const [trustedApplied, setTrustedApplied] = useState(Boolean(meta.trust_session))
  const [editingArgs, setEditingArgs] = useState(false)
  const [showRawJson, setShowRawJson] = useState(false)
  const [editedApplied, setEditedApplied] = useState(false)
  const [mountedAt] = useState(() => Date.now())
  const [nowTick, setNowTick] = useState(() => Date.now())

  useEffect(() => {
    if (status !== 'pending') return
    const timer = setInterval(() => setNowTick(Date.now()), 5000)
    return () => clearInterval(timer)
  }, [status])
  const initialPrettyArgs = (() => {
    const raw = String(meta.args || '')
    try {
      return JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
      return raw
    }
  })()
  const [argsDraft, setArgsDraft] = useState(initialPrettyArgs)
  const argsDraftValid = (() => {
    if (!editingArgs) return true
    try {
      const parsed = JSON.parse(argsDraft)
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    } catch {
      return false
    }
  })()

  const approvalId = String(meta.approval_id || '')
  const approvalKind = String(meta.approval_kind || 'mcp')
  const canSelfConfirm = Boolean(meta.can_self_confirm && sessionId && approvalKind !== 'mcp' && approvalKind !== 'quota_topup_request')
  const kindMeta = formatApprovalKindMeta(approvalKind, meta.skill_name ? String(meta.skill_name) : undefined)
  const reason = meta.reason ? String(meta.reason) : ''

  async function decide(approved: boolean, trustSession = false) {
    if (!approvalId || busy) return
    if (approved && editingArgs && !argsDraftValid) {
      setErrorText('修改后的参数必须是合法 JSON 对象，请检查语法后再执行')
      return
    }
    setBusy(true)
    setErrorText('')
    try {
      const endpoint = canSelfConfirm
        ? `/api/v1/sessions/${encodeURIComponent(sessionId!)}/confirm-action`
        : `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision`
      const editedPayload = approved && editingArgs ? argsDraft.trim() : ''
      const payload = canSelfConfirm
        ? {
            approval_id: approvalId,
            approved,
            trust_session: approved && trustSession,
            guidance: guidance.trim(),
            edited_args: editedPayload,
          }
        : {
            approved,
            reviewer_id: '当前审批人',
            guidance: guidance.trim(),
            edited_args: editedPayload,
          }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErrorText(String(data?.error || `确认失败 (${res.status})`))
        return
      }
      setStatus(approved ? 'approved' : 'rejected')
      setTrustedApplied(approved && trustSession)
      setEditedApplied(Boolean(data.args_edited))
      setEditingArgs(false)
      setShowRawJson(false)
      setResultText(String(data.output || data.message || (approved ? '已确认执行' : '已取消操作')))
      onResolved?.()
      if (data.resume_prompt && onResume) {
        onResume(String(data.resume_prompt))
      }
    } finally {
      setBusy(false)
    }
  }

  const cardTone =
    kindMeta.tone === 'indigo'
      ? 'border-indigo-200/80 bg-indigo-50/45'
      : kindMeta.tone === 'rose'
        ? 'border-rose-200/80 bg-rose-50/45'
        : 'border-amber-200/80 bg-amber-50/50'
  const titleTone =
    kindMeta.tone === 'indigo'
      ? 'text-indigo-950'
      : kindMeta.tone === 'rose'
        ? 'text-rose-950'
        : 'text-amber-900'
  const badgeTone =
    kindMeta.tone === 'indigo'
      ? 'bg-indigo-100/80 text-indigo-800'
      : kindMeta.tone === 'rose'
        ? 'bg-rose-100/80 text-rose-800'
        : 'bg-amber-100/80 text-amber-800'

  return (
    <div className="rounded-lg border border-[#EAECEF] bg-white p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`flex items-center gap-2 font-semibold ${titleTone}`}>
          <Hand className="h-4 w-4 shrink-0" />
          <span>{kindMeta.title}</span>
          <Tag
            color={kindMeta.tone === 'indigo' ? 'geekblue' : kindMeta.tone === 'rose' ? 'error' : 'warning'}
            variant="filled"
            className="m-0 text-[11px]"
          >
            {kindMeta.badge}
          </Tag>
        </div>
        <div className="flex items-center gap-1.5">
          {status === 'pending' && (
            <Tag color="warning" variant="filled" className="m-0 font-mono text-[11px]">
              {formatElapsedWait(mountedAt, nowTick)}
            </Tag>
          )}
          <Tag variant="filled" className="m-0 font-mono text-[11px]">
            {String(meta.tool_name || '外部操作')}
          </Tag>
        </div>
      </div>

      <p className="mt-2 mb-0 text-[13px] text-[#1F2329]">{content}</p>
      {reason && reason !== content && (
        <div className="mt-2 rounded-md bg-[#F8F9FB] px-3 py-1.5 text-xs text-[#646A73]">
          确认提示：{reason}
        </div>
      )}
      {meta.args && (() => {
        const intent = formatApprovalIntent(
          String(meta.tool_name || ''),
          String(meta.args || ''),
          meta.skill_name ? String(meta.skill_name) : undefined,
        )
        return (
          <div className="mt-2.5 space-y-1.5">
            {!editingArgs && (
              <div className="rounded-md bg-[#F8F9FB] px-3 py-2">
                <div className="text-xs font-medium text-[#1F2329]">{intent.headline}</div>
                {intent.details.length > 0 && (
                  <div className="mt-1.5 space-y-1">
                    {intent.details.map((d, di) => (
                      <div key={di} className="flex items-baseline gap-2 text-[11.5px]">
                        <span className="shrink-0 text-[#8F959E]">{d.label}：</span>
                        <span className="break-all font-mono text-[#1F2329]">{d.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                size="small"
                type="text"
                className="h-6 px-1 text-[11.5px] text-[#646A73]"
                icon={showRawJson || editingArgs ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                onClick={() => setShowRawJson((v) => !v)}
              >
                {editingArgs ? '正在编辑工具执行参数 (JSON)' : showRawJson ? '收起原始 JSON' : '查看原始 JSON 参数'}
              </Button>
              {status === 'pending' && (
                <Button
                  size="small"
                  type="link"
                  className="h-6 px-1 text-[11.5px]"
                  icon={<Pencil className="h-3 w-3" />}
                  onClick={() => {
                    if (editingArgs) {
                      setEditingArgs(false)
                      setArgsDraft(initialPrettyArgs)
                    } else {
                      setEditingArgs(true)
                      setShowRawJson(true)
                    }
                  }}
                >
                  {editingArgs ? '取消修改' : '修改参数后放行'}
                </Button>
              )}
            </div>
            {editingArgs ? (
              <div className="space-y-1">
                <Input.TextArea
                  aria-label="编辑工具 JSON 参数"
                  rows={4}
                  spellCheck={false}
                  status={argsDraftValid ? undefined : 'error'}
                  value={argsDraft}
                  onChange={(e) => setArgsDraft(e.target.value)}
                  className="font-mono text-[11.5px]"
                />
                <div className={`text-[11px] ${argsDraftValid ? 'text-[#0D9468]' : 'text-[#DC2626]'}`}>
                  {argsDraftValid ? 'JSON 格式合法，点击下方「按修改后参数执行」立即生效' : 'JSON 格式有误，请检查引号或逗号'}
                </div>
              </div>
            ) : showRawJson ? (
              <pre className="max-h-32 overflow-auto rounded-md border border-[#EFEFF2] bg-[#FAFAFB] p-2.5 font-mono text-[11px] text-[#4E5969]">
                {initialPrettyArgs}
              </pre>
            ) : null}
          </div>
        )
      })()}
      {errorText && <Alert type="error" showIcon title={errorText} className="mt-2 py-1.5 text-xs" />}

      {status === 'pending' ? (
        <div className="mt-3 space-y-2 border-t border-[#EFEFF2] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              type="primary"
              loading={busy}
              disabled={editingArgs && !argsDraftValid}
              icon={!busy ? <Check className="h-3.5 w-3.5" /> : undefined}
              onClick={() => decide(true, false)}
            >
              {busy ? '正在执行...' : editingArgs ? '按修改后参数执行' : '同意并继续'}
            </Button>
            {canSelfConfirm && (
              <Tooltip title="本次放行，并在当前会话内记住此工具/技能免再次确认">
                <Button
                  size="small"
                  disabled={busy}
                  icon={<Unlock className="h-3.5 w-3.5" />}
                  onClick={() => decide(true, true)}
                >
                  本会话免确认
                </Button>
              </Tooltip>
            )}
            <Button
              size="small"
              danger={rejectOpen}
              disabled={busy}
              onClick={() => (rejectOpen ? decide(false, false) : setRejectOpen(true))}
            >
              {rejectOpen ? '确认拒绝' : '拒绝并给建议'}
            </Button>
          </div>
          {rejectOpen && (
            <div className="flex items-center gap-2">
              <Input
                size="small"
                aria-label="拒绝原因或修改建议"
                value={guidance}
                onChange={(e) => setGuidance(e.target.value)}
                onPressEnter={() => decide(false, false)}
                placeholder="告诉助手为什么拒绝或改用什么方案（可选，回车提交）..."
              />
              <Button size="small" danger type="primary" disabled={busy} onClick={() => decide(false, false)}>
                提交拒绝
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-2.5 rounded-md bg-[#F8F9FB] p-2.5">
          <div className={`flex items-center gap-1.5 font-medium ${status === 'approved' ? 'text-[#0B7A56]' : 'text-[#DC2626]'}`}>
            {status === 'approved' ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {editedApplied ? '已按修改后参数完成执行' : '已同意并完成执行'}
                  {trustedApplied ? '（本会话后续免确认）' : ''}
                </span>
              </>
            ) : (
              <>
                <X className="h-3.5 w-3.5" />
                <span>已取消该操作并通知助手调整策略</span>
              </>
            )}
          </div>
          {resultText && (
            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-[#646A73]">
              {resultText}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

function CompactionDividerCard({
  content,
  meta,
  canUndo,
  onUndo,
}: {
  content: string
  meta: Record<string, any>
  canUndo?: boolean
  onUndo?: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const turns = Number(meta.compacted_turns || 0)
  const saved = Number(meta.saved_tokens || 0)
  const isManual = String(meta.trigger || meta.mode || 'auto') === 'manual'
  return (
    <div className="my-2">
      <div className="flex items-center gap-2">
        <div className="h-px flex-1 bg-indigo-200/70" />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-indigo-50/60 px-3 py-1 text-[11px] font-medium text-indigo-800 transition hover:bg-indigo-50"
        >
          <Archive className="h-3 w-3 text-indigo-600" />
          <span>
            {isManual ? '已手动整理' : '已自动压缩'}较早历史
            {turns > 0 ? `（${turns} 轮` : ''}
            {saved > 0 ? `${turns > 0 ? ' · ' : '（'}节省约 ${formatTokenCount(saved)} tok` : ''}
            {turns > 0 || saved > 0 ? '）' : ''}
          </span>
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </button>
        <div className="h-px flex-1 bg-indigo-200/70" />
      </div>
      {open && content && (
        <div className="mt-2 rounded-xl border border-indigo-200/70 bg-indigo-50/30 p-3.5 text-xs text-[#3F3F46]">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-indigo-900">
              四段式上下文记忆检查点（后续对话将携带此摘要并保留近期原文）
            </span>
            {canUndo && onUndo && (
              <button
                type="button"
                disabled={undoing}
                onClick={async () => {
                  setUndoing(true)
                  try {
                    await onUndo()
                  } finally {
                    setUndoing(false)
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-50"
                title="无损撤销本次压缩，恢复完整历史原文进入模型上下文"
              >
                <RotateCcw className="h-3 w-3" />
                {undoing ? '恢复中...' : '撤销压缩恢复原文'}
              </button>
            )}
          </div>
          <div className="max-h-64 overflow-y-auto rounded-lg bg-white/80 p-3 text-[12px] leading-relaxed">
            <RichMarkdown content={content} />
          </div>
        </div>
      )}
    </div>
  )
}

function ThinkingCard({ content }: { content: string }) {
  return (
    <Think title="思考过程" defaultExpanded={false} className="text-xs">
      <div data-i18n-ignore="true" className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#646A73]">{content}</div>
    </Think>
  )
}

const TOOL_BADGE_MAP: Record<string, { label: string; icon: any }> = {
  kb_search: { label: '查阅公司资料', icon: Database },
  kb_graph_query: { label: '梳理关联知识', icon: Network },
  kb_list_docs: { label: '查看文档目录', icon: FileText },
  kb_read_doc: { label: '阅读文档全文', icon: BookOpen },
  kb_grep_chunks: { label: '定位原文片段', icon: FileSearch },
  kb_chunk_snippet: { label: '查看上下文', icon: BookMarked },
  memory_search: { label: '查找常用偏好', icon: Brain },
  memory_save: { label: '记住偏好设置', icon: Brain },
  search_conversations: { label: '翻找历史对话', icon: History },
  web_search: { label: '联网搜索', icon: Globe },
  web_fetch: { label: '阅读网页内容', icon: Globe },
  browser_browse: { label: '浏览网页', icon: Globe },
  wiki_list_spaces: { label: '查看团队文档', icon: BookOpen },
  wiki_search: { label: '搜索团队文档', icon: BookOpen },
  wiki_read_page: { label: '阅读团队文档', icon: BookOpen },
  wiki_write_page: { label: '编写团队文档', icon: BookOpen },
  wiki_replace_text: { label: '修改文档内容', icon: BookOpen },
  wiki_rename_page: { label: '整理文档标题', icon: BookOpen },
  database_query: { label: '查询业务数据', icon: Database },
  data_schema: { label: '查看表格结构', icon: Table2 },
  data_analysis: { label: '分析表格数据', icon: Table2 },
  read_artifact: { label: '读取产物内容', icon: FileText },
  read_chat_attachment: { label: '精读上传附件', icon: FileText },
  todo_write: { label: '规划处理步骤', icon: ListTodo },
  ask_user: { label: '等待你的确认', icon: Sparkles },
  delegate_subagent: { label: '委派子专家调研', icon: Users },
  sandbox_bash: { label: '处理数据与文件', icon: Terminal },
  sandbox_write_file: { label: '生成文件', icon: FileText },
  sandbox_edit_file: { label: '更新文件内容', icon: FileText },
  sandbox_read_file: { label: '读取文件', icon: FileText },
  sandbox_ls: { label: '查看工作文件', icon: FolderOpen },
  sandbox_list_outputs: { label: '整理生成的文件', icon: FileText },
  sandbox_exec: { label: '运行数据处理', icon: Terminal },
  sandbox_code_search: { label: '检索代码库', icon: Code2 },
  sandbox_find_related: { label: '查找关联文件', icon: Search },
  skill_read_file: { label: '加载业务技能', icon: Sparkles },
  skill_read: { label: '调用业务技能', icon: Sparkles },
  skill_run_script: { label: '执行技能脚本', icon: Sparkles },
}

function TodoChecklistInline({ args }: { args: string }) {
  let todos: Array<{ title?: string; content?: string; status?: string }> = []
  try {
    const parsed = JSON.parse(args)
    if (Array.isArray(parsed?.todos)) {
      todos = parsed.todos
    } else if (typeof parsed?.todos === 'string') {
      const inner = JSON.parse(parsed.todos)
      if (Array.isArray(inner)) todos = inner
    }
  } catch {
    return null
  }
  if (todos.length === 0) return null
  const doneCount = todos.filter((t) => {
    const st = (t.status || '').toLowerCase()
    return st === 'completed' || st === 'done'
  }).length
  return (
    <div className="border-t border-black/[0.06] bg-[#FAFAFA] px-3.5 py-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="font-medium text-[#27272A]">处理步骤</span>
        <span className="text-[#71717A]">
          已完成 {doneCount}/{todos.length}
        </span>
      </div>
      <div className="space-y-1">
        {todos.map((t, i) => {
          const st = (t.status || 'pending').toLowerCase()
          const isDone = st === 'completed' || st === 'done'
          const isProg = st === 'in_progress'
          const label = t.title || t.content || `步骤 ${i + 1}`
          return (
            <div key={i} className="flex items-start gap-2 text-[11.5px]">
              {isDone ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
              ) : isProg ? (
                <span className="mt-1 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-amber-500" />
              ) : (
                <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D4D4D8]" />
              )}
              <span className={isDone ? 'text-[#8E95A2] line-through' : 'text-[#27272A]'}>{label}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ToolInspectorCard({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'result' | 'args'>('result')
  const [copied, setCopied] = useState(false)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authToken, setAuthToken] = useState('')
  const [authLabel, setAuthLabel] = useState('')
  const [authSaving, setAuthSaving] = useState(false)
  const [authDone, setAuthDone] = useState(false)
  const [authErr, setAuthErr] = useState('')
  const done = block.result !== undefined
  const ok = block.meta?.meta?.ok !== false
  const toolMeta = TOOL_BADGE_MAP[block.tool] || {
    label: block.tool.startsWith('mcp_') ? '调用外部工具' : '处理步骤',
    icon: Terminal,
  }
  const ToolIcon = toolMeta.icon
  const argSummary = summarizeToolArgs(block.tool, block.args)
  const durLabel = formatDurationMs(Number(block.meta?.duration_ms || 0))
  const truncated = Boolean(block.meta?.meta?.output_truncated)
  const planBlocked = Boolean(block.meta?.meta?.plan_only_blocked || block.meta?.meta?.ask_readonly_blocked)
  const personalAuthNeeded =
    Boolean(block.meta?.meta?.requires_personal_auth) || (block.result || '').includes('【需个人授权】')
  const personalConnName = String(block.meta?.meta?.connector || '个人授权 MCP')
  const personalConnId = String(block.meta?.meta?.connector_id || '')

  async function handleQuickPersonalBind() {
    if (!authToken.trim()) {
      setAuthErr('请填写您的个人 Token / API Key')
      return
    }
    setAuthSaving(true)
    setAuthErr('')
    try {
      let targetId = personalConnId
      if (!targetId) {
        const res = await apiJSON<{ items: Array<{ id: string; name: string; auth_scope?: string }> }>('/api/v1/connectors')
        const matched = (res.items || []).find(
          (c) => c.auth_scope === 'personal' && (c.name === personalConnName || (block.result || '').includes(c.name)),
        )
        targetId = matched?.id || (res.items || []).find((c) => c.auth_scope === 'personal')?.id || ''
      }
      if (!targetId) {
        setAuthErr('未找到对应的个人授权连接器，请前往「工具箱 → 外部连接」手动绑定')
        return
      }
      await apiJSON(`/api/v1/connectors/${encodeURIComponent(targetId)}/personal-credential`, {
        method: 'PUT',
        body: JSON.stringify({
          token: authToken.trim(),
          account_label: authLabel.trim(),
        }),
      })
      setAuthDone(true)
      setAuthModalOpen(false)
      setAuthToken('')
    } catch (e: any) {
      setAuthErr(e?.message || '绑定失败，请稍后重试')
    } finally {
      setAuthSaving(false)
    }
  }

  let formattedArgs = block.args
  try {
    formattedArgs = JSON.stringify(JSON.parse(block.args), null, 2)
  } catch {
    // keep raw
  }

  function copyActive() {
    void copyTextReliable(tab === 'result' ? block.result || '' : formattedArgs).then((ok) => {
      if (ok) {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }
    })
  }

  return (
    <div className="overflow-hidden rounded-xl border border-black/[0.06] bg-[#F8F9FA]/85 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-black/[0.03]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ToolIcon className="h-3.5 w-3.5 shrink-0 text-[#71717A]" />
          <span className="shrink-0 font-medium text-[#27272A]">{toolMeta.label}</span>
          {argSummary && (
            <span
              className="min-w-0 truncate rounded bg-white/90 px-1.5 py-0.5 font-mono text-[10.5px] text-[#71717A]"
              title={argSummary}
            >
              {argSummary}
            </span>
          )}
          {!done ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#0B7A56]">
              <Loader2 className="h-3 w-3 animate-spin" />
              进行中
            </span>
          ) : ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
          ) : planBlocked ? (
            <span className="shrink-0 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
              规划模式拦截
            </span>
          ) : personalAuthNeeded ? (
            <span className="shrink-0 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
              {authDone ? '已绑定凭证' : '需个人授权'}
            </span>
          ) : (
            <span className="shrink-0 rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-600">
              未完成
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {block.tool === 'delegate_subagent' && Number(block.meta?.meta?.steps || 0) > 0 && (
            <span
              className="rounded bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-medium text-indigo-700"
              title={`隔离只读子专家「${String(block.meta?.meta?.role || '专项调研')}」独立运行 ${Number(block.meta?.meta?.steps || 0)} 步，调用 ${Number(block.meta?.meta?.tool_calls || 0)} 次工具`}
            >
              独立 {Number(block.meta?.meta?.steps || 0)} 步 · {Number(block.meta?.meta?.tool_calls || 0)} 工具
            </span>
          )}
          {block.parallel && (
            <span className="rounded bg-[#EEF7F3] px-1.5 py-0.5 text-[9.5px] font-medium text-[#0B7A56]">
              并行
            </span>
          )}
          {truncated && (
            <span
              className="rounded bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-800"
              title="输出过长已自动头尾折叠保护上下文窗口"
            >
              已折叠
            </span>
          )}
          {durLabel && (
            <span className="font-mono text-[10.5px] text-[#8E95A2]">{durLabel}</span>
          )}
          {block.step && block.step > 0 && (
            <span className="hidden rounded bg-black/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] text-[#71717A] sm:inline">
              #{block.step}
            </span>
          )}
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          )}
        </div>
      </button>

      {block.tool === 'todo_write' && <TodoChecklistInline args={block.args} />}

      {personalAuthNeeded && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-indigo-100 bg-indigo-50/60 px-3 py-2 text-[11.5px]">
          <div className="flex items-center gap-1.5 text-indigo-900">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            {authDone ? (
              <span className="font-medium text-emerald-700">
                已为当前账号加密绑定「{personalConnName}」个人凭证，重新发送问题即可自动调用。
              </span>
            ) : (
              <span>
                <strong>{personalConnName}</strong> 需要绑定您本人的个人凭证（按人隔离加密存储）
              </span>
            )}
          </div>
          {!authDone && (
            <button
              type="button"
              onClick={() => {
                setAuthErr('')
                setAuthModalOpen(true)
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-indigo-700"
            >
              <KeyRound className="h-3 w-3" />
              立即绑定个人凭证
            </button>
          )}
        </div>
      )}

      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setAuthModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-lg bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-semibold text-[#1D2129]">绑定个人 MCP 凭证 · {personalConnName}</h3>
              </div>
              <button
                type="button"
                aria-label="关闭聊天内个人凭证弹窗"
                onClick={() => setAuthModalOpen(false)}
                className="text-[#86909C] hover:text-[#1D2129]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs">
              <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 p-3 text-[11px] leading-relaxed text-indigo-900">
                凭证经 AES-256-GCM 独立加密存入您的个人保险库，仅您本人调用时动态注入，管理员与其他同事不可见。
              </div>
              <div>
                <label htmlFor="chat-personal-label" className="mb-1 block font-medium text-[#4E5969]">
                  个人账号备注（可选）
                </label>
                <input
                  id="chat-personal-label"
                  name="personal_mcp_account_label"
                  autoComplete="off"
                  value={authLabel}
                  onChange={(e) => setAuthLabel(e.target.value)}
                  placeholder="例如：alice@corpdock.ai"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3"
                />
              </div>
              <div>
                <label htmlFor="chat-personal-token" className="mb-1 block font-medium text-[#4E5969]">
                  个人 Access Token / API Key *
                </label>
                <input
                  id="chat-personal-token"
                  name="personal_mcp_access_token"
                  type="password"
                  autoComplete="new-password"
                  value={authToken}
                  onChange={(e) => setAuthToken(e.target.value)}
                  placeholder="粘贴您的 Personal Access Token"
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] px-3 font-mono"
                />
              </div>
              {authErr && <div className="text-[11px] text-rose-600">{authErr}</div>}
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E5E7EB] px-5 py-3">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="rounded-lg border border-[#E5E7EB] px-4 py-1.5 text-xs text-[#4E5969]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={authSaving || !authToken.trim()}
                onClick={handleQuickPersonalBind}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {authSaving ? '加密保存中...' : '保存个人凭证'}
              </button>
            </div>
          </div>
        </div>
      )}

      {open && (
        <div className="border-t border-black/[0.06] bg-white">
          <div className="flex items-center justify-between border-b border-black/[0.06] bg-[#FAFAFA] px-3 py-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setTab('result')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  tab === 'result'
                    ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                执行结果
              </button>
              <button
                type="button"
                onClick={() => setTab('args')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  tab === 'args'
                    ? 'bg-white text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                请求参数
              </button>
              <span className="ml-1.5 font-mono text-[10px] text-[#A1A1AA]">{block.tool}</span>
            </div>
            <button
              type="button"
              onClick={copyActive}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#71717A] hover:bg-black/[0.05] hover:text-[#18181B]"
            >
              {copied ? <Check className="h-3 w-3 text-[#0D9468]" /> : <Copy className="h-3 w-3" />}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          {tab === 'result' && block.tool === 'delegate_subagent' && block.result ? (
            <div className="max-h-72 overflow-auto bg-white px-3.5 py-2.5 text-[12px] leading-relaxed text-[#27272A]">
              <RichMarkdown content={block.result} />
            </div>
          ) : tab === 'result' &&
            block.result &&
            (block.tool === 'sandbox_edit_file' ||
              block.tool === 'wiki_replace_text' ||
              (block.result.includes('\n@@') && (block.result.includes('\n+') || block.result.includes('\n-')))) ? (
            <div className="max-h-64 overflow-auto bg-white p-2 font-mono text-[11px] leading-relaxed">
              {block.result.split('\n').map((line, li) => {
                const cls =
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'bg-emerald-50/90 text-emerald-900'
                    : line.startsWith('-') && !line.startsWith('---')
                      ? 'bg-rose-50/90 text-rose-900'
                      : line.startsWith('@@')
                        ? 'bg-sky-50 text-sky-800 font-semibold'
                        : 'text-[#3F3F46]'
                return (
                  <div key={li} className={`whitespace-pre-wrap break-all px-2 py-0.2 ${cls}`}>
                    {line || ' '}
                  </div>
                )
              })}
            </div>
          ) : (
            <pre className="max-h-60 overflow-auto bg-white p-3 font-mono text-[11.5px] leading-relaxed text-[#3F3F46]">
              {tab === 'result' ? block.result || '等待结果...' : formattedArgs}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

function ExecutionTraceGroup({
  items,
  defaultOpen,
}: {
  items: Array<Extract<DisplayBlock, { kind: 'thinking' | 'tool' }>>
  defaultOpen: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => {
    if (defaultOpen) setOpen(true)
  }, [defaultOpen])

  const toolItems = items.filter((it): it is ToolBlock => it.kind === 'tool')
  const thinkCount = items.filter((it) => it.kind === 'thinking').length
  const totalDurMs = toolItems.reduce((acc, t) => acc + Number(t.meta?.duration_ms || 0), 0)
  const totalDurLabel = formatDurationMs(totalDurMs)
  const hasLoopGuard = items.some(
    (it) => it.kind === 'thinking' && (it.content.includes('循环守卫') || it.content.includes('上下文预算自愈')),
  )
  const uniqueLabels = Array.from(
    new Set(
      toolItems.map(
        (t) => TOOL_BADGE_MAP[t.tool]?.label || (t.tool.startsWith('mcp_') ? '外部工具' : t.tool),
      ),
    ),
  )
  const latestTodo = [...toolItems].reverse().find((t) => t.tool === 'todo_write')

  return (
    <div className="space-y-1.5">
      <div className="overflow-hidden rounded-lg border border-[#EAECEF] bg-[#FAFAFB] text-xs">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-3 py-2 text-left transition hover:bg-[#F2F3F5]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Zap className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
            <span className="shrink-0 font-medium text-[#1F2329]">
              {toolItems.length > 0
                ? `已完成 ${toolItems.length} 次工具调用`
                : `已完成 ${thinkCount} 段自主思考`}
            </span>
            {uniqueLabels.length > 0 && (
              <span className="truncate text-[11.5px] text-[#646A73]">
                {uniqueLabels.slice(0, 3).join(' · ')}
                {uniqueLabels.length > 3 ? ` 等 ${uniqueLabels.length} 项` : ''}
              </span>
            )}
            {hasLoopGuard && (
              <Tag color="warning" variant="filled" className="m-0 shrink-0 text-[10.5px]">
                守卫已介入
              </Tag>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-[#8F959E]">
            {totalDurLabel && <span className="font-mono">{totalDurLabel}</span>}
            <span>{open ? '收起过程' : '查看过程'}</span>
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </div>
        </button>

        {!open && latestTodo && <TodoChecklistInline args={latestTodo.args} />}

        {open && (
          <div className="border-t border-[#EFEFF2] bg-white px-3 py-2.5">
            <div className="ml-1.5 space-y-2 border-l-2 border-[#E5E7EB] pl-3">
              {items.map((it, i) =>
                it.kind === 'thinking' ? (
                  <ThinkingCard key={i} content={it.content} />
                ) : (
                  <ToolInspectorCard key={i} block={it} />
                ),
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function AuthImageThumb({
  url,
  alt,
  onOpen,
}: {
  url: string
  alt: string
  onOpen: (blobUrl: string) => void
}) {
  const [blobUrl, setBlobUrl] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    let created = ''
    fetchBlobUrlWithAuth(url)
      .then((u) => {
        if (!alive) {
          URL.revokeObjectURL(u)
          return
        }
        created = u
        setBlobUrl(u)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
      if (created) URL.revokeObjectURL(created)
    }
  }, [url])

  if (failed || !blobUrl) return null
  return (
    <button
      type="button"
      onClick={() => onOpen(blobUrl)}
      className="group mt-2.5 block max-w-[85%] overflow-hidden rounded-[10px] border border-black/[0.08] bg-[#F8F9FA] text-left transition hover:border-black/[0.16] hover:shadow-md"
      title="点击查看大图"
    >
      <img
        src={blobUrl}
        alt={alt}
        className="max-h-[280px] max-w-full cursor-zoom-in object-contain transition-transform duration-200 group-hover:scale-[1.01]"
      />
    </button>
  )
}

type PreviewPayload = {
  artId?: string
  title: string
  kind: 'html' | 'image' | 'xlsx' | 'docx' | 'pdf' | 'text'
  url?: string
  blob?: Blob
  text?: string
  language?: string
  revokeOnClose?: boolean
  sheets?: XLSXSheetPreview[]
  activeSheet?: number
  downloadUrl: string
}

function readChatDraft(key: string) {
  try {
    return { key, value: key ? sessionStorage.getItem(key) || '' : '' }
  } catch {
    return { key, value: '' }
  }
}

export default function AgentChatPanel({
  agent,
  modelProviderId,
  models: propModels,
  onSelectModel,
  sessionId,
  onSessionChange,
  events,
  onEventsChange,
  onCompleted,
  onForkedSession,
  onNewSession,
  compact = false,
  headerTitle,
  kbs: propKBs,
  skills: propSkills,
  prefillPrompt,
  prefillSkillSlug,
  prefillKbIds,
  onConsumedPrefill,
  currentUserId,
  currentUserRole,
}: Props) {
  const confirmAction = useConfirmAction()
  const draftStorageKey = chatDraftKey(currentUserId, compact, sessionId, agent?.id)
  const [draft, setDraft] = useState(() => readChatDraft(draftStorageKey))
  if (draft.key !== draftStorageKey) setDraft(readChatDraft(draftStorageKey))
  const prompt = draft.key === draftStorageKey ? draft.value : ''

  function setPrompt(value: React.SetStateAction<string>) {
    setDraft((prev) => {
      if (prev.key !== draftStorageKey) return prev
      return { key: prev.key, value: typeof value === 'function' ? value(prev.value) : value }
    })
  }

  useEffect(() => {
    if (!draft.key) return
    try {
      if (draft.value) sessionStorage.setItem(draft.key, draft.value)
      else sessionStorage.removeItem(draft.key)
    } catch {
      // ignore storage errors
    }
  }, [draft])
  const [running, setRunning] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [streamingThinking, setStreamingThinking] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<
    Array<{
      filename: string
      parsed?: boolean
      parser_used?: string
      parsed_chars?: number
      parsed_key?: string
      parsed_preview?: string
    }>
  >([])
  const [uploadedImages, setUploadedImages] = useState<Array<{ filename: string; object_key: string; image_url: string }>>([])
  const [previewUrl, setPreviewUrl] = useState<PreviewPayload | null>(null)
  const [previewMode, setPreviewMode] = useState<'split' | 'modal'>('split')
  const [canvasArchiveOpen, setCanvasArchiveOpen] = useState(false)
  const [canvasArchiveKbId, setCanvasArchiveKbId] = useState('')
  const [canvasArchiving, setCanvasArchiving] = useState(false)
  const [lightbox, setLightbox] = useState<{ src: string; alt?: string; downloadUrl?: string; filename?: string } | null>(null)
  const [openInfoIdx, setOpenInfoIdx] = useState<number | null>(null)
  const [editingUserIdx, setEditingUserIdx] = useState<number | null>(null)
  const [editingUserDraft, setEditingUserDraft] = useState('')
  const [retryModelIdx, setRetryModelIdx] = useState<number | null>(null)
  const [actionToast, setActionToast] = useState('')
  const [pendingSteers, setPendingSteers] = useState<string[]>([])
  const [steeringBusy, setSteeringBusy] = useState(false)

  // Mentions (@KB/@Doc/@Skill) & Slash Commands (/)
  const [allKBs, setAllKBs] = useState<KBItem[]>(propKBs || [])
  const [allSkills, setAllSkills] = useState<SkillItem[]>(propSkills || [])
  const [allDocs, setAllDocs] = useState<Array<{ id: string; kb_id: string; kb_name: string; filename: string }>>([])
  const [allCommands, setAllCommands] = useState<CustomCommandItem[]>([])
  const [teamPresets, setTeamPresets] = useState<
    Array<{
      id: string
      title: string
      category: string
      description: string
      prompt: string
      created_by_name: string
      use_count: number
      can_delete?: boolean
    }>
  >([])
  const [newPresetOpen, setNewPresetOpen] = useState(false)
  const [newPresetTitle, setNewPresetTitle] = useState('')
  const [newPresetDesc, setNewPresetDesc] = useState('')
  const [newPresetPrompt, setNewPresetPrompt] = useState('')
  const [newPresetScope, setNewPresetScope] = useState<'dept' | 'company' | 'personal'>('dept')
  const [savingPreset, setSavingPreset] = useState(false)

  const [scopedKBs, setScopedKBs] = useState<Array<{ id: string; name: string }>>([])
  const [scopedDocs, setScopedDocs] = useState<Array<{ id: string; name: string }>>([])
  const [scopedSkills, setScopedSkills] = useState<Array<{ slug: string; name: string }>>([])
  const [pickerMode, setPickerMode] = useState<'none' | 'mention' | 'command' | 'template'>('none')
  const [templateCat, setTemplateCat] = useState<string>('全部')
  const [pickerFilter, setPickerFilter] = useState('')

  // Permission Mode, Web Search, 3-Level Thinking Effort & Live Agent Loop Telemetry
  const canEnableFullAccess = currentUserRole === 'super_admin' || currentUserRole === 'dept_admin'
  const [permMode, setPermMode] = useState<'ask' | 'plan_only' | 'confirm_writes' | 'default_safe' | 'full_access'>('default_safe')
  const [confirmFullModal, setConfirmFullModal] = useState(false)
  const [thinkingEffort, setThinkingEffort] = useState<'low' | 'auto' | 'high'>('auto')
  const [webSearchEnabled, setWebSearchEnabled] = useState(true)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [liveStep, setLiveStep] = useState<{
    step: number
    maxSteps: number
    activeTool?: string
    estTokens?: number
    maxCtxTokens?: number
    startedAt: number
  } | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [askCustomDrafts, setAskCustomDrafts] = useState<Record<number, string>>({})
  const [pinnedPlanOpen, setPinnedPlanOpen] = useState(false)
  const [activePinnedRule, setActivePinnedRule] = useState('')

  useEffect(() => {
    if (!sessionId) {
      setActivePinnedRule('')
      return
    }
    setActivePinnedRule('')
    let cancelled = false
    apiJSON<{ pinned_instructions?: string }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/context-stats`)
      .then((res) => {
        if (!cancelled) setActivePinnedRule((res?.pinned_instructions || '').trim())
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [sessionId])

  useEffect(() => {
    if (!running || !liveStep?.startedAt) {
      setElapsedMs(0)
      return
    }
    const id = setInterval(() => {
      setElapsedMs(Date.now() - liveStep.startedAt)
    }, 200)
    return () => clearInterval(id)
  }, [running, liveStep?.startedAt])

  // Citation Drawer, Feedback, Save-to-KB modal
  const [activeCitations, setActiveCitations] = useState<{ list: CitationItem[]; selectedIdx: number } | null>(null)
  const citationCardRefs = useRef<Record<number, HTMLDivElement | null>>({})
  const [citationDocReader, setCitationDocReader] = useState<{ kbId: string; docId: string; highlight?: string } | null>(null)
  const [voiceListening, setVoiceListening] = useState(false)
  const [voiceInterim, setVoiceInterim] = useState('')
  const voiceRecRef = useRef<VoiceRecognitionInstance | null>(null)
  const voicePressStartRef = useRef<number>(0)
  const voiceSupported = isVoiceDictationSupported()

  const stopVoiceDictation = () => {
    try {
      voiceRecRef.current?.stop()
    } catch {
      // ignore
    }
    voiceRecRef.current = null
    setVoiceListening(false)
    setVoiceInterim('')
  }

  const startVoiceDictation = () => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      showToast('当前浏览器不支持原生语音听写（建议使用 Chrome / Edge）')
      return
    }
    stopVoiceDictation()
    try {
      const rec = new Ctor()
      rec.lang = resolveSpeechLang(document.documentElement.lang)
      rec.continuous = true
      rec.interimResults = true
      rec.onresult = (ev: any) => {
        let finalSeg = ''
        let interimSeg = ''
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const transcript = String(ev.results[i]?.[0]?.transcript || '')
          if (ev.results[i]?.isFinal) {
            finalSeg += transcript
          } else {
            interimSeg += transcript
          }
        }
        if (finalSeg.trim()) {
          setPrompt((prev) => appendDictatedText(prev, finalSeg))
        }
        setVoiceInterim(interimSeg)
      }
      rec.onerror = (ev: any) => {
        const code = String(ev?.error || '')
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          showToast('麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问')
        }
        setVoiceListening(false)
        setVoiceInterim('')
      }
      rec.onend = () => {
        setVoiceListening(false)
        setVoiceInterim('')
        voiceRecRef.current = null
      }
      voiceRecRef.current = rec
      setVoiceListening(true)
      rec.start()
    } catch {
      setVoiceListening(false)
      showToast('无法启动语音听写，请检查麦克风设备')
    }
  }

  useEffect(() => {
    return () => {
      try {
        voiceRecRef.current?.abort()
      } catch {}
    }
  }, [])

  // Smooth-scroll the right-side reference drawer straight to the clicked citation card
  useEffect(() => {
    if (!activeCitations) return
    const raf = requestAnimationFrame(() => {
      const target = citationCardRefs.current[activeCitations.selectedIdx]
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
    return () => cancelAnimationFrame(raf)
  }, [activeCitations?.selectedIdx, activeCitations?.list])
  const [feedbackMap, setFeedbackMap] = useState<Record<string, 'up' | 'down'>>({})
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [saveKbContent, setSaveKbContent] = useState<string | null>(null)
  const [saveKbMode, setSaveKbMode] = useState<'document' | 'faq'>('document')
  const [saveKbTargetId, setSaveKbTargetId] = useState('')
  const [saveKbFilename, setSaveKbFilename] = useState('')
  const [saveKbQuestion, setSaveKbQuestion] = useState('')
  const [saveKbSimilar, setSaveKbSimilar] = useState('')
  const [savingKb, setSavingKb] = useState(false)
  const [saveWikiContent, setSaveWikiContent] = useState<string | null>(null)
  const [saveWikiSpaces, setSaveWikiSpaces] = useState<Array<{ id: string; name: string }>>([])
  const [saveWikiSpaceId, setSaveWikiSpaceId] = useState('')
  const [saveWikiTitle, setSaveWikiTitle] = useState('')
  const [saveWikiType, setSaveWikiType] = useState('guide')
  const [savingWiki, setSavingWiki] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const promptTextareaRef = useRef<HTMLTextAreaElement>(null)
  const [dragActive, setDragActive] = useState(false)
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false)
  const [inChatQuery, setInChatQuery] = useState('')
  const [inChatHitCursor, setInChatHitCursor] = useState(0)
  const [htmlPreviewTab, setHtmlPreviewTab] = useState<'render' | 'source'>('render')
  const [canvasRefineDraft, setCanvasRefineDraft] = useState('')
  const [canvasCopied, setCanvasCopied] = useState(false)
  const [resolvedApprovalIds, setResolvedApprovalIds] = useState<string[]>([])

  useEffect(() => {
    setResolvedApprovalIds([])
  }, [sessionId])

  useEffect(() => {
    const el = promptTextareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [prompt])
  const bottomRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const reply = useRef(new ReplyBuffer())
  function clearReply() {
    const partial = reply.current.drain()
    setStreamingText('')
    return partial
  }
  const streamingSessionRef = useRef<string | null>(null)
  const uploadSessionRef = useRef('')
  const uploadControllersRef = useRef(new Set<AbortController>())

  useEffect(() => () => {
    abortRef.current?.abort()
    abortRef.current = null
    for (const controller of uploadControllersRef.current) controller.abort()
    uploadControllersRef.current.clear()
  }, [])

  useLayoutEffect(() => {
    if (uploadSessionRef.current && uploadSessionRef.current !== sessionId) {
      for (const controller of uploadControllersRef.current) controller.abort()
      uploadControllersRef.current.clear()
      uploadSessionRef.current = ''
      setUploading(false)
      setUploadedFiles([])
      setUploadedImages([])
    }
  }, [sessionId])

  useLayoutEffect(() => {
    if (abortRef.current && streamingSessionRef.current && sessionId !== streamingSessionRef.current) {
      abortRef.current.abort()
      abortRef.current = null
      streamingSessionRef.current = null
      setRunning(false)
      clearReply()
      setStreamingThinking('')
      setLiveStep(null)
      setPendingSteers([])
      setSteeringBusy(false)
    }
    if (!sessionId || streamingSessionRef.current === sessionId) return
    let cancelled = false
    apiJSON<{ running?: boolean; seq?: number }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/status`)
      .then(async (st) => {
        if (cancelled || abortRef.current || !st?.running) return
        const ctrl = new AbortController()
        abortRef.current = ctrl
        streamingSessionRef.current = sessionId
        setRunning(true)
        showToast('已继续接收正在生成的回复')
        try {
          const existingMaxSeq = events.reduce((mx, ev) => {
            const s = Number(ev.metadata?.seq || 0)
            return Number.isFinite(s) && s > mx ? s : mx
          }, 0)
          const res = await fetch(
            `/api/v1/sessions/${encodeURIComponent(sessionId)}/stream?after_seq=${existingMaxSeq}`,
            {
              headers: apiHeaders(),
              signal: ctrl.signal,
            },
          )
          if (ctrl.signal.aborted || abortRef.current !== ctrl) return
          const reader = res.body?.getReader()
          if (!reader) return
          const decoder = new TextDecoder()
          let buffer = ''
          while (true) {
            const { value, done } = await reader.read()
            if (ctrl.signal.aborted || abortRef.current !== ctrl) return
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const frames = buffer.split('\n\n')
            buffer = frames.pop() ?? ''
            for (const frame of frames) {
              const dataLine = frame.split('\n').find((l) => l.startsWith('data: '))
              if (!dataLine) continue
              const parsed = JSON.parse(dataLine.slice(6)) as AgentEvent
              const incomingSeq = Number(parsed.metadata?.seq || 0)
              const appendDedup = (prev: AgentEvent[]) => {
                if (incomingSeq > 0 && prev.some((ev) => Number(ev.metadata?.seq || 0) === incomingSeq)) {
                  return prev
                }
                return [...prev, parsed]
              }
              if ((parsed.type as string) === 'message_delta' && parsed.content) {
                setStreamingText(reply.current.append(parsed.content))
              } else if ((parsed.type as string) === 'thinking_delta' && parsed.content) {
                setStreamingThinking((prev) => prev + parsed.content)
              } else if (parsed.type === 'user' && parsed.metadata?.steered) {
                setPendingSteers((prev) => prev.filter((s) => s !== parsed.content))
                onEventsChange(appendDedup)
              } else if (parsed.type !== 'session' && parsed.type !== 'user') {
                if (parsed.type === 'message' || parsed.type === 'tool_call' || parsed.type === 'done' || parsed.type === 'error') {
                  clearReply()
                }
                if (parsed.type === 'thinking' || parsed.type === 'message' || parsed.type === 'done' || parsed.type === 'error') {
                  setStreamingThinking('')
                }
                onEventsChange(appendDedup)
              }
            }
          }
          if (!ctrl.signal.aborted && abortRef.current === ctrl) onCompleted?.()
        } catch {
          // ignore abort
        } finally {
          if (abortRef.current === ctrl) {
            abortRef.current = null
            streamingSessionRef.current = null
            setRunning(false)
            clearReply()
            setStreamingThinking('')
          }
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [sessionId])

  function stopStreaming() {
    const activeSid = streamingSessionRef.current || sessionId
    if (activeSid) {
      fetch(`/api/v1/sessions/${encodeURIComponent(activeSid)}/cancel`, {
        method: 'POST',
        headers: apiHeaders(),
      }).catch(() => {})
    }
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
      streamingSessionRef.current = null
      setRunning(false)
      const partial = clearReply()
      if (partial) {
        onEventsChange((prev) => [...prev, { type: 'message', content: partial + '\n\n*(已停止生成)*' }])
      }
      setStreamingThinking('')
      setLiveStep(null)
      showToast('已停止生成')
    }
  }

  async function handleSteer(overrideText?: string) {
    const text = (overrideText ?? prompt).trim()
    const activeSid = streamingSessionRef.current || sessionId
    if (!text || !running || !activeSid || steeringBusy) return
    setSteeringBusy(true)
    try {
      const res = await fetch(`/api/v1/sessions/${encodeURIComponent(activeSid)}/steer`, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ content: text }),
      })
      if (res.ok) {
        if (!overrideText) setPrompt('')
        setPendingSteers((prev) => [...prev, text])
        showToast('已记录你的补充说明，将在下一步生效')
      } else {
        const j = await res.json().catch(() => ({}))
        showToast(j?.error || '当前回复即将完成，稍后可直接发送')
      }
    } finally {
      setSteeringBusy(false)
    }
  }

  function showToast(msg: string) {
    setActionToast(msg)
    setTimeout(() => setActionToast(''), 3000)
  }

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (lightbox) {
        setLightbox(null)
      } else if (citationDocReader) {
        setCitationDocReader(null)
      } else if (previewUrl) {
        if (previewUrl.revokeOnClose && previewUrl.url) URL.revokeObjectURL(previewUrl.url)
        setPreviewUrl(null)
      } else if (activeCitations) {
        setActiveCitations(null)
      } else if (openInfoIdx !== null) {
        setOpenInfoIdx(null)
      } else if (pickerMode !== 'none') {
        setPickerMode('none')
      } else if (running && !compact) {
        stopStreaming()
      }
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [lightbox, citationDocReader, previewUrl, activeCitations, openInfoIdx, pickerMode, running, compact])

  useEffect(() => {
    if (propKBs) setAllKBs(propKBs)
  }, [propKBs])

  useEffect(() => {
    if (propSkills) setAllSkills(propSkills)
  }, [propSkills])

  useEffect(() => {
    apiJSON<{ docs: any[]; commands: CustomCommandItem[] }>('/api/v1/portal/overview')
      .then((res) => {
        setAllDocs(res.docs || [])
        setAllCommands(res.commands || [])
      })
      .catch(() => {})
    apiJSON<{ items: any[] }>('/api/v1/prompt-presets')
      .then((res) => setTeamPresets(res.items || []))
      .catch(() => {})
    if (!propKBs) {
      apiJSON<{ items: KBItem[] }>('/api/v1/knowledge-bases')
        .then((r) => setAllKBs(r.items || []))
        .catch(() => {})
    }
    if (!propSkills) {
      apiJSON<{ items: SkillItem[] }>('/api/v1/skills')
        .then((r) => setAllSkills(r.items || []))
        .catch(() => {})
    }
  }, [])

  // Refresh mentionable docs/commands whenever user opens @ or / picker so newly uploaded KB docs appear immediately
  useEffect(() => {
    if (pickerMode !== 'mention' && pickerMode !== 'command') return
    apiJSON<{ docs: any[]; commands: CustomCommandItem[] }>('/api/v1/portal/overview')
      .then((res) => {
        setAllDocs(res.docs || [])
        setAllCommands(res.commands || [])
      })
      .catch(() => {})
  }, [pickerMode])

  useEffect(() => {
    if (prefillPrompt || prefillSkillSlug || (prefillKbIds && prefillKbIds.length > 0)) {
      if (prefillPrompt) setPrompt(prefillPrompt)
      if (prefillSkillSlug) {
        const sk = allSkills.find((s) => s.slug === prefillSkillSlug)
        setScopedSkills([{ slug: prefillSkillSlug, name: sk?.name || prefillSkillSlug }])
      }
      if (prefillKbIds && prefillKbIds.length > 0) {
        setScopedKBs(
          prefillKbIds.map((id) => ({ id, name: allKBs.find((k) => k.id === id)?.name || id })),
        )
      }
      onConsumedPrefill?.()
    }
  }, [prefillPrompt, prefillSkillSlug, prefillKbIds])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [events, streamingText, streamingThinking])

  async function handleFileUpload(file: File) {
    const sid = sessionId || uploadSessionRef.current || newClientSessionId()
    uploadSessionRef.current = sid
    if (!sessionId) {
      const nextKey = chatDraftKey(currentUserId, compact, sid, agent?.id)
      try {
        if (draftStorageKey && nextKey && prompt) {
          sessionStorage.setItem(nextKey, prompt)
          sessionStorage.removeItem(draftStorageKey)
        }
      } catch {
        // ignore storage errors
      }
      onSessionChange(sid)
    }
    const controller = new AbortController()
    uploadControllersRef.current.add(controller)
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/v1/sessions/${encodeURIComponent(sid)}/upload`, {
        method: 'POST',
        headers: apiHeaders(),
        body: fd,
        signal: controller.signal,
      })
      if (controller.signal.aborted || uploadSessionRef.current !== sid) return
      if (res.ok) {
        const data = await res.json()
        if (controller.signal.aborted || uploadSessionRef.current !== sid) return
        if (data.is_image && data.object_key && data.image_url) {
          setUploadedImages((prev) => [
            ...prev,
            { filename: data.filename, object_key: data.object_key, image_url: data.image_url },
          ])
          showToast(`已添加图片：${data.filename}`)
        } else {
          setUploadedFiles((prev) => [
            ...prev,
            {
              filename: data.filename,
              parsed: Boolean(data.parsed),
              parser_used: data.parser_used || '',
              parsed_chars: Number(data.parsed_chars || 0),
              parsed_key: data.parsed_key || '',
              parsed_preview: data.parsed_preview || '',
            },
          ])
          if (data.parsed && data.parsed_chars > 0) {
            const charLabel =
              data.parsed_chars >= 1000
                ? `${(data.parsed_chars / 1000).toFixed(1)}K 字`
                : `${data.parsed_chars} 字`
            showToast(`已自动解析文档：${data.filename}（${charLabel}，可直接提问）`)
          } else {
            showToast(`已添加附件：${data.filename}`)
          }
        }
      } else {
        let errMsg = `上传失败 (${res.status})`
        try {
          const j = await res.json()
          if (j?.error) errMsg = String(j.error)
        } catch {}
        if (!controller.signal.aborted && uploadSessionRef.current === sid) showToast(errMsg)
      }
    } catch (err: any) {
      if (!controller.signal.aborted && uploadSessionRef.current === sid) showToast(err?.message || '上传失败')
    } finally {
      uploadControllersRef.current.delete(controller)
      if (uploadSessionRef.current === sid) setUploading(uploadControllersRef.current.size > 0)
    }
  }

  function handlePaste(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const file = it.getAsFile()
        if (file) {
          e.preventDefault()
          const ext = file.type.split('/')[1] || 'png'
          const named = new File([file], `paste-${Date.now()}.${ext}`, { type: file.type })
          handleFileUpload(named)
          break
        }
      }
    }
  }

  async function handleSend(overridePrompt?: string, overrideModelId?: string, maxStepsOverride?: number) {
    const text = (overridePrompt ?? prompt).trim()
    if ((!text && uploadedImages.length === 0 && uploadedFiles.length === 0) || running || uploadControllersRef.current.size > 0) return

    // Built-in client-side runtime slash commands (/compact, /plan, /ask, /auto)
    if (!overridePrompt && uploadedImages.length === 0 && uploadedFiles.length === 0) {
      const compactCmd = parseSlashCompactCommand(text)
      if (compactCmd.isCompact) {
        setPrompt('')
        setPickerMode('none')
        if (!sessionId) {
          showToast('当前尚未开始对话，暂无历史上下文可压缩')
          return
        }
        setRunning(true)
        try {
          const res = await apiJSON<{
            compacted: boolean
            message?: string
            compacted_turns: number
            saved_tokens: number
          }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/compact`, {
            method: 'POST',
            body: JSON.stringify({
              agent_id: agent?.id || '',
              model_provider_id: modelProviderId || '',
              focus: compactCmd.focus,
            }),
          })
          if (!res.compacted) {
            showToast(res.message || '当前历史对话较短，无需压缩')
          } else {
            const evRes = await apiJSON<{ items: AgentEvent[] }>(`/api/v1/sessions/${encodeURIComponent(sessionId)}/events`)
            onEventsChange(evRes.items || [])
            showToast(`已压缩 ${res.compacted_turns} 轮较早历史，节省约 ${formatTokenCount(res.saved_tokens)} Tokens`)
            onCompleted?.()
          }
        } catch (e: any) {
          showToast('上下文压缩失败：' + (e?.message || '请稍后重试'))
        } finally {
          setRunning(false)
        }
        return
      }
      if (/^\/uncompact$/i.test(text)) {
        setPrompt('')
        setPickerMode('none')
        if (!sessionId) {
          showToast('当前尚无已压缩的会话记录')
          return
        }
        setRunning(true)
        try {
          const res = await apiJSON<{ uncompacted: boolean; message?: string }>(
            `/api/v1/sessions/${encodeURIComponent(sessionId)}/uncompact`,
            { method: 'POST' },
          )
          showToast(res.message || (res.uncompacted ? '已无损撤销上次上下文压缩，原文已恢复' : '当前无需撤销压缩'))
          onCompleted?.()
        } catch (e: any) {
          showToast('撤销压缩失败：' + (e?.message || '请稍后重试'))
        } finally {
          setRunning(false)
        }
        return
      }
      if (/^\/plan$/i.test(text)) {
        setPrompt('')
        setPickerMode('none')
        setPermMode('plan_only')
        showToast('已切换为「只读规划」模式：助手仅查阅分析与制定方案，不执行写入')
        return
      }
      if (/^\/ask$/i.test(text)) {
        setPrompt('')
        setPickerMode('none')
        setPermMode('ask')
        showToast('已切换为「问答模式 · Ask」：纯只读查知识库、读文档与联网检索，零写操作零代码执行')
        return
      }
      if (/^\/confirm$/i.test(text)) {
        setPrompt('')
        setPickerMode('none')
        setPermMode('confirm_writes')
        showToast('已切换为「写入确认」模式：运行脚本、修改文件或文档前均会弹出确认卡')
        return
      }
      if (/^\/auto$/i.test(text)) {
        setPrompt('')
        setPickerMode('none')
        setPermMode('default_safe')
        showToast('已切换为「智能安全」模式：常规只读与沙箱自动执行，标记需确认的技能与高危操作暂停')
        return
      }
      if (/^\/clear$/i.test(text)) {
        setPrompt('')
        setPickerMode('none')
        if (onNewSession) {
          onNewSession()
        } else {
          onSessionChange('')
          onEventsChange([])
        }
        showToast('已开启全新空白上下文对话（/clear）')
        return
      }
      const pinCmd = parseSlashPinCommand(text)
      if (pinCmd.isPin) {
        setPrompt('')
        setPickerMode('none')
        if (!sessionId) {
          showToast('请先发送第一条消息建立会话后，再使用 /pin 固定本会话规则')
          return
        }
        try {
          await apiJSON(`/api/v1/sessions/${encodeURIComponent(sessionId)}/pinned-instructions`, {
            method: 'PUT',
            body: JSON.stringify({ pinned_instructions: pinCmd.clear ? '' : pinCmd.rule }),
          })
          setActivePinnedRule(pinCmd.clear ? '' : pinCmd.rule)
          showToast(
            pinCmd.clear
              ? '已清空本会话固定规则（/pin clear）'
              : `已固定本会话规则（压缩不丢失）：${pinCmd.rule.slice(0, 36)}`,
          )
          onCompleted?.()
        } catch (e: any) {
          showToast('保存固定规则失败：' + (e?.message || '请稍后重试'))
        }
        return
      }
      const maxCmd = parseSlashMaxCommand(text)
      if (maxCmd.isMax) {
        if (!maxCmd.rest) {
          setPrompt(`/max ${maxCmd.maxSteps} `)
          showToast(`已设置本轮最大执行 ${maxCmd.maxSteps} 轮，请在后面继续输入你的任务后回车发送`)
          return
        }
        setPrompt('')
        await handleSend(maxCmd.rest, overrideModelId, maxCmd.maxSteps)
        return
      }
    }

    const effectiveText =
      text ||
      (uploadedImages.length > 0
        ? '请帮我解读这张图片里的关键信息。'
        : '请帮我总结并解读这份附件文档的核心内容。')
    setRunning(true)
    const runStartedAt = Date.now()
    setLiveStep({ step: 1, maxSteps: maxStepsOverride || agent?.max_iterations || 12, startedAt: runStartedAt })
    setPickerMode('none')
    setRetryModelIdx(null)
    if (!overridePrompt) {
      setPrompt('')
      if (!sessionId && draftStorageKey) {
        try { sessionStorage.removeItem(draftStorageKey) } catch { /* Storage disabled. */ }
      }
    }

    const sid = sessionId || uploadSessionRef.current || newClientSessionId()
    streamingSessionRef.current = sid
    if (!sessionId) onSessionChange(sid)

    const enrichedPrompt =
      uploadedFiles.length > 0
        ? `${effectiveText}\n\n[已上传到沙箱 /workspace/uploads/ 的附件: ${uploadedFiles.map((f) => f.filename).join(', ')}]`
        : effectiveText

    const sendAttachmentKeys = uploadedFiles.map((f) => f.parsed_key || '').filter(Boolean)
    const sendImageKeys = uploadedImages.map((im) => im.object_key)
    const sendImageURLs = uploadedImages.map((im) => im.image_url)

    onEventsChange((prev) => [
      ...prev,
      {
        type: 'user',
        content: enrichedPrompt,
        metadata: sendImageURLs.length > 0 ? { images: sendImageURLs } : undefined,
      },
    ])
    setUploadedFiles([])
    setUploadedImages([])

    const ac = new AbortController()
    abortRef.current = ac

    try {
      const res = await fetch('/api/v1/chat/stream', {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        signal: ac.signal,
        body: JSON.stringify({
          session_id: sid,
          agent_id: agent?.id || '',
          model_provider_id: overrideModelId !== undefined ? overrideModelId : (modelProviderId || ''),
          prompt: enrichedPrompt,
          channel: 'web',
          attachment_keys: sendAttachmentKeys,
          image_keys: sendImageKeys,
          image_urls: sendImageURLs,
          scoped_kb_ids: scopedKBs.map((k) => k.id),
          scoped_doc_ids: scopedDocs.map((d) => d.id),
          preferred_skill_slugs: scopedSkills.map((s) => s.slug),
          permission_mode: permMode,
          thinking_effort: thinkingEffort,
          enable_web_search: webSearchEnabled,
          max_steps_override: maxStepsOverride || 0,
        }),
      })
      if (ac.signal.aborted || abortRef.current !== ac) return
      if (!res.ok) {
        let errText = `请求失败 (${res.status})`
        try {
          const j = await res.json()
          if (j?.error) errText = String(j.error)
        } catch {}
        if (ac.signal.aborted || abortRef.current !== ac) return
        onEventsChange((prev) => [...prev, { type: 'error', content: errText }])
        return
      }
      const reader = res.body?.getReader()
      const decoder = new TextDecoder()
      if (!reader) return

      clearReply()
      setStreamingThinking('')
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (ac.signal.aborted || abortRef.current !== ac) return
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const frames = buffer.split('\n\n')
        buffer = frames.pop() ?? ''
        for (const frame of frames) {
          const dataLine = frame.split('\n').find((l) => l.startsWith('data: '))
          if (!dataLine) continue
          const parsed = JSON.parse(dataLine.slice(6)) as AgentEvent
          if (parsed.type === 'session' && parsed.content) {
            onSessionChange(parsed.content)
          } else if ((parsed.type as string) === 'message_delta' && parsed.content) {
            setStreamingText(reply.current.append(parsed.content))
          } else if ((parsed.type as string) === 'thinking_delta') {
            if (parsed.content) {
              setStreamingThinking((prev) => prev + parsed.content)
            }
            const evStep = Number(parsed.metadata?.step || 0)
            const evMax = Number(parsed.metadata?.max_steps || 0)
            const evEst = Number(parsed.metadata?.estimated_tokens || 0)
            const evMaxCtx = Number(parsed.metadata?.max_context_tokens || 0)
            if (evStep > 0 || evEst > 0) {
              setLiveStep((prev) => ({
                step: evStep || prev?.step || 1,
                maxSteps: evMax || prev?.maxSteps || maxStepsOverride || agent?.max_iterations || 12,
                activeTool: prev?.activeTool,
                estTokens: evEst || prev?.estTokens,
                maxCtxTokens: evMaxCtx || prev?.maxCtxTokens,
                startedAt: prev?.startedAt || runStartedAt,
              }))
            }
          } else if (parsed.type === 'user' && parsed.metadata?.steered) {
            setPendingSteers((prev) => prev.filter((s) => s !== parsed.content))
            onEventsChange((prev) => [...prev, parsed])
          } else if (parsed.type !== 'user') {
            const evStep = Number(parsed.metadata?.step || 0)
            const evMax = Number(parsed.metadata?.max_steps || 0)
            if (parsed.type === 'tool_call') {
              const tName = parsed.content || String(parsed.metadata?.tool || '')
              setLiveStep((prev) => ({
                step: evStep || prev?.step || 1,
                maxSteps: evMax || prev?.maxSteps || maxStepsOverride || agent?.max_iterations || 12,
                activeTool: tName,
                estTokens: prev?.estTokens,
                maxCtxTokens: prev?.maxCtxTokens,
                startedAt: prev?.startedAt || runStartedAt,
              }))
            } else if (parsed.type === 'tool_result') {
              setLiveStep((prev) => (prev ? { ...prev, activeTool: undefined } : prev))
            } else if (evStep > 0) {
              setLiveStep((prev) => ({
                step: evStep,
                maxSteps: evMax || prev?.maxSteps || maxStepsOverride || agent?.max_iterations || 12,
                activeTool: undefined,
                estTokens: prev?.estTokens,
                maxCtxTokens: prev?.maxCtxTokens,
                startedAt: prev?.startedAt || runStartedAt,
              }))
            }
            if (parsed.type === 'message' || parsed.type === 'tool_call' || parsed.type === 'done' || parsed.type === 'error') {
              clearReply()
            }
            if (parsed.type === 'thinking' || parsed.type === 'message' || parsed.type === 'done' || parsed.type === 'error') {
              setStreamingThinking('')
            }
            onEventsChange((prev) => [...prev, parsed])
          }
        }
      }
      if (ac.signal.aborted || abortRef.current !== ac) return
      clearReply()
      setStreamingThinking('')
      setLiveStep(null)
      onCompleted?.()
    } catch (err: any) {
      if (ac.signal.aborted || abortRef.current !== ac) return
      clearReply()
      setStreamingThinking('')
      setLiveStep(null)
      if (err?.name !== 'AbortError') {
        onEventsChange((prev) => [
          ...prev,
          { type: 'error', content: `连接异常：${err?.message ?? '请稍后重试'}` },
        ])
      }
    } finally {
      if (abortRef.current === ac) {
        abortRef.current = null
        streamingSessionRef.current = null
        setPendingSteers([])
        setLiveStep(null)
        setRunning(false)
      }
    }
  }

  async function submitFeedback(traceId: string, rating: 'up' | 'down') {
    try {
      await apiJSON(`/api/v1/traces/${traceId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ rating }),
      })
      setFeedbackMap((prev) => ({ ...prev, [traceId]: rating }))
      showToast(rating === 'up' ? '感谢反馈' : '已收到反馈，我们会持续改进')
    } catch (err: any) {
      showToast(err?.message || '提交反馈失败')
    }
  }

  async function forkAtSeq(seq?: number) {
    if (!sessionId) return
    try {
      const res = await apiJSON<{ id: string; title: string }>(`/api/v1/sessions/${sessionId}/fork`, {
        method: 'POST',
        body: JSON.stringify({ up_to_seq: seq || 0 }),
      })
      showToast(`已新建分支对话：${res.title}`)
      onForkedSession?.(res.id)
    } catch (err: any) {
      showToast(err?.message || '创建分支对话失败')
    }
  }

  async function rewindToSeq(seq?: number) {
    if (!sessionId || !seq) return
    const ok = await confirmAction({ title: '确认回到这一轮对话？后续回复将被清除。' })
    if (!ok) return
    try {
      await apiJSON(`/api/v1/sessions/${sessionId}/rewind`, {
        method: 'POST',
        body: JSON.stringify({ up_to_seq: seq }),
      })
      const evRes = await apiJSON<{ items: AgentEvent[] }>(`/api/v1/sessions/${sessionId}/events`)
      onEventsChange(evRes.items || [])
      showToast('已回到指定轮次')
    } catch (err: any) {
      showToast(err?.message || '回退对话失败')
    }
  }

  async function submitEditedUserTurn(blockSeq: number | undefined, nextText: string) {
    const trimmed = nextText.trim()
    if (!trimmed || running) return
    setEditingUserIdx(null)
    setEditingUserDraft('')
    if (sessionId && blockSeq && blockSeq > 0) {
      try {
        const upTo = Math.max(0, blockSeq - 1)
        await apiJSON(`/api/v1/sessions/${sessionId}/rewind`, {
          method: 'POST',
          body: JSON.stringify({ up_to_seq: upTo }),
        })
        const evRes = await apiJSON<{ items: AgentEvent[] }>(`/api/v1/sessions/${sessionId}/events`)
        onEventsChange(evRes.items || [])
      } catch {
        // Fallback cleanly to resending if rewind fails
      }
    } else if (blockSeq && blockSeq > 0) {
      onEventsChange((prev) => prev.filter((ev) => (ev.seq ?? 0) < blockSeq))
    }
    await handleSend(trimmed)
  }

  async function saveAnswerToKB() {
    if (!saveKbContent || !saveKbTargetId) return
    setSavingKb(true)
    try {
      if (saveKbMode === 'faq') {
        const q = saveKbQuestion.trim()
        if (!q) {
          showToast('请填写标准问题后再保存为 FAQ')
          return
        }
        const simList = saveKbSimilar
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
        await apiJSON(`/api/v1/knowledge-bases/${saveKbTargetId}/faq/entries`, {
          method: 'POST',
          body: JSON.stringify({
            standard_question: q,
            similar_questions: simList,
            answers: [saveKbContent],
            answer_strategy: 'all',
            tag_name: '对话沉淀',
          }),
        })
        setSaveKbContent(null)
        showToast(`已沉淀为知识库标准 FAQ（自动向量化，后续提问高优直达）`)
      } else {
        const fn = (saveKbFilename.trim() || `精选笔记-${new Date().toISOString().slice(0, 10)}`) + '.md'
        await apiJSON(`/api/v1/knowledge-bases/${saveKbTargetId}/documents`, {
          method: 'POST',
          body: JSON.stringify({ filename: fn, content: saveKbContent }),
        })
        setSaveKbContent(null)
        showToast(`已保存到知识库：${fn}`)
      }
    } catch (err: any) {
      showToast(err?.message || '保存到知识库失败')
    } finally {
      setSavingKb(false)
    }
  }

  function closeArtifactPreview() {
    setPreviewUrl((prev) => {
      if (prev?.revokeOnClose && prev.url) URL.revokeObjectURL(prev.url)
      return null
    })
    setCanvasArchiveOpen(false)
  }

  async function archivePreviewArtifactToKB() {
    if (!previewUrl?.artId) return
    const targetKbId = canvasArchiveKbId || allKBs[0]?.id || ''
    if (!targetKbId) {
      showToast('请先选择目标知识库')
      return
    }
    setCanvasArchiving(true)
    try {
      await apiJSON(`/api/v1/artifacts/${encodeURIComponent(previewUrl.artId)}/archive-to-kb`, {
        method: 'POST',
        body: JSON.stringify({ kb_id: targetKbId }),
      })
      const kbName = allKBs.find((k) => k.id === targetKbId)?.name || '知识库'
      setCanvasArchiveOpen(false)
      showToast(`已归档「${previewUrl.title}」到「${kbName}」并触发向量索引`)
    } catch (e: any) {
      showToast('归档入库失败：' + (e?.message || '请确认知识库权限'))
    } finally {
      setCanvasArchiving(false)
    }
  }

  async function openArtifactPreview(fn: string, artId: string, downloadUrl: string) {
    try {
      if (previewUrl?.revokeOnClose && previewUrl.url) {
        URL.revokeObjectURL(previewUrl.url)
      }
      setActiveCitations(null)
      setCanvasArchiveOpen(false)
      if (!canvasArchiveKbId && allKBs.length > 0) setCanvasArchiveKbId(allKBs[0].id)
      const defaultMode: 'split' | 'modal' = compact ? 'modal' : 'split'
      if (isHtmlFile(fn)) {
        const htmlText = await fetchTextWithAuth(`${downloadUrl}?inline=1`)
        setHtmlPreviewTab('render')
        setPreviewMode(defaultMode)
        setPreviewUrl({ artId, title: fn, kind: 'html', text: htmlText, downloadUrl })
      } else if (isPdfFile(fn)) {
        const blobUrl = await fetchBlobUrlWithAuth(`${downloadUrl}?inline=1`)
        setPreviewMode(defaultMode)
        setPreviewUrl({ artId, title: fn, kind: 'pdf', url: blobUrl, revokeOnClose: true, downloadUrl })
      } else if (isDocxFile(fn)) {
        const res = await fetch(`${downloadUrl}?inline=1`, { headers: apiHeaders() })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        setPreviewMode(defaultMode)
        setPreviewUrl({ artId, title: fn, kind: 'docx', blob, downloadUrl })
      } else if (isExcelFile(fn) && artId) {
        const data = await apiJSON<{ previewable: boolean; sheets?: XLSXSheetPreview[] }>(
          `/api/v1/artifacts/${artId}/preview`,
        )
        if (data.sheets && data.sheets.length > 0) {
          setPreviewMode(defaultMode)
          setPreviewUrl({ artId, title: fn, kind: 'xlsx', sheets: data.sheets, activeSheet: 0, downloadUrl })
        } else {
          showToast('该表格暂不支持在线预览，请下载查看')
        }
      } else if (isTextCodeFile(fn)) {
        const res = await fetch(`${downloadUrl}?inline=1`, { headers: apiHeaders() })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const text = await res.text()
        setPreviewMode(defaultMode)
        setPreviewUrl({
          artId,
          title: fn,
          kind: 'text',
          text: text.slice(0, 150000),
          language: getFileExtension(fn),
          downloadUrl,
        })
      } else if (isPreviewableImage(fn)) {
        const blobUrl = await fetchBlobUrlWithAuth(`${downloadUrl}?inline=1`)
        setPreviewMode(defaultMode)
        setPreviewUrl({ artId, title: fn, kind: 'image', url: blobUrl, revokeOnClose: true, downloadUrl })
      }
    } catch {
      showToast('预览加载失败，请直接下载查看')
    }
  }

  function handlePromptChange(v: string) {
    setPrompt(v)
    if (v.startsWith('/') && !v.includes(' ')) {
      setPickerMode('command')
      setPickerFilter(v.slice(1).toLowerCase())
    } else if (v.endsWith('@')) {
      setPickerMode('mention')
      setPickerFilter('')
    } else if (pickerMode === 'command' && !v.startsWith('/')) {
      setPickerMode('none')
    }
  }

  const blocks = buildDisplayBlocks(events)
  const defaultStarters = [
    '查询 2026 年北京出差住宿和餐补标准',
    '整理一份 Q4 销售汇总表并生成趋势图表',
    '总结采购审批制度里的核心流程与注意事项',
    '帮我起草一份本周项目进度周报模板',
  ]
  const starterList =
    agent?.starter_prompts?.length
      ? agent.starter_prompts.map((s) =>
          s.includes('沙箱') ? '整理一份 Q4 销售汇总表并生成可视化趋势报告' : s,
        )
      : defaultStarters

  function renderPreviewHeader(p: PreviewPayload, isSplit: boolean) {
    // Deduplicate latest version of each artifact produced in this session for quick switching
    const sessionArtifacts: Array<{ fn: string; artId: string; downloadUrl: string }> = []
    const seenFn = new Set<string>()
    for (let i = blocks.length - 1; i >= 0; i--) {
      const blk = blocks[i]
      if (blk.kind === 'artifact') {
        const fn = String(blk.artifact.filename || '')
        const dl = String(blk.artifact.download_url || '')
        if (fn && dl && !seenFn.has(fn)) {
          seenFn.add(fn)
          sessionArtifacts.unshift({ fn, artId: String(blk.artifact.id || ''), downloadUrl: dl })
        }
      }
    }

    return (
      <div className="border-b border-black/[0.07] bg-white">
        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <ArtifactFileIcon filename={p.title} size="sm" />
            <span className="truncate text-[13px] font-semibold text-[#18181B]" title={p.title}>
              {p.title}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {p.kind === 'html' && (
              <div className="inline-flex rounded-lg border border-black/[0.08] bg-[#F4F5F7] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setHtmlPreviewTab('render')}
                  className={`rounded-md px-2 py-0.5 font-medium transition ${
                    htmlPreviewTab === 'render' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  网页
                </button>
                <button
                  type="button"
                  onClick={() => setHtmlPreviewTab('source')}
                  className={`rounded-md px-2 py-0.5 font-medium transition ${
                    htmlPreviewTab === 'source' ? 'bg-white text-[#18181B] shadow-2xs' : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  源码
                </button>
              </div>
            )}
            {p.text !== undefined && (
              <button
                type="button"
                onClick={() => {
                  void copyTextReliable(p.text || '').then((ok) => {
                    if (ok) {
                      setCanvasCopied(true)
                      setTimeout(() => setCanvasCopied(false), 1600)
                    } else {
                      showToast('复制失败，请手动选中复制')
                    }
                  })
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2 py-1.5 text-xs font-medium text-[#52525B] transition hover:bg-[#F4F5F7]"
                title="复制完整文本/源码"
              >
                {canvasCopied ? <Check className="h-3.5 w-3.5 text-[#0D9468]" /> : <Copy className="h-3.5 w-3.5" />}
                {!isSplit && <span>{canvasCopied ? '已复制' : '复制'}</span>}
              </button>
            )}
            {p.artId && allKBs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!canvasArchiveKbId && allKBs[0]) setCanvasArchiveKbId(allKBs[0].id)
                  setCanvasArchiveOpen((v) => !v)
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                  canvasArchiveOpen
                    ? 'border-[#0D9468] bg-[#EEF7F3] text-[#0B7A56]'
                    : 'border-black/[0.08] bg-white text-[#52525B] hover:bg-[#F4F5F7]'
                }`}
                title="将此生成文件直接归档到企业知识库并建向量索引"
              >
                <BookMarked className="h-3.5 w-3.5" />
                {!isSplit && <span>入知识库</span>}
              </button>
            )}
            <button
              type="button"
              onClick={() => setPreviewMode(isSplit ? 'modal' : 'split')}
              className="hidden items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2 py-1.5 text-xs font-medium text-[#52525B] transition hover:bg-[#F4F5F7] lg:inline-flex"
              title={isSplit ? '展开为宽屏居中弹窗' : '切回右侧分屏画布（边看边聊）'}
            >
              {isSplit ? <Maximize2 className="h-3.5 w-3.5" /> : <PanelRight className="h-3.5 w-3.5" />}
              {!isSplit && <span>分屏</span>}
            </button>
            <button
              type="button"
              onClick={() =>
                downloadWithAuth(p.downloadUrl, p.title).catch(() => showToast('文件下载失败'))
              }
              className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#0A7C57]"
            >
              <Download className="h-3.5 w-3.5" />
              下载
            </button>
            <button
              type="button"
              aria-label="关闭文件预览"
              onClick={closeArtifactPreview}
              className="rounded-lg p-1.5 text-[#71717A] hover:bg-black/[0.05] hover:text-[#18181B]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        {sessionArtifacts.length >= 2 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-black/[0.05] bg-[#FAFAFB] px-4 py-1.5 text-[11px]">
            <span className="shrink-0 text-[#8E95A2]">本对话产物：</span>
            {sessionArtifacts.map((a) => {
              const active = a.fn === p.title
              return (
                <button
                  key={a.fn}
                  type="button"
                  onClick={() => !active && openArtifactPreview(a.fn, a.artId, a.downloadUrl)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 transition ${
                    active
                      ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                      : 'text-[#52525B] hover:bg-white hover:text-[#18181B]'
                  }`}
                >
                  <span className="max-w-[160px] truncate">{a.fn}</span>
                </button>
              )
            })}
          </div>
        )}
        {canvasArchiveOpen && p.artId && allKBs.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#C5E6D8] bg-[#F6FBF9] px-4 py-2 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0 font-medium text-[#0B7A56]">归档到：</span>
              <select
                id="canvas-archive-kb"
                name="canvas_archive_kb"
                aria-label="选择目标知识库"
                value={canvasArchiveKbId || allKBs[0]?.id || ''}
                onChange={(e) => setCanvasArchiveKbId(e.target.value)}
                className="h-7 min-w-0 flex-1 rounded-lg border border-[#C5E6D8] bg-white px-2 text-xs text-[#18181B] focus:border-[#0D9468] focus:outline-none"
              >
                {allKBs.map((kb) => (
                  <option key={kb.id} value={kb.id}>
                    {kb.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={canvasArchiving}
              onClick={archivePreviewArtifactToKB}
              className="rounded-lg bg-[#0D9468] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
            >
              {canvasArchiving ? '归档中...' : '确认入库'}
            </button>
          </div>
        )}
      </div>
    )
  }

  function renderPreviewBody(p: PreviewPayload) {
    if (p.kind === 'image' && p.url) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 overflow-auto bg-[#F8F9FA] p-5">
          <img
            src={p.url}
            alt={p.title}
            onClick={() => setLightbox({ src: p.url!, alt: p.title, downloadUrl: p.downloadUrl, filename: p.title })}
            className="max-h-full max-w-full cursor-zoom-in rounded-xl border border-black/[0.06] bg-white object-contain shadow-xs"
          />
          <button
            type="button"
            onClick={() => setLightbox({ src: p.url!, alt: p.title, downloadUrl: p.downloadUrl, filename: p.title })}
            className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F5F7]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            全屏缩放查看
          </button>
        </div>
      )
    }
    if (p.kind === 'docx' && p.blob) {
      return (
        <div className="flex-1 overflow-hidden">
          <DocxPreviewPane data={p.blob} filename={p.title} />
        </div>
      )
    }
    if (p.kind === 'pdf' && p.url) {
      return <iframe src={p.url} title={p.title} className="flex-1 bg-[#F4F5F7]" />
    }
    if (p.kind === 'text' && p.text !== undefined) {
      return (
        <div className="flex-1 overflow-auto bg-white p-5">
          {p.language === 'md' || p.language === 'markdown' ? (
            <div className="mx-auto max-w-3xl">
              <RichMarkdown content={p.text} />
            </div>
          ) : (
            <HighlightedCodeBlock lang={p.language || ''} code={p.text} />
          )}
        </div>
      )
    }
    if (p.kind === 'xlsx' && p.sheets) {
      return (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] bg-[#F8F9FA] px-4 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {p.sheets.map((sh, i) => (
                <button
                  key={sh.name + i}
                  type="button"
                  onClick={() => setPreviewUrl((prev) => (prev ? { ...prev, activeSheet: i } : prev))}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    (p.activeSheet || 0) === i
                      ? 'bg-[#18181B] text-white'
                      : 'border border-black/[0.08] bg-white text-[#52525B] hover:bg-[#F4F5F7]'
                  }`}
                >
                  {sh.name} ({sh.total_rows} 行)
                </button>
              ))}
            </div>
            {p.sheets[p.activeSheet || 0]?.truncated && (
              <span className="text-[11px] text-[#71717A]">当前预览前 120 行，完整数据请下载查看</span>
            )}
          </div>
          <div className="flex-1 overflow-auto bg-white p-4">
            {(() => {
              const sheet = p.sheets[p.activeSheet || 0]
              if (!sheet || sheet.rows.length === 0) {
                return <div className="py-12 text-center text-xs text-[#8E95A2]">该工作表暂无数据</div>
              }
              const [header, ...bodyRows] = sheet.rows
              return (
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="bg-[#F8F9FA] text-[#18181B]">
                      <th className="w-10 border border-black/[0.08] px-2 py-2 text-center font-mono text-[10px] text-[#8E95A2]">
                        #
                      </th>
                      {header.map((cell, ci) => (
                        <th key={ci} className="whitespace-nowrap border border-black/[0.08] px-3 py-2 font-semibold">
                          {cell || `列 ${ci + 1}`}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {bodyRows.map((row, ri) => (
                      <tr key={ri} className={ri % 2 === 1 ? 'bg-[#FAFAFA]' : 'bg-white'}>
                        <td className="border border-black/[0.06] px-2 py-1.5 text-center font-mono text-[10px] text-[#A1A1AA]">
                          {ri + 2}
                        </td>
                        {header.map((_, ci) => (
                          <td key={ci} className="whitespace-nowrap border border-black/[0.06] px-3 py-1.5 text-[#27272A]">
                            {row[ci] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            })()}
          </div>
        </div>
      )
    }
    if (p.kind === 'html') {
      if (htmlPreviewTab === 'source') {
        return (
          <div className="min-h-0 flex-1 overflow-auto bg-white p-4">
            <HighlightedCodeBlock lang="html" code={p.text || ''} />
          </div>
        )
      }
      return (
        <iframe
          srcDoc={p.text || ''}
          title={p.title}
          sandbox="allow-scripts allow-forms"
          className="h-full min-h-0 w-full flex-1 border-0 bg-white"
        />
      )
    }
    return <iframe src={p.url} title={p.title} sandbox="allow-scripts" className="h-full min-h-0 w-full flex-1 border-0 bg-white" />
  }

  return (
    <div
      className="relative flex h-full bg-white"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault()
          if (!dragActive) setDragActive(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
          setDragActive(false)
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files?.length) return
        e.preventDefault()
        setDragActive(false)
        const files = Array.from(e.dataTransfer.files).slice(0, 5)
        for (const f of files) {
          handleFileUpload(f)
        }
      }}
    >
      {dragActive && (
        <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-[#0D9468] bg-[#EEF7F3]/90 backdrop-blur-[2px]">
          <Paperclip className="mb-2 h-8 w-8 text-[#0D9468]" />
          <div className="text-sm font-semibold text-[#0B7A56]">松手即可上传文件或图片到当前对话</div>
          <div className="mt-1 text-xs text-[#4E5969]">支持 PDF、Word、Excel、CSV、Markdown 及各类截图（单次最多 5 份）</div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {headerTitle && (
          <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-2.5">
            <span className="text-sm font-semibold text-[#18181B]">{headerTitle}</span>
            <button
              type="button"
              onClick={() => {
                onSessionChange('')
                onEventsChange([])
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-[#71717A] transition hover:bg-black/[0.04] hover:text-[#18181B]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空对话
            </button>
          </div>
        )}

        {actionToast && (
          <div className="border-b border-black/[0.06] bg-[#F8F9FA] px-4 py-1.5 text-center text-xs font-medium text-[#27272A]">
            {actionToast}
          </div>
        )}

        {/* Messages Scroll Area — Pure White Editorial Canvas */}
        <div className="relative flex-1 overflow-y-auto bg-white px-4 py-6">
          {/* Multi-turn Question Outline & In-Chat Search Floating Controls */}
          {!compact && (() => {
            const userTurns = blocks
              .map((b, idx) => ({ b, idx }))
              .filter((x) => x.b.kind === 'user')
            const kw = inChatQuery.trim().toLowerCase()
            const matchedIndices = kw
              ? blocks
                  .map((b, idx) => ({ b, idx }))
                  .filter(
                    (x) =>
                      (x.b.kind === 'user' || x.b.kind === 'message') &&
                      (x.b.content || '').toLowerCase().includes(kw),
                  )
                  .map((x) => x.idx)
              : []
            if (blocks.length < 2) return null
            const jumpHit = (nextCur: number) => {
              if (matchedIndices.length === 0) return
              const wrapped = ((nextCur % matchedIndices.length) + matchedIndices.length) % matchedIndices.length
              setInChatHitCursor(wrapped)
              const el = document.getElementById(`chat-turn-${matchedIndices[wrapped]}`)
              el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }
            return (
              <div className="sticky top-0 z-10 float-right ml-2 flex flex-col items-end gap-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setInChatSearchOpen((v) => !v)
                      if (inChatSearchOpen) {
                        setInChatQuery('')
                        setInChatHitCursor(0)
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium backdrop-blur transition ${
                      inChatSearchOpen
                        ? 'border-[#0D9468]/40 bg-[#EDF7F3] text-[#0B7A56]'
                        : 'border-[#EAECEF] bg-white/95 text-[#646A73] hover:border-[#D0D3D6] hover:text-[#1F2329]'
                    }`}
                    title="在当前对话中搜索关键词"
                  >
                    <Search className="h-3 w-3 text-[#0D9468]" />
                    <span>搜本对话</span>
                  </button>
                  {userTurns.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => setOutlineOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#EAECEF] bg-white/95 px-2.5 py-1 text-[11px] font-medium text-[#646A73] backdrop-blur transition hover:border-[#D0D3D6] hover:text-[#1F2329]"
                      title="查看本对话的问题大纲并快速定位"
                    >
                      <ListTodo className="h-3 w-3 text-[#0D9468]" />
                      <span>大纲 · {userTurns.length} 轮</span>
                    </button>
                  )}
                </div>
                {inChatSearchOpen && (
                  <div className="flex items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-2.5 py-1.5 text-xs shadow-lg">
                    <Search className="h-3.5 w-3.5 shrink-0 text-[#8E95A2]" />
                    <input
                      id="in-chat-search-input"
                      name="in_chat_search"
                      aria-label="在当前对话内搜索关键词"
                      autoFocus
                      value={inChatQuery}
                      onChange={(e) => {
                        setInChatQuery(e.target.value)
                        setInChatHitCursor(0)
                      }}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          jumpHit(inChatHitCursor + (e.shiftKey ? -1 : 1))
                        } else if (e.key === 'Escape') {
                          setInChatSearchOpen(false)
                          setInChatQuery('')
                        }
                      }}
                      placeholder="搜本对话关键词..."
                      className="w-36 bg-transparent text-[11.5px] text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none"
                    />
                    {kw && (
                      <span className="shrink-0 font-mono text-[10.5px] text-[#71717A]">
                        {matchedIndices.length > 0 ? `${Math.min(inChatHitCursor + 1, matchedIndices.length)}/${matchedIndices.length}` : '0'}
                      </span>
                    )}
                    {matchedIndices.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => jumpHit(inChatHitCursor - 1)}
                          aria-label="上一条匹配"
                          className="rounded px-1 py-0.5 text-[11px] text-[#52525B] hover:bg-black/[0.05]"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          onClick={() => jumpHit(inChatHitCursor + 1)}
                          aria-label="下一条匹配"
                          className="rounded px-1 py-0.5 text-[11px] text-[#52525B] hover:bg-black/[0.05]"
                        >
                          ↓
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label="关闭对话内搜索"
                      onClick={() => {
                        setInChatSearchOpen(false)
                        setInChatQuery('')
                      }}
                      className="rounded p-0.5 text-[#8E95A2] hover:bg-black/[0.05] hover:text-[#18181B]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}
                {outlineOpen && userTurns.length >= 2 && (
                  <div className="mt-1.5 w-64 rounded-xl border border-black/[0.08] bg-white p-2 text-xs shadow-xl">
                    <div className="mb-1 flex items-center justify-between px-2 py-1 text-[10.5px] font-medium text-[#8E95A2]">
                      <span>对话问题大纲</span>
                      <button
                        type="button"
                        onClick={() => setOutlineOpen(false)}
                        aria-label="关闭对话大纲"
                        className="rounded p-0.5 hover:bg-black/[0.04]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="max-h-60 space-y-0.5 overflow-y-auto">
                      {userTurns.map((t, ti) => {
                        const txt = parseUserAttachments((t.b as any).content).text || '图片/附件消息'
                        const nextTurnIdx = ti + 1 < userTurns.length ? userTurns[ti + 1].idx : blocks.length
                        const slice = blocks.slice(t.idx + 1, nextTurnIdx)
                        const hasArt = slice.some((x) => x.kind === 'artifact')
                        const hasAppr = slice.some((x) => x.kind === 'approval')
                        const hasComp = slice.some((x) => x.kind === 'compaction')
                        return (
                          <button
                            key={t.idx}
                            type="button"
                            onClick={() => {
                              document.getElementById(`chat-turn-${t.idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                              setOutlineOpen(false)
                            }}
                            className="flex w-full flex-col gap-1 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-[#3F3F46] transition hover:bg-[#F4F5F7] hover:text-[#18181B]"
                          >
                            <div className="flex items-start gap-2">
                              <span className="mt-0.5 shrink-0 font-mono text-[10px] text-[#0D9468]">{ti + 1}.</span>
                              <span className="line-clamp-2">{txt}</span>
                            </div>
                            {(hasArt || hasAppr || hasComp) && (
                              <div className="flex flex-wrap gap-1 pl-4">
                                {hasArt && (
                                  <span className="rounded bg-[#EEF7F3] px-1.5 py-0.2 text-[9.5px] font-medium text-[#0B7A56]">
                                    含文件
                                  </span>
                                )}
                                {hasAppr && (
                                  <span className="rounded bg-amber-50 px-1.5 py-0.2 text-[9.5px] font-medium text-amber-800">
                                    人工确认
                                  </span>
                                )}
                                {hasComp && (
                                  <span className="rounded bg-indigo-50 px-1.5 py-0.2 text-[9.5px] font-medium text-indigo-700">
                                    已压缩
                                  </span>
                                )}
                              </div>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )
          })()}

          <div
            className={`mx-auto ${compact ? 'max-w-full space-y-4' : 'max-w-[780px] space-y-5'} ${
              blocks.length === 0 && !compact ? 'flex min-h-full flex-col justify-center' : ''
            }`}
          >
            {blocks.length === 0 ? (
              compact ? (
                <div className="py-8">
                  <Welcome
                    variant="borderless"
                    icon={
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF7F3] text-[#0D9468]">
                        <Sparkles className="h-4 w-4" />
                      </div>
                    }
                    title={<span className="text-sm font-semibold text-[#1F2329]">实时测试助手效果</span>}
                    description={
                      <span className="text-xs text-[#646A73]">
                        在下方输入问题，立即验证当前提示词、知识库与工具调用效果。
                      </span>
                    }
                  />
                </div>
              ) : (
                <div className="mx-auto w-full max-w-[740px] py-9">
                  <div className="mb-9 flex flex-col items-center text-center">
                    <div
                      className="mb-5 flex size-14 items-center justify-center rounded-[18px] text-xl font-semibold text-white shadow-sm ring-6 ring-[#F2F7F5]"
                      style={{ backgroundColor: agent?.avatar_color || '#0D9468' }}
                    >
                      {(agent?.name || '企').slice(0, 1)}
                    </div>
                    <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[#18181B]">
                      {agent?.name ? `你好，我是 ${agent.name}` : '你好，今天想处理什么工作？'}
                    </h1>
                    <p className="mt-2 mb-0 max-w-xl text-[13px] leading-6 text-[#646A73]">
                      {agent?.welcome_message && !agent.welcome_message.includes('RAG') && !agent.welcome_message.includes('沙箱')
                        ? <span data-i18n-ignore="true">{agent.welcome_message}</span>
                        : '直接提问、上传文档或粘贴截图，我会结合企业知识库为你整理答案与交付文件。'}
                    </p>
                  </div>
                  {starterList.length > 0 && (
                    <div className="grid grid-cols-2 gap-3" role="group" aria-label="你可以这样问我">
                      {starterList.slice(0, 4).map((sp, i) => {
                        const StarterIcon = [FileSearch, Table2, BookOpen, ClipboardList][i]
                        const tint = ['bg-blue-50 text-blue-600', 'bg-emerald-50 text-emerald-700', 'bg-violet-50 text-violet-600', 'bg-amber-50 text-amber-700'][i]
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => handleSend(sp)}
                            className="dock-tile flex cursor-pointer items-center gap-3 rounded-2xl border border-black/[0.08] bg-white p-4 text-left text-[13px] leading-5 text-[#343940] shadow-xs hover:bg-[#FAFDFC]"
                          >
                            <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${tint}`}>
                              <StarterIcon size={18} />
                            </span>
                            <span className="min-w-0 break-words">{sp}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            ) : (
              (() => {
                let lastAssistantIdx = -1
                for (let i = blocks.length - 1; i >= 0; i--) {
                  if (blocks[i].kind === 'message') {
                    lastAssistantIdx = i
                    break
                  }
                }
                const traceGroups = new Map<
                  number,
                  {
                    items: Array<Extract<DisplayBlock, { kind: 'thinking' | 'tool' }>>
                    defaultOpen: boolean
                  }
                >()
                const skipTraceIndices = new Set<number>()
                for (let i = 0; i < blocks.length; ) {
                  if (blocks[i].kind === 'thinking' || blocks[i].kind === 'tool') {
                    const start = i
                    const items: Array<Extract<DisplayBlock, { kind: 'thinking' | 'tool' }>> = []
                    while (i < blocks.length && (blocks[i].kind === 'thinking' || blocks[i].kind === 'tool')) {
                      items.push(blocks[i] as Extract<DisplayBlock, { kind: 'thinking' | 'tool' }>)
                      i++
                    }
                    if (items.length >= 2) {
                      const hasPending = items.some((it) => it.kind === 'tool' && it.result === undefined)
                      const nextBlock = blocks[i]
                      const followedByReply = Boolean(nextBlock && (nextBlock.kind === 'message' || nextBlock.kind === 'artifact'))
                      traceGroups.set(start, {
                        items,
                        defaultOpen: hasPending || !followedByReply,
                      })
                      for (let j = start + 1; j < i; j++) skipTraceIndices.add(j)
                    }
                  } else {
                    i++
                  }
                }
                return blocks.map((b, idx) => {
                if (skipTraceIndices.has(idx)) return null
                const traceGrp = traceGroups.get(idx)
                if (traceGrp) {
                  return <ExecutionTraceGroup key={idx} items={traceGrp.items} defaultOpen={traceGrp.defaultOpen} />
                }
                if (b.kind === 'user') {
                  const autoResume = classifyAutoResumePrompt(b.content)
                  if (autoResume) {
                    return (
                      <div key={idx} id={`chat-turn-${idx}`} className="my-1 flex justify-center">
                        <details className="w-full max-w-[92%] text-center">
                          <summary
                            className={`inline-flex cursor-pointer list-none items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                              autoResume.approved
                                ? 'border-[#C5E6D8] bg-[#F6FBF9] text-[#0B7A56] hover:bg-[#EEF7F3]'
                                : 'border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-50'
                            }`}
                          >
                            {autoResume.approved ? (
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                            ) : (
                              <ShieldAlert className="h-3 w-3 shrink-0" />
                            )}
                            <span>{autoResume.label}</span>
                          </summary>
                          <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded-xl border border-black/[0.06] bg-[#FAFAFB] p-3 text-left font-mono text-[11px] text-[#52525B]">
                            {b.content}
                          </pre>
                        </details>
                      </div>
                    )
                  }
                  const parsed = parseUserAttachments(b.content)
                  const isEditingThis = editingUserIdx === idx
                  return (
                    <div key={idx} id={`chat-turn-${idx}`} className="group flex flex-col items-end gap-1">
                      {isEditingThis ? (
                        <div className="w-full max-w-[86%] rounded-lg border border-[#0D9468] bg-white p-3 shadow-sm">
                          <textarea
                            id="chat-inline-edit-prompt"
                            name="chat_inline_edit_prompt"
                            aria-label="编辑并重发这条提问"
                            autoFocus
                            rows={3}
                            value={editingUserDraft}
                            onChange={(e) => setEditingUserDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                e.preventDefault()
                                submitEditedUserTurn(b.seq, editingUserDraft)
                              } else if (e.key === 'Escape') {
                                setEditingUserIdx(null)
                                setEditingUserDraft('')
                              }
                            }}
                            className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[#18181B] focus:outline-none"
                          />
                          <div className="mt-2 flex items-center justify-between gap-2 border-t border-black/[0.06] pt-2">
                            <span className="text-[11px] text-[#8E95A2]">将回退此轮及后续回复并重新生成（⌘+Enter）</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingUserIdx(null)
                                  setEditingUserDraft('')
                                }}
                                className="rounded-lg border border-black/[0.08] px-2.5 py-1 text-xs text-[#52525B] hover:bg-[#F4F5F7]"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={!editingUserDraft.trim() || running}
                                onClick={() => submitEditedUserTurn(b.seq, editingUserDraft)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1 text-xs font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                              >
                                <Send className="h-3 w-3" />
                                重新发送
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div
                            className={`max-w-[82%] space-y-2 rounded-lg rounded-tr-xs px-4 py-2.5 text-[14px] leading-[1.65] whitespace-pre-wrap ${
                              b.steered
                                ? 'border border-amber-200 bg-amber-50/70 text-amber-950'
                                : 'bg-[#F4F5F7] text-[#18181B]'
                            }`}
                          >
                            {b.steered && (
                              <div className="inline-flex items-center gap-1 rounded-full bg-amber-100/80 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
                                <Zap className="h-3 w-3" />
                                补充说明
                              </div>
                            )}
                            {b.images && b.images.length > 0 && (
                              <div className="flex flex-wrap gap-2">
                                {b.images.map((u, imi) => (
                                  <button
                                    key={imi}
                                    type="button"
                                    onClick={() => setLightbox({ src: u, alt: `图片 ${imi + 1}` })}
                                    className="block overflow-hidden rounded-lg border border-black/[0.08] bg-white transition hover:shadow-sm"
                                    title="点击查看大图"
                                  >
                                    <img
                                      src={u}
                                      alt={`上传图片 ${imi + 1}`}
                                      className="max-h-44 max-w-[240px] cursor-zoom-in object-contain"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                            {parsed.files.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {parsed.files.map((fn, fi) => (
                                  <span
                                    key={fi}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1 text-xs text-[#27272A]"
                                  >
                                    <ArtifactFileIcon filename={fn} size="sm" />
                                    <span data-i18n-ignore="true" className="max-w-[180px] truncate">{fn}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                            {parsed.text && <div data-i18n-ignore="true">{parsed.text}</div>}
                          </div>
                          {!compact && !running && !b.steered && parsed.text && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUserIdx(idx)
                                setEditingUserDraft(parsed.text)
                              }}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#8E95A2] opacity-0 transition hover:bg-black/[0.04] hover:text-[#18181B] group-hover:opacity-100 focus:opacity-100"
                              title="修改此条提问并回滚重新生成"
                            >
                              <Pencil className="h-3 w-3" />
                              编辑重发
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )
                }
                if (b.kind === 'thinking') {
                  return <ThinkingCard key={idx} content={b.content} />
                }
                if (b.kind === 'tool') {
                  return <ToolInspectorCard key={idx} block={b} />
                }
                if (b.kind === 'artifact') {
                  const art = b.artifact
                  const fn = String(art.filename || '')
                  const isImage =
                    isPreviewableImage(fn) || String(art.mime_type || '').startsWith('image/')
                  const canPreview =
                    isHtmlFile(fn) ||
                    isPdfFile(fn) ||
                    isDocxFile(fn) ||
                    (isExcelFile(fn) && Boolean(art.id)) ||
                    isTextCodeFile(fn)
                  const downloadUrl = String(art.download_url || '')
                  const artId = String(art.id || '')

                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-black/[0.08] bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:border-black/[0.15]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <ArtifactFileIcon filename={fn} size="md" />
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-medium text-[#18181B]">{fn}</div>
                            <div className="mt-0.5 text-[11.5px] text-[#71717A]">
                              {getFileCategoryLabel(fn)} · {formatBytes(Number(art.size_bytes || 0))}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {(canPreview || isImage) && (
                            <button
                              type="button"
                              onClick={() => openArtifactPreview(fn, artId, downloadUrl)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#C5E6D8] bg-[#F6FBF9] px-2.5 py-1.5 text-xs font-medium text-[#0B7A56] transition hover:bg-[#E7F5EE]"
                              title="在对话右侧分屏画布中打开预览，方便边看边改"
                            >
                              <PanelRight className="h-3.5 w-3.5" />
                              分屏预览
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              downloadWithAuth(downloadUrl, fn).catch(() => showToast('下载失败，请稍后重试'))
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#27272A]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            下载
                          </button>
                        </div>
                      </div>
                      {isImage && downloadUrl && (
                        <AuthImageThumb
                          url={`${downloadUrl}?inline=1`}
                          alt={fn}
                          onOpen={(blob) => setLightbox({ src: blob, alt: fn, downloadUrl, filename: fn })}
                        />
                      )}
                    </div>
                  )
                }
                if (b.kind === 'compaction') {
                  let lastCompIdx = -1
                  for (let ci = blocks.length - 1; ci >= 0; ci--) {
                    if (blocks[ci].kind === 'compaction') {
                      lastCompIdx = ci
                      break
                    }
                  }
                  return (
                    <CompactionDividerCard
                      key={idx}
                      content={b.content}
                      meta={b.meta}
                      canUndo={Boolean(sessionId && idx === lastCompIdx && !running)}
                      onUndo={async () => {
                        if (!sessionId) return
                        try {
                          const res = await apiJSON<{ uncompacted: boolean; message?: string }>(
                            `/api/v1/sessions/${encodeURIComponent(sessionId)}/uncompact`,
                            { method: 'POST' },
                          )
                          showToast(res.message || '已无损撤销最近一次压缩')
                          onCompleted?.()
                        } catch (e: any) {
                          showToast('撤销压缩失败：' + (e?.message || '请稍后重试'))
                        }
                      }}
                    />
                  )
                }
                if (b.kind === 'approval') {
                  const aprId = String(b.meta?.approval_id || '')
                  const aprStatus = String(b.meta?.status || 'pending').toLowerCase()
                  const isPending = aprStatus !== 'approved' && aprStatus !== 'rejected' && !(aprId && resolvedApprovalIds.includes(aprId))
                  return (
                    <div key={idx} data-pending-approval={isPending ? '1' : undefined}>
                      <ApprovalCard
                        sessionId={sessionId}
                        content={b.content}
                        meta={b.meta}
                        onResolved={() => {
                          if (aprId) {
                            setResolvedApprovalIds((prev) => (prev.includes(aprId) ? prev : [...prev, aprId]))
                          }
                          onCompleted?.()
                        }}
                        onResume={(rp) => handleSend(rp)}
                      />
                    </div>
                  )
                }
                if (b.kind === 'error') {
                  const isContextErr = /token|context|length|413|overflow|上限|过长/i.test(b.content)
                  let prevUserPrompt = ''
                  for (let u = idx - 1; u >= 0; u--) {
                    const blk = blocks[u]
                    if (blk.kind === 'user') {
                      prevUserPrompt = parseUserAttachments(blk.content).text || blk.content
                      break
                    }
                  }
                  return (
                    <div
                      key={idx}
                      className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-3 text-xs text-rose-800"
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                        <span className="leading-relaxed">{b.content}</span>
                      </div>
                      {!compact && (
                        <div className="flex flex-wrap items-center gap-1.5 pl-6">
                          {prevUserPrompt && (
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => handleSend(prevUserPrompt)}
                              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 shadow-2xs ring-1 ring-rose-200 transition hover:bg-rose-50 disabled:opacity-50"
                            >
                              <RefreshCw className="h-3 w-3" />
                              重试上一条
                            </button>
                          )}
                          {isContextErr && sessionId && (
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => handleSend('/compact')}
                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-indigo-700 disabled:opacity-50"
                            >
                              <Archive className="h-3 w-3" />
                              先压缩上下文再试
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              void copyTextReliable(b.content).then((ok) =>
                                showToast(ok ? '已复制报错详情' : '复制失败，请手动选中复制'),
                              )
                            }}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-rose-700/80 hover:bg-white/80"
                          >
                            <Copy className="h-3 w-3" />
                            复制报错
                          </button>
                        </div>
                      )}
                    </div>
                  )
                }

                // Assistant Message — Clean Editorial White Canvas
                const fb = b.traceId ? feedbackMap[b.traceId] : undefined
                const isSearchMatch =
                  inChatSearchOpen &&
                  inChatQuery.trim().length > 0 &&
                  (b.content || '').toLowerCase().includes(inChatQuery.trim().toLowerCase())
                return (
                  <div
                    key={idx}
                    id={`chat-turn-${idx}`}
                    className={`group space-y-2 transition ${
                      isSearchMatch ? 'rounded-lg bg-[#F6FBF9]/80 p-3 ring-2 ring-[#0D9468]/35' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold text-white"
                        style={{ backgroundColor: agent?.avatar_color || '#0D9468' }}
                      >
                        {(agent?.name || '企').slice(0, 1)}
                      </span>
                      <span className="text-[12.5px] font-medium text-[#52525B]">
                        {agent?.name || '企坞助手'}
                      </span>
                      {Number(b.meta?.redacted_count || 0) > 0 && (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] text-amber-700">
                          已自动隐藏 {b.meta?.redacted_count} 处敏感信息
                        </span>
                      )}
                    </div>

                    <div className="pl-8">
                      <RichMarkdown
                        content={b.content}
                        citations={b.citations}
                        activeCitationIndex={
                          activeCitations && activeCitations.list === b.citations
                            ? activeCitations.list[activeCitations.selectedIdx]?.index ?? activeCitations.selectedIdx + 1
                            : undefined
                        }
                        onCitationClick={(citNum) => {
                          if (!b.citations || b.citations.length === 0) return
                          const foundIdx = b.citations.findIndex((c, ci) => (c.index ?? ci + 1) === citNum)
                          const targetIdx =
                            foundIdx >= 0 ? foundIdx : Math.max(0, Math.min(b.citations.length - 1, citNum - 1))
                          setActiveCitations({ list: b.citations, selectedIdx: targetIdx })
                        }}
                        onImageClick={(src, alt) => setLightbox({ src, alt })}
                      />

                      {/* Interactive Clarification Quick-Reply Chips + Inline Custom Answer */}
                      {b.meta?.ask_user && (
                        <div className="mt-3 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-3">
                          <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-[#0B7A56]">
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>你可以直接点选，或在下方输入自定义补充：</span>
                          </div>
                          {Array.isArray(b.meta.ask_user.options) && b.meta.ask_user.options.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {(b.meta.ask_user.options as string[]).map((opt, oi) => (
                                <button
                                  key={oi}
                                  type="button"
                                  disabled={running}
                                  onClick={() => handleSend(`我选择：${opt}`)}
                                  className="rounded-lg border border-black/[0.1] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] transition hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-50"
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="mt-2.5 flex items-center gap-2">
                            <input
                              type="text"
                              aria-label="输入自定义补充回复"
                              disabled={running}
                              value={askCustomDrafts[idx] || ''}
                              onChange={(e) =>
                                setAskCustomDrafts((prev) => ({ ...prev, [idx]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                                if (e.key === 'Enter' && (askCustomDrafts[idx] || '').trim()) {
                                  e.preventDefault()
                                  const reply = (askCustomDrafts[idx] || '').trim()
                                  setAskCustomDrafts((prev) => ({ ...prev, [idx]: '' }))
                                  handleSend(reply)
                                }
                              }}
                              placeholder="或直接输入你的要求，回车继续..."
                              className="h-8 flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#0D9468] focus:outline-none disabled:opacity-50"
                            />
                            <button
                              type="button"
                              disabled={running || !(askCustomDrafts[idx] || '').trim()}
                              onClick={() => {
                                const reply = (askCustomDrafts[idx] || '').trim()
                                if (!reply) return
                                setAskCustomDrafts((prev) => ({ ...prev, [idx]: '' }))
                                handleSend(reply)
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white transition hover:bg-[#0A7C57] disabled:bg-black/[0.08] disabled:text-[#A1A1AA]"
                            >
                              <Send className="h-3 w-3" />
                              回复
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Max Iterations Reached — One-Click Continue Bar */}
                      {Boolean(b.meta?.max_steps_reached) && !compact && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/55 px-3.5 py-2.5 text-xs">
                          <div className="flex items-center gap-2 text-amber-900">
                            <Zap className="h-4 w-4 shrink-0 text-amber-600" />
                            <span>
                              已达到本次最大循环轮数上限（{Number(b.meta?.steps || agent?.max_iterations || 12)} 轮），以上为当前阶段进展。
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={running}
                              onClick={() =>
                                handleSend(
                                  '请承接上面的阶段性成果，继续推进尚未完成的步骤，直到给出最终结果。',
                                  undefined,
                                  Number(b.meta?.suggested_extra_steps || 5),
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0D9468] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0A7C57] disabled:opacity-50"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              继续执行 +{Number(b.meta?.suggested_extra_steps || 5)} 轮
                            </button>
                            <button
                              type="button"
                              disabled={running}
                              onClick={() =>
                                handleSend(
                                  '请承接上面的阶段性成果，继续推进尚未完成的步骤，直到给出最终结果。',
                                  undefined,
                                  10,
                                )
                              }
                              className="rounded-lg border border-amber-300/80 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-50 disabled:opacity-50"
                            >
                              +10 轮
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Borderless Subtle Citation Chips (Grouped by Document) */}
                      {b.citations && b.citations.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <span className="mr-0.5 text-[11.5px] text-[#8E95A2]">参考来源</span>
                          {groupCitationsByDocument(b.citations).map((g) => {
                            const isGroupActive = Boolean(
                              activeCitations &&
                                activeCitations.list === b.citations &&
                                g.origPositions.includes(activeCitations.selectedIdx),
                            )
                            const singleItem = g.items.length === 1 ? g.items[0] : null
                            const headings = Array.from(
                              new Set(g.items.map((it) => it.heading_path?.trim()).filter(Boolean) as string[]),
                            )
                            const sourceKbName = g.items.find((it) => it.kb_name?.trim())?.kb_name?.trim() || ''
                            const tooltipText = singleItem
                              ? singleItem.content
                                ? `${singleItem.title}${sourceKbName ? ` · 知识库：${sourceKbName}` : ''}${singleItem.heading_path ? ` · ${singleItem.heading_path}` : ''}\n${singleItem.content.replace(/\s+/g, ' ').slice(0, 110)}${singleItem.content.length > 110 ? '…' : ''}`
                                : `查看原文：${singleItem.title}${sourceKbName ? `（${sourceKbName}）` : ''}`
                              : `${g.title}${sourceKbName ? ` · 知识库：${sourceKbName}` : ''}（${g.indices.map((n) => `[${n}]`).join(' ')}）${headings.length > 0 ? `\n${headings.slice(0, 3).join(' · ')}` : ''}`
                            return (
                              <button
                                key={g.key}
                                type="button"
                                onClick={() => setActiveCitations({ list: b.citations!, selectedIdx: g.firstIdx })}
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] transition ${
                                  isGroupActive
                                    ? 'bg-[#EEF7F3] text-[#0B7A56] ring-1 ring-[#0D9468]/35'
                                    : 'bg-black/[0.05] text-[#52525B] hover:bg-black/[0.09] hover:text-[#18181B]'
                                }`}
                                title={tooltipText}
                              >
                                {singleItem ? (
                                  <span
                                    className={`font-mono text-[10.5px] font-semibold ${isGroupActive ? 'text-[#0B7A56]' : 'text-[#71717A]'}`}
                                  >
                                    {singleItem.index}
                                  </span>
                                ) : (
                                  <FileText
                                    className={`h-3 w-3 shrink-0 ${isGroupActive ? 'text-[#0B7A56]' : 'text-[#71717A]'}`}
                                  />
                                )}
                                <span data-i18n-ignore="true" className="max-w-[160px] truncate">{g.title}</span>
                                {sourceKbName && (
                                  <span
                                    data-i18n-ignore="true"
                                    className="max-w-[96px] truncate rounded bg-white/80 px-1.5 py-0 text-[10px] font-medium text-[#0B7A56]"
                                  >
                                    {sourceKbName}
                                  </span>
                                )}
                                {g.items.length > 1 && (
                                  <span
                                    className={`rounded-full px-1.5 py-0 text-[10px] font-medium ${
                                      isGroupActive
                                        ? 'bg-[#0D9468]/15 text-[#0B7A56]'
                                        : 'bg-black/[0.06] text-[#71717A]'
                                    }`}
                                  >
                                    {g.items.length} 处片段
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}

                      {/* Minimal Answer Action Toolbar + Optional ⓘ Request Info Popover */}
                      {!compact && (
                        <div className="relative mt-2.5 flex flex-wrap items-center gap-0.5 text-[11.5px] text-[#8E95A2]">
                          <button
                            type="button"
                            onClick={() => {
                              void copyTextReliable(b.content).then((ok) => {
                                if (ok) {
                                  setCopiedIdx(idx)
                                  setTimeout(() => setCopiedIdx(null), 1500)
                                } else {
                                  showToast('复制失败，请手动选中复制')
                                }
                              })
                            }}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-black/[0.04] hover:text-[#18181B]"
                            title="复制回答"
                          >
                            {copiedIdx === idx ? <Check className="h-3.5 w-3.5 text-[#0D9468]" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedIdx === idx ? '已复制' : '复制'}</span>
                          </button>

                          {b.citations && b.citations.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const attributed = formatAnswerWithAttribution(b.content, b.citations)
                                void copyTextReliable(attributed).then((ok) => {
                                  if (ok) {
                                    setCopiedIdx(idx + 10000)
                                    setTimeout(() => setCopiedIdx(null), 1800)
                                  } else {
                                    showToast('复制失败，请手动选中复制')
                                  }
                                })
                              }}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                              title="复制回答正文并附带制度出处落款，方便直接发群汇报"
                            >
                              {copiedIdx === idx + 10000 ? (
                                <Check className="h-3.5 w-3.5 text-[#0D9468]" />
                              ) : (
                                <FileText className="h-3.5 w-3.5" />
                              )}
                              <span>{copiedIdx === idx + 10000 ? '已复制带出处' : '复制带出处'}</span>
                            </button>
                          )}

                          {b.traceId && (
                            <>
                              <button
                                type="button"
                                onClick={() => submitFeedback(b.traceId!, 'up')}
                                className={`inline-flex items-center rounded-lg p-1.5 transition ${
                                  fb === 'up'
                                    ? 'bg-[#EEF7F3] text-[#0B7A56]'
                                    : 'hover:bg-black/[0.04] hover:text-[#18181B]'
                                }`}
                                title="回答有帮助"
                                aria-label="赞"
                              >
                                <ThumbsUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => submitFeedback(b.traceId!, 'down')}
                                className={`inline-flex items-center rounded-lg p-1.5 transition ${
                                  fb === 'down'
                                    ? 'bg-rose-50 text-rose-600'
                                    : 'hover:bg-black/[0.04] hover:text-[#18181B]'
                                }`}
                                title="回答不够准确"
                                aria-label="踩"
                              >
                                <ThumbsDown className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              for (let u = idx - 1; u >= 0; u--) {
                                const blk = blocks[u]
                                if (blk.kind === 'user') {
                                  handleSend(blk.content)
                                  break
                                }
                              }
                            }}
                            disabled={running}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-black/[0.04] hover:text-[#18181B] disabled:opacity-40"
                            title="使用当前模型重新生成"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>重试</span>
                          </button>

                          {(() => {
                            const chatModels = (propModels || []).filter(
                              (m) => m.enabled && (!m.model_type || m.model_type === 'chat'),
                            )
                            if (chatModels.length === 0) return null
                            return (
                              <div className="relative">
                                <button
                                  type="button"
                                  disabled={running}
                                  onClick={() => setRetryModelIdx(retryModelIdx === idx ? null : idx)}
                                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 transition disabled:opacity-40 ${
                                    retryModelIdx === idx
                                      ? 'bg-[#EEF7F3] text-[#0B7A56]'
                                      : 'hover:bg-black/[0.04] hover:text-[#18181B]'
                                  }`}
                                  title="指定其他大模型重新回答这个问题"
                                >
                                  <Cpu className="h-3.5 w-3.5" />
                                  <span>换模型</span>
                                </button>
                                {retryModelIdx === idx && (
                                  <div
                                    className={`absolute left-0 z-40 max-h-60 w-56 overflow-y-auto rounded-xl border border-black/[0.08] bg-white p-1.5 shadow-xl ${
                                      idx <= 1 ? 'top-8' : 'bottom-8'
                                    }`}
                                  >
                                    <div className="px-2 py-1 text-[10.5px] font-medium text-[#8E95A2]">
                                      选择模型重新生成回答
                                    </div>
                                    {chatModels.map((m) => (
                                      <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => {
                                          setRetryModelIdx(null)
                                          onSelectModel?.(m.id)
                                          for (let u = idx - 1; u >= 0; u--) {
                                            const blk = blocks[u]
                                            if (blk.kind === 'user') {
                                              showToast(`已切换为「${m.name}」重新生成`)
                                              handleSend(blk.content, m.id)
                                              break
                                            }
                                          }
                                        }}
                                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[#27272A] hover:bg-[#F6FBF9] hover:text-[#0B7A56]"
                                      >
                                        <span className="truncate font-medium">{m.name}</span>
                                        {(modelProviderId === m.id || (!modelProviderId && m.is_default)) && (
                                          <Check className="h-3 w-3 shrink-0 text-[#0D9468]" />
                                        )}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )
                          })()}

                          <button
                            type="button"
                            onClick={() => {
                              let prevQ = ''
                              for (let u = idx - 1; u >= 0; u--) {
                                const blk = blocks[u]
                                if (blk.kind === 'user') {
                                  prevQ = blk.content.replace(/\n\n\[已上传到沙箱[^\]]+\]\s*$/, '').trim()
                                  break
                                }
                              }
                              setSaveKbContent(b.content)
                              setSaveKbMode('document')
                              setSaveKbQuestion(prevQ.slice(0, 200))
                              setSaveKbSimilar('')
                              setSaveKbTargetId(allKBs[0]?.id || '')
                              setSaveKbFilename(`工作笔记-${new Date().toISOString().slice(0, 10)}`)
                            }}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-black/[0.04] hover:text-[#18181B]"
                            title="保存到知识库"
                          >
                            <BookMarked className="h-3.5 w-3.5" />
                            <span>存知识库</span>
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              setSaveWikiContent(b.content)
                              setSaveWikiTitle(`协作沉淀-${new Date().toISOString().slice(0, 10)}`)
                              setSaveWikiType('guide')
                              try {
                                const res = await apiJSON<{ items: Array<{ id: string; name: string }> }>('/api/v1/wikis')
                                const list = res.items || []
                                setSaveWikiSpaces(list)
                                if (list.length > 0) setSaveWikiSpaceId(list[0].id)
                              } catch {
                                setSaveWikiSpaces([])
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-black/[0.04] hover:text-[#0B7A56]"
                            title="一键沉淀为团队文档（Wiki 页面）"
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            <span>存团队文档</span>
                          </button>

                          {sessionId && (
                            <>
                              <button
                                type="button"
                                onClick={() => forkAtSeq(b.seq)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-black/[0.04] hover:text-[#18181B]"
                                title="从这里创建新分支继续聊"
                              >
                                <GitFork className="h-3.5 w-3.5" />
                                <span>新分支</span>
                              </button>
                              {b.seq && (
                                <button
                                  type="button"
                                  onClick={() => rewindToSeq(b.seq)}
                                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition hover:bg-black/[0.04] hover:text-amber-700"
                                  title="回到这一轮"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  <span>回到此处</span>
                                </button>
                              )}
                            </>
                          )}

                          {b.doneMeta && (
                            <div className="relative ml-auto">
                              <button
                                type="button"
                                onClick={() => setOpenInfoIdx(openInfoIdx === idx ? null : idx)}
                                className={`inline-flex items-center rounded-lg p-1.5 transition ${
                                  openInfoIdx === idx
                                    ? 'bg-black/[0.06] text-[#18181B]'
                                    : 'text-[#A1A1AA] hover:bg-black/[0.04] hover:text-[#52525B]'
                                }`}
                                title="查看本次回复详情"
                                aria-label="查看本次回复详情"
                              >
                                <Info className="h-3.5 w-3.5" />
                              </button>
                              {openInfoIdx === idx && (
                                <div
                                  className={`absolute right-0 z-40 w-60 rounded-xl border border-black/[0.08] bg-white p-3 text-[11.5px] text-[#52525B] shadow-xl ${
                                    idx <= 1 ? 'top-8' : 'bottom-8'
                                  }`}
                                >
                                  <div className="mb-1.5 font-medium text-[#18181B]">回复详情</div>
                                  <div className="space-y-1">
                                    <div className="flex justify-between gap-2">
                                      <span className="text-[#8E95A2]">模型</span>
                                      <span className="truncate font-medium text-[#18181B]">
                                        {String(b.doneMeta.model || '默认模型')}
                                      </span>
                                    </div>
                                    <div className="flex justify-between gap-2">
                                      <span className="text-[#8E95A2]">字数消耗</span>
                                      <span>{Number(b.doneMeta.total_tokens || 0).toLocaleString()}</span>
                                    </div>
                                    {Number(b.doneMeta.cached_tokens || 0) > 0 && (
                                      <div className="flex justify-between gap-2">
                                        <span className="text-[#8E95A2]">缓存命中</span>
                                        <span className="font-mono font-medium text-[#0B7A56]">
                                          ⚡ {Number(b.doneMeta.cached_tokens).toLocaleString()} tok
                                          {Number(b.doneMeta.prompt_tokens || 0) > 0
                                            ? ` (${Math.min(100, Math.round((Number(b.doneMeta.cached_tokens) / Number(b.doneMeta.prompt_tokens)) * 100))}%)`
                                            : ''}
                                        </span>
                                      </div>
                                    )}
                                    <div className="flex justify-between gap-2">
                                      <span className="text-[#8E95A2]">积分消耗</span>
                                      <span>{Number(b.doneMeta.cost_credits || 0).toFixed(4)}</span>
                                    </div>
                                    {Number(b.doneMeta.steps || 0) > 0 && (
                                      <div className="flex justify-between gap-2">
                                        <span className="text-[#8E95A2]">自主轮次</span>
                                        <span className="font-mono">
                                          {Number(b.doneMeta.steps)} / {Number(b.doneMeta.max_steps || agent?.max_iterations || 12)} 轮
                                        </span>
                                      </div>
                                    )}
                                    {Number(b.doneMeta.duration_ms || 0) > 0 && (
                                      <div className="flex justify-between gap-2">
                                        <span className="text-[#8E95A2]">响应耗时</span>
                                        <span className="font-mono">
                                          {Number(b.doneMeta.duration_ms) >= 1000
                                            ? `${(Number(b.doneMeta.duration_ms) / 1000).toFixed(1)}s`
                                            : `${Number(b.doneMeta.duration_ms)}ms`}
                                          {Number(b.doneMeta.first_token_ms || 0) > 0
                                            ? ` · 首字 ${Number(b.doneMeta.first_token_ms) >= 1000 ? `${(Number(b.doneMeta.first_token_ms) / 1000).toFixed(1)}s` : `${Number(b.doneMeta.first_token_ms)}ms`}`
                                            : ''}
                                        </span>
                                      </div>
                                    )}
                                    {b.doneMeta.trace_id && (
                                      <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-black/[0.06] pt-1.5">
                                        <span className="truncate font-mono text-[10.5px] text-[#8E95A2]" title={String(b.doneMeta.trace_id)}>
                                          {String(b.doneMeta.trace_id)}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            void copyTextReliable(String(b.doneMeta?.trace_id || '')).then((ok) =>
                                              showToast(
                                                ok
                                                  ? '已复制 Trace ID，可在「对话追踪」中定位排查'
                                                  : '复制失败，请手动选中复制',
                                              ),
                                            )
                                          }}
                                          className="shrink-0 rounded-md border border-black/[0.08] bg-[#FAFAFA] px-1.5 py-0.5 text-[10.5px] font-medium text-[#52525B] transition hover:border-[#0D9468]/40 hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                                        >
                                          复制追踪号
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      {/* Contextual Smart Follow-Up Chips on Latest Assistant Reply */}
                      {!compact && !running && idx === lastAssistantIdx && b.content.trim().length > 12 && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <span className="mr-0.5 text-[11px] text-[#A1A1AA]">继续追问：</span>
                          {buildContextualFollowups(
                            b.content,
                            Boolean(b.citations && b.citations.length > 0),
                            blocks.some((blk) => blk.kind === 'artifact'),
                          ).map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              onClick={() => handleSend(chip)}
                              className="rounded-full border border-black/[0.08] bg-[#FAFAFA] px-2.5 py-1 text-[11px] text-[#52525B] transition hover:border-[#0D9468]/45 hover:bg-[#EEF7F3] hover:text-[#0B7A56]"
                            >
                              {chip}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })
              })()
            )}

            {/* Live Streaming Thinking & Reply */}
            {streamingThinking && (
              <div className="pl-8 text-xs">
                <div className="mb-1 flex items-center gap-1.5 text-[#71717A]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0D9468]" />
                  <span>正在思考...</span>
                </div>
                <div className="max-h-44 overflow-y-auto border-l-2 border-black/[0.1] pl-3 whitespace-pre-wrap leading-relaxed text-[#71717A]">
                  {streamingThinking}
                </div>
              </div>
            )}

            {streamingText && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold text-white"
                    style={{ backgroundColor: agent?.avatar_color || '#0D9468' }}
                  >
                    {(agent?.name || '企').slice(0, 1)}
                  </span>
                  <span className="text-[12.5px] font-medium text-[#52525B]">
                    {agent?.name || '企坞助手'}
                  </span>
                  <span className="text-[11px] text-[#A1A1AA]">回复中...</span>
                </div>
                <div className="pl-8">
                  <RichMarkdown content={streamingText} />
                  <span className="inline-block h-4 w-1.5 animate-pulse rounded-sm bg-[#0D9468] align-middle" />
                </div>
              </div>
            )}

            {running && !streamingText && !streamingThinking && (
              <div className="flex flex-wrap items-center gap-2 pl-8 text-[12.5px] text-[#71717A]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9468]" />
                <span>
                  {liveStep?.activeTool
                    ? `正在${TOOL_BADGE_MAP[liveStep.activeTool]?.label || liveStep.activeTool}...`
                    : liveStep
                      ? '正在自主规划与分析...'
                      : '思考中...'}
                </span>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Modern Floating Composer */}
        <div className="relative bg-white px-4 pt-1 pb-4">
          <div className={`mx-auto ${compact ? 'max-w-full' : 'max-w-[780px]'}`}>
            {/* Persistent Live Execution Status Strip (visible across thinking, tool calls & streaming) */}
            {running && liveStep && !compact && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-1.5 text-[11.5px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#0D9468]" />
                  <span className="truncate text-[#27272A]">
                    {liveStep.activeTool
                      ? `正在${TOOL_BADGE_MAP[liveStep.activeTool]?.label || liveStep.activeTool}...`
                      : streamingText
                        ? '正在流式生成最终回复...'
                        : streamingThinking
                          ? '正在深度思考与推理...'
                          : '正在规划下一步操作...'}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-[#71717A]">
                  {liveStep.step >= 2 && (
                    <>
                      <button
                        type="button"
                        disabled={steeringBusy}
                        onClick={() => handleSteer('请基于当前已有证据尽快收敛，不再扩展额外搜索，直接输出清晰结论。')}
                        className="hidden rounded-md border border-[#C5E6D8] bg-white px-2 py-0.5 text-[10px] font-medium text-[#0B7A56] transition hover:bg-[#EEF7F3] disabled:opacity-50 md:inline-flex"
                        title="向运行中的助手注入实时纠偏：停止扩展并立即汇总结论"
                      >
                        ⚡ 加快收尾
                      </button>
                      <button
                        type="button"
                        disabled={steeringBusy}
                        onClick={() => handleSteer('请将核心结果整理为结构化 Markdown 对比表格输出。')}
                        className="hidden rounded-md border border-black/[0.08] bg-white px-2 py-0.5 text-[10px] font-medium text-[#52525B] transition hover:border-[#0D9468]/40 hover:text-[#0B7A56] disabled:opacity-50 lg:inline-flex"
                        title="向运行中的助手注入实时纠偏：改用对比表格交付"
                      >
                        表格汇总
                      </button>
                    </>
                  )}
                  {liveStep.estTokens && liveStep.maxCtxTokens ? (
                    <span className="hidden font-mono sm:inline">
                      上下文 ~{formatTokenCount(liveStep.estTokens)}/{formatTokenCount(liveStep.maxCtxTokens)}
                    </span>
                  ) : null}
                  {elapsedMs > 0 && (
                    <span className="font-mono font-medium text-[#0B7A56]">
                      {(elapsedMs / 1000).toFixed(1)}s
                    </span>
                  )}
                  <span className="hidden rounded bg-white/90 px-1.5 py-0.5 text-[10px] text-[#8E95A2] sm:inline">
                    Esc 停止
                  </span>
                </div>
              </div>
            )}
            {/* Pending Approval Reminder Strip (prevents user from missing a paused HITL gate) */}
            {!compact && !running && (() => {
              const pendingCnt = countPendingApprovals(blocks as any, resolvedApprovalIds)
              if (pendingCnt <= 0) return null
              return (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11.5px] text-amber-900">
                  <div className="flex min-w-0 items-center gap-2">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span className="truncate font-medium">
                      当前会话有 {pendingCnt} 项操作正等待人工确认（可在上方确认卡核对或修改参数后放行）
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const el = document.querySelector('[data-pending-approval="1"]')
                      el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                    }}
                    className="shrink-0 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-800 transition hover:bg-amber-100/70"
                  >
                    定位确认卡 ↑
                  </button>
                </div>
              )
            })()}
            {/* Sticky Live Task Plan Progress Bar (appears whenever Agent uses todo_write) */}
            {!compact && (() => {
              const plan = extractLatestTodoPlan(blocks as any)
              if (!plan || plan.items.length === 0) return null
              const pct = Math.round((plan.doneCount / plan.items.length) * 100)
              return (
                <div className="mb-2 overflow-hidden rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] text-xs">
                  <button
                    type="button"
                    onClick={() => setPinnedPlanOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition hover:bg-[#EEF7F3]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <ListTodo className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                      <span className="shrink-0 font-semibold text-[#0B7A56]">
                        任务进度 {plan.doneCount}/{plan.items.length}
                      </span>
                      <span className="hidden h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-[#D8EFE5] sm:inline-block">
                        <span
                          className="block h-full rounded-full bg-[#0D9468] transition-all"
                          style={{ width: `${Math.max(6, pct)}%` }}
                        />
                      </span>
                      <span className="truncate text-[11.5px] text-[#3F3F46]">{plan.currentTask}</span>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-[#0B7A56]">
                      <span>{pinnedPlanOpen ? '收起' : '清单'}</span>
                      {pinnedPlanOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                  {pinnedPlanOpen && (
                    <div className="space-y-1 border-t border-[#D8EFE5] bg-white px-3 py-2">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-[10.5px] text-[#8E95A2]">实时执行步骤清单</span>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await copyTextReliable(formatTodoPlanMarkdown(plan.items))
                            showToast(
                              ok
                                ? '已复制任务清单 Markdown（可直接粘贴到飞书/钉钉/团队文档）'
                                : '浏览器拒绝剪贴板写入，请手动选中复制',
                            )
                          }}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                        >
                          <Copy className="h-3 w-3" />
                          复制清单
                        </button>
                      </div>
                      {plan.items.map((it, i) => (
                        <div key={i} className="flex items-start gap-2 text-[11.5px]">
                          {it.status === 'completed' ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                          ) : it.status === 'in_progress' ? (
                            <span className="mt-1 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-amber-500" />
                          ) : (
                            <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D4D4D8]" />
                          )}
                          <span className={it.status === 'completed' ? 'text-[#8E95A2] line-through' : 'text-[#27272A]'}>
                            {it.title}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })()}
            {/* Floating @Mention or /Command Popover */}
            {pickerMode !== 'none' && (
              <div className="mb-2 max-h-60 overflow-y-auto rounded-lg border border-[#EAECEF] bg-white p-3 text-xs shadow-lg">
                <div className="mb-2 flex items-center justify-between border-b border-black/[0.06] pb-2">
                  <span className="font-medium text-[#18181B]">
                    {pickerMode === 'command'
                      ? '选择常用指令'
                      : pickerMode === 'template'
                        ? '办公模板与团队指令（点击直接填入）'
                        : '选择参考资料或技能'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      id={compact ? 'copilot-picker-filter' : 'chat-picker-filter'}
                      name="picker_filter"
                      aria-label="筛选指令或资料"
                      value={pickerFilter}
                      onChange={(e) => setPickerFilter(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          setPickerMode('none')
                          promptTextareaRef.current?.focus()
                        }
                      }}
                      placeholder="搜索..."
                      className="h-6 w-32 rounded-lg border border-black/[0.1] px-2 text-[11px] outline-none focus:border-[#0D9468]"
                    />
                    <button
                      type="button"
                      aria-label="关闭选择浮层"
                      onClick={() => setPickerMode('none')}
                      className="rounded p-0.5 text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {pickerMode === 'template' ? (
                  (() => {
                    const kw = pickerFilter.trim().toLowerCase()
                    const categories = [
                      '全部',
                      '团队共享',
                      ...(allCommands.length > 0 ? ['团队指令'] : []),
                      ...OFFICE_PROMPT_CATEGORIES.filter((c) => c !== '全部'),
                    ]
                    const matchedPresets =
                      templateCat === '全部' || templateCat === '团队共享'
                        ? teamPresets.filter(
                            (tp) =>
                              !kw ||
                              tp.title.toLowerCase().includes(kw) ||
                              (tp.description || '').toLowerCase().includes(kw) ||
                              tp.prompt.toLowerCase().includes(kw),
                          )
                        : []
                    const matchedCommands =
                      templateCat === '全部' || templateCat === '团队指令'
                        ? allCommands.filter(
                            (c) =>
                              !kw ||
                              c.name.toLowerCase().includes(kw) ||
                              (c.description || '').toLowerCase().includes(kw),
                          )
                        : []
                    const matchedTemplates =
                      templateCat === '团队指令' || templateCat === '团队共享'
                        ? []
                        : OFFICE_PROMPT_TEMPLATES.filter((t) => {
                            if (templateCat !== '全部' && t.category !== templateCat) return false
                            if (!kw) return true
                            return (
                              t.title.toLowerCase().includes(kw) ||
                              t.desc.toLowerCase().includes(kw) ||
                              t.category.toLowerCase().includes(kw)
                            )
                          })
                    return (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1">
                            {categories.map((cat) => (
                              <button
                                key={cat}
                                type="button"
                                onClick={() => setTemplateCat(cat)}
                                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                                  templateCat === cat
                                    ? 'bg-[#EEF7F3] text-[#0B7A56]'
                                    : 'bg-[#F4F5F7] text-[#52525B] hover:text-[#18181B]'
                                }`}
                              >
                                {cat}
                                {cat === '团队共享' ? ` (${teamPresets.length})` : ''}
                                {cat === '团队指令' ? ` (${allCommands.length})` : ''}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setNewPresetOpen((v) => !v)
                              if (!newPresetPrompt && prompt.trim()) setNewPresetPrompt(prompt.trim())
                            }}
                            className="shrink-0 rounded-md border border-[#C5E6D8] bg-[#F6FBF9] px-2 py-0.5 text-[11px] font-medium text-[#0B7A56] hover:bg-[#EEF7F3]"
                          >
                            {newPresetOpen ? '收起新建' : '+ 存为团队模板'}
                          </button>
                        </div>

                        {newPresetOpen && (
                          <div className="space-y-2 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] p-3">
                            <div className="grid gap-2 sm:grid-cols-2">
                              <input
                                id="new-team-preset-title"
                                name="new_preset_title"
                                aria-label="团队模板名称"
                                value={newPresetTitle}
                                onChange={(e) => setNewPresetTitle(e.target.value)}
                                placeholder="模板名称（如：月度销售复盘模板）"
                                className="h-7 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs focus:border-[#0D9468] focus:outline-none"
                              />
                              <select
                                id="new-team-preset-scope"
                                name="new_preset_scope"
                                aria-label="可见范围"
                                value={newPresetScope}
                                onChange={(e) => setNewPresetScope(e.target.value as any)}
                                className="h-7 rounded-lg border border-black/[0.1] bg-white px-2 text-xs text-[#18181B]"
                              >
                                <option value="dept">本部门同事共享</option>
                                {currentUserRole === 'super_admin' && <option value="company">全公司员工共享</option>}
                                <option value="personal">仅自己可见</option>
                              </select>
                            </div>
                            <input
                              id="new-team-preset-desc"
                              name="new_preset_desc"
                              aria-label="适用场景说明"
                              value={newPresetDesc}
                              onChange={(e) => setNewPresetDesc(e.target.value)}
                              placeholder="一句话说明适用场景（可选）"
                              className="h-7 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs focus:border-[#0D9468] focus:outline-none"
                            />
                            <textarea
                              id="new-team-preset-prompt"
                              name="new_preset_prompt"
                              aria-label="团队提示词正文"
                              rows={2}
                              value={newPresetPrompt}
                              onChange={(e) => setNewPresetPrompt(e.target.value)}
                              placeholder="输入可复用的提示词正文..."
                              className="w-full rounded-lg border border-black/[0.1] bg-white p-2 text-xs focus:border-[#0D9468] focus:outline-none"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setNewPresetOpen(false)}
                                className="rounded-md border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] text-[#52525B]"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={savingPreset || !newPresetTitle.trim() || !newPresetPrompt.trim()}
                                onClick={async () => {
                                  setSavingPreset(true)
                                  try {
                                    const created = await apiJSON<any>('/api/v1/prompt-presets', {
                                      method: 'POST',
                                      body: JSON.stringify({
                                        title: newPresetTitle.trim(),
                                        description: newPresetDesc.trim(),
                                        prompt: newPresetPrompt.trim(),
                                        scope: newPresetScope,
                                      }),
                                    })
                                    setTeamPresets((prev) => [created, ...prev])
                                    setNewPresetTitle('')
                                    setNewPresetDesc('')
                                    setNewPresetPrompt('')
                                    setNewPresetOpen(false)
                                    setTemplateCat('团队共享')
                                    showToast(`已保存团队共享模板「${created.title}」`)
                                  } catch (e: any) {
                                    showToast('保存模板失败：' + (e?.message || e))
                                  } finally {
                                    setSavingPreset(false)
                                  }
                                }}
                                className="rounded-md bg-[#0D9468] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#0B7A56] disabled:opacity-50"
                              >
                                {savingPreset ? '保存中...' : '保存模板'}
                              </button>
                            </div>
                          </div>
                        )}

                        {matchedPresets.length === 0 && matchedCommands.length === 0 && matchedTemplates.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-black/[0.08] py-5 text-center text-[11.5px] text-[#8E95A2]">
                            {templateCat === '团队共享'
                              ? '本部门暂无团队共享模板，点击右上角「+ 存为团队模板」立即共建'
                              : `未找到匹配「${pickerFilter}」的模板或团队指令`}
                          </div>
                        ) : (
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            {matchedPresets.map((tp) => (
                              <div
                                key={`team-preset-${tp.id}`}
                                className="group flex flex-col justify-between rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-2 text-left transition hover:border-[#0D9468] hover:bg-[#EEF7F3]"
                              >
                                <div className="flex w-full items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPrompt(tp.prompt)
                                      setPickerMode('none')
                                      setPickerFilter('')
                                      apiJSON(`/api/v1/prompt-presets/${tp.id}/use`, { method: 'POST' }).catch(() => {})
                                      setTeamPresets((prev) =>
                                        prev.map((x) => (x.id === tp.id ? { ...x, use_count: (x.use_count || 0) + 1 } : x)),
                                      )
                                    }}
                                    className="min-w-0 flex-1 truncate text-left font-semibold text-[#0B7A56]"
                                  >
                                    {tp.title}
                                  </button>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-[#0B7A56]">
                                      团队 · {tp.use_count || 0}次
                                    </span>
                                    {tp.can_delete && (
                                      <button
                                        type="button"
                                        aria-label={`删除团队模板 ${tp.title}`}
                                        onClick={async () => {
                                          try {
                                            await apiJSON(`/api/v1/prompt-presets/${tp.id}`, { method: 'DELETE' })
                                            setTeamPresets((prev) => prev.filter((x) => x.id !== tp.id))
                                            showToast(`已删除模板「${tp.title}」`)
                                          } catch (e: any) {
                                            showToast(`删除模板失败：${e?.message || '请稍后重试'}`)
                                          }
                                        }}
                                        className="rounded p-0.5 text-[#8E95A2] hover:bg-white hover:text-rose-600"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPrompt(tp.prompt)
                                    setPickerMode('none')
                                    setPickerFilter('')
                                    apiJSON(`/api/v1/prompt-presets/${tp.id}/use`, { method: 'POST' }).catch(() => {})
                                  }}
                                  className="mt-0.5 line-clamp-1 text-left text-[11px] text-[#52525B]"
                                >
                                  {tp.description || tp.prompt}
                                </button>
                              </div>
                            ))}
                            {matchedCommands.map((c) => (
                              <button
                                key={`team-cmd-${c.id}`}
                                type="button"
                                onClick={() => {
                                  setPrompt(c.prompt_template)
                                  if (c.kb_ids?.length) {
                                    setScopedKBs(
                                      c.kb_ids.map((id) => ({
                                        id,
                                        name: allKBs.find((k) => k.id === id)?.name || id,
                                      })),
                                    )
                                  }
                                  setPickerMode('none')
                                  setPickerFilter('')
                                }}
                                className="flex flex-col items-start rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-2 text-left transition hover:border-[#0D9468] hover:bg-[#EEF7F3]"
                              >
                                <div className="flex w-full items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-[#0B7A56]">/{c.name}</span>
                                  <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                                    团队指令
                                  </span>
                                </div>
                                <span className="mt-0.5 line-clamp-1 text-[11px] text-[#52525B]">
                                  {c.description || '点击快速填入团队标准提示词'}
                                </span>
                              </button>
                            ))}
                            {matchedTemplates.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => {
                                  setPrompt(t.prompt)
                                  setPickerMode('none')
                                  setPickerFilter('')
                                }}
                                className="flex flex-col items-start rounded-xl border border-black/[0.06] bg-[#FAFAFB] px-3 py-2 text-left transition hover:border-[#0D9468]/45 hover:bg-[#EEF7F3]/50"
                              >
                                <div className="flex w-full items-center justify-between gap-2">
                                  <span className="font-medium text-[#18181B]">{t.title}</span>
                                  <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] text-[#71717A]">
                                    {t.category}
                                  </span>
                                </div>
                                <span className="mt-0.5 line-clamp-1 text-[11px] text-[#71717A]">{t.desc}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })()
                ) : pickerMode === 'command' ? (
                  <div className="space-y-1">
                    {[
                      { cmd: '/compact', desc: '手动四段式压缩较早对话历史，释放上下文窗口（可附保留重点）', tag: '上下文' },
                      { cmd: '/uncompact', desc: '无损撤销最近一次上下文压缩，把较早对话原文重新恢复到模型窗口', tag: '上下文' },
                      { cmd: '/pin', desc: '固定本会话专属工作口径（如单位/格式/红线），触发压缩永不丢失', tag: '上下文' },
                      { cmd: '/clear', desc: '立即开启全新空白上下文会话，切换话题避免上下文串味', tag: '上下文' },
                      { cmd: '/max 20', desc: '单轮临时放宽自主循环上限（2–30 轮），适合复杂多步任务', tag: '循环' },
                      { cmd: '/ask', desc: '切到纯问答只读模式（Ask）：仅查知识库、读文档与联网，禁用一切写入与代码执行', tag: '模式' },
                      { cmd: '/plan', desc: '切到只读规划模式：仅检索与分析方案，禁止写入与改文件', tag: '模式' },
                      { cmd: '/confirm', desc: '切到写入确认模式：运行脚本、改文件、写文档前均弹窗确认', tag: '模式' },
                      { cmd: '/auto', desc: '切到智能安全模式：默认平衡放行，高危与受控技能需确认', tag: '模式' },
                    ]
                      .filter((item) => {
                        const kw = pickerFilter.trim().toLowerCase()
                        return !kw || item.cmd.includes(kw) || item.desc.toLowerCase().includes(kw)
                      })
                      .map((item) => (
                        <button
                          key={item.cmd}
                          type="button"
                          onClick={() => {
                            if (item.cmd === '/compact' || item.cmd === '/pin' || item.cmd.startsWith('/max')) {
                              setPrompt(`${item.cmd} `)
                            } else {
                              setPrompt(item.cmd)
                            }
                            setPickerMode('none')
                            setPickerFilter('')
                            promptTextareaRef.current?.focus()
                          }}
                          className="flex w-full items-center justify-between rounded-lg bg-[#F6FBF9]/70 px-2.5 py-2 text-left transition hover:bg-[#EEF7F3]"
                        >
                          <div className="min-w-0 pr-2">
                            <span className="font-mono font-semibold text-[#0B7A56]">{item.cmd}</span>
                            <span className="ml-2 text-[#52525B]">{item.desc}</span>
                          </div>
                          <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                            {item.tag}
                          </span>
                        </button>
                      ))}
                    {allCommands
                      .filter((c) => {
                        const kw = pickerFilter.trim().toLowerCase()
                        return !kw || c.name.toLowerCase().includes(kw) || c.description.toLowerCase().includes(kw)
                      })
                      .map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setPrompt(c.prompt_template)
                            if (c.kb_ids?.length) {
                              setScopedKBs(
                                c.kb_ids.map((id) => ({
                                  id,
                                  name: allKBs.find((k) => k.id === id)?.name || id,
                                })),
                              )
                            }
                            setPickerMode('none')
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition hover:bg-[#F4F5F7]"
                        >
                          <div>
                            <span className="font-mono font-medium text-[#0B7A56]">/{c.name}</span>
                            <span className="ml-2 text-[#52525B]">{c.description}</span>
                          </div>
                          <span className="text-[10.5px] text-[#A1A1AA]">填入</span>
                        </button>
                      ))}
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <div className="mb-1 text-[11px] font-medium text-[#71717A]">知识库</div>
                      <div className="space-y-0.5">
                        {allKBs
                          .filter((k) => {
                            const kw = pickerFilter.trim().toLowerCase()
                            return !kw || k.name.toLowerCase().includes(kw)
                          })
                          .map((k) => (
                            <button
                              key={k.id}
                              type="button"
                              onClick={() => {
                                if (!scopedKBs.some((x) => x.id === k.id)) {
                                  setScopedKBs((p) => [...p, { id: k.id, name: k.name }])
                                }
                                setPrompt((p) => p.replace(/@$/, ''))
                                setPickerMode('none')
                              }}
                              className="flex w-full items-center gap-1.5 truncate rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7]"
                            >
                              <Database className="h-3 w-3 shrink-0 text-[#71717A]" />
                              <span className="truncate">{k.name}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-medium text-[#71717A]">文档</div>
                      <div className="space-y-0.5">
                        {allDocs
                          .filter((d) => {
                            const kw = pickerFilter.trim().toLowerCase()
                            return (
                              !kw ||
                              d.filename.toLowerCase().includes(kw) ||
                              (d.kb_name || '').toLowerCase().includes(kw)
                            )
                          })
                          .slice(0, 12)
                          .map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => {
                                if (!scopedDocs.some((x) => x.id === d.id)) {
                                  setScopedDocs((p) => [...p, { id: d.id, name: d.filename }])
                                }
                                setPrompt((p) => p.replace(/@$/, ''))
                                setPickerMode('none')
                              }}
                              title={`${d.filename}${d.kb_name ? `（${d.kb_name}）` : ''}`}
                              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7]"
                            >
                              <FileText className="h-3 w-3 shrink-0 text-[#71717A]" />
                              <div className="min-w-0 flex-1">
                                <div className="truncate">{d.filename}</div>
                                {d.kb_name && (
                                  <div className="truncate text-[10px] text-[#8F959E]">{d.kb_name}</div>
                                )}
                              </div>
                            </button>
                          ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-medium text-[#71717A]">技能</div>
                      <div className="space-y-0.5">
                        {allSkills
                          .filter(
                            (s) =>
                              s.enabled &&
                              (!pickerFilter ||
                                s.name.toLowerCase().includes(pickerFilter) ||
                                s.slug.toLowerCase().includes(pickerFilter)),
                          )
                          .slice(0, 8)
                          .map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                if (!scopedSkills.some((x) => x.slug === s.slug)) {
                                  setScopedSkills((p) => [...p, { slug: s.slug, name: s.name }])
                                }
                                setPrompt((p) => p.replace(/@$/, ''))
                                setPickerMode('none')
                              }}
                              className="flex w-full items-center gap-1.5 truncate rounded-lg px-2 py-1.5 text-left text-[#27272A] hover:bg-[#F4F5F7]"
                              title={s.require_approval ? '此技能开启了人工确认门控，调用时将先暂停待确认' : s.name}
                            >
                              <Sparkles className="h-3 w-3 shrink-0 text-[#71717A]" />
                              <span className="truncate">{s.name}</span>
                              {s.require_approval && (
                                <span className="ml-auto shrink-0 rounded bg-rose-50 px-1 py-0.5 text-[9.5px] font-medium text-rose-600">
                                  需确认
                                </span>
                              )}
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Active Session Pinned Rule Ribbon (/pin) */}
            {activePinnedRule && !compact && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#C5E6D8] bg-[#F6FBF9] px-3 py-1.5 text-[11.5px] text-[#0B7A56]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Pin className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />
                  <span className="shrink-0 font-medium">本会话固定规则：</span>
                  <span className="truncate text-[#1D2129]" title={activePinnedRule}>
                    {activePinnedRule}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPrompt(`/pin ${activePinnedRule}`)
                      promptTextareaRef.current?.focus()
                    }}
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[#0B7A56] hover:bg-[#E6F4EE]"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!sessionId) return
                      try {
                        await apiJSON(`/api/v1/sessions/${encodeURIComponent(sessionId)}/pinned-instructions`, {
                          method: 'PUT',
                          body: JSON.stringify({ pinned_instructions: '' }),
                        })
                        setActivePinnedRule('')
                        showToast('已清空本会话固定规则')
                        onCompleted?.()
                      } catch (e: any) {
                        showToast(`清空固定规则失败：${e?.message || '请稍后重试'}`)
                      }
                    }}
                    className="rounded px-1.5 py-0.5 text-[11px] text-[#71717A] hover:bg-black/[0.05] hover:text-rose-600"
                  >
                    清除
                  </button>
                </div>
              </div>
            )}

            {/* Pending Mid-Run Steer Indicator */}
            {running && pendingSteers.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-1.5 text-[11.5px] text-amber-900">
                <Zap className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="font-medium">已补充说明：</span>
                <span className="truncate text-amber-800">{pendingSteers[pendingSteers.length - 1]}</span>
              </div>
            )}

            {/* Unified Floating Input Card (WeKnora × AntD crisp 8px shell) */}
            <div className="dock-composer">
              {/* Active Mentions, Images & Uploaded Files */}
              {(scopedKBs.length > 0 ||
                scopedDocs.length > 0 ||
                scopedSkills.length > 0 ||
                uploadedFiles.length > 0 ||
                uploadedImages.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 px-3.5 pt-3">
                  {uploadedImages.map((im, i) => (
                    <div
                      key={im.object_key || i}
                      className="flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-[#F8F9FA] p-1 pr-2 text-[11.5px] text-[#27272A]"
                    >
                      <img
                        src={im.image_url}
                        alt={im.filename}
                        className="h-8 w-8 rounded-lg object-cover"
                      />
                      <span className="max-w-[120px] truncate">{im.filename}</span>
                      <button
                        type="button"
                        onClick={() => setUploadedImages((p) => p.filter((_, idx) => idx !== i))}
                        className="rounded p-0.5 text-[#8E95A2] hover:bg-black/[0.06] hover:text-[#18181B]"
                        aria-label={`移除 ${im.filename}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  {uploadedFiles.map((f, i) => (
                    <span
                      key={`${f.filename}-${i}`}
                      title={
                        f.parsed
                          ? `已自动解析 (${f.parser_used || 'auto'} · ${f.parsed_chars || 0} 字)：${f.parsed_preview || ''}`
                          : f.filename
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-[#F8F9FA] px-2.5 py-1 text-[11.5px] text-[#27272A]"
                    >
                      <ArtifactFileIcon filename={f.filename} size="sm" />
                      <span className="max-w-[160px] truncate">{f.filename}</span>
                      {f.parsed && (f.parsed_chars || 0) > 0 && (
                        <span className="rounded bg-[#E6F7F0] px-1.5 py-0.5 text-[10px] font-medium text-[#0B7A56]">
                          已解析 ·{' '}
                          {(f.parsed_chars || 0) >= 1000
                            ? `${((f.parsed_chars || 0) / 1000).toFixed(1)}K字`
                            : `${f.parsed_chars}字`}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setUploadedFiles((p) => p.filter((_, idx) => idx !== i))}
                        className="rounded p-0.5 text-[#8E95A2] hover:bg-black/[0.06] hover:text-[#18181B]"
                        aria-label={`移除 ${f.filename}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  {scopedKBs.map((k) => (
                    <span
                      key={k.id}
                      className="inline-flex items-center gap-1 rounded-full bg-[#EEF7F3] px-2.5 py-0.5 text-[11.5px] text-[#0B7A56]"
                    >
                      <Database className="h-3 w-3" />@{k.name}
                      <button
                        type="button"
                        onClick={() => setScopedKBs((p) => p.filter((x) => x.id !== k.id))}
                        aria-label={`移除 ${k.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  {scopedDocs.map((d) => (
                    <span
                      key={d.id}
                      className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11.5px] text-[#27272A]"
                    >
                      <FileText className="h-3 w-3" />@{d.name}
                      <button
                        type="button"
                        onClick={() => setScopedDocs((p) => p.filter((x) => x.id !== d.id))}
                        aria-label={`移除 ${d.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  {scopedSkills.map((s) => (
                    <span
                      key={s.slug}
                      className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11.5px] text-[#27272A]"
                    >
                      <Sparkles className="h-3 w-3" />@{s.name}
                      <button
                        type="button"
                        onClick={() => setScopedSkills((p) => p.filter((x) => x.slug !== s.slug))}
                        aria-label={`移除 ${s.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Text Input */}
              <div className="px-4 pt-3 pb-1.5">
                <input
                  id={compact ? 'copilot-file-upload' : 'chat-file-upload'}
                  name={compact ? 'copilot_file_upload' : 'chat_file_upload'}
                  aria-label="上传文件或图片"
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleFileUpload(file)
                    e.target.value = ''
                  }}
                />
                <textarea
                  ref={promptTextareaRef}
                  rows={1}
                  id={compact ? 'copilot-prompt-input' : 'chat-prompt-input'}
                  name={compact ? 'copilot_prompt' : 'chat_prompt'}
                  aria-label="输入问题或指令"
                  value={prompt}
                  onChange={(e) => handlePromptChange(e.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && pickerMode !== 'none') {
                      e.preventDefault()
                      setPickerMode('none')
                      return
                    }
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault()
                      if (running) handleSteer()
                      else handleSend()
                    }
                  }}
                  placeholder={getComposerPlaceholder(permMode, running)}
                  className="max-h-[168px] w-full resize-none overflow-y-auto bg-transparent text-[14.5px] leading-[1.55] text-[#18181B] placeholder-[#A1A1AA] outline-none"
                />
              </div>

              {/* Bottom Action Bar inside Floating Card */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-1 text-[12px]">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    title="上传文档或图片"
                    className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[#52525B] transition hover:bg-black/[0.04] hover:text-[#18181B]"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{uploading ? '上传中...' : '附件'}</span>
                  </button>
                  {!compact && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPickerMode(pickerMode === 'mention' ? 'none' : 'mention')}
                        className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 transition ${
                          pickerMode === 'mention'
                            ? 'bg-[#EEF7F3] text-[#0B7A56]'
                            : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                        }`}
                      >
                        <AtSign className="h-3.5 w-3.5" />
                        <span>资料</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPickerMode(pickerMode === 'command' ? 'none' : 'command')}
                        className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 transition ${
                          pickerMode === 'command'
                            ? 'bg-[#EEF7F3] text-[#0B7A56]'
                            : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                        }`}
                      >
                        <Slash className="h-3.5 w-3.5" />
                        <span>指令</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPickerMode(pickerMode === 'template' ? 'none' : 'template')}
                        title="常用办公提示词模板（会议纪要、合同审查、周报润色等）"
                        className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 transition ${
                          pickerMode === 'template'
                            ? 'bg-[#EEF7F3] text-[#0B7A56]'
                            : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>模板</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setWebSearchEnabled((v) => !v)}
                        title={webSearchEnabled ? '已开启联网搜索（点击关闭，仅查企业内部资料）' : '已关闭联网搜索（点击开启实时联网）'}
                        className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 transition ${
                          webSearchEnabled
                            ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                            : 'text-[#8E95A2] hover:bg-black/[0.04] hover:text-[#18181B]'
                        }`}
                      >
                        <Globe className="h-3.5 w-3.5" />
                        <span>联网</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setThinkingEffort((v) => (v === 'auto' ? 'high' : v === 'high' ? 'low' : 'auto'))
                        }
                        title="点击切换思考模式：自动 / 深度思考 / 快速作答"
                        className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 transition ${
                          thinkingEffort === 'high'
                            ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]'
                            : thinkingEffort === 'low'
                              ? 'bg-[#F4F5F7] font-medium text-[#27272A]'
                              : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                        }`}
                      >
                        <Cpu className="h-3.5 w-3.5" />
                        <span>
                          {thinkingEffort === 'high' ? '深度思考' : thinkingEffort === 'low' ? '快速作答' : '自动思考'}
                        </span>
                      </button>
                      {voiceSupported && (
                        <button
                          type="button"
                          onPointerDown={() => {
                            if (!voiceListening) {
                              voicePressStartRef.current = Date.now()
                              startVoiceDictation()
                            } else {
                              voicePressStartRef.current = 0
                              stopVoiceDictation()
                            }
                          }}
                          onPointerUp={() => {
                            if (voiceListening && voicePressStartRef.current > 0 && Date.now() - voicePressStartRef.current >= 400) {
                              stopVoiceDictation()
                            }
                          }}
                          title={voiceListening ? '正在听写（松开或点击停止，文字将保留在输入框供编辑）' : '语音输入（点击切换或长按说话，转文字后可编辑再发送）'}
                          className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 transition ${
                            voiceListening
                              ? 'bg-red-50 font-medium text-red-600 ring-1 ring-red-200'
                              : 'text-[#52525B] hover:bg-black/[0.04] hover:text-[#18181B]'
                          }`}
                        >
                          {voiceListening ? <MicOff className="h-3.5 w-3.5 animate-pulse" /> : <Mic className="h-3.5 w-3.5" />}
                          <span>{voiceListening ? (voiceInterim ? `听写中: ${voiceInterim.slice(0, 12)}` : '停止听写') : '语音'}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {!compact && (
                    <Segmented
                      size="small"
                      aria-label="助手执行确认模式"
                      value={permMode}
                      onChange={(val) => {
                        const next = val as 'ask' | 'plan_only' | 'confirm_writes' | 'default_safe' | 'full_access'
                        if (next === 'full_access') {
                          if (permMode === 'full_access') setPermMode('default_safe')
                          else setConfirmFullModal(true)
                        } else {
                          setPermMode(next)
                        }
                      }}
                      options={[
                        { label: '问答', value: 'ask' },
                        { label: '规划', value: 'plan_only' },
                        { label: '确认', value: 'confirm_writes' },
                        { label: '智能', value: 'default_safe' },
                        ...(canEnableFullAccess ? [{ label: '全权', value: 'full_access' }] : []),
                      ]}
                    />
                  )}

                  {running ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {prompt.trim() && (
                        <Tooltip title="不中断当前回复，补充新的要求">
                          <Button
                            size="small"
                            loading={steeringBusy}
                            icon={<Zap className="h-3.5 w-3.5" />}
                            onClick={() => handleSteer()}
                          >
                            补充
                          </Button>
                        </Tooltip>
                      )}
                      <Button
                        size="small"
                        danger
                        type="primary"
                        icon={<Square className="h-3 w-3 fill-current" />}
                        onClick={stopStreaming}
                      >
                        停止
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="small"
                      type="primary"
                      icon={<Send className="h-3.5 w-3.5" />}
                      disabled={uploading || (!prompt.trim() && uploadedImages.length === 0 && uploadedFiles.length === 0)}
                      onClick={() => handleSend()}
                    >
                      发送
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Docked Side-by-Side Split-Screen Artifact Canvas (Desktop >= lg) */}
      {previewUrl && previewMode === 'split' && (
        <aside className="hidden min-h-0 w-[48%] min-w-[420px] max-w-[760px] shrink-0 flex-col overflow-hidden border-l border-black/[0.08] bg-white shadow-sm lg:flex">
          {renderPreviewHeader(previewUrl, true)}
          {renderPreviewBody(previewUrl)}
          {!compact && (
            <div className="border-t border-black/[0.07] bg-[#FAFAFB] px-3.5 py-2.5 text-xs">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#71717A]">
                  <Sparkles className="h-3 w-3 text-[#0D9468]" />
                  边看边改：
                </span>
                {(previewUrl.kind === 'html'
                  ? ['美化企业配色与卡片排版', '顶部增加关键指标汇总卡', '精简为管理层一页汇报版']
                  : previewUrl.kind === 'xlsx'
                    ? ['补充同比环比分析列', '另存一份带图表的 HTML 报告']
                    : ['提炼 3 条可直接发群的核心结论', '补充执行风险与下周排期表']
                ).map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={running}
                    onClick={() =>
                      handleSend(
                        `请基于已生成的产物文件 /workspace/outputs/${previewUrl.title} 进行增量优化（优先使用局部编辑并重新产出最新文件）：${chip}`,
                      )
                    }
                    className="rounded-full border border-black/[0.08] bg-white px-2.5 py-0.5 text-[10.5px] text-[#52525B] transition hover:border-[#0D9468] hover:text-[#0B7A56] disabled:opacity-40"
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  id="canvas-refine-input"
                  name="canvas_refine"
                  aria-label="对当前预览文件提出修改意见"
                  disabled={running}
                  value={canvasRefineDraft}
                  onChange={(e) => setCanvasRefineDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Enter' && canvasRefineDraft.trim()) {
                      e.preventDefault()
                      const inst = canvasRefineDraft.trim()
                      setCanvasRefineDraft('')
                      handleSend(
                        `请基于已生成的产物文件 /workspace/outputs/${previewUrl.title} 进行增量修订并输出新版文件：${inst}`,
                      )
                    }
                  }}
                  placeholder={`对「${previewUrl.title}」提修改意见，回车让助手增量修订...`}
                  className="h-8 flex-1 rounded-lg border border-black/[0.1] bg-white px-2.5 text-xs text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#0D9468] focus:outline-none disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={running || !canvasRefineDraft.trim()}
                  onClick={() => {
                    const inst = canvasRefineDraft.trim()
                    if (!inst) return
                    setCanvasRefineDraft('')
                    handleSend(
                      `请基于已生成的产物文件 /workspace/outputs/${previewUrl.title} 进行增量修订并输出新版文件：${inst}`,
                    )
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0D9468] px-3 text-xs font-medium text-white transition hover:bg-[#0A7C57] disabled:bg-black/[0.08] disabled:text-[#A1A1AA]"
                >
                  <Send className="h-3 w-3" />
                  修订
                </button>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Right-Side Clean Reference Source Drawer */}
      <Drawer
        open={Boolean(activeCitations)}
        onClose={() => setActiveCitations(null)}
        size={400}
        title={`参考来源 (${activeCitations?.list.length || 0})`}
        styles={{ body: { padding: 14, background: '#F8F9FB' } }}
      >
        <div className="space-y-3 text-xs">
          {(activeCitations?.list || []).map((c, i) => {
            const selected = activeCitations?.selectedIdx === i
            return (
              <div
                key={c.chunk_id || i}
                ref={(el) => {
                  citationCardRefs.current[i] = el
                }}
                onClick={() => activeCitations && setActiveCitations({ ...activeCitations, selectedIdx: i })}
                className={`cursor-pointer space-y-2 rounded-lg border p-3.5 transition ${
                  selected
                    ? 'border-[#0D9468] bg-[#F6FBF9]'
                    : 'border-[#EAECEF] bg-white hover:border-[#D1D5DB]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Tag color={selected ? 'success' : 'default'} variant="filled" className="m-0 font-mono text-[11px]">
                      {c.index}
                    </Tag>
                    <span data-i18n-ignore="true" className="min-w-0 break-all font-semibold text-[#1F2329]">{c.title}</span>
                  </div>
                  <Tag variant="filled" className="m-0 shrink-0 text-[10.5px]">
                    相关度 {Math.min(99, Math.round(c.score * 100))}%
                  </Tag>
                </div>
                {c.heading_path && (
                  <Tag data-i18n-ignore="true" variant="filled" className="m-0 max-w-full truncate text-[11px]">
                    章节：{c.heading_path}
                  </Tag>
                )}
                {c.image_url && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setLightbox({ src: c.image_url!, alt: c.title })
                    }}
                    className="block w-full overflow-hidden rounded-md border border-[#EAECEF] bg-[#F8F9FB]"
                  >
                    <img
                      src={c.image_url}
                      alt={c.title}
                      className="max-h-44 w-full cursor-zoom-in object-contain"
                    />
                  </button>
                )}
                <div data-i18n-ignore="true" className="whitespace-pre-wrap leading-relaxed text-[#4E5969]">{c.content}</div>
                {c.neighbor && (
                  <div className="rounded-md bg-[#F5F6F8] p-2.5 text-[11px] whitespace-pre-wrap text-[#646A73]">
                    <div className="mb-0.5 font-medium text-[#8F959E]">相邻上下文</div>
                    <div data-i18n-ignore="true">{c.neighbor}</div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#8F959E]">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                    <span className="shrink-0">来自：</span>
                    <Tag data-i18n-ignore="true" color="cyan" variant="filled" className="m-0 max-w-[180px] truncate text-[10.5px]">
                      {c.kb_name || '企业知识库'}
                    </Tag>
                  </span>
                  {c.kb_id && c.document_id && (
                    <Button
                      size="small"
                      icon={<Eye className="h-3 w-3" />}
                      onClick={(e) => {
                        e.stopPropagation()
                        setCitationDocReader({
                          kbId: c.kb_id,
                          docId: c.document_id,
                          highlight: (c.heading_path || c.content || '').replace(/\s+/g, ' ').trim().slice(0, 36),
                        })
                      }}
                    >
                      查看原文
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </Drawer>

      {/* Save Answer to KB / FAQ Modal */}
      <Modal
        open={saveKbContent !== null}
        onCancel={() => setSaveKbContent(null)}
        title="沉淀到公司知识库"
        okText={savingKb ? '保存并向量化...' : saveKbMode === 'faq' ? '保存为标准 FAQ' : '保存为文档'}
        cancelText="取消"
        confirmLoading={savingKb}
        onOk={saveAnswerToKB}
        width={500}
      >
        <div className="space-y-3 py-2 text-xs">
          <Segmented
            block
            size="small"
            value={saveKbMode}
            onChange={(v) => setSaveKbMode(v as 'document' | 'faq')}
            options={[
              { value: 'document', label: '沉淀为文档 (.md)' },
              { value: 'faq', label: '沉淀为标准 FAQ（问答飞轮）' },
            ]}
          />
          <div>
            <label htmlFor="save-kb-target" className="mb-1 block font-medium text-[#1F2329]">
              选择目标知识库
            </label>
            <Select
              id="save-kb-target"
              className="w-full"
              value={saveKbTargetId || undefined}
              onChange={(v) => setSaveKbTargetId(v)}
              options={allKBs.map((k) => ({ value: k.id, label: k.name }))}
            />
          </div>
          {saveKbMode === 'document' ? (
            <div>
              <label htmlFor="save-kb-filename" className="mb-1 block font-medium text-[#1F2329]">
                文档名称
              </label>
              <Input
                id="save-kb-filename"
                value={saveKbFilename}
                onChange={(e) => setSaveKbFilename(e.target.value)}
              />
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="save-kb-faq-q" className="mb-1 block font-medium text-[#1F2329]">
                  标准问题 (Question)
                </label>
                <Input
                  id="save-kb-faq-q"
                  value={saveKbQuestion}
                  onChange={(e) => setSaveKbQuestion(e.target.value)}
                  placeholder="输入员工常问的标准问题..."
                />
              </div>
              <div>
                <label htmlFor="save-kb-faq-sim" className="mb-1 block font-medium text-[#1F2329]">
                  同类问法（可选，每行一条）
                </label>
                <Input.TextArea
                  id="save-kb-faq-sim"
                  rows={2}
                  value={saveKbSimilar}
                  onChange={(e) => setSaveKbSimilar(e.target.value)}
                  placeholder="补充常见口语化问法，进一步提升召回命中率..."
                />
              </div>
              <div>
                <label htmlFor="save-kb-faq-a" className="mb-1 block font-medium text-[#1F2329]">
                  标准答案预览（可精简修订）
                </label>
                <Input.TextArea
                  id="save-kb-faq-a"
                  rows={4}
                  value={saveKbContent || ''}
                  onChange={(e) => setSaveKbContent(e.target.value)}
                />
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* Save Answer to Team Wiki Modal */}
      <Modal
        open={saveWikiContent !== null}
        onCancel={() => setSaveWikiContent(null)}
        title="沉淀到团队文档"
        okText={savingWiki ? '保存中...' : '确认沉淀'}
        cancelText="取消"
        confirmLoading={savingWiki}
        okButtonProps={{ disabled: !saveWikiSpaceId || !saveWikiTitle.trim() }}
        onOk={async () => {
          if (!saveWikiContent || !saveWikiSpaceId || !saveWikiTitle.trim()) return
          setSavingWiki(true)
          try {
            await apiJSON(`/api/v1/wikis/${encodeURIComponent(saveWikiSpaceId)}/pages`, {
              method: 'POST',
              body: JSON.stringify({
                title: saveWikiTitle.trim(),
                page_type: saveWikiType,
                summary: '由对话回复一键沉淀',
                content_md: `# ${saveWikiTitle.trim()}\n\n${saveWikiContent}`,
              }),
            })
            setSaveWikiContent(null)
            showToast(`已沉淀为团队文档「${saveWikiTitle.trim()}」`)
          } catch (e: any) {
            showToast('沉淀失败：' + (e?.message || '请检查空间权限'))
          } finally {
            setSavingWiki(false)
          }
        }}
        width={460}
      >
        <div className="space-y-3 py-2 text-xs">
          <div>
            <label htmlFor="save-wiki-space" className="mb-1 block font-medium text-[#1F2329]">
              选择团队文档空间
            </label>
            <Select
              id="save-wiki-space"
              className="w-full"
              value={saveWikiSpaceId || undefined}
              onChange={(v) => setSaveWikiSpaceId(v)}
              placeholder="暂无可用团队文档空间"
              options={saveWikiSpaces.map((sp) => ({ value: sp.id, label: sp.name }))}
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label htmlFor="save-wiki-title" className="mb-1 block font-medium text-[#1F2329]">
                页面标题
              </label>
              <Input
                id="save-wiki-title"
                value={saveWikiTitle}
                onChange={(e) => setSaveWikiTitle(e.target.value)}
                placeholder="如：差旅报销常见问题速查"
              />
            </div>
            <div>
              <label htmlFor="save-wiki-type" className="mb-1 block font-medium text-[#1F2329]">
                文档分类
              </label>
              <Select
                id="save-wiki-type"
                className="w-full"
                value={saveWikiType}
                onChange={(v) => setSaveWikiType(v)}
                options={[
                  { value: 'guide', label: '指南' },
                  { value: 'policy', label: '制度' },
                  { value: 'process', label: '流程' },
                  { value: 'concept', label: '条目' },
                  { value: 'overview', label: '总览' },
                ]}
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* Full-Access Risk Confirmation Modal */}
      <Modal
        open={confirmFullModal}
        onCancel={() => setConfirmFullModal(false)}
        title="切换到「完全访问」模式？"
        okText="确认切换"
        cancelText="保持安全模式"
        okButtonProps={{ danger: true }}
        onOk={() => {
          setPermMode('full_access')
          setConfirmFullModal(false)
          if (sessionId) {
            apiJSON(`/api/v1/sessions/${sessionId}`, {
              method: 'PATCH',
              body: JSON.stringify({ permission_mode: 'full_access' }),
            }).catch(() => {})
          }
        }}
        width={440}
      >
        <Alert
          type="warning"
          showIcon
          title="开启后，助手在本次对话中可自动连续处理多步文件与数据操作；涉及外部系统修改时仍受公司审批规则保护。"
          className="mt-2 text-xs"
        />
      </Modal>

      {/* Universal Inline Document & File Preview Modal (Wide Modal mode OR mobile/tablet fallback) */}
      {previewUrl && (
        <div
          className={`fixed inset-0 z-50 items-center justify-center bg-black/45 p-4 sm:p-6 backdrop-blur-[2px] ${
            previewMode === 'split' ? 'flex lg:hidden' : 'flex'
          }`}
          onClick={closeArtifactPreview}
        >
          <div
            className="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-[#EAECEF] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderPreviewHeader(previewUrl, false)}
            {renderPreviewBody(previewUrl)}
          </div>
        </div>
      )}

      {/* Full-Screen Interactive Image Lightbox */}
      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          onClose={() => setLightbox(null)}
          onDownload={
            lightbox.downloadUrl
              ? () =>
                  downloadWithAuth(lightbox.downloadUrl!, lightbox.filename || lightbox.alt || 'image.png').catch(() =>
                    showToast('图片下载失败'),
                  )
              : undefined
          }
        />
      )}

      <DocumentPreviewDrawer
        kbId={citationDocReader?.kbId || ''}
        docId={citationDocReader?.docId || null}
        highlightQuery={citationDocReader?.highlight}
        onClose={() => setCitationDocReader(null)}
      />
    </div>
  )
}
