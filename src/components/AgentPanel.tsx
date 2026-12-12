import Anthropic from '@anthropic-ai/sdk'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AGENT_MODELS, DEFAULT_MODEL, devApiKey, MAX_TURNS, type AgentModel } from '../agent/config'
import { diffProjects, isEmptyDiff } from '../agent/diff'
import { forgetKey, getKey, hasSavedKey, KEY_FORMAT, maskKey, saveKey, setKey, subscribeKey, unlockKey } from '../agent/keyStore'
import { AgentRunError, runAgent, sdkSender, type AgentEvent, type StopReason } from '../agent/loop'
import type { Project } from '../core/project'
import { t, useLocale, type Key } from '../i18n'
import { IconAlert, IconCheck, IconLock, IconSparkle, IconTrash, IconX } from './Icons'

// Local testing only: .env.development.local. Always undefined in production builds.
const DEV_KEY = devApiKey()
if (DEV_KEY && !getKey() && KEY_FORMAT.test(DEV_KEY)) setKey(DEV_KEY)

type LogItem =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; text: string; ok: boolean }
  | { kind: 'notice'; text: string; bad?: boolean }

interface Props {
  project: Project
  onApply: (p: Project) => void
  onClose: () => void
}

const STOP_MSG: Record<Exclude<StopReason, 'done'>, Key> = {
  max_turns: 'agent.stop.maxTurns',
  refusal: 'agent.stop.refusal',
  max_tokens: 'agent.stop.maxTokens',
  aborted: 'agent.stop.aborted',
}

function errorText(e: unknown): string {
  if (e instanceof AgentRunError) return errorText(e.cause)
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return t('agent.err.auth')
  if (e instanceof Anthropic.RateLimitError) return t('agent.err.rate')
  if (e instanceof Anthropic.BadRequestError) return t('agent.err.request', { msg: e.message.slice(0, 300) })
  if (e instanceof Anthropic.APIConnectionError) return t('agent.err.network')
  if (e instanceof Anthropic.APIError) return t('agent.err.api', { status: String(e.status ?? '?') })
  return t('agent.err.unknown')
}

