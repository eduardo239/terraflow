import type { BlockItem, Issue, ResourceDef } from '../types'
import { descriptionField, nameField, projectField, regionField } from './common'

/** Private ASNs accepted by Cloud Router (plus Google's 16550 for Partner Interconnect). */
export function validAsn(n: number): boolean {
  return n === 16550 || (n >= 64512 && n <= 65534) || (n >= 4200000000 && n <= 4294967294)
}

export const router: ResourceDef = {
  type: 'google_compute_router',
  label: { pt: 'Cloud Router', en: 'Cloud Router' },
  short: 'Router',
  description: { pt: 'Roteador regional da VPC. Necessário para Cloud NAT, VPN de alta disponibilidade e Interconnect (BGP).', en: 'Regional VPC router. Required by Cloud NAT, HA VPN and Interconnect (BGP).' },
  icon: 'router',
  color: '#7e57c2',
  lane: 'router',
  prefix: 'router',
  docs: 'compute_router',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome do roteador no GCP.', en: 'Router name in GCP.' }),
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true },
    regionField,
    descriptionField,
    {
      attr: 'bgp',
      kind: 'block',
      label: { pt: 'BGP', en: 'BGP' },
      help: { pt: 'Só para VPN/Interconnect. Cloud NAT não precisa de BGP.', en: 'Only for VPN/Interconnect. Cloud NAT does not need BGP.' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'asn', kind: 'number', label: { pt: 'ASN', en: 'ASN' }, help: { pt: 'ASN privado: 64512–65534 ou 4200000000–4294967294.', en: 'Private ASN: 64512–65534 or 4200000000–4294967294.' }, required: true, integer: true, default: 64514, min: 1, max: 4294967294 },
        { attr: 'advertise_mode', kind: 'enum', label: { pt: 'Modo de anúncio', en: 'Advertise mode' }, options: ['DEFAULT', 'CUSTOM'], default: 'DEFAULT' },
        { attr: 'advertised_groups', kind: 'list', label: { pt: 'Grupos anunciados', en: 'Advertised groups' }, suggestions: ['ALL_SUBNETS'], help: { pt: 'Só no modo CUSTOM.', en: 'CUSTOM mode only.' } },
        {
          attr: 'advertised_ip_ranges',
          kind: 'block',
          label: { pt: 'Faixas anunciadas', en: 'Advertised ranges' },
          help: { pt: 'Só no modo CUSTOM.', en: 'CUSTOM mode only.' },
          fields: [
            { attr: 'range', kind: 'string', label: { pt: 'Faixa CIDR', en: 'CIDR range' }, placeholder: '10.0.0.0/8', required: true, cidr: true },
            { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
          ],
        },
        { attr: 'keepalive_interval', kind: 'number', label: { pt: 'Keepalive (s)', en: 'Keepalive (s)' }, min: 20, max: 60, integer: true, advanced: true },
      ],
    },
    { attr: 'encrypted_interconnect_router', kind: 'bool', label: { pt: 'Para Interconnect criptografado (HA VPN sobre Interconnect)', en: 'For encrypted Interconnect (HA VPN over Interconnect)' }, advanced: true },
    projectField,
  ],
  outputs: [
    { name: 'id', expr: 'id', description: { pt: 'ID do roteador', en: 'Router ID' } },
    { name: 'self_link', expr: 'self_link', description: { pt: 'URI do roteador', en: 'Router URI' } },
  ],
  summary: (v) => {
    const bgp = (v.bgp as BlockItem[] | undefined)?.[0]
    const region = typeof v.region === 'string' ? v.region : 'var.region'
    return bgp && typeof bgp.asn === 'number' ? `${region} · ASN ${bgp.asn}` : region
  },
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const bgp = (v.bgp as BlockItem[] | undefined)?.[0]
    if (!bgp) return out
    if (typeof bgp.asn === 'number' && !validAsn(bgp.asn)) {
      out.push({ severity: 'error', path: 'bgp.0.asn', msg: { pt: 'Use um ASN privado (64512–65534 ou 4200000000–4294967294) ou 16550.', en: 'Use a private ASN (64512–65534 or 4200000000–4294967294) or 16550.' } })
    }
    const custom = bgp.advertise_mode === 'CUSTOM'
    const hasCustom = ((bgp.advertised_groups as string[] | undefined) ?? []).length > 0 || ((bgp.advertised_ip_ranges as BlockItem[] | undefined) ?? []).length > 0
    if (!custom && hasCustom) {
      out.push({ severity: 'error', path: 'bgp.0.advertise_mode', msg: { pt: 'Grupos e faixas anunciadas exigem o modo CUSTOM.', en: 'Advertised groups and ranges require CUSTOM mode.' } })
    }
    if (custom && !hasCustom) {
      out.push({ severity: 'warning', path: 'bgp.0.advertise_mode', msg: { pt: 'Modo CUSTOM sem grupos nem faixas não anuncia nada.', en: 'CUSTOM mode with no groups or ranges advertises nothing.' } })
    }
    return out
  },
}
