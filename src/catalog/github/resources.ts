import { isRef, type BlockItem, type FieldDef, type Issue, type Pattern, type ResourceDef, type StringField, type Values } from '../types'

type Out = Omit<Issue, 'resource'>[]

const REPO_NAME: Pattern = { re: '^[A-Za-z0-9._-]{1,100}$', msg: { pt: 'Até 100 caracteres: letras, números, ponto, _ e -.', en: 'Up to 100 characters: letters, digits, dot, _ and -.' } }
const BRANCH: Pattern = {
  re: '^(?!/|.*(\\.\\.|//|@\\{|\\\\|\\.lock$|/$|\\.$))[^\\s~^:?*\\[]+$',
  msg: { pt: 'Nome de branch inválido (sem espaços, .., ~, ^, :, ?, *, [ ou barra no fim).', en: 'Invalid branch name (no spaces, .., ~, ^, :, ?, * or [, no trailing slash).' },
}
const ACTIONS_NAME: Pattern = { re: '^(?!GITHUB_)[A-Za-z_][A-Za-z0-9_]*$', msg: { pt: 'Letras, números e _, sem começar com número nem com GITHUB_.', en: 'Letters, digits and _, not starting with a digit or GITHUB_.' } }
const slug = (base: string, max = 100) => base.replace(/[^A-Za-z0-9._-]/g, '-').replace(/-+/g, '-').slice(0, max).replace(/-+$/, '')

/** `repository` of most GitHub resources: a repository of this module or an existing name. */
const repoField = (attr = 'repository', output = 'name'): StringField => ({
  attr,
  kind: 'string',
  label: { pt: 'Repositório', en: 'Repository' },
  help: { pt: 'Repositório deste módulo ou nome de um existente (do dono configurado no provider).', en: 'A repository of this module or the name of an existing one (of the provider owner).' },
  required: true,
  ref: { targets: ['github_repository'], output },
  autoLink: true,
  pattern: output === 'name' ? REPO_NAME : undefined,
})

/** A branch: one created by this module (`github_branch`) or a literal name. */
const branchField = (attr: string, label: StringField['label'], o: Partial<StringField> = {}): StringField => ({
  attr,
  kind: 'string',
  label,
  placeholder: 'main',
  ref: { targets: ['github_branch'], output: 'branch' },
  pattern: BRANCH,
  suggestions: ['main', 'develop', 'release'],
  ...o,
})

/** Name of a branch value: a literal, or the `branch` of the referenced github_branch. */
function branchName(v: Values[string], resources: { id: string; values: Values }[]): string | undefined {
  if (typeof v === 'string') return v
  if (isRef(v)) { const b = resources.find((r) => r.id === v.$ref); return typeof b?.values.branch === 'string' ? b.values.branch : undefined }
  return undefined
}
/** Repository (ref id or literal) of a github_branch. */
const repoOf = (v: Values[string]) => (isRef(v) ? `#${v.$ref}` : typeof v === 'string' ? v : '')

const sameRepo = (path: string, mine: Values[string], b: { name: string; values: Values } | undefined): Out =>
  b && repoOf(b.values.repository) !== repoOf(mine)
    ? [{ severity: 'error', path, msg: { pt: `A branch ${b.name} é de outro repositório.`, en: `Branch ${b.name} belongs to another repository.` } }]
    : []

// ------------------------------------------------------------------ repository and branches