export function AgentPanel({ project, onApply, onClose }: Props) {
  useLocale()
  const apiKey = useSyncExternalStore(subscribeKey, getKey, getKey)
  const [model, setModel] = useState<AgentModel>(DEFAULT_MODEL)
  const [log, setLog] = useState<LogItem[]>([])
  const [history, setHistory] = useState<Anthropic.Beta.BetaMessageParam[]>([])
  const [base, setBase] = useState<Project | null>(null)
  const [draft, setDraft] = useState<Project | null>(null)
  const [input, setInput] = useState('')
  const [running, setRunning] = useState(false)
  const abort = useRef<AbortController | null>(null)
  /** Bumped by reset(): a run that started before it must not write its result back. */
  const generation = useRef(0)
  const logEnd = useRef<HTMLDivElement>(null)

  useEffect(() => { logEnd.current?.scrollIntoView({ block: 'end' }) }, [log])
  useEffect(() => () => abort.current?.abort(), [])

  const diff = useMemo(() => (base && draft ? diffProjects(base, draft) : null), [base, draft])
  const stale = !!base && base !== project

  const push = (item: LogItem) => setLog((l) => [...l, item])

  const send = async () => {
    const prompt = input.trim()
    if (!prompt || running || !apiKey) return
    setInput('')
    push({ kind: 'user', text: prompt })
    const start = draft ?? project
    if (!draft) setBase(project)
    const ctrl = new AbortController()
    abort.current = ctrl
    const gen = generation.current
    const current = () => gen === generation.current
    setRunning(true)
    try {
      const res = await runAgent({
        send: sdkSender(apiKey),
        model,
        draft: start,
        history,
        prompt,
        maxTurns: MAX_TURNS,
        signal: ctrl.signal,
        onEvent: (e: AgentEvent) => {
          if (!current()) return
          if (e.kind === 'text') push({ kind: 'assistant', text: e.text })
          else if (e.kind === 'tool') push({ kind: 'tool', text: e.summary, ok: e.ok })
          else push({ kind: 'notice', text: t('agent.fallback', { from: e.from, to: e.to }) })
        },
      })
      if (!current()) return
      setHistory(res.history)
      setDraft(res.draft)
      if (res.stop !== 'done') push({ kind: 'notice', text: t(STOP_MSG[res.stop]), bad: res.stop !== 'aborted' })
    } catch (e) {
      if (!current()) return
      // Keep what the run did before the failure: the tools already shown in the log stay in the draft.
      if (e instanceof AgentRunError) {
        setHistory(e.partial.history)
        setDraft(e.partial.draft)
      }
      push({ kind: 'notice', text: errorText(e), bad: true })
    } finally {
      if (abort.current === ctrl) abort.current = null
      if (current()) setRunning(false)
    }
  }

  const discard = () => { setDraft(null); setBase(null) }
  const apply = () => {
    if (!draft || stale) return
    onApply(draft)
    setDraft(null)
    setBase(null)
    push({ kind: 'notice', text: t('agent.applied') })
  }
  const reset = () => {
    generation.current++
    abort.current?.abort()
    abort.current = null
    setRunning(false)
    setLog([])
    setHistory([])
    discard()
  }

  return (
    <aside className="drawer agent" aria-label={t('agent.title')}>
      <div className="drawer-head">
        <IconSparkle size={16} />
        <h3>{t('agent.title')}</h3>
        {apiKey && (
          <select className="agent-model" value={model} onChange={(e) => setModel(e.target.value as AgentModel)} disabled={running} aria-label={t('agent.model')}>
            {AGENT_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        )}
        <button className="btn ghost icon" onClick={onClose} aria-label={t('close')} title={t('close')}><IconX /></button>
      </div>

      {!apiKey ? (
        <KeySetup />
      ) : (
        <>
          <div className="drawer-body agent-log" aria-live="polite">
            {!log.length && <p className="agent-hint">{t('agent.hint')}</p>}
            {log.map((m, i) => (
              <div key={i} className={`agent-msg ${m.kind === 'notice' ? 'note' : m.kind}${m.kind === 'tool' && !m.ok ? ' failed' : ''}${m.kind === 'notice' && m.bad ? ' bad' : ''}`}>
                {m.kind === 'tool' ? <span className="mono">{m.ok ? '✓' : '✗'} {m.text}</span> : m.text}
              </div>
            ))}
            {running && (
              <div className="agent-working" role="status">
                <span className="agent-typing" aria-hidden><i /><i /><i /></span>
                {t('agent.working')}
              </div>
            )}
            <div ref={logEnd} />
          </div>

          {diff && !isEmptyDiff(diff) && !running && (
            <div className="agent-review">
              <strong>{t('agent.review')}</strong>
              <ul>
                {diff.renamedModule && <li>{t('agent.diff.module', { from: diff.renamedModule.from, to: diff.renamedModule.to })}</li>}
                {diff.added.map((r) => <li key={r.id} className="add">+ <span className="mono">{r.type}.{r.name}</span></li>)}
                {diff.removed.map((r) => <li key={r.id} className="del">− <span className="mono">{r.type}.{r.name}</span></li>)}
                {diff.changed.map((r) => (
                  <li key={r.id} className="mod">~ <span className="mono">{r.type}.{r.name}</span>{r.renamedFrom && ` (${r.renamedFrom})`}{r.attrs.length > 0 && <small> {r.attrs.join(', ')}</small>}</li>
                ))}
                {diff.settings.length > 0 && <li className="mod">~ {t('agent.diff.settings')}: <small>{diff.settings.join(', ')}</small></li>}
              </ul>
              {stale && <p className="f-msg warning">{t('agent.stale')}</p>}
              <div className="agent-review-actions">
                <button className="btn sm primary" onClick={apply} disabled={stale}><IconCheck size={14} />{t('agent.apply')}</button>
                <button className="btn sm ghost" onClick={discard}>{t('agent.discard')}</button>
              </div>
            </div>
          )}

          <div className="agent-input">
            <textarea
              className="input"
              rows={3}
              value={input}
              maxLength={8000}
              placeholder={t('agent.placeholder')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() } }}
              disabled={running}
            />
            <div className="agent-input-actions">
              <span className="muted small" title={t('agent.keyActive')}><IconLock size={12} /> {maskKey(apiKey)}</span>
              <button className="btn sm ghost" onClick={reset} disabled={running || !log.length} title={t('agent.newChat')}>{t('agent.newChat')}</button>
              <button className="btn sm ghost danger-text" onClick={() => { reset(); forgetKey() }} title={t('agent.forget')}><IconTrash size={14} /></button>
              <span className="spacer" />
              {running
                ? <button className="btn sm" onClick={() => abort.current?.abort()}>{t('agent.stop')}</button>
                : <button className="btn sm primary" onClick={send} disabled={!input.trim()}>{t('agent.send')}</button>}
            </div>
          </div>
        </>
      )}
    </aside>
  )
}

