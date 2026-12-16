import { useEffect, useMemo, useState } from 'react'
import { Pagination as AntPagination } from 'antd'
import { paginateItems } from '../../lib/pagination'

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
  const minPageSize = pageSizeOptions.length > 0 ? Math.min(pageSize, ...pageSizeOptions) : pageSize
  if (total === 0 || (page <= 1 && total <= minPageSize)) return null

  return (
    <div
      className={`flex flex-wrap items-center justify-end gap-2 rounded-b-2xl border-t border-black/[0.06] bg-[#FAFAFB] px-5 ${
        compact ? 'py-2' : 'py-3'
      } ${className}`}
    >
      <AntPagination
        size={compact ? 'small' : undefined}
        current={page}
        pageSize={pageSize}
        total={total}
        showSizeChanger={Boolean(onPageSizeChange && total > Math.min(...pageSizeOptions))}
        pageSizeOptions={pageSizeOptions.map(String)}
        showTotal={(t, range) => (
          <span className="text-xs text-[#646A73] tabular-nums">
            第 {range[0]}-{range[1]} {unit} / 共 {t} {unit}
          </span>
        )}
        onChange={(nextPage, nextSize) => {
          if (nextSize !== pageSize && onPageSizeChange) {
            onPageSizeChange(nextSize)
          } else {
            onPageChange(nextPage)
          }
        }}
      />
    </div>
  )
}
