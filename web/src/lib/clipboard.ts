/**
 * Reliable cross-origin / HTTP-LAN clipboard copy helper.
 * Uses navigator.clipboard.writeText on HTTPS/localhost and falls back cleanly
 * to a temporary textarea + document.execCommand('copy') on corporate HTTP LANs.
 */
export async function copyTextReliable(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to execCommand fallback (e.g. non-HTTPS corporate LAN origin)
  }
  try {
    if (typeof document === 'undefined' || !document.body) return false
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    ta.style.left = '-9999px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}
