import { describe, expect, it } from 'vitest'
import { generate } from '../src/core/generate'
import { buildGraph } from '../src/core/graph'
import { createResource, type Project } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'
import { validate } from '../src/core/validate'
import { serverlessProject } from './fixtures'

const tpl = () => TEMPLATES.find((t) => t.id === 'serverless')!.build()
const main = (p: Project) => generate(p).find((f) => f.path === 'main.tf')!.content
const byName = (p: Project, name: string) => p.resources.find((r) => r.name === name)!
const paths = (p: Project, id: string, severity: 'error' | 'warning' = 'error') => validate(p).filter((i) => i.resource === id && i.severity === severity).map((i) => i.path)

describe('Cloud Run and Cloud Functions', () => {
  it('template has no errors and is wired', () => {
    const p = tpl()
    expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
    const m = main(p)
    expect(m).toMatch(/push_endpoint = google_cloud_run_v2_service\.api\.uri/)
    expect(m).toMatch(/service_account_email = google_service_account\.pusher_sa\.email/)
    expect(m).toMatch(/service_account += google_service_account\.api_sa\.email/)
    expect(m).toMatch(/subnetwork = google_compute_subnetwork\.subnet\.id/)
    expect(m).toMatch(/value += google_storage_bucket\.uploads\.name/)
  })

  it('fixture covers volumes, connectors and function invokers', () => {
    const { p } = serverlessProject()
    expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
    const m = main(p)
    expect(m).toContain('instances = [google_sql_database_instance.db.connection_name]')
    expect(m).toMatch(/connector = google_vpc_access_connector\.conn\.id/)
    expect(m).toMatch(/name += google_cloudfunctions2_function\.hello\.service_config\[0\]\.service/)
    expect(m).toMatch(/vpc_connector += google_vpc_access_connector\.conn\.id/)
    expect(paths(p, byName(p, 'hello_public').id, 'warning')).toContain('member')
  })

  it('draws serverless edges', () => {
    const p = tpl()
    const g = buildGraph(p)
    expect(g.edges.some((e) => e.from === byName(p, 'api').id && e.to === byName(p, 'jobs_push').id)).toBe(true)
    expect(g.edges.some((e) => e.from === byName(p, 'uploads').id && e.to === byName(p, 'thumbnail').id)).toBe(true)
  })

  it('push to a private service needs an OIDC token', () => {
    const p = tpl()
    const sub = byName(p, 'jobs_push')
    sub.values.push_config = [{ push_endpoint: { $ref: byName(p, 'api').id } }]
    expect(paths(p, sub.id)).toContain('push_config.0.oidc_token')
  })

  it('validates services, jobs and functions', () => {
    const p = tpl()
    const api = byName(p, 'api')
    const t = (api.values.template as Record<string, unknown>[])[0]
    t.scaling = [{ min_instance_count: 5, max_instance_count: 2 }]
    t.timeout = '7200s'
    t.vpc_access = [{ network_interfaces: [{ subnetwork: { $ref: byName(p, 'subnet').id } }], connector: 'projects/p/locations/l/connectors/c' }]
    ;(t.containers as Record<string, unknown>[])[0].volume_mounts = [{ name: 'missing', mount_path: '/x' }]
    expect(paths(p, api.id)).toEqual(expect.arrayContaining(['template.0.scaling.0.max_instance_count', 'template.0.timeout', 'template.0.vpc_access', 'template.0.containers.0.volume_mounts']))
    const fn = byName(p, 'thumbnail')
    ;(fn.values.service_config as Record<string, unknown>[])[0].timeout_seconds = 900
    ;(fn.values.event_trigger as Record<string, unknown>[])[0].event_filters = []
    expect(paths(p, fn.id)).toEqual(expect.arrayContaining(['service_config.0.timeout_seconds', 'event_trigger.0.event_filters']))
  })

  it('validates connectors', () => {
    const { p, ids } = serverlessProject()
    const c = p.resources.find((r) => r.id === ids.conn)!
    c.values.ip_cidr_range = '10.40.0.0/24'
    c.values.max_instances = 2
    expect(paths(p, ids.conn)).toEqual(expect.arrayContaining(['ip_cidr_range', 'max_instances']))
  })

  it('new Cloud Run service links the latest service account and subnet', () => {
    const p = tpl()
    const r = createResource(p, 'google_cloud_run_v2_service')
    const t = (r.values.template as Record<string, unknown>[])[0]
    expect(t.service_account).toEqual({ $ref: byName(p, 'fn_sa').id })
    expect((t.containers as Record<string, unknown>[])[0].image).toBe('us-docker.pkg.dev/cloudrun/container/hello')
  })
})
