import { describe, expect, it } from 'vitest'
import { parseCidr } from '../src/core/cidr'
import { createResource, emptyProject, type Project } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'
import { validate } from '../src/core/validate'

const codes = (p: Project) => validate(p).map((i) => `${i.severity}:${i.path ?? ''}`)

describe('validate', () => {
  it('templates have no errors', () => {
    for (const t of TEMPLATES) expect(validate(t.build()).filter((i) => i.severity === 'error')).toEqual([])
  })

  it('flags required fields, bad names and dangling refs', () => {
    let p = emptyProject('demo')
    const sub = createResource(p, 'google_compute_subnetwork')
    sub.values.name = 'Bad_Name'
    sub.values.network = { $ref: 'gone' }
    p = { ...p, resources: [sub] }
    expect(codes(p)).toEqual(expect.arrayContaining(['error:name', 'error:network', 'error:ip_cidr_range']))
  })

  it('detects overlapping subnets in the same VPC', () => {
    const p = TEMPLATES[0].build()
    const vpc = p.resources[0]
    const extra = createResource(p, 'google_compute_subnetwork')
    extra.values = { ...extra.values, network: { $ref: vpc.id }, ip_cidr_range: '10.10.0.128/25' }
    const issues = validate({ ...p, resources: [...p.resources, extra] })
    expect(issues.some((i) => i.resource === extra.id && i.msg.en.includes('overlaps'))).toBe(true)
  })

  it('warns about SSH open to the internet and rejects rules without allow/deny', () => {
    const p = TEMPLATES[0].build()
    const fw = p.resources.find((r) => r.name === 'allow_iap_ssh')!
    fw.values.source_ranges = ['0.0.0.0/0']
    const fw2 = createResource(p, 'google_compute_firewall')
    const issues = validate({ ...p, resources: [...p.resources, fw2] })
    expect(issues.some((i) => i.resource === fw.id && i.severity === 'warning' && i.msg.en.includes('SSH'))).toBe(true)
    expect(issues.some((i) => i.resource === fw2.id && i.severity === 'error' && i.path === 'allow')).toBe(true)
  })

  it('parses CIDRs', () => {
    expect(parseCidr('10.0.0.0/8')).toMatchObject({ prefix: 8, hostBits: false })
    expect(parseCidr('10.0.0.1/24')?.hostBits).toBe(true)
    expect(parseCidr('300.0.0.0/8')).toBeNull()
    expect(parseCidr('10.0.0.0/33')).toBeNull()
  })
})
