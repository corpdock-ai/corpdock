export interface ParsedTableSheet {
  name: string
  rows: string[][]
  total_rows: number
  truncated: boolean
}

/**
 * Parses CSV or TSV text (RFC-4180 compliant, supports UTF-8 BOM, quoted commas & escaped quotes)
 * into a bounded table sheet suitable for instant browser spreadsheet preview.
 */
export function parseDelimitedTable(
  raw: string,
  filename: string,
  maxRows = 200,
): ParsedTableSheet {
  const text = (raw || '').replace(/^\uFEFF/, '')
  const ext = (filename.split('.').pop() || '').toLowerCase()
  const delimiter = ext === 'tsv' ? '\t' : ','

  const allRows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell.trim())
      if (row.some((c) => c.length > 0)) {
        allRows.push(row)
      }
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim())
    if (row.some((c) => c.length > 0)) {
      allRows.push(row)
    }
  }

  const truncated = allRows.length > maxRows
  return {
    name: ext === 'tsv' ? 'TSV 数据表' : 'CSV 数据表',
    rows: truncated ? allRows.slice(0, maxRows) : allRows,
    total_rows: allRows.length,
    truncated,
  }
}

export function buildArtifactAnalysisPrompt(filename: string): string {
  const ext = (filename.split('.').pop() || '').toLowerCase()
  if (['csv', 'tsv', 'xlsx', 'xls'].includes(ext)) {
    return `请基于文件「${filename}」做一份管理层数据分析：汇总核心指标与排名、找出异常波动项，并用 Python 沙盒生成一张清晰的对比柱状图。`
  }
  if (['png', 'jpg', 'jpeg', 'webp', 'svg'].includes(ext)) {
    return `请解读图表/图片「${filename}」中的核心业务数据与趋势变化，提炼 3 条可直接汇报给管理层的结论与改进建议。`
  }
  return `请帮我梳理文件「${filename}」的核心要点、关键风险点以及需要跟进的行动清单。`
}
