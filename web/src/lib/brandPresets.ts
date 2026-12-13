export interface WorkspaceBranding {
  company_name: string
  company_short: string
  subtitle: string
  welcome_banner: string
  accent_preset: 'emerald' | 'ocean' | 'indigo' | 'slate' | 'amber' | string
  accent_hex: string
}

export const BRAND_ACCENT_PRESETS: Array<{
  id: 'emerald' | 'ocean' | 'indigo' | 'slate' | 'amber'
  label: string
  hex: string
}> = [
  { id: 'emerald', label: '企坞翠绿（默认）', hex: '#0D9468' },
  { id: 'ocean', label: '商务海蓝', hex: '#0284C7' },
  { id: 'indigo', label: '科技靛青', hex: '#4F46E5' },
  { id: 'slate', label: '极简石墨', hex: '#334155' },
  { id: 'amber', label: '活力暖橙', hex: '#D97706' },
]

export const DEFAULT_WORKSPACE_BRANDING: WorkspaceBranding = {
  company_name: '企坞 CorpDock',
  company_short: 'C',
  subtitle: '企业 AI 办公工作台',
  welcome_banner: '',
  accent_preset: 'emerald',
  accent_hex: '#0D9468',
}

export function resolveBrandAccentHex(preset?: string): string {
  const found = BRAND_ACCENT_PRESETS.find((p) => p.id === preset)
  return found ? found.hex : DEFAULT_WORKSPACE_BRANDING.accent_hex
}

export function buildWorkspacePageTitle(branding?: Partial<WorkspaceBranding> | null): string {
  const name = (branding?.company_name || DEFAULT_WORKSPACE_BRANDING.company_name).trim()
  const sub = (branding?.subtitle || DEFAULT_WORKSPACE_BRANDING.subtitle).trim()
  return sub ? `${name} · ${sub}` : name
}
