import { providerOf, resourceDef } from '../catalog'
import { isRef, isRefList, type BlockItem, type FieldDef, type Values } from '../catalog/types'
import type { Project } from './project'

export interface GNode { id: string; type: string; name: string; lane: string }
/** `ref`: the resource at `to` references `from`. `applies`: a firewall rule reaches a VM. */
export interface GEdge { id: string; from: string; to: string; rel: 'ref' | 'applies'; label: string }
export interface Graph { nodes: GNode[]; edges: GEdge[] }

function refs(fields: FieldDef[], values: Values, path: string, out: { id: string; attr: string }[]) {
  for (const f of fields) {
    const v = values[f.attr]
    if ((f.kind === 'ref' || (f.kind === 'string' && f.ref)) && isRef(v)) out.push({ id: v.$ref, attr: path + f.attr })
    if (f.kind === 'refs' && isRefList(v)) for (const x of v) if (isRef(x)) out.push({ id: x.$ref, attr: path + f.attr })
    if (f.kind === 'block' && Array.isArray(v)) (v as BlockItem[]).forEach((b) => refs(f.fields, b, `${path}${f.attr}.`, out))
  }
}

/** Network a VM lives in, through its subnet or direct network reference. */
function vmNetworks(project: Project, values: Values): Set<string> {
  const nets = new Set<string>()
  for (const nic of (values.network_interface as BlockItem[] | undefined) ?? []) {
    if (isRef(nic.network)) nets.add(nic.network.$ref)
    if (isRef(nic.subnetwork)) {
      const sub = project.resources.find((r) => r.id === (nic.subnetwork as { $ref: string }).$ref)
      if (sub && isRef(sub.values.network)) nets.add(sub.values.network.$ref)
    }
  }
  return nets
}

export function buildGraph(project: Project): Graph {
  const p = providerOf(project.provider.id)
  const lanes = new Set(p.lanes.map((l) => l.id))
  const nodes: GNode[] = []
  const edges: GEdge[] = []
  const ids = new Set(project.resources.map((r) => r.id))
  for (const r of project.resources) {
    const def = resourceDef(r.type)
    if (!def || !lanes.has(def.lane)) continue
    nodes.push({ id: r.id, type: r.type, name: r.name, lane: def.lane })
    const found: { id: string; attr: string }[] = []
    refs(def.fields, r.values, '', found)
    for (const f of found) {
      if (!ids.has(f.id)) continue
      const key = `${f.id}->${r.id}`
      if (!edges.some((e) => e.id === key)) edges.push({ id: key, from: f.id, to: r.id, rel: 'ref', label: f.attr.split('.').pop()! })
    }
  }

  // Firewall rules → VMs they apply to (same network, and matching target tags if any).
  const vms = project.resources.filter((r) => r.type === 'google_compute_instance')
  for (const fw of project.resources.filter((r) => r.type === 'google_compute_firewall')) {
    if (!isRef(fw.values.network) || fw.values.disabled === true) continue
    const net = fw.values.network.$ref
    const targets = (fw.values.target_tags as string[] | undefined) ?? []
    for (const vm of vms) {
      if (!vmNetworks(project, vm.values).has(net)) continue
      const tags = (vm.values.tags as string[] | undefined) ?? []
      if (targets.length && !targets.some((t) => tags.includes(t))) continue
      edges.push({ id: `${fw.id}=>${vm.id}`, from: fw.id, to: vm.id, rel: 'applies', label: targets.length ? targets.filter((t) => tags.includes(t)).join(', ') : '*' })
    }
  }
  return { nodes, edges }
}

/** Every node connected upstream or downstream of `id`. */
export function lineage(g: Graph, id: string): Set<string> {
  const seen = new Set([id])
  for (const dir of ['in', 'out'] as const) {
    const stack = [id]
    while (stack.length) {
      const cur = stack.pop()!
      for (const e of g.edges) {
        if (e.rel === 'applies' && cur !== id) continue
        const next = dir === 'in' ? (e.to === cur ? e.from : null) : (e.from === cur ? e.to : null)
        if (next && !seen.has(next)) { seen.add(next); stack.push(next) }
      }
    }
  }
  return seen
}
