import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { I18nProvider } from './i18n'
import { AntdThemeProvider } from './theme/antdTheme'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <AntdThemeProvider>
        <App />
      </AntdThemeProvider>
    </I18nProvider>
  </StrictMode>,
)
