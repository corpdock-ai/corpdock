export interface CronPreviewResult {
  valid: boolean
  error?: string
  summary: string
  nextRuns: string[]
}

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function parseField(raw: string, min: number, max: number): Set<number> | null {
  const s = raw.trim()
  if (!s) return null
  const out = new Set<number>()
  for (const part of s.split(',')) {
    const seg = part.trim()
    if (!seg) return null
    const stepParts = seg.split('/')
    if (stepParts.length > 2) return null
    const step = stepParts.length === 2 ? Number(stepParts[1]) : 1
    if (!Number.isInteger(step) || step <= 0) return null

    const rangeStr = stepParts[0]
    let lo = min
    let hi = max
    if (rangeStr !== '*') {
      if (rangeStr.includes('-')) {
        const bounds = rangeStr.split('-')
        if (bounds.length !== 2 || !bounds[0] || !bounds[1]) return null
        const [a, b] = bounds.map(Number)
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) return null
        lo = a
        hi = b
      } else {
        const v = Number(rangeStr)
        if (!Number.isInteger(v) || v < min || v > max) return null
        lo = v
        hi = stepParts.length === 2 ? max : v
      }
    }
    for (let v = lo; v <= hi; v += step) {
      out.add(v === 7 && max === 7 ? 0 : v)
    }
  }
  return out.size > 0 ? out : null
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function describeCronCN(expr: string): string {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return '自定义 5 段 Cron 表达式'
  const [min, hour, dom, mon, dow] = parts
  if (min.startsWith('*/') && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `每隔 ${min.slice(2)} 分钟执行一次`
  }
  if (hour === '*' && dom === '*' && mon === '*' && dow === '*' && /^\d+$/.test(min)) {
    return `每小时第 ${pad2(Number(min))} 分执行`
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && /^\d+$/.test(dom) && mon === '*' && dow === '*') {
    const hhmm = `${pad2(Number(hour))}:${pad2(Number(min))}`
    return `每月 ${Number(dom)} 日 ${hhmm} 执行`
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*') {
    const hhmm = `${pad2(Number(hour))}:${pad2(Number(min))}`
    if (dow === '*') return `每天 ${hhmm} 执行`
    if (dow === '1-5') return `每周一至周五 ${hhmm} 执行`
    if (dow === '0,6' || dow === '6,0') return `每周末 ${hhmm} 执行`
    if (/^[0-7]$/.test(dow)) {
      const idx = Number(dow) % 7
      return `每${WEEKDAY_CN[idx]} ${hhmm} 执行`
    }
  }
  return `按 Cron「${parts.join(' ')}」周期调度`
}

export function parseCronPreview(expr: string, count = 5, fromDate = new Date()): CronPreviewResult {
  const trimmed = (expr || '').trim()
  const parts = trimmed.split(/\s+/)
  if (parts.length !== 5) {
    return {
      valid: false,
      error: '标准 Cron 必须为 5 段（分 时 日 月 周），例如 0 9 * * 1-5',
      summary: '表达式格式错误',
      nextRuns: [],
    }
  }
  const mins = parseField(parts[0], 0, 59)
  const hours = parseField(parts[1], 0, 23)
  const doms = parseField(parts[2], 1, 31)
  const mons = parseField(parts[3], 1, 12)
  const dows = parseField(parts[4], 0, 7)
  if (!mins || !hours || !doms || !mons || !dows) {
    return {
      valid: false,
      error: '存在非法数字或越界范围（分 0-59 · 时 0-23 · 日 1-31 · 月 1-12 · 周 0-6）',
      summary: '表达式校验未通过',
      nextRuns: [],
    }
  }

  const nextRuns: string[] = []
  const cursor = new Date(fromDate.getTime())
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)

  // Search up to 366 days ahead with smart skips (months -> days -> hours -> minutes)
  const limitMs = cursor.getTime() + 366 * 24 * 60 * 60 * 1000
  let safety = 0
  while (nextRuns.length < count && cursor.getTime() <= limitMs && safety < 200000) {
    safety++
    if (!mons.has(cursor.getMonth() + 1)) {
      cursor.setMonth(cursor.getMonth() + 1, 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }
    if (!doms.has(cursor.getDate()) || !dows.has(cursor.getDay())) {
      cursor.setDate(cursor.getDate() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }
    if (!hours.has(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
      continue
    }
    if (!mins.has(cursor.getMinutes())) {
      cursor.setMinutes(cursor.getMinutes() + 1, 0, 0)
      continue
    }
    const label = `${cursor.getFullYear()}-${pad2(cursor.getMonth() + 1)}-${pad2(cursor.getDate())} ${pad2(cursor.getHours())}:${pad2(cursor.getMinutes())} (${WEEKDAY_CN[cursor.getDay()]})`
    nextRuns.push(label)
    cursor.setMinutes(cursor.getMinutes() + 1, 0, 0)
  }

  return {
    valid: true,
    summary: describeCronCN(trimmed),
    nextRuns,
  }
}
