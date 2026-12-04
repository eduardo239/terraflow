import { PROVIDER_LIST, PROVIDERS, providerOfType, resourceDef } from '../catalog'
import { isRef, isRefList, isVar, MODULE_VARS, type BlockItem, type FieldDef, type L10n, type ModuleVar, type ProviderDef, type RefItem, type ResourceDef, type Value, type Values } from '../catalog/types'

/** Project file format. Bump FORMAT_VERSION and add a step to MIGRATIONS on breaking changes. */
export const FORMAT = 'terraflow.project'
export const FORMAT_VERSION = 2
/** Name used before the rename to Terraflow; still accepted on import. */
const LEGACY_FORMAT = 'terranow.project'

export interface Settings {
  projectId: string
  region: string
  zone: string
  orgId: string
  billingAccount: string
  /** GitHub organization or user that owns the repositories (`owner` of the github provider). */
  githubOwner: string
  /** Default region of the aws provider. */
  awsRegion: string
  /** Emit a provider block (root module). Off = reusable child module. */
  includeProvider: boolean
  /** `exact` pins `= x.y.z`; `pessimistic` allows patch/minor updates (`~> x.y`). */
  constraint: 'exact' | 'pessimistic'
  includeLock: boolean
}

export interface Resource { id: string; type: string; name: string; values: Values }

export interface Project {
  format: typeof FORMAT
  formatVersion: number
  name: string
  /** App version that last saved the file. */
  generator: string
  settings: Settings
  resources: Resource[]
}

export class UserError extends Error {
  constructor(public l10n: L10n) { super(l10n.en) }
}

export const LOCAL_NAME = /^[a-z_][a-z0-9_]{0,62}$/
export const MODULE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/
export const LIMITS = { fileBytes: 2_000_000, resources: 300, string: 65_536, list: 256, map: 64, blocks: 32 }

export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev'

export function defaultSettings(): Settings {
  return { projectId: '', region: 'us-central1', zone: 'us-central1-a', orgId: '', billingAccount: '', githubOwner: '', awsRegion: 'us-east-1', includeProvider: true, constraint: 'exact', includeLock: true }
}

export function emptyProject(name = 'my-network'): Project {
  return { format: FORMAT, formatVersion: FORMAT_VERSION, name, generator: APP_VERSION, settings: defaultSettings(), resources: [] }
}

/** Providers with resources in the project, in catalog order. An empty project uses Google Cloud. */
export function usedProviders(project: Pick<Project, 'resources'>): ProviderDef[] {
  const ids = new Set(project.resources.flatMap((r) => (resourceDef(r.type) ? [providerOfType(r.type).id] : [])))
  const list = PROVIDER_LIST.filter((p) => ids.has(p.id))
  return list.length ? list : [PROVIDERS.google]
}

export const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-\d$/
export const GITHUB_OWNER = /^([A-Za-z0-9](-?[A-Za-z0-9]){0,38})?$/

