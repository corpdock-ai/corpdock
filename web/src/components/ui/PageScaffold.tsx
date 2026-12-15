import { ReactNode } from 'react'
import { Card } from 'antd'

interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  extra?: ReactNode
  breadcrumb?: ReactNode
  className?: string
}

/**
 * MaxKB × WeKnora unified page header: clean 1-row title + subtitle on left, restrained actions on right.
 */
export function PageHeader({ title, subtitle, extra, breadcrumb, className = '' }: PageHeaderProps) {
  return (
    <div className={`mb-4 flex flex-wrap items-start justify-between gap-3 md:flex-nowrap ${className}`}>
      <div className="min-w-0 flex-1">
        {breadcrumb && <div className="mb-1 text-xs text-[#646A73]">{breadcrumb}</div>}
        <h1 className="m-0 text-[18px] font-semibold leading-snug tracking-[-0.01em] text-[#1F2329]">
          {title}
        </h1>
        {subtitle && <p className="mt-0.5 mb-0 text-xs text-[#646A73]">{subtitle}</p>}
      </div>
      {extra && <div className="flex shrink-0 flex-wrap items-center gap-2">{extra}</div>}
    </div>
  )
}

interface FilterToolbarProps {
  left?: ReactNode
  right?: ReactNode
  className?: string
}

/**
 * Single-row enterprise filter bar (MaxKB style): left tabs/segmented, right search & selects.
 */
export function FilterToolbar({ left, right, className = '' }: FilterToolbarProps) {
  return (
    <div
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EAECEF] bg-white px-3.5 py-2.5 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2">{left}</div>
      <div className="flex flex-wrap items-center gap-2">{right}</div>
    </div>
  )
}

interface SurfaceCardProps {
  title?: ReactNode
  extra?: ReactNode
  children: ReactNode
  className?: string
  bodyPadding?: number | string
}

/**
 * Clean flat AntD Card with 8px radius, hairline border, zero nesting bloat.
 */
export function SurfaceCard({ title, extra, children, className = '', bodyPadding }: SurfaceCardProps) {
  return (
    <Card
      title={title}
      extra={extra}
      size="small"
      variant="outlined"
      className={`border-[#EAECEF] shadow-none ${className}`}
      styles={bodyPadding !== undefined ? { body: { padding: bodyPadding } } : undefined}
    >
      {children}
    </Card>
  )
}
