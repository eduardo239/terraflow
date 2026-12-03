import { resourceDef } from '../catalog'
import { isRef, isRefList, type BlockItem, type FieldDef, type Issue, type Values } from '../catalog/types'
import { looksLikeIpv6Cidr, overlaps, parseCidr } from './cidr'
import { isSet } from './generate'
import { LOCAL_NAME, MODULE_NAME, type Project } from './project'

function walk(fields: FieldDef[], values: Values, prefix: string, project: Project, out: Omit<Issue, 'resource'>[]) {
  for (const f of fields) {
    const v = values[f.attr]
    const path = prefix + f.attr
    const set = isSet(f, v)
    if (f.required && !set && f.kind !== 'block') {
      out.push({ severity: 'error', path, msg: { pt: `"${f.label.pt}" é obrigatório.`, en: `"${f.label.en}" is required.` } })
      continue
    }
    if (!set) {
      if (f.kind === 'block' && f.min) out.push({ severity: 'error', path, msg: { pt: `"${f.label.pt}" é obrigatório.`, en: `"${f.label.en}" is required.` } })
      continue
    }
    switch (f.kind) {
      case 'string':
        if (isRef(v)) {
          const target = project.resources.find((r) => r.id === v.$ref)
          if (!target || !f.ref?.targets.includes(target.type)) out.push({ severity: 'error', path, msg: { pt: 'Referência para um recurso que não existe mais.', en: 'Reference to a resource that no longer exists.' } })
          break
        }
        if (typeof v !== 'string') break
        if (f.pattern && !new RegExp(f.pattern.re).test(v)) out.push({ severity: 'error', path, msg: f.pattern.msg })
        if (f.cidr) checkCidr(v, path, out)
        break
      case 'number': {
        const n = v as number
        if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) {
          out.push({ severity: 'error', path, msg: { pt: `Valor entre ${f.min ?? '−∞'} e ${f.max ?? '∞'}.`, en: `Value between ${f.min ?? '−∞'} and ${f.max ?? '∞'}.` } })
        } else if (f.integer && !Number.isInteger(n)) {
          out.push({ severity: 'error', path, msg: { pt: 'Use um número inteiro.', en: 'Use a whole number.' } })
        }
        break
      }
      case 'list': {
        const items = v as string[]
        const bad = f.itemPattern ? items.filter((x) => !new RegExp(f.itemPattern!.re).test(x)) : []
        if (bad.length) out.push({ severity: 'error', path, msg: { pt: `${bad.join(', ')}: ${f.itemPattern!.msg.pt}`, en: `${bad.join(', ')}: ${f.itemPattern!.msg.en}` } })
        if (f.cidr) for (const x of items) checkCidr(x, path, out)
        if (new Set(items).size !== items.length) out.push({ severity: 'warning', path, msg: { pt: 'Há itens repetidos.', en: 'There are duplicate items.' } })
        break
      }
      case 'map': {
        const keys = Object.keys(v as object)
        const bad = f.keyPattern ? keys.filter((k) => !new RegExp(f.keyPattern!.re).test(k)) : []
        if (bad.length) out.push({ severity: 'error', path, msg: { pt: `${bad.join(', ')}: ${f.keyPattern!.msg.pt}`, en: `${bad.join(', ')}: ${f.keyPattern!.msg.en}` } })
        break
      }
      case 'ref': {
        const target = project.resources.find((r) => r.id === (v as { $ref: string }).$ref)
        if (!target || !f.targets.includes(target.type)) out.push({ severity: 'error', path, msg: { pt: 'Referência para um recurso que não existe mais.', en: 'Reference to a resource that no longer exists.' } })
        break
      }
      case 'refs': {
        const list = isRefList(v) ? v : []
        const bad = list.filter((x) => { if (!isRef(x)) return false; const t = project.resources.find((r) => r.id === x.$ref); return !t || !f.targets.includes(t.type) })
        if (bad.length) out.push({ severity: 'error', path, msg: { pt: 'Referência para um recurso que não existe mais.', en: 'Reference to a resource that no longer exists.' } })
        const literals = list.filter((x): x is string => typeof x === 'string')
        if (literals.length && !f.literal) out.push({ severity: 'error', path, msg: { pt: 'Este campo só aceita recursos do módulo.', en: 'This field only accepts module resources.' } })
        const badLit = f.literal ? literals.filter((x) => !new RegExp(f.literal!.re).test(x)) : []
        if (badLit.length) out.push({ severity: 'error', path, msg: { pt: `${badLit.join(', ')}: ${f.literal!.msg.pt}`, en: `${badLit.join(', ')}: ${f.literal!.msg.en}` } })
        const keys = list.map((x) => (isRef(x) ? x.$ref : `=${x}`))
        if (new Set(keys).size !== keys.length) out.push({ severity: 'warning', path, msg: { pt: 'Há itens repetidos.', en: 'There are duplicate items.' } })
        break
      }
      case 'block': {
        const items = v as BlockItem[]
        if (f.max && items.length > f.max) out.push({ severity: 'error', path, msg: { pt: `No máximo ${f.max}.`, en: `At most ${f.max}.` } })
        items.forEach((item, i) => walk(f.fields, item, `${path}.${i}.`, project, out))
        break
      }
    }
  }
}

