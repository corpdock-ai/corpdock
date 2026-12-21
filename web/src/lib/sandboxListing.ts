export interface SandboxFile {
  path: string
  name: string
  group: string
  size_bytes: number
  modified_at: string
}

export interface SandboxListingResponse {
  files?: SandboxFile[]
  total_count?: number
  total_bytes?: number
}

export interface SandboxListing {
  sessionId: string
  requestId: number
  files: SandboxFile[]
  totalCount: number
  totalBytes: number
  loading: boolean
}

export function emptySandboxListing(): SandboxListing {
  return { sessionId: '', requestId: 0, files: [], totalCount: 0, totalBytes: 0, loading: false }
}

export function beginSandboxListing(previous: SandboxListing, sessionId: string, requestId: number): SandboxListing {
  const current = previous.sessionId === sessionId ? previous : emptySandboxListing()
  return { ...current, sessionId, requestId, loading: true }
}

export function completeSandboxListing(
  current: SandboxListing,
  sessionId: string,
  requestId: number,
  response?: SandboxListingResponse,
): SandboxListing {
  if (current.sessionId !== sessionId || current.requestId !== requestId) return current
  const files = response?.files || []
  return {
    sessionId,
    requestId,
    files,
    totalCount: Math.max(files.length, response?.total_count || 0),
    totalBytes: response?.total_bytes || 0,
    loading: false,
  }
}

export function clearSandboxListing(current: SandboxListing, sessionId: string): SandboxListing {
  return current.sessionId === sessionId ? emptySandboxListing() : current
}

export function visibleSandboxListing(current: SandboxListing, sessionId: string): SandboxListing {
  return current.sessionId === sessionId ? current : emptySandboxListing()
}
