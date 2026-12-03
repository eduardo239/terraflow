import { fieldAt, resourceDef } from '../catalog'
import type { Issue } from '../catalog/types'
import type { Project } from '../core/project'
import { l, t, useLocale } from '../i18n'
import { IconAlert, IconCheck, IconChevron } from './Icons'
import { ResourceIcon } from './ResourceIcon'

interface Props { project: Project; issues: Issue[]; errors: number; warnings: number; onGo: (id: string) => void }

export function ProblemsView({ project, issues, errors, warnings, onGo }: Props) {
  useLocale()
  if (!issues.length) {
    return <div className="scroll-pane"><div className="page"><div className="empty-card ok-card"><IconCheck size={26} /><p>{t('problems.none')}</p></div></div></div>
  }
  const groups = new Map<string, Issue[]>()
  for (const i of issues) {
    const k = i.resource ?? ''
    groups.set(k, [...(groups.get(k) ?? []), i])
  }
  return (
    <div className="scroll-pane">
      <div className="page">
        <div className="problem-summary">
          <span className="pill bad">{t('problems.errors', { n: errors })}</span>
          <span className="pill warn">{t('problems.warnings', { n: warnings })}</span>
          {errors > 0 && <span className="muted small">{t('problems.blocking')}</span>}
        </div>
        {[...groups].map(([id, list]) => {
          const r = project.resources.find((x) => x.id === id)
          const def = r ? resourceDef(r.type) : undefined
          return (
            <section className="card problem-card" key={id || 'module'}>
              <button className="problem-head" onClick={() => r && onGo(r.id)} disabled={!r}>
                {def && <ResourceIcon def={def} size={26} />}
                <b>{r ? r.name : t('problems.module')}</b>
                {r && <span className="mono muted small">{r.type}</span>}
                <span className="spacer" />
                {r && <IconChevron size={15} />}
              </button>
              <ul className="problem-list">
                {list.map((i, k) => {
                  const f = def && i.path && i.path !== '$name' ? fieldAt(def, i.path) : undefined
                  return (
                    <li key={k} className={i.severity}>
                      <IconAlert size={14} />
                      <span>{f && <b>{l(f.label)}: </b>}{l(i.msg)}</span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}