function checkCidr(v: string, path: string, out: Omit<Issue, 'resource'>[]) {
  if (looksLikeIpv6Cidr(v)) return
  const c = parseCidr(v)
  if (!c) out.push({ severity: 'error', path, msg: { pt: `CIDR inválido: ${v}.`, en: `Invalid CIDR: ${v}.` } })
  else if (c.hostBits) out.push({ severity: 'warning', path, msg: { pt: `${v} tem bits de host; o endereço de rede é outro.`, en: `${v} has host bits set; the network address differs.` } })
}

export function validate(project: Project): Issue[] {
  const issues: Issue[] = []
  if (!MODULE_NAME.test(project.name)) {
    issues.push({ severity: 'error', msg: { pt: 'Nome do módulo: minúsculas, números, - e _.', en: 'Module name: lowercase letters, digits, - and _.' } })
  }
  const names = new Map<string, number>()
  for (const r of project.resources) names.set(r.name, (names.get(r.name) ?? 0) + 1)
  const gcpNames = new Map<string, number>()
  const keyOf = (r: Project['resources'][number]) => {
    const def = resourceDef(r.type)
    return `${r.type}|${def?.uniqueKey ? def.uniqueKey(r.values) : String(r.values[def?.nameAttrs?.[0] ?? 'name'] ?? '')}`
  }
  for (const r of project.resources) gcpNames.set(keyOf(r), (gcpNames.get(keyOf(r)) ?? 0) + 1)

  for (const r of project.resources) {
    const def = resourceDef(r.type)
    if (!def) continue
    const out: Omit<Issue, 'resource'>[] = []
    if (!LOCAL_NAME.test(r.name)) out.push({ severity: 'error', path: '$name', msg: { pt: 'Nome no Terraform: minúsculas, números e _, começando com letra ou _.', en: 'Terraform name: lowercase letters, digits and _, starting with a letter or _.' } })
    if ((names.get(r.name) ?? 0) > 1) out.push({ severity: 'error', path: '$name', msg: { pt: `O nome "${r.name}" já está em uso.`, en: `The name "${r.name}" is already in use.` } })
    const nameAttr = def.nameAttrs?.[0] ?? 'name'
    const gcpName = r.values[nameAttr]
    const dup = (gcpNames.get(keyOf(r)) ?? 0) > 1
    if (dup && typeof gcpName === 'string' && gcpName) {
      out.push({ severity: 'error', path: nameAttr, msg: { pt: `Outro ${def.short} já usa o nome "${gcpName}".`, en: `Another ${def.short} already uses the name "${gcpName}".` } })
    } else if (dup && def.uniqueKey && def.fields.filter((f) => f.required).every((f) => isSet(f, r.values[f.attr]))) {
      // Resources without a GCP name (IAM bindings, Shared VPC links…): same key = same thing twice.
      const path = def.fields.find((f) => f.required)?.attr ?? nameAttr
      out.push({ severity: 'error', path, msg: { pt: `Outro ${def.short} já tem exatamente esta configuração.`, en: `Another ${def.short} already has exactly this configuration.` } })
    }
    walk(def.fields, r.values, '', project, out)
    if (def.validate) out.push(...def.validate(r.values, { self: r, resources: project.resources }))
    issues.push(...out.map((i) => ({ ...i, resource: r.id })))
  }

  // Subnets in the same VPC must not overlap (primary and secondary ranges).
  const byNet = new Map<string, { id: string; name: string; cidr: string }[]>()
  for (const r of project.resources) {
    if (r.type !== 'google_compute_subnetwork' || !isRef(r.values.network)) continue
    const ranges = [r.values.ip_cidr_range, ...((r.values.secondary_ip_range as BlockItem[] | undefined) ?? []).map((b) => b.ip_cidr_range)]
    const list = byNet.get(r.values.network.$ref) ?? []
    for (const c of ranges) if (typeof c === 'string' && c) list.push({ id: r.id, name: r.name, cidr: c })
    byNet.set(r.values.network.$ref, list)
  }
  for (const list of byNet.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = parseCidr(list[i].cidr), b = parseCidr(list[j].cidr)
        if (a && b && overlaps(a, b)) {
          issues.push({
            severity: 'error', resource: list[j].id, path: 'ip_cidr_range',
            msg: { pt: `${list[j].cidr} sobrepõe ${list[i].cidr} (${list[i].name}) na mesma VPC.`, en: `${list[j].cidr} overlaps ${list[i].cidr} (${list[i].name}) in the same VPC.` },
          })
        }
      }
    }
  }
  return issues
}

export function healthOf(issues: Issue[], id: string): 'ok' | 'warn' | 'bad' {
  let h: 'ok' | 'warn' | 'bad' = 'ok'
  for (const i of issues) {
    if (i.resource !== id) continue
    if (i.severity === 'error') return 'bad'
    h = 'warn'
  }
  return h
}
