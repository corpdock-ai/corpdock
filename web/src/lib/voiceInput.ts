export interface VoiceRecognitionInstance {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: any) => void) | null
  onerror: ((ev: any) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

export function getSpeechRecognitionCtor(): (new () => VoiceRecognitionInstance) | null {
  if (typeof window === 'undefined') return null
  const w = window as any
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

export function isVoiceDictationSupported(): boolean {
  return getSpeechRecognitionCtor() !== null
}

export function resolveSpeechLang(locale?: string): string {
  if (!locale) return 'zh-CN'
  const low = locale.toLowerCase()
  if (low.startsWith('en')) return 'en-US'
  if (low.startsWith('ja')) return 'ja-JP'
  return 'zh-CN'
}

export function appendDictatedText(existing: string, spoken: string): string {
  const cleanSpoken = spoken.trim()
  if (!cleanSpoken) return existing
  if (!existing.trim()) return cleanSpoken
  const needsSpace = /[A-Za-z0-9]$/.test(existing) && /^[A-Za-z0-9]/.test(cleanSpoken)
  return existing + (needsSpace ? ' ' : '') + cleanSpoken
}
