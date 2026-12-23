import type { ReactNode } from 'react'
import { App } from 'antd'
import { useI18n } from '../i18n/I18nProvider'

export interface ConfirmActionOptions {
  title: string
  content?: ReactNode
  okText?: string
  cancelText?: string
  danger?: boolean
}

export function useConfirmAction() {
  const { modal } = App.useApp()
  const { t } = useI18n()
  return async (opts: ConfirmActionOptions): Promise<boolean> => {
    return await modal.confirm({
      title: opts.title,
      content: opts.content,
      okText: opts.okText || t('common.confirm'),
      cancelText: opts.cancelText || t('common.cancel'),
      okButtonProps: { danger: opts.danger !== false },
      focusable: { autoFocusButton: opts.danger !== false ? 'cancel' : 'ok' },
      cancelButtonProps: {
        onKeyDown: event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          // The menu that opened this dialog may still be closing.
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.click()
        },
      },
      centered: true,
    })
  }
}
