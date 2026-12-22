import { useRef, useState, type SetStateAction } from 'react'

type Queue = Array<{
  name: string
  status: 'pending' | 'uploading' | 'done' | 'error'
  detail?: string
  fallback?: boolean
  fallbackReason?: string
}>

export function useKnowledgeUploadQueue(kbId: string | null) {
  const [queues, setQueues] = useState(new Map<string, Queue>())
  const inFlight = useRef(new Set<string>())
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
    if (!kbId || inFlight.current.has(kbId)) return false
    inFlight.current.add(kbId)
    return true
  }

  function endUpload() {
    if (kbId) inFlight.current.delete(kbId)
  }

  return { uploadQueue, setUploadQueue, uploadingFile, beginUpload, endUpload }
}
