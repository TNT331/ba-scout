// Catches an error while drawing the UI
import { Component, type ReactNode } from 'react'
import { t } from '../lib/i18n'

interface Props {
  /** Where: 'main' window or 'overlay' (for the log) */
  where: string
  /** Overlay: a small line instead of a full panel */
  compact?: boolean
  children: ReactNode
}

export default class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }): void {
    const where = (info.componentStack || '').trim().split('\n').slice(0, 6).join(' | ')
    void window.BA?.logError?.(`UI crashed (${this.props.where}): ${error?.stack || error} — in ${where}`)
  }

  render(): ReactNode {
    const e = this.state.error
    if (!e) return this.props.children
    if (this.props.compact)
      return (
        <div className="crash crash-compact" onClick={() => location.reload()} title={String(e.message)}>
          {t('Overlay error: click to reload')}
        </div>
      )
    return (
      <div className="crash">
        <h2>{t('Something went wrong drawing this screen')}</h2>
        <p className="dim">{t('It has been written to the log. Reloading usually fixes it; if it keeps happening, save a diagnostics report and send it.')}</p>
        <pre>{String(e.message || e)}</pre>
        <div className="btn-row">
          <button className="btn primary" onClick={() => location.reload()}>
            {t('Reload')}
          </button>
          <button className="btn quiet" onClick={() => void window.BA?.openLogs?.()}>
            {t('Open log folder')}
          </button>
        </div>
      </div>
    )
  }
}
