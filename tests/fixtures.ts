import type { Values } from '../src/catalog/types'
import { createResource, emptyProject, type Project, type Resource } from '../src/core/project'

function add(p: Project, type: string, name: string, values: Values): [Project, Resource] {
  const r = createResource(p, type)
  r.name = name
  r.values = { ...r.values, ...(r.values.name ? { name: `${p.name}-${name}`.replace(/_/g, '-') } : {}), ...values }
  return [{ ...p, resources: [...p.resources, r] }, r]
}

/** Every network service in one project: manual NAT IPs, reserved VM IP, both PSC kinds, public DNS. */
export function edgeProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('edge')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_compute_network', 'vpc', {})
  put('google_compute_subnetwork', 'subnet', { network: { $ref: ids.vpc }, ip_cidr_range: '10.10.0.0/24', region: 'us-central1' })
  put('google_compute_address', 'nat_ip_a', { region: 'us-central1' })
  put('google_compute_address', 'nat_ip_b', { region: 'us-central1' })
  put('google_compute_address', 'web_ip', { region: 'us-central1', network_tier: 'PREMIUM' })
  put('google_compute_address', 'psc_ip', { address_type: 'INTERNAL', region: 'us-central1', subnetwork: { $ref: ids.subnet }, address: '10.10.0.50' })
  put('google_compute_instance', 'web', { zone: 'us-central1-a', network_interface: [{ subnetwork: { $ref: ids.subnet }, access_config: [{ nat_ip: { $ref: ids.web_ip } }] }] })
  put('google_compute_router', 'router', { network: { $ref: ids.vpc }, region: 'us-central1', bgp: [{ asn: 64514, advertise_mode: 'CUSTOM', advertised_groups: ['ALL_SUBNETS'] }] })
  put('google_compute_router_nat', 'nat', {
    router: { $ref: ids.router },
    region: 'us-central1',
    nat_ip_allocate_option: 'MANUAL_ONLY',
    nat_ips: [{ $ref: ids.nat_ip_a }, { $ref: ids.nat_ip_b }],
    source_subnetwork_ip_ranges_to_nat: 'LIST_OF_SUBNETWORKS',
    subnetwork: [{ name: { $ref: ids.subnet }, source_ip_ranges_to_nat: ['ALL_IP_RANGES'] }],
  })
  put('google_compute_forwarding_rule', 'psc', { region: 'us-central1', target: 'projects/producer/regions/us-central1/serviceAttachments/db', network: { $ref: ids.vpc }, ip_address: { $ref: ids.psc_ip }, allow_psc_global_access: true })
  put('google_dns_managed_zone', 'public', { dns_name: 'example.com.', visibility: 'public', dnssec_config: [{ state: 'on' }] })
  put('google_dns_record_set', 'www', { managed_zone: { $ref: ids.public }, name: 'www.example.com.', type: 'A', ttl: 300, rrdatas: ['203.0.113.10'] })
  put('google_dns_record_set', 'www_txt', { managed_zone: { $ref: ids.public }, name: 'www.example.com.', type: 'TXT', ttl: 300, rrdatas: ['"v=spf1 -all"'] })
  return { p, ids }
}
