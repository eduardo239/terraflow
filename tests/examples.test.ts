import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'vitest'
import { generate } from '../src/core/generate'
import { TEMPLATES } from '../src/core/templates'
import { edgeProject } from './fixtures'

/** `npm run examples` writes every template to .examples/<id>/ for `terraform validate` in CI. */
const out = process.env.TERRANOW_EXAMPLES

it.skipIf(!out)('writes example modules', () => {
  rmSync(out!, { recursive: true, force: true })
  const builds = [...TEMPLATES.map((t) => ({ id: t.id, build: t.build })), { id: 'edge', build: () => edgeProject().p }]
  for (const t of builds) {
    for (const mode of ['root', 'child'] as const) {
      const p = t.build()
      p.settings.projectId = 'example-project'
      p.settings.includeProvider = mode === 'root'
      const dir = join(out!, `${t.id}-${mode}`)
      mkdirSync(dir, { recursive: true })
      for (const f of generate(p)) writeFileSync(join(dir, f.path), f.content)
    }
  }
})
