import { describe, expect, it } from 'vitest'
import { PROVIDERS } from '../src/catalog'
import { generate, mergedLockFile } from '../src/core/generate'
import { buildGraph } from '../src/core/graph'
import { createResource, emptyProject, parseProject, serializeProject, usedProviders, type Project } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'
import { validate } from '../src/core/validate'
import { githubProject } from './fixtures'

const tpl = () => TEMPLATES.find((t) => t.id === 'github-wif')!.build()
const file = (p: Project, path: string) => generate(p).find((f) => f.path === path)?.content ?? ''
const errorsOf = (p: Project, name: string) => {
  const r = p.resources.find((x) => x.name === name)!
  return validate(p).filter((i) => i.resource === r.id && i.severity === 'error')
}
const set = (p: Project, name: string, values: Record<string, unknown>): Project => ({
  ...p,
  resources: p.resources.map((r) => (r.name === name ? { ...r, values: { ...r.values, ...values } as typeof r.values } : r)),
})

describe('GitHub → Google Cloud template', () => {
  it('has no validation errors', () => {
    expect(validate(tpl()).filter((i) => i.severity === 'error')).toEqual([])
    expect(validate(githubProject().p).filter((i) => i.severity === 'error')).toEqual([])
  })

  it('pins both providers, configures both and merges their lock files', () => {
    const p = tpl()
    expect(usedProviders(p).map((x) => x.id)).toEqual(['google', 'github'])
    const versions = file(p, 'versions.tf')
    expect(versions).toContain(`source  = "integrations/github"\n      version = "${PROVIDERS.github.version}"`)
    expect(versions).toContain(`source  = "hashicorp/google"\n      version = "${PROVIDERS.google.version}"`)
    expect(file(p, 'providers.tf')).toMatch(/provider "github" \{\n  owner = var\.github_owner\n\}/)
    expect(file(p, 'variables.tf')).toContain('variable "github_owner"')
    const lock = file(p, '.terraform.lock.hcl')
    expect(lock.match(/^provider "/gm)).toHaveLength(2)
    expect(lock.indexOf('hashicorp/google')).toBeLessThan(lock.indexOf('integrations/github'))
    expect(mergedLockFile([PROVIDERS.github, PROVIDERS.google])).toBe(lock)
  })

  it('splits resources by provider file', () => {
    const p = tpl()
    expect(file(p, 'github.tf')).toContain('resource "github_repository" "app"')
    expect(file(p, 'github.tf')).not.toContain('resource "google_')
    expect(file(p, 'main.tf')).not.toContain('resource "github_')
  })

  it('restricts the WIF provider to the repository and builds the principalSet', () => {
    const m = file(tpl(), 'main.tf')
    expect(m).toContain('attribute_condition                = "assertion.repository == \\"${github_repository.app.full_name}\\""')
    expect(m).toContain('member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${github_repository.app.full_name}"')
    expect(m).toContain('depends_on                = [google_project_service.iam_api, google_project_service.iamcredentials_api, google_project_service.sts_api]')
  })

  it('feeds Google Cloud outputs into Actions variables and keeps workflow expressions literal', () => {
    const g = file(tpl(), 'github.tf')
    expect(g).toContain('value         = google_iam_workload_identity_pool_provider.github_actions.name')
    expect(g).toContain('value         = google_service_account.deployer.email')
    expect(g).toContain('value         = var.project_id')
    expect(g).toContain('workload_identity_provider: $${{ vars.GCP_WORKLOAD_IDENTITY_PROVIDER }}')
    expect(g).toContain('depends_on      = [github_repository_file.deploy_workflow]')
    expect(file(githubProject().p, 'github.tf')).toContain('body            = "Adds $${login} with %%{ template } markers kept literal."')
  })

  it('draws the flow in the diagram and the README', () => {
    const p = tpl()
    const g = buildGraph(p)
    const id = (n: string) => p.resources.find((r) => r.name === n)!.id
    expect(g.edges.some((e) => e.from === id('app') && e.to === id('github_actions'))).toBe(true)
    expect(g.edges.some((e) => e.from === id('github_actions') && e.to === id('wif_provider'))).toBe(true)
    expect(g.nodes.find((n) => n.id === id('app'))?.lane).toBe('gh-repo')
    const readme = file(p, 'README.md')
    expect(readme).toContain('## GitHub → Google Cloud')
    expect(readme).toContain('```mermaid')
    expect(readme).toContain('A pull request `develop` → `main` is opened')
    expect(readme).toContain("export GITHUB_TOKEN=")
  })
})

describe('GitHub and WIF validation', () => {
  it('requires a sign-in condition for the GitHub issuer', () => {
    const p = set(tpl(), 'github_actions', { attribute_condition: undefined })
    expect(errorsOf(p, 'github_actions').map((i) => i.path)).toContain('attribute_condition')
  })

  it('a repository member needs a pool that maps attribute.repository', () => {
    let p = tpl()
    p = { ...p, resources: p.resources.filter((r) => !r.type.startsWith('google_iam_workload_identity')) }
    p = { ...p, resources: p.resources.filter((r) => r.type !== 'github_actions_variable' || r.name !== 'wif_provider') }
    expect(errorsOf(p, 'deployer_wif').map((i) => i.path)).toContain('member')
    const noMap = set(tpl(), 'github_actions', { attribute_mapping: { 'google.subject': 'assertion.sub' } })
    expect(errorsOf(noMap, 'deployer_wif').map((i) => i.path)).toContain('member')
  })

  it('pull request head and base must differ and belong to the repository', () => {
    let p = set(tpl(), 'release', { base_ref: 'develop' })
    expect(errorsOf(p, 'release').map((i) => i.path)).toContain('head_ref')
    p = tpl()
    p = { ...p, resources: [...p.resources, { ...createResource(p, 'github_repository'), name: 'other', values: { name: 'other', auto_init: true } }] }
    const other = p.resources.find((r) => r.name === 'other')!
    p = set(p, 'release', { base_repository: { $ref: other.id } })
    expect(errorsOf(p, 'release').map((i) => i.path)).toEqual(expect.arrayContaining(['head_ref']))
  })

  it('a workflow using google-github-actions/auth needs id-token: write', () => {
    const p = tpl()
    const content = String(p.resources.find((r) => r.name === 'deploy_workflow')!.values.content).replace('id-token: write', 'id-token: none')
    expect(errorsOf(set(p, 'deploy_workflow', { content }), 'deploy_workflow').map((i) => i.path)).toContain('content')
  })

  it('branches, files and PRs need an initialized repository', () => {
    expect(errorsOf(set(tpl(), 'app', { auto_init: false }), 'app').map((i) => i.path)).toContain('auto_init')
  })

  it('ruleset needs an included ref; Actions variable names cannot start with GITHUB_', () => {
    const r = set(tpl(), 'protect_main', { conditions: [{ ref_name: [{ include: [], exclude: [] }] }] })
    expect(errorsOf(r, 'protect_main').map((i) => i.path)).toContain('conditions.0.ref_name.0.include')
    expect(errorsOf(set(tpl(), 'project', { variable_name: 'GITHUB_TOKEN' }), 'project').map((i) => i.path)).toContain('variable_name')
  })
})

describe('project file with several providers', () => {
  it('round-trips the GitHub template', () => {
    const p = tpl()
    const back = parseProject(serializeProject(p))
    expect(back.notes).toEqual([])
    expect(back.project.resources).toEqual(p.resources)
    expect(JSON.parse(serializeProject(p)).providers).toEqual({ google: PROVIDERS.google.version, github: PROVIDERS.github.version })
  })

  it('opens format 1 files (single provider)', () => {
    const { project, notes } = parseProject(JSON.stringify({ format: 'terraflow.project', formatVersion: 1, name: 'old', provider: { id: 'google', version: PROVIDERS.google.version }, settings: {}, resources: [] }))
    expect(project.name).toBe('old')
    expect(notes).toEqual([])
  })

  it('an empty project still targets Google Cloud', () => {
    expect(usedProviders(emptyProject()).map((p) => p.id)).toEqual(['google'])
    expect(generate(emptyProject()).map((f) => f.path)).toContain('main.tf')
  })
})
