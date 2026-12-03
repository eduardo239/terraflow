import type { BlockItem, ResourceDef } from '../types'
import { descriptionField, nameField, projectField } from './common'

export const subnetwork: ResourceDef = {
  type: 'google_compute_subnetwork',
  label: { pt: 'Sub-rede', en: 'Subnetwork' },
  short: 'Subnet',
  description: { pt: 'Faixa de IPs regional dentro de uma VPC.', en: 'Regional IP range inside a VPC.' },
  icon: 'subnet',
  color: '#0f9d58',
  lane: 'subnet',
  prefix: 'subnet',
  docs: 'compute_subnetwork',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome da sub-rede no GCP.', en: 'Subnetwork name in GCP.' }),
    {
      attr: 'network',
      kind: 'ref',
      label: { pt: 'Rede VPC', en: 'VPC network' },
      targets: ['google_compute_network'],
      output: 'id',
      required: true,
    },
    {
      attr: 'ip_cidr_range',
      kind: 'string',
      label: { pt: 'Faixa CIDR', en: 'CIDR range' },
      help: { pt: 'Faixa IPv4 primária, ex.: 10.10.0.0/24.', en: 'Primary IPv4 range, e.g. 10.10.0.0/24.' },
      placeholder: '10.10.0.0/24',
      required: true,
      cidr: true,
    },
    {
      attr: 'region',
      kind: 'string',
      label: { pt: 'Região', en: 'Region' },
      default: { $var: 'region' },
      vars: ['region'],
      suggestions: ['us-central1', 'us-east1', 'southamerica-east1', 'europe-west1', 'asia-southeast1'],
    },
    {
      attr: 'private_ip_google_access',
      kind: 'bool',
      label: { pt: 'Acesso privado às APIs do Google', en: 'Private Google Access' },
      help: { pt: 'VMs sem IP externo alcançam APIs do Google.', en: 'VMs without external IP can reach Google APIs.' },
      default: true,
    },
    descriptionField,
    {
      attr: 'stack_type',
      kind: 'enum',
      label: { pt: 'Pilha IP', en: 'IP stack' },
      options: ['IPV4_ONLY', 'IPV4_IPV6'],
      advanced: true,
    },
    {
      attr: 'secondary_ip_range',
      kind: 'block',
      label: { pt: 'Faixas secundárias', en: 'Secondary ranges' },
      help: { pt: 'Usadas por exemplo para pods e serviços do GKE.', en: 'Used e.g. for GKE pods and services.' },
      fields: [
        { attr: 'range_name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$', msg: { pt: 'Padrão RFC 1035.', en: 'RFC 1035 pattern.' } } },
        { attr: 'ip_cidr_range', kind: 'string', label: { pt: 'Faixa CIDR', en: 'CIDR range' }, placeholder: '10.20.0.0/16', required: true, cidr: true },
      ],
    },
    {
      attr: 'log_config',
      kind: 'block',
      label: { pt: 'Logs de fluxo (VPC Flow Logs)', en: 'VPC Flow Logs' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'aggregation_interval', kind: 'enum', label: { pt: 'Intervalo de agregação', en: 'Aggregation interval' }, options: ['INTERVAL_5_SEC', 'INTERVAL_30_SEC', 'INTERVAL_1_MIN', 'INTERVAL_5_MIN', 'INTERVAL_10_MIN', 'INTERVAL_15_MIN'], default: 'INTERVAL_5_SEC' },
        { attr: 'flow_sampling', kind: 'number', label: { pt: 'Amostragem (0–1)', en: 'Sampling (0–1)' }, min: 0, max: 1, default: 0.5 },
        { attr: 'metadata', kind: 'enum', label: { pt: 'Metadados', en: 'Metadata' }, options: ['INCLUDE_ALL_METADATA', 'EXCLUDE_ALL_METADATA', 'CUSTOM_METADATA'], default: 'INCLUDE_ALL_METADATA' },
      ],
    },
    projectField,
  ],
  outputs: [
    { name: 'id', expr: 'id', description: { pt: 'ID da sub-rede', en: 'Subnetwork ID' } },
    { name: 'self_link', expr: 'self_link', description: { pt: 'URI da sub-rede', en: 'Subnetwork URI' } },
    { name: 'gateway_address', expr: 'gateway_address', description: { pt: 'Gateway da sub-rede', en: 'Subnetwork gateway' } },
  ],
  summary: (v) => {
    const extra = (v.secondary_ip_range as BlockItem[] | undefined)?.length
    return [typeof v.ip_cidr_range === 'string' && v.ip_cidr_range ? v.ip_cidr_range : '—', extra ? `+${extra}` : ''].filter(Boolean).join(' ')
  },
}
