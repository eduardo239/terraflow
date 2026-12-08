import type Anthropic from '@anthropic-ai/sdk'
import { PROVIDER_LIST, PROVIDERS, resourceDef } from '../catalog'
import { isRef, isRefList, type FieldDef, type Value } from '../catalog/types'
import { generate, resourceHcl } from '../core/generate'
import { buildGraph } from '../core/graph'
import { createResource, LIMITS, LOCAL_NAME, parseProject, removeResource, sanitizeValues, serializeProject, type Project, type Settings } from '../core/project'
import { validate } from '../core/validate'

/**
 * Tools the agent can call. They only ever touch a *draft* copy of the project;
 * the user reviews the result and applies or discards it.
 *
 * Every mutation goes through the same sanitizers as an imported file
 * (`sanitizeValues`, `parseProject`), so the agent can't put anything in a
 * project that a hand-edited JSON couldn't. HCL is still produced only by
 * `generate()`, which escapes every value.
 */

export interface ToolOutcome {
  draft: Project
  content: string
  isError: boolean
  /** True when the draft changed. */
  changed: boolean
}

class ToolError extends Error {}

const MAX_RESULT = 24_000
const MAX_INPUT = 64_000

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function reqString(input: Record<string, unknown>, key: string, max = 200): string {
  const v = input[key]
  if (typeof v !== 'string' || !v || v.length > max) throw new ToolError(`"${key}" must be a non-empty string (max ${max} chars).`)
  return v
}

function optString(input: Record<string, unknown>, key: string, max = 200): string | undefined {
  const v = input[key]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string' || v.length > max) throw new ToolError(`"${key}" must be a string (max ${max} chars).`)
  return v
}

function findResource(draft: Project, id: string) {
  const r = draft.resources.find((x) => x.id === id)
  if (!r) throw new ToolError(`No resource with id "${id}". Call get_project to see the ids.`)
  return r
}

