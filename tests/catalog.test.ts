import { describe, expect, it } from 'vitest'
import { PROVIDERS } from '../src/catalog'
import awsMeta from '../src/catalog/aws/provider.json'
import awsSchema from '../src/catalog/aws/schema.json'
import githubMeta from '../src/catalog/github/provider.json'
import githubSchema from '../src/catalog/github/schema.json'
import googleMeta from '../src/catalog/google/provider.json'
import googleSchema from '../src/catalog/google/schema.json'
import type { FieldDef } from '../src/catalog/types'

/** Every catalog with its pinned version and schema snapshot. */
const CATALOGS = [
  { id: 'google', meta: googleMeta, schema: googleSchema },
  { id: 'github', meta: githubMeta, schema: githubSchema },
  { id: 'aws', meta: awsMeta, schema: awsSchema },
]

interface SAttr { type: unknown; required?: boolean; optional?: boolean; computed?: boolean; deprecated?: boolean }
interface SBlock { deprecated?: boolean; attributes?: Record<string, SAttr>; block_types?: Record<string, { nesting_mode: string; min_items?: number; max_items?: number; block: SBlock }> }

const EXPECTED: Record<FieldDef['kind'], (t: unknown) => boolean> = {
  string: (t) => t === 'string',
  enum: (t) => t === 'string',
  ref: (t) => t === 'string',
  refs: (t) => Array.isArray(t) && (t[0] === 'list' || t[0] === 'set') && t[1] === 'string',
  number: (t) => t === 'number',
  bool: (t) => t === 'bool',
  list: (t) => Array.isArray(t) && (t[0] === 'list' || t[0] === 'set') && t[1] === 'string',
  map: (t) => Array.isArray(t) && t[0] === 'map' && t[1] === 'string',
  block: () => false,
}

/** Walks curated fields against the official schema of the pinned provider version. */
function check(type: string, fields: FieldDef[], block: SBlock, path: string, errors: string[], version: string) {
  for (const f of fields) {
    const where = `${type}.${path}${f.attr}`
    if (f.kind === 'block') {
      const bt = block.block_types?.[f.attr]
      if (!bt) { errors.push(`${where}: block not in schema`); continue }
      if (bt.block.deprecated) errors.push(`${where}: block is deprecated in ${version}`)
      if (bt.max_items && (f.max ?? Infinity) > bt.max_items) errors.push(`${where}: max ${f.max} > schema max_items ${bt.max_items}`)
      if (bt.min_items && (f.min ?? 0) < bt.min_items) errors.push(`${where}: min ${f.min} < schema min_items ${bt.min_items}`)
      if (bt.block.attributes) {
        const covered = new Set(f.fields.map((x) => x.attr))
        for (const [k, a] of Object.entries(bt.block.attributes)) if (a.required && !covered.has(k)) errors.push(`${where}.${k}: required by schema but not in catalog`)
      }
      check(type, f.fields, bt.block, `${path}${f.attr}.`, errors, version)
      continue
    }
    const a = block.attributes?.[f.attr]
    if (!a) { errors.push(`${where}: attribute not in schema`); continue }
    if (!a.optional && !a.required) errors.push(`${where}: attribute is computed-only`)
    if (a.deprecated) errors.push(`${where}: attribute is deprecated in ${version}`)
    if (!EXPECTED[f.kind](a.type)) errors.push(`${where}: kind ${f.kind} does not match schema type ${JSON.stringify(a.type)}`)
    if (a.required && !f.required && !(f.kind === 'list' && f.keepEmpty)) errors.push(`${where}: required by schema but optional in catalog`)
  }
}

for (const { id, meta, schema } of CATALOGS) describe(`catalog matches ${meta.source} ${meta.version}`, () => {
  it('snapshot is for the pinned version', () => {
    expect(schema.source).toBe(meta.source)
    expect(schema.version).toBe(meta.version)
    expect(PROVIDERS[id].version).toBe(meta.version)
    expect(PROVIDERS[id].lockFile).toContain(`version     = "${meta.version}"`)
  })

  for (const def of PROVIDERS[id].resources) {
    it(def.type, () => {
      const s = (schema.resources as Record<string, { block: SBlock }>)[def.type]
      expect(s, 'resource listed in provider.json').toBeTruthy()
      const errors: string[] = []
      check(def.type, def.fields, s.block, '', errors, meta.version)
      const covered = new Set(def.fields.map((f) => f.attr))
      for (const [k, a] of Object.entries(s.block.attributes ?? {})) if (a.required && !covered.has(k)) errors.push(`${def.type}.${k}: required by schema but not in catalog`)
      for (const [k, b] of Object.entries(s.block.block_types ?? {})) if (b.min_items && !covered.has(k)) errors.push(`${def.type}.${k}: required block not in catalog`)
      for (const k of Object.keys(def.fixed ?? {})) {
        const a = s.block.attributes?.[k]
        if (!a || (!a.optional && !a.required) || a.deprecated) errors.push(`${def.type}.${k}: fixed argument not settable in schema`)
        if (covered.has(k)) errors.push(`${def.type}.${k}: fixed argument also exposed as a field`)
      }
      expect(errors).toEqual([])
    })
  }

  it('every resource type in provider.json has a catalog entry', () => {
    expect(PROVIDERS[id].resources.map((r) => r.type).sort()).toEqual([...meta.resources].sort())
  })

  it('field defaults satisfy their own constraints', () => {
    const walk = (fields: FieldDef[]) => {
      for (const f of fields) {
        if (f.kind === 'enum' && f.default) expect(f.options).toContain(f.default)
        if (f.kind === 'number' && f.default !== undefined) {
          if (f.min !== undefined) expect(f.default).toBeGreaterThanOrEqual(f.min)
          if (f.max !== undefined) expect(f.default).toBeLessThanOrEqual(f.max)
        }
        if (f.kind === 'block') walk(f.fields)
      }
    }
    for (const def of PROVIDERS[id].resources) walk(def.fields)
  })
})
