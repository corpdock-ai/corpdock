import { BRAND_META, BrandId } from '../../lib/brandMeta'

export { detectChannelBrand, detectModelBrand, BRAND_META } from '../../lib/brandMeta'
export type { BrandId } from '../../lib/brandMeta'

interface BrandIconProps {
  brand: BrandId
  size?: number
  withBadge?: boolean
  className?: string
}

function BrandGlyph({ brand, size }: { brand: BrandId; size: number }) {
  switch (brand) {
    case 'feishu':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4.2 5.4c4.1 1.2 8.8 4.4 11.4 7.7L9.3 15.6 4.2 5.4Z" fill="#00D6B9" />
          <path d="M9.3 15.6l6.3-2.5 4.2 3.4c-3.9 2.3-9 2.8-13.2 1.1l2.7-2Z" fill="#3370FF" />
          <path d="M15.6 13.1l4.2 3.4c.5-2.9-.7-6.3-3.1-8.5l-4.5 1.8 3.4 3.3Z" fill="#1456F0" />
        </svg>
      )
    case 'dingtalk':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#007FFF" />
          <path
            d="M17.3 9.2c-.3-.6-2.4-1.3-5.2-2.2-1.8-.6-3.7-1.4-4.5-1.7-.4-.2-.7.2-.5.6.5 1.2 1.5 2.7 2.8 3.4l-2.3-.5c-.4-.1-.7.3-.4.7.8 1.2 2.2 2.4 3.8 2.8l-1.2.4c-.4.1-.5.6-.1.9 1.1.8 2.6 1.2 3.9 1.1l-.8 3.1c-.1.4.4.7.7.4l4-4.5c.8-.9 1.2-2.1 1-3.1-.1-.5-.4-1-.8-1.4h-.4Z"
            fill="#fff"
          />
        </svg>
      )
    case 'wecom':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" fill="#07C160" />
          <path
            d="M12 6.8c-3.5 0-6.2 2.2-6.2 5 0 1.6.9 3 2.4 3.9l-.6 2.1 2.2-1.1c.7.2 1.4.3 2.2.3 3.5 0 6.2-2.2 6.2-5s-2.7-5.2-6.2-5.2Z"
            fill="#fff"
          />
          <circle cx="9.8" cy="11.6" r="1.05" fill="#07C160" />
          <circle cx="14.2" cy="11.6" r="1.05" fill="#07C160" />
        </svg>
      )
    case 'deepseek':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4.5 13.8c0-4.2 3.3-7.6 7.5-7.6 3.5 0 6.4 2.2 7.2 5.4.2.9-.5 1.6-1.4 1.6h-2.1c-.6 0-1.1.4-1.3 1-.6 2.1-2.5 3.6-4.8 3.6-2.8 0-5.1-1.8-5.1-4Z"
            fill="#4D6BFE"
          />
          <path d="M16.8 7.4c1.4-1.3 3.2-1.2 3.6-.5.3.6-.5 2-1.8 2.8" stroke="#4D6BFE" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="9.6" cy="12.2" r="1.15" fill="#fff" />
        </svg>
      )
    case 'openai':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3.8a4.3 4.3 0 0 1 3.9 2.5 4.3 4.3 0 0 1 4.1 3.8 4.3 4.3 0 0 1-1.7 4 4.3 4.3 0 0 1-2.4 5.2 4.3 4.3 0 0 1-4.3-.4 4.3 4.3 0 0 1-5.6-1.3 4.3 4.3 0 0 1-.5-4.3 4.3 4.3 0 0 1-1.6-4.7 4.3 4.3 0 0 1 3.7-2.6A4.3 4.3 0 0 1 12 3.8Z"
            stroke="#18181B"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="2.6" stroke="#18181B" strokeWidth="1.6" />
        </svg>
      )
    case 'anthropic':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4" stroke="#D97757" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      )
    case 'qwen':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3.5 19.5 7.8v8.4L12 20.5l-7.5-4.3V7.8L12 3.5Z"
            fill="#615CED"
            fillOpacity="0.16"
            stroke="#615CED"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="2.8" fill="#615CED" />
        </svg>
      )
    case 'gemini':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3c1.2 5.1 3.9 7.8 9 9-5.1 1.2-7.8 3.9-9 9-1.2-5.1-3.9-7.8-9-9 5.1-1.2 7.8-3.9 9-9Z"
            fill="url(#gemGrad)"
          />
          <defs>
            <linearGradient id="gemGrad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
              <stop stopColor="#4285F4" />
              <stop offset="1" stopColor="#8B5CF6" />
            </linearGradient>
          </defs>
        </svg>
      )
    case 'ollama':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M8.5 5.5c0-1.4 1.3-1.8 2-.5l.8 1.5h1.4l.8-1.5c.7-1.3 2-.9 2 .5V9c1.5.9 2.5 2.6 2.5 4.6 0 3.2-2.7 5.7-6 5.7s-6-2.5-6-5.7c0-2 1-3.7 2.5-4.6V5.5Z"
            fill="#0F172A"
          />
          <circle cx="10" cy="12.5" r="1" fill="#fff" />
          <circle cx="14" cy="12.5" r="1" fill="#fff" />
        </svg>
      )
    case 'zhipu':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" fill="#3B5BFF" />
          <path d="M7.5 8.5h9l-9 7h9" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'moonshot':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="#111827" />
          <path d="M9.5 7.5v9M15 7.5l-4.2 4.5L15.3 16.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'volcengine':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 17.5 11.2 5.2a1 1 0 0 1 1.7 0L20 17.5H4Z" fill="#1664FF" />
          <path d="M9.5 17.5 13 11.5l3.5 6h-7Z" fill="#00D6B9" />
        </svg>
      )
    case 'postgresql':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <ellipse cx="12" cy="6.5" rx="7" ry="3.2" fill="#336791" />
          <path d="M5 6.5v10.8c0 1.8 3.1 3.2 7 3.2s7-1.4 7-3.2V6.5" stroke="#336791" strokeWidth="1.9" />
          <path d="M5 12c0 1.8 3.1 3.2 7 3.2s7-1.4 7-3.2" stroke="#336791" strokeWidth="1.6" />
        </svg>
      )
    case 'docker':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3.5 13.5h15.2c1.2 0 2.3-.7 2.8-1.7-.7-.6-1.7-.7-2.5-.4-.1-1-.7-1.8-1.5-2.3-.5.9-.5 2.1.1 2.9H3.5c-.2 3.7 2.2 6.5 6.8 6.5 4.3 0 7.4-2.1 8.5-5" fill="#0DB7ED" />
          <rect x="6" y="9" width="2.5" height="2.3" rx=".4" fill="#0DB7ED" />
          <rect x="9.2" y="9" width="2.5" height="2.3" rx=".4" fill="#0DB7ED" />
          <rect x="12.4" y="9" width="2.5" height="2.3" rx=".4" fill="#0DB7ED" />
          <rect x="9.2" y="6" width="2.5" height="2.3" rx=".4" fill="#0DB7ED" />
        </svg>
      )
    case 's3':
    case 'rustfs':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 7.5 12 4l7 3.5v9L12 20l-7-3.5v-9Z" fill="#EA580C" fillOpacity="0.16" stroke="#EA580C" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M5 7.5 12 11l7-3.5M12 11v9" stroke="#EA580C" strokeWidth="1.6" />
        </svg>
      )
    case 'searxng':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6" stroke="#0D9468" strokeWidth="2.1" />
          <path d="M15.2 15.2 20 20" stroke="#0D9468" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      )
    case 'mcp':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" fill="#6D28D9" fillOpacity="0.12" stroke="#6D28D9" strokeWidth="1.6" />
          <path d="M7.5 15.5V8.5l4.5 4.2 4.5-4.2v7" stroke="#6D28D9" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="#3F3F46" fillOpacity="0.1" stroke="#52525B" strokeWidth="1.6" />
          <circle cx="9.5" cy="12" r="1.5" fill="#52525B" />
          <circle cx="14.5" cy="12" r="1.5" fill="#52525B" />
        </svg>
      )
  }
}

export default function BrandIcon({ brand, size = 18, withBadge = false, className = '' }: BrandIconProps) {
  const meta = BRAND_META[brand] || BRAND_META.custom
  if (!withBadge) {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center ${className}`} title={meta.label}>
        <BrandGlyph brand={brand} size={size} />
      </span>
    )
  }
  const boxSize = Math.round(size * 1.75)
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl border ${className}`}
      style={{
        width: boxSize,
        height: boxSize,
        backgroundColor: meta.bg,
        borderColor: meta.border,
      }}
      title={meta.label}
    >
      <BrandGlyph brand={brand} size={size} />
    </span>
  )
}