function clip(s: string): string {
  return s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}\n… (truncated, ${s.length - MAX_RESULT} more chars)` : s
}

// ------------------------------------------------------------ descriptions

function describeField(f: FieldDef, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = { attr: f.attr, kind: f.kind, label: f.label.en }
  if (f.required) out.required = true
  if (f.help) out.help = f.help.en
  switch (f.kind) {
    case 'string':
      if (f.default !== undefined) out.default = f.default
      if (f.pattern) out.pattern = f.pattern.re
      if (f.suggestions) out.suggestions = f.suggestions
      if (f.vars) out.module_vars = f.vars
      if (f.ref) out.may_reference = f.ref.targets
      if (f.cidr) out.cidr = true
      break
    case 'number':
      Object.assign(out, { default: f.default, min: f.min, max: f.max, integer: f.integer })
      break
    case 'bool':
      if (f.default !== undefined) out.default = f.default
      break
    case 'enum':
      out.options = f.options
      if (f.default !== undefined) out.default = f.default
      break
    case 'list':
      if (f.itemPattern) out.item_pattern = f.itemPattern.re
      if (f.suggestions) out.suggestions = f.suggestions
      if (f.cidr) out.cidr = true
      break
    case 'map':
      if (f.keyPattern) out.key_pattern = f.keyPattern.re
      break
    case 'ref':
      out.targets = f.targets
      break
    case 'refs':
      out.targets = f.targets
      if (f.literal) out.literal_pattern = f.literal.re
      break
    case 'block':
      Object.assign(out, { min: f.min, max: f.max })
      out.fields = depth < 4 ? f.fields.map((x) => describeField(x, depth + 1)) : '…'
      break
  }
  return out
}

function projectSummary(draft: Project) {
  return {
    name: draft.name,
    settings: draft.settings,
    resources: draft.resources.map((r) => ({ id: r.id, type: r.type, name: r.name, values: r.values })),
  }
}

/** Top-level fields that can point to another resource of the module, with the types they accept. */
function linkFields(fields: FieldDef[]): { attr: string; required: boolean; targets: string[] }[] {
  return fields.flatMap((f) => {
    if (f.kind === 'ref' || f.kind === 'refs') return [{ attr: f.attr, required: !!f.required, targets: f.targets }]
    if (f.kind === 'string' && f.ref) return [{ attr: f.attr, required: !!f.required, targets: f.ref.targets }]
    return []
  })
}

const linked = (v: unknown) => isRef(v) || (isRefList(v) && v.some(isRef))

/**
 * What a resource still needs to be connected: required references that are
 * not set (create or pick the target), and optional references left empty
 * although a matching resource already exists in the module.
 */
function linkStatus(draft: Project, id: string) {
  const r = draft.resources.find((x) => x.id === id)
  const def = r && resourceDef(r.type)
  if (!r || !def) return {}
  const present = new Set(draft.resources.filter((x) => x.id !== id).map((x) => x.type))
  const missing: { attr: string; accepts: string[] }[] = []
  const available: { attr: string; candidates: { id: string; name: string; type: string }[] }[] = []
  for (const f of linkFields(def.fields)) {
    const v = r.values[f.attr]
    if (linked(v) || (typeof v === 'string' && v) || (typeof v === 'object' && v !== null && '$var' in v)) continue
    if (f.required) missing.push({ attr: f.attr, accepts: f.targets })
    else if (f.targets.some((t) => present.has(t))) {
      available.push({ attr: f.attr, candidates: draft.resources.filter((x) => x.id !== id && f.targets.includes(x.type)).map((x) => ({ id: x.id, name: x.name, type: x.type })) })
    }
  }
  return {
    ...(missing.length ? { missing_required_links: missing } : {}),
    ...(available.length ? { unlinked_but_available: available } : {}),
  }
}

/** Resources with no reference to or from anything else in the module. */
function unconnected(draft: Project) {
  if (draft.resources.length < 2) return []
  const g = buildGraph(draft)
  const touched = new Set(g.edges.flatMap((e) => [e.from, e.to]))
  return draft.resources.filter((r) => !touched.has(r.id)).map((r) => ({ id: r.id, name: r.name, type: r.type }))
}

function issuesFor(draft: Project, id?: string) {
  return validate(draft)
    .filter((i) => !id || i.resource === id)
    .map((i) => ({
      severity: i.severity,
      resource: i.resource ? draft.resources.find((r) => r.id === i.resource)?.name : undefined,
      path: i.path,
      message: i.msg.en,
    }))
}

// ------------------------------------------------------------ handlers

type Handler = (draft: Project, input: Record<string, unknown>) => { draft: Project; result: unknown; changed?: boolean }

const handlers: Record<string, Handler> = {
  list_resource_types(draft, input) {
    const provider = optString(input, 'provider', 20)
    if (provider && !Object.prototype.hasOwnProperty.call(PROVIDERS, provider)) throw new ToolError(`Unknown provider "${provider}". Use one of: ${Object.keys(PROVIDERS).join(', ')}.`)
    const list = PROVIDER_LIST.filter((p) => !provider || p.id === provider)
    return { draft, result: list.map((p) => ({ provider: p.id, version: p.version, types: p.resources.map((r) => ({ type: r.type, label: r.label.en, group: r.group })) })) }
  },

  describe_resource_type(draft, input) {
    const def = resourceDef(reqString(input, 'type'))
    if (!def) throw new ToolError('Unknown resource type. Call list_resource_types.')
    const links = linkFields(def.fields)
    return {
      draft,
      result: {
        type: def.type,
        label: def.label.en,
        description: def.description.en,
        requires: links.filter((l) => l.required).map((l) => ({ attr: l.attr, one_of: l.targets })),
        can_link_to: links.filter((l) => !l.required).map((l) => ({ attr: l.attr, one_of: l.targets })),
        fields: def.fields.map((f) => describeField(f)),
      },
    }
  },

  get_project(draft) {
    return { draft, result: projectSummary(draft) }
  },

  add_resource(draft, input) {
    const type = reqString(input, 'type')
    const name = optString(input, 'name', 63)
    if (!resourceDef(type)) throw new ToolError(`Unknown resource type "${type}". Call list_resource_types.`)
    if (draft.resources.length >= LIMITS.resources) throw new ToolError(`The project already has the maximum of ${LIMITS.resources} resources.`)
    const r = createResource(draft, type)
    if (name) {
      if (!LOCAL_NAME.test(name)) throw new ToolError('name must match ^[a-z_][a-z0-9_]{0,62}$.')
      if (draft.resources.some((x) => x.name === name)) throw new ToolError(`The name "${name}" is already in use.`)
      r.name = name
    }
    const next = { ...draft, resources: [...draft.resources, r] }
    return { draft: next, changed: true, result: { id: r.id, type: r.type, name: r.name, values: r.values, ...linkStatus(next, r.id), issues: issuesFor(next, r.id) } }
  },

  set_values(draft, input) {
    const r = findResource(draft, reqString(input, 'id', 40))
    const values = input.values
    if (!isObj(values)) throw new ToolError('"values" must be an object of attribute → value.')
    if (JSON.stringify(values).length > MAX_INPUT) throw new ToolError('"values" is too large.')
    const def = resourceDef(r.type)!
    const merged: Record<string, unknown> = { ...r.values }
    for (const [k, v] of Object.entries(values)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      if (v === null) delete merged[k]
      else merged[k] = v
    }
    const ids = new Map(draft.resources.map((x) => [x.id, x.type]))
    const clean = sanitizeValues(merged, def.fields, ids)
    const rejected = Object.keys(values).filter((k) => values[k] !== null && !sameJson(clean[k], values[k]))
    const next = { ...draft, resources: draft.resources.map((x) => (x.id === r.id ? { ...x, values: clean } : x)) }
    return {
      draft: next,
      changed: true,
      result: {
        values: clean,
        rejected: rejected.length ? rejected.map((k) => ({ attr: k, reason: 'not stored as given: unknown attribute, wrong type, nested attributes that do not exist, or a reference to a resource type this field does not accept; compare with "values" and describe_resource_type' })) : undefined,
        ...linkStatus(next, r.id),
        issues: issuesFor(next, r.id),
      },
    }
  },

  rename_resource(draft, input) {
    const r = findResource(draft, reqString(input, 'id', 40))
    const name = reqString(input, 'name', 63)
    if (!LOCAL_NAME.test(name)) throw new ToolError('name must match ^[a-z_][a-z0-9_]{0,62}$.')
    if (draft.resources.some((x) => x.name === name && x.id !== r.id)) throw new ToolError(`The name "${name}" is already in use.`)
    return { draft: { ...draft, resources: draft.resources.map((x) => (x.id === r.id ? { ...x, name } : x)) }, changed: true, result: { id: r.id, name } }
  },

  remove_resource(draft, input) {
    const r = findResource(draft, reqString(input, 'id', 40))
    return { draft: removeResource(draft, r.id), changed: true, result: { removed: r.name } }
  },

  update_settings(draft, input) {
    const patch = input.settings
    if (!isObj(patch)) throw new ToolError('"settings" must be an object.')
    const allowed: (keyof Settings)[] = ['projectId', 'region', 'zone', 'orgId', 'billingAccount', 'githubOwner', 'awsRegion', 'includeProvider', 'constraint', 'includeLock']
    const unknown = Object.keys(patch).filter((k) => !allowed.includes(k as keyof Settings))
    if (unknown.length) throw new ToolError(`Unknown settings: ${unknown.join(', ')}. Allowed: ${allowed.join(', ')}.`)
    const name = optString(input, 'module_name', 63)
    // Round-trip through the importer: same validation as a project file.
    const candidate = { ...draft, name: name ?? draft.name, settings: { ...draft.settings, ...patch } as Settings }
    const parsed = parseProject(serializeProject(candidate)).project
    const next = { ...draft, name: parsed.name === 'imported' && name !== 'imported' ? draft.name : parsed.name, settings: parsed.settings }
    const rejected = Object.keys(patch).filter((k) => !sameJson(next.settings[k as keyof Settings], patch[k]))
    if (name && next.name !== name) rejected.push('module_name')
    return { draft: next, changed: true, result: { name: next.name, settings: next.settings, rejected: rejected.length ? rejected : undefined } }
  },

  validate_project(draft) {
    const issues = issuesFor(draft)
    const loose = unconnected(draft)
    const missing = draft.resources.flatMap((r) => {
      const s = linkStatus(draft, r.id)
      return s.missing_required_links ? [{ resource: r.name, missing: s.missing_required_links }] : []
    })
    return {
      draft,
      result: {
        errors: issues.filter((i) => i.severity === 'error').length,
        warnings: issues.filter((i) => i.severity !== 'error').length,
        issues,
        ...(missing.length ? { missing_required_links: missing } : {}),
        ...(loose.length ? { unconnected_resources: loose } : {}),
      },
    }
  },

  preview_hcl(draft, input) {
    const id = optString(input, 'id', 40)
    if (id) return { draft, result: resourceHcl(draft, findResource(draft, id)) }
    return { draft, result: generate(draft).filter((f) => f.lang === 'hcl').map((f) => `# ${f.path}\n${f.content}`).join('\n') }
  },
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b as Value)
}

