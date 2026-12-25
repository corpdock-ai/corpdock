import type { KnowledgeUploadFile } from './knowledgeUpload'
import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode, type SetStateAction } from 'react'

type Queue = Array<{
  // Stable within the batch even when an earlier document is deleted.
  slot: number
  name: string
  documentId?: string
  status: 'pending' | 'uploading' | 'done' | 'error'
  retry?: KnowledgeUploadFile
  unconfirmed?: boolean
  detail?: string
  fallback?: boolean
  fallbackReason?: string
}>

function useUploadState() {
  const [queues, setQueues] = useState(new Map<string, Queue>())
  const inFlight = useRef(new Map<string, AbortController>())
  useEffect(() => {
    const transfers = inFlight.current
    const warn = (event: BeforeUnloadEvent) => {
      if (!transfers.size) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      for (const request of transfers.values()) request.abort()
      transfers.clear()
    }
  }, [])
  return { queues, setQueues, inFlight }
}

const UploadContext = createContext<ReturnType<typeof useUploadState> | null>(null)

// Keep transfers alive across navigation, only for the current signed-in workspace.
export function KnowledgeUploadProvider({ children }: { children: ReactNode }) {
  return createElement(UploadContext.Provider, { value: useUploadState() }, children)
}

export function useKnowledgeUploadQueue(kbId: string | null) {
  const state = useContext(UploadContext)
  if (!state) throw new Error('KnowledgeUploadProvider is missing')
  const { queues, setQueues, inFlight } = state
  const uploadQueue = (kbId && queues.get(kbId)) || []
  const uploadingFile = uploadQueue.some(item => item.status === 'pending' || item.status === 'uploading')

  // Async callbacks keep the ID from the render that started the batch.
  function setUploadQueue(update: SetStateAction<Queue>) {
    if (!kbId) return
    setQueues(previous => {
      const next = new Map(previous)
      const items = typeof update === 'function' ? update(previous.get(kbId) || []) : update
      if (items.length) next.set(kbId, items)
      else next.delete(kbId)
      return next
    })
  }

  function beginUpload() {
    if (!kbId || inFlight.current.has(kbId)) return
    const controller = new AbortController()
    inFlight.current.set(kbId, controller)
    return controller.signal
  }

  function endUpload() {
    if (kbId) inFlight.current.delete(kbId)
  }

  return { uploadQueue, setUploadQueue, uploadingFile, beginUpload, endUpload }
}
