// Fails if the built site contains anything that looks like an Anthropic key.
// Runs after `vite build` (npm run build) and in CI.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2] ?? 'dist'
const KEY = /sk-ant-[A-Za-z0-9_-]{8,}/
const hits = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (KEY.test(readFileSync(p, 'utf8'))) hits.push(p)
  }
}
walk(root)
if (hits.length) {
  console.error(`API key found in the build output: ${hits.join(', ')}`)
  process.exit(1)
}
console.log(`check-dist-secrets: ${root} is clean`)
