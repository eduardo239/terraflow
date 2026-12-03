export interface Cidr { start: number; end: number; prefix: number; hostBits: boolean }

/** Parses an IPv4 CIDR. Returns null when invalid. */
export function parseCidr(s: string): Cidr | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(s.trim())
  if (!m) return null
  const oct = m.slice(1, 5).map(Number)
  const prefix = Number(m[5])
  if (oct.some((o) => o > 255) || prefix > 32) return null
  const ip = ((oct[0] << 24) >>> 0) + (oct[1] << 16) + (oct[2] << 8) + oct[3]
  const size = 2 ** (32 - prefix)
  const start = Math.floor(ip / size) * size
  return { start, end: start + size - 1, prefix, hostBits: start !== ip }
}

export function overlaps(a: Cidr, b: Cidr): boolean {
  return a.start <= b.end && b.start <= a.end
}

export function formatIp(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
}

/** IPv6 ranges are accepted as-is (only `::/0`-style syntax is checked). */
export function looksLikeIpv6Cidr(s: string): boolean {
  return /^[0-9a-fA-F:]+\/\d{1,3}$/.test(s) && s.includes(':')
}
