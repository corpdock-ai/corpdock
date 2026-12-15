import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { I18nProvider } from './i18n'
import { AntdThemeProvider } from './theme/antdTheme'

// Automatically recover open tabs when a new frontend deploy invalidates old lazy chunk hashes
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  const key = 'corpdock_chunk_reload_at'
  const last = Number(sessionStorage.getItem(key) || '0')
  if (Date.now() - last > 15_000) {
    sessionStorage.setItem(key, String(Date.now()))
    window.location.reload()
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <AntdThemeProvider>
        <App />
      </AntdThemeProvider>
    </I18nProvider>
  </StrictMode>,
)
