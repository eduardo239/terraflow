import { useMemo, useState, type ReactNode } from 'react'
import type { GeneratedFile } from '../core/generate'
import { downloadBlob } from '../core/storage'
import { t, useLocale } from '../i18n'
import { IconCheck, IconCopy, IconDownload, IconFile, IconLock } from './Icons'

const KEYWORDS = new Set(['resource', 'variable', 'output', 'provider', 'terraform', 'module', 'data', 'locals', 'required_providers'])

/** Tokenizes one line of HCL into React spans (no HTML strings involved). */
function highlightLine(line: string, inHeredoc: { tag: string | null }): ReactNode[] {
  if (inHeredoc.tag) {
    if (line.trim() === inHeredoc.tag) { inHeredoc.tag = null; return [<span key="h" className="tk-kw">{line}</span>] }
    return [<span key="h" className="tk-str">{line}</span>]
  }
  const out: ReactNode[] = []
  let i = 0
  let k = 0
  const push = (cls: string | null, text: string) => out.push(cls ? <span key={k++} className={cls}>{text}</span> : <span key={k++}>{text}</span>)
  while (i < line.length) {
    const rest = line.slice(i)
    let m: RegExpExecArray | null
    if (rest.startsWith('#') || rest.startsWith('//')) { push('tk-com', rest); break }
    if ((m = /^<<-?([A-Z0-9_]+)/.exec(rest))) { inHeredoc.tag = m[1]; push('tk-kw', m[0]); i += m[0].length; continue }
    if (rest[0] === '"') {
      let j = 1
      while (j < rest.length && rest[j] !== '"') j += rest[j] === '\\' ? 2 : 1
      push('tk-str', rest.slice(0, j + 1))
      i += j + 1
      continue
    }
    if ((m = /^-?\d+(\.\d+)?\b/.exec(rest))) { push('tk-num', m[0]); i += m[0].length; continue }
    if ((m = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(rest))) {
      const w = m[0]
      const after = rest.slice(w.length)
      const cls = w === 'true' || w === 'false' || w === 'null' ? 'tk-bool'
        : KEYWORDS.has(w) && /^\s*("|\{)/.test(after) ? 'tk-kw'
        : /^\s*=(?!=)/.test(after) ? 'tk-attr'
        : /^\s*\{/.test(after) ? 'tk-block'
        : /^(var|google_[a-z_]+)$/.test(w) ? 'tk-ref' : null
      push(cls, w)
      i += w.length
      continue
    }
    push(null, rest[0])
    i++
  }
  return out
}

export function Code({ text, lang = 'hcl' }: { text: string; lang?: GeneratedFile['lang'] }) {
  const lines = useMemo(() => {
    const state = { tag: null as string | null }
    return text.replace(/\n$/, '').split('\n').map((ln) => (lang === 'hcl' ? highlightLine(ln, state) : [ln]))
  }, [text, lang])
  return (
    <pre className="code" tabIndex={0}>
      {lines.map((parts, i) => (
        <div className="code-line" key={i}><span className="ln" aria-hidden>{i + 1}</span><code>{parts.length ? parts : ' '}</code></div>
      ))}
    </pre>
  )
}

export function CodeView({ files, moduleName }: { files: GeneratedFile[]; moduleName: string }) {
  useLocale()
  const [path, setPath] = useState('main.tf')
  const [copied, setCopied] = useState(false)
  const file = files.find((f) => f.path === path) ?? files[0]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(file.content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch { /* clipboard blocked */ }
  }
  return (
    <div className="code-view">
      <nav className="file-list" aria-label="files">
        <div className="file-root"><IconFile size={14} />{moduleName}/</div>
        {files.map((f) => (
          <button key={f.path} className="file-item" aria-pressed={f.path === file.path} onClick={() => setPath(f.path)}>
            {f.path === '.terraform.lock.hcl' ? <IconLock size={13} /> : <IconFile size={13} />}
            <span>{f.path}</span>
            <small>{f.content.split('\n').length - 1}</small>
          </button>
        ))}
      </nav>
      <div className="code-main">
        <div className="code-head">
          <b className="mono">{file.path}</b>
          <span className="spacer" />
          <button className="btn sm" onClick={copy}>{copied ? <IconCheck size={14} /> : <IconCopy size={14} />}{t(copied ? 'code.copied' : 'code.copy')}</button>
          <button className="btn sm" onClick={() => downloadBlob(file.path, file.content, 'text/plain')}><IconDownload size={14} />{t('code.download')}</button>
        </div>
        <div className="code-scroll"><Code text={file.content} lang={file.lang} /></div>
      </div>
    </div>
  )
}
