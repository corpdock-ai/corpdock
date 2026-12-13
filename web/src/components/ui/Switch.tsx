interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  id?: string
  ariaLabel?: string
  size?: 'sm' | 'md'
}

/**
 * Clean enterprise toggle switch replacing raw HTML checkboxes on settings & enablement rows.
 */
export default function Switch({
  checked,
  onChange,
  disabled = false,
  id,
  ariaLabel,
  size = 'md',
}: SwitchProps) {
  const dims = size === 'sm' ? 'h-5 w-9' : 'h-[22px] w-10'
  const knob = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'
  const translate = size === 'sm' ? (checked ? 'translate-x-[18px]' : 'translate-x-[3px]') : checked ? 'translate-x-[21px]' : 'translate-x-[3px]'

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-[#0D9468]/30 disabled:cursor-not-allowed disabled:opacity-50 ${dims} ${
        checked ? 'bg-[#0D9468]' : 'bg-[#D4D4D8]'
      }`}
    >
      <span
        className={`pointer-events-none inline-block transform rounded-full bg-white shadow-xs transition-transform duration-150 ${knob} ${translate}`}
      />
    </button>
  )
}
