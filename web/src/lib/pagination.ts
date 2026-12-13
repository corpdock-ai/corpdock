export interface PaginationSlice<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  startIndex: number
  endIndex: number
}

/**
 * Pure pagination slicing helper with automatic out-of-range page clamping.
 */
export function paginateItems<T>(allItems: T[], rawPage: number, rawPageSize: number): PaginationSlice<T> {
  const safeList = Array.isArray(allItems) ? allItems : []
  const total = safeList.length
  const pageSize = Math.max(1, Math.min(200, Math.floor(rawPageSize || 10)))
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.max(1, Math.min(totalPages, Math.floor(rawPage || 1)))
  const start = (page - 1) * pageSize
  const end = Math.min(total, start + pageSize)
  return {
    items: safeList.slice(start, end),
    total,
    page,
    pageSize,
    totalPages,
    startIndex: total === 0 ? 0 : start + 1,
    endIndex: end,
  }
}

/**
 * Build compact pagination button tokens with ellipsis ('...') for large page counts.
 */
export function buildPageRange(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const pages: Array<number | 'ellipsis'> = [1]
  const left = Math.max(2, currentPage - 1)
  const right = Math.min(totalPages - 1, currentPage + 1)

  if (left > 2) pages.push('ellipsis')
  for (let p = left; p <= right; p++) {
    pages.push(p)
  }
  if (right < totalPages - 1) pages.push('ellipsis')
  pages.push(totalPages)
  return pages
}
