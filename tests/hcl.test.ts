import { describe, expect, it } from 'vitest'
import { attr, block, blank, heredoc, quote, render } from '../src/core/hcl'

describe('quote', () => {
  it('escapes quotes, backslashes and control characters', () => {
    expect(quote('a "b" \\ c')).toBe('"a \\"b\\" \\\\ c"')
    expect(quote('l1\nl2\tx\r')).toBe('"l1\\nl2\\tx\\r"')
    expect(quote('\u0001')).toBe('"\\u0001"')
  })
  it('never lets input start an interpolation or directive', () => {
    expect(quote('${file("/etc/passwd")}')).toBe('"$${file(\\"/etc/passwd\\")}"')
    expect(quote('%{ for x in y }')).toBe('"%%{ for x in y }"')
    expect(quote('cost $5 and 10%')).toBe('"cost $5 and 10%"')
  })
  it('cannot break out of the string', () => {
    const s = quote('"\n}\nresource "x" "y" {')
    expect(s.startsWith('"') && s.endsWith('"')).toBe(true)
    expect(s.slice(1, -1)).not.toMatch(/(^|[^\\])"/)
  })
})

describe('heredoc', () => {
  it('escapes template sequences and picks a free delimiter', () => {
    const h = heredoc('echo ${HOME}\nEOT\necho %{x}', '  ')
    expect(h).toContain('$${HOME}')
    expect(h).toContain('%%{x}')
    expect(h.startsWith('<<-EOT1\n')).toBe(true)
    expect(h.endsWith('\n  EOT1')).toBe(true)
  })
})

describe('render', () => {
  it('aligns consecutive attributes like terraform fmt', () => {
    const out = render([block('resource', ['a', 'b'], [attr('name', '"x"'), attr('machine_type', '"y"'), blank, block('boot_disk', [], [])])])
    expect(out).toBe('resource "a" "b" {\n  name         = "x"\n  machine_type = "y"\n\n  boot_disk {}\n}')
  })
})
