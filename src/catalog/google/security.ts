import { isRef, isRefList, isVar, type BlockItem, type FieldDef, type Issue, type Pattern, type ResourceDef, type ResourceLike, type StringField, type ValidateCtx, type Values } from '../types'
import { projectField, regionField, target } from './common'

const slug = (base: string, max: number) => base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, max).replace(/-+$/, '')
const underscore = (base: string, max: number) => base.replace(/[^A-Za-z0-9]/g, '_').replace(/_+/g, '_').replace(/^[^A-Za-z]+/, '').slice(0, max).replace(/_+$/, '') || 'x'

// ------------------------------------------------------------------ Access Context Manager / VPC Service Controls

const ACM_NAME: Pattern = { re: '^[A-Za-z][A-Za-z0-9_]{0,49}$', msg: { pt: 'Até 50 caracteres: letras, números e _ (sem hífen), começando com letra.', en: 'Up to 50 characters: letters, digits and _ (no hyphen), starting with a letter.' } }
const PROJECT_NUMBER: Pattern = { re: '^projects/\\d+$', msg: { pt: 'Use projects/NÚMERO (número do projeto, não o ID).', en: 'Use projects/NUMBER (project number, not the ID).' } }
const VPC_SC_SERVICES = ['storage.googleapis.com', 'bigquery.googleapis.com', 'pubsub.googleapis.com', 'spanner.googleapis.com', 'sqladmin.googleapis.com', 'alloydb.googleapis.com', 'redis.googleapis.com', 'file.googleapis.com', 'artifactregistry.googleapis.com', 'run.googleapis.com', 'cloudfunctions.googleapis.com', 'secretmanager.googleapis.com', 'cloudkms.googleapis.com', 'logging.googleapis.com', 'container.googleapis.com', 'compute.googleapis.com', 'aiplatform.googleapis.com']

/** `accessPolicies/<id>`: a policy of this module or a literal. */
const policyParent: StringField = {
  attr: 'parent',
  kind: 'string',
  label: { pt: 'Política de acesso', en: 'Access policy' },
  help: { pt: 'Política deste módulo ou accessPolicies/ID existente.', en: 'A policy of this module or an existing accessPolicies/ID.' },
  placeholder: 'accessPolicies/123456789',
  required: true,
  ref: { targets: ['google_access_context_manager_access_policy'], output: 'name', format: 'accessPolicies/{}' },
  autoLink: true,
  pattern: { re: '^accessPolicies/\\d+$', msg: { pt: 'Use accessPolicies/ID.', en: 'Use accessPolicies/ID.' } },
}
const composedName = (sep: string, label: StringField['label']): StringField => ({
  attr: 'name',
  kind: 'string',
  label,
  help: { pt: `Vira <política>${sep}<nome>.`, en: `Becomes <policy>${sep}<name>.` },
  required: true,
  pattern: ACM_NAME,
  compose: { attr: 'parent', sep },
})
const title: FieldDef = { attr: 'title', kind: 'string', label: { pt: 'Título', en: 'Title' }, required: true }

export const accessPolicy: ResourceDef = {
  type: 'google_access_context_manager_access_policy',
  label: { pt: 'Política de acesso (VPC-SC)', en: 'Access policy (VPC-SC)' },
  short: 'Access policy',
  description: { pt: 'Contêiner de níveis de acesso e perímetros do VPC Service Controls. Uma por organização (mais políticas com escopo).', en: 'Container for VPC Service Controls access levels and perimeters. One per organization (plus scoped policies).' },
  icon: 'policy',
  color: '#455a64',
  lane: 'access-policy',
  group: 'security',
  prefix: 'access_policy',
  docs: 'access_context_manager_access_policy',
  nameAttrs: ['title'],
  autoName: (base) => slug(base, 50),
  uniqueKey: (v) => `${JSON.stringify(v.parent ?? '')}|${JSON.stringify(v.scopes ?? [])}`,
  fields: [
    title,
    { attr: 'parent', kind: 'string', label: { pt: 'Organização', en: 'Organization' }, required: true, default: { $var: 'org_id' }, vars: ['org_id'], varFormat: 'organizations/{var}', placeholder: 'organizations/123456789012', pattern: { re: '^organizations/\\d+$', msg: { pt: 'Use organizations/ID.', en: 'Use organizations/ID.' } } },
    { attr: 'scopes', kind: 'refs', label: { pt: 'Escopo (política delegada)', en: 'Scope (scoped policy)' }, help: { pt: 'Vazio = política da organização inteira. Um projeto ou pasta = política delegada.', en: 'Empty = organization-wide policy. One project or folder = scoped policy.' }, targets: ['google_project'], output: 'number', format: 'projects/{}', literal: { re: '^(projects|folders)/\\d+$', msg: { pt: 'Use projects/NÚMERO ou folders/ID.', en: 'Use projects/NUMBER or folders/ID.' } }, placeholder: 'folders/123', advanced: true },
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'ID numérico da política', en: 'Numeric policy ID' } }],
  summary: (v) => (isRefList(v.scopes) && v.scopes.length ? 'scoped' : 'organization'),
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    if (isRefList(v.scopes) && v.scopes.length > 1) out.push({ severity: 'error', path: 'scopes', msg: { pt: 'Uma política delegada tem um único escopo.', en: 'A scoped policy has a single scope.' } })
    return out
  },
}

