import { ReactNode } from 'react'
import { Button, Dropdown, type MenuProps } from 'antd'
import { MoreOutlined } from '@ant-design/icons'

export interface ActionMenuItem {
  label: string
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  dividerBefore?: boolean
  onClick: () => void
}

interface ActionMenuProps {
  items: ActionMenuItem[]
  label?: string
  ariaLabel?: string
}

/**
 * Ant Design v6 Dropdown overflow action menu.
 */
export default function ActionMenu({ items, label, ariaLabel = '更多操作' }: ActionMenuProps) {
  const visibleItems = items.filter(Boolean)
  if (visibleItems.length === 0) return null

  const menuItems: MenuProps['items'] = []
  visibleItems.forEach((it, idx) => {
    if (it.dividerBefore && idx > 0) {
      menuItems.push({ type: 'divider', key: `div-${idx}` })
    }
    menuItems.push({
      key: `act-${idx}`,
      label: it.label,
      icon: it.icon,
      danger: it.danger,
      disabled: it.disabled,
      onClick: () => it.onClick(),
    })
  })

  return (
    <Dropdown menu={{ items: menuItems }} trigger={['click']} placement="bottomRight">
      <Button
        size="small"
        type="text"
        aria-label={ariaLabel}
        icon={<MoreOutlined />}
        onClick={(e) => e.stopPropagation()}
      >
        {label}
      </Button>
    </Dropdown>
  )
}
