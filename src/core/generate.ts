import { docsUrl, providerOf, resourceDef } from '../catalog'
import { isRef, isRefList, isVar, type BlockItem, type FieldDef, type ModuleVar, type ProviderDef, type Values } from '../catalog/types'
import { APP_VERSION, serializeProject, type Project, type Resource } from './project'
import { attr, blank, block, comment, file, heredoc, list, object, quote, render, type Node } from './hcl'

export interface GeneratedFile { path: string; content: string; lang: 'hcl' | 'md' | 'json' }

const VAR_META: Record<ModuleVar, { description: string; setting: 'projectId' | 'region' | 'zone' }> = {
  project_id: { description: 'Google Cloud project ID.', setting: 'projectId' },
  region: { description: 'Default region for regional resources.', setting: 'region' },
  zone: { description: 'Default zone for zonal resources.', setting: 'zone' },
}

export function versionConstraint(p: ProviderDef, mode: Project['settings']['constraint']): string {
  if (mode === 'exact') return p.version
  const [maj, min] = p.version.split('.')
  return `~> ${maj}.${min}`
}

/** True when a value would produce something in HCL. */
export function isSet(f: FieldDef, v: unknown): boolean {
  if (v === undefined || v === null) return false
  if (f.kind === 'string') return isVar(v) || (typeof v === 'string' && v !== '')
  if (f.kind === 'list' || f.kind === 'block') return Array.isArray(v) && v.length > 0
  if (f.kind === 'map') return typeof v === 'object' && Object.keys(v as object).length > 0
  if (f.kind === 'ref') return isRef(v)
  if (f.kind === 'refs') return isRefList(v) && v.length > 0
  if (f.kind === 'number') return typeof v === 'number' && Number.isFinite(v)
  return true
}

interface Ctx { project: Project; vars: Set<ModuleVar> }

function refExpr(ctx: Ctx, id: string, out: string): string | null {
  const r = ctx.project.resources.find((x) => x.id === id)
  return r ? `${r.type}.${r.name}.${out}` : null
}

function body(ctx: Ctx, fields: FieldDef[], values: Values, depth: number, fixed: Record<string, string> = {}): Node[] {
  const attrs: Node[] = []
  const blocks: Node[] = []
  const indent = '  '.repeat(depth)
  for (const f of fields) {
    const v = values[f.attr]
    if (!isSet(f, v)) continue
    switch (f.kind) {
      case 'string':
        if (isVar(v)) { ctx.vars.add(v.$var); attrs.push(attr(f.attr, `var.${v.$var}`)) }
        else if (f.multiline && (v as string).includes('\n')) attrs.push(attr(f.attr, heredoc(v as string, indent)))
        else attrs.push(attr(f.attr, quote(v as string)))
        break
      case 'enum': attrs.push(attr(f.attr, quote(v as string))); break
      case 'number': attrs.push(attr(f.attr, String(v))); break
      case 'bool': attrs.push(attr(f.attr, v ? 'true' : 'false')); break
      case 'list': attrs.push(attr(f.attr, list((v as string[]).map(quote)))); break
      case 'map': attrs.push(attr(f.attr, object(Object.entries(v as Record<string, string>).map(([k, x]) => [k, quote(x)])))); break
      case 'ref': {
        const e = refExpr(ctx, (v as { $ref: string }).$ref, f.output)
        if (e) attrs.push(attr(f.attr, e))
        break
      }
      case 'refs': {
        const exprs = (v as { $ref: string }[]).map((x) => refExpr(ctx, x.$ref, f.output)).filter((e): e is string => !!e)
        if (exprs.length) attrs.push(attr(f.attr, list(exprs)))
        break
      }
      case 'block':
        for (const item of v as BlockItem[]) blocks.push(block(f.attr, [], body(ctx, f.fields, item, depth + 1)))
        break
    }
  }
  for (const [k, expr] of Object.entries(fixed)) attrs.push(attr(k, expr))
  // Attributes first, then nested blocks (Terraform style guide).
  return blocks.length && attrs.length ? [...attrs, blank, ...interleave(blocks)] : [...attrs, ...interleave(blocks)]
}

function interleave(blocks: Node[]): Node[] {
  return blocks.flatMap((b, i) => (i ? [blank, b] : [b]))
}

/** Resources sorted so that dependencies come first (catalog order, then creation order). */
function ordered(project: Project) {
  const p = providerOf(project.provider.id)
  const rank = new Map(p.resources.map((r, i) => [r.type, i]))
  return [...project.resources].sort((a, b) => (rank.get(a.type) ?? 99) - (rank.get(b.type) ?? 99))
}

/** HCL of a single resource, for the inspector preview. */
export function resourceHcl(project: Project, r: Resource): string {
  const def = resourceDef(r.type)
  if (!def) return ''
  return render([block('resource', [r.type, r.name], body({ project, vars: new Set() }, def.fields, r.values, 1, def.fixed))])
}