export const repository: ResourceDef = {
  type: 'github_repository',
  label: { pt: 'Repositório do GitHub', en: 'GitHub repository' },
  short: 'Repository',
  description: { pt: 'Repositório com visibilidade, opções de merge e segurança. auto_init cria a branch padrão com um commit inicial.', en: 'Repository with visibility, merge options and security. auto_init creates the default branch with an initial commit.' },
  icon: 'repo',
  color: '#24292f',
  lane: 'gh-repo',
  group: 'gh-repo',
  prefix: 'repo',
  docs: 'repository',
  autoName: (base) => slug(base),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: REPO_NAME },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'visibility', kind: 'enum', label: { pt: 'Visibilidade', en: 'Visibility' }, help: { pt: 'internal só existe em organizações do GitHub Enterprise.', en: 'internal exists only in GitHub Enterprise organizations.' }, options: ['private', 'public', 'internal'], default: 'private' },
    { attr: 'auto_init', kind: 'bool', label: { pt: 'Criar commit inicial', en: 'Create initial commit' }, help: { pt: 'Necessário para criar branches, arquivos e pull requests no mesmo apply.', en: 'Needed to create branches, files and pull requests in the same apply.' }, default: true },
    { attr: 'topics', kind: 'list', label: { pt: 'Tópicos', en: 'Topics' }, itemPattern: { re: '^[a-z0-9][a-z0-9-]{0,49}$', msg: { pt: 'Minúsculas, números e hífens (até 50).', en: 'Lowercase letters, digits and hyphens (up to 50).' } } },
    { attr: 'homepage_url', kind: 'string', label: { pt: 'Site', en: 'Homepage' }, advanced: true, pattern: { re: '^https?://\\S+$', msg: { pt: 'URL http(s)://.', en: 'An http(s):// URL.' } } },
    { attr: 'gitignore_template', kind: 'string', label: { pt: 'Modelo de .gitignore', en: '.gitignore template' }, suggestions: ['Node', 'Python', 'Go', 'Java', 'Terraform'], advanced: true },
    { attr: 'license_template', kind: 'string', label: { pt: 'Licença', en: 'License' }, suggestions: ['mit', 'apache-2.0', 'gpl-3.0', 'bsd-3-clause'], advanced: true },
    { attr: 'has_issues', kind: 'bool', label: { pt: 'Issues', en: 'Issues' }, default: true, advanced: true },
    { attr: 'has_wiki', kind: 'bool', label: { pt: 'Wiki', en: 'Wiki' }, advanced: true },
    { attr: 'has_projects', kind: 'bool', label: { pt: 'Projects', en: 'Projects' }, advanced: true },
    { attr: 'has_discussions', kind: 'bool', label: { pt: 'Discussions', en: 'Discussions' }, advanced: true },
    { attr: 'allow_merge_commit', kind: 'bool', label: { pt: 'Permitir merge commit', en: 'Allow merge commits' }, default: false, advanced: true },
    { attr: 'allow_squash_merge', kind: 'bool', label: { pt: 'Permitir squash', en: 'Allow squash merging' }, default: true, advanced: true },
    { attr: 'allow_rebase_merge', kind: 'bool', label: { pt: 'Permitir rebase', en: 'Allow rebase merging' }, default: false, advanced: true },
    { attr: 'allow_auto_merge', kind: 'bool', label: { pt: 'Permitir auto-merge', en: 'Allow auto-merge' }, advanced: true },
    { attr: 'allow_update_branch', kind: 'bool', label: { pt: 'Sugerir atualizar a branch do PR', en: 'Suggest updating PR branches' }, advanced: true },
    { attr: 'delete_branch_on_merge', kind: 'bool', label: { pt: 'Apagar a branch após o merge', en: 'Delete branch on merge' }, default: true, advanced: true },
    { attr: 'squash_merge_commit_title', kind: 'enum', label: { pt: 'Título do squash', en: 'Squash commit title' }, options: ['PR_TITLE', 'COMMIT_OR_PR_TITLE'], advanced: true },
    { attr: 'squash_merge_commit_message', kind: 'enum', label: { pt: 'Mensagem do squash', en: 'Squash commit message' }, options: ['PR_BODY', 'COMMIT_MESSAGES', 'BLANK'], advanced: true },
    { attr: 'web_commit_signoff_required', kind: 'bool', label: { pt: 'Exigir sign-off em commits pela web', en: 'Require sign-off on web commits' }, advanced: true },
    { attr: 'archive_on_destroy', kind: 'bool', label: { pt: 'Arquivar em vez de apagar no destroy', en: 'Archive instead of delete on destroy' }, default: true, advanced: true },
    { attr: 'is_template', kind: 'bool', label: { pt: 'Repositório modelo', en: 'Template repository' }, advanced: true },
    {
      attr: 'security_and_analysis',
      kind: 'block',
      label: { pt: 'Segurança e análise', en: 'Security and analysis' },
      help: { pt: 'Em repositórios privados exige GitHub Advanced Security.', en: 'Private repositories require GitHub Advanced Security.' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'secret_scanning', kind: 'block', label: { pt: 'Secret scanning', en: 'Secret scanning' }, max: 1, fields: [{ attr: 'status', kind: 'enum', label: { pt: 'Status', en: 'Status' }, options: ['enabled', 'disabled'], default: 'enabled', required: true }] },
        { attr: 'secret_scanning_push_protection', kind: 'block', label: { pt: 'Proteção de push', en: 'Push protection' }, max: 1, fields: [{ attr: 'status', kind: 'enum', label: { pt: 'Status', en: 'Status' }, options: ['enabled', 'disabled'], default: 'enabled', required: true }] },
      ],
    },
  ],
  outputs: [
    { name: 'full_name', expr: 'full_name', description: { pt: 'dono/repositório', en: 'owner/repository' } },
    { name: 'html_url', expr: 'html_url', description: { pt: 'URL do repositório', en: 'Repository URL' } },
  ],
  summary: (v) => `${v.visibility ?? 'private'}${v.auto_init === true ? ' · init' : ''}`,
  validate: (v, ctx) => {
    const out: Out = []
    const needsInit = ctx.resources.some((r) => ['github_branch', 'github_repository_file', 'github_repository_pull_request', 'github_branch_default'].includes(r.type) && isRef(r.values.repository ?? r.values.base_repository) && ((r.values.repository ?? r.values.base_repository) as { $ref: string }).$ref === ctx.self.id)
    if (needsInit && v.auto_init !== true) out.push({ severity: 'error', path: 'auto_init', msg: { pt: 'Branches, arquivos e PRs deste módulo precisam de um commit inicial: ligue "criar commit inicial".', en: 'Branches, files and PRs of this module need an initial commit: turn on "create initial commit".' } })
    if (v.visibility === 'public' && !(v.security_and_analysis as BlockItem[] | undefined)?.length) out.push({ severity: 'warning', path: 'security_and_analysis', msg: { pt: 'Repositório público: ative secret scanning e proteção de push.', en: 'Public repository: turn on secret scanning and push protection.' } })
    if (v.allow_merge_commit === false && v.allow_squash_merge === false && v.allow_rebase_merge === false) out.push({ severity: 'error', path: 'allow_squash_merge', msg: { pt: 'Permita ao menos um tipo de merge.', en: 'Allow at least one merge method.' } })
    return out
  },
}

export const branch: ResourceDef = {
  type: 'github_branch',
  label: { pt: 'Branch', en: 'Branch' },
  short: 'Branch',
  description: { pt: 'Cria uma branch a partir de outra (ou de um commit).', en: 'Creates a branch from another one (or from a commit).' },
  icon: 'branch',
  color: '#1f883d',
  lane: 'gh-branch',
  group: 'gh-repo',
  prefix: 'branch',
  docs: 'branch',
  autoName: () => null,
  uniqueKey: (v) => `${repoOf(v.repository)}|${String(v.branch ?? '')}`,
  nameAttrs: ['branch'],
  fields: [
    repoField(),
    { attr: 'branch', kind: 'string', label: { pt: 'Nome da branch', en: 'Branch name' }, required: true, default: 'develop', placeholder: 'develop', pattern: BRANCH },
    branchField('source_branch', { pt: 'Criar a partir de', en: 'Create from' }, { help: { pt: 'Vazio = main.', en: 'Empty = main.' } }),
    { attr: 'source_sha', kind: 'string', label: { pt: 'A partir do commit', en: 'From commit' }, pattern: { re: '^[0-9a-f]{40}$', msg: { pt: 'SHA completo de 40 caracteres.', en: 'Full 40-character SHA.' } }, advanced: true },
  ],
  outputs: [],
  summary: (v) => (typeof v.branch === 'string' ? v.branch : '—'),
  validate: (v, ctx) => {
    const out: Out = []
    const src = branchName(v.source_branch, ctx.resources) ?? 'main'
    if (src === v.branch) out.push({ severity: 'error', path: 'source_branch', msg: { pt: 'A branch não pode ser criada a partir dela mesma.', en: 'A branch cannot be created from itself.' } })
    if (isRef(v.source_branch)) out.push(...sameRepo('source_branch', v.repository, ctx.resources.find((r) => r.id === (v.source_branch as { $ref: string }).$ref)))
    return out
  },
}

