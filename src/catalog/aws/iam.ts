import { isRef, isRefList, type FieldDef, type ResourceDef, type ResourceLike, type StringField, type Values } from '../types'
import { find, policyIssues, tagsField, type Out } from './common'

const org = 'aws-org'
const iam = 'aws-iam'

const IAM_NAME = { re: '^[\\w+=,.@-]{1,64}$', msg: { pt: 'Até 64 caracteres: letras, números e + = , . @ _ -.', en: 'Up to 64 characters: letters, digits and + = , . @ _ -.' } }
const IAM_PATH: FieldDef = { attr: 'path', kind: 'string', label: { pt: 'Caminho', en: 'Path' }, placeholder: '/', advanced: true, pattern: { re: '^/([\\w+=,.@-]+/)*$', msg: { pt: 'Começa e termina com /, ex.: /apps/.', en: 'Starts and ends with /, e.g. /apps/.' } } }
const pascal = (b: string) => b.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('').slice(0, 64) || 'Resource'
const json = (attr: string, label: StringField['label'], o: Partial<StringField> = {}): StringField => ({ attr, kind: 'string', label, multiline: true, ...o })

export const GITHUB_OIDC_URL = 'https://token.actions.githubusercontent.com'
const OIDC_HOST = 'token.actions.githubusercontent.com'

