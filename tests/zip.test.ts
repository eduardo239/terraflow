import { crc32 as nodeCrc } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { crc32, zip } from '../src/core/zip'

describe('zip', () => {
  it('computes standard CRC-32', () => {
    const data = new TextEncoder().encode('The quick brown fox — çã')
    expect(crc32(data)).toBe(nodeCrc(data))
  })
  it('writes a readable archive', () => {
    const z = zip([{ path: 'mod/main.tf', content: 'a' }, { path: 'mod/README.md', content: 'ção' }])
    const v = new DataView(z.buffer)
    expect(v.getUint32(0, true)).toBe(0x04034b50)
    const eocd = z.length - 22
    expect(v.getUint32(eocd, true)).toBe(0x06054b50)
    expect(v.getUint16(eocd + 10, true)).toBe(2)
  })
  it('refuses path traversal', () => {
    expect(() => zip([{ path: '../x', content: '' }])).toThrow()
    expect(() => zip([{ path: '/etc/x', content: '' }])).toThrow()
  })
})
