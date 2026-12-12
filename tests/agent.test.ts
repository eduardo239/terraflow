import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { diffProjects, isEmptyDiff } from '../src/agent/diff'
import { forgetKey, getKey, hasSavedKey, saveKey, setKey, unlockKey, type KVStorage } from '../src/agent/keyStore'
import { AgentRunError, echoContent, runAgent, type Sender } from '../src/agent/loop'
import { SYSTEM_PROMPT } from '../src/agent/prompt'
import { runTool, TOOLS } from '../src/agent/tools'
import { generate } from '../src/core/generate'
import { emptyProject, serializeProject, type Project } from '../src/core/project'
import { zip } from '../src/core/zip'

const KEY = 'sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz0123456789'

function call(draft: Project, name: string, input: unknown) {
  const out = runTool(draft, name, input)
  return { ...out, json: out.isError ? null : JSON.parse(out.content) }
}

function withVpc() {
  const a = call(emptyProject('net'), 'add_resource', { type: 'google_compute_network', name: 'vpc' })
  return { draft: a.draft, vpc: a.json.id as string }
}

describe('agent tools', () => {
  it('every tool has a handler and a closed input schema', () => {
    for (const t of TOOLS) {
      expect(runTool(emptyProject(), t.name, {}).content).not.toMatch(/^Unknown tool/)
      expect(t.input_schema.additionalProperties).toBe(false)
    }
    expect(runTool(emptyProject(), 'eval', {}).isError).toBe(true)
  })

  it('rejects unknown types, bad names and non-object input', () => {
    expect(runTool(emptyProject(), 'add_resource', { type: 'aws_nope' }).isError).toBe(true)
    expect(runTool(emptyProject(), 'add_resource', { type: 'google_compute_network', name: 'Bad Name' }).isError).toBe(true)
    expect(runTool(emptyProject(), 'add_resource', 'google_compute_network').isError).toBe(true)
    const { draft } = withVpc()
    expect(runTool(draft, 'add_resource', { type: 'google_compute_network', name: 'vpc' }).isError).toBe(true)
  })

  it('set_values keeps only what fits the catalog, like an imported file', () => {
    const { draft, vpc } = withVpc()
    const sub = call(draft, 'add_resource', { type: 'google_compute_subnetwork', name: 'sub' })
    const out = call(sub.draft, 'set_values', {
      id: sub.json.id,
      values: {
        ip_cidr_range: '10.0.0.0/24',
        network: { $ref: vpc },
        not_an_attribute: 'x',
        ['__proto__']: { polluted: true },
      },
    })
    expect(out.isError).toBe(false)
    expect(out.json.values.ip_cidr_range).toBe('10.0.0.0/24')
    expect(out.json.values.network).toEqual({ $ref: vpc })
    expect(out.json.values.not_an_attribute).toBeUndefined()
    expect(out.json.rejected.map((r: { attr: string }) => r.attr)).toEqual(['not_an_attribute', '__proto__'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('set_values rejects references to missing resources or the wrong type', () => {
    const { draft, vpc } = withVpc()
    const sub = call(draft, 'add_resource', { type: 'google_compute_subnetwork', name: 'sub' })
    const bad = call(sub.draft, 'set_values', { id: sub.json.id, values: { network: { $ref: 'r_missing' } } })
    expect(bad.json.values.network).toBeUndefined()
    const self = call(sub.draft, 'set_values', { id: vpc, values: { name: { $ref: sub.json.id } } })
    expect(self.json.rejected.map((r: { attr: string }) => r.attr)).toContain('name')
  })

  it('values with HCL interpolation stay literal in the generated code', () => {
    const { draft, vpc } = withVpc()
    const out = call(draft, 'set_values', { id: vpc, values: { description: '${file("/etc/passwd")} %{ if true }x%{ endif }' } })
    const hcl = generate(out.draft).filter((f) => f.lang === 'hcl').map((f) => f.content).join('\n')
    expect(hcl).toContain('$${file(')
    expect(hcl).not.toMatch(/(?<!\$)\$\{file\(/)
    expect(hcl).not.toMatch(/(?<!%)%\{ if/)
  })

  it('update_settings uses the importer validation', () => {
    const out = call(emptyProject(), 'update_settings', { settings: { awsRegion: 'nowhere', region: 'europe-west1', includeLock: 'yes' }, module_name: 'Bad Name!' })
    expect(out.json.settings.region).toBe('europe-west1')
    expect(out.json.settings.awsRegion).toBe('us-east-1')
    expect(out.json.rejected).toEqual(expect.arrayContaining(['awsRegion', 'includeLock', 'module_name']))
    expect(runTool(emptyProject(), 'update_settings', { settings: { evil: 1 } }).isError).toBe(true)
  })

  it('remove_resource clears references; validate reports issues', () => {
    const { draft, vpc } = withVpc()
    const sub = call(draft, 'add_resource', { type: 'google_compute_subnetwork', name: 'sub' })
    const linked = call(sub.draft, 'set_values', { id: sub.json.id, values: { network: { $ref: vpc } } })
    const removed = call(linked.draft, 'remove_resource', { id: vpc })
    expect(removed.draft.resources).toHaveLength(1)
    expect(removed.draft.resources[0].values.network).toBeUndefined()
    const v = call(removed.draft, 'validate_project', {})
    expect(v.json.errors).toBeGreaterThan(0)
  })

  it('describes what a type requires and can link to', () => {
    const d = call(emptyProject(), 'describe_resource_type', { type: 'google_compute_subnetwork' })
    expect(d.json.requires).toEqual(expect.arrayContaining([{ attr: 'network', one_of: ['google_compute_network'] }]))
    expect(d.json.can_link_to.map((l: { attr: string }) => l.attr)).toContain('project')
  })

  it('reports missing required links and existing resources that could be linked', () => {
    const sub = call(emptyProject('net'), 'add_resource', { type: 'google_compute_subnetwork', name: 'sub' })
    expect(sub.json.missing_required_links).toEqual(expect.arrayContaining([{ attr: 'network', accepts: ['google_compute_network'] }]))
    const proj = call(sub.draft, 'add_resource', { type: 'google_project', name: 'host' })
    const net = call(proj.draft, 'add_resource', { type: 'google_compute_network', name: 'vpc' })
    const avail = net.json.unlinked_but_available.find((a: { attr: string }) => a.attr === 'project')
    expect(avail.candidates.map((c: { name: string }) => c.name)).toEqual(['host'])
    const v = call(net.draft, 'validate_project', {})
    expect(v.json.missing_required_links.map((m: { resource: string }) => m.resource)).toContain('sub')
    expect(v.json.unconnected_resources.map((r: { name: string }) => r.name)).toEqual(expect.arrayContaining(['sub', 'host', 'vpc']))
  })

  it('stops reporting resources once they are linked', () => {
    const proj = call(emptyProject('net'), 'add_resource', { type: 'google_project', name: 'host' })
    const net = call(proj.draft, 'add_resource', { type: 'google_compute_network', name: 'vpc' })
    const linkedNet = call(net.draft, 'set_values', { id: net.json.id, values: { project: { $ref: proj.json.id } } })
    expect(linkedNet.json.unlinked_but_available).toBeUndefined()
    const v = call(linkedNet.draft, 'validate_project', {})
    expect(v.json.unconnected_resources).toBeUndefined()
  })

  it('never mutates the project it was given', () => {
    const base = emptyProject('net')
    const snapshot = serializeProject(base)
    const { draft } = withVpc()
    runTool(base, 'add_resource', { type: 'google_compute_network' })
    runTool(draft, 'set_values', { id: draft.resources[0].id, values: { description: 'x' } })
    expect(serializeProject(base)).toBe(snapshot)
    expect(draft.resources[0].values.description).toBeUndefined()
  })
})

describe('agent diff', () => {
  it('lists added, removed and changed resources', () => {
    const { draft: base, vpc } = withVpc()
    const a = call(base, 'add_resource', { type: 'google_compute_subnetwork', name: 'sub' })
    const b = call(a.draft, 'set_values', { id: vpc, values: { description: 'hello' } })
    const d = diffProjects(base, b.draft)
    expect(d.added.map((r) => r.name)).toEqual(['sub'])
    expect(d.changed).toEqual([expect.objectContaining({ name: 'vpc', attrs: ['description'] })])
    expect(isEmptyDiff(diffProjects(base, base))).toBe(true)
  })
})

// ------------------------------------------------------------ loop

type Block = Anthropic.Beta.BetaContentBlock
function reply(content: unknown[], stop: Anthropic.Beta.BetaMessage['stop_reason']): Anthropic.Beta.BetaMessage {
  return {
    id: 'msg', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: content as Block[], stop_reason: stop,
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0 },
  } as unknown as Anthropic.Beta.BetaMessage
}

function scripted(responses: Anthropic.Beta.BetaMessage[]) {
  const seen: Anthropic.Beta.MessageCreateParamsNonStreaming[] = []
  const send: Sender = async (params) => { seen.push(structuredClone(params)); const r = responses.shift(); if (!r) throw new Error('no more'); return r }
  return { send, seen }
}

const base = { model: 'claude-opus-5-5' as const, history: [], maxTurns: 5, signal: new AbortController().signal }

describe('agent loop', () => {
  it('runs tools on the draft and sends all results in one user message', async () => {
    const { send, seen } = scripted([
      reply([
        { type: 'text', text: 'Adding.' },
        { type: 'tool_use', id: 't1', name: 'add_resource', input: { type: 'google_compute_network', name: 'vpc' } },
        { type: 'tool_use', id: 't2', name: 'add_resource', input: { type: 'nope' } },
      ], 'tool_use'),
      reply([{ type: 'text', text: 'Done.' }], 'end_turn'),
    ])
    const events: string[] = []
    const res = await runAgent({ ...base, send, draft: emptyProject('net'), prompt: 'make a vpc', onEvent: (e) => events.push(e.kind) })
    expect(res.stop).toBe('done')
    expect(res.changed).toBe(true)
    expect(res.draft.resources.map((r) => r.name)).toEqual(['vpc'])
    const toolMsg = seen[1].messages[2]
    expect(toolMsg.role).toBe('user')
    expect((toolMsg.content as { tool_use_id: string; is_error?: boolean }[]).map((b) => [b.tool_use_id, !!b.is_error])).toEqual([['t1', false], ['t2', true]])
    expect(events).toEqual(['text', 'tool', 'tool', 'text'])
  })

  it('keeps the request prefix stable and the history append-only', async () => {
    const { send, seen } = scripted([
      reply([{ type: 'tool_use', id: 't1', name: 'get_project', input: {} }], 'tool_use'),
      reply([{ type: 'text', text: 'ok' }], 'end_turn'),
    ])
    await runAgent({ ...base, send, draft: emptyProject(), prompt: 'hi' })
    expect(seen[0].system).toBe(SYSTEM_PROMPT)
    expect(seen[1].tools).toEqual(seen[0].tools)
    expect(seen[1].messages.slice(0, 1)).toEqual(seen[0].messages)
    expect(seen[0].model).toBe('claude-opus-5-5')
    expect(seen[0].fallbacks).toBe('default')
    expect(JSON.stringify(seen)).not.toContain('sk-ant-')
  })

  it('stops at maxTurns', async () => {
    const loop = Array.from({ length: 10 }, (_, i) => reply([{ type: 'tool_use', id: `t${i}`, name: 'get_project', input: {} }], 'tool_use'))
    const { send, seen } = scripted(loop)
    const res = await runAgent({ ...base, send, draft: emptyProject(), prompt: 'loop', maxTurns: 3 })
    expect(res.stop).toBe('max_turns')
    expect(seen).toHaveLength(3)
  })

  it('does not run tool calls from a cut-off response, but closes them', async () => {
    const { send } = scripted([reply([{ type: 'tool_use', id: 't1', name: 'add_resource', input: { type: 'google_compute_network' } }], 'max_tokens')])
    const res = await runAgent({ ...base, send, draft: emptyProject(), prompt: 'x' })
    expect(res.stop).toBe('max_tokens')
    expect(res.draft.resources).toHaveLength(0)
    const last = res.history[res.history.length - 1]
    expect(last.content).toEqual([expect.objectContaining({ tool_use_id: 't1', is_error: true })])
  })

  it('reports refusals and aborts', async () => {
    const r = await runAgent({ ...base, send: scripted([reply([], 'refusal')]).send, draft: emptyProject(), prompt: 'x' })
    expect(r.stop).toBe('refusal')
    const ctrl = new AbortController()
    ctrl.abort()
    const a = await runAgent({ ...base, signal: ctrl.signal, send: scripted([]).send, draft: emptyProject(), prompt: 'x' })
    expect(a.stop).toBe('aborted')
  })

  it('keeps the work done before a failed request', async () => {
    const boom = new Error('network down')
    const responses = [reply([{ type: 'tool_use', id: 't1', name: 'add_resource', input: { type: 'google_compute_network', name: 'vpc' } }], 'tool_use')]
    const send: Sender = async () => { const r = responses.shift(); if (!r) throw boom; return r }
    const err = await runAgent({ ...base, send, draft: emptyProject(), prompt: 'x' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AgentRunError)
    const { partial, cause } = err as AgentRunError
    expect(cause).toBe(boom)
    expect(partial.changed).toBe(true)
    expect(partial.draft.resources.map((r) => r.name)).toEqual(['vpc'])
    // Ends with the tool results, so the next prompt continues a valid conversation.
    expect(partial.history.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
  })

  it('drops thinking and tool calls before the last fallback block', () => {
    const content = [
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'tool_use', id: 'old', name: 'get_project', input: {} },
      { type: 'text', text: 'partial' },
      { type: 'fallback', from: { model: 'a' }, to: { model: 'b' }, trigger: {} },
      { type: 'tool_use', id: 'new', name: 'get_project', input: {} },
    ] as unknown as Block[]
    expect(echoContent(content).map((b) => b.type)).toEqual(['text', 'fallback', 'tool_use'])
  })
})

// ------------------------------------------------------------ key

function memStorage(): KVStorage & { dump(): string } {
  const m = new Map<string, string>()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v) }, removeItem: (k) => { m.delete(k) }, dump: () => [...m.values()].join('\n') }
}

describe('agent key', () => {
  it('rejects things that are not keys', () => {
    expect(() => setKey('hello')).toThrow()
    expect(() => setKey('sk-ant-short')).toThrow()
  })

  it('stores the key only encrypted and unlocks with the right passphrase', async () => {
    const s = memStorage()
    setKey(KEY)
    await saveKey('correct horse battery', s)
    expect(s.dump()).not.toContain('sk-ant-')
    expect(s.dump()).not.toContain('TESTKEY')
    forgetKey(null)
    expect(getKey()).toBeNull()
    expect(await unlockKey('wrong passphrase', s)).toBe(false)
    expect(getKey()).toBeNull()
    expect(await unlockKey('correct horse battery', s)).toBe(true)
    expect(getKey()).toBe(KEY)
    forgetKey(s)
    expect(hasSavedKey(s)).toBe(false)
    expect(getKey()).toBeNull()
  }, 20_000)

  it('saves a key passed in without activating it', async () => {
    const s = memStorage()
    forgetKey(null)
    await saveKey('correct horse battery', s, KEY)
    expect(getKey()).toBeNull()
    expect(s.dump()).not.toContain('sk-ant-')
    await expect(saveKey('correct horse battery', s, 'not-a-key')).rejects.toThrow()
    expect(await unlockKey('correct horse battery', s)).toBe(true)
    expect(getKey()).toBe(KEY)
    forgetKey(s)
  }, 20_000)

  it('the key never ends up in the project export or the zip', () => {
    setKey(KEY)
    const { draft } = withVpc()
    const files = generate(draft)
    const archive = new TextDecoder().decode(zip(files.map((f) => ({ path: f.path, content: f.content }))))
    expect(serializeProject(draft)).not.toContain('sk-ant-')
    expect(archive).not.toContain('sk-ant-')
    forgetKey(null)
  })
})
