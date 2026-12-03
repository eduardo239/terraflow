import type { BlockItem, FieldDef, Issue, ResourceDef } from '../types'
import { descriptionField, nameField, NETWORK_TAG, projectField } from './common'

const PROTOCOLS = ['tcp', 'udp', 'icmp', 'esp', 'ah', 'sctp', 'ipip', 'all']
const PORT = { re: '^\\d{1,5}(-\\d{1,5})?$', msg: { pt: 'Porta (80) ou intervalo (8000-8080).', en: 'Port (80) or range (8000-8080).' } }

const rule = (attr: 'allow' | 'deny', label: FieldDef['label']): FieldDef => ({
  attr,
  kind: 'block',
  label,
  fields: [
    { attr: 'protocol', kind: 'string', label: { pt: 'Protocolo', en: 'Protocol' }, required: true, suggestions: PROTOCOLS, default: 'tcp', help: { pt: 'tcp, udp, icmp, esp, ah, sctp, ipip, all ou número IP.', en: 'tcp, udp, icmp, esp, ah, sctp, ipip, all or IP protocol number.' } },
    { attr: 'ports', kind: 'list', label: { pt: 'Portas', en: 'Ports' }, placeholder: '22, 80, 8000-8080', itemPattern: PORT, help: { pt: 'Só para tcp, udp e sctp. Vazio = todas.', en: 'Only for tcp, udp and sctp. Empty = all.' } },
  ],
})

const OPEN = ['0.0.0.0/0', '::/0']
const SENSITIVE: Record<string, string> = { '22': 'SSH', '3389': 'RDP', '3306': 'MySQL', '5432': 'PostgreSQL', '6379': 'Redis', '27017': 'MongoDB' }

function portHits(port: string, sensitive: string): boolean {
  const [a, b] = port.split('-').map(Number)
  const p = Number(sensitive)
  return b === undefined ? a === p : a <= p && p <= b
}

