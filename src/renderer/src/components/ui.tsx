// Basic controls
import type { ReactNode } from 'react'
import { t } from '../lib/i18n'

/** Split "Ctrl+Shift+F7" into separate keycaps */
export function Keys({ combo, small }: { combo: string; small?: boolean }): React.JSX.Element | null {
  if (!combo) return null
  const parts = combo
    .replace('CommandOrControl', 'Ctrl')
    .split('+')
    .filter(Boolean)
  return (
    <span className="keys">
      {parts.map((p, i) => (
        <kbd key={i} className={'kbd' + (small ? ' sm' : '')}>
          {p}
        </kbd>
      ))}
    </span>
  )
}

export function Button({
  children,
  onClick,
  keys,
  kind,
  disabled,
  title,
  type
}: {
  children: ReactNode
  onClick?: () => void
  keys?: string
  kind?: 'primary' | 'quiet' | 'danger'
  disabled?: boolean
  title?: string
  type?: 'button' | 'submit'
}): React.JSX.Element {
  return (
    <button type={type || 'button'} className={'btn' + (kind ? ' ' + kind : '')} onClick={onClick} disabled={disabled} title={title}>
      <span>{children}</span>
      {keys && <Keys combo={keys} small />}
    </button>
  )
}

/** Square checkbox with label */
export function Check({
  checked,
  onChange,
  children,
  hint
}: {
  checked: boolean
  onChange: (v: boolean) => void
  children: ReactNode
  hint?: string
}): React.JSX.Element {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="box" aria-hidden />
      <span className="check-text">
        {children}
        {hint && <small>{t(hint)}</small>}
      </span>
    </label>
  )
}

/** Row of square option buttons, one selected */
export function Segmented<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={'seg-btn' + (o.value === value ? ' on' : '')}
          onClick={() => onChange(o.value)}
        >
          {t(o.label)}
        </button>
      ))}
    </div>
  )
}

export function Spinner(): React.JSX.Element {
  return <span className="spin" aria-label={t("Loading")} />
}

export function Light({ state }: { state: 'ok' | 'warn' | 'bad' | 'idle' }): React.JSX.Element {
  return <span className={'light ' + state} aria-hidden />
}
