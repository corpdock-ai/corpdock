export interface ArtifactBreakdownInput {
  filename: string
  size_bytes: number
}

export interface ArtifactStorageBreakdown {
  totalCount: number
  totalBytes: number
  officeCount: number
  officeBytes: number
  visualCount: number
  visualBytes: number
  codeCount: number
  codeBytes: number
}

export function classifyArtifactBucket(filename: string): 'office' | 'visual' | 'code' {
  const ext = (filename || '').toLowerCase().split('.').pop() || ''
  if (['xlsx', 'xls', 'csv', 'docx', 'doc', 'pdf', 'pptx', 'ppt'].includes(ext)) return 'office'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'html', 'htm'].includes(ext)) return 'visual'
  return 'code'
}

export function summarizeArtifactStorage(items: ArtifactBreakdownInput[]): ArtifactStorageBreakdown {
  const res: ArtifactStorageBreakdown = {
    totalCount: 0,
    totalBytes: 0,
    officeCount: 0,
    officeBytes: 0,
    visualCount: 0,
    visualBytes: 0,
    codeCount: 0,
    codeBytes: 0,
  }
  for (const it of items || []) {
    const sz = Math.max(0, Number(it.size_bytes || 0))
    res.totalCount++
    res.totalBytes += sz
    const b = classifyArtifactBucket(it.filename)
    if (b === 'office') {
      res.officeCount++
      res.officeBytes += sz
    } else if (b === 'visual') {
      res.visualCount++
      res.visualBytes += sz
    } else {
      res.codeCount++
      res.codeBytes += sz
    }
  }
  return res
}