/** Runs one tool call against the draft. Never throws: errors become `isError` results the model can read. */
export function runTool(draft: Project, name: string, input: unknown): ToolOutcome {
  const handler = Object.prototype.hasOwnProperty.call(handlers, name) ? handlers[name] : undefined
  if (!handler) return { draft, content: `Unknown tool "${name}".`, isError: true, changed: false }
  if (!isObj(input)) return { draft, content: 'Tool input must be a JSON object.', isError: true, changed: false }
  try {
    const out = handler(draft, input)
    const content = typeof out.result === 'string' ? out.result : JSON.stringify(out.result)
    return { draft: out.draft, content: clip(content), isError: false, changed: !!out.changed }
  } catch (e) {
    const msg = e instanceof ToolError ? e.message : `Tool failed: ${(e as Error).message}`
    return { draft, content: msg, isError: true, changed: false }
  }
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object' as const, properties, required, additionalProperties: false })

/** Tool definitions sent to the API. Order is fixed so the prompt cache prefix stays stable. */
export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'list_resource_types',
    description: 'Lists the resource types this app supports, grouped by provider (google, aws, github). Only these types can be added.',
    input_schema: obj({ provider: { type: 'string', enum: Object.keys(PROVIDERS), description: 'Only list this provider.' } }),
  },
  {
    name: 'describe_resource_type',
    description: 'Returns the fields of a resource type: attribute names, kinds, required fields, enum options, patterns, which resource types a reference field accepts, and nested blocks. "requires" lists the references the type cannot exist without; "can_link_to" lists optional references. Call it before setting values on a type you have not described yet.',
    input_schema: obj({ type: { type: 'string', description: 'Terraform resource type, e.g. google_compute_network.' } }, ['type']),
  },
  {
    name: 'get_project',
    description: 'Returns the current draft: module name, settings and every resource with its id, type, local name and values.',
    input_schema: obj({}),
  },
  {
    name: 'add_resource',
    description: 'Adds a resource of a supported type with default values (references auto-link to the latest matching resource). Returns its id, values, validation issues, "missing_required_links" (resources it needs that do not exist yet: create them) and "unlinked_but_available" (existing resources it could reference: link them with set_values).',
    input_schema: obj({
      type: { type: 'string', description: 'Terraform resource type from list_resource_types.' },
      name: { type: 'string', description: 'Optional Terraform local name (lowercase, digits, _). A unique one is generated otherwise.' },
    }, ['type']),
  },
  {
    name: 'set_values',
    description: 'Merges attribute values into a resource. Value shapes: string, number, boolean, string[] (list), {key: value} (map), {"$ref": "<resource id>"} (reference), [{"$ref": "<id>"}, ...] (list of references), {"$var": "<module var>"} (module variable), [{...}] (nested blocks). null removes an attribute. Values that do not fit the field definition are rejected and listed in "rejected".',
    input_schema: obj({
      id: { type: 'string', description: 'Resource id from get_project or add_resource.' },
      values: { type: 'object', description: 'Attribute → value.', additionalProperties: true },
    }, ['id', 'values']),
  },
  {
    name: 'rename_resource',
    description: 'Changes the Terraform local name of a resource.',
    input_schema: obj({ id: { type: 'string' }, name: { type: 'string' } }, ['id', 'name']),
  },
  {
    name: 'remove_resource',
    description: 'Removes a resource and clears every reference to it.',
    input_schema: obj({ id: { type: 'string' } }, ['id']),
  },
  {
    name: 'update_settings',
    description: 'Changes module settings: projectId, region, zone, orgId, billingAccount, githubOwner, awsRegion, includeProvider, constraint ("exact" | "pessimistic"), includeLock; and optionally the module name.',
    input_schema: obj({
      settings: { type: 'object', additionalProperties: true, description: 'Partial settings object.' },
      module_name: { type: 'string', description: 'Optional new module name (lowercase, digits, - and _).' },
    }, ['settings']),
  },
  {
    name: 'validate_project',
    description: 'Runs the same checks as the Problems tab (required fields, patterns, CIDR overlaps, broken references, open firewalls…) and returns every issue, plus "missing_required_links" and "unconnected_resources" (resources with no reference to or from anything else).',
    input_schema: obj({}),
  },
  {
    name: 'preview_hcl',
    description: 'Returns the generated Terraform for one resource (with id) or for the whole module.',
    input_schema: obj({ id: { type: 'string', description: 'Optional resource id.' } }),
  },
]
