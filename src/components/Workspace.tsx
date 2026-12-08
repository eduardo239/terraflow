import { lazy, Suspense, useMemo, useState } from 'react'
import { AGENT_ENABLED } from '../agent/config'
import type { L10n } from '../catalog/types'
import { generate } from '../core/generate'
import { buildGraph } from '../core/graph'
import { createResource, MODULE_NAME, removeResource, serializeProject, uniqueName, usedProviders, type Project, type Resource } from '../core/project'
import { downloadBlob } from '../core/storage'
import { validate } from '../core/validate'
import { zip } from '../core/zip'
import { l, t, useLocale } from '../i18n'
import { CodeView } from './CodeView'
import { DiagramView } from './DiagramView'
import { IconAlert, IconCode, IconDownload, IconGraph, IconLock, IconSave, IconSettings, IconSparkle, IconX, Logo } from './Icons'
import { Inspector } from './Inspector'
import { ModuleView } from './ModuleView'
import { ProblemsView } from './ProblemsView'

// Loaded on first use: keeps the Anthropic SDK out of the initial bundle.
const AgentPanel = lazy(() => import('./AgentPanel').then((m) => ({ default: m.AgentPanel })))

type TabId = 'diagram' | 'code' | 'problems' | 'module'

interface Props {
  project: Project
  onChange: (p: Project) => void
  onClose: () => void
  topActions: React.ReactNode
  notes: L10n[]
  onDismissNotes: () => void
}

