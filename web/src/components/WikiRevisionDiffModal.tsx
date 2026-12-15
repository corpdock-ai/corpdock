import { useMemo } from 'react'
import { Button, Empty, Modal, Space, Tag } from 'antd'
import { ArrowRight, GitCompare, RotateCcw } from 'lucide-react'
import { WikiRevisionItem } from '../lib/api'
import { computeLineDiff } from '../lib/textDiff'

interface Props {
  open: boolean
  revision: WikiRevisionItem | null
  currentTitle: string
  currentRevision: number
  currentMD: string
  onClose: () => void
  onRestore: (rev: number) => void
}

export default function WikiRevisionDiffModal({
  open,
  revision,
  currentTitle,
  currentRevision,
  currentMD,
  onClose,
  onRestore,
}: Props) {
  const diff = useMemo(() => {
    if (!revision) return { rows: [], added: 0, removed: 0 }
    return computeLineDiff(revision.content_md || '', currentMD || '')
  }, [revision, currentMD])

  return (
    <Modal
      open={open && Boolean(revision)}
      onCancel={onClose}
      destroyOnHidden
      width={920}
      title={
        revision ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#EEF7F3] text-[#0D9468]">
                <GitCompare className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[#1F2329]">
                  <span>历史版本逐行 Diff 对比</span>
                  <Tag variant="filled" className="m-0 font-mono text-[11px]">
                    v{revision.revision}
                  </Tag>
                  <ArrowRight className="h-3.5 w-3.5 text-[#8F959E]" />
                  <Tag color="success" variant="filled" className="m-0 font-mono text-[11px]">
                    当前 v{currentRevision}
                  </Tag>
                </div>
                <div className="mt-0.5 truncate text-[11px] font-normal text-[#646A73]">
                  {currentTitle} · 历史编辑者：{revision.editor}（{revision.edit_source}）·{' '}
                  {new Date(revision.created_at).toLocaleString()}
                </div>
              </div>
            </div>
            <Space size={6}>
              <Tag color="success" variant="filled" className="m-0 font-mono text-[11px]">
                +{diff.added} 行
              </Tag>
              <Tag color="error" variant="filled" className="m-0 font-mono text-[11px]">
                -{diff.removed} 行
              </Tag>
            </Space>
          </div>
        ) : null
      }
      footer={
        revision ? (
          <Space size={8}>
            <Button onClick={onClose}>关闭</Button>
            <Button
              type="primary"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={() => {
                onRestore(revision.revision)
                onClose()
              }}
            >
              确认回滚到 v{revision.revision}
            </Button>
          </Space>
        ) : null
      }
      styles={{ body: { paddingTop: 12 } }}
    >
      {revision && (
        <div className="max-h-[64vh] overflow-auto rounded-lg border border-[#EAECEF] bg-[#F8F9FB] font-mono text-xs">
          {diff.added === 0 && diff.removed === 0 ? (
            <div className="py-14">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={`历史版本 v${revision.revision} 与当前版本 v${currentRevision} 正文内容完全一致。`}
              />
            </div>
          ) : (
            <table className="w-full border-collapse">
              <tbody>
                {diff.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    className={
                      row.kind === 'add'
                        ? 'bg-[#EEF7F3]/80 text-[#0B7A56]'
                        : row.kind === 'del'
                          ? 'bg-rose-50/90 text-rose-800'
                          : 'bg-white text-[#4E5969]'
                    }
                  >
                    <td className="w-11 select-none border-r border-[#EAECEF] px-2 py-0.5 text-right text-[10px] text-[#8F959E]">
                      {row.oldLine ?? ''}
                    </td>
                    <td className="w-11 select-none border-r border-[#EAECEF] px-2 py-0.5 text-right text-[10px] text-[#8F959E]">
                      {row.newLine ?? ''}
                    </td>
                    <td className="w-6 select-none text-center font-bold">
                      {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}
                    </td>
                    <td className="whitespace-pre-wrap break-all px-2 py-0.5 leading-5">{row.text || ' '}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Modal>
  )
}
