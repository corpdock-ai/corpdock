import { ReactNode, useEffect, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'

export interface ActionMenuItem {
  label: string
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  dividerBefore?: boolean
  onClick: () => void
}

interface ActionMenuProps {
  items: ActionMenuItem[]
  label?: string
  ariaLabel?: string
}

/**
 * Clean overflow action dropdown preventing table rows from jamming 5-6 buttons side-by-side.
 */
export default function ActionMenu({ items, label, ariaLabel = '更多操作' }: ActionMenuProps) {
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

  const visibleItems = items.filter(Boolean)
  if (visibleItems.length === 0) return null

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2 text-[11px] font-medium text-[#4E5969] transition hover:border-[#0D9468] hover:text-[#0B7A56]"
      >
        {label ? <span>{label}</span> : null}
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-1.5 min-w-[148px] overflow-hidden rounded-xl border border-black/[0.08] bg-white p-1 shadow-xl">
          {visibleItems.map((it, idx) => (
            <div key={idx}>
              {it.dividerBefore && idx > 0 && <div className="my-1 border-t border-black/[0.06]" />}
              <button
                type="button"
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false)
                  it.onClick()
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  it.danger
                    ? 'text-rose-600 hover:bg-rose-50'
                    : 'text-[#27272A] hover:bg-[#F4F5F7]'
                }`}
              >
                {it.icon && <span className="shrink-0 opacity-80">{it.icon}</span>}
                <span className="truncate font-medium">{it.label}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
