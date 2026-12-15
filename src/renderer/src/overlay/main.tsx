import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Overlay from './Overlay'
import ReplayBar from './ReplayBar'
import KillFeed from './KillFeed'
import SidePanel from './SidePanel'
import ErrorBoundary from '../components/ErrorBoundary'
import '../styles.css'
import './overlay.css'

// UI errors go into the app log
window.addEventListener('error', (e) => void window.BA?.logError?.(`${e.message} at ${e.filename}:${e.lineno}`))
window.addEventListener('unhandledrejection', (e) => void window.BA?.logError?.('unhandled: ' + String((e.reason as Error)?.stack || e.reason)))

// The replay bar fills its whole window (the scouting overlay sizes its window to its content instead)
const query = new URLSearchParams(location.search)
const replay = query.has('replay')
const killFeed = query.has('killfeed')
const panels = query.has('panels')
if (replay || killFeed || panels) document.body.classList.add('replay-body')

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary where="overlay" compact>
      {panels ? <SidePanel /> : killFeed ? <KillFeed /> : replay ? <ReplayBar /> : <Overlay />}
    </ErrorBoundary>
  </StrictMode>
)
