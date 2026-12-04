import { docsUrl, PROVIDER_LIST, providerOfType, resourceDef } from '../catalog'
import { isRef, isRefList, isVar, MODULE_VARS, type BlockItem, type FieldDef, type ModuleVar, type ProviderDef, type RefItem, type RefTarget, type Values } from '../catalog/types'
import { buildGraph } from './graph'
import { APP_VERSION, serializeProject, usedProviders, type Project, type Resource } from './project'
import { attr, blank, block, comment, file, heredoc, list, object, quote, render, type Node } from './hcl'

export interface GeneratedFile { path: string; content: string; lang: 'hcl' | 'md' | 'json' }

const VAR_META: Record<ModuleVar, { description: string; setting?: 'projectId' | 'region' | 'zone' | 'orgId' | 'billingAccount' | 'githubOwner' | 'awsRegion'; sensitive?: boolean }> = {
  project_id: { description: 'Google Cloud project ID.', setting: 'projectId' },
  region: { description: 'Default region for regional resources.', setting: 'region' },
  zone: { description: 'Default zone for zonal resources.', setting: 'zone' },
  org_id: { description: 'Numeric ID of the Google Cloud organization.', setting: 'orgId' },
  billing_account: { description: 'Billing account ID (XXXXXX-XXXXXX-XXXXXX) for new projects.', setting: 'billingAccount' },
  vpn_shared_secret: { description: 'IKE pre-shared key for the VPN tunnels. Pass it with TF_VAR_vpn_shared_secret; never commit it.', sensitive: true },
  db_password: { description: 'Initial database password (Cloud SQL users, AlloyDB). Pass it with TF_VAR_db_password; never commit it.', sensitive: true },
  github_owner: { description: 'GitHub organization or user that owns the repositories.', setting: 'githubOwner' },
  aws_region: { description: 'Default AWS region.', setting: 'awsRegion' },
}

export function versionConstraint(p: ProviderDef, mode: Project['settings']['constraint']): string {
  if (mode === 'exact') return p.version
  const [maj, min] = p.version.split('.')
  return `~> ${maj}.${min}`
}

/** True when a value would produce something in HCL. */
export function isSet(f: FieldDef, v: unknown): boolean {
  if (f.kind === 'list' && f.keepEmpty) return true
  if (v === undefined || v === null) return false
  if (f.kind === 'string') return isVar(v) || (!!f.ref && isRef(v)) || (typeof v === 'string' && v !== '')
  if (f.kind === 'list' || f.kind === 'block') return Array.isArray(v) && v.length > 0
  if (f.kind === 'map') return typeof v === 'object' && Object.keys(v as object).length > 0
  if (f.kind === 'ref') return isRef(v)
  if (f.kind === 'refs') return isRefList(v) && v.length > 0
  if (f.kind === 'number') return typeof v === 'number' && Number.isFinite(v)
  return true
}

export interface Ctx { project: Project; vars: Set<ModuleVar> }

function refExpr(ctx: Ctx, id: string, out: string, format?: string): string | null {
  const r = ctx.project.resources.find((x) => x.id === id)
  if (!r) return null
  // An output containing `{}` is an expression around the resource address, e.g. `element(split("/", {}.name), 5)`.
  const e = out.includes('{}') ? out.replace('{}', `${r.type}.${r.name}`) : `${r.type}.${r.name}.${out}`
  return format ? `"${quote(format).slice(1, -1).replace('{}', '${' + e + '}')}"` : e
}

/** Expression of a string field value pointing to a resource (per-type output when defined). */
function stringRefExpr(ctx: Ctx, ref: RefTarget, id: string): string | null {
  const r = ctx.project.resources.find((x) => x.id === id)
  const o = r && ref.byType?.[r.type]
  if (r && o?.build) {
    const tpl = o.build(r, ctx.project.resources)
    return tpl === null ? null : templateExpr(ctx, tpl)
  }
  const shape = o || ref
  return refExpr(ctx, id, shape.output, shape.format)
}

