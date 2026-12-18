import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Modal, Popconfirm, Spin, Tag } from 'antd'
import { RotateCcw } from 'lucide-react'
import { ApiError, KBChunkItem, apiJSON } from '../lib/api'
import { computeLineDiff } from '../lib/textDiff'
import { useI18n } from '../i18n/I18nProvider'
import { Pagination } from './ui'

interface ChunkRevision {
  id: string
  version_num: number
  content: string
  enabled: boolean
  edited_by: string
  edited_by_name: string
  created_at: string
}

interface ChunkHistory {
  items: ChunkRevision[]
  total: number
  content: string
  enabled: boolean
}

interface Props {
  chunk: KBChunkItem
  onClose: () => void
  onChanged: () => void
}

const pageSize = 10

export default function KBChunkHistoryModal({ chunk, onClose, onChanged }: Props) {
  const { t, locale } = useI18n()
  const [page, setPage] = useState(1)
  const [generation, setGeneration] = useState(0)
  const [history, setHistory] = useState<ChunkHistory | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState('')
  const baseURL = `/api/v1/knowledge-bases/${encodeURIComponent(chunk.kb_id)}/chunks/${encodeURIComponent(chunk.id)}/revisions`

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setHistory(null)
    setSelectedId('')
    apiJSON<ChunkHistory>(`${baseURL}?limit=${pageSize}&offset=${(page - 1) * pageSize}`, {
      signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted) setHistory(result)
    }).catch(() => {
      if (!controller.signal.aborted) setError('load')
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [baseURL, page, generation])

  const selected = history?.items.find((item) => item.id === selectedId) || history?.items[0]
  const diff = selected && history ? computeLineDiff(selected.content, history.content) : null
  const stateLabel = (enabled: boolean) => t(enabled ? 'chunkHistory.enabled' : 'chunkHistory.disabled')

  async function rollback() {
    if (!selected || !history) return
    setRestoring(true)
    setError('')
    try {
      await apiJSON(`${baseURL}/${encodeURIComponent(selected.id)}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ expected_content: history.content, expected_enabled: history.enabled }),
      })
      setPage(1)
      setGeneration((value) => value + 1)
      onChanged()
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'chunk_conflict' ? 'conflict' :
        err instanceof ApiError && err.code === 'chunk_embedding_failed' ? 'embedding' : 'rollback')
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Modal
      open
      width={900}
      title={`${t('chunkHistory.title')} · #${chunk.chunk_index}`}
      footer={null}
      onCancel={onClose}
      closable={!restoring}
      maskClosable={!restoring}
      keyboard={!restoring}
    >
      {error && (
        <Alert className="mb-3" type="error" showIcon message={t(
          error === 'conflict' ? 'chunkHistory.conflict' : error === 'embedding' ? 'chunkHistory.embeddingFailed' :
          error === 'load' ? 'chunkHistory.loadFailed' : 'chunkHistory.rollbackFailed',
        )} action={
          <Button size="small" onClick={() => { setError(''); setGeneration((value) => value + 1) }}>
            {t('common.refresh')}
          </Button>
        } />
      )}
      {loading ? <div className="flex h-48 items-center justify-center"><Spin /></div> :
        !history || !selected || !diff ? <Empty description={t('chunkHistory.empty')} /> : (
          <div className="flex min-h-[320px] max-h-[65vh] gap-4">
            <div className="flex w-64 shrink-0 flex-col border-r border-black/[0.08] pr-4">
              <div className="mb-2 text-xs font-medium text-[#52525B]">{t('chunkHistory.timeline')}</div>
              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                {history.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={restoring}
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full rounded-lg px-3 py-2 text-left text-xs ${item.id === selected.id ? 'bg-[#EEF7F3]' : 'hover:bg-[#F7F8FA]'}`}
                  >
                    <div className="flex items-center justify-between font-medium">
                      <span>v{item.version_num}</span>
                      <span className="font-normal text-[#8E95A2]">{new Date(item.created_at).toLocaleString(locale)}</span>
                    </div>
                    <div data-i18n-ignore="true" className="mt-1 truncate text-[#52525B]">{item.edited_by_name || item.edited_by}</div>
                  </button>
                ))}
              </div>
              <Pagination compact total={history.total} page={page} pageSize={pageSize} onPageChange={setPage} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-[#52525B]">{t('chunkHistory.comparison', { version: selected.version_num })}</div>
                <Popconfirm
                  title={t('chunkHistory.confirm')}
                  description={t('chunkHistory.confirmDescription')}
                  onConfirm={rollback}
                  okText={t('chunkHistory.restore')}
                  cancelText={t('common.cancel')}
                >
                  <Button type="primary" size="small" icon={<RotateCcw size={13} />} loading={restoring}
                    disabled={selected.content === history.content && selected.enabled === history.enabled}>
                    {t('chunkHistory.restore')}
                  </Button>
                </Popconfirm>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Tag color="success">+{diff.added}</Tag><Tag color="error">−{diff.removed}</Tag>
                <span className="text-[#52525B]">{t('chunkHistory.status')}: {stateLabel(selected.enabled)} → {stateLabel(history.enabled)}</span>
              </div>
              <div data-i18n-ignore="true" className="min-h-0 flex-1 overflow-auto rounded-lg border border-black/[0.08] font-mono text-xs leading-relaxed">
                {diff.rows.map((row, index) => (
                  <div key={index} className={`flex gap-2 px-3 py-1 ${row.kind === 'add' ? 'bg-emerald-50 text-emerald-900' : row.kind === 'del' ? 'bg-rose-50 text-rose-900' : 'text-[#52525B]'}`}>
                    <span className="w-7 shrink-0 text-right text-[#8E95A2]">{row.oldLine ?? ''}</span>
                    <span className="w-7 shrink-0 text-right text-[#8E95A2]">{row.newLine ?? ''}</span>
                    <span className="w-3 shrink-0">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{row.text || ' '}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
    </Modal>
  )
}