/** The GitHub OIDC provider of the module, when there is exactly one. */
export function githubOidc(resources: ResourceLike[]): ResourceLike | undefined {
  const list = resources.filter((r) => r.type === 'aws_iam_openid_connect_provider' && String(r.values.url ?? '').replace(/^https:\/\//, '') === OIDC_HOST)
  return list.length === 1 ? list[0] : undefined
}

const policyArn = (attr = 'policy_arn'): StringField => ({
  attr, kind: 'string', label: { pt: 'Política', en: 'Policy' },
  help: { pt: 'Política deste módulo ou ARN de uma política gerenciada da AWS.', en: 'A policy of this module or the ARN of an AWS managed policy.' },
  required: true, ref: { targets: ['aws_iam_policy'], output: 'arn' }, autoLink: true,
  suggestions: ['arn:aws:iam::aws:policy/ReadOnlyAccess', 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore', 'arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess', 'arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy', 'arn:aws:iam::aws:policy/AdministratorAccess'],
  pattern: { re: '^arn:aws[a-z-]*:iam::(aws|\\d{12}):policy/\\S+$', msg: { pt: 'ARN de política do IAM.', en: 'IAM policy ARN.' } },
})
const adminIssue = (v: Values): Out => (typeof v.policy_arn === 'string' && /policy\/AdministratorAccess$/.test(v.policy_arn) ? [{ severity: 'warning', path: 'policy_arn', msg: { pt: 'AdministratorAccess dá acesso total à conta; prefira uma política específica.', en: 'AdministratorAccess grants full account access; prefer a specific policy.' } }] : [])

// ------------------------------------------------------------------ Organizations

const parentField: StringField = {
  attr: 'parent_id', kind: 'string', label: { pt: 'Pai (raiz ou OU)', en: 'Parent (root or OU)' },
  help: { pt: 'A raiz da organização deste módulo, uma OU deste módulo ou r-… / ou-….', en: 'The root of this module’s organization, an OU of this module, or r-… / ou-….' },
  ref: { targets: ['aws_organizations_organization', 'aws_organizations_organizational_unit'], output: 'id', byType: { aws_organizations_organization: { output: 'roots[0].id' } } },
  autoLink: true,
  pattern: { re: '^(r-[0-9a-z]{4,32}|ou-[0-9a-z]{4,32}-[a-z0-9]{8,32})$', msg: { pt: 'Use r-… (raiz) ou ou-….', en: 'Use r-… (root) or ou-….' } },
}

export const organization: ResourceDef = {
  type: 'aws_organizations_organization',
  label: { pt: 'Organização (AWS Organizations)', en: 'Organization (AWS Organizations)' },
  short: 'Organization',
  description: { pt: 'Ativa o AWS Organizations na conta de gerenciamento: OUs, contas e políticas (SCP). Uma por módulo.', en: 'Turns on AWS Organizations in the management account: OUs, accounts and policies (SCPs). One per module.' },
  icon: 'folder', color: '#e7157b', lane: 'aws-org', group: org, prefix: 'org', docs: 'organizations_organization',
  autoName: () => null, uniqueKey: () => 'organization',
  fields: [
    { attr: 'feature_set', kind: 'enum', label: { pt: 'Recursos', en: 'Feature set' }, help: { pt: 'ALL habilita SCPs e políticas de tags.', en: 'ALL enables SCPs and tag policies.' }, options: ['ALL', 'CONSOLIDATED_BILLING'], default: 'ALL' },
    { attr: 'enabled_policy_types', kind: 'list', label: { pt: 'Tipos de política', en: 'Policy types' }, default: ['SERVICE_CONTROL_POLICY'], suggestions: ['SERVICE_CONTROL_POLICY', 'RESOURCE_CONTROL_POLICY', 'TAG_POLICY', 'BACKUP_POLICY', 'AISERVICES_OPT_OUT_POLICY', 'DECLARATIVE_POLICY_EC2'], itemPattern: { re: '^[A-Z0-9_]+$', msg: { pt: 'Ex.: SERVICE_CONTROL_POLICY.', en: 'E.g. SERVICE_CONTROL_POLICY.' } } },
    { attr: 'aws_service_access_principals', kind: 'list', label: { pt: 'Serviços com acesso à organização', en: 'Services with organization access' }, suggestions: ['sso.amazonaws.com', 'cloudtrail.amazonaws.com', 'config.amazonaws.com', 'guardduty.amazonaws.com', 'securityhub.amazonaws.com', 'account.amazonaws.com', 'ram.amazonaws.com'] },
  ],
  outputs: [{ name: 'root_id', expr: 'roots[0].id', description: { pt: 'ID da raiz (r-…)', en: 'Root ID (r-…)' } }],
  summary: (v) => String(v.feature_set ?? 'ALL'),
  validate: (v) => {
    const out: Out = []
    const types = (v.enabled_policy_types as string[] | undefined) ?? []
    if (v.feature_set === 'CONSOLIDATED_BILLING' && types.length) out.push({ severity: 'error', path: 'enabled_policy_types', msg: { pt: 'Políticas exigem o conjunto de recursos ALL.', en: 'Policies require the ALL feature set.' } })
    return out
  },
}

export const organizationalUnit: ResourceDef = {
  type: 'aws_organizations_organizational_unit',
  label: { pt: 'Unidade organizacional (OU)', en: 'Organizational unit (OU)' },
  short: 'OU',
  description: { pt: 'Agrupa contas (ex.: Security, Workloads/Prod) para aplicar SCPs de uma vez.', en: 'Groups accounts (e.g. Security, Workloads/Prod) to apply SCPs at once.' },
  icon: 'folder', color: '#c7175b', lane: 'aws-org', group: org, prefix: 'ou', docs: 'organizations_organizational_unit',
  autoName: (b) => pascal(b), uniqueKey: (v) => `${JSON.stringify(v.parent_id ?? '')}|${String(v.name ?? '')}`,
  fields: [{ attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^.{1,128}$', msg: { pt: 'Até 128 caracteres.', en: 'Up to 128 characters.' } } }, { ...parentField, required: true }, tagsField],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da OU', en: 'OU ID' } }],
  summary: (v) => String(v.name ?? '—'),
  validate: (v, ctx) => {
    // Walk up the tree: AWS allows 5 OU levels under the root, and no cycles.
    let depth = 1
    let cur = find(ctx, v.parent_id)
    const seen = new Set([ctx.self.id])
    while (cur?.type === 'aws_organizations_organizational_unit') {
      if (seen.has(cur.id)) return [{ severity: 'error', path: 'parent_id', msg: { pt: 'Ciclo entre OUs.', en: 'Cycle between OUs.' } }]
      seen.add(cur.id); depth++
      cur = find(ctx, cur.values.parent_id)
    }
    return depth > 5 ? [{ severity: 'error', path: 'parent_id', msg: { pt: 'A AWS aceita até 5 níveis de OU abaixo da raiz.', en: 'AWS allows up to 5 OU levels under the root.' } }] : []
  },
}

export const account: ResourceDef = {
  type: 'aws_organizations_account',
  label: { pt: 'Conta AWS', en: 'AWS account' },
  short: 'Account',
  description: { pt: 'Cria uma conta-membro na organização. Uma conta por ambiente ou carga isola custos, limites e danos.', en: 'Creates a member account in the organization. One account per environment or workload isolates costs, quotas and blast radius.' },
  icon: 'project', color: '#ff4f8b', lane: 'aws-account', group: org, prefix: 'account', docs: 'organizations_account',
  autoName: (b) => b.replace(/_/g, '-'), uniqueKey: (v) => String(v.email ?? '').toLowerCase(),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[ -~]{1,50}$', msg: { pt: 'Até 50 caracteres ASCII.', en: 'Up to 50 ASCII characters.' } } },
    { attr: 'email', kind: 'string', label: { pt: 'E-mail do root', en: 'Root email' }, help: { pt: 'Único em toda a AWS. Use uma lista/alias do time, ex.: aws+prod@empresa.com.', en: 'Unique across AWS. Use a team list/alias, e.g. aws+prod@company.com.' }, required: true, placeholder: 'aws+prod@example.com', pattern: { re: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$', msg: { pt: 'E-mail.', en: 'Email.' } } },
    parentField,
    { attr: 'role_name', kind: 'string', label: { pt: 'Papel de acesso da organização', en: 'Organization access role' }, default: 'OrganizationAccountAccessRole', pattern: IAM_NAME, advanced: true },
    { attr: 'iam_user_access_to_billing', kind: 'enum', label: { pt: 'IAM vê o faturamento', en: 'IAM sees billing' }, options: ['ALLOW', 'DENY'], default: 'DENY', advanced: true },
    { attr: 'close_on_deletion', kind: 'bool', label: { pt: 'Fechar a conta no destroy', en: 'Close the account on destroy' }, help: { pt: 'Desligado = só sai da organização. Fechar é irreversível depois de 90 dias.', en: 'Off = only leaves the organization. Closing is irreversible after 90 days.' }, default: false },
    tagsField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da conta (12 dígitos)', en: 'Account ID (12 digits)' } }],
  // Terraform can't change role_name / iam_user_access_to_billing after creation; ignore to avoid replacing the account.
  lifecycle: { ignore_changes: '[role_name, iam_user_access_to_billing]' },
  summary: (v) => String(v.email ?? '—'),
  validate: (v) => (v.close_on_deletion === true ? [{ severity: 'warning', path: 'close_on_deletion', msg: { pt: 'Um terraform destroy fecharia a conta e tudo nela.', en: 'A terraform destroy would close the account and everything in it.' } }] : []),
}

const SCP_DEFAULT = JSON.stringify({
  Version: '2012-10-17',
  Statement: [
    { Sid: 'DenyLeavingOrg', Effect: 'Deny', Action: 'organizations:LeaveOrganization', Resource: '*' },
    { Sid: 'DenyRootUser', Effect: 'Deny', Action: '*', Resource: '*', Condition: { StringLike: { 'aws:PrincipalArn': 'arn:aws:iam::*:root' } } },
  ],
}, null, 2)

export const orgPolicy: ResourceDef = {
  type: 'aws_organizations_policy',
  label: { pt: 'Política da organização (SCP)', en: 'Organization policy (SCP)' },
  short: 'SCP',
  description: { pt: 'Limite máximo de permissões para contas e OUs (SCP), ou políticas de tags, backup e IA.', en: 'Maximum permission boundary for accounts and OUs (SCP), or tag, backup and AI policies.' },
  icon: 'policy', color: '#bc1356', lane: 'aws-scp', group: org, prefix: 'scp', docs: 'organizations_policy',
  autoName: (b) => pascal(b), uniqueKey: (v) => `${String(v.type ?? 'SERVICE_CONTROL_POLICY')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[\\w+=,.@ -]{1,128}$', msg: { pt: 'Até 128 caracteres.', en: 'Up to 128 characters.' } } },
    { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['SERVICE_CONTROL_POLICY', 'RESOURCE_CONTROL_POLICY', 'TAG_POLICY', 'BACKUP_POLICY', 'AISERVICES_OPT_OUT_POLICY'], default: 'SERVICE_CONTROL_POLICY' },
    json('content', { pt: 'Conteúdo (JSON)', en: 'Content (JSON)' }, { required: true, default: SCP_DEFAULT }),
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    tagsField,
  ],
  outputs: [],
  summary: (v) => String(v.type ?? 'SERVICE_CONTROL_POLICY').replace(/_POLICY$/, '').toLowerCase(),
  validate: (v, ctx) => {
    const type = String(v.type ?? 'SERVICE_CONTROL_POLICY')
    const out = ['SERVICE_CONTROL_POLICY', 'RESOURCE_CONTROL_POLICY'].includes(type) ? policyIssues('content', v.content, 'scp') : []
    if (typeof v.content === 'string' && v.content.replace(/\s+/g, '').length > 5120) out.push({ severity: 'error', path: 'content', msg: { pt: 'SCPs têm no máximo 5.120 caracteres (sem espaços).', en: 'SCPs are at most 5,120 characters (without spaces).' } })
    const o = ctx.resources.find((r) => r.type === 'aws_organizations_organization')
    if (o && !((o.values.enabled_policy_types as string[] | undefined) ?? []).includes(type)) out.push({ severity: 'error', path: 'type', msg: { pt: `Ative ${type} nos tipos de política da organização ${o.name}.`, en: `Enable ${type} in the policy types of organization ${o.name}.` } })
    return out
  },
}

export const orgPolicyAttachment: ResourceDef = {
  type: 'aws_organizations_policy_attachment',
  label: { pt: 'Aplicação de política (SCP)', en: 'Policy attachment (SCP)' },
  short: 'SCP attachment',
  description: { pt: 'Aplica uma política à raiz, a uma OU ou a uma conta.', en: 'Applies a policy to the root, an OU or an account.' },
  icon: 'iam', color: '#9b1046', lane: 'aws-scp', group: org, prefix: 'scp_attach', docs: 'organizations_policy_attachment',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.policy_id ?? '')}|${JSON.stringify(v.target_id ?? '')}`,
  fields: [
    { attr: 'policy_id', kind: 'string', label: { pt: 'Política', en: 'Policy' }, required: true, ref: { targets: ['aws_organizations_policy'], output: 'id' }, autoLink: true, pattern: { re: '^p-[0-9a-z_]{8,128}$', msg: { pt: 'Use p-….', en: 'Use p-….' } } },
    { attr: 'target_id', kind: 'string', label: { pt: 'Onde aplicar', en: 'Applies to' }, required: true, ref: { targets: ['aws_organizations_organization', 'aws_organizations_organizational_unit', 'aws_organizations_account'], output: 'id', byType: { aws_organizations_organization: { output: 'roots[0].id' } } }, autoLink: true, pattern: { re: '^(r-[0-9a-z]{4,32}|ou-[0-9a-z]{4,32}-[a-z0-9]{8,32}|\\d{12})$', msg: { pt: 'Raiz (r-…), OU (ou-…) ou conta (12 dígitos).', en: 'Root (r-…), OU (ou-…) or account (12 digits).' } } },
    { attr: 'skip_destroy', kind: 'bool', label: { pt: 'Manter ao destruir', en: 'Keep on destroy' }, advanced: true },
  ],
  outputs: [],
  summary: (v, ) => (isRef(v.target_id) ? 'attached' : String(v.target_id ?? '—')),
  validate: (v, ctx) => {
    const t = find(ctx, v.target_id)
    return t?.type === 'aws_organizations_organization' ? [{ severity: 'warning', path: 'target_id', msg: { pt: 'Na raiz a SCP vale para todas as contas-membro; teste antes numa OU.', en: 'On the root the SCP applies to every member account; test it on an OU first.' } }] : []
  },
}

// ------------------------------------------------------------------ IAM

const TRUST_EC2 = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' }, Action: 'sts:AssumeRole' }] }, null, 2)

/** Trust policy letting a GitHub repository assume the role through the module's GitHub OIDC provider. */
function githubTrust(repo: ResourceLike, all: ResourceLike[]): string | null {
  const p = githubOidc(all)
  if (!p) return null
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [{
      Effect: 'Allow',
      Principal: { Federated: `{${p.id}.arn}` },
      Action: 'sts:AssumeRoleWithWebIdentity',
      Condition: {
        StringEquals: { [`${OIDC_HOST}:aud`]: 'sts.amazonaws.com' },
        StringLike: { [`${OIDC_HOST}:sub`]: `repo:{${repo.id}.full_name}:*` },
      },
    }],
  })
}

export const role: ResourceDef = {
  type: 'aws_iam_role',
  label: { pt: 'Papel IAM', en: 'IAM role' },
  short: 'Role',
  description: { pt: 'Identidade assumida por serviços (EC2, Lambda), outras contas ou pelo GitHub Actions via OIDC, sem chave.', en: 'Identity assumed by services (EC2, Lambda), other accounts, or GitHub Actions through OIDC, without keys.' },
  icon: 'identity', color: '#dd344c', lane: 'aws-role', group: iam, prefix: 'role', docs: 'iam_role',
  autoName: (b) => b.replace(/_/g, '-').slice(0, 64), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: IAM_NAME },
    json('assume_role_policy', { pt: 'Quem pode assumir (política de confiança)', en: 'Who can assume it (trust policy)' }, {
      help: { pt: 'JSON, ou um repositório do GitHub deste módulo: gera a confiança no provider OIDC do GitHub limitada ao repositório.', en: 'JSON, or a GitHub repository of this module: builds trust in the GitHub OIDC provider limited to the repository.' },
      required: true, default: TRUST_EC2,
      ref: { targets: ['github_repository'], output: 'full_name', byType: { github_repository: { output: 'full_name', build: githubTrust } } },
    }),
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'max_session_duration', kind: 'number', label: { pt: 'Sessão máxima (s)', en: 'Max session (s)' }, default: 3600, min: 3600, max: 43200, integer: true, advanced: true },
    { attr: 'permissions_boundary', kind: 'string', label: { pt: 'Limite de permissões', en: 'Permissions boundary' }, ref: { targets: ['aws_iam_policy'], output: 'arn' }, advanced: true },
    { attr: 'force_detach_policies', kind: 'bool', label: { pt: 'Desanexar políticas ao apagar', en: 'Detach policies on delete' }, advanced: true },
    IAM_PATH,
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN do papel', en: 'Role ARN' } }],
  summary: (v) => (isRef(v.assume_role_policy) ? 'GitHub OIDC' : (() => { try { const p = JSON.parse(String(v.assume_role_policy)).Statement?.[0]?.Principal; return String(p?.Service ?? p?.Federated ?? (p?.AWS ? 'account' : '—')) } catch { return '—' } })()),
  validate: (v, ctx) => {
    const out: Out = typeof v.assume_role_policy === 'string' ? policyIssues('assume_role_policy', v.assume_role_policy, 'trust') : []
    const repo = find(ctx, v.assume_role_policy)
    if (repo && !githubOidc(ctx.resources)) out.push({ severity: 'error', path: 'assume_role_policy', msg: { pt: 'Para o GitHub assumir o papel, crie um provider OIDC do IAM com a URL do GitHub (um só no módulo).', en: 'For GitHub to assume the role, create one IAM OIDC provider with the GitHub URL in the module.' } })
    if (typeof v.assume_role_policy === 'string' && v.assume_role_policy.includes(OIDC_HOST) && !/:sub"/.test(v.assume_role_policy)) out.push({ severity: 'error', path: 'assume_role_policy', msg: { pt: 'Confiança no GitHub sem condição em ":sub" deixa qualquer repositório do GitHub assumir o papel.', en: 'Trusting GitHub without a ":sub" condition lets any GitHub repository assume the role.' } })
    if (!ctx.resources.some((r) => r.type === 'aws_iam_role_policy_attachment' && isRef(r.values.role) && r.values.role.$ref === ctx.self.id)) out.push({ severity: 'warning', path: 'name', msg: { pt: 'Papel sem políticas anexadas não pode fazer nada.', en: 'A role with no attached policies can do nothing.' } })
    return out
  },
}

export const policy: ResourceDef = {
  type: 'aws_iam_policy',
  label: { pt: 'Política IAM', en: 'IAM policy' },
  short: 'Policy',
  description: { pt: 'Política gerenciada pelo cliente, anexável a papéis, grupos e usuários.', en: 'Customer managed policy, attachable to roles, groups and users.' },
  icon: 'policy', color: '#c7254e', lane: 'aws-policy', group: iam, prefix: 'policy', docs: 'iam_policy',
  autoName: (b) => pascal(b), uniqueKey: (v) => `${String(v.path ?? '/')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[\\w+=,.@-]{1,128}$', msg: { pt: 'Até 128 caracteres: letras, números e + = , . @ _ -.', en: 'Up to 128 characters: letters, digits and + = , . @ _ -.' } } },
    json('policy', { pt: 'Documento (JSON)', en: 'Document (JSON)' }, { required: true, default: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:GetObject', 's3:ListBucket'], Resource: ['arn:aws:s3:::my-bucket', 'arn:aws:s3:::my-bucket/*'] }] }, null, 2) }),
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    IAM_PATH,
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN da política', en: 'Policy ARN' } }],
  summary: (v) => { try { const s = JSON.parse(String(v.policy)).Statement; return `${Array.isArray(s) ? s.length : 1} statement(s)` } catch { return '—' } },
  validate: (v) => {
    const out = policyIssues('policy', v.policy)
    if (typeof v.policy === 'string' && v.policy.replace(/\s+/g, '').length > 6144) out.push({ severity: 'error', path: 'policy', msg: { pt: 'Políticas gerenciadas têm no máximo 6.144 caracteres (sem espaços).', en: 'Managed policies are at most 6,144 characters (without spaces).' } })
    return out
  },
}

export const rolePolicyAttachment: ResourceDef = {
  type: 'aws_iam_role_policy_attachment',
  label: { pt: 'Política no papel', en: 'Role policy attachment' },
  short: 'Role attachment',
  description: { pt: 'Anexa uma política a um papel.', en: 'Attaches a policy to a role.' },
  icon: 'iam', color: '#a4161a', lane: 'aws-attach', group: iam, prefix: 'role_policy', docs: 'iam_role_policy_attachment',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.role ?? '')}|${JSON.stringify(v.policy_arn ?? '')}`,
  fields: [{ attr: 'role', kind: 'string', label: { pt: 'Papel', en: 'Role' }, required: true, ref: { targets: ['aws_iam_role'], output: 'name' }, autoLink: true, pattern: IAM_NAME }, policyArn()],
  outputs: [],
  summary: (v) => (typeof v.policy_arn === 'string' ? v.policy_arn.replace(/^.*:policy\//, '') : 'custom policy'),
  validate: (v, ctx) => {
    const out = adminIssue(v)
    const r = find(ctx, v.role)
    const n = ctx.resources.filter((x) => x.type === 'aws_iam_role_policy_attachment' && JSON.stringify(x.values.role) === JSON.stringify(v.role)).length
    if (r && n > 20) out.push({ severity: 'error', path: 'role', msg: { pt: 'Um papel aceita no máximo 20 políticas gerenciadas.', en: 'A role takes at most 20 managed policies.' } })
    return out
  },
}

export const oidcProvider: ResourceDef = {
  type: 'aws_iam_openid_connect_provider',
  label: { pt: 'Provider OIDC (ex.: GitHub Actions)', en: 'OIDC provider (e.g. GitHub Actions)' },
  short: 'OIDC',
  description: { pt: 'Confia nos tokens OIDC de um emissor. Com o GitHub, workflows assumem papéis sem chaves de acesso.', en: 'Trusts the OIDC tokens of an issuer. With GitHub, workflows assume roles without access keys.' },
  icon: 'oidc', color: '#ff9900', lane: 'aws-identity', group: iam, prefix: 'oidc', docs: 'iam_openid_connect_provider',
  autoName: () => null, uniqueKey: (v) => String(v.url ?? ''),
  fields: [
    { attr: 'url', kind: 'string', label: { pt: 'URL do emissor', en: 'Issuer URL' }, required: true, default: GITHUB_OIDC_URL, suggestions: [GITHUB_OIDC_URL, 'https://gitlab.com', 'https://app.terraform.io'], pattern: { re: '^https://\\S+$', msg: { pt: 'URL https://.', en: 'An https:// URL.' } } },
    { attr: 'client_id_list', kind: 'list', label: { pt: 'Audiências (client IDs)', en: 'Audiences (client IDs)' }, required: true, default: ['sts.amazonaws.com'] },
    { attr: 'thumbprint_list', kind: 'list', label: { pt: 'Thumbprints', en: 'Thumbprints' }, help: { pt: 'Opcional: a AWS valida o certificado de emissores conhecidos, como o GitHub.', en: 'Optional: AWS validates the certificate of well-known issuers such as GitHub.' }, advanced: true, itemPattern: { re: '^[0-9a-fA-F]{40}$', msg: { pt: 'SHA-1 com 40 caracteres hexadecimais.', en: '40-hex-character SHA-1.' } } },
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN do provider', en: 'Provider ARN' } }],
  summary: (v) => String(v.url ?? '').replace(/^https:\/\//, ''),
  validate: (v) => (String(v.url ?? '').includes(OIDC_HOST) && !((v.client_id_list as string[] | undefined) ?? []).includes('sts.amazonaws.com') ? [{ severity: 'error', path: 'client_id_list', msg: { pt: 'O aws-actions/configure-aws-credentials usa a audiência sts.amazonaws.com.', en: 'aws-actions/configure-aws-credentials uses the sts.amazonaws.com audience.' } }] : []),
}

export const instanceProfile: ResourceDef = {
  type: 'aws_iam_instance_profile',
  label: { pt: 'Perfil de instância', en: 'Instance profile' },
  short: 'Instance profile',
  description: { pt: 'Entrega um papel às instâncias EC2.', en: 'Hands a role to EC2 instances.' },
  icon: 'vm', color: '#ed7100', lane: 'aws-role', group: iam, prefix: 'profile', docs: 'iam_instance_profile',
  autoName: (b) => b.replace(/_/g, '-').slice(0, 128), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[\\w+=,.@-]{1,128}$', msg: IAM_NAME.msg } },
    { attr: 'role', kind: 'string', label: { pt: 'Papel', en: 'Role' }, required: true, ref: { targets: ['aws_iam_role'], output: 'name' }, autoLink: true, pattern: IAM_NAME },
    IAM_PATH,
    tagsField,
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome do perfil', en: 'Profile name' } }],
  summary: () => 'ec2',
  validate: (v, ctx) => {
    const r = find(ctx, v.role)
    return r && typeof r.values.assume_role_policy === 'string' && !r.values.assume_role_policy.includes('ec2.amazonaws.com') ? [{ severity: 'error', path: 'role', msg: { pt: `O papel ${r.name} não confia em ec2.amazonaws.com; a instância não conseguiria assumi-lo.`, en: `Role ${r.name} does not trust ec2.amazonaws.com; the instance could not assume it.` } }] : []
  },
}

export const group: ResourceDef = {
  type: 'aws_iam_group',
  label: { pt: 'Grupo IAM', en: 'IAM group' },
  short: 'Group',
  description: { pt: 'Conjunto de usuários IAM com as mesmas políticas.', en: 'Set of IAM users sharing policies.' },
  icon: 'team', color: '#bf0816', lane: 'aws-identity', group: iam, prefix: 'group', docs: 'iam_group',
  autoName: (b) => pascal(b), uniqueKey: (v) => String(v.name ?? ''),
  fields: [{ attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[\\w+=,.@-]{1,128}$', msg: IAM_NAME.msg } }, IAM_PATH],
  outputs: [],
  summary: (v) => String(v.name ?? '—'),
}

export const groupPolicyAttachment: ResourceDef = {
  type: 'aws_iam_group_policy_attachment',
  label: { pt: 'Política no grupo', en: 'Group policy attachment' },
  short: 'Group attachment',
  description: { pt: 'Anexa uma política a um grupo.', en: 'Attaches a policy to a group.' },
  icon: 'iam', color: '#8c0d17', lane: 'aws-attach', group: iam, prefix: 'group_policy', docs: 'iam_group_policy_attachment',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.group ?? '')}|${JSON.stringify(v.policy_arn ?? '')}`,
  fields: [{ attr: 'group', kind: 'string', label: { pt: 'Grupo', en: 'Group' }, required: true, ref: { targets: ['aws_iam_group'], output: 'name' }, autoLink: true }, policyArn()],
  outputs: [],
  summary: (v) => (typeof v.policy_arn === 'string' ? v.policy_arn.replace(/^.*:policy\//, '') : 'custom policy'),
  validate: adminIssue,
}

export const user: ResourceDef = {
  type: 'aws_iam_user',
  label: { pt: 'Usuário IAM', en: 'IAM user' },
  short: 'User',
  description: { pt: 'Identidade de longa duração. Para pessoas prefira o IAM Identity Center; para CI, OIDC.', en: 'Long-lived identity. For people prefer IAM Identity Center; for CI, OIDC.' },
  icon: 'identity', color: '#a4161a', lane: 'aws-identity', group: iam, prefix: 'user', docs: 'iam_user',
  autoName: (b) => b.replace(/_/g, '.').slice(0, 64), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: IAM_NAME },
    { attr: 'permissions_boundary', kind: 'string', label: { pt: 'Limite de permissões', en: 'Permissions boundary' }, ref: { targets: ['aws_iam_policy'], output: 'arn' }, advanced: true },
    { attr: 'force_destroy', kind: 'bool', label: { pt: 'Apagar chaves e MFA no destroy', en: 'Delete keys and MFA on destroy' }, advanced: true },
    IAM_PATH,
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN do usuário', en: 'User ARN' } }],
  summary: (v) => String(v.name ?? '—'),
  validate: () => [{ severity: 'warning', path: 'name', msg: { pt: 'Usuários IAM têm credenciais permanentes; prefira o IAM Identity Center (pessoas) ou papéis com OIDC (automação).', en: 'IAM users have permanent credentials; prefer IAM Identity Center (people) or roles with OIDC (automation).' } }],
}

export const userGroups: ResourceDef = {
  type: 'aws_iam_user_group_membership',
  label: { pt: 'Grupos do usuário', en: 'User group membership' },
  short: 'Membership',
  description: { pt: 'Coloca um usuário em grupos, sem mexer em outros vínculos.', en: 'Adds a user to groups, without touching other memberships.' },
  icon: 'share', color: '#7d0a12', lane: 'aws-attach', group: iam, prefix: 'membership', docs: 'iam_user_group_membership',
  autoName: () => null, uniqueKey: (v) => JSON.stringify(v.user ?? ''),
  fields: [
    { attr: 'user', kind: 'string', label: { pt: 'Usuário', en: 'User' }, required: true, ref: { targets: ['aws_iam_user'], output: 'name' }, autoLink: true, pattern: IAM_NAME },
    { attr: 'groups', kind: 'refs', label: { pt: 'Grupos', en: 'Groups' }, required: true, targets: ['aws_iam_group'], output: 'name', literal: { re: '^[\\w+=,.@-]{1,128}$', msg: IAM_NAME.msg } },
  ],
  outputs: [],
  summary: (v) => `${isRefList(v.groups) ? v.groups.length : 0} group(s)`,
  validate: (v) => (isRefList(v.groups) && v.groups.length > 10 ? [{ severity: 'error', path: 'groups', msg: { pt: 'Um usuário fica em no máximo 10 grupos.', en: 'A user can be in at most 10 groups.' } }] : []),
}

export const passwordPolicy: ResourceDef = {
  type: 'aws_iam_account_password_policy',
  label: { pt: 'Política de senhas da conta', en: 'Account password policy' },
  short: 'Password policy',
  description: { pt: 'Regras de senha dos usuários IAM da conta.', en: 'Password rules for the account’s IAM users.' },
  icon: 'key', color: '#6b0a10', lane: 'aws-identity', group: iam, prefix: 'password_policy', docs: 'iam_account_password_policy',
  autoName: () => null, uniqueKey: () => 'password-policy',
  fields: [
    { attr: 'minimum_password_length', kind: 'number', label: { pt: 'Tamanho mínimo', en: 'Minimum length' }, default: 14, min: 6, max: 128, integer: true },
    { attr: 'require_uppercase_characters', kind: 'bool', label: { pt: 'Maiúsculas', en: 'Uppercase' }, default: true },
    { attr: 'require_lowercase_characters', kind: 'bool', label: { pt: 'Minúsculas', en: 'Lowercase' }, default: true },
    { attr: 'require_numbers', kind: 'bool', label: { pt: 'Números', en: 'Numbers' }, default: true },
    { attr: 'require_symbols', kind: 'bool', label: { pt: 'Símbolos', en: 'Symbols' }, default: true },
    { attr: 'password_reuse_prevention', kind: 'number', label: { pt: 'Senhas anteriores bloqueadas', en: 'Previous passwords blocked' }, default: 24, min: 1, max: 24, integer: true },
    { attr: 'max_password_age', kind: 'number', label: { pt: 'Validade (dias)', en: 'Expiry (days)' }, min: 1, max: 1095, integer: true, advanced: true },
    { attr: 'allow_users_to_change_password', kind: 'bool', label: { pt: 'Usuário troca a própria senha', en: 'Users change their own password' }, default: true },
    { attr: 'hard_expiry', kind: 'bool', label: { pt: 'Bloquear ao expirar', en: 'Lock on expiry' }, advanced: true },
  ],
  outputs: [],
  summary: (v) => `min ${String(v.minimum_password_length ?? 8)}`,
  validate: (v) => (typeof v.minimum_password_length === 'number' && v.minimum_password_length < 14 ? [{ severity: 'warning', path: 'minimum_password_length', msg: { pt: 'O CIS AWS Benchmark pede pelo menos 14 caracteres.', en: 'The CIS AWS Benchmark asks for at least 14 characters.' } }] : []),
}

export const accountAlias: ResourceDef = {
  type: 'aws_iam_account_alias',
  label: { pt: 'Alias da conta', en: 'Account alias' },
  short: 'Alias',
  description: { pt: 'Nome amigável na URL de login (https://ALIAS.signin.aws.amazon.com).', en: 'Friendly name in the sign-in URL (https://ALIAS.signin.aws.amazon.com).' },
  icon: 'record', color: '#ff9900', lane: 'aws-identity', group: iam, prefix: 'alias', docs: 'iam_account_alias',
  autoName: () => null, uniqueKey: () => 'alias',
  fields: [{ attr: 'account_alias', kind: 'string', label: { pt: 'Alias', en: 'Alias' }, required: true, pattern: { re: '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$', msg: { pt: '3–63 caracteres: minúsculas, números e hífens.', en: '3–63 characters: lowercase letters, digits and hyphens.' } } }],
  outputs: [],
  summary: (v) => String(v.account_alias ?? '—'),
}
