import { useSyncExternalStore } from 'react'
import type { L10n, Lang } from '../catalog/types'
import { en } from './en'
import { pt, type Dict, type Key } from './pt'

export type { Key } from './pt'
export type Params = Record<string, string | number>

export const LOCALES: { id: Lang; label: string; short: string; bcp47: string }[] = [
  { id: 'pt', label: 'Português', short: 'PT', bcp47: 'pt-BR' },
  { id: 'en', label: 'English', short: 'EN', bcp47: 'en-US' },
]

const DICTS: Record<Lang, Dict> = { pt, en }
const STORAGE_KEY = 'terraflow-lang'

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('terranow-lang')
    if (saved === 'pt' || saved === 'en') return saved
  } catch { /* storage unavailable */ }
  const langs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []
  for (const l of langs) {
    const base = String(l).toLowerCase().slice(0, 2)
    if (base === 'pt' || base === 'en') return base
  }
  return 'en'
}

let current: Lang = detect()
const listeners = new Set<() => void>()

export function getLocale(): Lang {
  return current
}

export function intlLocale(): string {
  return LOCALES.find((l) => l.id === current)!.bcp47
}

export function setLocale(l: Lang) {
  if (l === current) return
  current = l
  try { localStorage.setItem(STORAGE_KEY, l) } catch { /* ignore */ }
  if (typeof document !== 'undefined') document.documentElement.lang = intlLocale()
  listeners.forEach((fn) => fn())
}

function interpolate(s: string, params?: Params): string {
  if (!params) return s
  return s.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = params[name]
    if (v === undefined) return m
    return typeof v === 'number' ? v.toLocaleString(intlLocale()) : v
  })
}

export function t(key: Key, params?: Params): string {
  return interpolate(DICTS[current][key] ?? pt[key] ?? key, params)
}

/** Picks the current language from a catalog string. */
export function l(s: L10n): string {
  return s[current] ?? s.en
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useLocale(): Lang {
  return useSyncExternalStore(subscribe, getLocale, getLocale)
}

if (typeof document !== 'undefined') document.documentElement.lang = intlLocale()
