import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

/**
 * GitHub Pages cannot send HTTP headers, so the Content-Security-Policy is
 * injected as a <meta> tag in production builds only (Vite's dev server needs
 * inline scripts/styles for HMR). The only host the page may connect to is the
 * Anthropic API, and only when the agent is enabled (each user's own key).
 */
const AGENT_API = 'https://api.anthropic.com'
const csp = (agent: boolean) => [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  agent ? `connect-src 'self' ${AGENT_API}` : "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join('; ')

function securityHeaders(agent: boolean): Plugin {
  return {
    name: 'terraflow-security-meta',
    apply: 'build',
    transformIndexHtml() {
      return [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp(agent) }, injectTo: 'head-prepend' },
        { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
      ]
    },
  }
}

/** Names that look like credentials. Any VITE_* variable is inlined into the public bundle. */
const SECRET_NAME = /KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL/i

/** A production build must never carry a key: fail if one is set, whatever .env file it came from. */
function noSecretsInBuild(env: Record<string, string>): Plugin {
  return {
    name: 'terraflow-no-secrets',
    apply: 'build',
    configResolved(config) {
      if (config.mode === 'test') return
      const leaked = Object.keys(env).filter((k) => k.startsWith('VITE_') && SECRET_NAME.test(k) && env[k] !== '')
      if (leaked.length) throw new Error(`Refusing to build: ${leaked.join(', ')} would be shipped in the public bundle. Remove it from .env*.`)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const agent = env.VITE_AGENT_ENABLED === 'true'
  return {
  base: './',
  plugins: [react(), securityHeaders(agent), noSecretsInBuild(env)],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
  }
})
