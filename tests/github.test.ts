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

describe('Gemini Platform', () => {
  const ai = (id: string) => TEMPLATES.find((t) => t.id === id)!.build()

  it('templates and fixture have no validation errors', async () => {
    const { aiProject } = await import('./fixtures')
    for (const p of [ai('gemini-mlops'), ai('notebooks'), aiProject().p]) expect(validate(p).filter((i) => i.severity === 'error'), p.name).toEqual([])
  })

  it('wires datasets, features, experiments and logging by reference', () => {
    const m = file(ai('gemini-mlops'), 'main.tf')
    expect(m).toContain('dataset_id = element(split("/", google_vertex_ai_dataset.churn.name), 5)')
    expect(m).toContain('input_uri = "bq://${google_bigquery_table.customers.project}.${google_bigquery_table.customers.dataset_id}.${google_bigquery_table.customers.table_id}"')
    expect(m).toContain('feature_ids      = [google_vertex_ai_feature_group_feature.tenure.name, google_vertex_ai_feature_group_feature.spend.name]')
    expect(m).toContain('tensorboard     = google_vertex_ai_tensorboard.board.id')
    expect(m).toContain('output_uri = "bq://${google_bigquery_dataset.ml.project}.${google_bigquery_dataset.ml.dataset_id}"')
    expect(m).toMatch(/resource "google_vertex_ai_endpoint" "churn_endpoint" \{\n  name += "[1-9]\d{9}"/)
    expect(m).toContain('depends_on = [google_project_service.aiplatform_api]')
  })

  it('checks the rules Vertex AI enforces', () => {
    const p = ai('gemini-mlops')
    expect(errorsOf(set(p, 'churn_model', { input_data_config: [{ dataset_id: { $ref: p.resources.find((r) => r.name === 'churn')!.id }, fraction_split: [{ training_fraction: 0.8, validation_fraction: 0.3, test_fraction: 0.1 }] }] }), 'churn_model').map((i) => i.path)).toContain('input_data_config.0.fraction_split')
    expect(errorsOf(set(p, 'gemma', { model_config: [{ accept_eula: false }] }), 'gemma').map((i) => i.path)).toContain('model_config.0.accept_eula')
    expect(errorsOf(set(p, 'retrain', { pipeline_spec: '{}' }), 'retrain').map((i) => i.path)).toContain('template_uri')
    expect(errorsOf(set(p, 'agent_quality', { cloud_observability: [{ open_telemetry: [{ semconv_version: '1.39.0' }] }] }), 'agent_quality').map((i) => i.path)).toContain('cloud_observability.0.trace_scope')
    const job = p.resources.find((r) => r.name === 'gemma_lora')!
    const spec = { ...(job.values.job_spec as Record<string, unknown>[])[0], service_account: undefined }
    expect(errorsOf(set(p, 'gemma_lora', { job_spec: [spec] }), 'gemma_lora').map((i) => i.path)).toContain('job_spec.0.service_account')
  })
})

describe('GKE', () => {
  const gke = () => TEMPLATES.find((t) => t.id === 'gke')!.build()

  it('template and fixture have no validation issues', async () => {
    const { gkeProject } = await import('./fixtures')
    for (const p of [gke(), gkeProject().p]) expect(validate(p), p.name).toEqual([])
  })

  it('writes the workload pool, node pools by cluster id and waits for the API', () => {
    const m = file(gke(), 'main.tf')
    expect(m).toContain('workload_pool = "${var.project_id}.svc.id.goog"')
    expect(m).toContain('cluster  = google_container_cluster.cluster.id')
    expect(m).toContain('location = google_container_cluster.cluster.location')
    expect(m).toContain('depends_on          = [google_project_service.container_api]')
    expect(m).not.toContain('initial_node_count')
  })

  it('catches mistakes GKE would reject', () => {
    const p = gke()
    expect(errorsOf(set(p, 'cluster', { enable_autopilot: true }), 'cluster').map((i) => i.path)).toContain('enable_autopilot')
    expect(errorsOf(set(p, 'cluster', { enable_autopilot: true }), 'general').map((i) => i.path)).toContain('cluster')
    expect(errorsOf(set(p, 'cluster', { ip_allocation_policy: [{ cluster_secondary_range_name: 'pod-range', services_secondary_range_name: 'services' }] }), 'cluster').map((i) => i.path)).toContain('ip_allocation_policy.0.cluster_secondary_range_name')
    expect(errorsOf(set(p, 'cluster', { master_authorized_networks_config: [{ cidr_blocks: [{ cidr_block: '0.0.0.0/0' }] }] }), 'cluster').map((i) => i.path)).toContain('master_authorized_networks_config.0.cidr_blocks')
    const gpuCfg = (p.resources.find((r) => r.name === 'gpu')!.values.node_config as Record<string, unknown>[])[0]
    expect(errorsOf(set(p, 'gpu', { node_config: [{ ...gpuCfg, machine_type: 'e2-standard-8' }] }), 'gpu').map((i) => i.path)).toContain('node_config.0.machine_type')
    expect(errorsOf(set(p, 'gpu', { autoscaling: [{ total_min_node_count: 3, total_max_node_count: 1 }] }), 'gpu').map((i) => i.path)).toContain('autoscaling.0.total_max_node_count')
  })
})

describe('AWS', () => {
  const aws = (id: string) => TEMPLATES.find((t) => t.id === id)!.build()

  it('templates and fixture have no validation errors', async () => {
    const { awsProject } = await import('./fixtures')
    for (const p of [aws('aws-vpc'), aws('aws-landing-zone'), aws('github-aws'), awsProject().p]) expect(validate(p).filter((i) => i.severity === 'error'), p.name).toEqual([])
  })

  it('pins and configures the aws provider in its own file', () => {
    const p = aws('aws-vpc')
    expect(usedProviders(p).map((x) => x.id)).toEqual(['aws'])
    expect(file(p, 'versions.tf')).toContain(`source  = "hashicorp/aws"\n      version = "${PROVIDERS.aws.version}"`)
    expect(file(p, 'providers.tf')).toContain('provider "aws" {\n  region = var.aws_region\n}')
    expect(file(p, 'variables.tf')).toContain('default     = "us-east-1"')
    expect(file(p, 'aws.tf')).toContain('resource "aws_vpc" "main"')
    expect(generate(p).map((f) => f.path)).not.toContain('main.tf')
  })

  it('builds the GitHub OIDC trust policy limited to the repository', () => {
    const a = file(aws('github-aws'), 'aws.tf')
    expect(a).toContain('\\"Federated\\":\\"${aws_iam_openid_connect_provider.github.arn}\\"')
    expect(a).toContain('\\"token.actions.githubusercontent.com:sub\\":\\"repo:${github_repository.app.full_name}:*\\"')
    expect(file(aws('github-aws'), 'github.tf')).toContain('value         = aws_iam_role.deploy.arn')
    const noOidc = aws('github-aws')
    const q = { ...noOidc, resources: noOidc.resources.filter((r) => r.type !== 'aws_iam_openid_connect_provider') }
    expect(errorsOf(q, 'deploy').map((i) => i.path)).toContain('assume_role_policy')
  })

  it('writes OU and account parents from the organization root', () => {
    const a = file(aws('aws-landing-zone'), 'aws.tf')
    expect(a).toContain('parent_id = aws_organizations_organization.org.roots[0].id')
    expect(a).toContain('target_id = aws_organizations_organizational_unit.workloads.id')
  })

  it('catches network mistakes', () => {
    const p = aws('aws-vpc')
    expect(errorsOf(set(p, 'public_b', { cidr_block: '10.1.0.0/24' }), 'public_b').map((i) => i.path)).toContain('cidr_block')
    expect(errorsOf(set(p, 'private_b', { cidr_block: '10.0.10.0/24' }), 'private_b').map((i) => i.path)).toContain('cidr_block')
    const sub = p.resources.find((r) => r.name === 'private_a')!
    expect(errorsOf(set(p, 'nat', { subnet_id: { $ref: sub.id } }), 'nat').map((i) => i.path)).toContain('subnet_id')
    expect(errorsOf(set(p, 'private_egress', { gateway_id: { $ref: p.resources.find((r) => r.name === 'igw')!.id } }), 'private_egress').map((i) => i.path)).toContain('gateway_id')
    expect(errorsOf(set(p, 's3', { service_name: 'com.amazonaws.us-east-1.ssm' }), 's3').map((i) => i.path)).toContain('vpc_endpoint_type')
    expect(validate(set(p, 'web_https', { from_port: 22, to_port: 22 })).some((i) => i.path === 'cidr_ipv4' && /SSH/.test(i.msg.en))).toBe(true)
  })
})

describe('AWS compute and databases', () => {
  const tpl = (id: string) => TEMPLATES.find((t) => t.id === id)!.build()

  it('templates and fixture have no validation issues', async () => {
    const { awsComputeProject } = await import('./fixtures')
    for (const id of ['aws-web', 'aws-containers', 'aws-eks']) expect(validate(tpl(id)), id).toEqual([])
    expect(validate(awsComputeProject().p).filter((i) => i.severity === 'error')).toEqual([])
  })

  it('base64-encodes launch template user data and lets autoscalers own counts', () => {
    const a = file(tpl('aws-web'), 'aws.tf')
    expect(a).toContain('user_data              = base64encode("#!/bin/bash\\ndnf install -y nginx\\nsystemctl enable --now nginx\\n")')
    expect(a).toContain('ignore_changes = [desired_capacity]')
    expect(a).toMatch(/manage_master_user_password += true/)
    expect(file(tpl('aws-eks'), 'aws.tf')).toContain('ignore_changes = [scaling_config[0].desired_size]')
  })

  it('catches compute mistakes', () => {
    const web = tpl('aws-web')
    const priv = web.resources.filter((r) => r.name.startsWith('private_') && r.type === 'aws_subnet').map((r) => ({ $ref: r.id }))
    expect(errorsOf(set(web, 'alb', { subnets: priv }), 'alb').map((i) => i.path)).toContain('subnets')
    expect(errorsOf(set(web, 'https', { certificate_arn: undefined }), 'https').map((i) => i.path)).toContain('certificate_arn')
    expect(errorsOf(set(web, 'app', { min_size: 5, max_size: 2 }), 'app').map((i) => i.path)).toContain('max_size')
    const c = tpl('aws-containers')
    expect(errorsOf(set(c, 'api_task', { cpu: '256', memory: '4096' }), 'api_task').map((i) => i.path)).toContain('memory')
    expect(errorsOf(set(c, 'api_tg', { target_type: 'instance' }), 'api').map((i) => i.path)).toContain('load_balancer.0.target_group_arn')
    expect(errorsOf(set(c, 'worker', { s3_key: undefined }), 'worker').map((i) => i.path)).toContain('s3_bucket')
  })

  it('catches database mistakes', () => {
    const web = tpl('aws-web')
    expect(errorsOf(set(web, 'db', { final_snapshot_identifier: undefined }), 'db').map((i) => i.path)).toContain('final_snapshot_identifier')
    expect(errorsOf(set(web, 'db', { manage_master_user_password: false }), 'db').map((i) => i.path)).toContain('manage_master_user_password')
    const c = tpl('aws-containers')
    expect(errorsOf(set(c, 'orders', { attribute: [{ name: 'pk', type: 'S' }, { name: 'sk', type: 'S' }] }), 'orders').map((i) => i.path)).toContain('attribute')
    expect(errorsOf(set(c, 'orders', { attribute: [{ name: 'pk', type: 'S' }, { name: 'sk', type: 'S' }, { name: 'status', type: 'S' }, { name: 'extra', type: 'S' }] }), 'orders').map((i) => i.path)).toContain('attribute')
    expect(errorsOf(set(c, 'cache', { num_cache_clusters: 1 }), 'cache').map((i) => i.path)).toContain('num_cache_clusters')
  })
})

describe('AWS trust policy checks', async () => {
  const { trustsService, oidcTrust, hostOf } = await import('../src/catalog/aws/common')
  const doc = (stmt: Record<string, unknown>) => JSON.stringify({ Version: '2012-10-17', Statement: [stmt] })

  it('matches the exact service principal in an Allow statement', () => {
    expect(trustsService(doc({ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }), 'lambda.amazonaws.com')).toBe(true)
    expect(trustsService(doc({ Effect: 'Allow', Principal: { Service: 'evil-lambda.amazonaws.com.example' }, Action: 'sts:AssumeRole' }), 'lambda.amazonaws.com')).toBe(false)
    expect(trustsService(doc({ Effect: 'Deny', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }), 'lambda.amazonaws.com')).toBe(false)
    expect(trustsService(doc({ Effect: 'Allow', Principal: { Service: ['ec2.amazonaws.com', 'eks.amazonaws.com'] }, Action: ['sts:AssumeRole', 'sts:TagSession'] }), 'eks.amazonaws.com')).toBe(true)
    expect(trustsService('not json', 'lambda.amazonaws.com')).toBeNull()
    expect(trustsService({ $ref: 'x' }, 'lambda.amazonaws.com')).toBeNull()
  })

  it('requires a sub condition when trusting the GitHub OIDC provider', () => {
    const fed = { Federated: 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com' }
    expect(oidcTrust(doc({ Effect: 'Allow', Principal: fed, Action: 'sts:AssumeRoleWithWebIdentity' }), 'token.actions.githubusercontent.com')).toEqual({ trusts: true, restricted: false })
    expect(oidcTrust(doc({ Effect: 'Allow', Principal: fed, Action: 'sts:AssumeRoleWithWebIdentity', Condition: { StringLike: { 'token.actions.githubusercontent.com:sub': 'repo:o/r:*' } } }), 'token.actions.githubusercontent.com')).toEqual({ trusts: true, restricted: true })
    expect(oidcTrust(doc({ Effect: 'Allow', Principal: { Federated: 'arn:aws:iam::1:oidc-provider/token.actions.githubusercontent.com.evil.example' }, Action: 'sts:AssumeRoleWithWebIdentity' }), 'token.actions.githubusercontent.com')?.trusts).toBe(false)
    expect(hostOf('https://token.actions.githubusercontent.com')).toBe('token.actions.githubusercontent.com')
    expect(hostOf('https://token.actions.githubusercontent.com.evil.example')).not.toBe('token.actions.githubusercontent.com')
  })
})
