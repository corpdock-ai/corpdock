import { useMemo } from 'react'
import { ArrowRight, GitCompare, RotateCcw, X } from 'lucide-react'
import { WikiRevisionItem } from '../lib/api'

interface DiffRow {
  kind: 'same' | 'add' | 'del'
  oldLine?: number
  newLine?: number
  text: string
}

// Lightweight LCS line-level diff algorithm (no heavy external library)
function computeLineDiff(oldStr: string, newStr: string): { rows: DiffRow[]; added: number; removed: number } {
  const a = (oldStr || '').split('\n')
  const b = (newStr || '').split('\n')
  const m = a.length
  const n = b.length

  // Guard very large pages by capping DP matrix cleanly
  if (m * n > 250000) {
    const rows: DiffRow[] = []
    let added = 0
    let removed = 0
    const maxLen = Math.max(m, n)
    for (let i = 0; i < maxLen; i++) {
      if (i < m && i < n && a[i] === b[i]) {
        rows.push({ kind: 'same', oldLine: i + 1, newLine: i + 1, text: a[i] })
      } else {
        if (i < m) {
          rows.push({ kind: 'del', oldLine: i + 1, text: a[i] })
          removed++
        }
        if (i < n) {
          rows.push({ kind: 'add', newLine: i + 1, text: b[i] })
          added++
        }
      }
    }
    return { rows, added, removed }
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
      }
    }
  }

  const rows: DiffRow[] = []
  let i = 0
  let j = 0
  let added = 0
  let removed = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'same', oldLine: i + 1, newLine: j + 1, text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ kind: 'del', oldLine: i + 1, text: a[i] })
      removed++
      i++
    } else {
      rows.push({ kind: 'add', newLine: j + 1, text: b[j] })
      added++
      j++
    }
  }
  while (i < m) {
    rows.push({ kind: 'del', oldLine: i + 1, text: a[i] })
    removed++
    i++
  }
  while (j < n) {
    rows.push({ kind: 'add', newLine: j + 1, text: b[j] })
    added++
    j++
  }
  return { rows, added, removed }
}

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
    // Show what changed from historical revision -> current version
    return computeLineDiff(revision.content_md || '', currentMD || '')
  }, [revision, currentMD])

  if (!open || !revision) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAECEF] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E6F4EE] text-[#065F46]">
              <GitCompare className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1D2129]">
                <span>历史版本逐行 Diff 对比</span>
                <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 font-mono text-[11px] text-[#4E5969]">
                  v{revision.revision}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#86909C]" />
                <span className="rounded bg-[#E6F4EE] px-1.5 py-0.5 font-mono text-[11px] text-[#065F46]">
                  当前 v{currentRevision}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-[#86909C]">
                {currentTitle} · 历史编辑者：{revision.editor}（{revision.edit_source}）·{' '}
                {new Date(revision.created_at).toLocaleString()}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="rounded-full bg-[#E6F4EE] px-2 py-0.5 font-mono text-[11px] font-medium text-[#065F46]">
              +{diff.added} 行
            </span>
            <span className="rounded-full bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-700">
              -{diff.removed} 行
            </span>
            <button
              type="button"
              onClick={() => {
                onRestore(revision.revision)
                onClose()
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#047857] px-3 text-xs font-medium text-white hover:bg-[#065F46]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              确认回滚到 v{revision.revision}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#86909C] hover:bg-[#F2F3F5] hover:text-[#1D2129]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Unified Line Diff Body */}
        <div className="flex-1 overflow-auto bg-[#FAFAFB] font-mono text-xs">
          {diff.added === 0 && diff.removed === 0 ? (
            <div className="py-16 text-center text-xs text-[#86909C]">
              历史版本 v{revision.revision} 与当前版本 v{currentRevision} 正文内容完全一致。
            </div>
          ) : (
            <table className="w-full border-collapse">
              <tbody>
                {diff.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    className={
                      row.kind === 'add'
                        ? 'bg-[#E6F4EE]/75 text-[#065F46]'
                        : row.kind === 'del'
                          ? 'bg-rose-50/90 text-rose-800'
                          : 'bg-white text-[#4E5969]'
                    }
                  >
                    <td className="w-11 select-none border-r border-[#EAECEF] px-2 py-0.5 text-right text-[10px] text-[#86909C]">
                      {row.oldLine ?? ''}
                    </td>
                    <td className="w-11 select-none border-r border-[#EAECEF] px-2 py-0.5 text-right text-[10px] text-[#86909C]">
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
      </div>
    </div>
  )
}
