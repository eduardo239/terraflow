import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { generate } from '../src/core/generate'
import { buildGraph } from '../src/core/graph'
import { createResource, emptyProject, parseProject, removeResource, serializeProject, type Project } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'
import { validate } from '../src/core/validate'
import { hybridProject } from './fixtures'

const hasTerraform = (() => { try { execFileSync('terraform', ['version'], { stdio: 'ignore' }); return true } catch { return false } })()
const tpl = (id: string) => TEMPLATES.find((t) => t.id === id)!.build()
const file = (p: Project, path: string) => generate(p).find((f) => f.path === path)?.content ?? ''
const byName = (p: Project, name: string) => p.resources.find((r) => r.name === name)!
const issuesOf = (p: Project, id: string) => validate(p).filter((i) => i.resource === id)
const paths = (p: Project, id: string, severity: 'error' | 'warning' = 'error') => issuesOf(p, id).filter((i) => i.severity === severity).map((i) => i.path)

describe('resource hierarchy and Shared VPC', () => {
  const p = tpl('shared-vpc')

  it('writes organization, billing and project references', () => {
    const main = file(p, 'main.tf')
    expect(main).toContain('parent       = "organizations/${var.org_id}"')
    expect(main).toContain('folder_id           = google_folder.shared.name')
    expect(main).toContain('billing_account     = var.billing_account')
    expect(main).toMatch(/project += google_project.host_project.project_id/)
    expect(main).toContain('host_project    = google_compute_shared_vpc_host_project.svpc_host.project')
    const vars = file(p, 'variables.tf')
    expect(vars).toContain('variable "org_id"')
    expect(vars).toContain('variable "billing_account"')
  })

  it('resources in a new project wait for its enabled APIs', () => {
    const main = file(p, 'main.tf')
    expect(main).toMatch(/resource "google_compute_shared_vpc_host_project" "svpc_host" \{[^}]*depends_on = \[google_project_service\.host_compute\]/)
    expect(main).toMatch(/resource "google_compute_network" "vpc" \{[^}]*depends_on += \[google_project_service\.host_compute\]/)
    expect(main).toMatch(/resource "google_compute_shared_vpc_service_project" "svpc_service" \{[^}]*depends_on += \[google_project_service\.service_compute\]/)
  })

  it('README asks for variables without defaults', () => {
    expect(file(p, 'README.md')).toContain('-var="org_id=<org-id>" -var="billing_account=<billing-account>"')
    const withDefaults = { ...p, settings: { ...p.settings, projectId: 'x-project', orgId: '1', billingAccount: '012345-6789AB-CDEF01' } }
    expect(file(withDefaults, 'variables.tf')).toContain('default     = "012345-6789AB-CDEF01"')
  })

  it('links projects to everything placed in them', () => {
    const g = buildGraph(p)
    expect(g.edges.some((e) => e.from === byName(p, 'host_project').id && e.to === byName(p, 'vpc').id && e.label === 'project')).toBe(true)
    expect(g.edges.some((e) => e.from === byName(p, 'shared').id && e.to === byName(p, 'service_project').id)).toBe(true)
  })

  it('removing a project clears string references to it', () => {
    const after = removeResource(p, byName(p, 'host_project').id)
    expect(byName(after, 'vpc').values.project).toBeUndefined()
    expect(paths(after, byName(after, 'svpc_host').id)).toContain('project')
  })

  it('round-trips string references and new settings', () => {
    const q = { ...p, settings: { ...p.settings, orgId: '42', billingAccount: '012345-6789AB-CDEF01' } }
    const raw = JSON.parse(serializeProject(q))
    raw.settings.orgId = 'not-a-number'
    raw.resources.find((r: { name: string }) => r.name === 'subnet').values.project = { $ref: byName(p, 'vpc').id }
    const back = parseProject(JSON.stringify(raw)).project
    expect(back.settings.orgId).toBe('')
    expect(back.settings.billingAccount).toBe('012345-6789AB-CDEF01')
    expect(byName(back, 'vpc').values.project).toEqual({ $ref: byName(p, 'host_project').id })
    expect(byName(back, 'subnet').values.project).toBeUndefined()
  })

  it('validates projects, folders and Shared VPC', () => {
    const q = tpl('shared-vpc')
    const host = byName(q, 'host_project')
    host.values.org_id = '123'
    host.values.project_id = 'Bad_ID'
    expect(paths(q, host.id)).toEqual(expect.arrayContaining(['org_id', 'project_id']))
    const svc = byName(q, 'svpc_service')
    svc.values.service_project = { $ref: host.id }
    expect(paths(q, svc.id)).toContain('service_project')
    const f = byName(q, 'shared')
    const child = createResource(q, 'google_folder')
    child.values.parent = { $ref: f.id }
    f.values.parent = { $ref: child.id }
    expect(paths({ ...q, resources: [...q.resources, child] }, f.id)).toContain('parent')
    const api = createResource(q, 'google_project_service')
    expect(api.values.name).toBeUndefined()
    expect(api.values.project).toEqual({ $ref: byName(q, 'service_project').id })
  })
})

