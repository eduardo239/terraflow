/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface ImportMetaEnv {
  readonly VITE_AGENT_ENABLED?: string
  readonly VITE_AGENT_DEFAULT_MODEL?: string
  readonly VITE_AGENT_MAX_TURNS?: string
  /** Local development only (.env.development.local). Never read in production builds. */
  readonly VITE_DEV_ANTHROPIC_API_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
