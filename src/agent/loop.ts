import Anthropic from '@anthropic-ai/sdk'
import type { Project } from '../core/project'
import type { AgentModel } from './config'
import { SYSTEM_PROMPT } from './prompt'
import { runTool, TOOLS } from './tools'

type Message = Anthropic.Beta.BetaMessage
type MessageParam = Anthropic.Beta.BetaMessageParam
type Params = Anthropic.Beta.MessageCreateParamsNonStreaming

/** One request to the API. Injected so tests can run the loop without network. */
export type Sender = (params: Params, signal: AbortSignal) => Promise<Message>

/**
 * Sender backed by the official SDK, calling api.anthropic.com straight from
 * the browser with the user's own key. `dangerouslyAllowBrowser` exists to stop
 * developers from shipping *their* key in a front-end; here the key belongs to
 * the person using the page and never leaves their browser except to Anthropic.
 */
export function sdkSender(apiKey: string): Sender {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 })
  return (params, signal) => client.beta.messages.stream(params, { signal }).finalMessage()
}

export type AgentEvent =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; name: string; ok: boolean; summary: string }
  | { kind: 'fallback'; from: string; to: string }

export type StopReason = 'done' | 'max_turns' | 'refusal' | 'max_tokens' | 'aborted'

export interface RunResult {
  draft: Project
  history: MessageParam[]
  stop: StopReason
  changed: boolean
  usage: { input: number; output: number; cacheRead: number }
}

/**
 * Thrown when a request fails mid-run. Carries what the run had done so far
 * (draft and a history that ends with a user turn, so the conversation can go on).
 */
export class AgentRunError extends Error {
  readonly partial: RunResult
  constructor(cause: unknown, partial: RunResult) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'AgentRunError'
    this.partial = partial
  }
}

export interface RunOptions {
  send: Sender
  model: AgentModel
  draft: Project
  /** Earlier turns of this conversation (append-only). */
  history: MessageParam[]
  prompt: string
  maxTurns: number
  signal: AbortSignal
  onEvent?: (e: AgentEvent) => void
}

function requestParams(model: AgentModel, messages: MessageParam[]): Params {
  return {
    model,
    max_tokens: 32000,
    output_config: { effort: 'medium' },
    // Opus 5.5 and Sonnet 5.5: if a safety classifier declines, the API retries on a fallback model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    // Caches tools + system + history prefix between turns.
    cache_control: { type: 'ephemeral' },
    system: SYSTEM_PROMPT,
    tools: TOOLS,
    tool_choice: { type: 'auto' },
    messages,
  }
}

/**
 * Content to send back for an assistant turn. After a mid-output fallback the
 * API wants thinking / tool_use / unpaired server_tool_use blocks that came
 * *before* the last `fallback` block left out (the fallback block itself stays
 * in place). Those left-out tool calls are not run.
 */
export function echoContent(content: Message['content']): Message['content'] {
  let last = -1
  content.forEach((b, i) => { if (b.type === 'fallback') last = i })
  if (last < 0) return content
  const paired = new Set(content.flatMap((b) => ('tool_use_id' in b && typeof b.tool_use_id === 'string' ? [b.tool_use_id] : [])))
  return content.filter((b, i) => {
    if (i >= last) return true
    if (b.type === 'thinking' || b.type === 'redacted_thinking' || b.type === 'tool_use') return false
    if (b.type === 'server_tool_use') return paired.has(b.id)
    return b.type === 'text' || 'tool_use_id' in b
  })
}

function toolSummary(name: string, input: unknown): string {
  if (typeof input !== 'object' || input === null) return name
  const i = input as Record<string, unknown>
  const arg = i.type ?? i.name ?? i.id
  return typeof arg === 'string' ? `${name}(${arg.slice(0, 60)})` : name
}

/**
 * Runs the agent until it answers without tool calls, hits a limit, or is
 * aborted. Tools only modify `draft`; the caller decides what to do with it.
 * The history is only appended to, never edited, so cached prefixes and
 * thinking blocks stay valid across turns.
 */
export async function runAgent(o: RunOptions): Promise<RunResult> {
  const history: MessageParam[] = [...o.history, { role: 'user', content: o.prompt }]
  let draft = o.draft
  let changed = false
  const usage = { input: 0, output: 0, cacheRead: 0 }
  const finish = (stop: StopReason): RunResult => ({ draft, history, stop, changed, usage })

  for (let turn = 0; turn < o.maxTurns; turn++) {
    if (o.signal.aborted) return finish('aborted')
    let res: Message
    try {
      res = await o.send(requestParams(o.model, history), o.signal)
    } catch (e) {
      if (o.signal.aborted) return finish('aborted')
      throw new AgentRunError(e, finish('done'))
    }
    usage.input += res.usage.input_tokens
    usage.output += res.usage.output_tokens
    usage.cacheRead += res.usage.cache_read_input_tokens ?? 0

    // Keep the content (thinking, fallback markers…) so the next request replays it unchanged.
    const content = echoContent(res.content)
    history.push({ role: 'assistant', content: content as Anthropic.Beta.BetaContentBlockParam[] })
    const calls = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')

    for (const b of content) {
      if (b.type === 'text' && b.text.trim()) o.onEvent?.({ kind: 'text', text: b.text })
      if (b.type === 'fallback') o.onEvent?.({ kind: 'fallback', from: b.from.model, to: b.to.model })
    }

    if (res.stop_reason !== 'tool_use') {
      // A cut-off or refused response may hold a truncated tool call: never run it, but close it
      // so the conversation can continue (every tool_use needs a tool_result).
      if (calls.length) history.push({ role: 'user', content: calls.map((b) => ({ type: 'tool_result' as const, tool_use_id: b.id, content: 'Not run: the response was cut off.', is_error: true })) })
      return finish(res.stop_reason === 'refusal' ? 'refusal' : res.stop_reason === 'max_tokens' ? 'max_tokens' : 'done')
    }

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = []
    for (const b of calls) {
      const out = runTool(draft, b.name, b.input)
      draft = out.draft
      changed ||= out.changed
      o.onEvent?.({ kind: 'tool', name: b.name, ok: !out.isError, summary: toolSummary(b.name, b.input) })
      results.push({ type: 'tool_result', tool_use_id: b.id, content: out.content, ...(out.isError ? { is_error: true } : {}) })
    }
    // Every result of this turn goes back in one user message.
    history.push({ role: 'user', content: results })
  }
  return finish('max_turns')
}
