import { useState } from 'react'
import { PROVIDER_LIST } from '../catalog'
import { versionConstraint } from '../core/generate'
import { APP_VERSION, AWS_REGION, FORMAT_VERSION, GITHUB_OWNER, MODULE_NAME, usedProviders, type Project, type Settings } from '../core/project'
import { l, t, useLocale } from '../i18n'
import { IconLock } from './Icons'
import { ResourceIcon } from './ResourceIcon'

const BILLING = /^([0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6})?$/

export function ModuleView({ project, onChange }: { project: Project; onChange: (p: Project) => void }) {
  useLocale()
  const providers = usedProviders(project)
  const s = project.settings
  const [name, setName] = useState(project.name)
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...project, settings: { ...s, [k]: v } })
  const nameOk = MODULE_NAME.test(name)
  const [billing, setBilling] = useState(s.billingAccount)
  const billingOk = BILLING.test(billing)
  const [owner, setOwner] = useState(s.githubOwner)
  const ownerOk = GITHUB_OWNER.test(owner)
  const [awsRegion, setAwsRegion] = useState(s.awsRegion)
  const awsRegionOk = AWS_REGION.test(awsRegion)

  return (
    <div className="scroll-pane">
      <div className="page module-page">
        <section className="card">
          <div className="card-title"><h3>{t('module.settings')}</h3></div>
          <div className="form-grid">
            <div className={`field${nameOk ? '' : ' invalid'}`}>
              <div className="f-label"><label htmlFor="m-name">{t('module.name')}</label></div>
              <input id="m-name" className="input mono" value={name} maxLength={63} spellCheck={false}
                onChange={(e) => { const v = e.target.value.toLowerCase(); setName(v); if (MODULE_NAME.test(v)) onChange({ ...project, name: v }) }} />
              <p className="f-help">{t('module.nameHelp')}</p>
            </div>
            <div className="field">
              <div className="f-label"><label htmlFor="m-proj">{t('module.projectId')}</label></div>
              <input id="m-proj" className="input mono" value={s.projectId} maxLength={64} spellCheck={false} placeholder="my-gcp-project" onChange={(e) => set('projectId', e.target.value.trim())} />
              <p className="f-help">{t('module.projectIdHelp')}</p>
            </div>
            <div className="field">
              <div className="f-label"><label htmlFor="m-region">{t('module.region')}</label></div>
              <input id="m-region" className="input mono" value={s.region} maxLength={64} spellCheck={false} onChange={(e) => set('region', e.target.value.trim())} />
            </div>
            <div className="field">
              <div className="f-label"><label htmlFor="m-org">{t('module.orgId')}</label></div>
              <input id="m-org" className="input mono" value={s.orgId} maxLength={32} spellCheck={false} inputMode="numeric" placeholder="123456789012" onChange={(e) => set('orgId', e.target.value.replace(/\D/g, ''))} />
              <p className="f-help">{t('module.orgIdHelp')}</p>
            </div>
            <div className={`field${billingOk ? '' : ' invalid'}`}>
              <div className="f-label"><label htmlFor="m-billing">{t('module.billing')}</label></div>
              <input id="m-billing" className="input mono" value={billing} maxLength={20} spellCheck={false} placeholder="012345-6789AB-CDEF01"
                onChange={(e) => { const v = e.target.value.trim().toUpperCase(); setBilling(v); if (BILLING.test(v)) set('billingAccount', v) }} />
              <p className="f-help">{t('module.billingHelp')}</p>
            </div>
            <div className="field">
              <div className="f-label"><label htmlFor="m-zone">{t('module.zone')}</label></div>
              <input id="m-zone" className="input mono" value={s.zone} maxLength={64} spellCheck={false} onChange={(e) => set('zone', e.target.value.trim())} />
            </div>
            <div className={`field${ownerOk ? '' : ' invalid'}`}>
              <div className="f-label"><label htmlFor="m-owner">{t('module.githubOwner')}</label></div>
              <input id="m-owner" className="input mono" value={owner} maxLength={39} spellCheck={false} placeholder="my-org"
                onChange={(e) => { const v = e.target.value.trim(); setOwner(v); if (GITHUB_OWNER.test(v)) set('githubOwner', v) }} />
              <p className="f-help">{t('module.githubOwnerHelp')}</p>
            </div>
            <div className={`field${awsRegionOk ? '' : ' invalid'}`}>
              <div className="f-label"><label htmlFor="m-aws-region">{t('module.awsRegion')}</label></div>
              <input id="m-aws-region" className="input mono" value={awsRegion} maxLength={32} spellCheck={false} placeholder="us-east-1"
                onChange={(e) => { const v = e.target.value.trim(); setAwsRegion(v); if (AWS_REGION.test(v)) set('awsRegion', v) }} />
              <p className="f-help">{t('module.awsRegionHelp')}</p>
            </div>
          </div>
          <h4 className="section-title">{t('module.kind')}</h4>
          <div className="choice-grid" role="radiogroup" aria-label={t('module.kind')}>
            <button className={`choice${s.includeProvider ? ' on' : ''}`} role="radio" aria-checked={s.includeProvider} onClick={() => set('includeProvider', true)}>
              <b>{t('module.root')}</b><small>{t('module.rootHelp')}</small>
            </button>
            <button className={`choice${!s.includeProvider ? ' on' : ''}`} role="radio" aria-checked={!s.includeProvider} onClick={() => set('includeProvider', false)}>
              <b>{t('module.child')}</b><small>{t('module.childHelp')}</small>
            </button>
          </div>
        </section>

        <section className="card">
          <div className="card-title"><h3>{t('module.versions')}</h3></div>
          <div className="meta-grid">
            {providers.map((p) => <div className="meta-tile" key={p.id}><small>{t('module.providerV')}</small><b className="mono">{p.source} {p.version}</b></div>)}
            <div className="meta-tile"><small>required_version</small><b className="mono">&gt;= 1.5.0</b></div>
            <div className="meta-tile"><small>{t('module.schema')}</small><b className="mono">Terraform {providers[0].terraformVersion}</b></div>
            <div className="meta-tile"><small>{t('module.app')}</small><b className="mono">{APP_VERSION}</b></div>
            <div className="meta-tile"><small>{t('module.format')}</small><b className="mono">terraflow.project v{FORMAT_VERSION}</b></div>
          </div>
          <h4 className="section-title">{t('module.constraint')}</h4>
          <div className="choice-grid" role="radiogroup" aria-label={t('module.constraint')}>
            {(['exact', 'pessimistic'] as const).map((m) => (
              <button key={m} className={`choice${s.constraint === m ? ' on' : ''}`} role="radio" aria-checked={s.constraint === m} onClick={() => set('constraint', m)}>
                <b>{t(m === 'exact' ? 'module.exact' : 'module.pessimistic')} {providers.map((p) => <code key={p.id} className="mono">{p.local} = "{versionConstraint(p, m)}"</code>)}</b>
                <small>{t(m === 'exact' ? 'module.exactHelp' : 'module.pessimisticHelp')}</small>
              </button>
            ))}
          </div>
          <label className={`toggle lock-toggle${s.includeLock && s.includeProvider ? ' on' : ''}`}>
            <input type="checkbox" checked={s.includeLock} disabled={!s.includeProvider} onChange={(e) => set('includeLock', e.target.checked)} />
            <IconLock size={13} />{t('module.lock')}
          </label>
        </section>

        {PROVIDER_LIST.map((p) => (
          <section className="card" key={p.id}>
            <div className="card-title"><h3>{t('module.catalog')}</h3><span className="muted small">{p.name} · {p.source}</span></div>
            <p className="muted small" style={{ marginTop: 0 }}>{t('module.catalogHelp')}</p>
            <div className="catalog-list">
              {p.resources.map((r) => (
                <div className="catalog-item" key={r.type}>
                  <ResourceIcon def={r} size={30} />
                  <div><b>{l(r.label)}</b><small className="mono">{r.type}</small></div>
                  <span className="badge"><IconLock size={11} />{p.version}</span>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