/** `"…${type.name.output}…"` from a template with `{<id>.<output>}` placeholders; literal text is escaped. */
export function templateExpr(ctx: Ctx, tpl: string): string | null {
  let out = ''
  let last = 0
  for (const m of tpl.matchAll(/\{([A-Za-z0-9_-]+)\.([a-z_][a-z0-9_.]*)\}/g)) {
    const e = refExpr(ctx, m[1], m[2])
    if (!e) return null
    out += quote(tpl.slice(last, m.index)).slice(1, -1) + '${' + e + '}'
    last = m.index! + m[0].length
  }
  return `"${out}${quote(tpl.slice(last)).slice(1, -1)}"`
}

function stringExpr(ctx: Ctx, f: Extract<FieldDef, { kind: 'string' }>, v: unknown, indent: string): string | null {
  if (isVar(v)) { ctx.vars.add(v.$var); return f.varFormat ? `"${f.varFormat.replace('{var}', '${var.' + v.$var + '}')}"` : `var.${v.$var}` }
  if (isRef(v)) return f.ref ? stringRefExpr(ctx, f.ref, v.$ref) : null
  if (typeof v !== 'string') return null
  if (f.multiline && !f.wrap && v.includes('\n')) return heredoc(v, indent)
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
        if (e) attrs.push(attr(f.attr, f.wrap ? f.wrap.replace('{}', e) : e))
        break
      }
      case 'enum': attrs.push(attr(f.attr, quote(v as string))); break
      case 'number': attrs.push(attr(f.attr, String(v))); break
      case 'bool': attrs.push(attr(f.attr, v ? 'true' : 'false')); break
      case 'list': attrs.push(attr(f.attr, list(((v as string[] | undefined) ?? []).map(quote)))); break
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

const RANK = new Map(PROVIDER_LIST.flatMap((p) => p.resources).map((r, i) => [r.type, i]))

/** Resources sorted so that dependencies come first (catalog order, then creation order). */
function ordered(project: Project) {
  return project.resources.filter((r) => resourceDef(r.type)).sort((a, b) => (RANK.get(a.type) ?? 999) - (RANK.get(b.type) ?? 999))
}

