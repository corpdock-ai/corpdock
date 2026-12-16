import { createContext, ReactNode, useContext, useMemo, useState } from 'react'
import { App as AntdApp, type ThemeConfig } from 'antd'
import { StyleProvider } from '@ant-design/cssinjs'
import { XProvider } from '@ant-design/x'
import zhCN from 'antd/locale/zh_CN'
import enUS from 'antd/locale/en_US'
import jaJP from 'antd/locale/ja_JP'
import { useI18n } from '../i18n'

interface ThemeControlValue {
  accentHex: string
  setAccentHex: (hex: string) => void
}

const ThemeControlContext = createContext<ThemeControlValue>({
  accentHex: '#0D9468',
  setAccentHex: () => {},
})

export function useThemeAccent() {
  return useContext(ThemeControlContext)
}

export function buildCorpDockTheme(accentHex = '#0D9468'): ThemeConfig {
  const primary = accentHex || '#0D9468'
  return {
    token: {
      colorPrimary: primary,
      colorInfo: '#2563EB',
      colorInfoBg: '#EFF6FF',
      colorInfoBgHover: '#DBEAFE',
      colorInfoBorder: '#BFDBFE',
      colorInfoBorderHover: '#93C5FD',
      colorInfoText: '#1D4ED8',
      colorSuccess: '#0D9468',
      colorSuccessBg: '#EDF8F3',
      colorSuccessBgHover: '#DCF2E8',
      colorSuccessBorder: '#C2E7D8',
      colorSuccessBorderHover: '#9AD8BF',
      colorSuccessText: '#0B7A56',
      colorSuccessTextHover: '#0D9468',
      colorWarning: '#D97706',
      colorWarningBg: '#FFFBEB',
      colorWarningBgHover: '#FEF3C7',
      colorWarningBorder: '#FDE68A',
      colorWarningBorderHover: '#FCD34D',
      colorWarningText: '#B45309',
      colorError: '#DC2626',
      colorErrorBg: '#FEF2F2',
      colorErrorBgHover: '#FEE2E2',
      colorErrorBorder: '#FECACA',
      colorErrorBorderHover: '#FCA5A5',
      colorErrorText: '#B91C1C',
      colorBgLayout: '#F7F8FA',
      colorBgContainer: '#FFFFFF',
      colorBgElevated: '#FFFFFF',
      colorFillAlter: '#F8F9FB',
      colorFillSecondary: '#F2F3F5',
      colorFillTertiary: '#F7F8FA',
      colorBorder: '#E5E7EB',
      colorBorderSecondary: '#EFEFF2',
      colorSplit: '#EFEFF2',
      colorText: '#18181B',
      colorTextSecondary: '#575C66',
      colorTextTertiary: '#747C89',
      colorTextQuaternary: '#B4B9C2',
      borderRadius: 10,
      borderRadiusLG: 16,
      borderRadiusSM: 6,
      borderRadiusXS: 2,
      fontSize: 13,
      fontSizeSM: 12,
      fontSizeLG: 14,
      fontSizeHeading1: 20,
      fontSizeHeading2: 16,
      fontSizeHeading3: 14,
      fontSizeHeading4: 13,
      controlHeight: 36,
      controlHeightSM: 28,
      controlHeightLG: 42,
      lineHeight: 1.55,
      wireframe: false,
      boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
      boxShadowSecondary:
        '0 8px 24px -6px rgba(15, 23, 42, 0.12), 0 2px 6px -2px rgba(15, 23, 42, 0.05)',
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Inter", sans-serif',
    },
    components: {
      Layout: {
        bodyBg: '#F7F8FA',
        headerBg: '#FFFFFF',
        siderBg: '#FFFFFF',
        headerHeight: 48,
        headerPadding: '0 20px',
      },
      Button: {
        defaultShadow: '0 1px 2px #10182808',
        primaryShadow: 'inset 0 1px 0 #ffffff24, 0 2px 4px #1018280a',
        dangerShadow: 'none',
        borderRadius: 10,
        borderRadiusSM: 8,
        borderRadiusLG: 12,
        fontWeight: 500,
      },
      Card: {
        borderRadiusLG: 16,
        paddingLG: 22,
        headerHeight: 44,
        headerFontSize: 14,
        boxShadowTertiary: 'none',
      },
      Table: {
        headerBg: '#F8F9FB',
        headerColor: '#575C66',
        headerSplitColor: 'transparent',
        borderColor: '#EFEFF2',
        rowHoverBg: '#F6FBF9',
        cellPaddingBlock: 13,
        cellPaddingInline: 12,
        headerBorderRadius: 10,
        fontSize: 13,
      },
      Menu: {
        itemBorderRadius: 10,
        itemHeight: 38,
        itemMarginInline: 12,
        itemMarginBlock: 3,
        subMenuItemBg: 'transparent',
        itemBg: 'transparent',
        itemColor: '#4E5969',
        itemHoverColor: '#18181B',
        itemHoverBg: '#F2F3F5',
        itemSelectedBg: `color-mix(in srgb, ${primary} 9%, white)`,
        itemSelectedColor: primary === '#0D9468' ? '#0B7A56' : primary,
        groupTitleColor: '#747C89',
        groupTitleFontSize: 11,
        activeBarBorderWidth: 0,
      },
      Tabs: {
        titleFontSize: 13,
        horizontalItemPadding: '11px 0',
        horizontalMargin: '0 0 16px 0',
      },
      Segmented: {
        trackBg: '#F2F3F5',
        itemSelectedBg: '#FFFFFF',
        itemColor: '#575C66',
        itemSelectedColor: '#18181B',
        borderRadius: 10,
        borderRadiusSM: 8,
      },
      Modal: {
        borderRadiusLG: 18,
        titleFontSize: 15,
        headerBg: '#FFFFFF',
        contentBg: '#FFFFFF',
      },
      Drawer: {
        paddingLG: 20,
      },
      Tag: {
        borderRadiusSM: 6,
        defaultBg: '#F4F5F7',
        defaultColor: '#4E5969',
      },
      Input: {
        borderRadius: 10,
        activeShadow: '0 0 0 2px rgba(13, 148, 104, 0.12)',
      },
      Select: {
        borderRadius: 10,
        optionSelectedBg: '#EEF7F3',
      },
      Statistic: {
        titleFontSize: 12,
        contentFontSize: 24,
      },
      Alert: {
        borderRadiusLG: 16,
        colorSuccessBg: '#F4FBF8',
        colorSuccessBorder: '#D4ECE2',
        colorInfoBg: '#F4F8FF',
        colorInfoBorder: '#D6E4FF',
        colorWarningBg: '#FFFDF5',
        colorWarningBorder: '#FDE6A8',
        colorErrorBg: '#FFF6F6',
        colorErrorBorder: '#FACDCD',
      },
      Descriptions: {
        labelBg: '#F8F9FB',
      },
      Pagination: {
        borderRadius: 10,
      },
    },
  }
}

export function AntdThemeProvider({ children }: { children: ReactNode }) {
  const { locale } = useI18n()
  const [accentHex, setAccentHex] = useState('#0D9468')

  const antdLocale = useMemo(() => {
    if (locale === 'en') return enUS
    if (locale === 'ja') return jaJP
    return zhCN
  }, [locale])

  const theme = useMemo(() => buildCorpDockTheme(accentHex), [accentHex])

  return (
    <ThemeControlContext.Provider value={{ accentHex, setAccentHex }}>
      <StyleProvider layer>
        <XProvider locale={antdLocale} theme={theme} wave={{ disabled: true }}>
          <AntdApp>{children}</AntdApp>
        </XProvider>
      </StyleProvider>
    </ThemeControlContext.Provider>
  )
}