export const branchDefault: ResourceDef = {
  type: 'github_branch_default',
  label: { pt: 'Branch padrão', en: 'Default branch' },
  short: 'Default branch',
  description: { pt: 'Define a branch padrão do repositório (base de novos PRs).', en: 'Sets the repository default branch (base of new PRs).' },
  icon: 'branch',
  color: '#116329',
  lane: 'gh-branch',
  group: 'gh-repo',
  prefix: 'default_branch',
  docs: 'branch_default',
  autoName: () => null,
  uniqueKey: (v) => repoOf(v.repository),
  fields: [
    repoField(),
    branchField('branch', { pt: 'Branch', en: 'Branch' }, { required: true, default: 'main', autoLink: false }),
    { attr: 'rename', kind: 'bool', label: { pt: 'Renomear a branch atual em vez de trocar', en: 'Rename the current branch instead of switching' }, advanced: true },
  ],
  outputs: [],
  summary: (v) => (typeof v.branch === 'string' ? v.branch : isRef(v.branch) ? 'branch' : '—'),
  validate: (v, ctx) => (isRef(v.branch) ? sameRepo('branch', v.repository, ctx.resources.find((r) => r.id === (v.branch as { $ref: string }).$ref)) : []),
}

// ------------------------------------------------------------------ rules

export const branchProtection: ResourceDef = {
  type: 'github_branch_protection',
  label: { pt: 'Proteção de branch', en: 'Branch protection' },
  short: 'Protection',
  description: { pt: 'Exige pull request, revisões e checks verdes antes do merge numa branch (ex.: main).', en: 'Requires a pull request, reviews and green checks before merging into a branch (e.g. main).' },
  icon: 'rules',
  color: '#cf222e',
  lane: 'gh-rules',
  group: 'gh-flow',
  prefix: 'protect',
  docs: 'branch_protection',
  autoName: () => null,
  uniqueKey: (v) => `${repoOf(v.repository_id)}|${String(v.pattern ?? '')}`,
  fields: [
    { ...repoField('repository_id', 'node_id'), help: { pt: 'Repositório deste módulo ou o node ID / nome de um existente.', en: 'A repository of this module or the node ID / name of an existing one.' } },
    { attr: 'pattern', kind: 'string', label: { pt: 'Branches (padrão)', en: 'Branches (pattern)' }, help: { pt: 'Nome ou glob, ex.: main ou release/*.', en: 'Name or glob, e.g. main or release/*.' }, required: true, default: 'main', suggestions: ['main', 'release/*'] },
    {
      attr: 'required_pull_request_reviews',
      kind: 'block',
      label: { pt: 'Exigir pull request', en: 'Require a pull request' },
      max: 1,
      fields: [
        { attr: 'required_approving_review_count', kind: 'number', label: { pt: 'Aprovações necessárias', en: 'Required approvals' }, default: 1, min: 0, max: 6, integer: true },
        { attr: 'dismiss_stale_reviews', kind: 'bool', label: { pt: 'Descartar aprovações após novo push', en: 'Dismiss approvals on new pushes' }, default: true },
        { attr: 'require_code_owner_reviews', kind: 'bool', label: { pt: 'Exigir revisão dos CODEOWNERS', en: 'Require CODEOWNERS review' } },
        { attr: 'require_last_push_approval', kind: 'bool', label: { pt: 'O último push precisa ser aprovado por outra pessoa', en: 'Last push must be approved by someone else' } },
      ],
    },
    {
      attr: 'required_status_checks',
      kind: 'block',
      label: { pt: 'Exigir checks', en: 'Require status checks' },
      max: 1,
      fields: [
        { attr: 'strict', kind: 'bool', label: { pt: 'Branch precisa estar atualizada', en: 'Branch must be up to date' }, default: true },
        { attr: 'contexts', kind: 'list', label: { pt: 'Checks (nome do job)', en: 'Checks (job name)' }, placeholder: 'test' },
      ],
    },
    { attr: 'enforce_admins', kind: 'bool', label: { pt: 'Vale também para administradores', en: 'Also applies to administrators' }, default: true },
    { attr: 'required_linear_history', kind: 'bool', label: { pt: 'Histórico linear', en: 'Linear history' } },
    { attr: 'require_conversation_resolution', kind: 'bool', label: { pt: 'Resolver conversas antes do merge', en: 'Resolve conversations before merging' }, default: true },
    { attr: 'require_signed_commits', kind: 'bool', label: { pt: 'Commits assinados', en: 'Signed commits' }, advanced: true },
    { attr: 'allows_force_pushes', kind: 'bool', label: { pt: 'Permitir force push', en: 'Allow force pushes' }, default: false, advanced: true },
    { attr: 'allows_deletions', kind: 'bool', label: { pt: 'Permitir apagar a branch', en: 'Allow deletion' }, default: false, advanced: true },
    { attr: 'lock_branch', kind: 'bool', label: { pt: 'Somente leitura', en: 'Read-only' }, advanced: true },
  ],
  outputs: [],
  summary: (v) => {
    const pr = (v.required_pull_request_reviews as BlockItem[] | undefined)?.[0]
    return `${typeof v.pattern === 'string' ? v.pattern : '—'}${pr ? ` · ${pr.required_approving_review_count ?? 1} approval(s)` : ''}`
  },
  validate: (v, ctx) => {
    const out: Out = []
    if (!(v.required_pull_request_reviews as BlockItem[] | undefined)?.length) out.push({ severity: 'warning', path: 'required_pull_request_reviews', msg: { pt: 'Sem exigir pull request, qualquer push vai direto para a branch.', en: 'Without requiring a pull request, any push lands directly on the branch.' } })
    if (v.allows_force_pushes === true) out.push({ severity: 'warning', path: 'allows_force_pushes', msg: { pt: 'Force push pode reescrever o histórico da branch protegida.', en: 'Force pushes can rewrite the protected branch history.' } })
    const other = ctx.resources.find((r) => r.type === 'github_repository_ruleset' && r.id !== ctx.self.id && repoOf(r.values.repository) === repoOf(v.repository_id))
    if (other) out.push({ severity: 'warning', path: 'pattern', msg: { pt: `O ruleset ${other.name} também regula este repositório; as regras se somam.`, en: `Ruleset ${other.name} also governs this repository; the rules add up.` } })
    return out
  },
}

