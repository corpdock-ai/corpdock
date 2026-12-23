interface VectorCounts {
  chunk_count?: number
  vector_count?: number
  parent_chunk_count?: number
  vector_eligible_count?: number
  missing_vector_count?: number
}

export function vectorCoverage(item: VectorCounts) {
  const eligible = Math.max(0, item.vector_eligible_count ?? ((item.chunk_count ?? 0) - (item.parent_chunk_count ?? 0)))
  const missing = Math.min(eligible, Math.max(0, item.missing_vector_count ?? (eligible - (item.vector_count ?? 0))))
  const embedded = eligible - missing
  const percent = eligible ? Math.min(missing ? 99.99 : 100, Math.round(embedded / eligible * 10_000) / 100) : null
  return { eligible, embedded, missing, percent }
}

export interface IndexJob {
  id: string
  status: string
  message?: string
  error?: string
  result?: { message?: string }
}

export function indexJobState(job: IndexJob | null | undefined, expectedId: string) {
  if (!job || !expectedId || job.id !== expectedId) return 'unknown'
  switch (job.status) {
    case 'completed': return 'complete'
    case 'queued':
    case 'running': return 'pending'
    case 'failed':
    case 'canceled':
    case 'cancelled': return 'failed'
    default: return 'unknown'
  }
}

interface UploadDocument extends VectorCounts {
  id: string
  status: string
  parser_trace?: { processing_error?: string }
}

export function documentProblemKey(doc: UploadDocument) {
  switch (doc.parser_trace?.processing_error) {
    case 'empty': return 'kb.emptyOriginal'
    case 'parse': return 'kb.parseFailed'
    case 'timeout': return 'kb.timedOut'
    default: return 'kb.processingError'
  }
}

export function uploadOutcome(doc?: UploadDocument) {
  if (!doc) return { tone: 'default', key: 'kb.uploadReceived' } as const
  switch (doc.status) {
    case 'failed':
    case 'error': return { tone: 'error', key: documentProblemKey(doc) } as const
    case 'pending': return { tone: 'processing', key: 'kb.queued' } as const
    case 'indexing': return { tone: 'processing', key: 'kb.working' } as const
    case 'indexed': return vectorCoverage(doc).missing
      ? { tone: 'warning', key: 'kb.vectorMissing' } as const
      : { tone: 'success', key: 'kb.complete' } as const
    default: return { tone: 'default', key: 'kb.uploadReceived' } as const
  }
}
