import { describe, expect, it } from 'vitest'
import { attr, render } from '../src/core/hcl'
import { generate } from '../src/core/generate'
import { buildGraph } from '../src/core/graph'
import { createResource, parseProject, removeResource, serializeProject, type Project } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'
import { validate } from '../src/core/validate'
import { dataProject } from './fixtures'

const tpl = (id: string) => TEMPLATES.find((t) => t.id === id)!.build()
const file = (p: Project, path: string) => generate(p).find((f) => f.path === path)?.content ?? ''
const byName = (p: Project, name: string) => p.resources.find((r) => r.name === name)!
const paths = (p: Project, id: string, severity: 'error' | 'warning' = 'error') => validate(p).filter((i) => i.resource === id && i.severity === severity).map((i) => i.path)
const block = (main: string, type: string, name: string) => main.slice(main.indexOf(`resource "${type}" "${name}"`), main.indexOf('\n}\n', main.indexOf(`resource "${type}" "${name}"`)) + 2)

describe('HCL alignment', () => {
  it('heredocs stay in the alignment group; multi-line objects end it', () => {
    const out = render([attr('a', '1'), attr('script', '<<-EOT\n    hi\n  EOT'), attr('longer_name', '2'), attr('labels', '{\n    k = "v"\n  }'), attr('b', '3')], 1)
    expect(out).toBe('  a           = 1\n  script      = <<-EOT\n    hi\n  EOT\n  longer_name = 2\n  labels = {\n    k = "v"\n  }\n  b = 3')
  })
})

describe('VPC Service Controls and org policy', () => {
  const p = tpl('org-guardrails')
  const main = file(p, 'main.tf')

  it('composes names from their parent', () => {
    expect(main).toContain('"accessPolicies/${google_access_context_manager_access_policy.policy.name}/servicePerimeters/data_perimeter"')
    expect(main).toContain('"accessPolicies/${google_access_context_manager_access_policy.policy.name}/accessLevels/corp_network"')
    expect(main).toContain('name   = "organizations/${var.org_id}/policies/compute.requireOsLogin"')
    expect(main).toContain('"projects/${google_project.data_project.project_id}/policies/gcp.resourceLocations"')
  })

  it('formats project numbers and access levels in the perimeter', () => {
    const b = block(main, 'google_access_context_manager_service_perimeter', 'data_perimeter')
    expect(b).toContain('resources           = ["projects/${google_project.data_project.number}"]')
    expect(b).toContain('access_levels       = [google_access_context_manager_access_level.corp_network.name]')
  })

  it('mixes literal items with references', () => {
    const { p: d } = dataProject()
    const m = file(d, 'main.tf')
    expect(m).toContain('scopes = ["folders/123456789"]')
    expect(block(m, 'google_access_context_manager_service_perimeter', 'legacy')).toContain('resources           = ["projects/111111111111"]')
    const perim = byName(p, 'data_perimeter')
    const status = (perim.values.status as Record<string, unknown>[])[0]
    status.resources = [...(status.resources as unknown[]), 'projects/222', 'not-a-project']
    expect(paths(p, perim.id)).toContain('status.0.resources')
  })

  it('round-trips mixed lists and drops literals where not allowed', () => {
    const { p: d, ids } = dataProject()
    const raw = JSON.parse(serializeProject(d))
    const psa = raw.resources.find((r: { id: string }) => r.id === ids.psa)
    psa.values.reserved_peering_ranges.push('literal-range')
    const back = parseProject(JSON.stringify(raw)).project
    expect(byName(back, 'psa').values.reserved_peering_ranges).toEqual([{ $ref: ids.psa_range }])
    expect((byName(back, 'legacy').values.status as Record<string, unknown>[])[0].resources).toEqual(['projects/111111111111'])
  })

  it('validates perimeters, levels and policies', () => {
    const q = tpl('org-guardrails')
    const level = byName(q, 'corp_network')
    level.values.basic = [{ conditions: [{ ip_subnetworks: ['10.0.0.0/8'] }] }]
    level.values.name = 'corp-network'
    expect(paths(q, level.id)).toEqual(expect.arrayContaining(['basic.0.conditions.0.ip_subnetworks', 'name']))
    const second = createResource(q, 'google_access_context_manager_service_perimeter')
    second.values = { ...second.values, status: [{ resources: [{ $ref: byName(q, 'data_project').id }], restricted_services: ['storage.googleapis.com'] }] }
    expect(paths({ ...q, resources: [...q.resources, second] }, second.id)).toContain('status.0.resources')
    const pol = byName(q, 'vm_external_ip')
    pol.values.spec = [{ rules: [{ enforce: 'TRUE' }] }]
    expect(paths(q, pol.id)).toContain('spec.0.rules.0.enforce')
    const boolPol = byName(q, 'compute_require_os_login')
    boolPol.values.spec = [{ rules: [{ enforce: 'TRUE', allow_all: 'TRUE' }] }]
    expect(paths(q, boolPol.id)).toContain('spec.0.rules.0')
  })
})

