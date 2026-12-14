import { ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'

export interface SearchableSelectOption {
  value: string
  label: string
  sublabel?: string
  badge?: string
  icon?: ReactNode
  keywords?: string
  disabled?: boolean
}

interface SearchableSelectProps {
  value: string
  onChange: (value: string) => void
  options: SearchableSelectOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  allowClear?: boolean
  clearLabel?: string
  searchable?: boolean
  disabled?: boolean
  size?: 'sm' | 'md'
  className?: string
  dropdownClassName?: string
  id?: string
  ariaLabel?: string
}

/**
 * Reusable searchable enterprise combobox replacing raw <select> for dynamic or long lists
 * (models, agents, knowledge bases, members, departments, connectors).
 * Uses React Portal (`document.body`) with fixed viewport positioning + upward auto-flip so
 * modals, drawers, and overflow-clipped cards never truncate options.
 */
export default function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = '请选择...',
  searchPlaceholder = '输入关键词搜索...',
  emptyText = '未找到匹配项',
  allowClear = false,
  clearLabel = '全部',
  searchable = true,
  disabled = false,
  size = 'md',
  className = '',
  dropdownClassName = '',
  id,
  ariaLabel,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [pos, setPos] = useState<{ top: number; left: number; width: number; ready: boolean }>({
    top: 0,
    left: 0,
    width: 240,
    ready: false,
  })
  const rootRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const selected = useMemo(() => options.find((o) => o.value === value) || null, [options, value])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => {
      const hay = `${o.label} ${o.sublabel || ''} ${o.badge || ''} ${o.keywords || ''} ${o.value}`.toLowerCase()
      return hay.includes(q)
    })
  }, [options, query])

  const updatePosition = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const minW = searchable ? 240 : 150
    const width = Math.min(vw - 16, Math.max(rect.width, minW))
    const menuH = menuRef.current ? menuRef.current.offsetHeight : Math.min(310, Math.max(120, filtered.length * 38 + 56))
    const gap = 6

    const spaceBelow = vh - rect.bottom
    const spaceAbove = rect.top
    const openUp = spaceBelow < menuH + gap + 8 && spaceAbove > spaceBelow

    let top = openUp ? rect.top - menuH - gap : rect.bottom + gap
    top = Math.max(8, Math.min(vh - menuH - 8, top))

    let left = rect.left
    if (left + width > vw - 8) {
      left = Math.max(8, rect.right - width)
    }
    setPos({ top, left, width, ready: true })
  }, [searchable, filtered.length])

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
    if (!open) {
      setQuery('')
      setActiveIdx(0)
      return
    }
    setTimeout(() => inputRef.current?.focus(), 20)
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target)) return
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

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  const heightCls = size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-xs'

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border bg-white text-left transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${heightCls} ${
          open ? 'border-[#0D9468] ring-2 ring-[#0D9468]/15' : 'border-black/[0.11] hover:border-black/[0.22]'
        }`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
          {selected?.icon && <span className="shrink-0">{selected.icon}</span>}
          {selected ? (
            <span className="truncate font-medium text-[#18181B]">{selected.label}</span>
          ) : (
            <span className="truncate text-[#8E95A2]">{placeholder}</span>
          )}
          {selected?.badge && (
            <span className="hidden shrink-0 rounded bg-[#F4F5F7] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B] md:inline-flex">
              {selected.badge}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {allowClear && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="清空选择"
              onClick={(e) => {
                e.stopPropagation()
                onChange('')
                setOpen(false)
              }}
              className="rounded p-0.5 text-[#A1A1AA] hover:bg-black/[0.06] hover:text-[#18181B]"
            >
              <X className="h-3 w-3" />
            </span>
          )}
          <ChevronDown className={`h-3.5 w-3.5 text-[#8E95A2] transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className={`z-[120] overflow-hidden rounded-xl border border-black/[0.1] bg-white shadow-[0_16px_40px_-12px_rgba(16,24,40,0.2)] ${dropdownClassName}`}
          >
            {searchable && (
              <div className="flex items-center gap-2 border-b border-[#F0F1F3] bg-[#FAFAFB] px-2.5 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#8E95A2]" />
                <input
                  ref={inputRef}
                  id={id ? `${id}-search` : undefined}
                  name={id ? `${id}-search` : 'select_search'}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setOpen(false)
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1))
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setActiveIdx((i) => Math.max(0, i - 1))
                    } else if (e.key === 'Enter' && filtered[activeIdx] && !filtered[activeIdx].disabled) {
                      e.preventDefault()
                      onChange(filtered[activeIdx].value)
                      setOpen(false)
                    }
                  }}
                  placeholder={searchPlaceholder}
                  className="w-full bg-transparent text-xs text-[#18181B] placeholder-[#A1A1AA] outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="rounded p-0.5 text-[#A1A1AA] hover:text-[#18181B]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}

            <div className="max-h-64 overflow-y-auto p-1">
              {allowClear && !query && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('')
                    setOpen(false)
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                    value === '' ? 'bg-[#EEF7F3] font-medium text-[#0B7A56]' : 'text-[#52525B] hover:bg-[#F4F5F7]'
                  }`}
                >
                  <span>{clearLabel}</span>
                  {value === '' && <Check className="h-3.5 w-3.5 text-[#0D9468]" />}
                </button>
              )}

              {filtered.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#A1A1AA]">{emptyText}</div>
              ) : (
                filtered.map((opt, idx) => {
                  const isSelected = opt.value === value
                  const isHighlighted = idx === activeIdx
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={opt.disabled}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => {
                        if (opt.disabled) return
                        onChange(opt.value)
                        setOpen(false)
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
                        isSelected
                          ? 'bg-[#EEF7F3] text-[#0B7A56]'
                          : isHighlighted
                            ? 'bg-[#F4F5F7] text-[#18181B]'
                            : 'text-[#27272A] hover:bg-[#F4F5F7]'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium">{opt.label}</span>
                            {opt.badge && (
                              <span className="shrink-0 rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          {opt.sublabel && (
                            <div className="mt-0.5 truncate text-[10.5px] text-[#8E95A2]">{opt.sublabel}</div>
                          )}
                        </div>
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[#0D9468]" />}
                    </button>
                  )
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
