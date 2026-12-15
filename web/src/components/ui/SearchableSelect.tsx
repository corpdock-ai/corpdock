import { ReactNode, useMemo } from 'react'
import { Select, Tag } from 'antd'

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
 * Ant Design v6 Select wrapper with rich option rendering & instant search.
 */
export default function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = '请选择...',
  emptyText = '未找到匹配项',
  allowClear = false,
  clearLabel = '全部',
  searchable = true,
  disabled = false,
  size = 'md',
  className = '',
  dropdownClassName,
  id,
  ariaLabel,
}: SearchableSelectProps) {
  const antOptions = useMemo(() => {
    const mapped = options.map((o) => ({
      value: o.value,
      label: o.label,
      disabled: o.disabled,
      meta: o,
      searchText: `${o.label} ${o.sublabel || ''} ${o.badge || ''} ${o.keywords || ''} ${o.value}`.toLowerCase(),
    }))
    if (allowClear && clearLabel && !options.some((o) => o.value === '')) {
      return [
        {
          value: '',
          label: clearLabel,
          disabled: false,
          meta: { value: '', label: clearLabel } as SearchableSelectOption,
          searchText: clearLabel.toLowerCase(),
        },
        ...mapped,
      ]
    }
    return mapped
  }, [options, allowClear, clearLabel])

  const selectedValue = value === '' && !antOptions.some((o) => o.value === '') ? undefined : value

  return (
    <Select
      id={id}
      aria-label={ariaLabel}
      value={selectedValue}
      onChange={(v) => onChange(v ?? '')}
      disabled={disabled}
      allowClear={allowClear && value !== ''}
      showSearch={
        searchable
          ? {
              filterOption: (input, option) =>
                String((option as any)?.searchText || '').includes(input.trim().toLowerCase()),
            }
          : false
      }
      placeholder={placeholder}
      notFoundContent={<div className="py-4 text-center text-xs text-[#8F959E]">{emptyText}</div>}
      size={size === 'sm' ? 'small' : 'middle'}
      className={className || 'min-w-[140px]'}
      classNames={dropdownClassName ? { popup: { root: dropdownClassName } } : undefined}
      popupMatchSelectWidth={false}
      options={antOptions}
      optionRender={(oriOption) => {
        const meta = (oriOption.data as any)?.meta as SearchableSelectOption | undefined
        if (!meta) return oriOption.label
        return (
          <div className="flex items-center justify-between gap-2 py-0.5">
            <div className="flex min-w-0 items-center gap-2">
              {meta.icon && <span className="shrink-0">{meta.icon}</span>}
              <div className="min-w-0">
                <div className="truncate text-[13px] text-[#1F2329]">{meta.label}</div>
                {meta.sublabel && (
                  <div className="truncate text-[11px] text-[#8F959E]">{meta.sublabel}</div>
                )}
              </div>
            </div>
            {meta.badge && (
              <Tag className="m-0 shrink-0 text-[11px]" variant="filled">
                {meta.badge}
              </Tag>
            )}
          </div>
        )
      }}
    />
  )
}
