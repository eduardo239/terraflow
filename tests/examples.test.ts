import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'vitest'
import { generate } from '../src/core/generate'
import { TEMPLATES } from '../src/core/templates'
import { aiProject, awsComputeProject, awsProject, dataProject, gkeProject, edgeProject, githubProject, hybridProject, serverlessProject } from './fixtures'

/** `npm run examples` writes every template to .examples/<id>/ for `terraform validate` in CI. */
const out = process.env.TERRAFLOW_EXAMPLES

it.skipIf(!out)('writes example modules', () => {
  rmSync(out!, { recursive: true, force: true })
  const builds = [...TEMPLATES.map((t) => ({ id: t.id, build: t.build })), { id: 'edge', build: () => edgeProject().p }, { id: 'hybrid', build: () => hybridProject().p }, { id: 'data', build: () => dataProject().p }, { id: 'serverless-extra', build: () => serverlessProject().p }, { id: 'github-extra', build: () => githubProject().p }, { id: 'ai-extra', build: () => aiProject().p }, { id: 'gke-extra', build: () => gkeProject().p }, { id: 'aws-extra', build: () => awsProject().p }, { id: 'aws-compute-extra', build: () => awsComputeProject().p }]
  for (const t of builds) {
    for (const mode of ['root', 'child'] as const) {
      const p = t.build()
      p.settings.projectId = 'example-project'
      p.settings.orgId = '123456789012'
      p.settings.billingAccount = '012345-6789AB-CDEF01'
      p.settings.githubOwner = 'my-org'
      p.settings.includeProvider = mode === 'root'
      const dir = join(out!, `${t.id}-${mode}`)
      mkdirSync(dir, { recursive: true })
      for (const f of generate(p)) writeFileSync(join(dir, f.path), f.content)
    }
  }
})
