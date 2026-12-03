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

/** Resources the templates do not cover: attached disk, zonal MIG, Interconnect, project refs. */
export function hybridProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('hybrid')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_project', 'app', { project_id: 'hybrid-app-0001', name: 'Hybrid app', org_id: { $var: 'org_id' }, billing_account: { $var: 'billing_account' }, auto_create_network: false })
  put('google_compute_network', 'vpc', { project: { $ref: ids.app } })
  put('google_compute_subnetwork', 'subnet', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, ip_cidr_range: '10.30.0.0/24', region: 'us-central1' })
  put('google_compute_disk', 'data', { project: { $ref: ids.app }, zone: 'us-central1-a', type: 'pd-ssd', size: 200 })
  put('google_compute_instance', 'db', { project: { $ref: ids.app }, zone: 'us-central1-a', network_interface: [{ subnetwork: { $ref: ids.subnet } }], attached_disk: [{ source: { $ref: ids.data }, device_name: 'data', mode: 'READ_WRITE' }] })
  put('google_compute_health_check', 'tcp', { project: { $ref: ids.app }, tcp_health_check: [{ port: 5432 }] })
  put('google_compute_instance_template', 'worker_tpl', { project: { $ref: ids.app }, machine_type: 'e2-medium', disk: [{ source_image: 'debian-cloud/debian-12', boot: true }], network_interface: [{ subnetwork: { $ref: ids.subnet } }] })
  put('google_compute_instance_group_manager', 'workers', { project: { $ref: ids.app }, zone: 'us-central1-a', base_instance_name: 'worker', version: [{ instance_template: { $ref: ids.worker_tpl } }], target_size: 2, auto_healing_policies: [{ health_check: { $ref: ids.tcp }, initial_delay_sec: 120 }] })
  put('google_compute_firewall', 'allow_hc', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, allow: [{ protocol: 'tcp', ports: ['5432'] }], source_ranges: ['35.191.0.0/16', '130.211.0.0/22'] })
  put('google_compute_router', 'partner_router', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, region: 'us-central1', bgp: [{ asn: 16550 }] })
  put('google_compute_interconnect_attachment', 'partner_a', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.partner_router }, type: 'PARTNER', edge_availability_domain: 'AVAILABILITY_DOMAIN_1', admin_enabled: true })
  put('google_compute_interconnect_attachment', 'partner_b', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.partner_router }, type: 'PARTNER', edge_availability_domain: 'AVAILABILITY_DOMAIN_2', admin_enabled: true })
  put('google_compute_router', 'dedicated_router', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, region: 'us-central1', bgp: [{ asn: 64600 }] })
  put('google_compute_interconnect_attachment', 'dedicated', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.dedicated_router }, type: 'DEDICATED', interconnect: 'projects/hybrid-app-0001/global/interconnects/dc1', vlan_tag8021q: 100, bandwidth: 'BPS_10G' })
  put('google_compute_router_interface', 'dedicated_if', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.dedicated_router }, interconnect_attachment: { $ref: ids.dedicated }, ip_range: { $ref: ids.dedicated } })
  put('google_compute_router_peer', 'dedicated_peer', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.dedicated_router }, interface: { $ref: ids.dedicated_if }, peer_asn: 65010 })
  put('google_storage_bucket', 'backups', { project: { $ref: ids.app }, name: 'hybrid-backups-example-0001', location: 'US', storage_class: 'NEARLINE' })
  put('google_pubsub_topic', 'alerts', { project: { $ref: ids.app }, message_storage_policy: [{ allowed_persistence_regions: ['us-central1'] }] })
  put('google_pubsub_subscription', 'alerts_push', { project: { $ref: ids.app }, topic: { $ref: ids.alerts }, push_config: [{ push_endpoint: 'https://alerts.example.com/hook' }] })
  return { p, ids }
}
