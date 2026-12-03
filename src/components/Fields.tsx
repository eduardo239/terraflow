import { useId, useState } from 'react'
import { officialDescription, resourceDef } from '../catalog'
import { isRef, isRefList, isVar, type BlockItem, type RefItem, type FieldDef, type ProviderDef, type RefTarget, type ResourceLike, type Value, type Values } from '../catalog/types'
import { defaultValues, type Project } from '../core/project'
import { l, t } from '../i18n'
import { IconInfo, IconPlus, IconTrash, IconX } from './Icons'

export interface FieldCtx {
  project: Project
  provider: ProviderDef
  type: string
  /** Issue messages by dotted path. */
  errors: Map<string, { severity: 'error' | 'warning'; text: string }[]>
}

interface ListProps { fields: FieldDef[]; values: Values; onChange: (v: Values) => void; path: string[]; ctx: FieldCtx }

/** Renders fields; advanced ones go into a collapsible section. */
export function FieldList({ fields, values, onChange, path, ctx }: ListProps) {
  const basic = fields.filter((f) => !f.advanced)
  const advanced = fields.filter((f) => f.advanced)
  const set = (attr: string, v: Value) => {
    const next = { ...values }
    if (v === undefined) delete next[attr]
    else next[attr] = v
    onChange(next)
  }
  const render = (f: FieldDef) => <Field key={f.attr} field={f} value={values[f.attr]} onChange={(v) => set(f.attr, v)} path={[...path, f.attr]} ctx={ctx} />
  const advSet = advanced.some((f) => values[f.attr] !== undefined)
  return (
    <>
      {basic.map(render)}
      {advanced.length > 0 && (
        <details className="advanced" open={advSet || undefined}>
          <summary>{t('insp.advanced')} <span className="count">{advanced.length}</span></summary>
          {advanced.map(render)}
        </details>
      )}
    </>
  )
}

interface FieldProps { field: FieldDef; value: Value; onChange: (v: Value) => void; path: string[]; ctx: FieldCtx }

function Field({ field: f, value, onChange, path, ctx }: FieldProps) {
  const id = useId()
  const key = path.join('.')
  const msgs = ctx.errors.get(key) ?? []
  const schemaPath = path.filter((p) => !/^\d+$/.test(p))
  const official = officialDescription(ctx.provider, ctx.type, schemaPath)

  if (f.kind === 'block') return <BlockInput field={f} value={value as BlockItem[] | undefined} onChange={onChange} path={path} ctx={ctx} msgs={msgs} />

  const label = (
    <div className="f-label">
      <label htmlFor={id}>{l(f.label)}{f.required && <span className="req" aria-hidden> *</span>}</label>
      <code className="f-attr">{f.attr}</code>
      {official && <span className="f-info" title={`${t('insp.official')}: ${official}`} aria-label={official}><IconInfo size={13} /></span>}
    </div>
  )
  const help = f.help ? <p className="f-help">{l(f.help)}</p> : null
  const errs = msgs.map((m, i) => <p key={i} className={`f-msg ${m.severity}`}>{m.text}</p>)
  return (
    <div className={`field${msgs.some((m) => m.severity === 'error') ? ' invalid' : ''}`}>
      {label}
      <Input id={id} field={f} value={value} onChange={onChange} ctx={ctx} />
      {help}
      {errs}
    </div>
  )
}