export const firewall: ResourceDef = {
  type: 'google_compute_firewall',
  label: { pt: 'Regra de firewall', en: 'Firewall rule' },
  short: 'Firewall',
  description: { pt: 'Permite ou bloqueia tráfego de/para instâncias da VPC.', en: 'Allows or denies traffic to/from VPC instances.' },
  icon: 'firewall',
  color: '#ea4335',
  lane: 'security',
  prefix: 'fw',
  docs: 'compute_firewall',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome da regra no GCP.', en: 'Rule name in GCP.' }),
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true },
    { attr: 'direction', kind: 'enum', label: { pt: 'Direção', en: 'Direction' }, options: ['INGRESS', 'EGRESS'], default: 'INGRESS' },
    { attr: 'priority', kind: 'number', label: { pt: 'Prioridade', en: 'Priority' }, help: { pt: '0 (maior) a 65535. Padrão 1000.', en: '0 (highest) to 65535. Default 1000.' }, min: 0, max: 65535, integer: true, default: 1000 },
    rule('allow', { pt: 'Permitir', en: 'Allow' }),
    rule('deny', { pt: 'Bloquear', en: 'Deny' }),
    { attr: 'source_ranges', kind: 'list', label: { pt: 'Faixas de origem', en: 'Source ranges' }, placeholder: '10.0.0.0/8', cidr: true, help: { pt: 'CIDRs de origem (entrada).', en: 'Source CIDRs (ingress).' } },
    { attr: 'source_tags', kind: 'list', label: { pt: 'Tags de origem', en: 'Source tags' }, itemPattern: NETWORK_TAG },
    { attr: 'target_tags', kind: 'list', label: { pt: 'Tags de destino', en: 'Target tags' }, itemPattern: NETWORK_TAG, help: { pt: 'Aplica só às VMs com estas tags. Vazio = todas as VMs da rede.', en: 'Applies only to VMs with these tags. Empty = every VM in the network.' } },
    { attr: 'destination_ranges', kind: 'list', label: { pt: 'Faixas de destino', en: 'Destination ranges' }, cidr: true, advanced: true, help: { pt: 'CIDRs de destino (saída).', en: 'Destination CIDRs (egress).' } },
    descriptionField,
    { attr: 'disabled', kind: 'bool', label: { pt: 'Desativada', en: 'Disabled' }, advanced: true },
    {
      attr: 'log_config',
      kind: 'block',
      label: { pt: 'Logs de firewall', en: 'Firewall logging' },
      max: 1,
      advanced: true,
      fields: [{ attr: 'metadata', kind: 'enum', label: { pt: 'Metadados', en: 'Metadata' }, options: ['INCLUDE_ALL_METADATA', 'EXCLUDE_ALL_METADATA'], default: 'EXCLUDE_ALL_METADATA', required: true }],
    },
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da regra', en: 'Rule ID' } }],
  summary: (v) => {
    const fmt = (b: BlockItem) => `${b.protocol ?? '?'}${Array.isArray(b.ports) && b.ports.length ? ':' + (b.ports as string[]).join(',') : ''}`
    const allow = ((v.allow as BlockItem[] | undefined) ?? []).map(fmt)
    const deny = ((v.deny as BlockItem[] | undefined) ?? []).map(fmt)
    const dir = v.direction === 'EGRESS' ? '↑' : '↓'
    return [dir, allow.length ? `allow ${allow.join(' ')}` : '', deny.length ? `deny ${deny.join(' ')}` : ''].filter(Boolean).join(' ')
  },
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const allow = (v.allow as BlockItem[] | undefined) ?? []
    const deny = (v.deny as BlockItem[] | undefined) ?? []
    if (!allow.length && !deny.length) {
      out.push({ severity: 'error', path: 'allow', msg: { pt: 'Defina ao menos um bloco "Permitir" ou "Bloquear".', en: 'Define at least one "Allow" or "Deny" block.' } })
    }
    if (allow.length && deny.length) {
      out.push({ severity: 'error', path: 'deny', msg: { pt: 'Uma regra não pode ter "Permitir" e "Bloquear" ao mesmo tempo.', en: 'A rule cannot have both "Allow" and "Deny".' } })
    }
    const egress = v.direction === 'EGRESS'
    const src = (v.source_ranges as string[] | undefined) ?? []
    const dst = (v.destination_ranges as string[] | undefined) ?? []
    if (egress && (src.length || ((v.source_tags as string[] | undefined) ?? []).length)) {
      out.push({ severity: 'error', path: 'source_ranges', msg: { pt: 'Regras de saída (EGRESS) usam faixas de destino, não de origem.', en: 'Egress rules use destination ranges, not source ranges.' } })
    }
    if (!egress && dst.length && !src.length) {
      out.push({ severity: 'warning', path: 'destination_ranges', msg: { pt: 'Regras de entrada normalmente definem faixas de origem.', en: 'Ingress rules usually define source ranges.' } })
    }
    if (!egress && src.some((r) => OPEN.includes(r))) {
      for (const b of allow) {
        const proto = String(b.protocol ?? '')
        const ports = (b.ports as string[] | undefined) ?? []
        const exposed = Object.entries(SENSITIVE).filter(([p]) => (proto === 'tcp' || proto === 'all') && (!ports.length || ports.some((x) => portHits(x, p))))
        if (exposed.length) {
          out.push({ severity: 'warning', path: 'source_ranges', msg: { pt: `Expõe ${exposed.map(([, n]) => n).join(', ')} para a internet (0.0.0.0/0). Prefira IAP (35.235.240.0/20) ou faixas restritas.`, en: `Exposes ${exposed.map(([, n]) => n).join(', ')} to the internet (0.0.0.0/0). Prefer IAP (35.235.240.0/20) or narrow ranges.` } })
        }
      }
    }
    for (const [kind, blk, i] of [...allow.map((b, i) => ['allow', b, i] as const), ...deny.map((b, i) => ['deny', b, i] as const)]) {
      const ports = (blk.ports as string[] | undefined) ?? []
      if (ports.length && !['tcp', 'udp', 'sctp'].includes(String(blk.protocol))) {
        out.push({ severity: 'error', path: `${kind}.${i}.ports`, msg: { pt: 'Portas só podem ser usadas com tcp, udp ou sctp.', en: 'Ports can only be used with tcp, udp or sctp.' } })
      }
      for (const p of ports) {
        const [a, z] = p.split('-').map(Number)
        if (a > 65535 || (z !== undefined && (z > 65535 || z < a))) out.push({ severity: 'error', path: `${kind}.${i}.ports`, msg: { pt: `Porta inválida: ${p}.`, en: `Invalid port: ${p}.` } })
      }
    }
    return out
  },
}
