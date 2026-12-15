import { Switch as AntSwitch } from 'antd'

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  id?: string
  ariaLabel?: string
  size?: 'sm' | 'md'
}

/**
 * Ant Design v6 Switch wrapper preserving legacy prop signature across CorpDock.
 */
export default function Switch({
  checked,
  onChange,
  disabled = false,
  id,
  ariaLabel,
  size = 'md',
}: SwitchProps) {
  return (
    <AntSwitch
      id={id}
      checked={checked}
      disabled={disabled}
      size={size === 'sm' ? 'small' : 'default'}
      aria-label={ariaLabel}
      onChange={(next) => onChange(next)}
    />
  )
}
