import { github } from './github'
import { google } from './google'
import type { FieldDef, LaneDef, ProviderDef, ResourceDef, SchemaBlock } from './types'

/** Every provider catalog shipped with the app, in the order of the lock file (by source address). Add new providers here. */
export const PROVIDERS: Record<string, ProviderDef> = { google, github }
export const PROVIDER_LIST: ProviderDef[] = Object.values(PROVIDERS)
/** Diagram lanes of every provider. */
export const LANES: LaneDef[] = PROVIDER_LIST.flatMap((p) => p.lanes)

export function providerOf(id: string): ProviderDef {
  const p = PROVIDERS[id]
  if (!p) throw new Error(`unknown provider ${id}`)
  return p
}

const byType = new Map<string, ResourceDef>()
const providerByType = new Map<string, ProviderDef>()
for (const p of PROVIDER_LIST) for (const r of p.resources) { byType.set(r.type, r); providerByType.set(r.type, p) }

export function resourceDef(type: string): ResourceDef | undefined {
  return byType.get(type)
}

/** Provider catalog a resource type belongs to. */
export function providerOfType(type: string): ProviderDef {
  const p = providerByType.get(type)
  if (!p) throw new Error(`unknown resource ${type}`)
  return p
}

export function docsUrl(p: ProviderDef, r: ResourceDef): string {
  return `https://registry.terraform.io/providers/${p.source}/${p.version}/docs/resources/${r.docs}`
}

/** Finds a field definition by dotted path (`boot_disk.0.initialize_params.0.image`). */
export function fieldAt(def: ResourceDef, path: string): FieldDef | undefined {
  let fields = def.fields
  let found: FieldDef | undefined
  for (const part of path.split('.')) {
    if (/^\d+$/.test(part)) continue
    found = fields.find((f) => f.attr === part)
    if (!found) return undefined
    fields = found.kind === 'block' ? found.fields : []
  }
  return found
}

/** Official description of an attribute or block from the provider schema snapshot. */
export function officialDescription(p: ProviderDef, type: string, path: string[]): string | undefined {
  let block: SchemaBlock | undefined = p.schema[type]?.block
  for (let i = 0; i < path.length - 1 && block; i++) block = block.block_types?.[path[i]]?.block
  const last = path[path.length - 1]
  return block?.attributes?.[last]?.description
}
