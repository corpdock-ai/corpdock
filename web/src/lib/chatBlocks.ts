import type { AgentEvent, CitationItem } from './api'
import { compactUsedCitations } from './citations.ts'

export type ToolBlock = {
  kind: 'tool'
  callId?: string
  tool: string
  args: string
  result?: string
  interrupted?: boolean
  meta?: Record<string, any>
  step?: number
  parallel?: boolean
  batchSize?: number
}

export type DisplayBlock =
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

export function toolResultFailed(block: ToolBlock) {
  return block.meta?.execution_failed === true || block.meta?.ok === false || block.meta?.meta?.ok === false
}

function callID(ev: AgentEvent) {
  const id = ev.metadata?.call_id
  return typeof id === 'string' || typeof id === 'number' ? String(id).trim() || undefined : undefined
}

export function buildDisplayBlocks(events: AgentEvent[]): DisplayBlock[] {
  const blocks: DisplayBlock[] = []
  let pendingCitations: CitationItem[] = []

  const pending = new Set<ToolBlock>()
  let lastMessage: Extract<DisplayBlock, { kind: 'message' }> | undefined
  const closeTurn = () => {
    for (const block of pending) block.interrupted = true
    pending.clear()
    pendingCitations = []
    lastMessage = undefined
  }

  for (const ev of events) {
    // Steering is input within the current run. A new prompt starts a separate turn.
    if (ev.type === 'user' && !ev.metadata?.steered) closeTurn()
    const seq = ev.seq ?? (typeof ev.metadata?.seq === 'number' ? ev.metadata.seq : undefined)
    if (ev.type === 'user' && ev.content) {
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
      const block: ToolBlock = {
        kind: 'tool',
        callId: callID(ev),
        tool: ev.content || String(ev.metadata?.tool ?? 'tool'),
        args: String(ev.metadata?.args ?? JSON.stringify(ev.metadata ?? {}, null, 2)),
        step: Number(ev.metadata?.step ?? 0) || undefined,
        parallel: Boolean(ev.metadata?.parallel),
        batchSize: Number(ev.metadata?.batch_size ?? 0) || undefined,
      }
      pending.add(block)
      blocks.push(block)
    } else if (ev.type === 'tool_result') {
      const cits = ev.metadata?.meta?.citations || ev.metadata?.citations
      if (Array.isArray(cits) && cits.length > 0) {
        pendingCitations = cits
      }
      const evCallId = callID(ev)
      const evTool = String(ev.metadata?.tool ?? '')
      // Never guess between simultaneous calls or reuse a previous turn's arguments.
      const candidates = [...pending].filter(b =>
        evCallId ? b.callId === evCallId : !ev.metadata?.approval_id && (!evTool || b.tool === evTool),
      )
      if (candidates.length === 1) {
        const block = candidates[0]
        block.result = ev.content ?? ''
        block.meta = ev.metadata
        if (ev.metadata?.parallel) block.parallel = true
        pending.delete(block)
      } else {
        blocks.push({
          kind: 'tool',
          callId: evCallId || undefined,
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
      lastMessage = {
        kind: 'message',
        content: compacted ? compacted.content : ev.content,
        meta: ev.metadata,
        seq,
        citations: compacted && compacted.citations.length > 0 ? compacted.citations : undefined,
      }
      blocks.push(lastMessage)
      pendingCitations = []
    } else if (ev.type === 'done') {
      if (lastMessage && ev.metadata) {
        if (ev.metadata.trace_id) lastMessage.traceId = String(ev.metadata.trace_id)
        lastMessage.doneMeta = ev.metadata
        if (seq && (!lastMessage.seq || seq > lastMessage.seq)) lastMessage.seq = seq
      }
      closeTurn()
    } else if (ev.type === 'error') {
      closeTurn()
      if (ev.content) blocks.push({ kind: 'error', content: ev.content })
    }
  }
  return blocks
}