function KeySetup() {
  const saved = hasSavedKey()
  const [key, setKeyInput] = useState('')
  const [remember, setRemember] = useState(false)
  const [pass, setPass] = useState('')
  const [err, setErr] = useState<Key | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    const k = key.trim()
    if (!KEY_FORMAT.test(k)) { setErr('agent.key.invalid'); return }
    if (remember && pass.length < 8) { setErr('agent.key.passShort'); return }
    setBusy(true)
    try {
      // Save before activating: setKey swaps this form for the chat, which would hide a save error.
      if (remember) await saveKey(pass, undefined, k)
    } catch {
      setErr('agent.key.saveFailed')
      setBusy(false)
      return
    }
    setBusy(false)
    setKey(k)
  }

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const ok = await unlockKey(pass)
    setBusy(false)
    if (!ok) setErr('agent.key.wrongPass')
  }

  return (
    <div className="drawer-body agent-setup">
      <div className="agent-privacy">
        <IconAlert size={16} />
        <p>{t('agent.privacy')}</p>
      </div>
      {saved ? (
        <form onSubmit={unlock} className="agent-form">
          <label htmlFor="agent-pass">{t('agent.key.unlock')}</label>
          <input id="agent-pass" className="input" type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
          {err && <p className="f-msg error">{t(err)}</p>}
          <div className="agent-review-actions">
            <button className="btn sm primary" type="submit" disabled={busy || !pass}>{t('agent.key.unlockBtn')}</button>
            <button className="btn sm ghost danger-text" type="button" onClick={() => forgetKey()}>{t('agent.forget')}</button>
          </div>
        </form>
      ) : (
        <form onSubmit={submit} className="agent-form">
          <label htmlFor="agent-key">{t('agent.key.label')}</label>
          <input
            id="agent-key"
            className="input mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="sk-ant-…"
            value={key}
            onChange={(e) => setKeyInput(e.target.value)}
          />
          <p className="f-help">{t('agent.key.help')}</p>
          <label className="agent-check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            {t('agent.key.remember')}
          </label>
          {remember && (
            <>
              <input className="input" type="password" autoComplete="new-password" placeholder={t('agent.key.passphrase')} value={pass} onChange={(e) => setPass(e.target.value)} aria-label={t('agent.key.passphrase')} />
              <p className="f-help">{t('agent.key.rememberHelp')}</p>
            </>
          )}
          {err && <p className="f-msg error">{t(err)}</p>}
          <button className="btn sm primary" type="submit" disabled={busy || !key}>{t('agent.key.use')}</button>
        </form>
      )}
    </div>
  )
}
