import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
 * Clean overflow action dropdown rendered via React Portal (`document.body`) with fixed viewport
 * positioning + automatic upward flip so table/card `overflow-hidden` or `overflow-x-auto`
 * containers can NEVER clip menu items.
 */
export default function ActionMenu({ items, label, ariaLabel = '更多操作' }: ActionMenuProps) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  })
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const visibleItems = items.filter(Boolean)

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const menuEl = menuRef.current
    const menuW = menuEl ? menuEl.offsetWidth : 164
    const menuH = menuEl ? menuEl.offsetHeight : Math.min(340, visibleItems.length * 36 + 14)
    const vw = window.innerWidth
    const vh = window.innerHeight
    const gap = 6

    const spaceBelow = vh - rect.bottom
    const spaceAbove = rect.top
    const openUp = spaceBelow < menuH + gap + 8 && spaceAbove > spaceBelow

    let top = openUp ? rect.top - menuH - gap : rect.bottom + gap
    top = Math.max(8, Math.min(vh - menuH - 8, top))

    let left = rect.right - menuW
    left = Math.max(8, Math.min(vw - menuW - 8, left))

    setPos({ top, left, ready: true })
  }, [visibleItems.length])

  useLayoutEffect(() => {
    if (!open) {
      setPos((p) => (p.ready ? { ...p, ready: false } : p))
      return
    }
    updatePosition()
    const raf = requestAnimationFrame(updatePosition)
    return () => cancelAnimationFrame(raf)
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current && menuRef.current.contains(e.target as Node)) {
        return
      }
      updatePosition()
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('scroll', onScrollOrResize, true)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, true)
    }
  }, [open, updatePosition])

  if (visibleItems.length === 0) return null

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2 text-[11px] font-medium text-[#4E5969] transition hover:border-[#0D9468] hover:text-[#0B7A56]"
      >
        {label ? <span>{label}</span> : null}
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className="z-[120] max-h-[min(360px,calc(100vh-16px))] min-w-[156px] overflow-y-auto rounded-xl border border-black/[0.08] bg-white p-1 shadow-[0_16px_40px_-12px_rgba(16,24,40,0.2)]"
          >
            {visibleItems.map((it, idx) => (
              <div key={idx}>
                {it.dividerBefore && idx > 0 && <div className="my-1 border-t border-black/[0.06]" />}
                <button
                  type="button"
                  role="menuitem"
                  disabled={it.disabled}
                  onClick={() => {
                    setOpen(false)
                    it.onClick()
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 ${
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
          </div>,
          document.body,
        )}
    </div>
  )
}
