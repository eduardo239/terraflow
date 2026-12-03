import { useMemo, useState } from 'react'
import { docsUrl, fieldAt, providerOf, resourceDef } from '../catalog'
import type { Issue } from '../catalog/types'
import { resourceHcl } from '../core/generate'
import { LOCAL_NAME, type Project, type Resource } from '../core/project'
import { l, t, useLocale } from '../i18n'
import { Code } from './CodeView'
import { FieldList, type FieldCtx } from './Fields'
import { IconAlert, IconCopy, IconExternal, IconTrash, IconX } from './Icons'
import { ResourceIcon } from './ResourceIcon'

interface Props {
  project: Project
  resource: Resource
  issues: Issue[]
  onChange: (r: Resource) => void
  onDelete: (id: string) => void
  onDuplicate: (r: Resource) => void
  onClose: () => void
}

export function Inspector({ project, resource: r, issues, onChange, onDelete, onDuplicate, onClose }: Props) {
  useLocale()
  const def = resourceDef(r.type)!
  const provider = providerOf(project.provider.id)
  const [confirm, setConfirm] = useState(false)
  const mine = issues.filter((i) => i.resource === r.id)

  const ctx: FieldCtx = useMemo(() => {
    const errors: FieldCtx['errors'] = new Map()
    for (const i of mine) {
      if (!i.path) continue
      const list = errors.get(i.path) ?? []
      list.push({ severity: i.severity, text: l(i.msg) })
      errors.set(i.path, list)
    }
    return { project, provider, type: r.type, errors }
  }, [project, provider, r.type, mine])

  // Issues that are not shown next to a visible field go to the top.
  const general = mine.filter((i) => !i.path || i.path === '$name' || !fieldAt(def, i.path))
  const nameMsgs = mine.filter((i) => i.path === '$name')
  const code = useMemo(() => resourceHcl(project, r), [project, r])

  return (
    <aside className="drawer inspector" aria-label={l(def.label)}>
      <div className="drawer-head">
        <ResourceIcon def={def} size={30} />
        <div className="insp-title">
          <h3>{l(def.label)}</h3>
          <small className="mono">{r.type}</small>
        </div>
        <button className="btn ghost icon" onClick={onClose} aria-label={t('close')} title={t('close')}><IconX /></button>
      </div>
      <div className="drawer-body form">
        {general.filter((i) => i.path !== '$name').map((i, k) => (
          <div key={k} className={`insp-issue ${i.severity}`}><IconAlert size={14} /><span>{l(i.msg)}</span></div>
        ))}
        <div className={`field${nameMsgs.length ? ' invalid' : ''}`}>
          <div className="f-label"><label htmlFor="local-name">{t('insp.localName')}<span className="req" aria-hidden> *</span></label></div>
          <input
            id="local-name"
            className="input mono"
            value={r.name}
            spellCheck={false}
            maxLength={63}
            onChange={(e) => onChange({ ...r, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })}
          />
          <p className="f-help">{t('insp.localNameHelp', { addr: `${r.type}.${LOCAL_NAME.test(r.name) ? r.name : '…'}` })}</p>
          {nameMsgs.map((m, k) => <p key={k} className="f-msg error">{l(m.msg)}</p>)}
        </div>
        <FieldList fields={def.fields} values={r.values} onChange={(values) => onChange({ ...r, values })} path={[]} ctx={ctx} />
        <details className="advanced code-preview">
          <summary>{t('insp.code')}</summary>
          <Code text={code} />
        </details>
      </div>
      <div className="drawer-foot">
        <a className="btn sm ghost" href={docsUrl(provider, def)} target="_blank" rel="noopener noreferrer"><IconExternal size={14} />{t('insp.docs', { v: provider.version })}</a>
        <span className="spacer" />
        <button className="btn sm" onClick={() => onDuplicate(r)}><IconCopy size={14} />{t('insp.duplicate')}</button>
        {confirm ? (
          <span className="confirm">
            <button className="btn sm danger" onClick={() => onDelete(r.id)}>{t('insp.delete')}</button>
            <button className="btn sm ghost" onClick={() => setConfirm(false)}>{t('cancel')}</button>
          </span>
        ) : (
          <button className="btn sm ghost danger-text" onClick={() => setConfirm(true)} title={t('insp.confirmDelete', { name: r.name })}><IconTrash size={14} />{t('insp.delete')}</button>
        )}
      </div>
    </aside>
  )
}
