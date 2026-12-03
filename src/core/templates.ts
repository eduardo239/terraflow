import type { L10n, Values } from '../catalog/types'
import { createResource, emptyProject, type Project } from './project'

export interface Template { id: string; title: L10n; description: L10n; icon: string; build: () => Project }

function add(p: Project, type: string, name: string, values: (ids: Record<string, string>) => Values, ids: Record<string, string>): Project {
  const r = createResource(p, type)
  r.name = name
  r.values = { ...r.values, name: `${p.name}-${name}`.replace(/_/g, '-'), ...values(ids) }
  ids[name] = r.id
  return { ...p, resources: [...p.resources, r] }
}

const IAP_RANGE = '35.235.240.0/20'

function network(name: string): { p: Project; ids: Record<string, string> } {
  const ids: Record<string, string> = {}
  let p = emptyProject(name)
  p = add(p, 'google_compute_network', 'vpc', () => ({}), ids)
  p = add(p, 'google_compute_subnetwork', 'subnet', (i) => ({ network: { $ref: i.vpc }, ip_cidr_range: '10.10.0.0/24' }), ids)
  p = add(p, 'google_compute_firewall', 'allow_internal', (i) => ({
    network: { $ref: i.vpc },
    description: 'Allow traffic between instances in the VPC.',
    allow: [{ protocol: 'tcp' }, { protocol: 'udp' }, { protocol: 'icmp' }],
    source_ranges: ['10.10.0.0/24'],
  }), ids)
  p = add(p, 'google_compute_firewall', 'allow_iap_ssh', (i) => ({
    network: { $ref: i.vpc },
    description: 'Allow SSH through Identity-Aware Proxy.',
    allow: [{ protocol: 'tcp', ports: ['22'] }],
    source_ranges: [IAP_RANGE],
  }), ids)
  return { p, ids }
}

const PSC_IP = '10.255.0.2'

export const TEMPLATES: Template[] = [
  {
    id: 'network',
    icon: 'network',
    title: { pt: 'Rede básica', en: 'Basic network' },
    description: { pt: 'VPC, sub-rede e firewall interno + SSH via IAP', en: 'VPC, subnet and internal firewall + SSH via IAP' },
    build: () => network('base-network').p,
  },
  {
    id: 'web-vm',
    icon: 'vm',
    title: { pt: 'VM web', en: 'Web VM' },
    description: { pt: 'Rede básica + VM com nginx e HTTP/HTTPS liberados', en: 'Basic network + VM running nginx with HTTP/HTTPS open' },
    build: () => {
      let { p, ids } = network('web-vm')
      p = add(p, 'google_compute_firewall', 'allow_web', (i) => ({
        network: { $ref: i.vpc },
        description: 'Allow HTTP and HTTPS to web servers.',
        allow: [{ protocol: 'tcp', ports: ['80', '443'] }],
        source_ranges: ['0.0.0.0/0'],
        target_tags: ['web'],
      }), ids)
      p = add(p, 'google_compute_instance', 'web', (i) => ({
        machine_type: 'e2-small',
        tags: ['web'],
        labels: { app: 'web' },
        network_interface: [{ subnetwork: { $ref: i.subnet }, access_config: [{}] }],
        shielded_instance_config: [{ enable_secure_boot: true, enable_vtpm: true, enable_integrity_monitoring: true }],
        metadata_startup_script: '#!/bin/bash\napt-get update\napt-get install -y nginx\nsystemctl enable --now nginx',
      }), ids)
      return p
    },
  },
  {
    id: 'private-network',
    icon: 'nat',
    title: { pt: 'Rede privada', en: 'Private network' },
    description: { pt: 'Rede básica + Cloud Router, Cloud NAT e APIs do Google via Private Service Connect com DNS privado', en: 'Basic network + Cloud Router, Cloud NAT and Google APIs over Private Service Connect with private DNS' },
    build: () => {
      let { p, ids } = network('private-network')
      p = add(p, 'google_compute_router', 'router', (i) => ({ network: { $ref: i.vpc } }), ids)
      p = add(p, 'google_compute_router_nat', 'nat', (i) => ({
        router: { $ref: i.router },
        nat_ip_allocate_option: 'AUTO_ONLY',
        source_subnetwork_ip_ranges_to_nat: 'ALL_SUBNETWORKS_ALL_IP_RANGES',
        log_config: [{ enable: true, filter: 'ERRORS_ONLY' }],
      }), ids)
      p = add(p, 'google_compute_global_address', 'psc_ip', (i) => ({
        purpose: 'PRIVATE_SERVICE_CONNECT',
        address_type: 'INTERNAL',
        network: { $ref: i.vpc },
        address: PSC_IP,
      }), ids)
      p = add(p, 'google_compute_global_forwarding_rule', 'psc_apis', (i) => ({
        name: 'googleapis',
        target: 'all-apis',
        network: { $ref: i.vpc },
        ip_address: { $ref: i.psc_ip },
      }), ids)
      p = add(p, 'google_dns_managed_zone', 'googleapis', (i) => ({
        dns_name: 'googleapis.com.',
        visibility: 'private',
        description: 'Routes Google APIs to the Private Service Connect endpoint.',
        private_visibility_config: [{ networks: [{ network_url: { $ref: i.vpc } }] }],
      }), ids)
      p = add(p, 'google_dns_record_set', 'googleapis_a', (i) => ({ managed_zone: { $ref: i.googleapis }, name: 'googleapis.com.', type: 'A', ttl: 300, rrdatas: [PSC_IP] }), ids)
      p = add(p, 'google_dns_record_set', 'googleapis_wildcard', (i) => ({ managed_zone: { $ref: i.googleapis }, name: '*.googleapis.com.', type: 'CNAME', ttl: 300, rrdatas: ['googleapis.com.'] }), ids)
      return p
    },
  },
]
