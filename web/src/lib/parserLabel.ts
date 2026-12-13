export function humanizeParserLabel(raw?: string | null): string {
  const s = (raw || '').trim().toLowerCase()
  if (!s) return '自动解析'
  if (s.includes('mineru')) return 'MinerU 版面解析'
  if (s.includes('paddleocr')) return 'OCR 视觉解析'
  if (s.includes('docreader') || s === 'builtin' || s === 'anydoc') return '深度文档解析'
  if (s.includes('markitdown')) return '通用文档解析'
  if (s.includes('url') || s.includes('web')) return '网页正文抓取'
  if (s.includes('faq') || s.includes('manual') || s.includes('inline')) return '在线录入'
  return raw!.replace(/\s*\(Pluggable Parser\)/i, '').trim()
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