const PATTERN_OPS = ['starts_with', 'ends_with', 'contains', 'regex']
const patternRule = (attr: string, label: StringField['label']): FieldDef => ({
  attr,
  kind: 'block',
  label,
  max: 1,
  advanced: true,
  fields: [
    { attr: 'operator', kind: 'enum', label: { pt: 'Operador', en: 'Operator' }, options: PATTERN_OPS, required: true, default: 'starts_with' },
    { attr: 'pattern', kind: 'string', label: { pt: 'Padrão', en: 'Pattern' }, required: true },
    { attr: 'negate', kind: 'bool', label: { pt: 'Negar', en: 'Negate' } },
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' } },
  ],
})

export const ruleset: ResourceDef = {
  type: 'github_repository_ruleset',
  label: { pt: 'Ruleset do repositório', en: 'Repository ruleset' },
  short: 'Ruleset',
  description: { pt: 'Regras modernas para branches ou tags: PR obrigatório, checks, deploy antes do merge, padrão de nomes, bloqueio de force push.', en: 'Modern rules for branches or tags: required PRs, checks, deployments before merging, naming patterns, no force pushes.' },
  icon: 'rules',
  color: '#a40e26',
  lane: 'gh-rules',
  group: 'gh-flow',
  prefix: 'ruleset',
  docs: 'repository_ruleset',
  autoName: (base) => slug(base),
  uniqueKey: (v) => `${repoOf(v.repository)}|${String(v.name ?? '')}`,
  fields: [
    repoField(),
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
    { attr: 'target', kind: 'enum', label: { pt: 'Alvo', en: 'Target' }, options: ['branch', 'tag', 'push'], default: 'branch', required: true },
    { attr: 'enforcement', kind: 'enum', label: { pt: 'Aplicação', en: 'Enforcement' }, help: { pt: 'evaluate só registra (exige GitHub Enterprise).', en: 'evaluate only reports (requires GitHub Enterprise).' }, options: ['active', 'evaluate', 'disabled'], default: 'active', required: true },
    {
      attr: 'conditions',
      kind: 'block',
      label: { pt: 'Onde vale', en: 'Applies to' },
      min: 1,
      max: 1,
      fields: [
        {
          attr: 'ref_name',
          kind: 'block',
          label: { pt: 'Refs', en: 'Refs' },
          min: 1,
          max: 1,
          fields: [
            { attr: 'include', kind: 'list', label: { pt: 'Incluir', en: 'Include' }, help: { pt: '~DEFAULT_BRANCH, ~ALL ou refs/heads/main, refs/heads/release/*.', en: '~DEFAULT_BRANCH, ~ALL or refs/heads/main, refs/heads/release/*.' }, default: ['~DEFAULT_BRANCH'], suggestions: ['~DEFAULT_BRANCH', '~ALL', 'refs/heads/main', 'refs/heads/release/*', 'refs/tags/v*'], required: true, keepEmpty: true, itemPattern: { re: '^(~DEFAULT_BRANCH|~ALL|refs/(heads|tags)/\\S+)$', msg: { pt: 'Use ~DEFAULT_BRANCH, ~ALL ou refs/heads/…', en: 'Use ~DEFAULT_BRANCH, ~ALL or refs/heads/…' } } },
            { attr: 'exclude', kind: 'list', label: { pt: 'Excluir', en: 'Exclude' }, default: [], required: true, keepEmpty: true, itemPattern: { re: '^refs/(heads|tags)/\\S+$', msg: { pt: 'Use refs/heads/… ou refs/tags/…', en: 'Use refs/heads/… or refs/tags/…' } } },
          ],
        },
      ],
    },
    {
      attr: 'rules',
      kind: 'block',
      label: { pt: 'Regras', en: 'Rules' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'deletion', kind: 'bool', label: { pt: 'Bloquear exclusão', en: 'Block deletion' }, default: true },
        { attr: 'non_fast_forward', kind: 'bool', label: { pt: 'Bloquear force push', en: 'Block force pushes' }, default: true },
        { attr: 'required_linear_history', kind: 'bool', label: { pt: 'Histórico linear', en: 'Linear history' } },
        { attr: 'required_signatures', kind: 'bool', label: { pt: 'Commits assinados', en: 'Signed commits' } },
        { attr: 'creation', kind: 'bool', label: { pt: 'Bloquear criação', en: 'Block creation' }, advanced: true },
        { attr: 'update', kind: 'bool', label: { pt: 'Bloquear push direto', en: 'Block direct pushes' }, advanced: true },
        {
          attr: 'pull_request',
          kind: 'block',
          label: { pt: 'Exigir pull request', en: 'Require a pull request' },
          max: 1,
          fields: [
            { attr: 'required_approving_review_count', kind: 'number', label: { pt: 'Aprovações necessárias', en: 'Required approvals' }, default: 1, min: 0, max: 10, integer: true },
            { attr: 'dismiss_stale_reviews_on_push', kind: 'bool', label: { pt: 'Descartar aprovações após novo push', en: 'Dismiss approvals on new pushes' }, default: true },
            { attr: 'require_code_owner_review', kind: 'bool', label: { pt: 'Exigir revisão dos CODEOWNERS', en: 'Require CODEOWNERS review' } },
            { attr: 'require_last_push_approval', kind: 'bool', label: { pt: 'O último push precisa ser aprovado por outra pessoa', en: 'Last push must be approved by someone else' } },
            { attr: 'required_review_thread_resolution', kind: 'bool', label: { pt: 'Resolver conversas', en: 'Resolve conversations' }, default: true },
            { attr: 'allowed_merge_methods', kind: 'list', label: { pt: 'Métodos de merge', en: 'Merge methods' }, suggestions: ['squash', 'merge', 'rebase'], itemPattern: { re: '^(squash|merge|rebase)$', msg: { pt: 'squash, merge ou rebase.', en: 'squash, merge or rebase.' } } },
          ],
        },
        {
          attr: 'required_status_checks',
          kind: 'block',
          label: { pt: 'Exigir checks', en: 'Require status checks' },
          max: 1,
          fields: [
            { attr: 'required_check', kind: 'block', label: { pt: 'Check', en: 'Check' }, min: 1, fields: [{ attr: 'context', kind: 'string', label: { pt: 'Nome do job', en: 'Job name' }, required: true, placeholder: 'test' }] },
            { attr: 'strict_required_status_checks_policy', kind: 'bool', label: { pt: 'Branch precisa estar atualizada', en: 'Branch must be up to date' }, default: true },
          ],
        },
        {
          attr: 'required_deployments',
          kind: 'block',
          label: { pt: 'Exigir deploy antes do merge', en: 'Require deployments before merging' },
          max: 1,
          advanced: true,
          fields: [
            { attr: 'required_deployment_environments', kind: 'refs', label: { pt: 'Environments', en: 'Environments' }, required: true, targets: ['github_repository_environment'], output: 'environment', literal: { re: '^[^\\s/][^/]{0,254}$', msg: { pt: 'Nome do environment.', en: 'Environment name.' } }, placeholder: 'staging' },
          ],
        },
        patternRule('branch_name_pattern', { pt: 'Padrão de nome da branch', en: 'Branch name pattern' }),
        patternRule('commit_message_pattern', { pt: 'Padrão da mensagem de commit', en: 'Commit message pattern' }),
      ],
    },
  ],
  outputs: [],
  summary: (v) => {
    const inc = ((v.conditions as BlockItem[] | undefined)?.[0]?.ref_name as BlockItem[] | undefined)?.[0]?.include as string[] | undefined
    return `${v.target ?? 'branch'} · ${(inc ?? []).join(', ') || '—'}`
  },
  validate: (v) => {
    const out: Out = []
    const rules = (v.rules as BlockItem[] | undefined)?.[0]
    const inc = ((v.conditions as BlockItem[] | undefined)?.[0]?.ref_name as BlockItem[] | undefined)?.[0]?.include as string[] | undefined
    if (!inc?.length) out.push({ severity: 'error', path: 'conditions.0.ref_name.0.include', msg: { pt: 'Inclua ao menos uma ref, ex.: ~DEFAULT_BRANCH.', en: 'Include at least one ref, e.g. ~DEFAULT_BRANCH.' } })
    if (v.target === 'tag' && rules && (rules.pull_request as BlockItem[] | undefined)?.length) out.push({ severity: 'error', path: 'rules.0.pull_request', msg: { pt: 'Pull request não se aplica a tags.', en: 'Pull requests do not apply to tags.' } })
    if (v.target === 'branch' && (inc ?? []).some((x) => x.startsWith('refs/tags/'))) out.push({ severity: 'error', path: 'conditions.0.ref_name.0.include', msg: { pt: 'Ruleset de branch incluindo tags.', en: 'Branch ruleset including tags.' } })
    return out
  },
}

