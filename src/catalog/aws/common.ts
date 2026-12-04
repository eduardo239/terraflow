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