describe('IAM', () => {
  it('links service accounts and custom roles', () => {
    const { p } = dataProject()
    const m = file(p, 'main.tf')
    expect(m).toContain('role    = google_project_iam_custom_role.reader.name')
    expect(m).toContain('member  = google_service_account.etl.member')
    expect(m).toContain('folder = google_folder.apps.name')
  })

  it('validates roles and members', () => {
    const p = tpl('analytics')
    const b = byName(p, 'loader_editor')
    b.values.role = 'roles/editor'
    b.values.condition = [{ title: 't', expression: 'true' }]
    b.values.member = 'allUsers'
    expect(paths(p, b.id)).toEqual(expect.arrayContaining(['condition', 'member']))
    expect(paths(p, b.id, 'warning')).toContain('role')
    const dup = createResource(p, 'google_project_iam_member')
    dup.values = { ...byName(p, 'loader_jobs').values }
    expect(paths({ ...p, resources: [...p.resources, dup] }, dup.id)).toContain('project')
  })
})

describe('databases', () => {
  it('waits for private services access and the AlloyDB primary', () => {
    const p = tpl('private-database')
    const m = file(p, 'main.tf')
    expect(block(m, 'google_sql_database_instance', 'postgres')).toMatch(/depends_on += \[google_service_networking_connection\.psa\]/)
    expect(block(m, 'google_redis_instance', 'cache')).toMatch(/depends_on += \[google_service_networking_connection\.psa\]/)
    const { p: d } = dataProject()
    const dm = file(d, 'main.tf')
    expect(block(dm, 'google_alloydb_instance', 'alloy_reads')).toMatch(/depends_on += \[google_alloydb_instance\.alloy_primary\]/)
    expect(block(dm, 'google_alloydb_instance', 'alloy_primary')).not.toContain('depends_on')
    expect(block(dm, 'google_filestore_instance', 'share')).toMatch(/depends_on += \[google_service_networking_connection\.psa\]/)
  })

  it('keeps database passwords in a sensitive variable', () => {
    const { p } = dataProject()
    expect(file(p, 'main.tf')).toMatch(/password = var\.db_password/)
    expect(file(p, 'variables.tf')).toMatch(/variable "db_password" \{[^}]*sensitive   = true/)
    expect(file(p, 'README.md')).toContain("export TF_VAR_db_password='<secret>'")
  })

  it('writes the BigQuery schema as a heredoc', () => {
    const m = file(tpl('analytics'), 'main.tf')
    expect(m).toMatch(/schema += <<-EOT\n {4}\[/)
    expect(m).toContain('dataset_id               = google_bigquery_dataset.events.dataset_id')
  })

  it('warns when private access has no connection', () => {
    const p = tpl('private-database')
    const noPsa = removeResource(p, byName(p, 'psa').id)
    expect(paths(noPsa, byName(noPsa, 'postgres').id, 'warning')).toContain('settings.0.ip_configuration.0.private_network')
    expect(paths(noPsa, byName(noPsa, 'cache').id, 'warning')).toContain('connect_mode')
    expect(file(noPsa, 'main.tf')).not.toContain('google_service_networking_connection.psa')
  })

  it('validates Cloud SQL', () => {
    const p = tpl('private-database')
    const sql = byName(p, 'postgres')
    const s = (sql.values.settings as Record<string, unknown>[])[0]
    s.tier = 'db-perf-optimized-N-2'
    s.backup_configuration = [{ enabled: false, binary_log_enabled: true }]
    expect(paths(p, sql.id)).toEqual(expect.arrayContaining(['settings.0.edition', 'settings.0.backup_configuration', 'settings.0.backup_configuration.0.binary_log_enabled']))
    const u = byName(p, 'app_user')
    u.values.password = 'x'
    expect(paths(p, u.id)).toContain('password')
  })

  it('validates BigQuery tables', () => {
    const p = tpl('analytics')
    const t = byName(p, 'page_views')
    t.values.clustering = ['missing']
    t.values.time_partitioning = [{ type: 'DAY', field: 'url' }]
    expect(paths(p, t.id)).toEqual(expect.arrayContaining(['clustering', 'time_partitioning.0.field']))
    t.values.schema = '{not json'
    expect(paths(p, t.id)).toContain('schema')
  })

  it('validates Spanner, AlloyDB, Filestore and Redis', () => {
    const { p, ids } = dataProject()
    expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
    const sp = p.resources.find((r) => r.id === ids.spanner)!
    sp.values.processing_units = 250
    sp.values.config = 'nam3'
    expect(paths(p, ids.spanner)).toEqual(expect.arrayContaining(['processing_units', 'edition']))
    const reads = p.resources.find((r) => r.id === ids.alloy_reads)!
    reads.values.instance_type = 'PRIMARY'
    expect(paths(p, ids.alloy_reads)).toEqual(expect.arrayContaining(['read_pool_config', 'instance_type']))
    const fs = p.resources.find((r) => r.id === ids.share)!
    fs.values.tier = 'BASIC_SSD'
    expect(paths(p, ids.share)).toContain('file_shares.0.capacity_gb')
    const q = tpl('private-database')
    const cache = byName(q, 'cache')
    cache.values.tier = 'BASIC'
    cache.values.replica_count = 2
    expect(paths(q, cache.id)).toContain('replica_count')
  })

  it('draws edges to the private services connection and parents', () => {
    const p = tpl('private-database')
    const g = buildGraph(p)
    expect(g.edges.some((e) => e.from === byName(p, 'psa_range').id && e.to === byName(p, 'psa').id)).toBe(true)
    expect(g.edges.some((e) => e.from === byName(p, 'app_sa').id && e.to === byName(p, 'app_sql_client').id)).toBe(true)
  })
})
