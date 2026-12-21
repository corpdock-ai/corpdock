export function newClientSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return 'sess-' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Drafts are scoped to the authenticated account and the editor's session. */
export function chatDraftKey(userId: string, compact: boolean, sessionId?: string, debugAgentId?: string): string {
  if (!userId.trim()) return ''
  return 'corpdock_draft_v2:' + JSON.stringify([userId, compact, sessionId || null, compact ? debugAgentId || null : null])
}
