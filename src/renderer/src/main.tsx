import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import './styles.css'

// UI errors go into the app log
window.addEventListener('error', (e) => void window.BA?.logError?.(`${e.message} at ${e.filename}:${e.lineno}`))
window.addEventListener('unhandledrejection', (e) => void window.BA?.logError?.('unhandled: ' + String((e.reason as Error)?.stack || e.reason)))

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary where="main">
      <App />
    </ErrorBoundary>
  </StrictMode>
)