export function Workspace({ project, onChange, onClose, topActions, notes, onDismissNotes }: Props) {
  useLocale()
  const [tab, setTab] = useState<TabId>('diagram')
  const [selected, setSelected] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const [nameDraft, setNameDraft] = useState(project.name)
  // Mounted on first open and then only hidden, so the conversation and draft survive closing the panel.
  const [agentOpen, setAgentOpen] = useState(false)
  const [agentUsed, setAgentUsed] = useState(false)
  const toggleAgent = () => { setAgentUsed(true); setAgentOpen((o) => !o) }
  const providers = usedProviders(project)

  const graph = useMemo(() => buildGraph(project), [project])
  const issues = useMemo(() => validate(project), [project])
  const files = useMemo(() => generate(project), [project])
  const errors = issues.filter((i) => i.severity === 'error').length
  const warnings = issues.length - errors
  const sel = project.resources.find((r) => r.id === selected) ?? null

  const add = (type: string) => {
    const r = createResource(project, type)
    onChange({ ...project, resources: [...project.resources, r] })
    setSelected(r.id)
    setFocus({ id: r.id, n: Date.now() })
    setTab('diagram')
  }
  const update = (r: Resource) => onChange({ ...project, resources: project.resources.map((x) => (x.id === r.id ? r : x)) })
  const remove = (id: string) => { onChange(removeResource(project, id)); setSelected(null) }
  const duplicate = (r: Resource) => {
    const copy = createResource(project, r.type)
    const name = uniqueName(project, r.name.replace(/_\d+$/, ''))
    const gcp = typeof r.values.name === 'string' ? `${r.values.name}-copy`.slice(0, 63) : undefined
    const tags = r.values.tags as Record<string, string> | undefined
    const tag = tags?.Name ? { tags: { ...tags, Name: `${tags.Name}-copy` } } : {}
    const dup = { ...copy, name, values: { ...structuredClone(r.values), ...(gcp ? { name: gcp } : {}), ...tag } }
    onChange({ ...project, resources: [...project.resources, dup] })
    setSelected(dup.id)
  }
  const goTo = (id: string) => { setTab('diagram'); setSelected(id); setFocus({ id, n: Date.now() }) }

  const commitName = () => {
    const v = nameDraft.trim().toLowerCase()
    if (MODULE_NAME.test(v)) onChange({ ...project, name: v })
    else setNameDraft(project.name)
  }

  const downloadZip = () => {
    const data = zip(files.map((f) => ({ path: `${project.name}/${f.path}`, content: f.content })))
    downloadBlob(`${project.name}.zip`, data, 'application/zip')
  }
  const saveProject = () => downloadBlob(`${project.name}.terraflow.json`, serializeProject(project), 'application/json')

  const tabs: { id: TabId; label: string; icon: React.ReactNode; count?: number; alert?: boolean }[] = [
    { id: 'diagram', label: t('tab.diagram'), icon: <IconGraph />, count: project.resources.length },
    { id: 'code', label: t('tab.code'), icon: <IconCode />, count: files.length },
    { id: 'problems', label: t('tab.problems'), icon: <IconAlert />, count: issues.length, alert: errors > 0 },
    { id: 'module', label: t('tab.module'), icon: <IconSettings /> },
  ]

  return (
    <div className="shell">
      <header className="topbar">
        <div className="file-title">
          <span className="brand-mark" aria-hidden><Logo size={15} /></span>
          <div className="module-title">
            <input
              className="name-input"
              value={nameDraft}
              aria-label={t('top.moduleName')}
              title={t('top.moduleName')}
              spellCheck={false}
              maxLength={63}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setNameDraft(project.name); (e.target as HTMLInputElement).blur() } }}
            />
            <small>{providers.map((p) => p.name).join(' + ')} · {t('app.tagline')}</small>
          </div>
          {providers.map((p) => <span key={p.id} className="badge" title={`${p.source} ${p.version}`}><IconLock size={12} />{p.local} {p.version}</span>)}
        </div>
        <div className="stats">
          <span><b>{project.resources.length}</b> {t('stats.resources')}</span>
          <span><b>{graph.edges.length}</b> {t('stats.links')}</span>
          {errors > 0 && <span className="stat-bad"><b>{errors}</b> {t('health.bad').toLowerCase()}</span>}
        </div>
        {AGENT_ENABLED && (
          <button className={`btn sm${agentOpen ? ' primary' : ''}`} onClick={toggleAgent} aria-pressed={agentOpen} title={t('agent.open')}>
            <IconSparkle size={14} /><span className="hide-sm">{t('agent.open')}</span>
          </button>
        )}
        <button className="btn sm" onClick={saveProject} title={t('top.save')}><IconSave size={14} /><span className="hide-sm">{t('top.save')}</span></button>
        <button className="btn sm primary" onClick={downloadZip}><IconDownload size={14} /><span className="hide-sm">{t('top.download')}</span></button>
        {topActions}
        <button className="btn ghost icon" onClick={onClose} aria-label={t('top.close')} title={t('top.close')}><IconX /></button>
      </header>
      <nav className="tabs" role="tablist">
        {tabs.map((tb) => (
          <button key={tb.id} role="tab" className="tab" aria-selected={tab === tb.id} onClick={() => setTab(tb.id)}>
            {tb.icon}{tb.label}{tb.count !== undefined && <span className={`count${tb.alert ? ' alert' : ''}`}>{tb.count}</span>}
          </button>
        ))}
      </nav>
      {notes.map((n, i) => (
        <div className="notice" key={i}><IconAlert size={16} /><span>{l(n)}</span><button className="btn sm ghost" onClick={onDismissNotes}>{t('ok')}</button></div>
      ))}
      <div className="content">
        {tab === 'diagram' && (
          <>
            <DiagramView project={project} graph={graph} issues={issues} selected={selected} onSelect={setSelected} onAdd={add} focus={focus} />
            {sel && !agentOpen && <Inspector key={sel.id} project={project} resource={sel} issues={issues} onChange={update} onDelete={remove} onDuplicate={duplicate} onClose={() => setSelected(null)} />}
          </>
        )}
        {tab === 'code' && <CodeView files={files} moduleName={project.name} />}
        {tab === 'problems' && <ProblemsView project={project} issues={issues} errors={errors} warnings={warnings} onGo={goTo} />}
        {tab === 'module' && <ModuleView project={project} onChange={(p) => { onChange(p); setNameDraft(p.name) }} />}
        {AGENT_ENABLED && agentUsed && (
          <div className="agent-host" hidden={!agentOpen}>
            <Suspense fallback={<aside className="drawer"><div className="empty"><div className="spinner" /></div></aside>}>
              <AgentPanel project={project} onApply={(p) => { onChange(p); setNameDraft(p.name); setSelected(null) }} onClose={() => setAgentOpen(false)} />
            </Suspense>
          </div>
        )}
      </div>
    </div>
  )
}
