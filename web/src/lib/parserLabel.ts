import type { KBParserTrace } from './api'

export interface ParserChannelInfo {
  label: string
  shortLabel: string
  badgeClass: string
  isFallback: boolean
  requestedLabel?: string
  fallbackReason?: string
  tooltip: string
}

function labelSingleEngine(raw?: string | null): string {
  const s = (raw || '').trim().toLowerCase()
  if (!s) return '自动解析'
  if (s === 'mineru_cloud' || s.includes('mineru_cloud')) return 'MinerU Cloud'
  if (s === 'mineru' || s.includes('mineru')) return 'MinerU 自部署'
  if (s === 'paddleocr_vl_cloud' || s.includes('paddleocr_vl_cloud')) return 'PaddleOCR Cloud'
  if (s.includes('paddleocr')) return 'PaddleOCR-VL'
  if (s.includes('opendataloader')) return 'OpenDataLoader'
  if (s.includes('markitdown')) return 'MarkItDown'
  if (s.includes('asr') || s.includes('whisper')) return 'Whisper 语音'
  if (s.startsWith('vlm')) return 'VLM 视觉解析'
  if (s === 'simple-image') return '原图归档'
  if (s === 'simple' || s === 'simple-fallback') return 'Simple 文本'
  if (s.includes('xlsx-excelize') || s.includes('xlsx-markdown')) return 'Excel 多表解析'
  if (s.includes('xmind-outline')) return 'XMind 导图解析'
  if (s.includes('html-markdown')) return 'HTML 清洗解析'
  if (s.includes('csv-table')) return 'CSV 表格解析'
  if (s.includes('epub-reader')) return 'EPUB 电子书解析'
  if (s.includes('mhtml-archive')) return 'MHTML 网页归档'
  if (s.includes('eml-email')) return 'EML 邮件解析'
  if (s.includes('wiki')) return 'Wiki 同步'
  if (s.includes('builtin') || s.includes('docreader') || s === 'anydoc') return 'DocReader 内置'
  if (s.includes('url') || s.includes('web')) return '网页正文抓取'
  if (s.includes('faq') || s.includes('manual') || s.includes('inline')) return '在线录入'
  return (raw || '').replace(/\s*\(Pluggable Parser\)/i, '').trim()
}

export function describeParserChannel(raw?: string | null, trace?: KBParserTrace | null): ParserChannelInfo {
  const rawStr = (raw || '').trim()
  const lower = rawStr.toLowerCase()

  // Detect fallback either from structured trace or legacy/string suffix "(fallback<-xxx)"
  let isFallback = Boolean(trace?.fallback)
  let fallbackFrom = trace?.fallback_from || ''
  let actualRaw = trace?.actual_engine || rawStr

  const fbMatch = rawStr.match(/\(fallback<-([^)]+)\)/i)
  if (fbMatch) {
    isFallback = true
    if (!fallbackFrom) fallbackFrom = fbMatch[1].trim()
    actualRaw = rawStr.replace(/\s*\(fallback<-.+\)/i, '').trim()
  } else if (lower.includes('(fallback)')) {
    isFallback = true
    actualRaw = rawStr.replace(/\s*\(fallback\)/i, '').trim()
  }

  const actualLabel = labelSingleEngine(actualRaw)
  const requestedLabel = fallbackFrom
    ? labelSingleEngine(fallbackFrom)
    : trace?.requested_engine
      ? labelSingleEngine(trace.requested_engine)
      : undefined
  const fallbackReason = trace?.fallback_reason?.trim() || undefined

  const durationText =
    trace?.duration_ms && trace.duration_ms > 0
      ? trace.duration_ms >= 1000
        ? `${(trace.duration_ms / 1000).toFixed(1)}s`
        : `${trace.duration_ms}ms`
      : ''

  if (isFallback) {
    const fromText = requestedLabel || '指定渠道'
    const parts = [
      `原渠道：${fromText}（失败）`,
      `实际回退：${actualLabel}`,
      fallbackReason ? `失败原因：${fallbackReason}` : '',
      durationText ? `耗时：${durationText}` : '',
    ].filter(Boolean)
    return {
      label: `回退→${actualLabel}`,
      shortLabel: `回退→${actualLabel}`,
      badgeClass: 'border border-amber-300 bg-amber-50 text-amber-800',
      isFallback: true,
      requestedLabel: fromText,
      fallbackReason,
      tooltip: parts.join('\n'),
    }
  }

  let badgeClass = 'border border-black/[0.08] bg-[#F5F6F8] text-[#4E5969]'
  if (actualLabel === 'MinerU Cloud') {
    badgeClass = 'border border-purple-200 bg-purple-50 text-purple-700'
  } else if (actualLabel === 'MinerU 自部署') {
    badgeClass = 'border border-violet-200 bg-violet-50 text-violet-700'
  } else if (actualLabel === 'PaddleOCR Cloud') {
    badgeClass = 'border border-pink-200 bg-pink-50 text-pink-700'
  } else if (actualLabel === 'PaddleOCR-VL') {
    badgeClass = 'border border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700'
  } else if (actualLabel === 'OpenDataLoader') {
    badgeClass = 'border border-indigo-200 bg-indigo-50 text-indigo-700'
  } else if (actualLabel === 'MarkItDown') {
    badgeClass = 'border border-sky-200 bg-sky-50 text-sky-700'
  } else if (actualLabel === 'VLM 视觉解析') {
    badgeClass = 'border border-emerald-200 bg-emerald-50 text-emerald-700'
  } else if (actualLabel === 'Excel 多表解析') {
    badgeClass = 'border border-teal-200 bg-teal-50 text-teal-700'
  } else if (actualLabel === 'XMind 导图解析') {
    badgeClass = 'border border-amber-200 bg-amber-50 text-amber-700'
  } else if (actualLabel === 'HTML 清洗解析') {
    badgeClass = 'border border-cyan-200 bg-cyan-50 text-cyan-700'
  }

  const tipParts = [
    `实际渠道：${actualLabel}`,
    trace?.model_version ? `模型：${trace.model_version}` : '',
    trace?.batch_id ? `Batch：${trace.batch_id}` : '',
    durationText ? `耗时：${durationText}` : '',
    rawStr ? `原始标识：${rawStr}` : '',
  ].filter(Boolean)

  return {
    label: actualLabel,
    shortLabel: actualLabel,
    badgeClass,
    isFallback: false,
    requestedLabel,
    tooltip: tipParts.join(' · '),
  }
}

export function humanizeParserLabel(raw?: string | null, trace?: KBParserTrace | null): string {
  return describeParserChannel(raw, trace).label
}

export function pickExpectedEngineLabel(
  filename: string,
  rules?: Array<{ extensions?: string[]; engine?: string }> | null,
): string {
  const ext = (filename.split('.').pop() || '').toLowerCase()
  if (rules && ext) {
    for (const r of rules) {
      if ((r.extensions || []).some((e) => e.replace(/^\./, '').toLowerCase() === ext) && r.engine) {
        return labelSingleEngine(r.engine)
      }
    }
  }
  return 'DocReader 内置'
}

export function humanizeRerankMode(mode?: string | null): string {
  switch ((mode || 'auto').toLowerCase()) {
    case 'off':
    case 'none':
      return '关闭精排'
    case 'api':
      return '外部精排'
    case 'llm':
      return '模型精排'
    case 'lexical':
    case 'local':
      return '本地精排'
    default:
      return '智能精排'
  }
}
