// First-launch setup: interface language, the player colours from the game, then whether BA Scout opens by itself with Broken Arrow
import { useState } from 'react'
import { useStore } from '../store'
import { Button } from './ui'
import { palette } from '../lib/colors'
import { decodeColorCode } from '@shared/colorCode'
import { setLang, t } from '../lib/i18n'

const PATH = ['Settings', 'Gameplay', 'Accessibility', 'Label colors', 'Export color presets']

export default function Setup(): React.JSX.Element | null {
  const config = useStore((s) => s.config)
  const status = useStore((s) => s.status)
  const setConfig = useStore((s) => s.setConfig)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  if (!config || config.setupDone) return null

  const save = async (p: Parameters<typeof window.BA.setConfig>[0]): Promise<void> => setConfig(await window.BA.setConfig(p))
  const apply = async (): Promise<boolean> => {
    const p = decodeColorCode(code)
    if (!p) {
      setMsg({ ok: false, text: t("That isn't a Label colors code. Copy it with the game's export button and paste it again.") })
      return false
    }
    await save({ playerColors: p, colorsFromGame: false })
    setMsg({ ok: true, text: t('Colours applied.') })
    setCode('')
    return true
  }
  const colorsNext = async (): Promise<void> => {
    if (code.trim() && !(await apply())) return
    setStep(3)
  }

  const shown = palette(config, status)
  const swatches: { c: string; label: string }[] = [
    { c: shown.player, label: 'You' },
    ...shown.allies.map((c, i) => ({ c, label: `Ally ${i + 1}` })),
    ...shown.enemies.map((c, i) => ({ c, label: `Enemy ${i + 1}` }))
  ]

  return (
    <div className="setup-backdrop" role="dialog" aria-modal="true" aria-labelledby="setup-title">
      <div className="setup">
        <div className="setup-steps" aria-hidden>
          <span className={step === 1 ? 'on' : 'done'} />
          <span className={step === 2 ? 'on' : step > 2 ? 'done' : ''} />
          <span className={step === 3 ? 'on' : ''} />
        </div>

        {step === 1 ? (
          <>
            <h2 id="setup-title">
              Language <span className="dim">言語</span>
            </h2>
            <p className="setup-lead">{t('Choose the language for BA Scout and its overlay.')}</p>
            <div className="setup-langs" role="radiogroup">
              {(
                [
                  ['en', 'English', 'Menus, overlay and warnings in English'],
                  ['ja', '日本語', 'メニュー・オーバーレイ・警告を日本語で表示']
                ] as const
              ).map(([lang, name, sub]) => (
                <button
                  key={lang}
                  type="button"
                  role="radio"
                  aria-checked={config.language === lang}
                  className={config.language === lang ? 'on' : ''}
                  onClick={() => {
                    setLang(lang)
                    void save({ language: lang })
                  }}
                >
                  <b>{name}</b>
                  <small>{sub}</small>
                </button>
              ))}
            </div>
            <div className="setup-foot">
              <Button kind="quiet" onClick={() => void save({ setupDone: true })}>
                {t('Skip setup')}
              </Button>
              <Button kind="primary" onClick={() => setStep(2)}>
                {t('Next')}
              </Button>
            </div>
          </>
        ) : step === 2 ? (
          <>
            <h2 id="setup-title">{t('Player colours')}</h2>
            <p className="setup-lead">{t("BA Scout colours each player's name like the game does. To match your Label colors, export them from Broken Arrow and paste the code here.")}</p>
            <ol className="setup-path" aria-label={t('Where to find it in the game')}>
              {PATH.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ol>
            <p className="small dim">{t('The game copies the code to your clipboard. Menu names are as they appear in the English version of the game.')}</p>
            {status?.gameColors?.found &&
              (config.colorsFromGame ? (
                <p className="small good">{t("Using the colours from your game's settings.")}</p>
              ) : (
                <p className="small">
                  {t("Your game's colours were found. BA Scout uses plain blue and red unless you choose them.")}{' '}
                  <Button onClick={() => void save({ colorsFromGame: true })}>{t("Use my game's colours")}</Button>
                </p>
              ))}
            <form
              className="code-row"
              onSubmit={(e) => {
                e.preventDefault()
                void apply()
              }}
            >
              <input autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder={t("Paste the game's colour code")} spellCheck={false} autoComplete="off" />
              <Button kind="primary" type="submit" disabled={!code.trim()}>
                {t('Apply code')}
              </Button>
            </form>
            {msg && <p className={msg.ok ? 'good small' : 'warn-text'}>{msg.text}</p>}
            <div className="setup-swatches">
              {swatches.map((s) => (
                <span key={s.label} title={t(s.label)}>
                  <i style={{ background: s.c }} />
                  {t(s.label)}
                </span>
              ))}
            </div>
            <div className="setup-foot">
              <Button kind="quiet" onClick={() => setStep(1)}>
                {t('Back')}
              </Button>
              <span className="setup-later small dim">{t('You can change this later in Settings.')}</span>
              <Button kind="quiet" onClick={() => setStep(3)}>
                {t('Skip')}
              </Button>
              <Button kind="primary" onClick={() => void colorsNext()}>
                {t('Next')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <h2 id="setup-title">{t('Open with Broken Arrow?')}</h2>
            <p className="setup-lead">{t("BA Scout can start with Windows, wait quietly in the tray, and open by itself when you launch Broken Arrow, so the overlay is always ready.")}</p>
            <div className="setup-langs" role="radiogroup">
              {(
                [
                  [true, 'Open with Broken Arrow', 'Starts with Windows in the tray. Closing the window keeps it there; quit from the tray icon.'],
                  [false, 'Only when I open it', 'BA Scout runs only when you start it, and closing it quits.']
                ] as const
              ).map(([on, name, sub]) => (
                <button key={String(on)} type="button" role="radio" aria-checked={config.launchWithGame === on} className={config.launchWithGame === on ? 'on' : ''} onClick={() => void save({ launchWithGame: on })}>
                  <b>{t(name)}</b>
                  <small>{t(sub)}</small>
                </button>
              ))}
            </div>
            <div className="setup-foot">
              <Button kind="quiet" onClick={() => setStep(2)}>
                {t('Back')}
              </Button>
              <span className="setup-later small dim">{t('You can change this later in Settings.')}</span>
              <Button kind="primary" onClick={() => void save({ setupDone: true })}>
                {t('Finish')}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
