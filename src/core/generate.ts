import { docsUrl, providerOf, resourceDef } from '../catalog'
import { isRef, isRefList, isVar, MODULE_VARS, type BlockItem, type FieldDef, type ModuleVar, type ProviderDef, type RefItem, type RefTarget, type Values } from '../catalog/types'
import { APP_VERSION, serializeProject, type Project, type Resource } from './project'
import { attr, blank, block, comment, file, heredoc, list, object, quote, render, type Node } from './hcl'

export interface GeneratedFile { path: string; content: string; lang: 'hcl' | 'md' | 'json' }

const VAR_META: Record<ModuleVar, { description: string; setting?: 'projectId' | 'region' | 'zone' | 'orgId' | 'billingAccount'; sensitive?: boolean }> = {
  project_id: { description: 'Google Cloud project ID.', setting: 'projectId' },
  region: { description: 'Default region for regional resources.', setting: 'region' },
  zone: { description: 'Default zone for zonal resources.', setting: 'zone' },
  org_id: { description: 'Numeric ID of the Google Cloud organization.', setting: 'orgId' },
  billing_account: { description: 'Billing account ID (XXXXXX-XXXXXX-XXXXXX) for new projects.', setting: 'billingAccount' },
  vpn_shared_secret: { description: 'IKE pre-shared key for the VPN tunnels. Pass it with TF_VAR_vpn_shared_secret; never commit it.', sensitive: true },
  db_password: { description: 'Initial database password (Cloud SQL users, AlloyDB). Pass it with TF_VAR_db_password; never commit it.', sensitive: true },
}

export function versionConstraint(p: ProviderDef, mode: Project['settings']['constraint']): string {
  if (mode === 'exact') return p.version
  const [maj, min] = p.version.split('.')
  return `~> ${maj}.${min}`
}

/** True when a value would produce something in HCL. */
export function isSet(f: FieldDef, v: unknown): boolean {
  if (v === undefined || v === null) return false
  if (f.kind === 'string') return isVar(v) || (!!f.ref && isRef(v)) || (typeof v === 'string' && v !== '')
  if (f.kind === 'list' || f.kind === 'block') return Array.isArray(v) && v.length > 0
  if (f.kind === 'map') return typeof v === 'object' && Object.keys(v as object).length > 0
  if (f.kind === 'ref') return isRef(v)
  if (f.kind === 'refs') return isRefList(v) && v.length > 0
  if (f.kind === 'number') return typeof v === 'number' && Number.isFinite(v)
  return true
}

interface Ctx { project: Project; vars: Set<ModuleVar> }

function refExpr(ctx: Ctx, id: string, out: string, format?: string): string | null {
  const r = ctx.project.resources.find((x) => x.id === id)
  if (!r) return null
  const e = `${r.type}.${r.name}.${out}`
  return format ? `"${quote(format).slice(1, -1).replace('{}', '${' + e + '}')}"` : e
}

/** Expression of a string field value pointing to a resource (per-type output when defined). */
function stringRefExpr(ctx: Ctx, ref: RefTarget, id: string): string | null {
  const r = ctx.project.resources.find((x) => x.id === id)
  const o = (r && ref.byType?.[r.type]) || ref
  return refExpr(ctx, id, o.output, o.format)
}

function stringExpr(ctx: Ctx, f: Extract<FieldDef, { kind: 'string' }>, v: unknown, indent: string): string | null {
  if (isVar(v)) { ctx.vars.add(v.$var); return f.varFormat ? `"${f.varFormat.replace('{var}', '${var.' + v.$var + '}')}"` : `var.${v.$var}` }
  if (isRef(v)) return f.ref ? stringRefExpr(ctx, f.ref, v.$ref) : null
  if (typeof v !== 'string') return null
  if (f.multiline && v.includes('\n')) return heredoc(v, indent)
  return quote(v)
}

/** `"<sibling>/<sep>/<value>"`; null when the sibling is not set. */
function composed(ctx: Ctx, fields: FieldDef[], values: Values, f: Extract<FieldDef, { kind: 'string' }>, v: string, indent: string): string | null {
  const sib = fields.find((x) => x.attr === f.compose!.attr)
  if (!sib || sib.kind !== 'string') return null
  const e = stringExpr(ctx, sib, values[sib.attr], indent)
  if (!e) return null
  const head = e.startsWith('"') && e.endsWith('"') ? e.slice(1, -1) : '${' + e + '}'
  return `"${head}${quote(f.compose!.sep + v).slice(1, -1)}"`
}

function body(ctx: Ctx, fields: FieldDef[], values: Values, depth: number, fixed: Record<string, string> = {}, lifecycle?: Record<string, string>): Node[] {
  const attrs: Node[] = []
  const blocks: Node[] = []
  const indent = '  '.repeat(depth)
  for (const f of fields) {
    const v = values[f.attr]
    if (!isSet(f, v)) continue
    switch (f.kind) {
      case 'string': {
        const e = f.compose && typeof v === 'string' ? composed(ctx, fields, values, f, v, indent) : stringExpr(ctx, f, v, indent)
        if (e) attrs.push(attr(f.attr, e))
        break
      }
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
        const exprs = (v as RefItem[]).map((x) => (isRef(x) ? refExpr(ctx, x.$ref, f.output, f.format) : quote(x))).filter((e): e is string => !!e)
        if (exprs.length) attrs.push(attr(f.attr, list(exprs)))
        break
      }
      case 'block':
        for (const item of v as BlockItem[]) blocks.push(block(f.attr, [], body(ctx, f.fields, item, depth + 1)))
        break
    }
  }
  for (const [k, expr] of Object.entries(fixed)) attrs.push(attr(k, expr))
  if (lifecycle) blocks.push(block('lifecycle', [], Object.entries(lifecycle).map(([k, e]) => attr(k, e))))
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

