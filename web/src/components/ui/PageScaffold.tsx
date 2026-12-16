import { ReactNode } from 'react'
import { Card } from 'antd'

interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  extra?: ReactNode
  breadcrumb?: ReactNode
  className?: string
}

export function PageHeader({ title, subtitle, extra, breadcrumb, className = '' }: PageHeaderProps) {
  return (
    <div className={`page-heading mb-5 flex flex-wrap items-center justify-between gap-4 ${className}`}>
      <div className="min-w-0 flex-[1_1_280px]">
        {breadcrumb && <div className="mb-1 text-xs text-[#646A73]">{breadcrumb}</div>}
        <h1 className="m-0 text-[20px] font-semibold leading-snug tracking-[-0.01em] text-[#1F2329]">
          {title}
        </h1>
        {subtitle && <p className="mt-1 mb-0 text-[13px] leading-relaxed text-[#666D78]">{subtitle}</p>}
      </div>
      {extra && <div className="flex max-w-full flex-wrap items-center gap-2.5">{extra}</div>}
    </div>
  )
}

interface FilterToolbarProps {
  left?: ReactNode
  right?: ReactNode
  className?: string
}

export function FilterToolbar({ left, right, className = '' }: FilterToolbarProps) {
  return (
    <div
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.07] bg-white px-4 py-3 shadow-xs ${className}`}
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

export function SurfaceCard({ title, extra, children, className = '', bodyPadding }: SurfaceCardProps) {
  return (
    <Card
      title={title}
      extra={extra}
      size="small"
      variant="outlined"
      className={`border-black/[0.07] ${className}`}
      styles={bodyPadding !== undefined ? { body: { padding: bodyPadding } } : undefined}
    >
      {children}
    </Card>
  )
}
