import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { generate } from '../src/core/generate'
import { buildGraph } from '../src/core/graph'
import { createResource, parseProject, removeResource, serializeProject, type Project, type Resource } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'
import { validate } from '../src/core/validate'
import { edgeProject } from './fixtures'

const hasTerraform = (() => { try { execFileSync('terraform', ['version'], { stdio: 'ignore' }); return true } catch { return false } })()

const errors = (p: Project) => validate(p).filter((i) => i.severity === 'error')
const issuesOf = (p: Project, id: string) => validate(p).filter((i) => i.resource === id)

describe('network services', () => {
  it('edge project is valid', () => {
    expect(errors(edgeProject().p)).toEqual([])
  })

  it('generates list references, fixed arguments and reserved IPs', () => {
    const main = generate(edgeProject().p).find((f) => f.path === 'main.tf')!.content
    expect(main).toContain('nat_ips                            = [google_compute_address.nat_ip_a.self_link, google_compute_address.nat_ip_b.self_link]')
    expect(main).toContain('router                             = google_compute_router.router.name')
    expect(main).toContain('load_balancing_scheme   = ""')
    expect(main).toContain('nat_ip = google_compute_address.web_ip.address')
    expect(main).toContain('managed_zone = google_dns_managed_zone.public.name')
    // Addresses are declared before the VM and NAT that use them.
    expect(main.indexOf('"google_compute_address" "web_ip"')).toBeLessThan(main.indexOf('"google_compute_instance" "web"'))
  })

  it('keeps output names unique when local names collide', () => {
    const out = generate(edgeProject().p).find((f) => f.path === 'outputs.tf')!.content
    expect(out).toContain('output "psc_ip_address" {')
    expect(out).toContain('output "psc_ip_address_2" {')
  })

  it('global PSC template emits load_balancing_scheme and a valid name', () => {
    const p = TEMPLATES.find((t) => t.id === 'private-network')!.build()
    const main = generate(p).find((f) => f.path === 'main.tf')!.content
    expect(main).toContain('load_balancing_scheme = ""')
    const psc = createResource(p, 'google_compute_global_forwarding_rule')
    expect(psc.values.name).toMatch(/^[a-z][a-z0-9]{0,19}$/)
    expect(createResource(p, 'google_dns_record_set').values.name).toBeUndefined()
  })

  it('draws edges for list references', () => {
    const { p, ids } = edgeProject()
    const g = buildGraph(p)
    expect(g.edges.some((e) => e.from === ids.nat_ip_a && e.to === ids.nat && e.label === 'nat_ips')).toBe(true)
    expect(g.edges.some((e) => e.from === ids.web_ip && e.to === ids.web)).toBe(true)
  })

  it('removing a resource drops it from list references', () => {
    const { p, ids } = edgeProject()
    const after = removeResource(p, ids.nat_ip_a)
    expect(after.resources.find((r) => r.id === ids.nat)!.values.nat_ips).toEqual([{ $ref: ids.nat_ip_b }])
    const none = removeResource(after, ids.nat_ip_b)
    expect(none.resources.find((r) => r.id === ids.nat)!.values.nat_ips).toBeUndefined()
    expect(issuesOf(none, ids.nat).some((i) => i.path === 'nat_ips' && i.severity === 'error')).toBe(true)
  })

  it('round-trips list references through the project file, dropping bad ones', () => {
    const { p, ids } = edgeProject()
    const raw = JSON.parse(serializeProject(p))
    const nat = raw.resources.find((r: Resource) => r.id === ids.nat)
    nat.values.nat_ips.push({ $ref: ids.subnet }, { $ref: 'missing' }, 'x')
    const back = parseProject(JSON.stringify(raw)).project
    expect(back.resources.find((r) => r.id === ids.nat)!.values.nat_ips).toEqual([{ $ref: ids.nat_ip_a }, { $ref: ids.nat_ip_b }])
  })

  it('validates NAT IPs, subnets and regions', () => {
    const { p, ids } = edgeProject()
    const nat = p.resources.find((r) => r.id === ids.nat)!
    nat.values.nat_ip_allocate_option = 'AUTO_ONLY'
    nat.values.source_subnetwork_ip_ranges_to_nat = 'ALL_SUBNETWORKS_ALL_IP_RANGES'
    nat.values.region = 'europe-west1'
    const paths = issuesOf(p, ids.nat).filter((i) => i.severity === 'error').map((i) => i.path)
    expect(paths).toEqual(expect.arrayContaining(['nat_ips', 'subnetwork', 'region']))
  })

  it('validates addresses', () => {
    const { p, ids } = edgeProject()
    const ip = p.resources.find((r) => r.id === ids.psc_ip)!
    ip.values.address = '10.20.0.5'
    expect(issuesOf(p, ids.psc_ip).map((i) => i.path)).toContain('address')
    const ext = p.resources.find((r) => r.id === ids.web_ip)!
    ext.values.subnetwork = { $ref: ids.subnet }
    expect(issuesOf(p, ids.web_ip).map((i) => i.path)).toContain('subnetwork')
    // An internal address cannot back the VM external IP or the NAT.
    ext.values.address_type = 'INTERNAL'
    delete ext.values.network_tier
    expect(issuesOf(p, ids.web).map((i) => i.path)).toContain('network_interface.0.access_config.0.nat_ip')
  })

  it('validates global addresses and PSC endpoints', () => {
    const p = TEMPLATES.find((t) => t.id === 'private-network')!.build()
    const gip = p.resources.find((r) => r.name === 'psc_ip')!
    const psc = p.resources.find((r) => r.name === 'psc_apis')!
    gip.values.address = '10.10.0.9'
    expect(issuesOf(p, gip.id).some((i) => i.path === 'address' && i.msg.en.includes('collides'))).toBe(true)
    gip.values.purpose = 'VPC_PEERING'
    expect(issuesOf(p, gip.id).map((i) => i.path)).toContain('prefix_length')
    expect(issuesOf(p, psc.id).map((i) => i.path)).toContain('ip_address')
    psc.values.name = 'google-apis'
    expect(issuesOf(p, psc.id).map((i) => i.path)).toContain('name')
  })

  it('validates DNS zones and records', () => {
    const { p, ids } = edgeProject()
    const www = p.resources.find((r) => r.id === ids.www)!
    www.values.name = 'www.other.com.'
    www.values.rrdatas = ['not-an-ip']
    expect(issuesOf(p, ids.www).map((i) => i.path)).toEqual(expect.arrayContaining(['name', 'rrdatas']))
    const zone = p.resources.find((r) => r.id === ids.public)!
    zone.values.visibility = 'private'
    expect(issuesOf(p, ids.public).map((i) => i.path)).toEqual(expect.arrayContaining(['private_visibility_config', 'dnssec_config']))
    // Same name and type in the same zone is a duplicate; same name with another type is fine.
    const dup = createResource(p, 'google_dns_record_set')
    dup.values = { ...dup.values, managed_zone: { $ref: ids.public }, name: 'www.example.com.', type: 'TXT', rrdatas: ['"x"'] }
    const withDup = { ...p, resources: [...p.resources, dup] }
    expect(issuesOf(withDup, dup.id).some((i) => i.path === 'name' && i.msg.en.includes('already uses'))).toBe(true)
  })

  it('validates Cloud Router BGP', () => {
    const { p, ids } = edgeProject()
    const r = p.resources.find((x) => x.id === ids.router)!
    r.values.bgp = [{ asn: 100, advertise_mode: 'DEFAULT', advertised_groups: ['ALL_SUBNETS'] }]
    expect(issuesOf(p, ids.router).map((i) => i.path)).toEqual(expect.arrayContaining(['bgp.0.asn', 'bgp.0.advertise_mode']))
  })

  it.skipIf(!hasTerraform)('edge project output is terraform fmt formatted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'terraflow-'))
    try {
      for (const f of generate(edgeProject().p)) if (f.path.endsWith('.tf')) writeFileSync(join(dir, f.path), f.content)
      expect(execFileSync('terraform', ['fmt', '-check', '-diff', '-recursive', dir], { encoding: 'utf8' })).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
