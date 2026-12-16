import { DEFAULT_WORKSPACE_BRANDING, type WorkspaceBranding } from '../../lib/brandPresets'

export function WorkspaceMark({ branding, size = 30 }: { branding: WorkspaceBranding; size?: number }) {
  const custom = branding.company_short &&
    (branding.company_short !== 'C' || branding.company_name !== DEFAULT_WORKSPACE_BRANDING.company_name)
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center overflow-hidden font-semibold text-white shadow-xs"
      style={{
        background: branding.accent_hex || '#0D9468',
        width: size, height: size, borderRadius: size * 0.32, fontSize: size * 0.4,
      }}
    >
      {custom ? Array.from(branding.company_short).slice(0, 2).join('') : (
        <svg viewBox="0 0 32 32" width={size} height={size} fill="currentColor">
          <path d="M6 19h20l-3 5H9zM15 6v11H6z" />
          <path opacity=".68" d="M17 9v8h8z" />
        </svg>
      )}
    </span>
  )
}
