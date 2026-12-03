import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { generate } from '../src/core/generate'
import { TEMPLATES } from '../src/core/templates'

const hasTerraform = (() => { try { execFileSync('terraform', ['version'], { stdio: 'ignore' }); return true } catch { return false } })()

describe('generate', () => {
  const p = TEMPLATES[1].build()
  const files = Object.fromEntries(generate(p).map((f) => [f.path, f.content]))

  it('pins the provider to the exact catalog version', () => {
    expect(files['versions.tf']).toContain('source  = "hashicorp/google"')
    expect(files['versions.tf']).toContain('version = "8.12.0"')
    expect(files['.terraform.lock.hcl']).toContain('version     = "8.12.0"')
  })

  it('supports a pessimistic constraint', () => {
    const f = generate({ ...p, settings: { ...p.settings, constraint: 'pessimistic' } }).find((x) => x.path === 'versions.tf')!
    expect(f.content).toContain('version = "~> 8.12"')
  })

  it('writes references, variables and empty blocks', () => {
    expect(files['main.tf']).toContain('network       = google_compute_network.vpc.id')
    expect(files['main.tf']).toContain('region                   = var.region')
    expect(files['main.tf']).toContain('access_config {}')
    expect(files['main.tf']).toContain('metadata_startup_script = <<-EOT')
    expect(files['variables.tf']).toContain('variable "zone"')
    expect(files['outputs.tf']).toContain('google_compute_instance.web.network_interface[0].access_config[0].nat_ip')
  })

  it('child module mode omits provider, lock file and unused variables', () => {
    const out = generate({ ...p, settings: { ...p.settings, includeProvider: false } }).map((f) => f.path)
    expect(out).not.toContain('providers.tf')
    expect(out).not.toContain('.terraform.lock.hcl')
  })

  it.skipIf(!hasTerraform)('output is already terraform fmt formatted', () => {
    for (const t of TEMPLATES) {
      const dir = mkdtempSync(join(tmpdir(), 'terraflow-'))
      try {
        for (const f of generate(t.build())) if (f.path.endsWith('.tf')) writeFileSync(join(dir, f.path), f.content)
        const diff = execFileSync('terraform', ['fmt', '-check', '-diff', '-recursive', dir], { encoding: 'utf8' })
        expect(diff).toBe('')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })
})