export const accessLevel: ResourceDef = {
  type: 'google_access_context_manager_access_level',
  label: { pt: 'Nível de acesso (VPC-SC)', en: 'Access level (VPC-SC)' },
  short: 'Access level',
  description: { pt: 'Condição de entrada no perímetro: faixas de IP, identidades ou regiões.', en: 'Condition to enter the perimeter: IP ranges, identities or regions.' },
  icon: 'key',
  color: '#607d8b',
  lane: 'access-level',
  group: 'security',
  prefix: 'level',
  docs: 'access_context_manager_access_level',
  nameAttrs: ['name', 'title'],
  autoName: (base) => underscore(base, 50),
  uniqueKey: (v) => `${JSON.stringify(v.parent ?? '')}|${String(v.name ?? '')}`,
  fields: [
    policyParent,
    composedName('/accessLevels/', { pt: 'Nome', en: 'Name' }),
    title,
    {
      attr: 'basic',
      kind: 'block',
      label: { pt: 'Condições', en: 'Conditions' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'combining_function', kind: 'enum', label: { pt: 'Combinar condições com', en: 'Combine conditions with' }, options: ['AND', 'OR'] },
        {
          attr: 'conditions',
          kind: 'block',
          label: { pt: 'Condição', en: 'Condition' },
          min: 1,
          fields: [
            { attr: 'ip_subnetworks', kind: 'list', label: { pt: 'Faixas de IP públicas', en: 'Public IP ranges' }, placeholder: '203.0.113.0/24', cidr: true },
            { attr: 'members', kind: 'list', label: { pt: 'Identidades', en: 'Identities' }, placeholder: 'user:ana@example.com', itemPattern: { re: '^(user|serviceAccount):\\S+@\\S+$', msg: { pt: 'Use user:e-mail ou serviceAccount:e-mail.', en: 'Use user:email or serviceAccount:email.' } } },
            { attr: 'regions', kind: 'list', label: { pt: 'Países (ISO)', en: 'Countries (ISO)' }, placeholder: 'BR', suggestions: ['BR', 'US', 'PT', 'DE', 'GB'], itemPattern: { re: '^[A-Z]{2}$', msg: { pt: 'Código de país com 2 letras.', en: '2-letter country code.' } } },
            { attr: 'negate', kind: 'bool', label: { pt: 'Negar (aceitar quem NÃO atende)', en: 'Negate (accept who does NOT match)' }, advanced: true },
          ],
        },
      ],
    },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome completo do nível de acesso', en: 'Full access level name' } }],
  summary: (v) => {
    const c = ((v.basic as BlockItem[] | undefined)?.[0]?.conditions as BlockItem[] | undefined) ?? []
    return `${c.length} condition${c.length === 1 ? '' : 's'}`
  },
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const conds = ((v.basic as BlockItem[] | undefined)?.[0]?.conditions as BlockItem[] | undefined) ?? []
    conds.forEach((c, i) => {
      const any = ['ip_subnetworks', 'members', 'regions'].some((k) => ((c[k] as string[] | undefined) ?? []).length)
      if (!any) out.push({ severity: 'error', path: `basic.0.conditions.${i}`, msg: { pt: 'Defina IPs, identidades ou países.', en: 'Set IPs, identities or countries.' } })
      const ips = (c.ip_subnetworks as string[] | undefined) ?? []
      if (ips.some((x) => /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(x))) out.push({ severity: 'error', path: `basic.0.conditions.${i}.ip_subnetworks`, msg: { pt: 'Faixas privadas (RFC 1918) não valem aqui; use IPs públicos.', en: 'Private (RFC 1918) ranges do not apply here; use public IPs.' } })
    })
    return out
  },
}

const perimeterConfig = (attr: 'status' | 'spec', label: StringField['label'], help: StringField['help'], advanced: boolean): FieldDef => ({
  attr,
  kind: 'block',
  label,
  help,
  max: 1,
  advanced,
  fields: [
    { attr: 'resources', kind: 'refs', label: { pt: 'Projetos protegidos', en: 'Protected projects' }, targets: ['google_project'], output: 'number', format: 'projects/{}', literal: PROJECT_NUMBER, placeholder: 'projects/123456789012' },
    { attr: 'restricted_services', kind: 'list', label: { pt: 'Serviços restritos', en: 'Restricted services' }, help: { pt: 'APIs que só podem ser usadas de dentro do perímetro.', en: 'APIs usable only from inside the perimeter.' }, suggestions: VPC_SC_SERVICES, itemPattern: { re: '^([a-z0-9-]+\\.googleapis\\.com|\\*)$', msg: { pt: 'Ex.: storage.googleapis.com.', en: 'E.g. storage.googleapis.com.' } } },
    { attr: 'access_levels', kind: 'refs', label: { pt: 'Níveis de acesso', en: 'Access levels' }, help: { pt: 'Quem pode entrar de fora.', en: 'Who may enter from outside.' }, targets: ['google_access_context_manager_access_level'], output: 'name', literal: { re: '^accessPolicies/\\d+/accessLevels/[A-Za-z0-9_]+$', msg: { pt: 'Use accessPolicies/ID/accessLevels/NOME.', en: 'Use accessPolicies/ID/accessLevels/NAME.' } } },
    {
      attr: 'vpc_accessible_services',
      kind: 'block',
      label: { pt: 'Serviços acessíveis pelas VPCs', en: 'VPC accessible services' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'enable_restriction', kind: 'bool', label: { pt: 'Restringir', en: 'Restrict' }, default: true },
        { attr: 'allowed_services', kind: 'list', label: { pt: 'Serviços permitidos', en: 'Allowed services' }, suggestions: ['RESTRICTED-SERVICES', ...VPC_SC_SERVICES] },
      ],
    },
  ],
})

