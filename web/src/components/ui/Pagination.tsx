import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { buildPageRange, paginateItems } from '../../lib/pagination'

export function usePagination<T>(items: T[], defaultPageSize = 10) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(defaultPageSize)

  const slice = useMemo(() => paginateItems(items, page, pageSize), [items, page, pageSize])

  useEffect(() => {
    if (page !== slice.page) {
      setPage(slice.page)
    }
  }, [page, slice.page])

  return {
    ...slice,
    setPage,
    setPageSize: (next: number) => {
      setPageSize(next)
      setPage(1)
    },
  }
}

interface PaginationProps {
  total: number
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (size: number) => void
  pageSizeOptions?: number[]
  compact?: boolean
  unit?: string
  className?: string
}

export default function Pagination({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
  compact = false,
  unit = '条',
  className = '',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  if (total === 0) return null

  const start = (page - 1) * pageSize + 1
  const end = Math.min(total, page * pageSize)
  const tokens = buildPageRange(page, totalPages)

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-t border-[#F0F1F3] bg-[#FAFAFB]/70 px-4 ${
        compact ? 'py-2 text-[11px]' : 'py-2.5 text-xs'
      } text-[#64748B] ${className}`}
    >
      <div className="flex items-center gap-2.5">
        <span>
          显示 <strong className="font-medium text-[#18181B]">{start}-{end}</strong> / 共{' '}
          <strong className="font-medium text-[#18181B]">{total}</strong> {unit}
        </span>
        {onPageSizeChange && total > Math.min(...pageSizeOptions) && (
          <div className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white px-2 py-0.5 text-[11px]">
            <span className="text-[#8E95A2]">每页</span>
            <select
              aria-label="每页显示条数"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="cursor-pointer bg-transparent font-medium text-[#18181B] outline-none"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} 条
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="上一页"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-black/[0.08] bg-white text-[#52525B] transition hover:border-[#0D9468] hover:text-[#0B7A56] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          {tokens.map((tk, idx) =>
            tk === 'ellipsis' ? (
              <span key={`e-${idx}`} className="px-1.5 text-[#A1A1AA]">
                ···
              </span>
            ) : (
              <button
                key={tk}
                type="button"
                onClick={() => onPageChange(tk)}
                className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-lg px-2 font-mono text-[11.5px] font-medium transition ${
                  tk === page
                    ? 'bg-[#0D9468] text-white shadow-2xs'
                    : 'border border-transparent text-[#52525B] hover:border-black/[0.08] hover:bg-white hover:text-[#18181B]'
                }`}
              >
                {tk}
              </button>
            ),
          )}

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="下一页"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-black/[0.08] bg-white text-[#52525B] transition hover:border-[#0D9468] hover:text-[#0B7A56] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