// ------------------------------------------------------------------ pull requests and files

export const pullRequest: ResourceDef = {
  type: 'github_repository_pull_request',
  label: { pt: 'Pull request', en: 'Pull request' },
  short: 'PR',
  description: { pt: 'Abre um pull request de uma branch para outra (ex.: develop → main). O merge continua sendo feito no GitHub, passando pelas regras.', en: 'Opens a pull request from one branch into another (e.g. develop → main). Merging still happens on GitHub, through the rules.' },
  icon: 'pull',
  color: '#8250df',
  lane: 'gh-change',
  group: 'gh-flow',
  prefix: 'pr',
  docs: 'repository_pull_request',
  autoName: () => null,
  uniqueKey: (v) => `${repoOf(v.base_repository)}|${JSON.stringify(v.head_ref ?? '')}|${JSON.stringify(v.base_ref ?? '')}`,
  fields: [
    repoField('base_repository'),
    branchField('head_ref', { pt: 'Branch de origem (head)', en: 'Source branch (head)' }, { required: true, autoLink: true }),
    branchField('base_ref', { pt: 'Branch de destino (base)', en: 'Target branch (base)' }, { required: true, default: 'main' }),
    { attr: 'title', kind: 'string', label: { pt: 'Título', en: 'Title' }, required: true, default: 'Release' },
    { attr: 'body', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, multiline: true },
    { attr: 'maintainer_can_modify', kind: 'bool', label: { pt: 'Mantenedores podem editar', en: 'Maintainers can modify' }, advanced: true },
  ],
  outputs: [{ name: 'number', expr: 'number', description: { pt: 'Número do pull request', en: 'Pull request number' } }],
  // GitHub rejects a PR whose head has no new commits: wait for the files committed to the head branch.
  dependsOn: (v, resources) => resources
    .filter((r) => r.type === 'github_repository_file' && repoOf(r.values.repository) === repoOf(v.base_repository) && r.values.branch !== undefined && JSON.stringify(r.values.branch) === JSON.stringify(v.head_ref))
    .map((r) => r.id),
  summary: (v) => {
    const name = (x: Values[string]) => (typeof x === 'string' ? x : isRef(x) ? 'branch' : '?')
    return `${name(v.head_ref)} → ${name(v.base_ref)}`
  },
  validate: (v, ctx) => {
    const out: Out = []
    const head = branchName(v.head_ref, ctx.resources)
    const base = branchName(v.base_ref, ctx.resources)
    if (head && head === base) out.push({ severity: 'error', path: 'head_ref', msg: { pt: 'Origem e destino são a mesma branch.', en: 'Source and target are the same branch.' } })
    for (const k of ['head_ref', 'base_ref'] as const) if (isRef(v[k])) out.push(...sameRepo(k, v.base_repository, ctx.resources.find((r) => r.id === (v[k] as { $ref: string }).$ref)))
    if (typeof v.head_ref === 'string' && !ctx.resources.some((r) => r.type === 'github_branch')) out.push({ severity: 'warning', path: 'head_ref', msg: { pt: 'A branch de origem precisa existir e ter commits a mais que o destino, senão o GitHub recusa o PR.', en: 'The source branch must exist and be ahead of the target, otherwise GitHub rejects the PR.' } })
    return out
  },
}