describe('compute', () => {
  it('instance template uses name_prefix and create_before_destroy', () => {
    const main = file(tpl('instance-group'), 'main.tf')
    expect(main).toMatch(/name_prefix += "instance-group-web-template-"/)
    expect(main).toContain('lifecycle {\n    create_before_destroy = true\n  }')
    expect(main).toContain('instance_template = google_compute_instance_template.web_template.id')
    expect(main).toContain('health_check      = google_compute_health_check.http.id')
  })

  it('warns when health checkers cannot reach the group', () => {
    const p = tpl('instance-group')
    const mig = byName(p, 'web')
    expect(paths(p, mig.id, 'warning')).not.toContain('auto_healing_policies')
    const noFw = { ...p, resources: p.resources.filter((r) => r.name !== 'allow_health_checks') }
    expect(paths(noFw, mig.id, 'warning')).toContain('auto_healing_policies')
  })

  it('validates update policy, health checks and templates', () => {
    const p = tpl('instance-group')
    const mig = byName(p, 'web')
    mig.values.update_policy = [{ type: 'PROACTIVE', minimal_action: 'REPLACE', max_surge_fixed: 1 }]
    expect(paths(p, mig.id)).toContain('update_policy.0.max_surge_fixed')
    const hc = byName(p, 'http')
    hc.values.tcp_health_check = [{ port: 80 }]
    hc.values.timeout_sec = 30
    expect(paths(p, hc.id)).toEqual(expect.arrayContaining(['tcp_health_check', 'timeout_sec']))
    const t = byName(p, 'web_template')
    t.values.disk = [{ source_image: 'debian-cloud/debian-12', boot: false }]
    expect(paths(p, t.id)).toContain('disk')
  })

  it('validates attached disks', () => {
    const { p, ids } = hybridProject()
    const second = createResource(p, 'google_compute_instance')
    second.values = { ...second.values, zone: 'us-central1-b', network_interface: [{ subnetwork: { $ref: ids.subnet } }], attached_disk: [{ source: { $ref: ids.data } }] }
    const q = { ...p, resources: [...p.resources, second] }
    const errs = issuesOf(q, second.id).filter((i) => i.path === 'attached_disk.0.source').map((i) => i.msg.en)
    expect(errs.some((m) => m.includes('us-central1-a'))).toBe(true)
    expect(errs.some((m) => m.includes('read-write'))).toBe(true)
  })
})

describe('storage and events', () => {
  it('events template is wired', () => {
    const p = tpl('events')
    const main = file(p, 'main.tf')
    expect(main).toContain('value     = google_storage_bucket.uploads.name')
    expect(main).toContain('dead_letter_topic     = google_pubsub_topic.orders_dlq.id')
    expect(file(p, 'outputs.tf')).toContain('google_artifact_registry_repository.images.registry_uri')
  })

  it('validates buckets, subscriptions, triggers and repositories', () => {
    const p = tpl('events')
    const b = byName(p, 'uploads')
    b.values.name = 'google-files'
    b.values.lifecycle_rule = [{ action: [{ type: 'SetStorageClass' }], condition: [{}] }]
    expect(paths(p, b.id)).toEqual(expect.arrayContaining(['name', 'lifecycle_rule.0.action.0.storage_class', 'lifecycle_rule.0.condition']))
    const s = byName(p, 'orders_worker')
    s.values.dead_letter_policy = [{ dead_letter_topic: s.values.topic, max_delivery_attempts: 5 }]
    s.values.push_config = [{ push_endpoint: 'https://x.example.com' }]
    s.values.enable_exactly_once_delivery = true
    expect(paths(p, s.id)).toEqual(expect.arrayContaining(['dead_letter_policy.0.dead_letter_topic', 'enable_exactly_once_delivery']))
    const t = byName(p, 'on_upload')
    t.values.location = 'europe-west1'
    t.values.matching_criteria = [{ attribute: 'type', value: 'google.cloud.storage.object.v1.finalized' }]
    expect(paths(p, t.id)).toContain('matching_criteria')
    const r = byName(p, 'images')
    r.values.format = 'NPM'
    r.values.cleanup_policies = [{ id: 'keep', action: 'DELETE', most_recent_versions: [{ keep_count: 5 }] }]
    expect(paths(p, r.id)).toEqual(expect.arrayContaining(['docker_config', 'cleanup_policies.0.action']))
  })
})

