import { describe, expect, it } from 'vitest'
import { createResource, emptyProject, parseProject, removeResource, serializeProject, UserError } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'

describe('project file', () => {
  it('round-trips every template', () => {
    for (const t of TEMPLATES) {
      const p = t.build()
      const back = parseProject(serializeProject(p))
      expect(back.notes).toEqual([])
      expect(back.project.resources).toEqual(p.resources)
      expect(back.project.settings).toEqual(p.settings)
    }
  })

  it('rejects files that are not projects', () => {
    expect(() => parseProject('nope')).toThrow(UserError)
    expect(() => parseProject('{"format":"other"}')).toThrow(UserError)
    expect(() => parseProject(JSON.stringify({ format: 'terraflow.project', formatVersion: 99 }))).toThrow(/newer/)
    expect(() => parseProject('x'.repeat(2_000_001))).toThrow(UserError)
  })

  it('drops unknown attributes, bad types, invalid names and dangling refs', () => {
    const raw = {
      format: 'terraflow.project', formatVersion: 1, name: 'demo',
      provider: { id: 'google', version: '8.0.0' },
      settings: { constraint: 'pessimistic', projectId: 'p1' },
      resources: [
        { id: 'a', type: 'google_compute_network', name: 'vpc', values: { name: 'vpc', auto_create_subnetworks: 'yes', evil: '${x}', routing_mode: 'WRONG' } },
        { id: 'b', type: 'google_compute_subnetwork', name: 'sub', values: { name: 's', network: { $ref: 'missing' }, region: { $var: 'zone' } } },
        { id: 'c', type: 'google_compute_subnetwork', name: 'Bad Name', values: {} },
        { id: 'd', type: 'azurerm_virtual_machine', name: 'x', values: {} },
        { id: 'e', type: 'google_compute_instance', name: 'vm', values: { labels: { ok: '1', __proto__: 'x', 'BAD KEY': '2' } } },
      ],
    }
    const { project, notes } = parseProject(JSON.stringify(raw))
    expect(project.resources.map((r) => r.name)).toEqual(['vpc', 'sub', 'vm'])
    expect(project.resources[0].values).toEqual({ name: 'vpc' })
    expect(project.resources[1].values).toEqual({ name: 's' })
    expect(project.resources[2].values).toEqual({ labels: { ok: '1' } })
    expect(project.settings.constraint).toBe('pessimistic')
    expect(serializeProject(project)).toContain('"google": "8.12.0"')
    expect(notes).toHaveLength(2)
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })

  it('auto-links new resources and clears references on delete', () => {
    let p = emptyProject('demo')
    const vpc = createResource(p, 'google_compute_network')
    p = { ...p, resources: [vpc] }
    const sub = createResource(p, 'google_compute_subnetwork')
    expect(sub.values.network).toEqual({ $ref: vpc.id })
    expect(sub.values.name).toBe('demo-subnet')
    p = { ...p, resources: [vpc, sub] }
    expect(createResource(p, 'google_compute_network').name).toBe('vpc_2')
    p = removeResource(p, vpc.id)
    expect(p.resources).toHaveLength(1)
    expect(p.resources[0].values.network).toBeUndefined()
  })
})

describe('legacy format name', () => {
  it('still opens projects saved as terranow.project', () => {
    const { project } = parseProject(JSON.stringify({
      format: 'terranow.project', formatVersion: 1, name: 'demo',
      provider: { id: 'google' }, settings: {}, resources: [],
    }))
    expect(project.name).toBe('demo')
  })
})
