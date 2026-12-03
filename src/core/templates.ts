import type { L10n, Values } from '../catalog/types'
import { HEALTH_CHECK_RANGES } from '../catalog/google/compute'
import { resourceDef } from '../catalog'
import { createResource, emptyProject, type Project } from './project'

export interface Template { id: string; title: L10n; description: L10n; icon: string; build: () => Project }

function add(p: Project, type: string, name: string, values: (ids: Record<string, string>) => Values, ids: Record<string, string>): Project {
  const r = createResource(p, type)
  const def = resourceDef(type)!
  r.name = name
  const base = `${p.name}-${name}`
  const auto = def.autoName ? def.autoName(base) : base.replace(/_/g, '-')
  const named = auto ? Object.fromEntries((def.nameAttrs ?? ['name']).map((a) => [a, auto])) : {}
  r.values = { ...r.values, ...named, ...values(ids) }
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
  {
    id: 'shared-vpc',
    icon: 'share',
    title: { pt: 'Shared VPC', en: 'Shared VPC' },
    description: { pt: 'Pasta na organização, projeto host com a VPC e um projeto de serviço ligado a ela', en: 'Folder in the organization, host project with the VPC and a service project attached to it' },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('shared-vpc')
      p = add(p, 'google_folder', 'shared', () => ({ display_name: 'shared-vpc', parent: { $var: 'org_id' } }), ids)
      p = add(p, 'google_project', 'host_project', (i) => ({ project_id: 'shared-vpc-host-0001', name: 'Shared VPC host', folder_id: { $ref: i.shared }, billing_account: { $var: 'billing_account' }, auto_create_network: false }), ids)
      p = add(p, 'google_project', 'service_project', (i) => ({ project_id: 'shared-vpc-app-0001', name: 'Shared VPC app', folder_id: { $ref: i.shared }, billing_account: { $var: 'billing_account' }, auto_create_network: false }), ids)
      p = add(p, 'google_project_service', 'host_compute', (i) => ({ project: { $ref: i.host_project }, service: 'compute.googleapis.com', disable_on_destroy: false }), ids)
      p = add(p, 'google_project_service', 'service_compute', (i) => ({ project: { $ref: i.service_project }, service: 'compute.googleapis.com', disable_on_destroy: false }), ids)
      p = add(p, 'google_compute_shared_vpc_host_project', 'svpc_host', (i) => ({ project: { $ref: i.host_project } }), ids)
      p = add(p, 'google_compute_shared_vpc_service_project', 'svpc_service', (i) => ({ host_project: { $ref: i.svpc_host }, service_project: { $ref: i.service_project } }), ids)
      p = add(p, 'google_compute_network', 'vpc', (i) => ({ project: { $ref: i.host_project } }), ids)
      p = add(p, 'google_compute_subnetwork', 'subnet', (i) => ({ project: { $ref: i.host_project }, network: { $ref: i.vpc }, ip_cidr_range: '10.20.0.0/22' }), ids)
      return p
    },
  },
  {
    id: 'instance-group',
    icon: 'group',
    title: { pt: 'Grupo de VMs', en: 'VM group' },
    description: { pt: 'Rede privada com NAT, instance template e grupo regional com health check e autorrecuperação', en: 'Private network with NAT, instance template and regional group with health check and autohealing' },
    build: () => {
      let { p, ids } = network('instance-group')
      p = add(p, 'google_compute_firewall', 'allow_health_checks', (i) => ({
        network: { $ref: i.vpc },
        description: 'Allow Google health checkers to reach the web servers.',
        allow: [{ protocol: 'tcp', ports: ['80'] }],
        source_ranges: [...HEALTH_CHECK_RANGES],
        target_tags: ['web'],
      }), ids)
      p = add(p, 'google_compute_router', 'router', (i) => ({ network: { $ref: i.vpc } }), ids)
      p = add(p, 'google_compute_router_nat', 'nat', (i) => ({ router: { $ref: i.router }, nat_ip_allocate_option: 'AUTO_ONLY', source_subnetwork_ip_ranges_to_nat: 'ALL_SUBNETWORKS_ALL_IP_RANGES' }), ids)
      p = add(p, 'google_compute_health_check', 'http', () => ({ http_health_check: [{ port: 80, request_path: '/' }], check_interval_sec: 10, timeout_sec: 5, healthy_threshold: 2, unhealthy_threshold: 3 }), ids)
      p = add(p, 'google_compute_instance_template', 'web_template', (i) => ({
        machine_type: 'e2-small',
        tags: ['web'],
        disk: [{ source_image: 'debian-cloud/debian-12', boot: true, disk_size_gb: 20, disk_type: 'pd-balanced' }],
        network_interface: [{ subnetwork: { $ref: i.subnet } }],
        shielded_instance_config: [{ enable_secure_boot: true, enable_vtpm: true, enable_integrity_monitoring: true }],
        metadata_startup_script: '#!/bin/bash\napt-get update\napt-get install -y nginx\nsystemctl enable --now nginx',
      }), ids)
      p = add(p, 'google_compute_region_instance_group_manager', 'web', (i) => ({
        base_instance_name: 'web',
        version: [{ instance_template: { $ref: i.web_template } }],
        target_size: 3,
        named_port: [{ name: 'http', port: 80 }],
        auto_healing_policies: [{ health_check: { $ref: i.http }, initial_delay_sec: 300 }],
        update_policy: [{ type: 'PROACTIVE', minimal_action: 'REPLACE', max_surge_fixed: 3, max_unavailable_fixed: 0 }],
      }), ids)
      return p
    },
  },
  {
    id: 'events',
    icon: 'event',
    title: { pt: 'Eventos e artefatos', en: 'Events and artifacts' },
    description: { pt: 'Bucket que dispara Eventarc para o Cloud Run, Pub/Sub com fila de mensagens mortas e Artifact Registry', en: 'Bucket firing Eventarc to Cloud Run, Pub/Sub with a dead-letter topic and Artifact Registry' },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('events')
      p = add(p, 'google_storage_bucket', 'uploads', () => ({ name: 'events-uploads-example-0001', location: 'us-central1', versioning: [{ enabled: true }], lifecycle_rule: [{ action: [{ type: 'Delete' }], condition: [{ age: 30 }] }] }), ids)
      p = add(p, 'google_artifact_registry_repository', 'images', () => ({ repository_id: 'events-images', format: 'DOCKER', docker_config: [{ immutable_tags: true }], cleanup_policies: [{ id: 'delete-untagged', action: 'DELETE', condition: [{ tag_state: 'UNTAGGED', older_than: '2592000s' }] }] }), ids)
      p = add(p, 'google_pubsub_topic', 'orders', () => ({ message_retention_duration: '86400s' }), ids)
      p = add(p, 'google_pubsub_topic', 'orders_dlq', () => ({}), ids)
      p = add(p, 'google_pubsub_subscription', 'orders_worker', (i) => ({ topic: { $ref: i.orders }, ack_deadline_seconds: 30, dead_letter_policy: [{ dead_letter_topic: { $ref: i.orders_dlq }, max_delivery_attempts: 10 }], retry_policy: [{ minimum_backoff: '10s', maximum_backoff: '600s' }] }), ids)
      p = add(p, 'google_eventarc_trigger', 'on_upload', (i) => ({
        location: 'us-central1',
        matching_criteria: [{ attribute: 'type', value: 'google.cloud.storage.object.v1.finalized' }, { attribute: 'bucket', value: { $ref: i.uploads } }],
        destination: [{ cloud_run_service: [{ service: 'upload-handler', region: 'us-central1' }] }],
        service_account: 'eventarc-trigger@example-project.iam.gserviceaccount.com',
      }), ids)
      return p
    },
  },
  {
    id: 'ha-vpn',
    icon: 'vpn',
    title: { pt: 'HA VPN', en: 'HA VPN' },
    description: { pt: 'Rede básica + HA VPN com dois túneis e BGP para um gateway on-premises', en: 'Basic network + HA VPN with two tunnels and BGP to an on-premises gateway' },
    build: () => {
      let { p, ids } = network('ha-vpn')
      p = add(p, 'google_compute_router', 'vpn_router', (i) => ({ network: { $ref: i.vpc }, bgp: [{ asn: 64514, advertise_mode: 'DEFAULT' }] }), ids)
      p = add(p, 'google_compute_ha_vpn_gateway', 'gateway', (i) => ({ network: { $ref: i.vpc } }), ids)
      p = add(p, 'google_compute_external_vpn_gateway', 'onprem', () => ({ redundancy_type: 'TWO_IPS_REDUNDANCY', interface: [{ id: 0, ip_address: '203.0.113.10' }, { id: 1, ip_address: '203.0.113.11' }] }), ids)
      for (const n of [0, 1]) {
        p = add(p, 'google_compute_vpn_tunnel', `tunnel${n}`, (i) => ({ vpn_gateway: { $ref: i.gateway }, vpn_gateway_interface: n, peer_external_gateway: { $ref: i.onprem }, peer_external_gateway_interface: n, router: { $ref: i.vpn_router }, shared_secret: { $var: 'vpn_shared_secret' }, ike_version: 2 }), ids)
        p = add(p, 'google_compute_router_interface', `if${n}`, (i) => ({ router: { $ref: i.vpn_router }, vpn_tunnel: { $ref: i[`tunnel${n}`] }, ip_range: `169.254.${n}.1/30` }), ids)
        p = add(p, 'google_compute_router_peer', `peer${n}`, (i) => ({ router: { $ref: i.vpn_router }, interface: { $ref: i[`if${n}`] }, peer_ip_address: `169.254.${n}.2`, peer_asn: 65001, advertised_route_priority: 100 }), ids)
      }
      return p
    },
  },
]