describe('VPN and Interconnect', () => {
  it('HA VPN keeps the shared secret in a sensitive variable', () => {
    const p = tpl('ha-vpn')
    expect(file(p, 'main.tf')).toMatch(/shared_secret += var.vpn_shared_secret/)
    const vars = file(p, 'variables.tf')
    expect(vars).toMatch(/variable "vpn_shared_secret" \{[^}]*sensitive   = true/)
    expect(vars).not.toMatch(/variable "vpn_shared_secret" \{[^}]*default/)
    expect(file(p, 'README.md')).toContain("export TF_VAR_vpn_shared_secret='<secret>'")
  })

  it('validates tunnels, interfaces and peers', () => {
    const p = tpl('ha-vpn')
    const t1 = byName(p, 'tunnel1')
    t1.values.peer_external_gateway_interface = 3
    t1.values.shared_secret = 'hunter2'
    expect(paths(p, t1.id)).toContain('peer_external_gateway_interface')
    expect(paths(p, t1.id, 'warning')).toContain('shared_secret')
    const peer = byName(p, 'peer0')
    peer.values.peer_ip_address = '169.254.9.9'
    peer.values.peer_asn = 64514
    expect(paths(p, peer.id)).toEqual(expect.arrayContaining(['peer_ip_address', 'peer_asn']))
    const r = byName(p, 'vpn_router')
    r.values.bgp = undefined
    expect(paths(p, t1.id)).toContain('router')
    const gw = byName(p, 'gateway')
    const one = { ...p, resources: p.resources.filter((x) => !['tunnel1', 'if1', 'peer1'].includes(x.name)) }
    expect(paths(one, gw.id, 'warning')).toContain('name')
  })

  it('Interconnect attachments are wired and validated', () => {
    const { p, ids } = hybridProject()
    expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
    const main = file(p, 'main.tf')
    expect(main).toContain('ip_range                = google_compute_interconnect_attachment.dedicated.cloud_router_ip_address')
    expect(file(p, 'outputs.tf')).toContain('google_compute_interconnect_attachment.partner_a.pairing_key')
    const r = p.resources.find((x) => x.id === ids.partner_router)!
    r.values.bgp = [{ asn: 64514 }]
    expect(paths(p, ids.partner_a)).toContain('router')
    const d = p.resources.find((x) => x.id === ids.dedicated)!
    delete d.values.interconnect
    d.values.encryption = 'IPSEC'
    expect(paths(p, ids.dedicated)).toEqual(expect.arrayContaining(['interconnect', 'encryption']))
  })
})

it('every new resource can be created with no error beyond required fields', () => {
  let p = emptyProject('demo')
  for (const type of ['google_compute_network', 'google_compute_subnetwork', 'google_compute_router', 'google_compute_ha_vpn_gateway', 'google_pubsub_topic']) {
    const r = createResource(p, type)
    if (type === 'google_compute_subnetwork') r.values.ip_cidr_range = '10.0.0.0/24'
    p = { ...p, resources: [...p.resources, r] }
  }
  expect(validate(p).filter((i) => i.severity === 'error')).toEqual([])
})

it.skipIf(!hasTerraform)('new templates and fixtures are terraform fmt formatted', () => {
  for (const p of [...['shared-vpc', 'instance-group', 'events', 'ha-vpn'].map(tpl), hybridProject().p]) {
    const dir = mkdtempSync(join(tmpdir(), 'terraflow-'))
    try {
      for (const f of generate(p)) if (f.path.endsWith('.tf')) writeFileSync(join(dir, f.path), f.content)
      expect(execFileSync('terraform', ['fmt', '-check', '-diff', '-recursive', dir], { encoding: 'utf8' })).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})