export const repositoryFile: ResourceDef = {
  type: 'github_repository_file',
  label: { pt: 'Arquivo no repositório', en: 'Repository file' },
  short: 'File',
  description: { pt: 'Commita um arquivo numa branch, ex.: o workflow .github/workflows/deploy.yml que autentica no Google Cloud.', en: 'Commits a file to a branch, e.g. the .github/workflows/deploy.yml workflow that authenticates to Google Cloud.' },
  icon: 'workflow',
  color: '#0969da',
  lane: 'gh-change',
  group: 'gh-actions',
  prefix: 'file',
  docs: 'repository_file',
  autoName: () => null,
  uniqueKey: (v) => `${repoOf(v.repository)}|${JSON.stringify(v.branch ?? '')}|${String(v.file ?? '')}`,
  fields: [
    repoField(),
    { attr: 'file', kind: 'string', label: { pt: 'Caminho', en: 'Path' }, required: true, default: '.github/workflows/deploy.yml', suggestions: ['.github/workflows/deploy.yml', '.github/CODEOWNERS', 'README.md'], pattern: { re: '^(?!/)(?!.*\\.\\.)[^\\s]+$', msg: { pt: 'Caminho relativo, sem espaços nem "..".', en: 'Relative path, without spaces or "..".' } } },
    { attr: 'content', kind: 'string', label: { pt: 'Conteúdo', en: 'Content' }, required: true, multiline: true },
    branchField('branch', { pt: 'Branch', en: 'Branch' }, { help: { pt: 'Vazio = branch padrão.', en: 'Empty = default branch.' } }),
    { attr: 'commit_message', kind: 'string', label: { pt: 'Mensagem do commit', en: 'Commit message' } },
    { attr: 'commit_author', kind: 'string', label: { pt: 'Autor do commit', en: 'Commit author' }, advanced: true },
    { attr: 'commit_email', kind: 'string', label: { pt: 'E-mail do autor', en: 'Author email' }, advanced: true },
    { attr: 'overwrite_on_create', kind: 'bool', label: { pt: 'Sobrescrever se já existir', en: 'Overwrite if it exists' }, advanced: true },
  ],
  outputs: [],
  summary: (v) => (typeof v.file === 'string' ? v.file : '—'),
  validate: (v, ctx) => {
    const out: Out = []
    const content = typeof v.content === 'string' ? v.content : ''
    const workflow = typeof v.file === 'string' && /^\.github\/workflows\/[^/]+\.ya?ml$/.test(v.file)
    if (workflow && /google-github-actions\/auth/.test(content) && !/id-token:\s*write/.test(content)) out.push({ severity: 'error', path: 'content', msg: { pt: 'O workflow usa google-github-actions/auth mas não pede "permissions: id-token: write"; sem isso não há token OIDC.', en: 'The workflow uses google-github-actions/auth but does not ask for "permissions: id-token: write"; without it there is no OIDC token.' } })
    if (workflow && /GOOGLE_CREDENTIALS|credentials_json/.test(content)) out.push({ severity: 'warning', path: 'content', msg: { pt: 'Chave JSON de conta de serviço no workflow; prefira Workload Identity Federation.', en: 'Service account JSON key in the workflow; prefer Workload Identity Federation.' } })
    if (isRef(v.branch)) out.push(...sameRepo('branch', v.repository, ctx.resources.find((r) => r.id === (v.branch as { $ref: string }).$ref)))
    if (typeof v.file === 'string' && v.file.startsWith('.github/workflows/') && !workflow) out.push({ severity: 'warning', path: 'file', msg: { pt: 'Workflows ficam direto em .github/workflows/ com extensão .yml ou .yaml.', en: 'Workflows live directly in .github/workflows/ with a .yml or .yaml extension.' } })
    return out
  },
}

// ------------------------------------------------------------------ environments and Actions variables

