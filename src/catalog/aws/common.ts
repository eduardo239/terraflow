import { isRef, type FieldDef, type Issue, type MapField, type Pattern, type ResourceLike, type StringField, type ValidateCtx, type Values } from '../types'

export type Out = Omit<Issue, 'resource'>[]

/** `Name` tag from the module + local name; AWS shows it everywhere in the console. */
export const nameTag = (base: string) => ({ tags: { Name: base.replace(/_/g, '-').slice(0, 255) } })
export const tagsField: MapField = { attr: 'tags', kind: 'map', label: { pt: 'Tags', en: 'Tags' }, help: { pt: 'A tag Name aparece como nome no console.', en: 'The Name tag shows as the name in the console.' } }
export const tagName = (v: Values) => String((v.tags as Record<string, string> | undefined)?.Name ?? '')

export const AZS = ['us-east-1a', 'us-east-1b', 'us-east-1c', 'sa-east-1a', 'sa-east-1b', 'sa-east-1c', 'eu-west-1a', 'eu-west-1b']
export const CIDR: Pattern = { re: '^(\\d{1,3}\\.){3}\\d{1,3}/\\d{1,2}$', msg: { pt: 'CIDR IPv4, ex.: 10.0.0.0/16.', en: 'IPv4 CIDR, e.g. 10.0.0.0/16.' } }
export const ACCOUNT_ID: Pattern = { re: '^\\d{12}$', msg: { pt: 'ID de conta com 12 dígitos.', en: '12-digit account ID.' } }

export const refTo = (attr: string, label: StringField['label'], targets: string[], output = 'id', o: Partial<StringField> = {}): StringField => ({
  attr, kind: 'string', label, ref: { targets, output }, autoLink: true, ...o,
})
export const vpcField = (required = true): StringField => refTo('vpc_id', { pt: 'VPC', en: 'VPC' }, ['aws_vpc'], 'id', { required, placeholder: 'vpc-0123456789abcdef0', pattern: { re: '^vpc-[0-9a-f]{8,17}$', msg: { pt: 'Use vpc-….', en: 'Use vpc-….' } } })
export const subnetsField = (attr = 'subnet_ids', required = false): FieldDef => ({
  attr, kind: 'refs', label: { pt: 'Sub-redes', en: 'Subnets' }, required, targets: ['aws_subnet'], output: 'id',
  literal: { re: '^subnet-[0-9a-f]{8,17}$', msg: { pt: 'Use subnet-….', en: 'Use subnet-….' } },
})

/** VPC id (ref id or literal) of a resource value. */
export const vpcOf = (v: Values[string]) => (isRef(v) ? `#${v.$ref}` : typeof v === 'string' ? v : '')
export const find = (ctx: ValidateCtx | { resources: ResourceLike[] }, v: Values[string]) => (isRef(v) ? ctx.resources.find((r) => r.id === v.$ref) : undefined)

/** Policy JSON: must parse, have a Statement, and not grant everything. */
export function policyIssues(path: string, v: Values[string], kind: 'iam' | 'trust' | 'scp' = 'iam'): Out {
  if (typeof v !== 'string' || !v.trim()) return []
  let doc: { Version?: string; Statement?: unknown }
  try { doc = JSON.parse(v) } catch { return [{ severity: 'error', path, msg: { pt: 'JSON inválido.', en: 'Invalid JSON.' } }] }
  const out: Out = []
  const stmts = Array.isArray(doc.Statement) ? doc.Statement : doc.Statement ? [doc.Statement] : []
  if (!stmts.length) out.push({ severity: 'error', path, msg: { pt: 'A política precisa de ao menos um Statement.', en: 'The policy needs at least one Statement.' } })
  if (doc.Version !== '2012-10-17') out.push({ severity: 'warning', path, msg: { pt: 'Use "Version": "2012-10-17" (a versão antiga não aceita variáveis de política).', en: 'Use "Version": "2012-10-17" (the old version takes no policy variables).' } })
  const list = (x: unknown) => (Array.isArray(x) ? x : x === undefined ? [] : [x]).map(String)
  for (const s of stmts as Record<string, unknown>[]) {
    if (s.Effect !== 'Allow' && s.Effect !== 'Deny') out.push({ severity: 'error', path, msg: { pt: 'Cada Statement precisa de "Effect": "Allow" ou "Deny".', en: 'Each Statement needs "Effect": "Allow" or "Deny".' } })
    if (kind === 'trust') {
      const p = s.Principal as Record<string, unknown> | string | undefined
      if (p === '*' || (typeof p === 'object' && list(p?.AWS).includes('*'))) out.push({ severity: 'error', path, msg: { pt: 'Qualquer conta da AWS poderia assumir este papel (Principal "*").', en: 'Any AWS account could assume this role (Principal "*").' } })
      continue
    }
    if (s.Effect === 'Allow' && list(s.Action).includes('*') && list(s.Resource).includes('*')) out.push({ severity: 'warning', path, msg: { pt: 'Action "*" em Resource "*" é acesso de administrador; restrinja ações e recursos.', en: 'Action "*" on Resource "*" is administrator access; narrow actions and resources.' } })
  }
  return out
}

const asList = (x: unknown) => (Array.isArray(x) ? x : x === undefined ? [] : [x]).map(String)

/** Statements of a policy document; null when the value is not literal JSON (a reference, or invalid). */
function statements(policy: unknown): Record<string, unknown>[] | null {
  if (typeof policy !== 'string') return null
  try {
    const s = (JSON.parse(policy) as { Statement?: unknown }).Statement
    return (Array.isArray(s) ? s : s ? [s] : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
  } catch { return null }
}

/**
 * Whether a trust policy lets an AWS service principal (e.g. `lambda.amazonaws.com`) assume the role:
 * an Allow statement naming exactly that service and allowing sts:AssumeRole. null = cannot tell.
 */
export function trustsService(policy: unknown, service: string): boolean | null {
  const list = statements(policy)
  if (!list) return null
  return list.some((s) => {
    const p = s.Principal
    const services = p && typeof p === 'object' ? asList((p as Record<string, unknown>).Service) : []
    const actions = asList(s.Action)
    return s.Effect === 'Allow' && services.includes(service) && actions.some((a) => a === 'sts:AssumeRole' || a === 'sts:*')
  })
}

/** Exact host of a URL, or '' when it does not parse. */
export function hostOf(url: unknown): string {
  try { return new URL(String(url)).host } catch { return '' }
}

/**
 * Allow statements trusting an OIDC provider whose ARN ends in `oidc-provider/<host>`, and whether
 * each one restricts the `<host>:sub` claim. null = not literal JSON.
 */
export function oidcTrust(policy: unknown, host: string): { trusts: boolean; restricted: boolean } | null {
  const list = statements(policy)
  if (!list) return null
  const mine = list.filter((s) => {
    const p = s.Principal
    const fed = p && typeof p === 'object' ? asList((p as Record<string, unknown>).Federated) : []
    return s.Effect === 'Allow' && fed.some((f) => f.endsWith(`:oidc-provider/${host}`))
  })
  const restricted = mine.every((s) => {
    const cond = (s.Condition ?? {}) as Record<string, Record<string, unknown> | undefined>
    return Object.values(cond).some((op) => !!op && typeof op === 'object' && Object.prototype.hasOwnProperty.call(op, `${host}:sub`))
  })
  return { trusts: mine.length > 0, restricted }
}
