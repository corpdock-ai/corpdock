import { useEffect, useRef, useState } from 'react'
import { Check, Globe } from 'lucide-react'
import { LOCALE_OPTIONS, useI18n } from '../i18n'

interface Props {
  variant?: 'compact' | 'segmented'
  direction?: 'down' | 'up'
  align?: 'left' | 'right'
  className?: string
}

/**
 * Global trilingual language switcher (简体中文 / English / 日本語).
 * Compact dropdown for top header, sidebar footer & login page; segmented bar for Settings page.
 */
export default function LanguageSwitcher({
  variant = 'compact',
  direction = 'down',
  align = 'right',
  className = '',
}: Props) {
  const { locale, setLocale, t } = useI18n()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [open])

  if (variant === 'segmented') {
    return (
      <div
        data-i18n-ignore="true"
        className={`inline-flex items-center gap-1 rounded-xl border border-black/[0.08] bg-[#F4F5F7] p-1 ${className}`}
      >
        {LOCALE_OPTIONS.map((opt) => {
          const active = opt.code === locale
          return (
            <button
              key={opt.code}
              type="button"
              onClick={() => setLocale(opt.code)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                active
                  ? 'bg-white text-[#0B7A56] shadow-2xs ring-1 ring-black/[0.04]'
                  : 'text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              <span>{opt.nativeLabel}</span>
            </button>
          )
        })}
      </div>
    )
  }

  const activeOpt = LOCALE_OPTIONS.find((o) => o.code === locale) || LOCALE_OPTIONS[0]

  return (
    <div ref={ref} data-i18n-ignore="true" className={`relative inline-block ${className}`}>
      <button
        type="button"
        aria-label={t('lang.switch')}
        aria-expanded={open}
        title={t('lang.switch')}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[#52525B] transition hover:bg-black/[0.04] hover:text-[#18181B]"
      >
        <Globe className="h-3.5 w-3.5" />
        <span>{activeOpt.shortLabel}</span>
      </button>

      {open && (
        <div
          className={`absolute z-[120] w-36 overflow-hidden rounded-xl border border-black/[0.09] bg-white p-1 shadow-xl ${
            direction === 'up' ? 'bottom-9' : 'top-9'
          } ${align === 'left' ? 'left-0' : 'right-0'}`}
        >
          {LOCALE_OPTIONS.map((opt) => {
            const active = opt.code === locale
            return (
              <button
                key={opt.code}
                type="button"
                onClick={() => {
                  setLocale(opt.code)
                  setOpen(false)
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  active ? 'bg-[#EEF7F3] font-semibold text-[#0B7A56]' : 'text-[#27272A] hover:bg-[#F4F5F7]'
                }`}
              >
                <span>{opt.nativeLabel}</span>
                {active && <Check className="h-3.5 w-3.5 text-[#0D9468]" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
