import { Button, Dropdown, Segmented } from 'antd'
import type { MenuProps } from 'antd'
import { Check, Globe } from 'lucide-react'
import { LOCALE_OPTIONS, Locale, useI18n } from '../i18n'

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

  if (variant === 'segmented') {
    return (
      <div data-i18n-ignore="true" className={`inline-block ${className}`}>
        <Segmented
          size="small"
          value={locale}
          onChange={(val) => setLocale(val as Locale)}
          options={LOCALE_OPTIONS.map((opt) => ({
            value: opt.code,
            label: opt.nativeLabel,
          }))}
        />
      </div>
    )
  }

  const activeOpt = LOCALE_OPTIONS.find((o) => o.code === locale) || LOCALE_OPTIONS[0]

  const placement =
    direction === 'up'
      ? align === 'left'
        ? 'topLeft'
        : 'topRight'
      : align === 'left'
        ? 'bottomLeft'
        : 'bottomRight'

  const menuItems: MenuProps['items'] = LOCALE_OPTIONS.map((opt) => {
    const active = opt.code === locale
    return {
      key: opt.code,
      label: (
        <div className="flex min-w-[108px] items-center justify-between gap-3 text-xs">
          <span className={active ? 'font-medium text-[#0B7A56]' : 'text-[#1F2329]'}>{opt.nativeLabel}</span>
          {active && <Check className="h-3.5 w-3.5 text-[#0D9468]" />}
        </div>
      ),
    }
  })

  return (
    <div data-i18n-ignore="true" className={`inline-block ${className}`}>
      <Dropdown
        trigger={['click']}
        placement={placement}
        menu={{
          items: menuItems,
          selectedKeys: [locale],
          onClick: ({ key }) => setLocale(key as Locale),
        }}
      >
        <Button
          type="text"
          size="small"
          aria-label={t('lang.switch')}
          title={t('lang.switch')}
          icon={<Globe className="h-3.5 w-3.5" />}
          className="text-xs font-medium text-[#4E5969]"
        >
          {activeOpt.shortLabel}
        </Button>
      </Dropdown>
    </div>
  )
}
