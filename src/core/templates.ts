import type { L10n, Values } from '../catalog/types'
import { HEALTH_CHECK_RANGES } from '../catalog/google/compute'
import { NODE_ROLES } from '../catalog/google/gke'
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
  r.values = { ...r.values, ...named, ...def.initValues?.(base), ...values(ids) }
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

/** Two-zone AWS VPC: public subnets behind an internet gateway, private subnets behind one NAT. */
function awsVpc(name: string): { p: Project; ids: Record<string, string> } {
  const ids: Record<string, string> = {}
  let p = emptyProject(name)
  p = add(p, 'aws_vpc', 'main', () => ({ cidr_block: '10.0.0.0/16', enable_dns_hostnames: true, enable_dns_support: true }), ids)
  p = add(p, 'aws_internet_gateway', 'igw', (i) => ({ vpc_id: { $ref: i.main } }), ids)
  p = add(p, 'aws_route_table', 'public', (i) => ({ vpc_id: { $ref: i.main } }), ids)
  p = add(p, 'aws_route', 'public_internet', (i) => ({ route_table_id: { $ref: i.public }, destination_cidr_block: '0.0.0.0/0', gateway_id: { $ref: i.igw } }), ids)
  const zones = [['a', 'us-east-1a', 0], ['b', 'us-east-1b', 1]] as const
  for (const [z, az, n] of zones) {
    p = add(p, 'aws_subnet', `public_${z}`, (i) => ({ vpc_id: { $ref: i.main }, cidr_block: `10.0.${n}.0/24`, availability_zone: az, map_public_ip_on_launch: true }), ids)
    p = add(p, 'aws_subnet', `private_${z}`, (i) => ({ vpc_id: { $ref: i.main }, cidr_block: `10.0.${10 + n}.0/24`, availability_zone: az }), ids)
    p = add(p, 'aws_route_table_association', `public_${z}_rt`, (i) => ({ subnet_id: { $ref: i[`public_${z}`] }, route_table_id: { $ref: i.public } }), ids)
  }
  // One NAT keeps cost down; add one per zone for zone-independent egress.
  p = add(p, 'aws_eip', 'nat_ip', () => ({ domain: 'vpc' }), ids)
  p = add(p, 'aws_nat_gateway', 'nat', (i) => ({ subnet_id: { $ref: i.public_a }, allocation_id: { $ref: i.nat_ip }, connectivity_type: 'public' }), ids)
  p = add(p, 'aws_route_table', 'private', (i) => ({ vpc_id: { $ref: i.main } }), ids)
  p = add(p, 'aws_route', 'private_egress', (i) => ({ route_table_id: { $ref: i.private }, destination_cidr_block: '0.0.0.0/0', nat_gateway_id: { $ref: i.nat } }), ids)
  for (const [z] of zones) p = add(p, 'aws_route_table_association', `private_${z}_rt`, (i) => ({ subnet_id: { $ref: i[`private_${z}`] }, route_table_id: { $ref: i.private } }), ids)
  return { p, ids }
}

