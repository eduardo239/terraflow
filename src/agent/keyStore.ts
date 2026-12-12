/**
 * The user's Anthropic API key.
 *
 * - By default it lives only in memory and is gone when the tab closes.
 * - Optionally it is kept in localStorage, encrypted with AES-GCM under a key
 *   derived from a passphrase (PBKDF2-SHA256). That protects a copied disk or
 *   profile; it does not protect against script running in the page, which is
 *   why the CSP and the no-innerHTML rule matter more.
 * - It is never part of the project, its JSON export or the .zip.
 */

const STORAGE_KEY = 'terraflow-agent-key'
const ITERATIONS = 600_000
export const KEY_FORMAT = /^sk-ant-[A-Za-z0-9_-]{20,300}$/

let memoryKey: string | null = null
const listeners = new Set<() => void>()

export interface KVStorage {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}

function browserStorage(): KVStorage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

function notify() {
  listeners.forEach((fn) => fn())
}

export function subscribeKey(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function getKey(): string | null {
  return memoryKey
}

export function setKey(key: string) {
  const k = key.trim()
  if (!KEY_FORMAT.test(k)) throw new Error('invalid key format')
  memoryKey = k
  notify()
}

/** Clears the key from memory and from storage. */
export function forgetKey(storage: KVStorage | null = browserStorage()) {
  memoryKey = null
  try { storage?.removeItem(STORAGE_KEY) } catch { /* ignore */ }
  notify()
}

interface Sealed { v: 1; salt: string; iv: string; data: string }

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function derive(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export function hasSavedKey(storage: KVStorage | null = browserStorage()): boolean {
  try { return !!storage?.getItem(STORAGE_KEY) } catch { return false }
}

/**
 * Encrypts a key (by default the in-memory one) with the passphrase and stores it.
 * Passing the key lets the caller save before activating it, so a failure can still be shown.
 */
export async function saveKey(passphrase: string, storage: KVStorage | null = browserStorage(), key: string | null = memoryKey) {
  const plain = key?.trim()
  if (!plain) throw new Error('no key to save')
  if (!KEY_FORMAT.test(plain)) throw new Error('invalid key format')
  if (passphrase.length < 8) throw new Error('passphrase too short')
  if (!storage) throw new Error('storage unavailable')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const aes = await derive(passphrase, salt)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode(plain))
  const sealed: Sealed = { v: 1, salt: b64(salt), iv: b64(iv), data: b64(data) }
  storage.setItem(STORAGE_KEY, JSON.stringify(sealed))
}

/** Decrypts the stored key into memory. Returns false on a wrong passphrase or damaged data. */
export async function unlockKey(passphrase: string, storage: KVStorage | null = browserStorage()): Promise<boolean> {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    if (!raw) return false
    const s = JSON.parse(raw) as Sealed
    if (s.v !== 1) return false
    const key = await derive(passphrase, unb64(s.salt))
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv) }, key, unb64(s.data))
    setKey(new TextDecoder().decode(plain))
    return true
  } catch {
    return false
  }
}

/** Masked form for display: sk-ant-…abcd */
export function maskKey(k: string): string {
  return `sk-ant-…${k.slice(-4)}`
}
