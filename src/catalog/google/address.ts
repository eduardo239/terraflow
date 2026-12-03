import { isRef, type Issue, type ResourceDef } from '../types'
import { descriptionField, IPV4, ipInCidr, labelsField, nameField, projectField, regionField, sameRegion, target } from './common'

const internal = (v: Record<string, unknown>) => v.address_type === 'INTERNAL'

export const address: ResourceDef = {
  type: 'google_compute_address',
  label: { pt: 'Endereço IP regional', en: 'Regional IP address' },
  short: 'IP',
  description: { pt: 'IP estático regional: externo (VMs, Cloud NAT) ou interno reservado numa sub-rede (endpoints PSC, VMs).', en: 'Regional static IP: external (VMs, Cloud NAT) or internal, reserved in a subnet (PSC endpoints, VMs).' },
  icon: 'address',
  color: '#5c6bc0',
  lane: 'address',
  prefix: 'ip',
  docs: 'compute_address',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome do endereço no GCP.', en: 'Address name in GCP.' }),
    {
      attr: 'address_type',
      kind: 'enum',
      label: { pt: 'Tipo', en: 'Type' },
      help: { pt: 'EXTERNAL = IP público. INTERNAL = IP privado de uma sub-rede.', en: 'EXTERNAL = public IP. INTERNAL = private IP from a subnet.' },
      options: ['EXTERNAL', 'INTERNAL'],
      default: 'EXTERNAL',
    },
    regionField,
    { attr: 'subnetwork', kind: 'ref', label: { pt: 'Sub-rede', en: 'Subnetwork' }, targets: ['google_compute_subnetwork'], output: 'id', help: { pt: 'Obrigatória para endereços internos.', en: 'Required for internal addresses.' } },
    { attr: 'address', kind: 'string', label: { pt: 'IP fixo', en: 'Specific IP' }, placeholder: '10.10.0.5', pattern: IPV4, help: { pt: 'Vazio = o GCP escolhe um IP livre.', en: 'Empty = GCP picks a free IP.' } },
    descriptionField,
    {
      attr: 'network_tier',
      kind: 'enum',
      label: { pt: 'Nível de rede', en: 'Network tier' },
      help: { pt: 'Só para endereços externos.', en: 'External addresses only.' },
      options: ['PREMIUM', 'STANDARD'],
      advanced: true,
    },
    {
      attr: 'purpose',
      kind: 'enum',
      label: { pt: 'Finalidade', en: 'Purpose' },
      help: { pt: 'Para endereços internos. Vazio = GCE_ENDPOINT (VMs, endpoints PSC).', en: 'For internal addresses. Empty = GCE_ENDPOINT (VMs, PSC endpoints).' },
      options: ['GCE_ENDPOINT', 'SHARED_LOADBALANCER_VIP', 'DNS_RESOLVER', 'VPC_PEERING', 'IPSEC_INTERCONNECT', 'PRIVATE_SERVICE_CONNECT'],
      advanced: true,
    },
    labelsField,
    projectField,
  ],
  outputs: [
    { name: 'address', expr: 'address', description: { pt: 'Endereço IP', en: 'IP address' } },
    { name: 'self_link', expr: 'self_link', description: { pt: 'URI do endereço', en: 'Address URI' } },
  ],
  summary: (v) => `${internal(v) ? 'INTERNAL' : 'EXTERNAL'} · ${typeof v.address === 'string' && v.address ? v.address : 'auto'}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const sub = target(ctx, v.subnetwork)
    if (internal(v)) {
      if (!isRef(v.subnetwork) && !['VPC_PEERING', 'IPSEC_INTERCONNECT'].includes(String(v.purpose))) {
        out.push({ severity: 'error', path: 'subnetwork', msg: { pt: 'Endereço interno precisa de uma sub-rede.', en: 'An internal address needs a subnetwork.' } })
      }
      if (v.network_tier) out.push({ severity: 'error', path: 'network_tier', msg: { pt: 'Nível de rede só vale para endereços externos.', en: 'Network tier only applies to external addresses.' } })
    } else {
      if (isRef(v.subnetwork)) out.push({ severity: 'error', path: 'subnetwork', msg: { pt: 'Endereços externos não usam sub-rede. Mude o tipo para INTERNAL ou remova a sub-rede.', en: 'External addresses do not use a subnetwork. Switch type to INTERNAL or remove the subnetwork.' } })
      if (v.purpose) out.push({ severity: 'error', path: 'purpose', msg: { pt: 'Finalidade só vale para endereços internos.', en: 'Purpose only applies to internal addresses.' } })
    }
    if (sub && !sameRegion(v.region, sub.values.region)) {
      out.push({ severity: 'error', path: 'region', msg: { pt: `A sub-rede ${sub.name} está em outra região.`, en: `Subnetwork ${sub.name} is in another region.` } })
    }
    if (sub && typeof v.address === 'string' && typeof sub.values.ip_cidr_range === 'string' && ipInCidr(v.address, sub.values.ip_cidr_range) === false) {
      out.push({ severity: 'error', path: 'address', msg: { pt: `${v.address} está fora da faixa ${sub.values.ip_cidr_range} da sub-rede.`, en: `${v.address} is outside the subnet range ${sub.values.ip_cidr_range}.` } })
    }
    return out
  },
}
