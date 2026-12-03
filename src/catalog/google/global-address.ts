import { isRef, type Issue, type ResourceDef } from '../types'
import { descriptionField, IPV4, ipInCidr, labelsField, nameField, projectField } from './common'

export const globalAddress: ResourceDef = {
  type: 'google_compute_global_address',
  label: { pt: 'Endereço IP global', en: 'Global IP address' },
  short: 'Global IP',
  description: { pt: 'IP global: externo (load balancers globais), endpoint PSC para APIs do Google ou faixa para acesso a serviços privados (VPC_PEERING).', en: 'Global IP: external (global load balancers), PSC endpoint for Google APIs, or a range for private services access (VPC_PEERING).' },
  icon: 'address',
  color: '#3949ab',
  lane: 'address',
  prefix: 'gip',
  docs: 'compute_global_address',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome do endereço no GCP.', en: 'Address name in GCP.' }),
    {
      attr: 'purpose',
      kind: 'enum',
      label: { pt: 'Finalidade', en: 'Purpose' },
      help: { pt: 'PRIVATE_SERVICE_CONNECT = endpoint PSC para APIs do Google. VPC_PEERING = faixa para Cloud SQL, Memorystore etc. Vazio = IP externo.', en: 'PRIVATE_SERVICE_CONNECT = PSC endpoint for Google APIs. VPC_PEERING = range for Cloud SQL, Memorystore, etc. Empty = external IP.' },
      options: ['PRIVATE_SERVICE_CONNECT', 'VPC_PEERING'],
    },
    { attr: 'address_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['EXTERNAL', 'INTERNAL'], help: { pt: 'Finalidade definida exige INTERNAL.', en: 'A purpose requires INTERNAL.' } },
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', help: { pt: 'Obrigatória para endereços internos.', en: 'Required for internal addresses.' } },
    { attr: 'address', kind: 'string', label: { pt: 'IP', en: 'IP' }, placeholder: '10.255.0.2', pattern: IPV4, help: { pt: 'PSC: obrigatório, fora das sub-redes da VPC. VPC_PEERING: início da faixa.', en: 'PSC: required, outside the VPC subnets. VPC_PEERING: start of the range.' } },
    { attr: 'prefix_length', kind: 'number', label: { pt: 'Tamanho do prefixo', en: 'Prefix length' }, min: 8, max: 29, integer: true, help: { pt: 'Só para VPC_PEERING, ex.: 16 (= /16).', en: 'VPC_PEERING only, e.g. 16 (= /16).' } },
    descriptionField,
    { attr: 'ip_version', kind: 'enum', label: { pt: 'Versão IP', en: 'IP version' }, options: ['IPV4', 'IPV6'], advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [
    { name: 'address', expr: 'address', description: { pt: 'Endereço IP', en: 'IP address' } },
    { name: 'self_link', expr: 'self_link', description: { pt: 'URI do endereço', en: 'Address URI' } },
  ],
  summary: (v) => {
    const kind = v.purpose === 'PRIVATE_SERVICE_CONNECT' ? 'PSC' : v.purpose === 'VPC_PEERING' ? 'PEERING' : (v.address_type ?? 'EXTERNAL')
    const ip = typeof v.address === 'string' && v.address ? v.address : 'auto'
    return `${kind} · ${ip}${typeof v.prefix_length === 'number' ? '/' + v.prefix_length : ''}`
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const purpose = v.purpose as string | undefined
    if (purpose && v.address_type !== 'INTERNAL') {
      out.push({ severity: 'error', path: 'address_type', msg: { pt: `${purpose} exige tipo INTERNAL.`, en: `${purpose} requires type INTERNAL.` } })
    }
    if ((purpose || v.address_type === 'INTERNAL') && !isRef(v.network)) {
      out.push({ severity: 'error', path: 'network', msg: { pt: 'Endereço interno precisa de uma rede VPC.', en: 'An internal address needs a VPC network.' } })
    }
    if (!purpose && v.address_type === 'INTERNAL') {
      out.push({ severity: 'error', path: 'purpose', msg: { pt: 'Endereço global interno precisa de finalidade (PRIVATE_SERVICE_CONNECT ou VPC_PEERING).', en: 'An internal global address needs a purpose (PRIVATE_SERVICE_CONNECT or VPC_PEERING).' } })
    }
    if (!purpose && v.address_type !== 'INTERNAL' && isRef(v.network)) {
      out.push({ severity: 'error', path: 'network', msg: { pt: 'Endereços externos não usam rede VPC.', en: 'External addresses do not use a VPC network.' } })
    }
    if (purpose === 'PRIVATE_SERVICE_CONNECT' && !v.address) {
      out.push({ severity: 'error', path: 'address', msg: { pt: 'Endpoint PSC precisa de um IP fixo, fora das sub-redes da VPC.', en: 'A PSC endpoint needs a specific IP, outside the VPC subnets.' } })
    }
    if (purpose === 'VPC_PEERING' && typeof v.prefix_length !== 'number') {
      out.push({ severity: 'error', path: 'prefix_length', msg: { pt: 'VPC_PEERING precisa do tamanho do prefixo.', en: 'VPC_PEERING needs a prefix length.' } })
    }
    if (purpose !== 'VPC_PEERING' && typeof v.prefix_length === 'number') {
      out.push({ severity: 'error', path: 'prefix_length', msg: { pt: 'Tamanho do prefixo só vale para VPC_PEERING.', en: 'Prefix length only applies to VPC_PEERING.' } })
    }
    // A PSC / peering range must not collide with subnets of the same VPC.
    if (purpose && isRef(v.network) && typeof v.address === 'string' && v.address) {
      const net = v.network.$ref
      const len = purpose === 'VPC_PEERING' && typeof v.prefix_length === 'number' ? v.prefix_length : 32
      for (const s of ctx.resources) {
        if (s.type !== 'google_compute_subnetwork' || !isRef(s.values.network) || s.values.network.$ref !== net || typeof s.values.ip_cidr_range !== 'string') continue
        const hit = len === 32 ? ipInCidr(v.address, s.values.ip_cidr_range) : ipInCidr(s.values.ip_cidr_range.split('/')[0], `${v.address}/${len}`) || ipInCidr(v.address, s.values.ip_cidr_range)
        if (hit) out.push({ severity: 'error', path: 'address', msg: { pt: `${v.address} colide com a sub-rede ${s.name} (${s.values.ip_cidr_range}).`, en: `${v.address} collides with subnet ${s.name} (${s.values.ip_cidr_range}).` } })
      }
    }
    return out
  },
}
