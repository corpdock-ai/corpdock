import { Modal } from 'antd'

export interface ConfirmActionOptions {
  title: string
  content?: string
  okText?: string
  cancelText?: string
  danger?: boolean
}

/**
 * Renders a localized in-DOM Ant Design confirmation modal instead of native window.confirm().
 */
export function confirmAction(opts: ConfirmActionOptions): Promise<boolean> {
  return new Promise((resolve) => {
    Modal.confirm({
      title: opts.title,
      content: opts.content,
      okText: opts.okText || '确认',
      cancelText: opts.cancelText || '取消',
      okButtonProps: opts.danger !== false ? { danger: true } : undefined,
      centered: true,
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    })
  })
}
