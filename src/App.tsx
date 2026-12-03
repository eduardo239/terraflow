import { useCallback, useEffect, useRef, useState } from 'react'
import type { L10n } from './catalog/types'
import { IconAlert, IconMoon, IconSun, IconUpload } from './components/Icons'
import { Landing } from './components/Landing'
import { LanguagePicker } from './components/LanguagePicker'
import { Workspace } from './components/Workspace'
import { emptyProject, parseProject, UserError, type Project } from './core/project'
import { loadSaved, save } from './core/storage'
import { l, t, useLocale } from './i18n'

type Theme = 'light' | 'dark'

function storedTheme(): Theme | null {
  try {
    const v = localStorage.getItem('terraflow-theme') ?? localStorage.getItem('terranow-theme')
    return v === 'light' || v === 'dark' ? v : null
  } catch { return null }
}

export function App() {
  useLocale()
  const [project, setProject] = useState<Project | null>(null)
  const [saved, setSaved] = useState<Project | null>(loadSaved)
  const [error, setError] = useState<L10n | null>(null)
  const [notes, setNotes] = useState<L10n[]>([])
  const [theme, setTheme] = useState<Theme | null>(storedTheme)
  const [dragOver, setDragOver] = useState(false)
  const dragDepth = useRef(0)

  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme
    else delete document.documentElement.dataset.theme
  }, [theme])

  // Autosave (debounced) so a reload never loses work.
  useEffect(() => {
    if (!project) return
    const h = setTimeout(() => save(project), 300)
    return () => clearTimeout(h)
  }, [project])

  useEffect(() => {
    document.title = project ? `${project.name} · Terraflow` : 'Terraflow'
  }, [project])

  const systemDark = typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = theme ? theme === 'dark' : systemDark
  const toggleTheme = () => {
    const next: Theme = isDark ? 'light' : 'dark'
    setTheme(next)
    try { localStorage.setItem('terraflow-theme', next) } catch { /* ignore */ }
  }
  const topActions = (
    <div className="top-actions">
      <LanguagePicker />
      <button className="btn ghost icon" onClick={toggleTheme} aria-label={t(isDark ? 'theme.light' : 'theme.dark')} title={t(isDark ? 'theme.light' : 'theme.dark')}>
        {isDark ? <IconSun /> : <IconMoon />}
      </button>
    </div>
  )

  const open = useCallback((p: Project, n: L10n[] = []) => {
    setError(null)
    setNotes(n)
    setProject(p)
  }, [])

  const importFile = useCallback(async (file: File) => {
    try {
      if (file.size > 2_000_000) throw new UserError({ pt: 'Arquivo grande demais (máx. 2 MB).', en: 'File too large (max 2 MB).' })
      const parsed = parseProject(await file.text())
      open(parsed.project, parsed.notes)
    } catch (e) {
      setError(e instanceof UserError ? e.l10n : { pt: `Erro ao ler o arquivo: ${(e as Error).message}`, en: `Could not read the file: ${(e as Error).message}` })
    }
  }, [open])

  // Drop a project file anywhere to open it.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    const enter = (e: DragEvent) => { if (hasFiles(e)) { dragDepth.current++; setDragOver(true) } }
    const leave = () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragOver(false) }
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      dragDepth.current = 0
      setDragOver(false)
      const f = e.dataTransfer?.files[0]
      if (f) importFile(f)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [importFile])

  const close = () => {
    if (project) save(project)
    setSaved(project)
    setProject(null)
    setNotes([])
  }

  return (
    <>
      {project ? (
        <Workspace project={project} onChange={setProject} onClose={close} topActions={topActions} notes={notes} onDismissNotes={() => setNotes([])} />
      ) : (
        <Landing
          saved={saved}
          onNew={() => open(emptyProject())}
          onOpen={open}
          onImport={importFile}
          error={error ? l(error) : null}
          topActions={topActions}
        />
      )}
      {project && error && (
        <div className="overlay" onClick={() => setError(null)}>
          <div className="overlay-card" role="alertdialog">
            <IconAlert size={22} />
            <strong style={{ display: 'block', marginTop: 6 }}>{t('error.title')}</strong>
            <p className="muted">{l(error)}</p>
            <button className="btn" onClick={() => setError(null)}>{t('ok')}</button>
          </div>
        </div>
      )}
      {dragOver && (
        <div className="overlay">
          <div className="overlay-card drop-target"><IconUpload size={30} /><h2 style={{ margin: '10px 0 0' }}>{t('drop.release')}</h2></div>
        </div>
      )}
    </>
  )
}
