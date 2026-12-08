/** Agent settings from the .env files (see .env, .env.development, .env.production). Nothing here is secret. */

export const AGENT_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
] as const

export type AgentModel = (typeof AGENT_MODELS)[number]['id']

const env = import.meta.env

export const AGENT_ENABLED = env.VITE_AGENT_ENABLED === 'true'

export const DEFAULT_MODEL: AgentModel = AGENT_MODELS.some((m) => m.id === env.VITE_AGENT_DEFAULT_MODEL)
  ? (env.VITE_AGENT_DEFAULT_MODEL as AgentModel)
  : 'claude-opus-5-5'

const turns = Number(env.VITE_AGENT_MAX_TURNS)
export const MAX_TURNS = Number.isInteger(turns) && turns > 0 && turns <= 50 ? turns : 20

/**
 * Key for local testing, from .env.development.local. `import.meta.env.DEV` is a
 * build-time constant, so production bundles drop this branch entirely (and the
 * build refuses to run with the variable set).
 */
export function devApiKey(): string | undefined {
  if (!import.meta.env.DEV) return undefined
  const k = env.VITE_DEV_ANTHROPIC_API_KEY
  return k ? k : undefined
}