function Input({ id, field: f, value, onChange, ctx }: { id: string; field: Exclude<FieldDef, { kind: 'block' }>; value: Value; onChange: (v: Value) => void; ctx: FieldCtx }) {
  const listId = `${id}-list`
  switch (f.kind) {
    case 'string': {
      const linked = isRef(value) && f.ref ? ctx.project.resources.find((r) => r.id === value.$ref) : undefined
      if (isRef(value) || linked) {
        return (
          <div className="f-row">
            <input id={id} className="input bound" disabled value={linked ? refLabel(f.ref!, linked) : '?'} />
            <button type="button" className="btn ghost icon sm" onClick={() => onChange(undefined)} aria-label={t('field.removeItem')} title={t('field.removeItem')}><IconX size={13} /></button>
          </div>
        )
      }
      const bound = isVar(value)
      const refTargets = f.ref ? ctx.project.resources.filter((r) => f.ref!.targets.includes(r.type)) : []
      return (
        <div className="f-row">
          {f.multiline && !bound ? (
            <textarea id={id} className="input mono" rows={5} value={typeof value === 'string' ? value : ''} placeholder={f.placeholder} spellCheck={false} maxLength={65536} onChange={(e) => onChange(e.target.value || undefined)} />
          ) : (
            <input
              id={id}
              className={`input${bound ? ' bound' : ''}`}
              value={bound ? `var.${value.$var}` : typeof value === 'string' ? value : ''}
              disabled={bound}
              placeholder={f.placeholder}
              list={f.suggestions ? listId : undefined}
              spellCheck={false}
              maxLength={1024}
              onChange={(e) => onChange(e.target.value || undefined)}
            />
          )}
          {f.suggestions && <datalist id={listId}>{f.suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
          {f.vars?.map((v) => (
            <label key={v} className={`toggle sm${bound && value.$var === v ? ' on' : ''}`} title={t('field.useVar', { v })}>
              <input type="checkbox" checked={bound && value.$var === v} onChange={(e) => onChange(e.target.checked ? { $var: v } : undefined)} />
              var.{v}
            </label>
          ))}
          {refTargets.length > 0 && (
            <select className="input ref-pick" value="" aria-label={t('field.useRef')} title={t('field.useRef')} onChange={(e) => e.target.value && onChange({ $ref: e.target.value })}>
              <option value="">{t('field.useRef')}</option>
              {refTargets.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          )}
        </div>
      )
    }
    case 'number':
      return (
        <input
          id={id}
          className="input"
          type="number"
          inputMode="decimal"
          value={typeof value === 'number' ? value : ''}
          min={f.min}
          max={f.max}
          step={f.integer ? 1 : 'any'}
          placeholder={t('field.default')}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        />
      )
    case 'bool':
      return (
        <label className="switch">
          <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          <span className="switch-track" aria-hidden />
          <span className="switch-text">{value === undefined ? <span className="muted">{t('field.default')}</span> : value ? 'true' : 'false'}</span>
        </label>
      )
    case 'enum':
      return (
        <select id={id} className="input" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)}>
          {!f.required && <option value="">{t('field.default')}</option>}
          {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      )
    case 'ref': {
      const targets = ctx.project.resources.filter((r) => f.targets.includes(r.type))
      if (!targets.length) {
        const kind = resourceDef(f.targets[0])
        return <div className="input placeholder">{t('field.noTargets', { kind: kind ? l(kind.label) : f.targets[0] })}</div>
      }
      return (
        <select id={id} className="input" value={isRef(value) ? value.$ref : ''} onChange={(e) => onChange(e.target.value ? { $ref: e.target.value } : undefined)}>
          <option value="">{t('field.none')}</option>
          {targets.map((r) => <option key={r.id} value={r.id}>{r.name} ({String(r.values.name ?? '')})</option>)}
          {isRef(value) && !targets.some((r) => r.id === value.$ref) && <option value={value.$ref}>?</option>}
        </select>
      )
    }
    case 'refs': return <RefsInput id={id} field={f} value={isRefList(value) ? value : []} onChange={onChange} ctx={ctx} />
    case 'list': return <ListInput id={id} value={Array.isArray(value) ? (value as string[]) : []} onChange={(v) => onChange(v.length ? v : undefined)} placeholder={f.placeholder} suggestions={f.suggestions} split={f.split} />
    case 'map': return <MapInput value={value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {}} onChange={(v) => onChange(Object.keys(v).length ? v : undefined)} />
  }
}

function RefsInput({ id, field: f, value, onChange, ctx }: { id: string; field: Extract<FieldDef, { kind: 'refs' }>; value: RefItem[]; onChange: (v: Value) => void; ctx: FieldCtx }) {
  const [draft, setDraft] = useState('')
  const targets = ctx.project.resources.filter((r) => f.targets.includes(r.type))
  const set = (next: RefItem[]) => onChange(next.length ? next : undefined)
  const has = (x: RefItem) => value.some((c) => (isRef(c) && isRef(x) ? c.$ref === x.$ref : c === x))
  const commit = (text: string) => {
    const items = text.split(/[,\n]/).map((s) => s.trim()).filter((s) => s && !has(s))
    if (items.length) set([...value, ...items].slice(0, 256))
    setDraft('')
  }
  if (!targets.length && !value.length && !f.literal) {
    const kind = resourceDef(f.targets[0])
    return <div className="input placeholder">{t('field.noTargets', { kind: kind ? l(kind.label) : f.targets[0] })}</div>
  }
  const free = targets.filter((r) => !has({ $ref: r.id }))
  return (
    <div className="chips-input">
      {value.map((c, i) => {
        const r = isRef(c) ? ctx.project.resources.find((x) => x.id === c.$ref) : undefined
        const text = isRef(c) ? (r ? r.name : '?') : c
        return (
          <span className={`chip-item${isRef(c) ? ' ref' : ''}`} key={`${text}-${i}`}>
            {text}
            <button type="button" onClick={() => set(value.filter((_, j) => j !== i))} aria-label={`${t('field.removeItem')} ${text}`}><IconX size={11} /></button>
          </span>
        )
      })}
      {f.literal && (
        <input
          id={id}
          value={draft}
          placeholder={value.length ? '' : f.placeholder ?? t('field.listHint')}
          spellCheck={false}
          maxLength={1024}
          onChange={(e) => { if (/[,\n]/.test(e.target.value)) commit(e.target.value); else setDraft(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft) } }}
          onBlur={() => commit(draft)}
        />
      )}
      {free.length > 0 && (
        <select id={f.literal ? undefined : id} className="input" value="" aria-label={t('field.useRef')} onChange={(e) => e.target.value && set([...value, { $ref: e.target.value }])}>
          <option value="">{f.literal ? t('field.useRef') : t('field.addItem')}</option>
          {free.map((r) => <option key={r.id} value={r.id}>{r.name} ({String(r.values.name ?? r.values[resourceDef(r.type)?.nameAttrs?.[0] ?? 'name'] ?? '')})</option>)}
        </select>
      )}
    </div>
  )
}

function ListInput({ id, value, onChange, placeholder, suggestions, split }: { id: string; value: string[]; onChange: (v: string[]) => void; placeholder?: string; suggestions?: string[]; split?: string }) {
  const [draft, setDraft] = useState('')
  const sep = new RegExp(split ?? '[,\\n]')
  const commit = (text: string) => {
    const items = text.split(sep).map((s) => s.trim()).filter(Boolean)
    if (items.length) onChange([...value, ...items.filter((x) => !value.includes(x))].slice(0, 256))
    setDraft('')
  }
  return (
    <div className="chips-input" onClick={(e) => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
      {value.map((v, i) => (
        <span className="chip-item" key={`${v}-${i}`}>
          {v}
          <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`${t('field.removeItem')} ${v}`}><IconX size={11} /></button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        placeholder={value.length ? '' : placeholder ?? t('field.listHint')}
        list={suggestions ? `${id}-list` : undefined}
        spellCheck={false}
        maxLength={1024}
        onChange={(e) => { if (sep.test(e.target.value)) commit(e.target.value); else setDraft(e.target.value) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); commit(draft) }
          if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
        }}
        onBlur={() => commit(draft)}
        onPaste={(e) => { const txt = e.clipboardData.getData('text'); if (sep.test(txt)) { e.preventDefault(); commit(draft + txt) } }}
      />
      {suggestions && <datalist id={`${id}-list`}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
    </div>
  )
}

function MapInput({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const entries = Object.entries(value)
  const rebuild = (list: [string, string][]) => onChange(Object.fromEntries(list))
  return (
    <div className="map-input">
      {entries.map(([k, v], i) => (
        <div className="map-row" key={i}>
          <input className="input mono" value={k} placeholder={t('field.mapKey')} spellCheck={false} maxLength={128} onChange={(e) => rebuild(entries.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
          <span className="muted">=</span>
          <input className="input mono" value={v} placeholder={t('field.mapValue')} spellCheck={false} maxLength={1024} onChange={(e) => rebuild(entries.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />
          <button type="button" className="btn ghost icon sm" onClick={() => rebuild(entries.filter((_, j) => j !== i))} aria-label={t('field.removeItem')}><IconX size={13} /></button>
        </div>
      ))}
      {entries.length < 64 && !('' in value) && (
        <button type="button" className="btn sm ghost add-row" onClick={() => rebuild([...entries, ['', '']])}><IconPlus size={13} />{t('field.addItem')}</button>
      )}
    </div>
  )
}

function BlockInput({ field: f, value, onChange, path, ctx, msgs }: { field: Extract<FieldDef, { kind: 'block' }>; value: BlockItem[] | undefined; onChange: (v: Value) => void; path: string[]; ctx: FieldCtx; msgs: { severity: string; text: string }[] }) {
  const items = value ?? []
  const min = f.min ?? 0
  const pick = (targets: string[]) => [...ctx.project.resources].reverse().find((r) => targets.includes(r.type))?.id
  const addItem = () => onChange([...items, defaultValues(f.fields, pick)])
  const setItem = (i: number, v: Values) => onChange(items.map((x, j) => (j === i ? v : x)))
  const removeItem = (i: number) => { const next = items.filter((_, j) => j !== i); onChange(next.length ? next : undefined) }
  const single = f.max === 1
  const head = (
    <div className="block-head">
      <span className="block-title">{l(f.label)}{min > 0 && <span className="req" aria-hidden> *</span>}</span>
      <code className="f-attr">{f.attr}</code>
      <span className="spacer" />
      {single && min === 0 && (
        <label className={`toggle sm${items.length ? ' on' : ''}`}>
          <input type="checkbox" checked={items.length > 0} onChange={(e) => (e.target.checked ? addItem() : onChange(undefined))} />
          {t('field.enable')}
        </label>
      )}
    </div>
  )
  return (
    <fieldset className={`block${items.length ? ' on' : ''}`}>
      {head}
      {f.help && <p className="f-help">{l(f.help)}</p>}
      {msgs.map((m, i) => <p key={i} className={`f-msg ${m.severity}`}>{m.text}</p>)}
      {items.map((item, i) => (
        <div className="block-item" key={i}>
          {!single && (
            <div className="block-item-head">
              <span className="muted">#{i + 1}</span>
              <span className="spacer" />
              {items.length > min && <button type="button" className="btn ghost icon sm" onClick={() => removeItem(i)} aria-label={t('field.removeItem')} title={t('field.removeItem')}><IconTrash size={13} /></button>}
            </div>
          )}
          <FieldList fields={f.fields} values={item} onChange={(v) => setItem(i, v)} path={[...path, String(i)]} ctx={ctx} />
        </div>
      ))}
      {!single && items.length < (f.max ?? 32) && (
        <button type="button" className="btn sm add-row" onClick={addItem}><IconPlus size={13} />{t('field.addItem')} · {l(f.label)}</button>
      )}
    </fieldset>
  )
}

/** What a bound string field will write, e.g. `github_repository.app.full_name` or `principalSet://…/github_repository.app`. */
function refLabel(ref: RefTarget, r: ResourceLike): string {
  const shape = ref.byType?.[r.type] ?? ref
  const e = shape.output.includes('{}') ? shape.output.replace('{}', `${r.type}.${r.name}`) : `${r.type}.${r.name}.${shape.output}`
  if ('build' in shape && shape.build) return `principalSet → ${r.type}.${r.name}`
  return shape.format ? shape.format.replace('{}', e) : e
}
