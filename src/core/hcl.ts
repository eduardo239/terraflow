/**
 * Minimal HCL writer producing `terraform fmt`-stable output. Every user-provided
 * string goes through `quote()` / `heredoc()`, which escape template sequences, so
 * values can never inject expressions or break out of a string.
 */

export type Node =
  | { t: 'attr'; key: string; expr: string }
  | { t: 'block'; type: string; labels: string[]; body: Node[] }
  | { t: 'blank' }
  | { t: 'comment'; text: string }

export const attr = (key: string, expr: string): Node => ({ t: 'attr', key, expr })
export const block = (type: string, labels: string[], body: Node[]): Node => ({ t: 'block', type, labels, body })
export const blank: Node = { t: 'blank' }
export const comment = (text: string): Node => ({ t: 'comment', text })

const IDENT = /^[A-Za-z_][A-Za-z0-9_-]*$/

export function isIdent(s: string): boolean {
  return IDENT.test(s)
}

/** Quoted HCL string literal. `${` and `%{` are escaped so input is never interpolated. */
export function quote(s: string): string {
  let out = '"'
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    const code = s.charCodeAt(i)
    if (c === '\\') out += '\\\\'
    else if (c === '"') out += '\\"'
    else if (c === '\n') out += '\\n'
    else if (c === '\r') out += '\\r'
    else if (c === '\t') out += '\\t'
    else if ((c === '$' || c === '%') && s[i + 1] === '{') out += c + c
    else if (code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029) out += '\\u' + code.toString(16).padStart(4, '0')
    else out += c
  }
  return out + '"'
}

/** Indented heredoc for multi-line text (startup scripts). */
export function heredoc(s: string, indent: string): string {
  const text = s.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  let tag = 'EOT'
  for (let i = 1; text.split('\n').some((l) => l.trim() === tag); i++) tag = `EOT${i}`
  const body = text
    .split('\n')
    .map((l) => l.replace(/([$%])\{/g, '$1$1{').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ''))
    .map((l) => (l ? indent + '  ' + l : ''))
    .join('\n')
  return `<<-${tag}\n${body}\n${indent}${tag}`
}

export function list(items: string[]): string {
  return `[${items.join(', ')}]`
}

export function object(entries: [string, string][]): string {
  if (!entries.length) return '{}'
  return `{ ${entries.map(([k, v]) => `${isIdent(k) ? k : quote(k)} = ${v}`).join(', ')} }`
}

/** Renders nodes. Consecutive single-line attributes get their `=` aligned, like `terraform fmt`. */
export function render(nodes: Node[], depth = 0): string {
  const pad = '  '.repeat(depth)
  const lines: string[] = []
  let group: { key: string; expr: string }[] = []
  const flush = () => {
    if (!group.length) return
    const w = Math.max(...group.map((a) => a.key.length))
    for (const a of group) lines.push(`${pad}${a.key.padEnd(w)} = ${a.expr}`)
    group = []
  }
  for (const n of nodes) {
    if (n.t === 'attr') {
      // Like `terraform fmt`: a heredoc stays in the alignment group, while a multi-line
      // object or list ends it and is written unaligned.
      if (n.expr.includes('\n') && !n.expr.startsWith('<<')) {
        flush()
        lines.push(`${pad}${n.key} = ${n.expr}`)
        continue
      }
      group.push({ key: n.key, expr: n.expr })
      continue
    }
    flush()
    if (n.t === 'blank') lines.push('')
    else if (n.t === 'comment') lines.push(...n.text.split('\n').map((l) => `${pad}# ${l}`.trimEnd()))
    else {
      const head = [n.type, ...n.labels.map(quote)].join(' ')
      if (!n.body.length) lines.push(`${pad}${head} {}`)
      else lines.push(`${pad}${head} {`, render(n.body, depth + 1), `${pad}}`)
    }
  }
  flush()
  return lines.join('\n')
}

/** Joins top-level blocks with a blank line between them. */
export function file(nodes: Node[]): string {
  return nodes.map((n) => render([n])).join('\n\n') + '\n'
}
