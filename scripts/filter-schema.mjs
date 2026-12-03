// Reduces `terraform providers schema -json` output to the resources listed in
// src/catalog/google/provider.json, keeping only what the catalog and its tests need.
// Usage: node scripts/filter-schema.mjs <schema.json> <source> <version> <terraformVersion>
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [file, source, version, terraformVersion] = process.argv.slice(2)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { resources } = JSON.parse(readFileSync(join(root, 'src/catalog/google/provider.json'), 'utf8'))
const all = JSON.parse(readFileSync(file, 'utf8'))
const provider = all.provider_schemas[`registry.terraform.io/${source}`]
if (!provider) throw new Error(`provider ${source} not found in schema`)

function block(b) {
  const out = {}
  if (b.attributes) {
    out.attributes = {}
    for (const [k, a] of Object.entries(b.attributes).sort(([x], [y]) => x.localeCompare(y))) {
      const attr = { type: a.type }
      for (const f of ['required', 'optional', 'computed', 'sensitive', 'deprecated']) if (a[f]) attr[f] = true
      if (a.description) attr.description = a.description
      out.attributes[k] = attr
    }
  }
  if (b.block_types) {
    out.block_types = {}
    for (const [k, t] of Object.entries(b.block_types).sort(([x], [y]) => x.localeCompare(y))) {
      if (k === 'timeouts') continue
      const bt = { nesting_mode: t.nesting_mode }
      if (t.min_items) bt.min_items = t.min_items
      if (t.max_items) bt.max_items = t.max_items
      bt.block = block(t.block)
      out.block_types[k] = bt
    }
  }
  if (b.deprecated) out.deprecated = true
  return out
}

const out = { source, version, terraformVersion, resources: {} }
for (const r of resources) {
  const s = provider.resource_schemas[r]
  if (!s) throw new Error(`resource ${r} not found in ${source} ${version}`)
  out.resources[r] = { version: s.version, block: block(s.block) }
}
process.stdout.write(JSON.stringify(out, null, 1) + '\n')