const trust = (service: string) => JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: service }, Action: 'sts:AssumeRole' }] }, null, 2)
const managed = (name: string) => `arn:aws:iam::aws:policy/${name}`
/** Security group with one ingress rule (from a CIDR or another group) and open egress. */
function awsSg(p: Project, ids: Record<string, string>, name: string, port: number, from: { cidr?: string; sg?: string }, desc: string): Project {
  p = add(p, 'aws_security_group', name, (i) => ({ name: `${p.name}-${name}`.replace(/_/g, '-'), description: desc, vpc_id: { $ref: i.main } }), ids)
  p = add(p, 'aws_vpc_security_group_ingress_rule', `${name}_in`, (i) => ({ security_group_id: { $ref: i[name] }, ip_protocol: 'tcp', from_port: port, to_port: port, ...(from.cidr ? { cidr_ipv4: from.cidr } : { referenced_security_group_id: { $ref: i[from.sg!] } }), description: desc }), ids)
  return add(p, 'aws_vpc_security_group_egress_rule', `${name}_out`, (i) => ({ security_group_id: { $ref: i[name] }, ip_protocol: '-1', cidr_ipv4: '0.0.0.0/0' }), ids)
}
const PRIVATE = (i: Record<string, string>) => [{ $ref: i.private_a }, { $ref: i.private_b }]
const PUBLIC = (i: Record<string, string>) => [{ $ref: i.public_a }, { $ref: i.public_b }]
/** Placeholder certificate: replace with your ACM certificate before applying. */
const ACM_PLACEHOLDER = 'arn:aws:acm:us-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000'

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
  {
    id: 'private-database',
    icon: 'database',
    title: { pt: 'Banco privado', en: 'Private database' },
    description: { pt: 'Rede básica + acesso a serviços privados, Cloud SQL PostgreSQL com IP privado e alta disponibilidade, e Memorystore', en: 'Basic network + private services access, Cloud SQL PostgreSQL with private IP and HA, and Memorystore' },
    build: () => {
      let { p, ids } = network('private-database')
      p = add(p, 'google_compute_global_address', 'psa_range', (i) => ({ purpose: 'VPC_PEERING', address_type: 'INTERNAL', network: { $ref: i.vpc }, address: '10.100.0.0', prefix_length: 16 }), ids)
      p = add(p, 'google_service_networking_connection', 'psa', (i) => ({ network: { $ref: i.vpc }, service: 'servicenetworking.googleapis.com', reserved_peering_ranges: [{ $ref: i.psa_range }], deletion_policy: 'ABANDON' }), ids)
      p = add(p, 'google_sql_database_instance', 'postgres', (i) => ({
        database_version: 'POSTGRES_16',
        settings: [{
          tier: 'db-custom-2-7680', edition: 'ENTERPRISE', availability_type: 'REGIONAL', disk_type: 'PD_SSD', disk_size: 20, disk_autoresize: true, deletion_protection_enabled: true,
          ip_configuration: [{ private_network: { $ref: i.vpc }, ipv4_enabled: false, ssl_mode: 'ENCRYPTED_ONLY' }],
          backup_configuration: [{ enabled: true, start_time: '03:00', point_in_time_recovery_enabled: true }],
          database_flags: [{ name: 'cloudsql.iam_authentication', value: 'on' }],
        }],
      }), ids)
      p = add(p, 'google_sql_database', 'app_db', (i) => ({ name: 'app', instance: { $ref: i.postgres } }), ids)
      p = add(p, 'google_service_account', 'app_sa', () => ({ account_id: 'private-database-app', display_name: 'Application' }), ids)
      p = add(p, 'google_project_iam_member', 'app_sql_client', (i) => ({ project: { $var: 'project_id' }, role: 'roles/cloudsql.client', member: { $ref: i.app_sa } }), ids)
      p = add(p, 'google_project_iam_member', 'app_sql_login', (i) => ({ project: { $var: 'project_id' }, role: 'roles/cloudsql.instanceUser', member: { $ref: i.app_sa } }), ids)
      p = add(p, 'google_sql_user', 'app_user', (i) => ({ name: 'private-database-app@example-project.iam', instance: { $ref: i.postgres }, type: 'CLOUD_IAM_SERVICE_ACCOUNT', password: undefined }), ids)
      p = add(p, 'google_redis_instance', 'cache', (i) => ({ tier: 'STANDARD_HA', memory_size_gb: 1, redis_version: 'REDIS_7_2', authorized_network: { $ref: i.vpc }, connect_mode: 'PRIVATE_SERVICE_ACCESS', auth_enabled: true, transit_encryption_mode: 'SERVER_AUTHENTICATION' }), ids)
      return p
    },
  },
  {
    id: 'org-guardrails',
    icon: 'perimeter',
    title: { pt: 'Guardrails da organização', en: 'Organization guardrails' },
    description: { pt: 'Políticas da organização, perímetro VPC Service Controls em volta de um projeto de dados e IAM mínimo', en: 'Organization policies, a VPC Service Controls perimeter around a data project, and least-privilege IAM' },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('org-guardrails')
      p = add(p, 'google_project', 'data_project', () => ({ project_id: 'guardrails-data-0001', name: 'Guardrails data', org_id: { $var: 'org_id' }, billing_account: { $var: 'billing_account' }, auto_create_network: false }), ids)
      for (const c of ['compute.skipDefaultNetworkCreation', 'compute.requireOsLogin', 'iam.disableServiceAccountKeyCreation', 'storage.publicAccessPrevention']) {
        p = add(p, 'google_org_policy_policy', c.replace(/[.A-Z]/g, (m) => (m === '.' ? '_' : '_' + m.toLowerCase())), () => ({ parent: { $var: 'org_id' }, name: c, spec: [{ rules: [{ enforce: 'TRUE' }] }] }), ids)
      }
      p = add(p, 'google_org_policy_policy', 'vm_external_ip', () => ({ parent: { $var: 'org_id' }, name: 'compute.vmExternalIpAccess', spec: [{ rules: [{ deny_all: 'TRUE' }] }] }), ids)
      p = add(p, 'google_org_policy_policy', 'resource_locations', (i) => ({ parent: { $ref: i.data_project }, name: 'gcp.resourceLocations', spec: [{ rules: [{ values: [{ allowed_values: ['in:southamerica-locations', 'in:us-locations'] }] }] }] }), ids)
      p = add(p, 'google_access_context_manager_access_policy', 'policy', () => ({ title: 'org-guardrails', parent: { $var: 'org_id' } }), ids)
      p = add(p, 'google_access_context_manager_access_level', 'corp_network', (i) => ({ parent: { $ref: i.policy }, name: 'corp_network', title: 'Corporate network', basic: [{ conditions: [{ ip_subnetworks: ['203.0.113.0/24'] }] }] }), ids)
      p = add(p, 'google_access_context_manager_service_perimeter', 'data_perimeter', (i) => ({
        parent: { $ref: i.policy }, name: 'data_perimeter', title: 'Data perimeter', perimeter_type: 'PERIMETER_TYPE_REGULAR',
        status: [{ resources: [{ $ref: i.data_project }], restricted_services: ['storage.googleapis.com', 'bigquery.googleapis.com'], access_levels: [{ $ref: i.corp_network }] }],
      }), ids)
      p = add(p, 'google_service_account', 'auditor', (i) => ({ project: { $ref: i.data_project }, account_id: 'security-auditor', display_name: 'Security auditor' }), ids)
      p = add(p, 'google_organization_iam_member', 'auditor_viewer', (i) => ({ org_id: { $var: 'org_id' }, role: 'roles/iam.securityReviewer', member: { $ref: i.auditor } }), ids)
      return p
    },
  },
  {
    id: 'analytics',
    icon: 'dataset',
    title: { pt: 'Analytics', en: 'Analytics' },
    description: { pt: 'Dataset e tabela particionada do BigQuery, bucket de cargas e conta de serviço com acesso mínimo', en: 'BigQuery dataset and partitioned table, a load bucket and a least-privilege service account' },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('analytics')
      p = add(p, 'google_storage_bucket', 'landing', () => ({ name: 'analytics-landing-example-0001', location: 'US', lifecycle_rule: [{ action: [{ type: 'Delete' }], condition: [{ age: 7 }] }] }), ids)
      p = add(p, 'google_bigquery_dataset', 'events', () => ({ dataset_id: 'events', location: 'US', description: 'Raw application events.', max_time_travel_hours: '168' }), ids)
      p = add(p, 'google_bigquery_table', 'page_views', (i) => ({
        dataset_id: { $ref: i.events },
        table_id: 'page_views',
        schema: '[\n  {"name": "event_id", "type": "STRING", "mode": "REQUIRED"},\n  {"name": "user_id", "type": "STRING"},\n  {"name": "url", "type": "STRING"},\n  {"name": "occurred_at", "type": "TIMESTAMP", "mode": "REQUIRED"}\n]',
        time_partitioning: [{ type: 'DAY', field: 'occurred_at', expiration_ms: 31536000000 }],
        clustering: ['user_id'],
        require_partition_filter: true,
      }), ids)
      p = add(p, 'google_service_account', 'loader', () => ({ account_id: 'analytics-loader', display_name: 'Analytics loader' }), ids)
      p = add(p, 'google_project_iam_member', 'loader_jobs', (i) => ({ project: { $var: 'project_id' }, role: 'roles/bigquery.jobUser', member: { $ref: i.loader } }), ids)
      p = add(p, 'google_project_iam_member', 'loader_editor', (i) => ({ project: { $var: 'project_id' }, role: 'roles/bigquery.dataEditor', member: { $ref: i.loader } }), ids)
      return p
    },
  },
  {
    id: 'serverless',
    icon: 'run',
    title: { pt: 'Serverless', en: 'Serverless' },
    description: { pt: 'Cloud Run com saída pela VPC, Pub/Sub push autenticado, Cloud Function por upload no bucket e job agendável', en: 'Cloud Run with VPC egress, authenticated Pub/Sub push, a Cloud Function on bucket uploads and a schedulable job' },
    build: () => {
      let { p, ids } = network('serverless')
      p = add(p, 'google_service_account', 'api_sa', () => ({ account_id: 'serverless-api', display_name: 'API service' }), ids)
      p = add(p, 'google_service_account', 'pusher_sa', () => ({ account_id: 'serverless-pusher', display_name: 'Pub/Sub push' }), ids)
      p = add(p, 'google_service_account', 'fn_sa', () => ({ account_id: 'serverless-thumbnail', display_name: 'Thumbnail function' }), ids)
      p = add(p, 'google_cloud_run_v2_service', 'api', (i) => ({
        location: { $var: 'region' },
        ingress: 'INGRESS_TRAFFIC_ALL',
        template: [{
          containers: [{ image: 'us-docker.pkg.dev/cloudrun/container/hello', resources: [{ limits: { cpu: '1', memory: '512Mi' }, cpu_idle: true }], ports: [{ container_port: 8080 }] }],
          service_account: { $ref: i.api_sa },
          scaling: [{ min_instance_count: 0, max_instance_count: 10 }],
          max_instance_request_concurrency: 80,
          vpc_access: [{ network_interfaces: [{ subnetwork: { $ref: i.subnet } }], egress: 'PRIVATE_RANGES_ONLY' }],
        }],
      }), ids)
      p = add(p, 'google_cloud_run_v2_service_iam_member', 'api_pusher', (i) => ({ name: { $ref: i.api }, location: { $var: 'region' }, role: 'roles/run.invoker', member: { $ref: i.pusher_sa } }), ids)
      p = add(p, 'google_pubsub_topic', 'jobs', () => ({}), ids)
      p = add(p, 'google_pubsub_subscription', 'jobs_push', (i) => ({ topic: { $ref: i.jobs }, ack_deadline_seconds: 60, push_config: [{ push_endpoint: { $ref: i.api }, oidc_token: [{ service_account_email: { $ref: i.pusher_sa } }] }] }), ids)
      p = add(p, 'google_storage_bucket', 'functions_source', () => ({ name: 'serverless-fn-source-0001', location: { $var: 'region' } }), ids)
      p = add(p, 'google_storage_bucket', 'uploads', () => ({ name: 'serverless-uploads-0001', location: { $var: 'region' } }), ids)
      p = add(p, 'google_cloudfunctions2_function', 'thumbnail', (i) => ({
        location: { $var: 'region' },
        build_config: [{ runtime: 'nodejs22', entry_point: 'thumbnail', source: [{ storage_source: [{ bucket: { $ref: i.functions_source }, object: 'thumbnail.zip' }] }] }],
        service_config: [{ available_memory: '512M', timeout_seconds: 120, max_instance_count: 10, ingress_settings: 'ALLOW_INTERNAL_ONLY', service_account_email: { $ref: i.fn_sa } }],
        event_trigger: [{ event_type: 'google.cloud.storage.object.v1.finalized', event_filters: [{ attribute: 'bucket', value: { $ref: i.uploads } }], retry_policy: 'RETRY_POLICY_RETRY', service_account_email: { $ref: i.fn_sa } }],
      }), ids)
      p = add(p, 'google_cloud_run_v2_job', 'nightly', (i) => ({
        location: { $var: 'region' },
        template: [{ task_count: 1, template: [{ containers: [{ image: 'us-docker.pkg.dev/cloudrun/container/job' }], service_account: { $ref: i.api_sa }, timeout: '600s', max_retries: 3 }] }],
      }), ids)
      return p
    },
  },
  {
    id: 'github-wif',
    icon: 'federation',
    title: { pt: 'GitHub → Google Cloud (sem chave)', en: 'GitHub → Google Cloud (keyless)' },
    description: {
      pt: 'Repositório, branch develop, PR para main com ruleset e environment de produção; o workflow entra no GCP por Workload Identity Federation e usa uma conta de serviço com IAM mínimo',
      en: 'Repository, develop branch, PR into main with a ruleset and a production environment; the workflow signs in to GCP through Workload Identity Federation and uses a least-privilege service account',
    },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('gcp-deploy')
      // GitHub: repository → develop → workflow file → PR into main, guarded by a ruleset.
      p = add(p, 'github_repository', 'app', () => ({ description: 'Application deployed to Google Cloud from GitHub Actions.', visibility: 'private', auto_init: true, delete_branch_on_merge: true }), ids)
      p = add(p, 'github_branch', 'develop', (i) => ({ repository: { $ref: i.app }, branch: 'develop' }), ids)
      p = add(p, 'github_repository_environment', 'production', (i) => ({ repository: { $ref: i.app }, environment: 'production', deployment_branch_policy: [{ protected_branches: true, custom_branch_policies: false }] }), ids)
      p = add(p, 'github_repository_ruleset', 'protect_main', (i) => ({
        repository: { $ref: i.app },
        name: 'protect-main',
        target: 'branch',
        enforcement: 'active',
        conditions: [{ ref_name: [{ include: ['~DEFAULT_BRANCH'], exclude: [] }] }],
        rules: [{
          deletion: true,
          non_fast_forward: true,
          pull_request: [{ required_approving_review_count: 1, dismiss_stale_reviews_on_push: true, required_review_thread_resolution: true }],
          required_status_checks: [{ required_check: [{ context: 'test' }], strict_required_status_checks_policy: true }],
        }],
      }), ids)
      p = add(p, 'github_repository_file', 'deploy_workflow', (i) => ({
        repository: { $ref: i.app },
        branch: { $ref: i.develop },
        file: '.github/workflows/deploy.yml',
        commit_message: 'Add keyless deploy workflow',
        content: DEPLOY_WORKFLOW,
      }), ids)
      p = add(p, 'github_repository_pull_request', 'release', (i) => ({ base_repository: { $ref: i.app }, head_ref: { $ref: i.develop }, base_ref: 'main', title: 'Add deploy workflow', body: 'Adds the GitHub Actions workflow that deploys to Google Cloud through Workload Identity Federation.' }), ids)
      // Google Cloud: APIs, pool + GitHub provider limited to this repository, deployer service account.
      for (const api of ['iam', 'iamcredentials', 'sts']) p = add(p, 'google_project_service', `${api}_api`, () => ({ service: `${api}.googleapis.com`, disable_on_destroy: false }), ids)
      p = add(p, 'google_iam_workload_identity_pool', 'github', () => ({ workload_identity_pool_id: 'github', display_name: 'GitHub Actions' }), ids)
      p = add(p, 'google_iam_workload_identity_pool_provider', 'github_actions', (i) => ({ workload_identity_pool_id: { $ref: i.github }, workload_identity_pool_provider_id: 'github-actions', display_name: 'GitHub Actions', attribute_condition: { $ref: i.app } }), ids)
      p = add(p, 'google_service_account', 'deployer', () => ({ account_id: 'github-deployer', display_name: 'GitHub Actions deployer' }), ids)
      p = add(p, 'google_service_account_iam_member', 'deployer_wif', (i) => ({ service_account_id: { $ref: i.deployer }, role: 'roles/iam.workloadIdentityUser', member: { $ref: i.app } }), ids)
      p = add(p, 'google_artifact_registry_repository', 'images', () => ({ repository_id: 'app-images', format: 'DOCKER', location: { $var: 'region' } }), ids)
      p = add(p, 'google_artifact_registry_repository_iam_member', 'images_push', (i) => ({ repository: { $ref: i.images }, location: { $ref: i.images }, role: 'roles/artifactregistry.writer', member: { $ref: i.deployer } }), ids)
      p = add(p, 'google_project_iam_member', 'deployer_run', (i) => ({ project: { $var: 'project_id' }, role: 'roles/run.developer', member: { $ref: i.deployer } }), ids)
      // GitHub Actions variables read by the workflow.
      p = add(p, 'github_actions_variable', 'wif_provider', (i) => ({ repository: { $ref: i.app }, variable_name: 'GCP_WORKLOAD_IDENTITY_PROVIDER', value: { $ref: i.github_actions } }), ids)
      p = add(p, 'github_actions_variable', 'deployer_email', (i) => ({ repository: { $ref: i.app }, variable_name: 'GCP_SERVICE_ACCOUNT', value: { $ref: i.deployer } }), ids)
      p = add(p, 'github_actions_variable', 'project', (i) => ({ repository: { $ref: i.app }, variable_name: 'GCP_PROJECT_ID', value: { $var: 'project_id' } }), ids)
      p = add(p, 'github_actions_variable', 'region', (i) => ({ repository: { $ref: i.app }, variable_name: 'GCP_REGION', value: { $var: 'region' } }), ids)
      return p
    },
  },
  {
    id: 'gemini-mlops',
    icon: 'registry',
    title: { pt: 'Gemini Platform: MLOps', en: 'Gemini Platform: MLOps' },
    description: {
      pt: 'Dataset, Feature Store, ajuste fino com TensorBoard, treino no Model Registry, pipeline, Gemma pelo Model Garden, endpoint com log no BigQuery, avaliação e monitor de qualidade',
      en: 'Dataset, Feature Store, fine-tuning with TensorBoard, training into the Model Registry, a pipeline, Gemma from Model Garden, an endpoint logging to BigQuery, evaluation and a quality monitor',
    },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('gemini-mlops')
      p = add(p, 'google_project_service', 'aiplatform_api', () => ({ service: 'aiplatform.googleapis.com', disable_on_destroy: false }), ids)
      p = add(p, 'google_storage_bucket', 'artifacts', () => ({ name: 'gemini-mlops-artifacts-0001', location: { $var: 'region' } }), ids)
      p = add(p, 'google_service_account', 'trainer', () => ({ account_id: 'gemini-mlops-trainer', display_name: 'Vertex AI training' }), ids)
      p = add(p, 'google_project_iam_member', 'trainer_ai', (i) => ({ project: { $var: 'project_id' }, role: 'roles/aiplatform.user', member: { $ref: i.trainer } }), ids)
      p = add(p, 'google_storage_bucket_iam_member', 'trainer_artifacts', (i) => ({ bucket: { $ref: i.artifacts }, role: 'roles/storage.objectUser', member: { $ref: i.trainer } }), ids)
      // Data and features.
      p = add(p, 'google_bigquery_dataset', 'ml', () => ({ dataset_id: 'gemini_mlops', location: 'US' }), ids)
      p = add(p, 'google_bigquery_table', 'customers', (i) => ({ dataset_id: { $ref: i.ml }, table_id: 'customers', schema: '[\n  {"name": "customer_id", "type": "STRING", "mode": "REQUIRED"},\n  {"name": "tenure_months", "type": "INT64"},\n  {"name": "monthly_spend", "type": "NUMERIC"},\n  {"name": "feature_timestamp", "type": "TIMESTAMP"}\n]' }), ids)
      p = add(p, 'google_vertex_ai_dataset', 'churn', () => ({ display_name: 'churn', metadata_schema_uri: 'gs://google-cloud-aiplatform/schema/dataset/metadata/tabular_1.0.0.yaml' }), ids)
      p = add(p, 'google_vertex_ai_feature_group', 'customer', (i) => ({ name: 'customer', big_query: [{ big_query_source: [{ input_uri: { $ref: i.customers } }], entity_id_columns: ['customer_id'] }] }), ids)
      p = add(p, 'google_vertex_ai_feature_group_feature', 'tenure', (i) => ({ feature_group: { $ref: i.customer }, name: 'tenure_months', region: { $var: 'region' } }), ids)
      p = add(p, 'google_vertex_ai_feature_group_feature', 'spend', (i) => ({ feature_group: { $ref: i.customer }, name: 'monthly_spend', region: { $var: 'region' } }), ids)
      p = add(p, 'google_vertex_ai_feature_online_store', 'online', () => ({ name: 'gemini_mlops_online', bigtable: [{ auto_scaling: [{ min_node_count: 1, max_node_count: 2, cpu_utilization_target: 60 }] }] }), ids)
      p = add(p, 'google_vertex_ai_feature_online_store_featureview', 'customer_view', (i) => ({
        feature_online_store: { $ref: i.online }, name: 'customer_view',
        feature_registry_source: [{ feature_groups: [{ feature_group_id: { $ref: i.customer }, feature_ids: [{ $ref: i.tenure }, { $ref: i.spend }] }] }],
        sync_config: [{ cron: '0 * * * *' }],
      }), ids)
      // Experiments, fine-tuning, registry and pipelines.
      p = add(p, 'google_vertex_ai_tensorboard', 'board', () => ({ display_name: 'gemini-mlops' }), ids)
      p = add(p, 'google_vertex_ai_tensorboard_experiment', 'tuning', (i) => ({ tensorboard: { $ref: i.board }, tensorboard_experiment_id: 'gemma-lora', location: { $var: 'region' } }), ids)
      p = add(p, 'google_vertex_ai_tensorboard_run', 'tuning_v1', (i) => ({ tensorboard: { $ref: i.board }, experiment: { $ref: i.tuning }, tensorboard_run_id: 'v1', display_name: 'v1', location: { $var: 'region' } }), ids)
      p = add(p, 'google_vertex_ai_custom_job', 'gemma_lora', (i) => ({
        display_name: 'gemma-lora-finetune',
        region: { $var: 'region' },
        job_spec: [{
          worker_pool_specs: [{ machine_spec: [{ machine_type: 'g2-standard-12', accelerator_type: 'NVIDIA_L4', accelerator_count: 1 }], replica_count: 1, container_spec: [{ image_uri: 'us-docker.pkg.dev/vertex-ai/training/pytorch-gpu.2-4.py310:latest', command: ['python', '-m', 'trainer.lora'], args: ['--base-model=google/gemma-3-1b-it', '--epochs=3'] }] }],
          service_account: { $ref: i.trainer },
          base_output_directory: [{ output_uri_prefix: { $ref: i.artifacts } }],
          tensorboard: { $ref: i.board },
          scheduling: [{ strategy: 'SPOT', timeout: '21600s' }],
        }],
      }), ids)
      p = add(p, 'google_vertex_ai_training_pipeline', 'churn_model', (i) => ({
        display_name: 'churn-automl', model_id: 'churn',
        training_task_definition: 'gs://google-cloud-aiplatform/schema/trainingjob/definition/automl_tabular_1.0.0.yaml',
        training_task_inputs: '{"targetColumn":"churned","predictionType":"classification","trainBudgetMilliNodeHours":"1000"}',
        input_data_config: [{ dataset_id: { $ref: i.churn }, fraction_split: [{ training_fraction: 0.8, validation_fraction: 0.1, test_fraction: 0.1 }] }],
        model_to_upload: [{ display_name: 'churn', version_aliases: ['candidate'] }],
      }), ids)
      p = add(p, 'google_vertex_ai_pipeline_job', 'retrain', (i) => ({
        display_name: 'churn-retrain',
        template_uri: 'https://us-kfp.pkg.dev/ml-pipeline/google-cloud-registry/automl-tabular/sha256:85e4218fc6604ee82353c9d2ebba20289eb1b71930798c0bb8ce32d8a10de146',
        runtime_config: [{ gcs_output_directory: { $ref: i.artifacts }, parameter_values: { target_column: 'churned' } }],
        service_account: { $ref: i.trainer },
      }), ids)
      // Serving: Gemma from Model Garden and an endpoint that logs to BigQuery.
      p = add(p, 'google_vertex_ai_endpoint_with_model_garden_deployment', 'gemma', () => ({
        publisher_model_name: 'publishers/google/models/gemma3@gemma-3-1b-it', location: { $var: 'region' },
        model_config: [{ accept_eula: true }],
        deploy_config: [{ dedicated_resources: [{ machine_spec: [{ machine_type: 'g2-standard-12', accelerator_type: 'NVIDIA_L4', accelerator_count: 1 }], min_replica_count: 1, max_replica_count: 1 }] }],
        endpoint_config: [{ endpoint_display_name: 'gemma', dedicated_endpoint_enabled: true }],
      }), ids)
      p = add(p, 'google_vertex_ai_endpoint', 'churn_endpoint', (i) => ({
        display_name: 'churn', location: { $var: 'region' }, dedicated_endpoint_enabled: true,
        predict_request_response_logging_config: [{ enabled: true, sampling_rate: 0.2, bigquery_destination: [{ output_uri: { $ref: i.ml } }] }],
      }), ids)
      // Evaluation and monitoring.
      p = add(p, 'google_vertex_ai_evaluation_metric', 'helpfulness', () => ({ display_name: 'helpfulness', region: { $var: 'region' } }), ids)
      p = add(p, 'google_vertex_ai_evaluation_item', 'refund_case', () => ({
        display_name: 'refund-policy', region: { $var: 'region' }, evaluation_item_type: 'REQUEST',
        evaluation_request: [{ prompt: [{ text: 'Can I get a refund after 30 days?' }], golden_response: [{ candidate: 'reference', text: 'Refunds are accepted up to 30 days after purchase.' }], candidate_responses: [{ candidate: 'gemma-lora-v1', text: 'Only within 30 days of purchase.' }] }],
      }), ids)
      p = add(p, 'google_vertex_ai_online_evaluator', 'agent_quality', (i) => ({
        agent_resource: 'projects/example-project/locations/us-central1/reasoningEngines/1234567890',
        display_name: 'support-agent-quality',
        cloud_observability: [{ open_telemetry: [{ semconv_version: '1.39.0' }], trace_scope: [{}] }],
        config: [{ random_sampling: [{ percentage: 10 }] }],
        metric_sources: [{ metric_resource_name: { $ref: i.helpfulness } }],
      }), ids)
      return p
    },
  },
  {
    id: 'notebooks',
    icon: 'template',
    title: { pt: 'Colab Enterprise e Workbench', en: 'Colab Enterprise and Workbench' },
    description: {
      pt: 'Rede privada com NAT, modelo do Colab com GPU e desligamento por inatividade, runtime por usuário, notebook agendado e Workbench sem IP público',
      en: 'Private network with NAT, a Colab template with GPU and idle shutdown, a per-user runtime, a scheduled notebook and a Workbench without a public IP',
    },
    build: () => {
      let { p, ids } = network('notebooks')
      p = add(p, 'google_compute_router', 'router', (i) => ({ network: { $ref: i.vpc } }), ids)
      p = add(p, 'google_compute_router_nat', 'nat', (i) => ({ router: { $ref: i.router } }), ids)
      for (const api of ['aiplatform', 'notebooks']) p = add(p, 'google_project_service', `${api}_api`, () => ({ service: `${api}.googleapis.com`, disable_on_destroy: false }), ids)
      p = add(p, 'google_storage_bucket', 'notebooks', () => ({ name: 'notebooks-output-0001', location: { $var: 'region' } }), ids)
      p = add(p, 'google_service_account', 'runner', () => ({ account_id: 'notebooks-runner', display_name: 'Scheduled notebooks' }), ids)
      p = add(p, 'google_project_iam_member', 'runner_ai', (i) => ({ project: { $var: 'project_id' }, role: 'roles/aiplatform.user', member: { $ref: i.runner } }), ids)
      p = add(p, 'google_storage_bucket_iam_member', 'runner_output', (i) => ({ bucket: { $ref: i.notebooks }, role: 'roles/storage.objectUser', member: { $ref: i.runner } }), ids)
      p = add(p, 'google_colab_runtime_template', 'gpu', (i) => ({
        display_name: 'gpu-l4', location: { $var: 'region' },
        machine_spec: [{ machine_type: 'g2-standard-8', accelerator_type: 'NVIDIA_L4', accelerator_count: 1 }],
        idle_shutdown_config: [{ idle_timeout: '3600s' }],
        network_spec: [{ network: { $ref: i.vpc }, subnetwork: { $ref: i.subnet }, enable_internet_access: false }],
        euc_config: [{ euc_disabled: false }],
      }), ids)
      p = add(p, 'google_colab_runtime_template_iam_member', 'gpu_users', (i) => ({ runtime_template: { $ref: i.gpu }, location: { $ref: i.gpu }, role: 'roles/aiplatform.notebookRuntimeUser', member: 'group:data-science@example.com' }), ids)
      p = add(p, 'google_colab_runtime', 'ana', (i) => ({ display_name: 'ana-gpu', runtime_user: 'ana@example.com', location: { $var: 'region' }, notebook_runtime_template_ref: [{ notebook_runtime_template: { $ref: i.gpu } }], desired_state: 'STOPPED' }), ids)
      p = add(p, 'google_colab_schedule', 'daily_report', (i) => ({
        display_name: 'daily-report', location: { $var: 'region' }, cron: 'TZ=America/Sao_Paulo 0 6 * * *', max_concurrent_run_count: '1',
        create_notebook_execution_job_request: [{ notebook_execution_job: [{
          display_name: 'daily-report',
          gcs_notebook_source: [{ uri: 'gs://notebooks-output-0001/src/report.ipynb' }],
          notebook_runtime_template_resource_name: { $ref: i.gpu },
          gcs_output_uri: { $ref: i.notebooks },
          service_account: { $ref: i.runner },
          execution_timeout: '3600s',
        }] }],
      }), ids)
      p = add(p, 'google_workbench_instance', 'lab', (i) => ({
        name: 'notebooks-lab', location: { $var: 'zone' },
        gce_setup: [{
          machine_type: 'e2-standard-4', disable_public_ip: true,
          network_interfaces: [{ network: { $ref: i.vpc }, subnet: { $ref: i.subnet } }],
          service_accounts: [{ email: { $ref: i.runner } }],
          metadata: { 'idle-timeout-seconds': '10800' },
        }],
        instance_owners: ['ana@example.com'],
      }), ids)
      p = add(p, 'google_workbench_instance_iam_member', 'lab_owner', (i) => ({ name: { $ref: i.lab }, location: { $ref: i.lab }, role: 'roles/notebooks.runner', member: 'user:ana@example.com' }), ids)
      return p
    },
  },
  {
    id: 'gke',
    icon: 'gke',
    title: { pt: 'GKE privado', en: 'Private GKE' },
    description: {
      pt: 'Cluster Standard regional com nós privados, Cloud NAT, acesso ao control plane só por DNS, Workload Identity e dois node pools: geral com escala e GPU L4 spot que escala a zero',
      en: 'Regional Standard cluster with private nodes, Cloud NAT, DNS-only control plane access, Workload Identity and two node pools: autoscaled general and L4 spot GPUs scaling to zero',
    },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('gke')
      p = add(p, 'google_project_service', 'container_api', () => ({ service: 'container.googleapis.com', disable_on_destroy: false }), ids)
      p = add(p, 'google_compute_network', 'vpc', () => ({}), ids)
      p = add(p, 'google_compute_subnetwork', 'nodes', (i) => ({
        network: { $ref: i.vpc }, ip_cidr_range: '10.10.0.0/20', private_ip_google_access: true,
        secondary_ip_range: [{ range_name: 'pods', ip_cidr_range: '10.20.0.0/14' }, { range_name: 'services', ip_cidr_range: '10.30.0.0/20' }],
      }), ids)
      p = add(p, 'google_compute_router', 'router', (i) => ({ network: { $ref: i.vpc } }), ids)
      p = add(p, 'google_compute_router_nat', 'nat', (i) => ({ router: { $ref: i.router } }), ids)
      p = add(p, 'google_service_account', 'nodes_sa', () => ({ account_id: 'gke-nodes', display_name: 'GKE nodes' }), ids)
      NODE_ROLES.forEach((role, n) => { p = add(p, 'google_project_iam_member', `nodes_role_${n + 1}`, (i) => ({ project: { $var: 'project_id' }, role, member: { $ref: i.nodes_sa } }), ids) })
      p = add(p, 'google_container_cluster', 'cluster', (i) => ({
        enable_autopilot: false,
        network: { $ref: i.vpc }, subnetwork: { $ref: i.nodes },
        ip_allocation_policy: [{ cluster_secondary_range_name: 'pods', services_secondary_range_name: 'services' }],
        private_cluster_config: [{ enable_private_nodes: true }],
        control_plane_endpoints_config: [{ dns_endpoint_config: [{ allow_external_traffic: true }], ip_endpoints_config: [{ enabled: false }] }],
        workload_identity_config: [{ workload_pool: { $var: 'project_id' } }],
        release_channel: [{ channel: 'REGULAR' }],
        maintenance_policy: [{ recurring_window: [{ start_time: '2026-01-01T06:00:00Z', end_time: '2026-01-01T10:00:00Z', recurrence: 'FREQ=WEEKLY;BYDAY=SA,SU' }] }],
        datapath_provider: 'ADVANCED_DATAPATH',
        gateway_api_config: [{ channel: 'CHANNEL_STANDARD' }],
        secret_manager_config: [{ enabled: true }],
        monitoring_config: [{ managed_prometheus: [{ enabled: true }] }],
        cost_management_config: [{ enabled: true }],
      }), ids)
      p = add(p, 'google_container_node_pool', 'general', (i) => ({
        cluster: { $ref: i.cluster },
        autoscaling: [{ total_min_node_count: 1, total_max_node_count: 6, location_policy: 'BALANCED' }],
        node_config: [{ machine_type: 'e2-standard-4', service_account: { $ref: i.nodes_sa }, workload_metadata_config: [{ mode: 'GKE_METADATA' }], shielded_instance_config: [{ enable_secure_boot: true, enable_integrity_monitoring: true }] }],
        management: [{ auto_repair: true, auto_upgrade: true }],
      }), ids)
      p = add(p, 'google_container_node_pool', 'gpu', (i) => ({
        cluster: { $ref: i.cluster },
        autoscaling: [{ total_min_node_count: 0, total_max_node_count: 2, location_policy: 'ANY' }],
        node_config: [{
          machine_type: 'g2-standard-8', spot: true, service_account: { $ref: i.nodes_sa },
          guest_accelerator: [{ type: 'nvidia-l4', count: 1, gpu_driver_installation_config: [{ gpu_driver_version: 'LATEST' }] }],
          taint: [{ key: 'nvidia.com/gpu', value: 'present', effect: 'NO_SCHEDULE' }],
          labels: { workload: 'gpu' },
          workload_metadata_config: [{ mode: 'GKE_METADATA' }],
        }],
        management: [{ auto_repair: true, auto_upgrade: true }],
      }), ids)
      return p
    },
  },
  {
    id: 'aws-vpc',
    icon: 'network',
    title: { pt: 'AWS: VPC em duas zonas', en: 'AWS: two-zone VPC' },
    description: {
      pt: 'VPC com sub-redes públicas e privadas em duas zonas, internet gateway, NAT, tabelas de rotas, endpoint do S3, security groups e VPC Flow Logs',
      en: 'VPC with public and private subnets in two zones, internet gateway, NAT, route tables, an S3 endpoint, security groups and VPC Flow Logs',
    },
    build: () => {
      let { p, ids } = awsVpc('aws-vpc')
      p = add(p, 'aws_vpc_endpoint', 's3', (i) => ({ vpc_id: { $ref: i.main }, service_name: 'com.amazonaws.us-east-1.s3', vpc_endpoint_type: 'Gateway', route_table_ids: [{ $ref: i.private }, { $ref: i.public }] }), ids)
      // Security groups: web behind a load balancer, app reachable only from web.
      p = add(p, 'aws_security_group', 'web', (i) => ({ name: 'aws-vpc-web', description: 'HTTPS from the internet', vpc_id: { $ref: i.main } }), ids)
      p = add(p, 'aws_vpc_security_group_ingress_rule', 'web_https', (i) => ({ security_group_id: { $ref: i.web }, ip_protocol: 'tcp', from_port: 443, to_port: 443, cidr_ipv4: '0.0.0.0/0', description: 'HTTPS' }), ids)
      p = add(p, 'aws_vpc_security_group_egress_rule', 'web_out', (i) => ({ security_group_id: { $ref: i.web }, ip_protocol: '-1', cidr_ipv4: '0.0.0.0/0' }), ids)
      p = add(p, 'aws_security_group', 'app', (i) => ({ name: 'aws-vpc-app', description: 'App traffic from the web tier', vpc_id: { $ref: i.main } }), ids)
      p = add(p, 'aws_vpc_security_group_ingress_rule', 'app_from_web', (i) => ({ security_group_id: { $ref: i.app }, ip_protocol: 'tcp', from_port: 8080, to_port: 8080, referenced_security_group_id: { $ref: i.web }, description: 'From web' }), ids)
      p = add(p, 'aws_vpc_security_group_egress_rule', 'app_out', (i) => ({ security_group_id: { $ref: i.app }, ip_protocol: '-1', cidr_ipv4: '0.0.0.0/0' }), ids)
      // Flow logs to CloudWatch with a role scoped to the log group service.
      p = add(p, 'aws_cloudwatch_log_group', 'flow', () => ({ name: '/vpc/aws-vpc/flow-logs', retention_in_days: 90 }), ids)
      p = add(p, 'aws_iam_role', 'flow_logs', () => ({ name: 'aws-vpc-flow-logs', assume_role_policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'vpc-flow-logs.amazonaws.com' }, Action: 'sts:AssumeRole' }] }, null, 2) }), ids)
      p = add(p, 'aws_iam_policy', 'flow_logs_write', () => ({ name: 'AwsVpcFlowLogsWrite', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['logs:CreateLogStream', 'logs:PutLogEvents', 'logs:DescribeLogStreams'], Resource: 'arn:aws:logs:*:*:log-group:/vpc/aws-vpc/flow-logs:*' }] }, null, 2) }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'flow_logs_attach', (i) => ({ role: { $ref: i.flow_logs }, policy_arn: { $ref: i.flow_logs_write } }), ids)
      p = add(p, 'aws_flow_log', 'vpc', (i) => ({ vpc_id: { $ref: i.main }, traffic_type: 'ALL', log_destination_type: 'cloud-watch-logs', log_destination: { $ref: i.flow }, iam_role_arn: { $ref: i.flow_logs } }), ids)
      return p
    },
  },
  {
    id: 'aws-landing-zone',
    icon: 'folder',
    title: { pt: 'AWS: organização e contas', en: 'AWS: organization and accounts' },
    description: {
      pt: 'AWS Organizations com OUs Security e Workloads (Prod/Dev), contas por ambiente, SCPs que impedem sair da organização e usar o root, política de senhas e alias',
      en: 'AWS Organizations with Security and Workloads (Prod/Dev) OUs, per-environment accounts, SCPs blocking leaving the organization and root use, password policy and alias',
    },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('landing-zone')
      p = add(p, 'aws_organizations_organization', 'org', () => ({ feature_set: 'ALL', enabled_policy_types: ['SERVICE_CONTROL_POLICY'], aws_service_access_principals: ['sso.amazonaws.com', 'cloudtrail.amazonaws.com', 'config.amazonaws.com'] }), ids)
      p = add(p, 'aws_organizations_organizational_unit', 'security', (i) => ({ name: 'Security', parent_id: { $ref: i.org } }), ids)
      p = add(p, 'aws_organizations_organizational_unit', 'workloads', (i) => ({ name: 'Workloads', parent_id: { $ref: i.org } }), ids)
      p = add(p, 'aws_organizations_organizational_unit', 'prod', (i) => ({ name: 'Prod', parent_id: { $ref: i.workloads } }), ids)
      p = add(p, 'aws_organizations_organizational_unit', 'dev', (i) => ({ name: 'Dev', parent_id: { $ref: i.workloads } }), ids)
      p = add(p, 'aws_organizations_account', 'log_archive', (i) => ({ name: 'log-archive', email: 'aws+log-archive@example.com', parent_id: { $ref: i.security } }), ids)
      p = add(p, 'aws_organizations_account', 'audit', (i) => ({ name: 'audit', email: 'aws+audit@example.com', parent_id: { $ref: i.security } }), ids)
      p = add(p, 'aws_organizations_account', 'app_prod', (i) => ({ name: 'app-prod', email: 'aws+app-prod@example.com', parent_id: { $ref: i.prod } }), ids)
      p = add(p, 'aws_organizations_account', 'app_dev', (i) => ({ name: 'app-dev', email: 'aws+app-dev@example.com', parent_id: { $ref: i.dev } }), ids)
      p = add(p, 'aws_organizations_policy', 'guardrails', () => ({ name: 'BaselineGuardrails', description: 'Deny leaving the organization and using the root user.' }), ids)
      p = add(p, 'aws_organizations_policy_attachment', 'guardrails_workloads', (i) => ({ policy_id: { $ref: i.guardrails }, target_id: { $ref: i.workloads } }), ids)
      p = add(p, 'aws_organizations_policy_attachment', 'guardrails_security', (i) => ({ policy_id: { $ref: i.guardrails }, target_id: { $ref: i.security } }), ids)
      p = add(p, 'aws_organizations_policy', 'regions', () => ({
        name: 'AllowedRegions', description: 'Only us-east-1 and sa-east-1, except global services.',
        content: JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'DenyOtherRegions', Effect: 'Deny', NotAction: ['iam:*', 'organizations:*', 'sts:*', 'support:*', 'cloudfront:*', 'route53:*', 'budgets:*'], Resource: '*', Condition: { StringNotEquals: { 'aws:RequestedRegion': ['us-east-1', 'sa-east-1'] } } }] }, null, 2),
      }), ids)
      p = add(p, 'aws_organizations_policy_attachment', 'regions_prod', (i) => ({ policy_id: { $ref: i.regions }, target_id: { $ref: i.prod } }), ids)
      p = add(p, 'aws_iam_account_password_policy', 'passwords', () => ({}), ids)
      p = add(p, 'aws_iam_account_alias', 'alias', () => ({ account_alias: 'example-management' }), ids)
      return p
    },
  },
  {
    id: 'github-aws',
    icon: 'oidc',
    title: { pt: 'GitHub → AWS (sem chave)', en: 'GitHub → AWS (keyless)' },
    description: {
      pt: 'Provider OIDC do GitHub no IAM, papel que só o repositório assume, política mínima e variáveis do Actions com o ARN do papel',
      en: 'GitHub OIDC provider in IAM, a role only the repository can assume, a least-privilege policy and Actions variables with the role ARN',
    },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('github-aws')
      p = add(p, 'github_repository', 'app', () => ({ description: 'Deploys to AWS from GitHub Actions.', visibility: 'private', auto_init: true }), ids)
      p = add(p, 'aws_iam_openid_connect_provider', 'github', () => ({ url: 'https://token.actions.githubusercontent.com', client_id_list: ['sts.amazonaws.com'] }), ids)
      p = add(p, 'aws_iam_role', 'deploy', (i) => ({ name: 'github-aws-deploy', description: 'Assumed by GitHub Actions through OIDC.', assume_role_policy: { $ref: i.app }, max_session_duration: 3600 }), ids)
      p = add(p, 'aws_iam_policy', 'deploy_s3', () => ({ name: 'GithubAwsDeployS3', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:PutObject', 's3:DeleteObject', 's3:ListBucket'], Resource: ['arn:aws:s3:::example-site', 'arn:aws:s3:::example-site/*'] }] }, null, 2) }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'deploy_s3_attach', (i) => ({ role: { $ref: i.deploy }, policy_arn: { $ref: i.deploy_s3 } }), ids)
      p = add(p, 'github_actions_variable', 'role_arn', (i) => ({ repository: { $ref: i.app }, variable_name: 'AWS_ROLE_ARN', value: { $ref: i.deploy } }), ids)
      p = add(p, 'github_actions_variable', 'region', (i) => ({ repository: { $ref: i.app }, variable_name: 'AWS_REGION', value: { $var: 'aws_region' } }), ids)
      return p
    },
  },
  {
    id: 'aws-web',
    icon: 'vm',
    title: { pt: 'AWS: web com Auto Scaling e RDS', en: 'AWS: web with Auto Scaling and RDS' },
    description: {
      pt: 'ALB público (HTTP → HTTPS) na frente de um Auto Scaling group em sub-redes privadas, acesso por Session Manager e PostgreSQL Multi-AZ com senha no Secrets Manager',
      en: 'Public ALB (HTTP → HTTPS) in front of an Auto Scaling group in private subnets, Session Manager access and Multi-AZ PostgreSQL with its password in Secrets Manager',
    },
    build: () => {
      let { p, ids } = awsVpc('aws-web')
      p = awsSg(p, ids, 'alb_sg', 443, { cidr: '0.0.0.0/0' }, 'HTTPS from the internet')
      p = add(p, 'aws_vpc_security_group_ingress_rule', 'alb_http', (i) => ({ security_group_id: { $ref: i.alb_sg }, ip_protocol: 'tcp', from_port: 80, to_port: 80, cidr_ipv4: '0.0.0.0/0', description: 'HTTP, redirected to HTTPS' }), ids)
      p = awsSg(p, ids, 'app_sg', 80, { sg: 'alb_sg' }, 'HTTP from the load balancer')
      p = awsSg(p, ids, 'db_sg', 5432, { sg: 'app_sg' }, 'PostgreSQL from the app')
      p = add(p, 'aws_iam_role', 'app_role', () => ({ name: 'aws-web-app', assume_role_policy: trust('ec2.amazonaws.com') }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'app_ssm', (i) => ({ role: { $ref: i.app_role }, policy_arn: managed('AmazonSSMManagedInstanceCore') }), ids)
      p = add(p, 'aws_iam_instance_profile', 'app_profile', (i) => ({ name: 'aws-web-app', role: { $ref: i.app_role } }), ids)
      p = add(p, 'aws_launch_template', 'app_lt', (i) => ({
        name: 'aws-web-app', instance_type: 't3.small', vpc_security_group_ids: [{ $ref: i.app_sg }],
        iam_instance_profile: [{ name: { $ref: i.app_profile } }],
        user_data: '#!/bin/bash\ndnf install -y nginx\nsystemctl enable --now nginx\n',
        metadata_options: [{ http_tokens: 'required', http_endpoint: 'enabled', http_put_response_hop_limit: 2 }],
        block_device_mappings: [{ device_name: '/dev/xvda', ebs: [{ volume_type: 'gp3', volume_size: 20, encrypted: 'true', delete_on_termination: 'true' }] }],
      }), ids)
      p = add(p, 'aws_lb_target_group', 'app_tg', (i) => ({ name: 'aws-web-app', port: 80, protocol: 'HTTP', target_type: 'instance', vpc_id: { $ref: i.main }, health_check: [{ path: '/', matcher: '200-399', interval: 15, healthy_threshold: 3, unhealthy_threshold: 3 }] }), ids)
      p = add(p, 'aws_lb', 'alb', (i) => ({ name: 'aws-web', load_balancer_type: 'application', internal: false, subnets: PUBLIC(i), security_groups: [{ $ref: i.alb_sg }], drop_invalid_header_fields: true }), ids)
      p = add(p, 'aws_lb_listener', 'https', (i) => ({ load_balancer_arn: { $ref: i.alb }, port: 443, protocol: 'HTTPS', certificate_arn: ACM_PLACEHOLDER, ssl_policy: 'ELBSecurityPolicy-TLS13-1-2-2021-06', default_action: [{ type: 'forward', target_group_arn: { $ref: i.app_tg } }] }), ids)
      p = add(p, 'aws_lb_listener', 'http', (i) => ({ load_balancer_arn: { $ref: i.alb }, port: 80, protocol: 'HTTP', default_action: [{ type: 'redirect', redirect: [{ status_code: 'HTTP_301', protocol: 'HTTPS', port: '443' }] }] }), ids)
      p = add(p, 'aws_autoscaling_group', 'app', (i) => ({ name: 'aws-web-app', min_size: 2, max_size: 6, vpc_zone_identifier: PRIVATE(i), launch_template: [{ name: { $ref: i.app_lt }, version: '$Latest' }], target_group_arns: [{ $ref: i.app_tg }], health_check_type: 'ELB', health_check_grace_period: 120, instance_refresh: [{ strategy: 'Rolling' }] }), ids)
      p = add(p, 'aws_db_subnet_group', 'db_subnets', (i) => ({ name: 'aws-web-db', subnet_ids: PRIVATE(i) }), ids)
      p = add(p, 'aws_db_instance', 'db', (i) => ({
        identifier: 'aws-web-db', engine: 'postgres', engine_version: '17', instance_class: 'db.t4g.medium', allocated_storage: 20, max_allocated_storage: 100,
        db_name: 'app', username: 'dbadmin', manage_master_user_password: true, db_subnet_group_name: { $ref: i.db_subnets }, vpc_security_group_ids: [{ $ref: i.db_sg }],
        multi_az: true, deletion_protection: true, skip_final_snapshot: false, final_snapshot_identifier: 'aws-web-db-final', backup_retention_period: 7, performance_insights_enabled: true,
      }), ids)
      return p
    },
  },
  {
    id: 'aws-containers',
    icon: 'job',
    title: { pt: 'AWS: contêineres (ECS Fargate) e Lambda', en: 'AWS: containers (ECS Fargate) and Lambda' },
    description: {
      pt: 'ECR, serviço ECS Fargate em sub-redes privadas atrás de um ALB, rollback automático, tabela DynamoDB, cache Valkey e uma função Lambda',
      en: 'ECR, an ECS Fargate service in private subnets behind an ALB, automatic rollback, a DynamoDB table, a Valkey cache and a Lambda function',
    },
    build: () => {
      let { p, ids } = awsVpc('aws-containers')
      p = awsSg(p, ids, 'alb_sg', 443, { cidr: '0.0.0.0/0' }, 'HTTPS from the internet')
      p = awsSg(p, ids, 'svc_sg', 8080, { sg: 'alb_sg' }, 'App port from the load balancer')
      p = awsSg(p, ids, 'cache_sg', 6379, { sg: 'svc_sg' }, 'Valkey from the service')
      p = add(p, 'aws_ecr_repository', 'api_repo', () => ({ name: 'aws-containers/api', image_tag_mutability: 'IMMUTABLE', image_scanning_configuration: [{ scan_on_push: true }] }), ids)
      p = add(p, 'aws_iam_role', 'task_exec', () => ({ name: 'aws-containers-task-exec', assume_role_policy: trust('ecs-tasks.amazonaws.com') }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'task_exec_policy', (i) => ({ role: { $ref: i.task_exec }, policy_arn: managed('service-role/AmazonECSTaskExecutionRolePolicy') }), ids)
      p = add(p, 'aws_iam_role', 'task', () => ({ name: 'aws-containers-task', assume_role_policy: trust('ecs-tasks.amazonaws.com') }), ids)
      p = add(p, 'aws_dynamodb_table', 'orders', () => ({ name: 'aws-containers-orders', hash_key: 'pk', range_key: 'sk', attribute: [{ name: 'pk', type: 'S' }, { name: 'sk', type: 'S' }, { name: 'status', type: 'S' }], global_secondary_index: [{ name: 'by-status', projection_type: 'ALL', key_schema: [{ attribute_name: 'status', key_type: 'HASH' }, { attribute_name: 'sk', key_type: 'RANGE' }] }], point_in_time_recovery: [{ enabled: true }], ttl: [{ attribute_name: 'expires_at', enabled: true }] }), ids)
      p = add(p, 'aws_iam_policy', 'orders_rw', () => ({ name: 'AwsContainersOrdersRw', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:Query'], Resource: ['arn:aws:dynamodb:*:*:table/aws-containers-orders', 'arn:aws:dynamodb:*:*:table/aws-containers-orders/index/*'] }] }, null, 2) }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'task_orders', (i) => ({ role: { $ref: i.task }, policy_arn: { $ref: i.orders_rw } }), ids)
      p = add(p, 'aws_ecs_cluster', 'ecs', () => ({ name: 'aws-containers', setting: [{ name: 'containerInsights', value: 'enhanced' }] }), ids)
      p = add(p, 'aws_ecs_task_definition', 'api_task', (i) => ({
        family: 'aws-containers-api', requires_compatibilities: ['FARGATE'], network_mode: 'awsvpc', cpu: '512', memory: '1024',
        execution_role_arn: { $ref: i.task_exec }, task_role_arn: { $ref: i.task },
        container_definitions: JSON.stringify([{ name: 'api', image: 'public.ecr.aws/nginx/nginx:stable', essential: true, portMappings: [{ containerPort: 8080, protocol: 'tcp' }], environment: [{ name: 'TABLE', value: 'aws-containers-orders' }] }], null, 2),
        runtime_platform: [{ operating_system_family: 'LINUX', cpu_architecture: 'ARM64' }],
      }), ids)
      p = add(p, 'aws_lb_target_group', 'api_tg', (i) => ({ name: 'aws-containers-api', port: 8080, protocol: 'HTTP', target_type: 'ip', vpc_id: { $ref: i.main }, health_check: [{ path: '/health', matcher: '200', interval: 15, healthy_threshold: 3, unhealthy_threshold: 3 }], deregistration_delay: '30' }), ids)
      p = add(p, 'aws_lb', 'alb', (i) => ({ name: 'aws-containers', load_balancer_type: 'application', internal: false, subnets: PUBLIC(i), security_groups: [{ $ref: i.alb_sg }], drop_invalid_header_fields: true }), ids)
      p = add(p, 'aws_lb_listener', 'https', (i) => ({ load_balancer_arn: { $ref: i.alb }, port: 443, protocol: 'HTTPS', certificate_arn: ACM_PLACEHOLDER, ssl_policy: 'ELBSecurityPolicy-TLS13-1-2-2021-06', default_action: [{ type: 'forward', target_group_arn: { $ref: i.api_tg } }] }), ids)
      p = add(p, 'aws_ecs_service', 'api', (i) => ({
        name: 'api', cluster: { $ref: i.ecs }, task_definition: { $ref: i.api_task }, desired_count: 2, launch_type: 'FARGATE',
        network_configuration: [{ subnets: PRIVATE(i), security_groups: [{ $ref: i.svc_sg }], assign_public_ip: false }],
        load_balancer: [{ target_group_arn: { $ref: i.api_tg }, container_name: 'api', container_port: 8080 }],
        deployment_circuit_breaker: [{ enable: true, rollback: true }], health_check_grace_period_seconds: 60, propagate_tags: 'SERVICE',
      }), ids)
      p = add(p, 'aws_elasticache_subnet_group', 'cache_subnets', (i) => ({ name: 'aws-containers-cache', subnet_ids: PRIVATE(i) }), ids)
      p = add(p, 'aws_elasticache_replication_group', 'cache', (i) => ({ replication_group_id: 'aws-containers', description: 'Session and response cache', engine: 'valkey', node_type: 'cache.t4g.small', num_cache_clusters: 2, automatic_failover_enabled: true, multi_az_enabled: true, subnet_group_name: { $ref: i.cache_subnets }, security_group_ids: [{ $ref: i.cache_sg }], at_rest_encryption_enabled: 'true', transit_encryption_enabled: true }), ids)
      p = add(p, 'aws_iam_role', 'fn_role', () => ({ name: 'aws-containers-worker', assume_role_policy: trust('lambda.amazonaws.com') }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'fn_logs', (i) => ({ role: { $ref: i.fn_role }, policy_arn: managed('service-role/AWSLambdaBasicExecutionRole') }), ids)
      p = add(p, 'aws_cloudwatch_log_group', 'fn_logs_group', () => ({ name: '/aws/lambda/aws-containers-worker', retention_in_days: 30 }), ids)
      p = add(p, 'aws_lambda_function', 'worker', (i) => ({ function_name: 'aws-containers-worker', role: { $ref: i.fn_role }, package_type: 'Zip', runtime: 'python3.13', handler: 'app.handler', s3_bucket: 'aws-containers-artifacts', s3_key: 'worker/app.zip', architectures: ['arm64'], memory_size: 512, timeout: 30, environment: [{ variables: { TABLE: 'aws-containers-orders' } }], logging_config: [{ log_format: 'JSON', log_group: { $ref: i.fn_logs_group } }] }), ids)
      return p
    },
  },
  {
    id: 'aws-eks',
    icon: 'gke',
    title: { pt: 'AWS: EKS', en: 'AWS: EKS' },
    description: {
      pt: 'Cluster EKS com API só pela VPC, acesso por entradas de acesso (API), logs do control plane e node group gerenciado nas sub-redes privadas',
      en: 'EKS cluster with a VPC-only API, access entries (API) authentication, control plane logs and a managed node group in private subnets',
    },
    build: () => {
      let { p, ids } = awsVpc('aws-eks')
      p = add(p, 'aws_iam_role', 'cluster_role', () => ({ name: 'aws-eks-cluster', assume_role_policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'eks.amazonaws.com' }, Action: ['sts:AssumeRole', 'sts:TagSession'] }] }, null, 2) }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'cluster_policy', (i) => ({ role: { $ref: i.cluster_role }, policy_arn: managed('AmazonEKSClusterPolicy') }), ids)
      p = add(p, 'aws_iam_role', 'nodes_role', () => ({ name: 'aws-eks-nodes', assume_role_policy: trust('ec2.amazonaws.com') }), ids)
      for (const [n, pol] of [['worker', 'AmazonEKSWorkerNodePolicy'], ['cni', 'AmazonEKS_CNI_Policy'], ['ecr', 'AmazonEC2ContainerRegistryReadOnly'], ['ssm', 'AmazonSSMManagedInstanceCore']] as const) {
        p = add(p, 'aws_iam_role_policy_attachment', `nodes_${n}`, (i) => ({ role: { $ref: i.nodes_role }, policy_arn: managed(pol) }), ids)
      }
      p = add(p, 'aws_eks_cluster', 'eks', (i) => ({
        name: 'aws-eks', role_arn: { $ref: i.cluster_role }, version: '1.34',
        vpc_config: [{ subnet_ids: PRIVATE(i), endpoint_private_access: true, endpoint_public_access: false }],
        access_config: [{ authentication_mode: 'API', bootstrap_cluster_creator_admin_permissions: true }],
        enabled_cluster_log_types: ['api', 'audit', 'authenticator'],
        upgrade_policy: [{ support_type: 'STANDARD' }],
      }), ids)
      p = add(p, 'aws_eks_node_group', 'general', (i) => ({ cluster_name: { $ref: i.eks }, node_group_name: 'general', node_role_arn: { $ref: i.nodes_role }, subnet_ids: PRIVATE(i), scaling_config: [{ min_size: 2, max_size: 6, desired_size: 2 }], instance_types: ['m7i.large'], capacity_type: 'ON_DEMAND', ami_type: 'AL2023_x86_64_STANDARD' }), ids)
      p = add(p, 'aws_eks_node_group', 'spot', (i) => ({ cluster_name: { $ref: i.eks }, node_group_name: 'spot', node_role_arn: { $ref: i.nodes_role }, subnet_ids: PRIVATE(i), scaling_config: [{ min_size: 0, max_size: 10, desired_size: 1 }], instance_types: ['m7i.large', 'm6i.large', 'm7a.large'], capacity_type: 'SPOT', labels: { capacity: 'spot' } }), ids)
      return p
    },
  },
  {
    id: 'aws-static-site',
    icon: 'cdn',
    title: { pt: 'AWS: site estático (S3 + CloudFront)', en: 'AWS: static site (S3 + CloudFront)' },
    description: {
      pt: 'Bucket S3 privado (versionado, criptografado, sem acesso público) servido pelo CloudFront via Origin Access Control, com domínio próprio no Route 53 e certificado ACM validado por DNS',
      en: 'Private S3 bucket (versioned, encrypted, no public access) served by CloudFront through Origin Access Control, with a custom domain in Route 53 and a DNS-validated ACM certificate',
    },
    build: () => {
      const ids: Record<string, string> = {}
      let p = emptyProject('aws-static-site')
      p = add(p, 'aws_s3_bucket', 'site', () => ({ bucket: 'aws-static-site-content-example' }), ids)
      p = add(p, 'aws_s3_bucket_versioning', 'site_versioning', (i) => ({ bucket: { $ref: i.site } }), ids)
      // SSE-S3: CloudFront cannot decrypt objects under the AWS managed aws/s3 KMS key.
      p = add(p, 'aws_s3_bucket_server_side_encryption_configuration', 'site_encryption', (i) => ({ bucket: { $ref: i.site }, rule: [{ apply_server_side_encryption_by_default: [{ sse_algorithm: 'AES256' }], bucket_key_enabled: true }] }), ids)
      p = add(p, 'aws_s3_bucket_public_access_block', 'site_public_access', (i) => ({ bucket: { $ref: i.site } }), ids)
      p = add(p, 'aws_s3_bucket_lifecycle_configuration', 'site_lifecycle', (i) => ({ bucket: { $ref: i.site }, rule: [{ id: 'old-versions', status: 'Enabled', filter: [{}], noncurrent_version_expiration: [{ noncurrent_days: 30 }], abort_incomplete_multipart_upload: [{ days_after_initiation: 7 }] }] }), ids)
      p = add(p, 'aws_route53_zone', 'zone', () => ({ name: 'example.com' }), ids)
      p = add(p, 'aws_acm_certificate', 'cert', () => ({ domain_name: 'www.example.com', validation_method: 'DNS' }), ids)
      p = add(p, 'aws_route53_record', 'cert_validation_record', (i) => ({ zone_id: { $ref: i.zone }, name: { $ref: i.cert }, type: 'CNAME', ttl: 60, records: [{ $ref: i.cert }] }), ids)
      p = add(p, 'aws_acm_certificate_validation', 'cert_validation', (i) => ({ certificate_arn: { $ref: i.cert }, validation_record_fqdns: [{ $ref: i.cert_validation_record }] }), ids)
      p = add(p, 'aws_cloudfront_origin_access_control', 'site_oac', () => ({}), ids)
      p = add(p, 'aws_cloudfront_distribution', 'cdn', (i) => ({
        aliases: ['www.example.com'], default_root_object: 'index.html', price_class: 'PriceClass_100',
        origin: [{ origin_id: 's3-site', domain_name: { $ref: i.site }, origin_access_control_id: { $ref: i.site_oac } }],
        default_cache_behavior: [{ target_origin_id: 's3-site', viewer_protocol_policy: 'redirect-to-https', allowed_methods: ['GET', 'HEAD'], cached_methods: ['GET', 'HEAD'], compress: true, cache_policy_id: '658327ea-f89d-4fab-a63d-7e88639e58f6', response_headers_policy_id: '67f7725c-6f97-4210-82d7-5512b31e9d03' }],
        custom_error_response: [403, 404].map((code) => ({ error_code: code, response_code: 200, response_page_path: '/index.html' })),
        restrictions: [{ geo_restriction: [{ restriction_type: 'none' }] }],
        viewer_certificate: [{ cloudfront_default_certificate: false, acm_certificate_arn: { $ref: i.cert_validation }, ssl_support_method: 'sni-only', minimum_protocol_version: 'TLSv1.2_2021' }],
      }), ids)
      p = add(p, 'aws_s3_bucket_policy', 'site_policy', (i) => ({ bucket: { $ref: i.site }, policy: { $ref: i.cdn } }), ids)
      p = add(p, 'aws_route53_record', 'www', (i) => ({ zone_id: { $ref: i.zone }, name: 'www.example.com', type: 'A', ttl: undefined, alias: [{ name: { $ref: i.cdn }, zone_id: { $ref: i.cdn }, evaluate_target_health: false }] }), ids)
      return p
    },
  },
  {
    id: 'aws-serverless-api',
    icon: 'api',
    title: { pt: 'AWS: API serverless (API Gateway + Lambda)', en: 'AWS: serverless API (API Gateway + Lambda)' },
    description: {
      pt: 'API HTTP com limites e logs de acesso na frente de uma Lambda com DynamoDB, fila SQS com DLQ alimentada por um tópico SNS, agendamento no EventBridge e alarmes no CloudWatch',
      en: 'HTTP API with limits and access logs in front of a Lambda with DynamoDB, an SQS queue with a DLQ fed by an SNS topic, an EventBridge schedule and CloudWatch alarms',
    },
    build: () => {
      const ids: Record<string, string> = {}
      const n = 'aws-serverless-api'
      let p = emptyProject(n)
      p = add(p, 'aws_dynamodb_table', 'items', () => ({ name: `${n}-items`, hash_key: 'pk', range_key: 'sk', attribute: [{ name: 'pk', type: 'S' }, { name: 'sk', type: 'S' }], point_in_time_recovery: [{ enabled: true }] }), ids)
      p = add(p, 'aws_iam_role', 'fn_role', () => ({ name: `${n}-fn`, assume_role_policy: trust('lambda.amazonaws.com') }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'fn_logs', (i) => ({ role: { $ref: i.fn_role }, policy_arn: managed('service-role/AWSLambdaBasicExecutionRole') }), ids)
      p = add(p, 'aws_iam_policy', 'items_rw', () => ({ name: 'AwsServerlessApiItemsRw', policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:Query'], Resource: `arn:aws:dynamodb:*:*:table/${n}-items` }, { Effect: 'Allow', Action: ['sqs:SendMessage'], Resource: `arn:aws:sqs:*:*:${n}-jobs` }] }, null, 2) }), ids)
      p = add(p, 'aws_iam_role_policy_attachment', 'fn_items', (i) => ({ role: { $ref: i.fn_role }, policy_arn: { $ref: i.items_rw } }), ids)
      p = add(p, 'aws_cloudwatch_log_group', 'fn_log_group', () => ({ name: `/aws/lambda/${n}`, retention_in_days: 30 }), ids)
      p = add(p, 'aws_lambda_function', 'api_fn', (i) => ({ function_name: n, role: { $ref: i.fn_role }, package_type: 'Zip', runtime: 'python3.13', handler: 'app.handler', s3_bucket: `${n}-artifacts`, s3_key: 'api/app.zip', architectures: ['arm64'], memory_size: 512, timeout: 10, environment: [{ variables: { TABLE: `${n}-items`, QUEUE: `${n}-jobs` } }], logging_config: [{ log_format: 'JSON', log_group: { $ref: i.fn_log_group } }] }), ids)
      p = add(p, 'aws_apigatewayv2_api', 'api', () => ({ name: n, protocol_type: 'HTTP', cors_configuration: [{ allow_origins: ['https://app.example.com'], allow_methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], allow_headers: ['content-type', 'authorization'], max_age: 3600 }] }), ids)
      p = add(p, 'aws_apigatewayv2_integration', 'api_lambda', (i) => ({ api_id: { $ref: i.api }, integration_type: 'AWS_PROXY', integration_uri: { $ref: i.api_fn }, integration_method: 'POST', payload_format_version: '2.0' }), ids)
      p = add(p, 'aws_apigatewayv2_route', 'api_default', (i) => ({ api_id: { $ref: i.api }, route_key: '$default', target: { $ref: i.api_lambda } }), ids)
      p = add(p, 'aws_cloudwatch_log_group', 'api_log_group', () => ({ name: `/aws/apigateway/${n}`, retention_in_days: 30 }), ids)
      p = add(p, 'aws_apigatewayv2_stage', 'api_stage', (i) => ({ api_id: { $ref: i.api }, name: '$default', auto_deploy: true, default_route_settings: [{ throttling_rate_limit: 100, throttling_burst_limit: 200 }], access_log_settings: [{ destination_arn: { $ref: i.api_log_group }, format: JSON.stringify({ requestId: '$context.requestId', ip: '$context.identity.sourceIp', method: '$context.httpMethod', path: '$context.path', status: '$context.status', latency: '$context.responseLatency' }) }] }), ids)
      p = add(p, 'aws_lambda_permission', 'api_invoke', (i) => ({ function_name: { $ref: i.api_fn }, principal: 'apigateway.amazonaws.com', source_arn: { $ref: i.api } }), ids)
      p = add(p, 'aws_sqs_queue', 'jobs_dlq', () => ({ name: `${n}-jobs-dlq`, message_retention_seconds: 1209600 }), ids)
      p = add(p, 'aws_sqs_queue', 'jobs', (i) => ({ name: `${n}-jobs`, visibility_timeout_seconds: 60, redrive_policy: { $ref: i.jobs_dlq } }), ids)
      p = add(p, 'aws_sns_topic', 'events', () => ({ name: `${n}-events` }), ids)
      p = add(p, 'aws_sns_topic_subscription', 'events_to_jobs', (i) => ({ topic_arn: { $ref: i.events }, protocol: 'sqs', endpoint: { $ref: i.jobs }, raw_message_delivery: true }), ids)
      p = add(p, 'aws_sqs_queue_policy', 'jobs_policy', (i) => ({ queue_url: { $ref: i.jobs }, policy: { $ref: i.events_to_jobs } }), ids)
      p = add(p, 'aws_cloudwatch_event_rule', 'nightly', () => ({ name: `${n}-nightly`, description: 'Nightly cleanup', schedule_expression: 'cron(0 3 * * ? *)' }), ids)
      p = add(p, 'aws_cloudwatch_event_target', 'nightly_fn', (i) => ({ rule: { $ref: i.nightly }, arn: { $ref: i.api_fn }, input: '{"task": "cleanup"}' }), ids)
      p = add(p, 'aws_lambda_permission', 'nightly_invoke', (i) => ({ function_name: { $ref: i.api_fn }, principal: 'events.amazonaws.com', source_arn: { $ref: i.nightly } }), ids)
      p = add(p, 'aws_sns_topic', 'alerts', () => ({ name: `${n}-alerts` }), ids)
      p = add(p, 'aws_cloudwatch_metric_alarm', 'fn_errors', (i) => ({ alarm_name: `${n}-errors`, alarm_description: 'Lambda errors', namespace: 'AWS/Lambda', metric_name: 'Errors', dimensions: { FunctionName: n }, statistic: 'Sum', comparison_operator: 'GreaterThanThreshold', threshold: 0, period: 300, evaluation_periods: 1, treat_missing_data: 'notBreaching', alarm_actions: [{ $ref: i.alerts }] }), ids)
      p = add(p, 'aws_cloudwatch_metric_alarm', 'dlq_messages', (i) => ({ alarm_name: `${n}-dlq`, alarm_description: 'Messages in the dead-letter queue', namespace: 'AWS/SQS', metric_name: 'ApproximateNumberOfMessagesVisible', dimensions: { QueueName: `${n}-jobs-dlq` }, statistic: 'Maximum', comparison_operator: 'GreaterThanThreshold', threshold: 0, period: 300, evaluation_periods: 1, treat_missing_data: 'notBreaching', alarm_actions: [{ $ref: i.alerts }] }), ids)
      return p
    },
  },
]

/** Workflow of the GitHub → Google Cloud template: tests on every PR, keyless deploy on main. */
export const DEPLOY_WORKFLOW = `name: deploy

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  id-token: write

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: echo "Run your tests here"

  deploy:
    if: github.event_name == 'push'
    needs: test
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v5
      - uses: google-github-actions/auth@v3
        with:
          workload_identity_provider: \${{ vars.GCP_WORKLOAD_IDENTITY_PROVIDER }}
          service_account: \${{ vars.GCP_SERVICE_ACCOUNT }}
      - uses: google-github-actions/setup-gcloud@v3
      - run: gcloud auth configure-docker \${{ vars.GCP_REGION }}-docker.pkg.dev --quiet
`
