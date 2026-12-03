import { describe, expect, it } from 'vitest'
import { PROVIDER_LIST } from '../src/catalog'
import type { FieldDef } from '../src/catalog/types'
import { en } from '../src/i18n/en'
import { pt } from '../src/i18n/pt'

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('i18n', () => {
  it('every language has the same placeholders', () => {
    for (const k of Object.keys(pt) as (keyof typeof pt)[]) expect(placeholders(en[k]), k).toEqual(placeholders(pt[k]))
  })
  it('catalog strings are translated', () => {
    const walk = (fields: FieldDef[]) => {
      for (const f of fields) {
        expect(f.label.pt && f.label.en, f.attr).toBeTruthy()
        if (f.help) expect(f.help.pt && f.help.en, f.attr).toBeTruthy()
        if (f.kind === 'block') walk(f.fields)
      }
    }
    for (const r of PROVIDER_LIST.flatMap((p) => p.resources)) walk(r.fields)
  })
})