export function generate(project: Project): GeneratedFile[] {
  const p = providerOf(project.provider.id)
  const s = project.settings
  const ctx: Ctx = { project, vars: new Set() }

  // main.tf
  const resources = ordered(project).map((r) => {
    const def = resourceDef(r.type)!
    return block('resource', [r.type, r.name], body(ctx, def.fields, r.values, 1, def.fixed))
  })

  // providers.tf
  const providerNodes: Node[] = []
  if (s.includeProvider) {
    for (const a of p.providerArgs) ctx.vars.add(a.var)
    providerNodes.push(block('provider', [p.local], p.providerArgs.map((a) => attr(a.attr, `var.${a.var}`))))
  }

  // variables.tf
  const order: ModuleVar[] = ['project_id', 'region', 'zone']
  const variables = order.filter((v) => ctx.vars.has(v)).map((v) => {
    const meta = VAR_META[v]
    const def = s[meta.setting].trim()
    const b: Node[] = [attr('description', quote(meta.description)), attr('type', 'string')]
    if (def) b.push(attr('default', quote(def)))
    return block('variable', [v], b)
  })

  // outputs.tf
  const outputs: Node[] = []
  // `<local name>_<output>` can collide across resources (e.g. `psc_ip` + `address` and `psc` + `ip_address`).
  const taken = new Set<string>()
  const outputName = (base: string) => {
    let n = base
    for (let i = 2; taken.has(n); i++) n = `${base}_${i}`
    taken.add(n)
    return n
  }
  for (const r of ordered(project)) {
    const def = resourceDef(r.type)!
    for (const o of def.outputs) {
      if (o.when && !o.when(r.values)) continue
      outputs.push(block('output', [outputName(`${r.name}_${o.name}`)], [attr('description', quote(o.description.en)), attr('value', `${r.type}.${r.name}.${o.expr}`)]))
    }
  }

  const versions = block('terraform', [], [
    attr('required_version', quote('>= 1.5.0')),
    blank,
    block('required_providers', [], [
      attr(p.local, `{\n      source  = ${quote(p.source)}\n      version = ${quote(versionConstraint(p, s.constraint))}\n    }`),
    ]),
  ])

  const header = comment(`Generated by Terranow ${APP_VERSION} for ${p.source} ${p.version}.`)
  const files: GeneratedFile[] = [
    { path: 'versions.tf', content: file([header, versions]).replace(/^(# .*)\n\n/, '$1\n'), lang: 'hcl' },
  ]
  if (providerNodes.length) files.push({ path: 'providers.tf', content: file(providerNodes), lang: 'hcl' })
  files.push({ path: 'main.tf', content: resources.length ? file(resources) : '# No resources yet.\n', lang: 'hcl' })
  if (variables.length) files.push({ path: 'variables.tf', content: file(variables), lang: 'hcl' })
  if (outputs.length) files.push({ path: 'outputs.tf', content: file(outputs), lang: 'hcl' })
  if (s.includeLock && s.includeProvider) files.push({ path: '.terraform.lock.hcl', content: p.lockFile, lang: 'hcl' })
  files.push({ path: 'README.md', content: readme(project, p, variables.length > 0), lang: 'md' })
  files.push({ path: 'terranow.json', content: serializeProject(project), lang: 'json' })
  return files
}

function readme(project: Project, p: ProviderDef, hasVars: boolean): string {
  const rows = ordered(project).map((r) => {
    const def = resourceDef(r.type)!
    return `| \`${r.type}.${r.name}\` | ${def.label.en} | [docs](${docsUrl(p, def)}) |`
  })
  const lines = [
    `# ${project.name}`,
    '',
    `Terraform module generated by Terranow ${APP_VERSION}.`,
    '',
    `- Provider: \`${p.source}\` **${p.version}** (constraint \`${versionConstraint(p, project.settings.constraint)}\`)`,
    `- Schema validated with Terraform ${p.terraformVersion}`,
    '',
    '## Resources',
    '',
    '| Address | Kind | Docs |',
    '|---|---|---|',
    ...rows,
    '',
    '## Usage',
    '',
    '```bash',
    'terraform init',
    hasVars && !project.settings.projectId ? 'terraform plan -var="project_id=<your-project>"' : 'terraform plan',
    '```',
    '',
  ]
  if (!project.settings.includeProvider) {
    lines.push('This is a child module: configure the `google` provider in the calling root module.', '', '```hcl', `module "${project.name.replace(/-/g, '_')}" {`, `  source = "./${project.name}"`, '}', '```', '')
  }
  lines.push('Re-open `terranow.json` in Terranow to keep editing this module.', '')
  return lines.join('\n')
}
