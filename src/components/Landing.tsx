import { useRef } from 'react'
import { PROVIDER_LIST, resourceDef } from '../catalog'
import type { L10n } from '../catalog/types'
import { APP_VERSION, type Project } from '../core/project'
import { TEMPLATES } from '../core/templates'
import { l, t } from '../i18n'
import { IconAlert, IconFolder, IconGraph, IconLock, IconPlus, IconShield, IconSparkle, Logo } from './Icons'
import { ResourceIcon } from './ResourceIcon'

interface Props {
  saved: Project | null
  onNew: () => void
  onOpen: (p: Project, notes?: L10n[]) => void
  onImport: (f: File) => void
  error: string | null
  topActions: React.ReactNode
}

export function Landing({ saved, onNew, onOpen, onImport, error, topActions }: Props) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <main className="landing">
      <div className="landing-top">
        <div className="brand"><span className="brand-mark"><Logo size={16} /></span>Terraflow</div>
        {topActions}
      </div>
      <section className="hero">
        <h1>{t('hero.title1')} <em>{t('hero.em')}</em> {t('hero.title2')}</h1>
        <p>{t('hero.sub')}</p>
      </section>

      <div className="start">
        <button className="start-card primary" onClick={onNew}>
          <span className="start-icon"><IconPlus size={22} /></span>
          <strong>{t('landing.start')}</strong>
          <small>{PROVIDER_LIST.map((p) => `${p.name} ${p.version}`).join(' · ')}</small>
        </button>
        {saved && (
          <button className="start-card" onClick={() => onOpen(saved)}>
            <span className="start-icon"><IconGraph size={22} /></span>
            <strong>{t('landing.resume', { name: saved.name })}</strong>
            <small>{t('landing.resumeSub', { n: saved.resources.length })}</small>
          </button>
        )}
        <button className="start-card" onClick={() => input.current?.click()}>
          <span className="start-icon"><IconFolder size={22} /></span>
          <strong>{t('landing.import')}</strong>
          <small>terraflow.json</small>
        </button>
        <input ref={input} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImport(f); e.target.value = '' }} />
      </div>

      {error && (
        <div className="error-card" role="alert">
          <IconAlert size={18} />
          <div><strong>{t('error.title')}</strong><p>{error}</p></div>
        </div>
      )}

      <section className="samples">
        <h3>{t('landing.templates')}</h3>
        <div className="demo-grid">
          {TEMPLATES.map((tp) => {
            const def = PROVIDER_LIST.flatMap((p) => p.resources).find((r) => r.icon === tp.icon) ?? resourceDef('google_folder')!
            return (
              <button className="demo" key={tp.id} onClick={() => onOpen(tp.build())}>
                <ResourceIcon def={def} size={38} />
                <span><strong>{l(tp.title)}</strong><small>{l(tp.description)}</small></span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="samples">
        <h3>{t('landing.resources')}</h3>
        <div className="provider-cards">
          {PROVIDER_LIST.map((p) => (
            <div className="provider-card" key={p.id}>
              <div className="provider-head">
                <span className="provider-logo" aria-hidden>{p.mark}</span>
                <div>
                  <strong>{p.name}</strong>
                  <small className="mono">{p.source} = {p.version}</small>
                </div>
                <span className="badge"><IconLock size={12} /> {p.version}</span>
              </div>
              <div className="formats">
                {p.resources.map((r) => (
                  <span className="chip" key={r.type} title={l(r.description)}>
                    <span className="dot" style={{ background: r.color }} />{l(r.label)} <span className="mono muted">{r.type}</span>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="features">
        <div className="feature"><IconLock size={20} /><h4>{t('feature.version.title')}</h4><p>{t('feature.version.text')}</p></div>
        <div className="feature"><IconGraph size={20} /><h4>{t('feature.graph.title')}</h4><p>{t('feature.graph.text')}</p></div>
        <div className="feature"><IconSparkle size={20} /><h4>{t('feature.checks.title')}</h4><p>{t('feature.checks.text')}</p></div>
        <div className="feature"><IconShield size={20} /><h4>{t('feature.private.title')}</h4><p>{t('feature.private.text')}</p></div>
      </section>
      <p className="footer">{t('footer', { v: APP_VERSION })}</p>
    </main>
  )
}
