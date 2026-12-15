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

/**
 * CorpDock × MaxKB × WeKnora Enterprise Theme (Ant Design v6)
 * - Crisp 6px controls & 8px containers (kills bloated 16px AI-slop bubbles)
 * - Calm neutral #F5F6F8 canvas + #FFFFFF pure surfaces + hairline #E8EAED borders
 * - Restrained #0D9468 emerald primary accent (dynamically synced with workspace branding)
 */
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
      colorBgLayout: '#F5F6F8',
      colorBgContainer: '#FFFFFF',
      colorBgElevated: '#FFFFFF',
      colorFillAlter: '#F8F9FB',
      colorFillSecondary: '#F2F3F5',
      colorFillTertiary: '#F7F8FA',
      colorBorder: '#E5E7EB',
      colorBorderSecondary: '#EFEFF2',
      colorSplit: '#EFEFF2',
      colorText: '#1F2329',
      colorTextSecondary: '#646A73',
      colorTextTertiary: '#8F959E',
      colorTextQuaternary: '#B4B9C2',
      borderRadius: 6,
      borderRadiusLG: 8,
      borderRadiusSM: 4,
      borderRadiusXS: 2,
      fontSize: 13,
      fontSizeSM: 12,
      fontSizeLG: 14,
      fontSizeHeading1: 20,
      fontSizeHeading2: 16,
      fontSizeHeading3: 14,
      fontSizeHeading4: 13,
      controlHeight: 32,
      controlHeightSM: 26,
      controlHeightLG: 38,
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
        bodyBg: '#F5F6F8',
        headerBg: '#FFFFFF',
        siderBg: '#FFFFFF',
        headerHeight: 48,
        headerPadding: '0 20px',
      },
      Button: {
        defaultShadow: 'none',
        primaryShadow: 'none',
        dangerShadow: 'none',
        borderRadius: 6,
        borderRadiusSM: 5,
        borderRadiusLG: 6,
        fontWeight: 500,
      },
      Card: {
        borderRadiusLG: 8,
        paddingLG: 18,
        headerHeight: 44,
        headerFontSize: 14,
        boxShadowTertiary: 'none',
      },
      Table: {
        headerBg: '#F8F9FB',
        headerColor: '#646A73',
        headerSplitColor: 'transparent',
        borderColor: '#EFEFF2',
        rowHoverBg: '#F8FAFC',
        cellPaddingBlock: 10,
        cellPaddingInline: 12,
        headerBorderRadius: 6,
        fontSize: 13,
      },
      Menu: {
        itemBorderRadius: 6,
        itemHeight: 34,
        itemMarginInline: 8,
        itemMarginBlock: 2,
        subMenuItemBg: 'transparent',
        itemBg: 'transparent',
        itemColor: '#4E5969',
        itemHoverColor: '#1F2329',
        itemHoverBg: '#F2F3F5',
        itemSelectedBg: '#EEF7F3',
        itemSelectedColor: primary,
        groupTitleColor: '#8F959E',
        groupTitleFontSize: 11,
        activeBarBorderWidth: 0,
      },
      Tabs: {
        titleFontSize: 13,
        horizontalItemPadding: '8px 0',
        horizontalMargin: '0 0 16px 0',
      },
      Segmented: {
        trackBg: '#F2F3F5',
        itemSelectedBg: '#FFFFFF',
        itemColor: '#646A73',
        itemSelectedColor: '#1F2329',
        borderRadius: 6,
        borderRadiusSM: 5,
      },
      Modal: {
        borderRadiusLG: 10,
        titleFontSize: 15,
        headerBg: '#FFFFFF',
        contentBg: '#FFFFFF',
      },
      Drawer: {
        paddingLG: 20,
      },
      Tag: {
        borderRadiusSM: 4,
        defaultBg: '#F4F5F7',
        defaultColor: '#4E5969',
      },
      Input: {
        borderRadius: 6,
        activeShadow: '0 0 0 2px rgba(13, 148, 104, 0.12)',
      },
      Select: {
        borderRadius: 6,
        optionSelectedBg: '#EEF7F3',
      },
      Statistic: {
        titleFontSize: 12,
        contentFontSize: 22,
      },
      Alert: {
        borderRadiusLG: 8,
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
        borderRadius: 6,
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