/** Lock file with every provider of the module, sorted by source address like `terraform providers lock`. */
export function mergedLockFile(providers: ProviderDef[]): string {
  const blocks = [...providers]
    .sort((a, b) => a.source.localeCompare(b.source))
    .map((p) => p.lockFile.replace(/^(#.*\n)+\n?/, '').trim())
  return '# This file is maintained automatically by "terraform init".\n# Manual edits may be lost in future updates.\n\n' + blocks.join('\n\n') + '\n'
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
  const providers = usedProviders(project)
  const s = project.settings
  const ctx: Ctx = { project, vars: new Set() }

  // main.tf (Google Cloud), github.tf (GitHub), …
  const sorted = ordered(project)
  const byFile = providers.map((p) => ({ p, nodes: sorted.filter((r) => providerOfType(r.type) === p).map((r) => resourceBlock(ctx, r)) }))

  // providers.tf
  const providerNodes: Node[] = []
  if (s.includeProvider) {
    for (const p of providers) {
      for (const a of p.providerArgs) ctx.vars.add(a.var)
      providerNodes.push(block('provider', [p.local], p.providerArgs.map((a) => attr(a.attr, `var.${a.var}`))))
    }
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
    block('required_providers', [], providers.map((p) =>
      attr(p.local, `{\n      source  = ${quote(p.source)}\n      version = ${quote(versionConstraint(p, s.constraint))}\n    }`),
    )),
  ])

  const header = comment(`Generated by Terraflow ${APP_VERSION} for ${providers.map((p) => `${p.source} ${p.version}`).join(', ')}.`)
  const files: GeneratedFile[] = [
    { path: 'versions.tf', content: file([header, versions]).replace(/^(# .*)\n\n/, '$1\n'), lang: 'hcl' },
  ]
  if (providerNodes.length) files.push({ path: 'providers.tf', content: file(providerNodes), lang: 'hcl' })
  for (const { p, nodes } of byFile) files.push({ path: p.file, content: nodes.length ? file(nodes) : '# No resources yet.\n', lang: 'hcl' })
  if (variables.length) files.push({ path: 'variables.tf', content: file(variables), lang: 'hcl' })
  if (outputs.length) files.push({ path: 'outputs.tf', content: file(outputs), lang: 'hcl' })
  if (s.includeLock && s.includeProvider) files.push({ path: '.terraform.lock.hcl', content: mergedLockFile(providers), lang: 'hcl' })
  files.push({ path: 'README.md', content: readme(project, providers, required), lang: 'md' })
  files.push({ path: 'terraflow.json', content: serializeProject(project), lang: 'json' })
  return files
}

function readme(project: Project, providers: ProviderDef[], required: ModuleVar[]): string {
  const rows = ordered(project).map((r) => {
    const def = resourceDef(r.type)!
    return `| \`${r.type}.${r.name}\` | ${def.label.en} | [docs](${docsUrl(providerOfType(r.type), def)}) |`
  })
  const lines = [
    `# ${project.name}`,
    '',
    `Terraform module generated by Terraflow ${APP_VERSION}.`,
    '',
    ...providers.map((p) => `- Provider: \`${p.source}\` **${p.version}** (constraint \`${versionConstraint(p, project.settings.constraint)}\`)`),
    `- Schema validated with Terraform ${providers[0].terraformVersion}`,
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
    ...(providers.some((p) => p.id === 'github') ? ['export GITHUB_TOKEN=\'<token with repo and workflow scopes>\''] : []),
    ...(providers.some((p) => p.id === 'aws') ? ['export AWS_PROFILE=<profile>  # or SSO / environment credentials'] : []),
    'terraform init',
    ...required.filter((v) => VAR_META[v].sensitive).map((v) => `export TF_VAR_${v}='<secret>'`),
    ['terraform plan', ...required.filter((v) => !VAR_META[v].sensitive).map((v) => `-var="${v}=<${v.replace(/_/g, '-')}>"`)].join(' '),
    '```',
    '',
  ]
  lines.push(...flowSection(project))
  if (!project.settings.includeProvider) {
    lines.push(`This is a child module: configure the ${providers.map((p) => `\`${p.local}\``).join(' and ')} provider${providers.length > 1 ? 's' : ''} in the calling root module.`, '', '```hcl', `module "${project.name.replace(/-/g, '_')}" {`, `  source = "./${project.name}"`, '}', '```', '')
  }
  lines.push('Re-open `terraflow.json` in Terraflow to keep editing this module.', '')
  return lines.join('\n')
}

const FLOW_TYPES = new Set([
  'github_repository', 'github_branch', 'github_branch_default', 'github_branch_protection', 'github_repository_ruleset', 'github_repository_pull_request',
  'github_repository_file', 'github_repository_environment', 'github_actions_variable', 'github_actions_environment_variable',
  'google_iam_workload_identity_pool', 'google_iam_workload_identity_pool_provider', 'google_service_account', 'google_service_account_iam_member',
  'google_project_iam_member', 'google_folder_iam_member', 'google_organization_iam_member', 'google_storage_bucket_iam_member',
  'google_artifact_registry_repository_iam_member', 'google_pubsub_topic_iam_member', 'google_bigquery_dataset_iam_member',
])

/**
 * "GitHub → Google Cloud" section: a Mermaid diagram of the GitHub resources, the
 * Workload Identity Federation chain and the IAM grants it reaches, plus the
 * GitHub Actions step that uses it. Empty unless the module has both sides.
 */
export function flowSection(project: Project): string[] {
  const has = (t: string) => project.resources.some((r) => r.type === t)
  if (!has('github_repository') || !has('google_iam_workload_identity_pool_provider')) return []
  const g = buildGraph(project)
  const nodes = project.resources.filter((r) => FLOW_TYPES.has(r.type))
  const keep = new Set(nodes.map((r) => r.id))
  const key = new Map(nodes.map((r, i) => [r.id, `n${i}`]))
  const sub = (title: string, pred: (t: string) => boolean) => {
    const list = nodes.filter((r) => pred(r.type))
    return list.length ? [`  subgraph ${title}`, ...list.map((r) => `    ${key.get(r.id)}["${r.type}.${r.name}"]`), '  end'] : []
  }
  const edges = g.edges.filter((e) => keep.has(e.from) && keep.has(e.to)).map((e) => `  ${key.get(e.from)} -->|${e.label}| ${key.get(e.to)}`)
  const provider = project.resources.find((r) => r.type === 'google_iam_workload_identity_pool_provider')!
  const sa = project.resources.find((r) => r.type === 'google_service_account' && project.resources.some((m) => m.type === 'google_service_account_iam_member' && isRef(m.values.service_account_id) && m.values.service_account_id.$ref === r.id))
  return [
    '## GitHub → Google Cloud',
    '',
    'Keyless deploys: a GitHub Actions job gets a short-lived OIDC token, the Workload Identity provider checks its claims',
    '(`attribute_condition`), and the job acts as the service account (or directly as the repository principal) with only the roles granted below.',
    '',
    ...flowSteps(project).map((s, i) => `${i + 1}. ${s}`),
    '',
    '```mermaid',
    'flowchart LR',
    ...sub('GitHub', (t) => t.startsWith('github_')),
    ...sub('WIF["Workload Identity Federation"]', (t) => t.startsWith('google_iam_workload_identity')),
    ...sub('IAM', (t) => t.startsWith('google_') && !t.startsWith('google_iam_workload_identity')),
    ...edges,
    '```',
    '',
    'Workflow step (the job needs `permissions: id-token: write`):',
    '',
    '```yaml',
    '- uses: google-github-actions/auth@v3',
    '  with:',
    `    workload_identity_provider: \${{ vars.GCP_WORKLOAD_IDENTITY_PROVIDER }}  # output ${provider.name}_name`,
    ...(sa ? [`    service_account: \${{ vars.GCP_SERVICE_ACCOUNT }}  # output ${sa.name}_email`] : []),
    '```',
    '',
  ]
}

/** The path a change takes, from a branch to Google Cloud, told with the resources of this module. */
function flowSteps(project: Project): string[] {
  const of = (t: string) => project.resources.filter((r) => r.type === t)
  const addr = (r: Resource) => `\`${r.type}.${r.name}\``
  const name = (r: Resource | undefined, attr: string) => {
    const v = r?.values[attr]
    if (typeof v === 'string') return v
    if (isRef(v)) { const t = project.resources.find((x) => x.id === v.$ref); return t ? String(t.values.branch ?? t.values.environment ?? t.name) : '?' }
    return '?'
  }
  const steps: string[] = []
  const files = of('github_repository_file').filter((f) => typeof f.values.file === 'string' && /^\.github\/workflows\//.test(f.values.file))
  for (const f of files) steps.push(`The workflow \`${String(f.values.file)}\` is committed to \`${f.values.branch ? name(f, 'branch') : 'the default branch'}\` (${addr(f)}).`)
  for (const pr of of('github_repository_pull_request')) steps.push(`A pull request \`${name(pr, 'head_ref')}\` → \`${name(pr, 'base_ref')}\` is opened (${addr(pr)}); merging is still done on GitHub.`)
  const rules = [...of('github_repository_ruleset'), ...of('github_branch_protection')]
  if (rules.length) steps.push(`Before the merge, ${rules.map(addr).join(' and ')} require${rules.length === 1 ? 's' : ''} reviews and green checks.`)
  const envs = of('github_repository_environment')
  if (envs.length) steps.push(`The deploy job runs in the environment${envs.length > 1 ? 's' : ''} ${envs.map((e) => `\`${String(e.values.environment)}\``).join(', ')}, limited to allowed branches.`)
  for (const p of of('google_iam_workload_identity_pool_provider')) steps.push(`\`google-github-actions/auth\` exchanges the job's OIDC token at ${addr(p)}, which only accepts tokens matching its \`attribute_condition\`.`)
  for (const m of of('google_service_account_iam_member')) {
    const t = isRef(m.values.member) ? project.resources.find((r) => r.id === (m.values.member as { $ref: string }).$ref) : undefined
    const sa = isRef(m.values.service_account_id) ? project.resources.find((r) => r.id === (m.values.service_account_id as { $ref: string }).$ref) : undefined
    if (t?.type === 'github_repository' && sa) steps.push(`${addr(m)} lets ${addr(t)} act as ${addr(sa)} (\`${String(m.values.role)}\`).`)
  }
  const grants = project.resources.filter((r) => /_iam_member$/.test(r.type) && r.type !== 'google_service_account_iam_member' && isRef(r.values.member)
    && ['google_service_account', 'github_repository'].includes(project.resources.find((x) => x.id === (r.values.member as { $ref: string }).$ref)?.type ?? ''))
  if (grants.length) steps.push(`What the job can do on Google Cloud: ${grants.map((g) => `${typeof g.values.role === 'string' ? `\`${g.values.role}\`` : 'a custom role'} (${addr(g)})`).join(', ')}.`)
  return steps
}
