import type { Project } from '../core/project'

export interface DraftDiff {
  added: { id: string; name: string; type: string }[]
  removed: { id: string; name: string; type: string }[]
  changed: { id: string; name: string; type: string; attrs: string[]; renamedFrom?: string }[]
  settings: string[]
  renamedModule?: { from: string; to: string }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What the agent's draft changes compared with the project it started from. */
export function diffProjects(base: Project, draft: Project): DraftDiff {
  const before = new Map(base.resources.map((r) => [r.id, r]))
  const after = new Map(draft.resources.map((r) => [r.id, r]))
  const pick = (r: { id: string; name: string; type: string }) => ({ id: r.id, name: r.name, type: r.type })
  const changed: DraftDiff['changed'] = []
  for (const r of draft.resources) {
    const old = before.get(r.id)
    if (!old) continue
    const keys = [...new Set([...Object.keys(old.values), ...Object.keys(r.values)])]
    const attrs = keys.filter((k) => !same(old.values[k], r.values[k])).sort()
    if (attrs.length || old.name !== r.name) changed.push({ ...pick(r), attrs, ...(old.name !== r.name ? { renamedFrom: old.name } : {}) })
  }
  return {
    added: draft.resources.filter((r) => !before.has(r.id)).map(pick),
    removed: base.resources.filter((r) => !after.has(r.id)).map(pick),
    changed,
    settings: (Object.keys(draft.settings) as (keyof Project['settings'])[]).filter((k) => !same(base.settings[k], draft.settings[k])),
    ...(base.name !== draft.name ? { renamedModule: { from: base.name, to: draft.name } } : {}),
  }
}

export function isEmptyDiff(d: DraftDiff): boolean {
  return !d.added.length && !d.removed.length && !d.changed.length && !d.settings.length && !d.renamedModule
}
