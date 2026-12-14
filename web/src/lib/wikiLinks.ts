// Converts [[Page Title]] or [[Page Title|Label]] into standard markdown links with wiki:// scheme,
// while leaving fenced code blocks (``` / ~~~) and inline code spans (`...`) untouched.
export function preprocessWikiLinks(md: string): string {
  if (!md || !md.includes('[[')) return md

  // Split by fenced code blocks first, preserving delimiters.
  const fencedRegex = /(^|\n)([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\3[ \t]*(?=\n|$)|$)/g
  let out = ''
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = fencedRegex.exec(md)) !== null) {
    if (match.index > lastIndex) {
      out += replaceOutsideInlineCode(md.slice(lastIndex, match.index))
    }
    out += match[0]
    lastIndex = fencedRegex.lastIndex
  }
  if (lastIndex < md.length) {
    out += replaceOutsideInlineCode(md.slice(lastIndex))
  }
  return out
}

function replaceOutsideInlineCode(segment: string): string {
  if (!segment.includes('[[')) return segment
  // Match inline code spans (`...` or ``...``) so their contents are kept verbatim.
  const inlineCodeRegex = /(`+)([\s\S]*?)\1/g
  let out = ''
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = inlineCodeRegex.exec(segment)) !== null) {
    if (match.index > lastIndex) {
      out += replaceWikiTokens(segment.slice(lastIndex, match.index))
    }
    out += match[0]
    lastIndex = inlineCodeRegex.lastIndex
  }
  if (lastIndex < segment.length) {
    out += replaceWikiTokens(segment.slice(lastIndex))
  }
  return out
}

function replaceWikiTokens(text: string): string {
  return text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, target, alias) => {
    const cleanTarget = String(target).trim()
    if (!cleanTarget) return _m
    const label = String(alias || target).trim()
    return `[${label}](wiki://${encodeURIComponent(cleanTarget)})`
  })
}