export const environment: ResourceDef = {
  type: 'github_repository_environment',
  label: { pt: 'Environment (deploy)', en: 'Environment (deployments)' },
  short: 'Environment',
  description: { pt: 'Ambiente de deploy (ex.: production) com espera, branches permitidas e variáveis próprias.', en: 'Deployment environment (e.g. production) with a wait timer, allowed branches and its own variables.' },
  icon: 'environment',
  color: '#bf8700',
  lane: 'gh-env',
  group: 'gh-actions',
  prefix: 'env',
  docs: 'repository_environment',
  autoName: () => null,
  nameAttrs: ['environment'],
  uniqueKey: (v) => `${repoOf(v.repository)}|${String(v.environment ?? '')}`,
  fields: [
    repoField(),
    { attr: 'environment', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, default: 'production', suggestions: ['production', 'staging', 'development'], pattern: { re: '^[^\\s/][^/]{0,254}$', msg: { pt: 'Até 255 caracteres, sem barra.', en: 'Up to 255 characters, no slash.' } } },
    { attr: 'wait_timer', kind: 'number', label: { pt: 'Espera antes do deploy (min)', en: 'Wait before deploying (min)' }, min: 0, max: 43200, integer: true },
    { attr: 'prevent_self_review', kind: 'bool', label: { pt: 'Quem dispara não aprova', en: 'Prevent self-review' }, advanced: true },
    { attr: 'can_admins_bypass', kind: 'bool', label: { pt: 'Admins podem pular as regras', en: 'Admins can bypass' }, default: false, advanced: true },
    {
      attr: 'deployment_branch_policy',
      kind: 'block',
      label: { pt: 'Branches que podem fazer deploy', en: 'Branches allowed to deploy' },
      max: 1,
      fields: [
        { attr: 'protected_branches', kind: 'bool', label: { pt: 'Só branches protegidas', en: 'Protected branches only' }, required: true, default: true },
        { attr: 'custom_branch_policies', kind: 'bool', label: { pt: 'Padrões personalizados', en: 'Custom patterns' }, required: true, default: false },
      ],
    },
  ],
  outputs: [],
  summary: (v) => (typeof v.environment === 'string' ? v.environment : '—'),
  validate: (v) => {
    const out: Out = []
    const p = (v.deployment_branch_policy as BlockItem[] | undefined)?.[0]
    if (p && p.protected_branches === true && p.custom_branch_policies === true) out.push({ severity: 'error', path: 'deployment_branch_policy.0.custom_branch_policies', msg: { pt: 'Escolha só branches protegidas OU padrões personalizados.', en: 'Choose protected branches OR custom patterns, not both.' } })
    if (/^prod/i.test(String(v.environment ?? '')) && !p) out.push({ severity: 'warning', path: 'deployment_branch_policy', msg: { pt: 'Produção sem restrição de branch: qualquer branch pode fazer deploy.', en: 'Production without a branch policy: any branch can deploy.' } })
    return out
  },
}

/** Value of an Actions variable: literal, or an output of a Google Cloud resource of this module. */
const variableValue: StringField = {
  attr: 'value',
  kind: 'string',
  label: { pt: 'Valor', en: 'Value' },
  help: { pt: 'Texto ou um recurso do módulo: provider de Workload Identity (nome completo), conta de serviço (e-mail), projeto (ID), papel da AWS (ARN). Não é segredo: fica visível no repositório.', en: 'Text or a module resource: Workload Identity provider (full name), service account (email), project (ID), AWS role (ARN). Not a secret: visible in the repository.' },
  required: true,
  vars: ['project_id', 'region', 'aws_region'],
  ref: {
    targets: ['google_iam_workload_identity_pool_provider', 'google_service_account', 'google_project', 'google_artifact_registry_repository', 'github_repository', 'aws_iam_role'],
    output: 'name',
    byType: {
      google_iam_workload_identity_pool_provider: { output: 'name' },
      google_service_account: { output: 'email' },
      google_project: { output: 'project_id' },
      google_artifact_registry_repository: { output: 'id' },
      github_repository: { output: 'full_name' },
      aws_iam_role: { output: 'arn' },
    },
  },
}

const VARIABLE_SUGGESTIONS = ['GCP_WORKLOAD_IDENTITY_PROVIDER', 'GCP_SERVICE_ACCOUNT', 'GCP_PROJECT_ID', 'GCP_REGION', 'AWS_ROLE_ARN', 'AWS_REGION']

