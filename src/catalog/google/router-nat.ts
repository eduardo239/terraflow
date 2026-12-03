import { isRef, isRefList, type BlockItem, type Issue, type ResourceDef } from '../types'
import { nameField, networkOfSubnet, projectField, regionField, sameRegion, target } from './common'

const ALL = 'ALL_SUBNETWORKS_ALL_IP_RANGES'
const LIST = 'LIST_OF_SUBNETWORKS'

export const routerNat: ResourceDef = {
  type: 'google_compute_router_nat',
  label: { pt: 'Cloud NAT', en: 'Cloud NAT' },
  short: 'NAT',
  description: { pt: 'Saída para a internet para VMs sem IP externo, configurada num Cloud Router.', en: 'Internet egress for VMs without external IPs, configured on a Cloud Router.' },
  icon: 'nat',
  color: '#00897b',
  lane: 'nat',
  prefix: 'nat',
  docs: 'compute_router_nat',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome do gateway NAT.', en: 'NAT gateway name.' }),
    { attr: 'router', kind: 'ref', label: { pt: 'Cloud Router', en: 'Cloud Router' }, targets: ['google_compute_router'], output: 'name', required: true },
    { ...regionField, help: { pt: 'Mesma região do Cloud Router.', en: 'Same region as the Cloud Router.' } },
    {
      attr: 'nat_ip_allocate_option',
      kind: 'enum',
      label: { pt: 'IPs de saída', en: 'Egress IPs' },
      help: { pt: 'AUTO_ONLY = o Google aloca IPs. MANUAL_ONLY = use IPs externos reservados (lista fixa para liberar em parceiros).', en: 'AUTO_ONLY = Google allocates IPs. MANUAL_ONLY = use reserved external IPs (fixed list to allowlist at partners).' },
      options: ['AUTO_ONLY', 'MANUAL_ONLY'],
      default: 'AUTO_ONLY',
    },
    { attr: 'nat_ips', kind: 'refs', label: { pt: 'Endereços IP externos', en: 'External IP addresses' }, targets: ['google_compute_address'], output: 'self_link', help: { pt: 'Só com MANUAL_ONLY.', en: 'MANUAL_ONLY only.' } },
    {
      attr: 'source_subnetwork_ip_ranges_to_nat',
      kind: 'enum',
      label: { pt: 'Sub-redes atendidas', en: 'Subnets served' },
      options: [ALL, 'ALL_SUBNETWORKS_ALL_PRIMARY_IP_RANGES', LIST],
      default: ALL,
      required: true,
    },
    {
      attr: 'subnetwork',
      kind: 'block',
      label: { pt: 'Sub-redes', en: 'Subnetworks' },
      help: { pt: 'Só com LIST_OF_SUBNETWORKS.', en: 'LIST_OF_SUBNETWORKS only.' },
      fields: [
        { attr: 'name', kind: 'ref', label: { pt: 'Sub-rede', en: 'Subnetwork' }, targets: ['google_compute_subnetwork'], output: 'id', required: true },
        { attr: 'source_ip_ranges_to_nat', kind: 'list', label: { pt: 'Faixas', en: 'Ranges' }, default: ['ALL_IP_RANGES'], suggestions: ['ALL_IP_RANGES', 'PRIMARY_IP_RANGE', 'LIST_OF_SECONDARY_IP_RANGES'], required: true },
        { attr: 'secondary_ip_range_names', kind: 'list', label: { pt: 'Faixas secundárias', en: 'Secondary ranges' }, help: { pt: 'Com LIST_OF_SECONDARY_IP_RANGES.', en: 'With LIST_OF_SECONDARY_IP_RANGES.' } },
      ],
    },
    {
      attr: 'log_config',
      kind: 'block',
      label: { pt: 'Logs do NAT', en: 'NAT logging' },
      max: 1,
      fields: [
        { attr: 'enable', kind: 'bool', label: { pt: 'Ativar', en: 'Enable' }, default: true, required: true },
        { attr: 'filter', kind: 'enum', label: { pt: 'Filtro', en: 'Filter' }, options: ['ERRORS_ONLY', 'TRANSLATIONS_ONLY', 'ALL'], default: 'ERRORS_ONLY', required: true },
      ],
    },
    { attr: 'min_ports_per_vm', kind: 'number', label: { pt: 'Portas mínimas por VM', en: 'Min ports per VM' }, help: { pt: 'Padrão 64. Com alocação dinâmica, potência de 2.', en: 'Default 64. With dynamic allocation, a power of 2.' }, min: 2, max: 65536, integer: true, advanced: true },
    { attr: 'max_ports_per_vm', kind: 'number', label: { pt: 'Portas máximas por VM', en: 'Max ports per VM' }, help: { pt: 'Só com alocação dinâmica.', en: 'Dynamic allocation only.' }, min: 64, max: 65536, integer: true, advanced: true },
    { attr: 'enable_dynamic_port_allocation', kind: 'bool', label: { pt: 'Alocação dinâmica de portas', en: 'Dynamic port allocation' }, advanced: true },
    { attr: 'enable_endpoint_independent_mapping', kind: 'bool', label: { pt: 'Mapeamento independente de endpoint', en: 'Endpoint-independent mapping' }, advanced: true },
    { attr: 'udp_idle_timeout_sec', kind: 'number', label: { pt: 'Timeout UDP (s)', en: 'UDP idle timeout (s)' }, min: 1, integer: true, advanced: true },
    { attr: 'tcp_established_idle_timeout_sec', kind: 'number', label: { pt: 'Timeout TCP estabelecido (s)', en: 'TCP established timeout (s)' }, min: 1, integer: true, advanced: true },
    { attr: 'tcp_transitory_idle_timeout_sec', kind: 'number', label: { pt: 'Timeout TCP transitório (s)', en: 'TCP transitory timeout (s)' }, min: 1, integer: true, advanced: true },
    { attr: 'icmp_idle_timeout_sec', kind: 'number', label: { pt: 'Timeout ICMP (s)', en: 'ICMP idle timeout (s)' }, min: 1, integer: true, advanced: true },
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do gateway NAT', en: 'NAT gateway ID' } }],
  summary: (v) => {
    const ips = isRefList(v.nat_ips) ? v.nat_ips.length : 0
    const subs = ((v.subnetwork as BlockItem[] | undefined) ?? []).length
    const scope = v.source_subnetwork_ip_ranges_to_nat === LIST ? `${subs} subnet${subs === 1 ? '' : 's'}` : 'all subnets'
    return `${v.nat_ip_allocate_option === 'MANUAL_ONLY' ? `${ips} IP` : 'auto IP'} · ${scope}`
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const ips = isRefList(v.nat_ips) ? v.nat_ips.filter(isRef) : []
    const manual = v.nat_ip_allocate_option === 'MANUAL_ONLY'
    if (manual && !ips.length) out.push({ severity: 'error', path: 'nat_ips', msg: { pt: 'MANUAL_ONLY precisa de ao menos um IP externo.', en: 'MANUAL_ONLY needs at least one external IP.' } })
    if (!manual && ips.length) out.push({ severity: 'error', path: 'nat_ips', msg: { pt: 'IPs manuais exigem MANUAL_ONLY.', en: 'Manual IPs require MANUAL_ONLY.' } })
    for (const ref of ips) {
      const ip = target(ctx, ref)
      if (!ip) continue
      if (ip.values.address_type === 'INTERNAL') out.push({ severity: 'error', path: 'nat_ips', msg: { pt: `${ip.name} é interno; Cloud NAT público usa IPs externos.`, en: `${ip.name} is internal; public Cloud NAT uses external IPs.` } })
      if (!sameRegion(v.region, ip.values.region)) out.push({ severity: 'error', path: 'nat_ips', msg: { pt: `${ip.name} está em outra região.`, en: `${ip.name} is in another region.` } })
    }

    const router = target(ctx, v.router)
    if (router && !sameRegion(v.region, router.values.region)) {
      out.push({ severity: 'error', path: 'region', msg: { pt: `O Cloud Router ${router.name} está em outra região.`, en: `Cloud Router ${router.name} is in another region.` } })
    }

    const subs = (v.subnetwork as BlockItem[] | undefined) ?? []
    const list = v.source_subnetwork_ip_ranges_to_nat === LIST
    if (list && !subs.length) out.push({ severity: 'error', path: 'subnetwork', msg: { pt: 'LIST_OF_SUBNETWORKS precisa de ao menos uma sub-rede.', en: 'LIST_OF_SUBNETWORKS needs at least one subnetwork.' } })
    if (!list && subs.length) out.push({ severity: 'error', path: 'subnetwork', msg: { pt: 'Sub-redes específicas exigem LIST_OF_SUBNETWORKS.', en: 'Specific subnetworks require LIST_OF_SUBNETWORKS.' } })
    subs.forEach((s, i) => {
      const ranges = (s.source_ip_ranges_to_nat as string[] | undefined) ?? []
      const bad = ranges.filter((r) => !['ALL_IP_RANGES', 'PRIMARY_IP_RANGE', 'LIST_OF_SECONDARY_IP_RANGES'].includes(r))
      if (bad.length) out.push({ severity: 'error', path: `subnetwork.${i}.source_ip_ranges_to_nat`, msg: { pt: `Valor inválido: ${bad.join(', ')}.`, en: `Invalid value: ${bad.join(', ')}.` } })
      if (ranges.includes('ALL_IP_RANGES') && ranges.length > 1) out.push({ severity: 'error', path: `subnetwork.${i}.source_ip_ranges_to_nat`, msg: { pt: 'ALL_IP_RANGES não combina com outros valores.', en: 'ALL_IP_RANGES cannot be combined with other values.' } })
      const secondary = ((s.secondary_ip_range_names as string[] | undefined) ?? []).length > 0
      if (ranges.includes('LIST_OF_SECONDARY_IP_RANGES') !== secondary) out.push({ severity: 'error', path: `subnetwork.${i}.secondary_ip_range_names`, msg: { pt: 'Faixas secundárias andam junto com LIST_OF_SECONDARY_IP_RANGES.', en: 'Secondary ranges go together with LIST_OF_SECONDARY_IP_RANGES.' } })
      const net = networkOfSubnet(ctx, s.name)
      if (router && isRef(router.values.network) && net && net !== router.values.network.$ref) {
        out.push({ severity: 'error', path: `subnetwork.${i}.name`, msg: { pt: 'A sub-rede está em outra VPC que a do Cloud Router.', en: "The subnetwork is in a different VPC than the Cloud Router's." } })
      }
    })

    const dynamic = v.enable_dynamic_port_allocation === true
    if (typeof v.max_ports_per_vm === 'number' && !dynamic) out.push({ severity: 'error', path: 'max_ports_per_vm', msg: { pt: 'Portas máximas exigem alocação dinâmica.', en: 'Max ports require dynamic port allocation.' } })
    if (dynamic && v.enable_endpoint_independent_mapping === true) out.push({ severity: 'error', path: 'enable_endpoint_independent_mapping', msg: { pt: 'Não combina com alocação dinâmica de portas.', en: 'Cannot be combined with dynamic port allocation.' } })
    if (dynamic && typeof v.min_ports_per_vm === 'number' && (v.min_ports_per_vm & (v.min_ports_per_vm - 1)) !== 0) out.push({ severity: 'error', path: 'min_ports_per_vm', msg: { pt: 'Com alocação dinâmica, use potência de 2 (32, 64, 128…).', en: 'With dynamic allocation, use a power of 2 (32, 64, 128…).' } })
    if (typeof v.min_ports_per_vm === 'number' && typeof v.max_ports_per_vm === 'number' && v.max_ports_per_vm < v.min_ports_per_vm) out.push({ severity: 'error', path: 'max_ports_per_vm', msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    return out
  },
}
