import type { ProviderDef, SchemaBlock } from '../types'
import meta from './provider.json'
import { actionsVariable, branch, branchDefault, branchProtection, collaborator, environment, environmentVariable, pullRequest, repository, repositoryFile, ruleset, team, teamRepository } from './resources'
import schema from './schema.json'
import lockFile from './terraform.lock.hcl?raw'

export const github: ProviderDef = {
  id: 'github',
  name: 'GitHub',
  local: 'github',
  source: meta.source,
  version: meta.version,
  terraformVersion: schema.terraformVersion,
  lockFile,
  schema: schema.resources as Record<string, { block: SchemaBlock }>,
  // Dependency order: generated github.tf follows it.
  resources: [
    team, repository, branch, branchDefault, environment,
    branchProtection, ruleset, repositoryFile, pullRequest,
    actionsVariable, environmentVariable,
    teamRepository, collaborator,
  ],
  groups: [
    { id: 'gh-repo', label: { pt: 'Repositório e branches', en: 'Repository and branches' } },
    { id: 'gh-flow', label: { pt: 'Pull requests e regras', en: 'Pull requests and rules' } },
    { id: 'gh-actions', label: { pt: 'GitHub Actions e deploy', en: 'GitHub Actions and deployments' } },
    { id: 'gh-access', label: { pt: 'Times e acesso', en: 'Teams and access' } },
  ],
  // Above the Google Cloud bands, so the flow reads GitHub → Workload Identity → IAM.
  lanes: [
    { id: 'gh-repo', label: { pt: 'Repositórios', en: 'Repositories' }, col: 0, band: -3 },
    { id: 'gh-branch', label: { pt: 'Branches', en: 'Branches' }, col: 1, band: -3 },
    { id: 'gh-change', label: { pt: 'Pull requests e arquivos', en: 'Pull requests and files' }, col: 2, band: -3 },
    { id: 'gh-rules', label: { pt: 'Proteção e rulesets', en: 'Protection and rulesets' }, col: 3, band: -3 },
    { id: 'gh-access', label: { pt: 'Times e colaboradores', en: 'Teams and collaborators' }, col: 0, band: -2 },
    { id: 'gh-env', label: { pt: 'Environments', en: 'Environments' }, col: 1, band: -2 },
    { id: 'gh-actions', label: { pt: 'Variáveis do Actions', en: 'Actions variables' }, col: 2, band: -2 },
  ],
  providerArgs: [{ attr: 'owner', var: 'github_owner' }],
  mark: 'GH',
  file: 'github.tf',
}