export const servicePerimeter: ResourceDef = {
  type: 'google_access_context_manager_service_perimeter',
  label: { pt: 'Perímetro de serviço (VPC-SC)', en: 'Service perimeter (VPC-SC)' },
  short: 'Perimeter',
  description: { pt: 'Perímetro do VPC Service Controls: impede que dados de APIs restritas saiam dos projetos protegidos.', en: 'VPC Service Controls perimeter: prevents data in restricted APIs from leaving the protected projects.' },
  icon: 'perimeter',
  color: '#37474f',
  lane: 'perimeter',
  group: 'security',
  prefix: 'perimeter',
  docs: 'access_context_manager_service_perimeter',
  nameAttrs: ['name', 'title'],
  autoName: (base) => underscore(base, 50),
  uniqueKey: (v) => `${JSON.stringify(v.parent ?? '')}|${String(v.name ?? '')}`,
  fields: [
    policyParent,
    composedName('/servicePerimeters/', { pt: 'Nome', en: 'Name' }),
    title,
    { attr: 'perimeter_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, help: { pt: 'BRIDGE liga projetos de perímetros diferentes; não restringe serviços.', en: 'BRIDGE links projects of different perimeters; it restricts no services.' }, options: ['PERIMETER_TYPE_REGULAR', 'PERIMETER_TYPE_BRIDGE'], default: 'PERIMETER_TYPE_REGULAR' },
    perimeterConfig('status', { pt: 'Configuração aplicada', en: 'Enforced configuration' }, undefined, false),
    perimeterConfig('spec', { pt: 'Configuração em teste (dry run)', en: 'Dry-run configuration' }, { pt: 'Só registra violações nos logs. Exige "usar dry run explícito".', en: 'Only logs violations. Requires "use explicit dry run".' }, true),
    { attr: 'use_explicit_dry_run_spec', kind: 'bool', label: { pt: 'Usar dry run explícito', en: 'Use explicit dry run' }, advanced: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome completo do perímetro', en: 'Full perimeter name' } }],
  summary: (v) => {
    const s = (v.status as BlockItem[] | undefined)?.[0]
    const n = isRefList(s?.resources) ? s.resources.length : 0
    const svc = ((s?.restricted_services as string[] | undefined) ?? []).length
    return `${v.perimeter_type === 'PERIMETER_TYPE_BRIDGE' ? 'bridge' : 'regular'} · ${n} proj · ${svc} APIs`
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const bridge = v.perimeter_type === 'PERIMETER_TYPE_BRIDGE'
    const status = (v.status as BlockItem[] | undefined)?.[0]
    const spec = (v.spec as BlockItem[] | undefined)?.[0]
    if (!status && !spec) out.push({ severity: 'error', path: 'status', msg: { pt: 'Defina a configuração aplicada (ou a de dry run).', en: 'Define the enforced configuration (or the dry-run one).' } })
    if (spec && v.use_explicit_dry_run_spec !== true) out.push({ severity: 'error', path: 'use_explicit_dry_run_spec', msg: { pt: 'Dry run exige "usar dry run explícito".', en: 'Dry run requires "use explicit dry run".' } })
    for (const [k, c] of [['status', status], ['spec', spec]] as const) {
      if (!c) continue
      const services = (c.restricted_services as string[] | undefined) ?? []
      const levels = isRefList(c.access_levels) ? c.access_levels : []
      if (bridge && (services.length || levels.length)) out.push({ severity: 'error', path: `${k}.0.restricted_services`, msg: { pt: 'Perímetros BRIDGE não têm serviços restritos nem níveis de acesso.', en: 'BRIDGE perimeters have no restricted services or access levels.' } })
      if (!bridge && !services.length) out.push({ severity: 'warning', path: `${k}.0.restricted_services`, msg: { pt: 'Sem serviços restritos o perímetro não protege nada.', en: 'Without restricted services the perimeter protects nothing.' } })
      const res = isRefList(c.resources) ? c.resources : []
      if (!res.length) out.push({ severity: 'warning', path: `${k}.0.resources`, msg: { pt: 'Nenhum projeto no perímetro.', en: 'No project in the perimeter.' } })
      if (bridge && res.length < 2) out.push({ severity: 'error', path: `${k}.0.resources`, msg: { pt: 'Um BRIDGE liga pelo menos dois projetos.', en: 'A BRIDGE links at least two projects.' } })
      for (const l of levels) {
        const lv = target(ctx, l)
        if (lv && JSON.stringify(lv.values.parent) !== JSON.stringify(v.parent)) out.push({ severity: 'error', path: `${k}.0.access_levels`, msg: { pt: `${lv.name} pertence a outra política de acesso.`, en: `${lv.name} belongs to another access policy.` } })
      }
    }
    // A project can be in only one regular perimeter.
    if (!bridge && status) {
      const mine = (isRefList(status.resources) ? status.resources : []).map((x) => JSON.stringify(x))
      for (const r of ctx.resources) {
        if (r.id === ctx.self.id || r.type !== ctx.self.type || r.values.perimeter_type === 'PERIMETER_TYPE_BRIDGE') continue
        const other = (r.values.status as BlockItem[] | undefined)?.[0]
        const theirs = isRefList(other?.resources) ? other.resources.map((x) => JSON.stringify(x)) : []
        if (mine.some((x) => theirs.includes(x))) out.push({ severity: 'error', path: 'status.0.resources', msg: { pt: `Um projeto já está no perímetro ${r.name}; cada projeto só pode estar em um perímetro regular.`, en: `A project is already in perimeter ${r.name}; each project fits only one regular perimeter.` } })
      }
    }
    return out
  },
}

// ------------------------------------------------------------------ IAM

const MEMBER: Pattern = {
  re: '^((user|serviceAccount|group|domain|principal|principalSet|deleted:user|deleted:serviceAccount|deleted:group):\\S+|allUsers|allAuthenticatedUsers)$',
  msg: { pt: 'Use user:, group:, serviceAccount:, domain:, principal:… ou allUsers.', en: 'Use user:, group:, serviceAccount:, domain:, principal:… or allUsers.' },
}
const ROLES = [
  'roles/viewer', 'roles/browser', 'roles/compute.networkUser', 'roles/compute.instanceAdmin.v1', 'roles/storage.objectViewer', 'roles/storage.objectAdmin',
  'roles/bigquery.dataViewer', 'roles/bigquery.dataEditor', 'roles/bigquery.jobUser', 'roles/cloudsql.client', 'roles/spanner.databaseUser', 'roles/alloydb.client',
  'roles/pubsub.publisher', 'roles/pubsub.subscriber', 'roles/eventarc.eventReceiver', 'roles/run.invoker', 'roles/artifactregistry.reader',
  'roles/logging.logWriter', 'roles/monitoring.metricWriter', 'roles/secretmanager.secretAccessor', 'roles/iam.serviceAccountUser', 'roles/iam.workloadIdentityUser',
]
const BASIC_ROLES = ['roles/owner', 'roles/editor', 'roles/viewer']

/**
 * Pool a GitHub repository signs in through: the pool of the provider whose condition
 * names the repository, otherwise the only pool of the module.
 */
export function poolForRepo(repo: ResourceLike, resources: ResourceLike[]): ResourceLike | undefined {
  const named = resources.find((r) => r.type === 'google_iam_workload_identity_pool_provider' && isRef(r.values.attribute_condition) && r.values.attribute_condition.$ref === repo.id)
  if (named) return isRef(named.values.workload_identity_pool_id) ? resources.find((r) => r.id === (named.values.workload_identity_pool_id as { $ref: string }).$ref) : undefined
  const pools = resources.filter((r) => r.type === 'google_iam_workload_identity_pool')
  return pools.length === 1 ? pools[0] : undefined
}

/** `member` of every IAM binding: a service account, a GitHub repository (through WIF) or a whole WIF pool. */
export const memberField: StringField = {
  attr: 'member',
  kind: 'string',
  label: { pt: 'Membro', en: 'Member' },
  help: {
    pt: 'Conta de serviço, repositório do GitHub (via Workload Identity Federation) ou user:/group:/serviceAccount:/principalSet:…',
    en: 'Service account, GitHub repository (through Workload Identity Federation) or user:/group:/serviceAccount:/principalSet:…',
  },
  placeholder: 'group:devs@example.com',
  required: true,
  ref: {
    targets: ['google_service_account', 'github_repository', 'google_iam_workload_identity_pool'],
    output: 'member',
    byType: {
      github_repository: {
        output: 'full_name',
        build: (repo, all) => {
          const pool = poolForRepo(repo, all)
          return pool ? `principalSet://iam.googleapis.com/{${pool.id}.name}/attribute.repository/{${repo.id}.full_name}` : null
        },
      },
      google_iam_workload_identity_pool: { output: 'name', format: 'principalSet://iam.googleapis.com/{}/*' },
    },
  },
  autoLink: true,
  pattern: MEMBER,
}

/** Checks of a member pointing to a GitHub repository or a WIF pool. */
export function memberIssues(v: Values, ctx: ValidateCtx): Omit<Issue, 'resource'>[] {
  const out: Omit<Issue, 'resource'>[] = []
  const m = target(ctx, v.member)
  if (m?.type === 'github_repository') {
    const pool = poolForRepo(m, ctx.resources)
    if (!pool) {
      out.push({ severity: 'error', path: 'member', msg: { pt: 'Um repositório do GitHub só vira membro por um pool de Workload Identity. Crie um pool e um provider que aponte para o repositório.', en: 'A GitHub repository becomes a member only through a Workload Identity pool. Create a pool and a provider pointing to the repository.' } })
    } else {
      const providers = ctx.resources.filter((r) => r.type === 'google_iam_workload_identity_pool_provider' && isRef(r.values.workload_identity_pool_id) && r.values.workload_identity_pool_id.$ref === pool.id)
      const mapped = providers.some((p) => typeof (p.values.attribute_mapping as Record<string, string> | undefined)?.['attribute.repository'] === 'string')
      if (!mapped) out.push({ severity: 'error', path: 'member', msg: { pt: `Nenhum provider do pool ${pool.name} mapeia attribute.repository; o principalSet nunca casaria.`, en: `No provider of pool ${pool.name} maps attribute.repository; the principalSet would never match.` } })
    }
  }
  if (m?.type === 'google_iam_workload_identity_pool') out.push({ severity: 'warning', path: 'member', msg: { pt: `Qualquer identidade do pool ${m.name} recebe o papel. Prefira um repositório.`, en: `Every identity of pool ${m.name} gets the role. Prefer a repository.` } })
  return out
}

const roleField = (suggestions: string[]): StringField => ({
  attr: 'role',
  kind: 'string',
  label: { pt: 'Papel', en: 'Role' },
  help: { pt: 'Papel predefinido (roles/…) ou um papel personalizado deste módulo.', en: 'Predefined role (roles/…) or a custom role of this module.' },
  required: true,
  suggestions,
  ref: { targets: ['google_project_iam_custom_role'], output: 'name' },
  pattern: { re: '^(roles/[A-Za-z0-9_.]+|projects/[^/]+/roles/[A-Za-z0-9_.]+|organizations/\\d+/roles/[A-Za-z0-9_.]+)$', msg: { pt: 'Use roles/… ou projects/P/roles/…', en: 'Use roles/… or projects/P/roles/…' } },
})

const iamFields = (scope: FieldDef, roles = ROLES, extra: FieldDef[] = []): FieldDef[] => [
  scope,
  roleField(roles),
  memberField,
  {
    attr: 'condition',
    kind: 'block',
    label: { pt: 'Condição (IAM Conditions)', en: 'Condition (IAM Conditions)' },
    max: 1,
    advanced: true,
    fields: [
      { attr: 'title', kind: 'string', label: { pt: 'Título', en: 'Title' }, required: true },
      { attr: 'expression', kind: 'string', label: { pt: 'Expressão CEL', en: 'CEL expression' }, required: true, multiline: true, placeholder: 'request.time < timestamp("2027-01-01T00:00:00Z")' },
      { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    ],
  },
  ...extra,
]

const iamValidate = (level: string, single = false) => (v: Values, ctx: ValidateCtx): Omit<Issue, 'resource'>[] => {
  const out: Omit<Issue, 'resource'>[] = memberIssues(v, ctx)
  const role = typeof v.role === 'string' ? v.role : ''
  if (role === 'roles/owner' || role === 'roles/editor') out.push({ severity: 'warning', path: 'role', msg: { pt: `${role} dá acesso amplo demais; prefira um papel predefinido específico.`, en: `${role} grants far too much; prefer a specific predefined role.` } })
  if ((v.condition as BlockItem[] | undefined)?.length && BASIC_ROLES.includes(role)) out.push({ severity: 'error', path: 'condition', msg: { pt: 'Papéis básicos (owner/editor/viewer) não aceitam condições.', en: 'Basic roles (owner/editor/viewer) do not accept conditions.' } })
  if (single && (v.member === 'allUsers' || v.member === 'allAuthenticatedUsers')) out.push({ severity: 'warning', path: 'member', msg: { pt: `${v.member} torna este recurso público.`, en: `${v.member} makes this resource public.` } })
  else if (v.member === 'allUsers' || v.member === 'allAuthenticatedUsers') out.push({ severity: 'error', path: 'member', msg: { pt: `${v.member} no nível de ${level} expõe tudo publicamente.`, en: `${v.member} at the ${level} level makes everything public.` } })
  return out
}

const iamKey = (scope: string) => (v: Values) => `${JSON.stringify(v[scope] ?? '')}|${JSON.stringify(v.role ?? '')}|${JSON.stringify(v.member ?? '')}`
const iamSummary = (v: Values) => (typeof v.role === 'string' ? v.role.replace(/^roles\//, '') : isRef(v.role) ? 'custom role' : '—')

export const serviceAccount: ResourceDef = {
  type: 'google_service_account',
  label: { pt: 'Conta de serviço', en: 'Service account' },
  short: 'SA',
  description: { pt: 'Identidade para VMs, Cloud Run, gatilhos e automações.', en: 'Identity for VMs, Cloud Run, triggers and automation.' },
  icon: 'identity',
  color: '#5d4037',
  lane: 'identity',
  group: 'security',
  prefix: 'sa',
  docs: 'google_service_account',
  nameAttrs: ['account_id'],
  autoName: (base) => { const s = slug(base, 30).replace(/^[^a-z]+/, ''); return s.length >= 6 ? s : `${s || 'sa'}-0000`.slice(0, 30) },
  fields: [
    { attr: 'account_id', kind: 'string', label: { pt: 'ID da conta', en: 'Account ID' }, help: { pt: 'Vira <id>@<projeto>.iam.gserviceaccount.com.', en: 'Becomes <id>@<project>.iam.gserviceaccount.com.' }, required: true, pattern: { re: '^[a-z]([-a-z0-9]{4,28}[a-z0-9])$', msg: { pt: '6–30 caracteres: minúsculas, números e hífens, começando com letra.', en: '6–30 characters: lowercase letters, digits and hyphens, starting with a letter.' } } },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'disabled', kind: 'bool', label: { pt: 'Desativada', en: 'Disabled' }, advanced: true },
    { attr: 'create_ignore_already_exists', kind: 'bool', label: { pt: 'Ignorar se já existir', en: 'Ignore if it already exists' }, advanced: true },
    projectField,
  ],
  outputs: [
    { name: 'email', expr: 'email', description: { pt: 'E-mail da conta de serviço', en: 'Service account email' } },
    { name: 'member', expr: 'member', description: { pt: 'Identidade IAM (serviceAccount:…)', en: 'IAM identity (serviceAccount:…)' } },
  ],
  summary: (v) => (typeof v.account_id === 'string' ? v.account_id : '—'),
}

export const projectIamMember: ResourceDef = {
  type: 'google_project_iam_member',
  label: { pt: 'Permissão IAM no projeto', en: 'Project IAM member' },
  short: 'IAM (project)',
  description: { pt: 'Concede um papel a um membro num projeto, sem mexer nas outras permissões.', en: 'Grants a role to a member on a project, without touching other bindings.' },
  icon: 'iam',
  color: '#6d4c41',
  lane: 'iam',
  group: 'security',
  prefix: 'iam',
  docs: 'google_project_iam',
  autoName: () => null,
  uniqueKey: iamKey('project'),
  fields: iamFields({ attr: 'project', kind: 'string', label: { pt: 'Projeto', en: 'Project' }, required: true, default: { $var: 'project_id' }, vars: ['project_id'], ref: { targets: ['google_project'], output: 'project_id' }, autoLink: true }),
  outputs: [],
  summary: iamSummary,
  validate: iamValidate('project'),
}

export const folderIamMember: ResourceDef = {
  type: 'google_folder_iam_member',
  label: { pt: 'Permissão IAM na pasta', en: 'Folder IAM member' },
  short: 'IAM (folder)',
  description: { pt: 'Concede um papel a um membro numa pasta (herdado por tudo abaixo dela).', en: 'Grants a role to a member on a folder (inherited by everything below it).' },
  icon: 'iam',
  color: '#795548',
  lane: 'iam',
  group: 'security',
  prefix: 'folder_iam',
  docs: 'google_folder_iam',
  autoName: () => null,
  uniqueKey: iamKey('folder'),
  fields: iamFields({ attr: 'folder', kind: 'string', label: { pt: 'Pasta', en: 'Folder' }, required: true, placeholder: 'folders/123456789', ref: { targets: ['google_folder'], output: 'name' }, autoLink: true, pattern: { re: '^folders/\\d+$', msg: { pt: 'Use folders/ID.', en: 'Use folders/ID.' } } }),
  outputs: [],
  summary: iamSummary,
  validate: iamValidate('folder'),
}

export const orgIamMember: ResourceDef = {
  type: 'google_organization_iam_member',
  label: { pt: 'Permissão IAM na organização', en: 'Organization IAM member' },
  short: 'IAM (org)',
  description: { pt: 'Concede um papel a um membro na organização inteira.', en: 'Grants a role to a member on the whole organization.' },
  icon: 'iam',
  color: '#8d6e63',
  lane: 'iam',
  group: 'security',
  prefix: 'org_iam',
  docs: 'google_organization_iam',
  autoName: () => null,
  uniqueKey: iamKey('org_id'),
  fields: iamFields({ attr: 'org_id', kind: 'string', label: { pt: 'Organização', en: 'Organization' }, required: true, default: { $var: 'org_id' }, vars: ['org_id'], pattern: { re: '^\\d+$', msg: { pt: 'ID numérico da organização.', en: 'Numeric organization ID.' } } }),
  outputs: [],
  summary: iamSummary,
  validate: iamValidate('organization'),
}

export const customRole: ResourceDef = {
  type: 'google_project_iam_custom_role',
  label: { pt: 'Papel IAM personalizado', en: 'Custom IAM role' },
  short: 'Custom role',
  description: { pt: 'Papel com só as permissões necessárias, no nível do projeto.', en: 'Role with only the permissions needed, at project level.' },
  icon: 'key',
  color: '#a1887f',
  lane: 'identity',
  group: 'security',
  prefix: 'role',
  docs: 'google_project_iam_custom_role',
  nameAttrs: ['role_id', 'title'],
  autoName: (base) => underscore(base, 64),
  fields: [
    { attr: 'role_id', kind: 'string', label: { pt: 'ID do papel', en: 'Role ID' }, required: true, pattern: { re: '^[a-zA-Z0-9_.]{3,64}$', msg: { pt: '3–64 caracteres: letras, números, _ e ponto (sem hífen).', en: '3–64 characters: letters, digits, _ and dot (no hyphen).' } } },
    title,
    { attr: 'permissions', kind: 'list', label: { pt: 'Permissões', en: 'Permissions' }, placeholder: 'storage.objects.get', required: true, itemPattern: { re: '^[a-z0-9]+\\.[a-zA-Z0-9]+\\.[a-zA-Z0-9]+$', msg: { pt: 'Formato serviço.recurso.verbo.', en: 'Format service.resource.verb.' } } },
    { attr: 'stage', kind: 'enum', label: { pt: 'Estágio', en: 'Stage' }, options: ['GA', 'BETA', 'ALPHA', 'DISABLED', 'EAP', 'DEPRECATED'] },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    projectField,
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome do papel (projects/…/roles/…)', en: 'Role name (projects/…/roles/…)' } }],
  summary: (v) => `${((v.permissions as string[] | undefined) ?? []).length} permissions`,
}

// ------------------------------------------------------------------ Organization Policy

const BOOLEAN_CONSTRAINTS = ['compute.requireOsLogin', 'compute.skipDefaultNetworkCreation', 'iam.disableServiceAccountKeyCreation', 'iam.automaticIamGrantsForDefaultServiceAccounts', 'storage.uniformBucketLevelAccess', 'storage.publicAccessPrevention', 'sql.restrictPublicIp', 'compute.disableSerialPortAccess', 'compute.requireShieldedVm', 'compute.disableNestedVirtualization']
const LIST_CONSTRAINTS = ['compute.vmExternalIpAccess', 'gcp.resourceLocations', 'iam.allowedPolicyMemberDomains', 'compute.restrictVpcPeering', 'compute.trustedImageProjects', 'compute.vmCanIpForward', 'gcp.restrictServiceUsage']
const TRUE = ['TRUE', 'FALSE']

export const orgPolicy: ResourceDef = {
  type: 'google_org_policy_policy',
  label: { pt: 'Política da organização', en: 'Organization policy' },
  short: 'Org policy',
  description: { pt: 'Aplica uma restrição (constraint) na organização, numa pasta ou num projeto.', en: 'Applies a constraint on the organization, a folder or a project.' },
  icon: 'policy',
  color: '#263238',
  lane: 'org-policy',
  group: 'security',
  prefix: 'policy',
  docs: 'org_policy_policy',
  autoName: () => null,
  uniqueKey: (v) => `${JSON.stringify(v.parent ?? '')}|${String(v.name ?? '')}`,
  fields: [
    {
      attr: 'parent',
      kind: 'string',
      label: { pt: 'Onde aplicar', en: 'Applies to' },
      help: { pt: 'var.org_id, uma pasta ou projeto deste módulo, ou organizations/ID, folders/ID, projects/ID.', en: 'var.org_id, a folder or project of this module, or organizations/ID, folders/ID, projects/ID.' },
      required: true,
      default: { $var: 'org_id' },
      vars: ['org_id'],
      varFormat: 'organizations/{var}',
      ref: { targets: ['google_folder', 'google_project'], output: 'name', byType: { google_project: { output: 'project_id', format: 'projects/{}' } } },
      pattern: { re: '^(organizations/\\d+|folders/\\d+|projects/[a-z][a-z0-9-]{4,28}[a-z0-9])$', msg: { pt: 'Use organizations/ID, folders/ID ou projects/ID.', en: 'Use organizations/ID, folders/ID or projects/ID.' } },
    },
    {
      attr: 'name',
      kind: 'string',
      label: { pt: 'Restrição', en: 'Constraint' },
      help: { pt: 'Vira <onde>/policies/<restrição>.', en: 'Becomes <target>/policies/<constraint>.' },
      required: true,
      default: 'compute.skipDefaultNetworkCreation',
      suggestions: [...BOOLEAN_CONSTRAINTS, ...LIST_CONSTRAINTS],
      pattern: { re: '^[a-zA-Z0-9]+\\.[a-zA-Z0-9.]+$', msg: { pt: 'Nome da restrição, ex.: compute.vmExternalIpAccess.', en: 'Constraint name, e.g. compute.vmExternalIpAccess.' } },
      compose: { attr: 'parent', sep: '/policies/' },
    },
    {
      attr: 'spec',
      kind: 'block',
      label: { pt: 'Regras', en: 'Rules' },
      min: 1,
      max: 1,
      fields: [
        {
          attr: 'rules',
          kind: 'block',
          label: { pt: 'Regra', en: 'Rule' },
          help: { pt: 'Restrição booleana: use "aplicar". Restrição de lista: valores, permitir tudo ou negar tudo.', en: 'Boolean constraint: use "enforce". List constraint: values, allow all or deny all.' },
          fields: [
            { attr: 'enforce', kind: 'enum', label: { pt: 'Aplicar', en: 'Enforce' }, options: TRUE },
            { attr: 'allow_all', kind: 'enum', label: { pt: 'Permitir tudo', en: 'Allow all' }, options: TRUE },
            { attr: 'deny_all', kind: 'enum', label: { pt: 'Negar tudo', en: 'Deny all' }, options: TRUE },
            {
              attr: 'values', kind: 'block', label: { pt: 'Valores', en: 'Values' }, max: 1,
              fields: [
                { attr: 'allowed_values', kind: 'list', label: { pt: 'Permitidos', en: 'Allowed' }, placeholder: 'in:southamerica-locations' },
                { attr: 'denied_values', kind: 'list', label: { pt: 'Negados', en: 'Denied' } },
              ],
            },
            {
              attr: 'condition', kind: 'block', label: { pt: 'Condição (tags)', en: 'Condition (tags)' }, max: 1, advanced: true,
              fields: [
                { attr: 'expression', kind: 'string', label: { pt: 'Expressão CEL', en: 'CEL expression' }, placeholder: 'resource.matchTag("123/env", "dev")' },
                { attr: 'title', kind: 'string', label: { pt: 'Título', en: 'Title' } },
              ],
            },
          ],
        },
        { attr: 'inherit_from_parent', kind: 'bool', label: { pt: 'Herdar do pai', en: 'Inherit from parent' }, help: { pt: 'Só restrições de lista.', en: 'List constraints only.' }, advanced: true },
        { attr: 'reset', kind: 'bool', label: { pt: 'Voltar ao padrão do Google', en: 'Reset to Google default' }, advanced: true },
      ],
    },
  ],
  outputs: [],
  summary: (v) => (typeof v.name === 'string' ? v.name : '—'),
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const name = typeof v.name === 'string' ? v.name : ''
    const spec = (v.spec as BlockItem[] | undefined)?.[0]
    const rules = (spec?.rules as BlockItem[] | undefined) ?? []
    if (spec?.reset === true && rules.length) out.push({ severity: 'error', path: 'spec.0.reset', msg: { pt: '"Voltar ao padrão" não combina com regras.', en: '"Reset" cannot be combined with rules.' } })
    if (spec && spec.reset !== true && !rules.length) out.push({ severity: 'error', path: 'spec.0.rules', msg: { pt: 'Defina ao menos uma regra.', en: 'Define at least one rule.' } })
    rules.forEach((r, i) => {
      const kinds = ['enforce', 'allow_all', 'deny_all'].filter((k) => r[k] !== undefined).length + ((r.values as BlockItem[] | undefined)?.length ? 1 : 0)
      if (kinds !== 1) out.push({ severity: 'error', path: `spec.0.rules.${i}`, msg: { pt: 'Cada regra usa exatamente um: aplicar, permitir tudo, negar tudo ou valores.', en: 'Each rule uses exactly one of: enforce, allow all, deny all or values.' } })
      if (BOOLEAN_CONSTRAINTS.includes(name) && r.enforce === undefined) out.push({ severity: 'error', path: `spec.0.rules.${i}.enforce`, msg: { pt: `${name} é booleana: use "aplicar".`, en: `${name} is boolean: use "enforce".` } })
      if (LIST_CONSTRAINTS.includes(name) && r.enforce !== undefined) out.push({ severity: 'error', path: `spec.0.rules.${i}.enforce`, msg: { pt: `${name} é de lista: use valores, permitir tudo ou negar tudo.`, en: `${name} is a list constraint: use values, allow all or deny all.` } })
    })
    if (spec?.inherit_from_parent === true && BOOLEAN_CONSTRAINTS.includes(name)) out.push({ severity: 'error', path: 'spec.0.inherit_from_parent', msg: { pt: 'Herdar do pai só vale para restrições de lista.', en: 'Inherit from parent only applies to list constraints.' } })
    if (isVar(v.parent) && name === 'iam.allowedPolicyMemberDomains') out.push({ severity: 'warning', path: 'name', msg: { pt: 'Restringir domínios na organização pode bloquear contas de serviço do Google; teste em dry run antes.', en: 'Restricting domains org-wide can block Google service agents; test it first.' } })
    return out
  },
}

// ------------------------------------------------------------------ Workload Identity Federation

const WIF_ID: Pattern = {
  re: '^(?!gcp-)[a-z0-9-]{4,32}$',
  msg: { pt: '4–32 caracteres: minúsculas, números e hífens; não pode começar com gcp-.', en: '4–32 characters: lowercase letters, digits and hyphens; must not start with gcp-.' },
}
const wifName = (base: string) => { const s = slug(base, 32).replace(/^gcp-/, ''); return s.length >= 4 ? s : `${s}-wif`.slice(0, 32) }
export const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com'
const WIF_APIS = ['iam.googleapis.com', 'iamcredentials.googleapis.com', 'sts.googleapis.com']
export const GITHUB_MAPPING: Record<string, string> = {
  'google.subject': 'assertion.sub',
  'attribute.actor': 'assertion.actor',
  'attribute.repository': 'assertion.repository',
  'attribute.repository_owner': 'assertion.repository_owner',
  'attribute.ref': 'assertion.ref',
}

export const wifPool: ResourceDef = {
  type: 'google_iam_workload_identity_pool',
  label: { pt: 'Pool de Workload Identity', en: 'Workload Identity pool' },
  short: 'WIF pool',
  description: { pt: 'Agrupa identidades externas (GitHub Actions, AWS, OIDC) que podem agir no Google Cloud sem chave de conta de serviço.', en: 'Groups external identities (GitHub Actions, AWS, OIDC) that can act on Google Cloud without service account keys.' },
  icon: 'federation',
  color: '#1a73e8',
  lane: 'wif',
  group: 'security',
  prefix: 'wif_pool',
  docs: 'iam_workload_identity_pool',
  nameAttrs: ['workload_identity_pool_id'],
  autoName: wifName,
  fields: [
    { attr: 'workload_identity_pool_id', kind: 'string', label: { pt: 'ID do pool', en: 'Pool ID' }, help: { pt: 'Um pool apagado fica 30 dias reservado: o mesmo ID não pode ser recriado nesse tempo.', en: 'A deleted pool stays reserved for 30 days: the same ID cannot be recreated meanwhile.' }, required: true, pattern: WIF_ID },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' }, pattern: { re: '^.{0,32}$', msg: { pt: 'Até 32 caracteres.', en: 'Up to 32 characters.' } } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'disabled', kind: 'bool', label: { pt: 'Desativado', en: 'Disabled' }, advanced: true },
    projectField,
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome completo do pool (projects/NÚMERO/locations/global/workloadIdentityPools/ID)', en: 'Full pool name (projects/NUMBER/locations/global/workloadIdentityPools/ID)' } }],
  summary: (v) => (typeof v.workload_identity_pool_id === 'string' ? v.workload_identity_pool_id : '—'),
  // Pools and providers fail until these APIs are on; nothing else references them.
  dependsOn: (v, resources) => resources
    .filter((r) => r.type === 'google_project_service' && WIF_APIS.includes(String(r.values.service)) && JSON.stringify(r.values.project ?? null) === JSON.stringify(v.project ?? null))
    .map((r) => r.id),
}

export const wifProvider: ResourceDef = {
  type: 'google_iam_workload_identity_pool_provider',
  label: { pt: 'Provider de Workload Identity (OIDC)', en: 'Workload Identity provider (OIDC)' },
  short: 'WIF provider',
  description: { pt: 'Confia nos tokens OIDC de um emissor (GitHub Actions por padrão) e define quais repositórios podem entrar.', en: 'Trusts the OIDC tokens of an issuer (GitHub Actions by default) and decides which repositories may sign in.' },
  icon: 'oidc',
  color: '#4285f4',
  lane: 'wif',
  group: 'security',
  prefix: 'wif_provider',
  docs: 'iam_workload_identity_pool_provider',
  nameAttrs: ['workload_identity_pool_provider_id'],
  autoName: wifName,
  uniqueKey: (v) => `${JSON.stringify(v.workload_identity_pool_id ?? '')}|${String(v.workload_identity_pool_provider_id ?? '')}`,
  fields: [
    { attr: 'workload_identity_pool_id', kind: 'string', label: { pt: 'Pool', en: 'Pool' }, required: true, ref: { targets: ['google_iam_workload_identity_pool'], output: 'workload_identity_pool_id' }, autoLink: true, pattern: WIF_ID },
    { attr: 'workload_identity_pool_provider_id', kind: 'string', label: { pt: 'ID do provider', en: 'Provider ID' }, required: true, pattern: WIF_ID },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' }, pattern: { re: '^.{0,32}$', msg: { pt: 'Até 32 caracteres.', en: 'Up to 32 characters.' } } },
    {
      attr: 'attribute_condition',
      kind: 'string',
      label: { pt: 'Condição de entrada', en: 'Sign-in condition' },
      help: { pt: 'Escolha um repositório deste módulo (vira assertion.repository == "dono/repo") ou escreva uma expressão CEL. Obrigatória para o GitHub.', en: 'Pick a repository of this module (becomes assertion.repository == "owner/repo") or write a CEL expression. Required for GitHub.' },
      placeholder: 'assertion.repository_owner == "my-org"',
      ref: { targets: ['github_repository'], output: 'full_name', format: 'assertion.repository == "{}"' },
      autoLink: true,
    },
    { attr: 'attribute_mapping', kind: 'map', label: { pt: 'Mapeamento de atributos', en: 'Attribute mapping' }, help: { pt: 'Claims do token que viram atributos (usados em principalSet e na condição).', en: 'Token claims turned into attributes (used by principalSet and the condition).' }, default: GITHUB_MAPPING, keyPattern: { re: '^(google\\.subject|google\\.groups|attribute\\.[a-z0-9_]{1,50})$', msg: { pt: 'google.subject, google.groups ou attribute.NOME.', en: 'google.subject, google.groups or attribute.NAME.' } } },
    {
      attr: 'oidc',
      kind: 'block',
      label: { pt: 'Emissor OIDC', en: 'OIDC issuer' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'issuer_uri', kind: 'string', label: { pt: 'URL do emissor', en: 'Issuer URL' }, required: true, default: GITHUB_ISSUER, suggestions: [GITHUB_ISSUER, 'https://gitlab.com', 'https://app.terraform.io'], pattern: { re: '^https://\\S+$', msg: { pt: 'URL https://.', en: 'An https:// URL.' } } },
        { attr: 'allowed_audiences', kind: 'list', label: { pt: 'Audiências permitidas', en: 'Allowed audiences' }, help: { pt: 'Vazio = o nome completo do provider (padrão do google-github-actions/auth).', en: 'Empty = the full provider name (google-github-actions/auth default).' }, advanced: true },
      ],
    },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, advanced: true },
    { attr: 'disabled', kind: 'bool', label: { pt: 'Desativado', en: 'Disabled' }, advanced: true },
    projectField,
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome completo do provider (workload_identity_provider no GitHub Actions)', en: 'Full provider name (workload_identity_provider in GitHub Actions)' } }],
  summary: (v) => {
    const issuer = (v.oidc as BlockItem[] | undefined)?.[0]?.issuer_uri
    return issuer === GITHUB_ISSUER ? 'GitHub Actions' : typeof issuer === 'string' ? issuer.replace(/^https:\/\//, '') : 'OIDC'
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const issuer = (v.oidc as BlockItem[] | undefined)?.[0]?.issuer_uri
    const cond = v.attribute_condition
    const mapping = (v.attribute_mapping as Record<string, string> | undefined) ?? {}
    if (issuer === GITHUB_ISSUER && !cond) out.push({ severity: 'error', path: 'attribute_condition', msg: { pt: 'O Google exige uma condição para o emissor do GitHub; sem ela qualquer repositório do GitHub entraria.', en: 'Google requires a condition for the GitHub issuer; without it any GitHub repository could sign in.' } })
    if (issuer === GITHUB_ISSUER && typeof cond === 'string' && cond && !/assertion\.(repository|repository_owner|repository_id|repository_owner_id)\b/.test(cond)) out.push({ severity: 'warning', path: 'attribute_condition', msg: { pt: 'A condição não limita repositório nem dono; confira se só quem deve consegue entrar.', en: 'The condition limits neither repository nor owner; make sure only the right callers can sign in.' } })
    if (!mapping['google.subject']) out.push({ severity: 'error', path: 'attribute_mapping', msg: { pt: 'Mapeie google.subject (ex.: assertion.sub).', en: 'Map google.subject (e.g. assertion.sub).' } })
    const pool = target(ctx, v.workload_identity_pool_id)
    if (pool && JSON.stringify(pool.values.project ?? null) !== JSON.stringify(v.project ?? null)) out.push({ severity: 'error', path: 'project', msg: { pt: `O provider precisa estar no mesmo projeto do pool ${pool.name}.`, en: `The provider must be in the same project as pool ${pool.name}.` } })
    return out
  },
}

export const serviceAccountIamMember: ResourceDef = {
  type: 'google_service_account_iam_member',
  label: { pt: 'Permissão IAM na conta de serviço', en: 'Service account IAM member' },
  short: 'IAM (SA)',
  description: { pt: 'Quem pode agir como a conta de serviço, ex.: um repositório do GitHub via Workload Identity (roles/iam.workloadIdentityUser).', en: 'Who may act as the service account, e.g. a GitHub repository through Workload Identity (roles/iam.workloadIdentityUser).' },
  icon: 'iam',
  color: '#3949ab',
  lane: 'iam',
  group: 'security',
  prefix: 'sa_iam',
  docs: 'google_service_account_iam',
  autoName: () => null,
  uniqueKey: iamKey('service_account_id'),
  fields: iamFields({
    attr: 'service_account_id',
    kind: 'string',
    label: { pt: 'Conta de serviço', en: 'Service account' },
    required: true,
    placeholder: 'projects/my-project/serviceAccounts/deployer@my-project.iam.gserviceaccount.com',
    ref: { targets: ['google_service_account'], output: 'name' },
    autoLink: true,
    pattern: { re: '^projects/[^/]+/serviceAccounts/\\S+$', msg: { pt: 'Use projects/PROJETO/serviceAccounts/E-MAIL.', en: 'Use projects/PROJECT/serviceAccounts/EMAIL.' } },
  }, ['roles/iam.workloadIdentityUser', 'roles/iam.serviceAccountUser', 'roles/iam.serviceAccountTokenCreator', 'roles/iam.serviceAccountViewer']),
  outputs: [],
  summary: iamSummary,
  validate: (v, ctx) => {
    const out = iamValidate('service account')(v, ctx)
    const m = target(ctx, v.member)
    if (v.role === 'roles/iam.workloadIdentityUser' && m?.type === 'google_service_account') out.push({ severity: 'warning', path: 'role', msg: { pt: 'workloadIdentityUser é para identidades externas (pools); entre contas de serviço use serviceAccountTokenCreator ou serviceAccountUser.', en: 'workloadIdentityUser is for external identities (pools); between service accounts use serviceAccountTokenCreator or serviceAccountUser.' } })
    if (m?.type === 'github_repository' && typeof v.role === 'string' && !['roles/iam.workloadIdentityUser', 'roles/iam.serviceAccountTokenCreator'].includes(v.role)) out.push({ severity: 'warning', path: 'role', msg: { pt: 'Para o GitHub Actions agir como a conta use roles/iam.workloadIdentityUser.', en: 'For GitHub Actions to act as the account use roles/iam.workloadIdentityUser.' } })
    return out
  },
}

// ------------------------------------------------------------------ IAM on a single resource

const resourceIam = (o: { type: string; label: ResourceDef['label']; short: string; target: string; attr: string; output: string; targetLabel: StringField['label']; roles: string[]; docs: string; color: string; extra?: FieldDef[]; pattern?: Pattern; placeholder?: string }): ResourceDef => ({
  type: o.type,
  label: o.label,
  short: o.short,
  description: { pt: `Concede um papel só neste recurso (${o.short}), sem permissão no projeto inteiro.`, en: `Grants a role on this resource only (${o.short}), not on the whole project.` },
  icon: 'iam',
  color: o.color,
  lane: 'iam',
  group: 'security',
  prefix: `${o.attr.replace(/_id$/, '')}_iam`,
  docs: o.docs,
  autoName: () => null,
  uniqueKey: iamKey(o.attr),
  fields: iamFields({ attr: o.attr, kind: 'string', label: o.targetLabel, required: true, ref: { targets: [o.target], output: o.output }, autoLink: true, pattern: o.pattern, placeholder: o.placeholder }, o.roles, o.extra),
  outputs: [],
  summary: iamSummary,
  validate: iamValidate('resource', true),
})

export const bucketIamMember = resourceIam({
  type: 'google_storage_bucket_iam_member', label: { pt: 'Permissão IAM no bucket', en: 'Bucket IAM member' }, short: 'IAM (bucket)', target: 'google_storage_bucket', attr: 'bucket', output: 'name',
  targetLabel: { pt: 'Bucket', en: 'Bucket' }, docs: 'storage_bucket_iam', color: '#00897b',
  roles: ['roles/storage.objectViewer', 'roles/storage.objectCreator', 'roles/storage.objectUser', 'roles/storage.objectAdmin', 'roles/storage.legacyBucketReader'],
})

export const artifactRepoIamMember = resourceIam({
  type: 'google_artifact_registry_repository_iam_member', label: { pt: 'Permissão IAM no repositório de artefatos', en: 'Artifact repository IAM member' }, short: 'IAM (registry)', target: 'google_artifact_registry_repository', attr: 'repository', output: 'name',
  targetLabel: { pt: 'Repositório', en: 'Repository' }, docs: 'artifact_registry_repository_iam', color: '#5e35b1',
  roles: ['roles/artifactregistry.reader', 'roles/artifactregistry.writer', 'roles/artifactregistry.createOnPushWriter', 'roles/artifactregistry.repoAdmin'],
  extra: [{ ...regionField, attr: 'location', label: { pt: 'Local do repositório', en: 'Repository location' }, ref: { targets: ['google_artifact_registry_repository'], output: 'location' }, autoLink: true }, projectField],
})

export const topicIamMember = resourceIam({
  type: 'google_pubsub_topic_iam_member', label: { pt: 'Permissão IAM no tópico', en: 'Topic IAM member' }, short: 'IAM (topic)', target: 'google_pubsub_topic', attr: 'topic', output: 'id',
  targetLabel: { pt: 'Tópico', en: 'Topic' }, docs: 'pubsub_topic_iam', color: '#ef6c00',
  roles: ['roles/pubsub.publisher', 'roles/pubsub.subscriber', 'roles/pubsub.viewer'],
  placeholder: 'projects/my-project/topics/events',
  extra: [projectField],
})

export const datasetIamMember = resourceIam({
  type: 'google_bigquery_dataset_iam_member', label: { pt: 'Permissão IAM no dataset', en: 'Dataset IAM member' }, short: 'IAM (dataset)', target: 'google_bigquery_dataset', attr: 'dataset_id', output: 'dataset_id',
  targetLabel: { pt: 'Dataset', en: 'Dataset' }, docs: 'bigquery_dataset_iam', color: '#1565c0',
  roles: ['roles/bigquery.dataViewer', 'roles/bigquery.dataEditor', 'roles/bigquery.dataOwner', 'roles/bigquery.metadataViewer'],
  extra: [projectField],
})

export const colabTemplateIamMember = resourceIam({
  type: 'google_colab_runtime_template_iam_member', label: { pt: 'Permissão IAM no modelo do Colab', en: 'Colab template IAM member' }, short: 'IAM (Colab template)', target: 'google_colab_runtime_template', attr: 'runtime_template', output: 'name',
  targetLabel: { pt: 'Modelo de runtime', en: 'Runtime template' }, docs: 'colab_runtime_template_iam', color: '#f9a825',
  roles: ['roles/aiplatform.notebookRuntimeUser', 'roles/aiplatform.notebookRuntimeAdmin', 'roles/aiplatform.viewer'],
  extra: [{ ...regionField, attr: 'location', label: { pt: 'Região do modelo', en: 'Template region' }, ref: { targets: ['google_colab_runtime_template'], output: 'location' }, autoLink: true }, projectField],
})

export const workbenchIamMember = resourceIam({
  type: 'google_workbench_instance_iam_member', label: { pt: 'Permissão IAM no Workbench', en: 'Workbench IAM member' }, short: 'IAM (Workbench)', target: 'google_workbench_instance', attr: 'name', output: 'name',
  targetLabel: { pt: 'Instância', en: 'Instance' }, docs: 'workbench_instance_iam', color: '#e65100',
  roles: ['roles/notebooks.runner', 'roles/notebooks.viewer', 'roles/notebooks.admin'],
  extra: [{ attr: 'location', kind: 'string', label: { pt: 'Zona da instância', en: 'Instance zone' }, default: { $var: 'zone' }, vars: ['zone'], ref: { targets: ['google_workbench_instance'], output: 'location' }, autoLink: true }, projectField],
})