/**
 * Resources placed in a project of this module must wait for the APIs enabled there
 * (`google_project_service`); nothing else tells Terraform about that dependency.
 */
function apiDependencies(project: Project, r: Resource): string[] {
  if (r.type === 'google_project_service' || r.type === 'google_project') return []
  const def = resourceDef(r.type)
  if (!def) return []
  const projects = new Set<string>()
  for (const f of def.fields) {
    const v = r.values[f.attr]
    if (f.kind === 'string' && f.ref?.targets.includes('google_project') && isRef(v)) projects.add(v.$ref)
  }
  return project.resources
    .filter((x) => x.type === 'google_project_service' && isRef(x.values.project) && projects.has(x.values.project.$ref))
    .map((x) => `${x.type}.${x.name}`)
}

function resourceBlock(ctx: Ctx, r: Resource): Node {
  const def = resourceDef(r.type)!
  const extra = (def.dependsOn?.(r.values, ctx.project.resources) ?? [])
    .map((id) => ctx.project.resources.find((x) => x.id === id))
    .filter((x): x is Resource => !!x && x.id !== r.id)
    .map((x) => `${x.type}.${x.name}`)
  const deps = [...new Set([...apiDependencies(ctx.project, r), ...extra])]
  const fixed = deps.length ? { ...def.fixed, depends_on: list(deps) } : def.fixed
  return block('resource', [r.type, r.name], body(ctx, def.fields, r.values, 1, fixed, def.lifecycle))
}

/** HCL of a single resource, for the inspector preview. */
export function resourceHcl(project: Project, r: Resource): string {
  if (!resourceDef(r.type)) return ''
  return render([resourceBlock({ project, vars: new Set() }, r)])
}

export function generate(project: Project): GeneratedFile[] {
  const p = providerOf(project.provider.id)
  const s = project.settings
  const ctx: Ctx = { project, vars: new Set() }

  // main.tf
  const resources = ordered(project).map((r) => resourceBlock(ctx, r))

  // providers.tf
  const providerNodes: Node[] = []
  if (s.includeProvider) {
    for (const a of p.providerArgs) ctx.vars.add(a.var)
    providerNodes.push(block('provider', [p.local], p.providerArgs.map((a) => attr(a.attr, `var.${a.var}`))))
  }

  // variables.tf
  const used = MODULE_VARS.filter((v) => ctx.vars.has(v))
  const variables = used.map((v) => {
    const meta = VAR_META[v]
    const def = meta.setting ? s[meta.setting].trim() : ''
    const b: Node[] = [attr('description', quote(meta.description)), attr('type', 'string')]
    if (meta.sensitive) b.push(attr('sensitive', 'true'))
    if (def) b.push(attr('default', quote(def)))
    return block('variable', [v], b)
  })
  const required = used.filter((v) => { const m = VAR_META[v]; return !m.setting || !s[m.setting].trim() })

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

  const header = comment(`Generated by Terraflow ${APP_VERSION} for ${p.source} ${p.version}.`)
  const files: GeneratedFile[] = [
    { path: 'versions.tf', content: file([header, versions]).replace(/^(# .*)\n\n/, '$1\n'), lang: 'hcl' },
  ]
  if (providerNodes.length) files.push({ path: 'providers.tf', content: file(providerNodes), lang: 'hcl' })
  files.push({ path: 'main.tf', content: resources.length ? file(resources) : '# No resources yet.\n', lang: 'hcl' })
  if (variables.length) files.push({ path: 'variables.tf', content: file(variables), lang: 'hcl' })
  if (outputs.length) files.push({ path: 'outputs.tf', content: file(outputs), lang: 'hcl' })
  if (s.includeLock && s.includeProvider) files.push({ path: '.terraform.lock.hcl', content: p.lockFile, lang: 'hcl' })
  files.push({ path: 'README.md', content: readme(project, p, required), lang: 'md' })
  files.push({ path: 'terraflow.json', content: serializeProject(project), lang: 'json' })
  return files
}

function readme(project: Project, p: ProviderDef, required: ModuleVar[]): string {
  const rows = ordered(project).map((r) => {
    const def = resourceDef(r.type)!
    return `| \`${r.type}.${r.name}\` | ${def.label.en} | [docs](${docsUrl(p, def)}) |`
  })
  const lines = [
    `# ${project.name}`,
    '',
    `Terraform module generated by Terraflow ${APP_VERSION}.`,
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
    ...required.filter((v) => VAR_META[v].sensitive).map((v) => `export TF_VAR_${v}='<secret>'`),
    ['terraform plan', ...required.filter((v) => !VAR_META[v].sensitive).map((v) => `-var="${v}=<${v.replace(/_/g, '-')}>"`)].join(' '),
    '```',
    '',
  ]
  if (!project.settings.includeProvider) {
    lines.push('This is a child module: configure the `google` provider in the calling root module.', '', '```hcl', `module "${project.name.replace(/-/g, '_')}" {`, `  source = "./${project.name}"`, '}', '```', '')
  }
  lines.push('Re-open `terraflow.json` in Terraflow to keep editing this module.', '')
  return lines.join('\n')
}