export function newId(): string {
  const b = new Uint8Array(6)
  crypto.getRandomValues(b)
  return 'r' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export function uniqueName(project: Project, prefix: string): string {
  const taken = new Set(project.resources.map((r) => r.name))
  if (!taken.has(prefix)) return prefix
  for (let i = 2; ; i++) if (!taken.has(`${prefix}_${i}`)) return `${prefix}_${i}`
}

/** Values for a new resource: field defaults, required blocks, and refs auto-linked to the latest matching resource. */
export function defaultValues(fields: FieldDef[], pick: (targets: string[]) => string | undefined): Values {
  const out: Values = {}
  for (const f of fields) {
    switch (f.kind) {
      case 'block':
        if (f.min) out[f.attr] = Array.from({ length: f.min }, () => defaultValues(f.fields, pick))
        break
      case 'ref': {
        const id = pick(f.targets)
        if (id && (f.required || f.autoLink)) out[f.attr] = { $ref: id }
        break
      }
      case 'list': if (f.default) out[f.attr] = [...f.default]; break
      case 'map': if (f.default) out[f.attr] = { ...f.default }; break
      case 'string': {
        const id = f.ref && f.autoLink ? pick(f.ref.targets) : undefined
        if (id) out[f.attr] = { $ref: id }
        else if (f.default !== undefined) out[f.attr] = typeof f.default === 'string' ? f.default : { ...f.default }
        break
      }
      case 'refs': break
      default: if (f.default !== undefined) out[f.attr] = f.default
    }
  }
  return out
}

export function createResource(project: Project, type: string): Resource {
  const def = resourceDef(type)
  if (!def) throw new Error(`unknown resource ${type}`)
  const name = uniqueName(project, def.prefix)
  const pick = (targets: string[]) => [...project.resources].reverse().find((r) => targets.includes(r.type))?.id
  const values = defaultValues(def.fields, pick)
  const base = `${project.name}-${name}`
  const gcpName = def.autoName ? def.autoName(base) : base.replace(/_/g, '-').slice(0, 63).replace(/-+$/, '')
  if (gcpName) for (const a of def.nameAttrs ?? ['name']) values[a] = gcpName
  if (def.initValues) Object.assign(values, def.initValues(base))
  return { id: newId(), type, name, values }
}

/** Removes a resource and clears every reference to it. */
export function removeResource(project: Project, id: string): Project {
  const strip = (vals: Values, fields: FieldDef[]): Values => {
    const out: Values = { ...vals }
    for (const f of fields) {
      const v = out[f.attr]
      if ((f.kind === 'ref' || f.kind === 'string') && isRef(v) && v.$ref === id) delete out[f.attr]
      if (f.kind === 'refs' && isRefList(v)) {
        const rest = v.filter((x) => !isRef(x) || x.$ref !== id)
        if (rest.length) out[f.attr] = rest
        else delete out[f.attr]
      }
      if (f.kind === 'block' && Array.isArray(v)) out[f.attr] = (v as BlockItem[]).map((b) => strip(b, f.fields))
    }
    return out
  }
  return {
    ...project,
    resources: project.resources.filter((r) => r.id !== id).map((r) => ({ ...r, values: strip(r.values, resourceDef(r.type)?.fields ?? []) })),
  }
}

// ------------------------------------------------------------------ import

const MIGRATIONS: Record<number, (p: Record<string, unknown>) => Record<string, unknown>> = {
  // 1 → 2: one provider per project became any number of providers (Google Cloud + GitHub).
  1: ({ provider, ...p }) => {
    const prov = isObj(provider) ? provider : {}
    return { ...p, formatVersion: 2, providers: typeof prov.id === 'string' ? { [prov.id]: prov.version } : {} }
  },
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, max = LIMITS.string): v is string => typeof v === 'string' && v.length <= max
const VARS: ModuleVar[] = MODULE_VARS

function matches(re: string | undefined, s: string): boolean {
  return !re || new RegExp(re).test(s)
}

/** Keeps only values that fit the field definitions. Unknown attributes are dropped. */
export function sanitizeValues(raw: unknown, fields: FieldDef[], ids: Map<string, string>): Values {
  const out: Values = {}
  if (!isObj(raw)) return out
  for (const f of fields) {
    if (!Object.prototype.hasOwnProperty.call(raw, f.attr)) continue
    const v = raw[f.attr]
    let clean: Value
    switch (f.kind) {
      case 'string':
        if (str(v)) clean = v
        else if (isVar(v) && f.vars?.includes(v.$var) && VARS.includes(v.$var)) clean = { $var: v.$var }
        else if (isRef(v) && f.ref?.targets.includes(ids.get(v.$ref) ?? '')) clean = { $ref: v.$ref }
        break
      case 'enum': if (typeof v === 'string' && f.options.includes(v)) clean = v; break
      case 'number': if (typeof v === 'number' && Number.isFinite(v)) clean = v; break
      case 'bool': if (typeof v === 'boolean') clean = v; break
      case 'list':
        if (Array.isArray(v) && v.length <= LIMITS.list && v.every((x) => str(x, 1024))) clean = [...(v as string[])]
        break
      case 'map':
        if (isObj(v)) {
          const entries = Object.entries(v).filter(([k, x]) => str(k, 128) && str(x, 1024) && k !== '__proto__' && matches(f.keyPattern?.re, k))
          if (entries.length <= LIMITS.map) clean = Object.fromEntries(entries) as Record<string, string>
        }
        break
      case 'ref':
        if (isRef(v) && f.targets.includes(ids.get(v.$ref) ?? '')) clean = { $ref: v.$ref }
        break
      case 'refs':
        if (Array.isArray(v) && v.length <= LIMITS.list) {
          const list = v.flatMap((x): RefItem[] => {
            if (isRef(x)) return f.targets.includes(ids.get(x.$ref) ?? '') ? [{ $ref: x.$ref }] : []
            return f.literal && str(x, 1024) ? [x] : []
          })
          if (list.length) clean = list
        }
        break
      case 'block':
        if (Array.isArray(v)) {
          const max = Math.min(f.max ?? LIMITS.blocks, LIMITS.blocks)
          clean = v.slice(0, max).map((b) => sanitizeValues(b, f.fields, ids))
        }
        break
    }
    if (clean !== undefined) out[f.attr] = clean
  }
  return out
}

export interface Parsed { project: Project; notes: L10n[] }

export function parseProject(text: string): Parsed {
  if (text.length > LIMITS.fileBytes) throw new UserError({ pt: 'Arquivo grande demais (máx. 2 MB).', en: 'File too large (max 2 MB).' })
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new UserError({ pt: 'O arquivo não é um JSON válido.', en: 'The file is not valid JSON.' }) }
  if (!isObj(raw) || (raw.format !== FORMAT && raw.format !== LEGACY_FORMAT)) throw new UserError({ pt: 'Não é um projeto do Terraflow.', en: 'Not a Terraflow project.' })
  let ver = raw.formatVersion
  if (typeof ver !== 'number' || !Number.isInteger(ver) || ver < 1) throw new UserError({ pt: 'Versão de formato inválida.', en: 'Invalid format version.' })
  if (ver > FORMAT_VERSION) throw new UserError({ pt: `Projeto salvo por uma versão mais nova do Terraflow (formato ${ver}). Atualize a página.`, en: `Project saved by a newer Terraflow (format ${ver}). Reload the page.` })
  const notes: L10n[] = []
  while (ver < FORMAT_VERSION) {
    raw = MIGRATIONS[ver](raw as Record<string, unknown>)
    ver++
  }
  const r = raw as Record<string, unknown>
  const provs = isObj(r.providers) ? r.providers : {}
  const unknown = Object.keys(provs).filter((id) => !Object.prototype.hasOwnProperty.call(PROVIDERS, id))
  if (unknown.length && unknown.length === Object.keys(provs).length) throw new UserError({ pt: 'Provider não suportado.', en: 'Unsupported provider.' })
  for (const [id, version] of Object.entries(provs)) {
    if (!Object.prototype.hasOwnProperty.call(PROVIDERS, id)) continue
    const provider = PROVIDERS[id]
    if (version === provider.version) continue
    notes.push({
      pt: `Projeto criado com ${provider.source} ${String(version)}; atualizado para ${provider.version}, a versão validada deste catálogo.`,
      en: `Project created with ${provider.source} ${String(version)}; upgraded to ${provider.version}, the version this catalog is validated against.`,
    })
  }

  const base = emptyProject(str(r.name, 64) && MODULE_NAME.test(r.name) ? r.name : 'imported')
  const s = isObj(r.settings) ? r.settings : {}
  const settings: Settings = {
    projectId: str(s.projectId, 64) ? s.projectId : '',
    region: str(s.region, 64) ? s.region : base.settings.region,
    zone: str(s.zone, 64) ? s.zone : base.settings.zone,
    orgId: str(s.orgId, 32) && /^\d*$/.test(s.orgId) ? s.orgId : '',
    billingAccount: str(s.billingAccount, 32) && /^([0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6})?$/.test(s.billingAccount) ? s.billingAccount : '',
    githubOwner: str(s.githubOwner, 39) && GITHUB_OWNER.test(s.githubOwner) ? s.githubOwner : '',
    awsRegion: str(s.awsRegion, 32) && AWS_REGION.test(s.awsRegion) ? s.awsRegion : base.settings.awsRegion,
    includeProvider: typeof s.includeProvider === 'boolean' ? s.includeProvider : true,
    constraint: s.constraint === 'pessimistic' ? 'pessimistic' : 'exact',
    includeLock: typeof s.includeLock === 'boolean' ? s.includeLock : true,
  }

  const list = Array.isArray(r.resources) ? r.resources.slice(0, LIMITS.resources) : []
  const ids = new Map<string, string>()
  const known: { id: string; type: string; name: string; values: unknown; def: ResourceDef }[] = []
  const names = new Set<string>()
  let dropped = 0
  for (const item of list) {
    const def = isObj(item) && typeof item.type === 'string' ? resourceDef(item.type) : undefined
    if (!isObj(item) || !def || !str(item.id, 40) || !/^[A-Za-z0-9_-]+$/.test(item.id) || ids.has(item.id) || !str(item.name, 63) || !LOCAL_NAME.test(item.name) || names.has(item.name)) {
      dropped++
      continue
    }
    ids.set(item.id, def.type)
    names.add(item.name)
    known.push({ id: item.id, type: def.type, name: item.name, values: item.values, def })
  }
  if (dropped) notes.push({ pt: `${dropped} recurso(s) inválido(s) ignorado(s).`, en: `${dropped} invalid resource(s) skipped.` })
  const resources = known.map((k) => ({ id: k.id, type: k.type, name: k.name, values: sanitizeValues(k.values, k.def.fields, ids) }))
  return { project: { ...base, settings, resources }, notes }
}

export function serializeProject(p: Project): string {
  const { format, name, settings, resources } = p
  const providers = Object.fromEntries(usedProviders(p).map((x) => [x.id, x.version]))
  return JSON.stringify({ format, formatVersion: FORMAT_VERSION, name, generator: APP_VERSION, providers, settings, resources }, null, 2) + '\n'
}
