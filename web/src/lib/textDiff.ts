export interface DiffRow {
  kind: 'same' | 'add' | 'del'
  oldLine?: number
  newLine?: number
  text: string
}

export interface LineDiffResult {
  rows: DiffRow[]
  added: number
  removed: number
}

// Lightweight zero-dependency LCS line-level diff algorithm shared by Wiki revisions and Agent version manifests.
export function computeLineDiff(oldStr: string, newStr: string): LineDiffResult {
  const a = (oldStr || '').split('\n')
  const b = (newStr || '').split('\n')
  const m = a.length
  const n = b.length

  // Guard very large inputs by capping DP matrix size cleanly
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