export const actionsVariable: ResourceDef = {
  type: 'github_actions_variable',
  label: { pt: 'Variável do GitHub Actions', en: 'GitHub Actions variable' },
  short: 'Variable',
  description: { pt: 'Variável do repositório (vars.NOME), ex.: o provider de Workload Identity e a conta de serviço usados no login sem chave.', en: 'Repository variable (vars.NAME), e.g. the Workload Identity provider and service account used for keyless sign-in.' },
  icon: 'variable',
  color: '#57606a',
  lane: 'gh-actions',
  group: 'gh-actions',
  prefix: 'var',
  docs: 'actions_variable',
  autoName: () => null,
  nameAttrs: ['variable_name'],
  uniqueKey: (v) => `${repoOf(v.repository)}|${String(v.variable_name ?? '').toUpperCase()}`,
  fields: [
    repoField(),
    { attr: 'variable_name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, suggestions: VARIABLE_SUGGESTIONS, pattern: ACTIONS_NAME },
    variableValue,
  ],
  outputs: [],
  summary: (v) => (typeof v.variable_name === 'string' ? v.variable_name : '—'),
  validate: (v) => secretLike(v),
}

export const environmentVariable: ResourceDef = {
  type: 'github_actions_environment_variable',
  label: { pt: 'Variável do environment', en: 'Environment variable' },
  short: 'Env variable',
  description: { pt: 'Variável que só existe em jobs do environment (ex.: conta de serviço de produção).', en: 'Variable available only to jobs of the environment (e.g. the production service account).' },
  icon: 'variable',
  color: '#6e7781',
  lane: 'gh-actions',
  group: 'gh-actions',
  prefix: 'env_var',
  docs: 'actions_environment_variable',
  autoName: () => null,
  nameAttrs: ['variable_name'],
  uniqueKey: (v) => `${repoOf(v.repository)}|${JSON.stringify(v.environment ?? '')}|${String(v.variable_name ?? '').toUpperCase()}`,
  fields: [
    repoField(),
    { attr: 'environment', kind: 'string', label: { pt: 'Environment', en: 'Environment' }, required: true, ref: { targets: ['github_repository_environment'], output: 'environment' }, autoLink: true, placeholder: 'production' },
    { attr: 'variable_name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, suggestions: VARIABLE_SUGGESTIONS, pattern: ACTIONS_NAME },
    variableValue,
  ],
  outputs: [],
  summary: (v) => (typeof v.variable_name === 'string' ? v.variable_name : '—'),
  validate: (v, ctx) => {
    const out = secretLike(v)
    const env = isRef(v.environment) ? ctx.resources.find((r) => r.id === (v.environment as { $ref: string }).$ref) : undefined
    if (env && repoOf(env.values.repository) !== repoOf(v.repository)) out.push({ severity: 'error', path: 'environment', msg: { pt: `O environment ${env.name} é de outro repositório.`, en: `Environment ${env.name} belongs to another repository.` } })
    return out
  },
}

function secretLike(v: Values): Out {
  const name = String(v.variable_name ?? '')
  return /(SECRET|PASSWORD|TOKEN|PRIVATE_KEY|CREDENTIALS)/i.test(name) && typeof v.value === 'string'
    ? [{ severity: 'warning', path: 'variable_name', msg: { pt: 'Variáveis ficam visíveis no repositório; para segredos use Workload Identity ou um secret.', en: 'Variables are visible in the repository; for secrets use Workload Identity or a secret.' } }]
    : []
}

// ------------------------------------------------------------------ teams and access

export const team: ResourceDef = {
  type: 'github_team',
  label: { pt: 'Time do GitHub', en: 'GitHub team' },
  short: 'Team',
  description: { pt: 'Time da organização, usado para dar acesso aos repositórios.', en: 'Organization team, used to grant repository access.' },
  icon: 'team',
  color: '#6639ba',
  lane: 'gh-access',
  group: 'gh-access',
  prefix: 'team',
  docs: 'team',
  autoName: (base) => slug(base),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'privacy', kind: 'enum', label: { pt: 'Privacidade', en: 'Privacy' }, options: ['closed', 'secret'], default: 'closed' },
    { attr: 'parent_team_id', kind: 'string', label: { pt: 'Time pai', en: 'Parent team' }, ref: { targets: ['github_team'], output: 'id' }, advanced: true },
    { attr: 'notification_setting', kind: 'enum', label: { pt: 'Notificações', en: 'Notifications' }, options: ['notifications_enabled', 'notifications_disabled'], advanced: true },
  ],
  outputs: [{ name: 'slug', expr: 'slug', description: { pt: 'Slug do time', en: 'Team slug' } }],
  summary: (v) => String(v.privacy ?? 'closed'),
  validate: (v, ctx) => (isRef(v.parent_team_id) && v.parent_team_id.$ref === ctx.self.id ? [{ severity: 'error', path: 'parent_team_id', msg: { pt: 'Um time não pode ser pai dele mesmo.', en: 'A team cannot be its own parent.' } }] : []),
}

const PERMISSIONS = ['pull', 'triage', 'push', 'maintain', 'admin']

export const teamRepository: ResourceDef = {
  type: 'github_team_repository',
  label: { pt: 'Acesso do time ao repositório', en: 'Team repository access' },
  short: 'Team access',
  description: { pt: 'Dá a um time uma permissão no repositório (pull, triage, push, maintain, admin).', en: 'Gives a team a permission on the repository (pull, triage, push, maintain, admin).' },
  icon: 'team',
  color: '#8250df',
  lane: 'gh-access',
  group: 'gh-access',
  prefix: 'team_access',
  docs: 'team_repository',
  autoName: () => null,
  uniqueKey: (v) => `${JSON.stringify(v.team_id ?? '')}|${repoOf(v.repository)}`,
  fields: [
    { attr: 'team_id', kind: 'string', label: { pt: 'Time', en: 'Team' }, help: { pt: 'Time deste módulo ou ID/slug de um existente.', en: 'A team of this module or the ID/slug of an existing one.' }, required: true, ref: { targets: ['github_team'], output: 'id' }, autoLink: true },
    repoField(),
    { attr: 'permission', kind: 'enum', label: { pt: 'Permissão', en: 'Permission' }, options: PERMISSIONS, default: 'push' },
  ],
  outputs: [],
  summary: (v) => String(v.permission ?? 'pull'),
  validate: (v) => (v.permission === 'admin' ? [{ severity: 'warning', path: 'permission', msg: { pt: 'admin permite mudar regras e apagar o repositório.', en: 'admin can change rules and delete the repository.' } }] : []),
}

export const collaborator: ResourceDef = {
  type: 'github_repository_collaborator',
  label: { pt: 'Colaborador externo', en: 'Outside collaborator' },
  short: 'Collaborator',
  description: { pt: 'Convida um usuário do GitHub para o repositório.', en: 'Invites a GitHub user to the repository.' },
  icon: 'identity',
  color: '#953800',
  lane: 'gh-access',
  group: 'gh-access',
  prefix: 'collaborator',
  docs: 'repository_collaborator',
  autoName: () => null,
  uniqueKey: (v) => `${repoOf(v.repository)}|${String(v.username ?? '').toLowerCase()}`,
  fields: [
    repoField(),
    { attr: 'username', kind: 'string', label: { pt: 'Usuário', en: 'Username' }, required: true, pattern: { re: '^[A-Za-z0-9](-?[A-Za-z0-9]){0,38}$', msg: { pt: 'Login do GitHub.', en: 'GitHub login.' } } },
    { attr: 'permission', kind: 'enum', label: { pt: 'Permissão', en: 'Permission' }, options: PERMISSIONS, default: 'push' },
  ],
  outputs: [],
  summary: (v) => `${String(v.username ?? '—')} · ${String(v.permission ?? 'push')}`,
  validate: (v) => (v.permission === 'admin' ? [{ severity: 'warning', path: 'permission', msg: { pt: 'admin permite mudar regras e apagar o repositório.', en: 'admin can change rules and delete the repository.' } }] : []),
}
