import { parseProject, serializeProject, type Project } from './project'

const KEY = 'terraflow-project'
const LEGACY_KEY = 'terranow-project'

/** Last project, re-validated like any imported file. */
export function loadSaved(): Project | null {
  try {
    const s = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY)
    return s ? parseProject(s).project : null
  } catch {
    return null
  }
}

export function save(p: Project) {
  try { localStorage.setItem(KEY, serializeProject(p)) } catch { /* quota or disabled storage */ }
}

export function downloadBlob(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
