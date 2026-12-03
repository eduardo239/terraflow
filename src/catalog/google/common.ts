import { parseCidr } from '../../core/cidr'
import { isRef, isVar, type MapField, type Pattern, type ResourceLike, type StringField, type ValidateCtx, type Value } from '../types'

/** RFC 1035 name used by every Compute Engine resource. */
export const GCP_NAME: Pattern = {
  re: '^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$',
  msg: {
    pt: 'Use 1–63 caracteres: letras minúsculas, números e hífens, começando com letra e sem terminar em hífen.',
    en: 'Use 1–63 characters: lowercase letters, digits and hyphens, starting with a letter and not ending with a hyphen.',
  },
}

export const LABEL_KEY: Pattern = {
  re: '^[a-z][a-z0-9_-]{0,62}$',
  msg: { pt: 'Chaves de label: minúsculas, números, _ e -, começando com letra.', en: 'Label keys: lowercase letters, digits, _ and -, starting with a letter.' },
}

export const NETWORK_TAG: Pattern = {
  re: '^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$',
  msg: { pt: 'Tags de rede seguem o padrão RFC 1035 (minúsculas, números e hífens).', en: 'Network tags follow RFC 1035 (lowercase letters, digits and hyphens).' },
}

export const nameField = (help: StringField['help']): StringField => ({
  attr: 'name',
  kind: 'string',
  label: { pt: 'Nome', en: 'Name' },
  help,
  required: true,
  pattern: GCP_NAME,
})

export const descriptionField: StringField = {
  attr: 'description',
  kind: 'string',
  label: { pt: 'Descrição', en: 'Description' },
}

export const projectField: StringField = {
  attr: 'project',
  kind: 'string',
  label: { pt: 'Projeto', en: 'Project' },
  help: { pt: 'Vazio = projeto do provider. Pode apontar para um projeto criado neste módulo.', en: 'Empty = provider project. Can point to a project created in this module.' },
  vars: ['project_id'],
  ref: { targets: ['google_project'], output: 'project_id' },
  advanced: true,
}

export const IPV4: Pattern = {
  re: '^(25[0-5]|2[0-4]\\d|1?\\d?\\d)(\\.(25[0-5]|2[0-4]\\d|1?\\d?\\d)){3}$',
  msg: { pt: 'Endereço IPv4, ex.: 10.10.0.5.', en: 'IPv4 address, e.g. 10.10.0.5.' },
}

export const REGIONS = ['us-central1', 'us-east1', 'southamerica-east1', 'europe-west1', 'asia-southeast1']

export const regionField: StringField = {
  attr: 'region',
  kind: 'string',
  label: { pt: 'Região', en: 'Region' },
  default: { $var: 'region' },
  vars: ['region'],
  suggestions: REGIONS,
}

export const labelsField: MapField = { attr: 'labels', kind: 'map', label: { pt: 'Labels', en: 'Labels' }, keyPattern: LABEL_KEY, advanced: true }

/** Resource a ref value points to. */
export function target(ctx: ValidateCtx, v: Value): ResourceLike | undefined {
  return isRef(v) ? ctx.resources.find((r) => r.id === v.$ref) : undefined
}

/** `false` only when two region values are known to differ (both literals, or different module variables). */
export function sameRegion(a: Value, b: Value): boolean {
  const key = (v: Value) => (isVar(v) ? `var.${v.$var}` : typeof v === 'string' && v ? v : 'var.region')
  const ka = key(a), kb = key(b)
  if (ka.startsWith('var.') !== kb.startsWith('var.')) return true
  return ka === kb
}

/** The VPC a subnet belongs to (its `network` ref id). */
export function networkOfSubnet(ctx: ValidateCtx, v: Value): string | undefined {
  const sub = target(ctx, v)
  return sub && isRef(sub.values.network) ? sub.values.network.$ref : undefined
}

/** True when an IPv4 address falls inside a CIDR (both valid). */
export function ipInCidr(ip: string, cidr: string): boolean | null {
  const a = parseCidr(`${ip}/32`), c = parseCidr(cidr)
  if (!a || !c) return null
  return a.start >= c.start && a.start <= c.end
}
