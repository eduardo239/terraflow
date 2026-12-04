import { isRef, type BlockItem, type FieldDef, type Issue, type ResourceDef, type ResourceLike, type StringField, type ValidateCtx, type Values } from '../types'
import { GCP_NAME, labelsField, projectField, target } from './common'

type Out = Omit<Issue, 'resource'>[]

const first = (v: Values[string]) => (v as BlockItem[] | undefined)?.[0]
const on = (v: Values[string]) => (first(v) ? first(v)! : undefined)
const slug = (base: string) => base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^[^a-z]+/, '').slice(0, 40).replace(/-+$/, '') || 'gke'

const LOCATIONS = ['us-central1', 'us-east1', 'southamerica-east1', 'europe-west1', 'us-central1-a', 'southamerica-east1-a']
const MACHINES = ['e2-standard-4', 'e2-standard-8', 'n2-standard-4', 'n2d-standard-4', 'c3-standard-4', 't2a-standard-4', 'g2-standard-8', 'a2-highgpu-1g', 'a3-highgpu-8g']
const GPUS = ['nvidia-l4', 'nvidia-tesla-t4', 'nvidia-tesla-a100', 'nvidia-a100-80gb', 'nvidia-h100-80gb', 'nvidia-h200-141gb']
const NODE_ROLES = ['roles/container.defaultNodeServiceAccount', 'roles/logging.logWriter', 'roles/monitoring.metricWriter', 'roles/artifactregistry.reader']

/** Location of a cluster value: literal, module variable, or the default region. */
const loc = (v: Values[string]) => (typeof v === 'string' && v ? v : isRef(v) ? '' : 'var.region')
const isZone = (s: string) => /-[a-z]$/.test(s)
const regionOfLoc = (s: string) => (isZone(s) ? s.replace(/-[a-z]$/, '') : s)

const saEmail = (attr = 'service_account'): StringField => ({
  attr, kind: 'string', label: { pt: 'Conta de serviço dos nós', en: 'Node service account' },
  help: { pt: 'Conta só com os papéis de nó (logs, métricas, leitura de imagens). Vazio = conta padrão do Compute Engine, ampla demais.', en: 'Account with only node roles (logs, metrics, image pulls). Empty = the Compute Engine default account, far too broad.' },
  ref: { targets: ['google_service_account'], output: 'email' }, autoLink: true,
  pattern: { re: '^\\S+@\\S+\\.iam\\.gserviceaccount\\.com$', msg: { pt: 'E-mail de conta de serviço.', en: 'Service account email.' } },
})
const toggle = (attr: string, label: StringField['label'], key: 'enabled' | 'disabled', value: boolean, help?: StringField['help']): FieldDef => ({
  attr, kind: 'block', label, help, max: 1,
  fields: [{ attr: key, kind: 'bool', label: key === 'enabled' ? { pt: 'Ativado', en: 'Enabled' } : { pt: 'Desativado', en: 'Disabled' }, required: true, default: value }],
})

// ------------------------------------------------------------------ cluster

export const gkeCluster: ResourceDef = {
  type: 'google_container_cluster',
  label: { pt: 'Cluster GKE', en: 'GKE cluster' },
  short: 'GKE',
  description: {
    pt: 'Cluster Kubernetes. Autopilot: o Google gerencia nós, escala e segurança. Standard: você cria os node pools.',
    en: 'Kubernetes cluster. Autopilot: Google manages nodes, scaling and security. Standard: you create the node pools.',
  },
  icon: 'gke', color: '#326ce5', lane: 'gke-cluster', group: 'gke', prefix: 'gke', docs: 'container_cluster',
  autoName: slug,
  uniqueKey: (v) => `${loc(v.location)}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z]([-a-z0-9]{0,38}[a-z0-9])?$', msg: { pt: 'Até 40 caracteres: minúsculas, números e hífens, começando com letra.', en: 'Up to 40 characters: lowercase letters, digits and hyphens, starting with a letter.' } } },
    { attr: 'location', kind: 'string', label: { pt: 'Região ou zona', en: 'Region or zone' }, help: { pt: 'Região = control plane em 3 zonas (recomendado). Zona = control plane numa zona só.', en: 'Region = control plane in 3 zones (recommended). Zone = control plane in a single zone.' }, required: true, default: { $var: 'region' }, vars: ['region', 'zone'], suggestions: LOCATIONS },
    { attr: 'enable_autopilot', kind: 'bool', label: { pt: 'Autopilot', en: 'Autopilot' }, help: { pt: 'Desligado = Standard: crie node pools (google_container_node_pool).', en: 'Off = Standard: create node pools (google_container_node_pool).' }, default: true },
    { attr: 'network', kind: 'string', label: { pt: 'Rede VPC', en: 'VPC network' }, ref: { targets: ['google_compute_network'], output: 'id' }, autoLink: true },
    { attr: 'subnetwork', kind: 'string', label: { pt: 'Sub-rede', en: 'Subnet' }, help: { pt: 'Use uma sub-rede com faixas secundárias para pods e services.', en: 'Use a subnet with secondary ranges for pods and services.' }, ref: { targets: ['google_compute_subnetwork'], output: 'id' }, autoLink: true },
    {
      attr: 'ip_allocation_policy', kind: 'block', label: { pt: 'IPs de pods e services (VPC nativa)', en: 'Pod and service IPs (VPC-native)' }, max: 1,
      fields: [
        { attr: 'cluster_secondary_range_name', kind: 'string', label: { pt: 'Faixa secundária dos pods', en: 'Pods secondary range' }, placeholder: 'pods', pattern: GCP_NAME },
        { attr: 'services_secondary_range_name', kind: 'string', label: { pt: 'Faixa secundária dos services', en: 'Services secondary range' }, placeholder: 'services', pattern: GCP_NAME },
        { attr: 'stack_type', kind: 'enum', label: { pt: 'Pilha', en: 'Stack' }, options: ['IPV4', 'IPV4_IPV6'], advanced: true },
      ],
    },
    {
      attr: 'private_cluster_config', kind: 'block', label: { pt: 'Nós privados', en: 'Private nodes' }, max: 1,
      fields: [
        { attr: 'enable_private_nodes', kind: 'bool', label: { pt: 'Nós sem IP público', en: 'Nodes without public IPs' }, help: { pt: 'Saída para a internet pelo Cloud NAT.', en: 'Internet egress through Cloud NAT.' }, default: true },
        { attr: 'enable_private_endpoint', kind: 'bool', label: { pt: 'Control plane só por IP privado', en: 'Control plane on private IP only' }, advanced: true },
        { attr: 'master_ipv4_cidr_block', kind: 'string', label: { pt: 'Faixa /28 do control plane', en: 'Control plane /28 range' }, help: { pt: 'Só para clusters antigos com peering; os novos usam Private Service Connect.', en: 'Only for older peering-based clusters; new ones use Private Service Connect.' }, cidr: true, advanced: true },
        toggle('master_global_access_config', { pt: 'Acesso global ao control plane', en: 'Global control plane access' }, 'enabled', true),
      ],
    },
    {
      attr: 'control_plane_endpoints_config', kind: 'block', label: { pt: 'Acesso ao control plane', en: 'Control plane access' }, max: 1,
      fields: [
        { attr: 'dns_endpoint_config', kind: 'block', label: { pt: 'Endpoint DNS (recomendado)', en: 'DNS endpoint (recommended)' }, help: { pt: 'kubectl pelo DNS com IAM, sem expor IP.', en: 'kubectl over DNS with IAM, without exposing an IP.' }, max: 1, fields: [
          { attr: 'allow_external_traffic', kind: 'bool', label: { pt: 'Permitir de fora da VPC (com IAM)', en: 'Allow from outside the VPC (with IAM)' }, default: true },
        ] },
        { attr: 'ip_endpoints_config', kind: 'block', label: { pt: 'Endpoints por IP', en: 'IP endpoints' }, max: 1, fields: [
          { attr: 'enabled', kind: 'bool', label: { pt: 'Ativados', en: 'Enabled' }, default: true },
        ] },
      ],
    },
    {
      attr: 'master_authorized_networks_config', kind: 'block', label: { pt: 'Redes autorizadas no control plane', en: 'Control plane authorized networks' }, max: 1,
      fields: [
        { attr: 'cidr_blocks', kind: 'block', label: { pt: 'Faixa', en: 'Range' }, fields: [
          { attr: 'cidr_block', kind: 'string', label: { pt: 'CIDR', en: 'CIDR' }, required: true, cidr: true, placeholder: '203.0.113.0/24' },
          { attr: 'display_name', kind: 'string', label: { pt: 'Nome', en: 'Name' } },
        ] },
        { attr: 'gcp_public_cidrs_access_enabled', kind: 'bool', label: { pt: 'Liberar IPs públicos do Google Cloud', en: 'Allow Google Cloud public IPs' }, advanced: true },
        { attr: 'private_endpoint_enforcement_enabled', kind: 'bool', label: { pt: 'Aplicar também ao endpoint privado', en: 'Enforce on the private endpoint too' }, advanced: true },
      ],
    },
    {
      attr: 'workload_identity_config', kind: 'block', label: { pt: 'Workload Identity', en: 'Workload Identity' }, help: { pt: 'Pods usam contas de serviço do Google sem chave.', en: 'Pods use Google service accounts without keys.' }, max: 1,
      fields: [{ attr: 'workload_pool', kind: 'string', label: { pt: 'Pool', en: 'Pool' }, default: { $var: 'project_id' }, vars: ['project_id'], varFormat: '{var}.svc.id.goog', ref: { targets: ['google_project'], output: 'project_id', format: '{}.svc.id.goog' }, pattern: { re: '^[a-z][a-z0-9-]{4,28}[a-z0-9]\\.svc\\.id\\.goog$', msg: { pt: 'Use PROJETO.svc.id.goog.', en: 'Use PROJECT.svc.id.goog.' } } }],
    },
    { attr: 'release_channel', kind: 'block', label: { pt: 'Canal de versões', en: 'Release channel' }, max: 1, fields: [{ attr: 'channel', kind: 'enum', label: { pt: 'Canal', en: 'Channel' }, options: ['RAPID', 'REGULAR', 'STABLE', 'EXTENDED', 'UNSPECIFIED'], default: 'REGULAR', required: true }] },
    {
      attr: 'maintenance_policy', kind: 'block', label: { pt: 'Janela de manutenção', en: 'Maintenance window' }, max: 1,
      fields: [
        { attr: 'recurring_window', kind: 'block', label: { pt: 'Janela recorrente', en: 'Recurring window' }, max: 1, fields: [
          { attr: 'start_time', kind: 'string', label: { pt: 'Início (UTC)', en: 'Start (UTC)' }, required: true, default: '2026-01-01T06:00:00Z', pattern: { re: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$', msg: { pt: 'Data e hora RFC 3339 em UTC.', en: 'RFC 3339 date and time in UTC.' } } },
          { attr: 'end_time', kind: 'string', label: { pt: 'Fim (UTC)', en: 'End (UTC)' }, required: true, default: '2026-01-01T10:00:00Z', pattern: { re: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$', msg: { pt: 'Data e hora RFC 3339 em UTC.', en: 'RFC 3339 date and time in UTC.' } } },
          { attr: 'recurrence', kind: 'string', label: { pt: 'Recorrência (RRULE)', en: 'Recurrence (RRULE)' }, required: true, default: 'FREQ=WEEKLY;BYDAY=SA,SU', suggestions: ['FREQ=WEEKLY;BYDAY=SA,SU', 'FREQ=DAILY'] },
        ] },
        { attr: 'daily_maintenance_window', kind: 'block', label: { pt: 'Janela diária', en: 'Daily window' }, max: 1, advanced: true, fields: [
          { attr: 'start_time', kind: 'string', label: { pt: 'Início (HH:MM UTC)', en: 'Start (HH:MM UTC)' }, required: true, placeholder: '03:00', pattern: { re: '^([01]\\d|2[0-3]):[0-5]\\d$', msg: { pt: 'HH:MM.', en: 'HH:MM.' } } },
        ] },
      ],
    },
    {
      attr: 'addons_config', kind: 'block', label: { pt: 'Complementos', en: 'Add-ons' }, max: 1, advanced: true,
      fields: [
        toggle('gcs_fuse_csi_driver_config', { pt: 'Cloud Storage FUSE (CSI)', en: 'Cloud Storage FUSE (CSI)' }, 'enabled', true),
        toggle('gcp_filestore_csi_driver_config', { pt: 'Filestore (CSI)', en: 'Filestore (CSI)' }, 'enabled', false),
        toggle('gce_persistent_disk_csi_driver_config', { pt: 'Persistent Disk (CSI)', en: 'Persistent Disk (CSI)' }, 'enabled', true),
        toggle('gke_backup_agent_config', { pt: 'Backup for GKE', en: 'Backup for GKE' }, 'enabled', false),
        toggle('config_connector_config', { pt: 'Config Connector', en: 'Config Connector' }, 'enabled', false),
        toggle('dns_cache_config', { pt: 'NodeLocal DNSCache', en: 'NodeLocal DNSCache' }, 'enabled', false),
        toggle('http_load_balancing', { pt: 'Balanceamento HTTP (Ingress)', en: 'HTTP load balancing (Ingress)' }, 'disabled', false),
        toggle('horizontal_pod_autoscaling', { pt: 'Escala horizontal de pods', en: 'Horizontal pod autoscaling' }, 'disabled', false),
      ],
    },
    { attr: 'gateway_api_config', kind: 'block', label: { pt: 'Gateway API', en: 'Gateway API' }, max: 1, fields: [{ attr: 'channel', kind: 'enum', label: { pt: 'Canal', en: 'Channel' }, options: ['CHANNEL_STANDARD', 'CHANNEL_DISABLED'], default: 'CHANNEL_STANDARD', required: true }] },
    { attr: 'datapath_provider', kind: 'enum', label: { pt: 'Dataplane', en: 'Dataplane' }, help: { pt: 'ADVANCED_DATAPATH = GKE Dataplane V2 (eBPF, network policies). Autopilot já usa.', en: 'ADVANCED_DATAPATH = GKE Dataplane V2 (eBPF, network policies). Autopilot already uses it.' }, options: ['ADVANCED_DATAPATH', 'LEGACY_DATAPATH'], advanced: true },
    toggle('secret_manager_config', { pt: 'Secret Manager (CSI)', en: 'Secret Manager (CSI)' }, 'enabled', true),
    { attr: 'security_posture_config', kind: 'block', label: { pt: 'Postura de segurança', en: 'Security posture' }, max: 1, advanced: true, fields: [
      { attr: 'mode', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['BASIC', 'ENTERPRISE', 'DISABLED'] },
      { attr: 'vulnerability_mode', kind: 'enum', label: { pt: 'Varredura de vulnerabilidades', en: 'Vulnerability scanning' }, options: ['VULNERABILITY_BASIC', 'VULNERABILITY_ENTERPRISE', 'VULNERABILITY_DISABLED'] },
    ] },
    { attr: 'binary_authorization', kind: 'block', label: { pt: 'Binary Authorization', en: 'Binary Authorization' }, max: 1, advanced: true, fields: [
      { attr: 'evaluation_mode', kind: 'enum', label: { pt: 'Avaliação', en: 'Evaluation' }, options: ['PROJECT_SINGLETON_POLICY_ENFORCE', 'DISABLED'] },
    ] },
    { attr: 'database_encryption', kind: 'block', label: { pt: 'Criptografar Secrets com CMEK', en: 'Encrypt Secrets with CMEK' }, max: 1, advanced: true, fields: [
      { attr: 'state', kind: 'enum', label: { pt: 'Estado', en: 'State' }, options: ['ENCRYPTED', 'DECRYPTED'], required: true, default: 'ENCRYPTED' },
      { attr: 'key_name', kind: 'string', label: { pt: 'Chave do Cloud KMS', en: 'Cloud KMS key' }, placeholder: 'projects/P/locations/R/keyRings/K/cryptoKeys/C' },
    ] },
    {
      attr: 'cluster_autoscaling', kind: 'block', label: { pt: 'Escala e provisionamento de nós', en: 'Node autoscaling and provisioning' }, max: 1, advanced: true,
      help: { pt: 'No Autopilot só vale a conta de serviço dos nós. No Standard, ativa o provisionamento automático de node pools.', en: 'On Autopilot only the node service account applies. On Standard, turns on node auto-provisioning.' },
      fields: [
        { attr: 'enabled', kind: 'bool', label: { pt: 'Provisionamento automático (Standard)', en: 'Auto-provisioning (Standard)' } },
        { attr: 'autoscaling_profile', kind: 'enum', label: { pt: 'Perfil', en: 'Profile' }, options: ['BALANCED', 'OPTIMIZE_UTILIZATION'] },
        { attr: 'resource_limits', kind: 'block', label: { pt: 'Limite', en: 'Limit' }, fields: [
          { attr: 'resource_type', kind: 'enum', label: { pt: 'Recurso', en: 'Resource' }, options: ['cpu', 'memory', 'nvidia-l4', 'nvidia-tesla-t4', 'nvidia-tesla-a100'], required: true },
          { attr: 'minimum', kind: 'number', label: { pt: 'Mínimo', en: 'Min' }, min: 0, integer: true },
          { attr: 'maximum', kind: 'number', label: { pt: 'Máximo', en: 'Max' }, required: true, min: 1, integer: true },
        ] },
        { attr: 'auto_provisioning_defaults', kind: 'block', label: { pt: 'Padrões dos nós', en: 'Node defaults' }, max: 1, fields: [
          saEmail(),
          { attr: 'oauth_scopes', kind: 'list', label: { pt: 'Escopos OAuth', en: 'OAuth scopes' }, default: ['https://www.googleapis.com/auth/cloud-platform'] },
        ] },
      ],
    },
    { attr: 'cost_management_config', kind: 'block', label: { pt: 'Alocação de custos por namespace', en: 'Cost allocation by namespace' }, max: 1, advanced: true, fields: [{ attr: 'enabled', kind: 'bool', label: { pt: 'Ativada', en: 'Enabled' }, required: true, default: true }] },
    { attr: 'monitoring_config', kind: 'block', label: { pt: 'Monitoramento', en: 'Monitoring' }, max: 1, advanced: true, fields: [
      toggle('managed_prometheus', { pt: 'Managed Service for Prometheus', en: 'Managed Service for Prometheus' }, 'enabled', true),
      { attr: 'enable_components', kind: 'list', label: { pt: 'Componentes', en: 'Components' }, suggestions: ['SYSTEM_COMPONENTS', 'APISERVER', 'SCHEDULER', 'CONTROLLER_MANAGER', 'STORAGE', 'POD', 'DEPLOYMENT', 'HPA'] },
    ] },
    { attr: 'fleet', kind: 'block', label: { pt: 'Registrar na fleet', en: 'Register in a fleet' }, max: 1, advanced: true, fields: [
      { attr: 'project', kind: 'string', label: { pt: 'Projeto host da fleet', en: 'Fleet host project' }, vars: ['project_id'], ref: { targets: ['google_project'], output: 'project_id' } },
    ] },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, help: { pt: 'Ligado, terraform destroy falha até você desligar.', en: 'When on, terraform destroy fails until you turn it off.' }, default: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, advanced: true },
    { attr: 'min_master_version', kind: 'string', label: { pt: 'Versão mínima do control plane', en: 'Minimum control plane version' }, placeholder: '1.34', advanced: true },
    { ...labelsField, attr: 'resource_labels' },
    projectField,
  ],
  outputs: [
    { name: 'name', expr: 'name', description: { pt: 'Nome do cluster', en: 'Cluster name' } },
    { name: 'location', expr: 'location', description: { pt: 'Região ou zona do cluster', en: 'Cluster region or zone' } },
  ],
  summary: (v) => `${v.enable_autopilot === false ? 'Standard' : 'Autopilot'} · ${loc(v.location)}`,
  validate: (v, ctx) => gkeClusterIssues(v, ctx),
  dependsOn: (v, resources) => resources
    .filter((r) => r.type === 'google_project_service' && r.values.service === 'container.googleapis.com' && JSON.stringify(r.values.project ?? null) === JSON.stringify(v.project ?? null))
    .map((r) => r.id),
}

function gkeClusterIssues(v: Values, ctx: ValidateCtx): Out {
  const out: Out = []
  const autopilot = v.enable_autopilot !== false
  const pools = ctx.resources.filter((r) => r.type === 'google_container_node_pool' && isRef(r.values.cluster) && r.values.cluster.$ref === ctx.self.id)
  const location = loc(v.location)
  if (autopilot && pools.length) out.push({ severity: 'error', path: 'enable_autopilot', msg: { pt: `Autopilot não usa node pools; remova ${pools.map((p) => p.name).join(', ')} ou mude para Standard.`, en: `Autopilot has no node pools; remove ${pools.map((p) => p.name).join(', ')} or switch to Standard.` } })
  if (!autopilot && !pools.length && on(v.cluster_autoscaling)?.enabled !== true) out.push({ severity: 'warning', path: 'enable_autopilot', msg: { pt: 'Cluster Standard sem node pool: crie um google_container_node_pool ou ative o provisionamento automático.', en: 'Standard cluster without a node pool: create a google_container_node_pool or turn on auto-provisioning.' } })
  if (autopilot && on(v.cluster_autoscaling)?.enabled === true) out.push({ severity: 'error', path: 'cluster_autoscaling.0.enabled', msg: { pt: 'No Autopilot o provisionamento de nós já é automático.', en: 'On Autopilot node provisioning is already automatic.' } })
  if (autopilot && v.datapath_provider === 'LEGACY_DATAPATH') out.push({ severity: 'error', path: 'datapath_provider', msg: { pt: 'Autopilot só usa o Dataplane V2.', en: 'Autopilot only uses Dataplane V2.' } })
  if (isZone(location)) out.push({ severity: 'warning', path: 'location', msg: { pt: 'Cluster zonal: o control plane fica numa zona só. Para produção use uma região.', en: 'Zonal cluster: the control plane lives in one zone. Use a region for production.' } })
  if (on(v.release_channel)?.channel === 'UNSPECIFIED' || !on(v.release_channel)) out.push({ severity: 'warning', path: 'release_channel', msg: { pt: 'Sem canal de versões as atualizações ficam por sua conta.', en: 'Without a release channel upgrades are up to you.' } })
  if (!autopilot && !on(v.workload_identity_config)) out.push({ severity: 'warning', path: 'workload_identity_config', msg: { pt: 'Sem Workload Identity os pods usam a conta dos nós; ative para dar a cada app só o que precisa.', en: 'Without Workload Identity pods use the node account; turn it on to give each app only what it needs.' } })
  if (v.deletion_protection === false) out.push({ severity: 'warning', path: 'deletion_protection', msg: { pt: 'Sem proteção, um terraform destroy apaga o cluster e tudo que roda nele.', en: 'Without protection, terraform destroy deletes the cluster and everything on it.' } })
  const priv = on(v.private_cluster_config)
  if (!priv || priv.enable_private_nodes !== true) out.push({ severity: 'warning', path: 'private_cluster_config', msg: { pt: 'Nós com IP público ficam expostos; prefira nós privados com Cloud NAT.', en: 'Nodes with public IPs are exposed; prefer private nodes with Cloud NAT.' } })
  const ip = on(v.control_plane_endpoints_config) ? first(on(v.control_plane_endpoints_config)!.ip_endpoints_config) : undefined
  const blocks = (on(v.master_authorized_networks_config)?.cidr_blocks as BlockItem[] | undefined) ?? []
  if ((!ip || ip.enabled !== false) && priv?.enable_private_endpoint !== true && !on(v.master_authorized_networks_config)) out.push({ severity: 'warning', path: 'master_authorized_networks_config', msg: { pt: 'O control plane aceita conexões de qualquer IP; limite com redes autorizadas ou use só o endpoint DNS.', en: 'The control plane accepts connections from any IP; limit it with authorized networks or use the DNS endpoint only.' } })
  if (blocks.some((b) => b.cidr_block === '0.0.0.0/0')) out.push({ severity: 'error', path: 'master_authorized_networks_config.0.cidr_blocks', msg: { pt: '0.0.0.0/0 nas redes autorizadas libera o control plane para a internet inteira.', en: '0.0.0.0/0 in authorized networks opens the control plane to the whole internet.' } })
  if (priv?.enable_private_endpoint === true && ip?.enabled === false) out.push({ severity: 'error', path: 'private_cluster_config.0.enable_private_endpoint', msg: { pt: 'Endpoint privado exige os endpoints por IP ativados.', en: 'The private endpoint requires IP endpoints to be enabled.' } })

  // Subnet: same region and secondary ranges that exist.
  const subnet = target(ctx, v.subnetwork)
  if (subnet) {
    const net = target(ctx, v.network)
    if (net && isRef(subnet.values.network) && subnet.values.network.$ref !== net.id) out.push({ severity: 'error', path: 'subnetwork', msg: { pt: `A sub-rede ${subnet.name} é de outra VPC.`, en: `Subnet ${subnet.name} belongs to another VPC.` } })
    const sr = typeof subnet.values.region === 'string' ? subnet.values.region : 'var.region'
    if (!location.startsWith('var.') && !sr.startsWith('var.') && regionOfLoc(location) !== sr) out.push({ severity: 'error', path: 'subnetwork', msg: { pt: `A sub-rede ${subnet.name} está em ${sr}, o cluster em ${location}.`, en: `Subnet ${subnet.name} is in ${sr}, the cluster in ${location}.` } })
    const ranges = ((subnet.values.secondary_ip_range as BlockItem[] | undefined) ?? []).map((r) => String(r.range_name ?? ''))
    const pol = on(v.ip_allocation_policy)
    for (const k of ['cluster_secondary_range_name', 'services_secondary_range_name'] as const) {
      const name = pol?.[k]
      if (typeof name === 'string' && name && !ranges.includes(name)) out.push({ severity: 'error', path: `ip_allocation_policy.0.${k}`, msg: { pt: `A sub-rede ${subnet.name} não tem a faixa secundária "${name}" (tem: ${ranges.join(', ') || 'nenhuma'}).`, en: `Subnet ${subnet.name} has no secondary range "${name}" (it has: ${ranges.join(', ') || 'none'}).` } })
    }
    if (pol && pol.cluster_secondary_range_name && pol.cluster_secondary_range_name === pol.services_secondary_range_name) out.push({ severity: 'error', path: 'ip_allocation_policy.0.services_secondary_range_name', msg: { pt: 'Pods e services precisam de faixas diferentes.', en: 'Pods and services need different ranges.' } })
    if (priv?.enable_private_nodes === true && subnet.values.private_ip_google_access !== true) out.push({ severity: 'warning', path: 'subnetwork', msg: { pt: `Nós privados precisam de Private Google Access na sub-rede ${subnet.name} para baixar imagens.`, en: `Private nodes need Private Google Access on subnet ${subnet.name} to pull images.` } })
    if (priv?.enable_private_nodes === true) {
      const nat = ctx.resources.some((r) => r.type === 'google_compute_router_nat' && isRef(r.values.router) && ctx.resources.find((x) => x.id === (r.values.router as { $ref: string }).$ref && isRef(x.values.network) && x.values.network.$ref === (isRef(subnet.values.network) ? subnet.values.network.$ref : '')))
      if (!nat) out.push({ severity: 'warning', path: 'private_cluster_config', msg: { pt: 'Nós privados sem Cloud NAT na VPC não acessam a internet (ex.: imagens fora do Artifact Registry).', en: 'Private nodes without Cloud NAT in the VPC cannot reach the internet (e.g. images outside Artifact Registry).' } })
    }
  }
  if (!autopilot && on(v.cluster_autoscaling)?.enabled === true && !((on(v.cluster_autoscaling)!.resource_limits as BlockItem[] | undefined) ?? []).some((r) => r.resource_type === 'cpu')) out.push({ severity: 'error', path: 'cluster_autoscaling.0.resource_limits', msg: { pt: 'O provisionamento automático exige limites de cpu e memory.', en: 'Auto-provisioning requires cpu and memory limits.' } })
  return out
}

// ------------------------------------------------------------------ node pool

const TAINT_EFFECTS = ['NO_SCHEDULE', 'PREFER_NO_SCHEDULE', 'NO_EXECUTE']

export const gkeNodePool: ResourceDef = {
  type: 'google_container_node_pool',
  label: { pt: 'Node pool do GKE', en: 'GKE node pool' },
  short: 'Node pool',
  description: { pt: 'Grupo de nós de um cluster Standard, com máquina, escala, GPU, spot e taints.', en: 'Group of nodes of a Standard cluster, with machine type, scaling, GPUs, spot and taints.' },
  icon: 'group', color: '#4285f4', lane: 'gke-pool', group: 'gke', prefix: 'pool', docs: 'container_node_pool',
  autoName: (base) => slug(base).slice(0, 40),
  uniqueKey: (v) => `${JSON.stringify(v.cluster ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'cluster', kind: 'string', label: { pt: 'Cluster', en: 'Cluster' }, required: true, ref: { targets: ['google_container_cluster'], output: 'id' }, autoLink: true, placeholder: 'projects/P/locations/R/clusters/NAME' },
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, pattern: { re: '^[a-z]([-a-z0-9]{0,38}[a-z0-9])?$', msg: { pt: 'Até 40 caracteres: minúsculas, números e hífens.', en: 'Up to 40 characters: lowercase letters, digits and hyphens.' } } },
    { attr: 'location', kind: 'string', label: { pt: 'Região ou zona (do cluster)', en: 'Region or zone (of the cluster)' }, vars: ['region', 'zone'], ref: { targets: ['google_container_cluster'], output: 'location' }, autoLink: true },
    {
      attr: 'autoscaling', kind: 'block', label: { pt: 'Escala automática', en: 'Autoscaling' }, max: 1,
      fields: [
        { attr: 'total_min_node_count', kind: 'number', label: { pt: 'Mínimo de nós (total)', en: 'Min nodes (total)' }, default: 0, min: 0, integer: true },
        { attr: 'total_max_node_count', kind: 'number', label: { pt: 'Máximo de nós (total)', en: 'Max nodes (total)' }, default: 3, min: 1, integer: true },
        { attr: 'min_node_count', kind: 'number', label: { pt: 'Mínimo por zona', en: 'Min per zone' }, min: 0, integer: true, advanced: true },
        { attr: 'max_node_count', kind: 'number', label: { pt: 'Máximo por zona', en: 'Max per zone' }, min: 1, integer: true, advanced: true },
        { attr: 'location_policy', kind: 'enum', label: { pt: 'Distribuição', en: 'Distribution' }, help: { pt: 'ANY procura capacidade (bom para spot e GPU).', en: 'ANY hunts for capacity (good for spot and GPUs).' }, options: ['BALANCED', 'ANY'] },
      ],
    },
    { attr: 'node_count', kind: 'number', label: { pt: 'Nós por zona (fixo)', en: 'Nodes per zone (fixed)' }, help: { pt: 'Só sem escala automática.', en: 'Only without autoscaling.' }, min: 0, integer: true, advanced: true },
    { attr: 'node_locations', kind: 'list', label: { pt: 'Zonas dos nós', en: 'Node zones' }, help: { pt: 'Vazio = as zonas do cluster.', en: 'Empty = the cluster zones.' }, placeholder: 'us-central1-a', advanced: true },
    {
      attr: 'node_config', kind: 'block', label: { pt: 'Nós', en: 'Nodes' }, max: 1,
      fields: [
        { attr: 'machine_type', kind: 'string', label: { pt: 'Tipo de máquina', en: 'Machine type' }, default: 'e2-standard-4', suggestions: MACHINES },
        { attr: 'spot', kind: 'bool', label: { pt: 'VMs spot (até 91% mais baratas, interrompíveis)', en: 'Spot VMs (up to 91% cheaper, preemptible)' } },
        saEmail(),
        { attr: 'oauth_scopes', kind: 'list', label: { pt: 'Escopos OAuth', en: 'OAuth scopes' }, help: { pt: 'Use cloud-platform e controle o acesso pelos papéis IAM.', en: 'Use cloud-platform and control access through IAM roles.' }, default: ['https://www.googleapis.com/auth/cloud-platform'], advanced: true },
        { attr: 'disk_type', kind: 'enum', label: { pt: 'Tipo de disco', en: 'Disk type' }, options: ['pd-balanced', 'pd-ssd', 'pd-standard', 'hyperdisk-balanced'], advanced: true },
        { attr: 'disk_size_gb', kind: 'number', label: { pt: 'Disco (GB)', en: 'Disk (GB)' }, min: 10, max: 65536, integer: true, advanced: true },
        { attr: 'image_type', kind: 'enum', label: { pt: 'Imagem', en: 'Image' }, options: ['COS_CONTAINERD', 'UBUNTU_CONTAINERD'], advanced: true },
        { attr: 'labels', kind: 'map', label: { pt: 'Labels do Kubernetes', en: 'Kubernetes labels' } },
        { attr: 'taint', kind: 'block', label: { pt: 'Taint', en: 'Taint' }, fields: [
          { attr: 'key', kind: 'string', label: { pt: 'Chave', en: 'Key' }, required: true, placeholder: 'dedicated' },
          { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' }, required: true, placeholder: 'gpu' },
          { attr: 'effect', kind: 'enum', label: { pt: 'Efeito', en: 'Effect' }, options: TAINT_EFFECTS, required: true, default: 'NO_SCHEDULE' },
        ] },
        { attr: 'guest_accelerator', kind: 'block', label: { pt: 'GPU', en: 'GPU' }, max: 1, fields: [
          { attr: 'type', kind: 'string', label: { pt: 'Tipo', en: 'Type' }, required: true, default: 'nvidia-l4', suggestions: GPUS },
          { attr: 'count', kind: 'number', label: { pt: 'Quantidade por nó', en: 'Count per node' }, required: true, default: 1, min: 1, max: 16, integer: true },
          { attr: 'gpu_driver_installation_config', kind: 'block', label: { pt: 'Driver', en: 'Driver' }, max: 1, fields: [
            { attr: 'gpu_driver_version', kind: 'enum', label: { pt: 'Versão do driver', en: 'Driver version' }, options: ['DEFAULT', 'LATEST', 'INSTALLATION_DISABLED'], required: true, default: 'LATEST' },
          ] },
        ] },
        { attr: 'workload_metadata_config', kind: 'block', label: { pt: 'Metadados para os pods', en: 'Metadata for pods' }, help: { pt: 'GKE_METADATA = Workload Identity nos pods.', en: 'GKE_METADATA = Workload Identity in pods.' }, max: 1, fields: [
          { attr: 'mode', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['GKE_METADATA', 'GCE_METADATA'], required: true, default: 'GKE_METADATA' },
        ] },
        { attr: 'shielded_instance_config', kind: 'block', label: { pt: 'Nós protegidos', en: 'Shielded nodes' }, max: 1, advanced: true, fields: [
          { attr: 'enable_secure_boot', kind: 'bool', label: { pt: 'Secure Boot', en: 'Secure Boot' }, default: true },
          { attr: 'enable_integrity_monitoring', kind: 'bool', label: { pt: 'Monitorar integridade', en: 'Integrity monitoring' }, default: true },
        ] },
        toggle('gcfs_config', { pt: 'Image streaming', en: 'Image streaming' }, 'enabled', true),
        { attr: 'tags', kind: 'list', label: { pt: 'Tags de rede', en: 'Network tags' }, advanced: true },
        { ...labelsField, attr: 'resource_labels' },
      ],
    },
    { attr: 'management', kind: 'block', label: { pt: 'Manutenção automática', en: 'Auto maintenance' }, max: 1, fields: [
      { attr: 'auto_repair', kind: 'bool', label: { pt: 'Reparar nós', en: 'Auto-repair' }, default: true },
      { attr: 'auto_upgrade', kind: 'bool', label: { pt: 'Atualizar nós', en: 'Auto-upgrade' }, default: true },
    ] },
    { attr: 'upgrade_settings', kind: 'block', label: { pt: 'Atualização', en: 'Upgrades' }, max: 1, advanced: true, fields: [
      { attr: 'strategy', kind: 'enum', label: { pt: 'Estratégia', en: 'Strategy' }, options: ['SURGE', 'BLUE_GREEN'], default: 'SURGE' },
      { attr: 'max_surge', kind: 'number', label: { pt: 'Nós extras durante a atualização', en: 'Extra nodes during upgrade' }, default: 1, min: 0, integer: true },
      { attr: 'max_unavailable', kind: 'number', label: { pt: 'Nós indisponíveis', en: 'Unavailable nodes' }, default: 0, min: 0, integer: true },
    ] },
    { attr: 'max_pods_per_node', kind: 'number', label: { pt: 'Pods por nó', en: 'Pods per node' }, min: 8, max: 256, integer: true, advanced: true },
    { attr: 'version', kind: 'string', label: { pt: 'Versão do Kubernetes', en: 'Kubernetes version' }, help: { pt: 'Vazio = segue o canal do cluster.', en: 'Empty = follows the cluster channel.' }, advanced: true },
    projectField,
  ],
  outputs: [],
  summary: (v) => {
    const n = on(v.node_config), a = on(v.autoscaling), g = n ? first(n.guest_accelerator) : undefined
    return `${String(n?.machine_type ?? 'e2-medium')}${n?.spot ? ' spot' : ''}${g ? ` · ${String(g.count ?? 1)}× ${String(g.type)}` : ''}${a ? ` · ${String(a.total_min_node_count ?? a.min_node_count ?? 0)}–${String(a.total_max_node_count ?? a.max_node_count ?? '?')}` : ''}`
  },
  validate: (v, ctx) => nodePoolIssues(v, ctx),
}

function nodePoolIssues(v: Values, ctx: ValidateCtx): Out {
  const out: Out = []
  const cluster: ResourceLike | undefined = target(ctx, v.cluster)
  if (cluster && cluster.values.enable_autopilot !== false) out.push({ severity: 'error', path: 'cluster', msg: { pt: `${cluster.name} é Autopilot: não aceita node pools.`, en: `${cluster.name} is Autopilot: it takes no node pools.` } })
  if (cluster && typeof v.location === 'string' && typeof cluster.values.location === 'string' && v.location !== cluster.values.location) out.push({ severity: 'error', path: 'location', msg: { pt: `O cluster ${cluster.name} está em ${cluster.values.location}.`, en: `Cluster ${cluster.name} is in ${cluster.values.location}.` } })
  const a = on(v.autoscaling)
  if (a) {
    const total = a.total_min_node_count !== undefined || a.total_max_node_count !== undefined
    const zonal = a.min_node_count !== undefined || a.max_node_count !== undefined
    if (total && zonal) out.push({ severity: 'error', path: 'autoscaling.0.min_node_count', msg: { pt: 'Use limites totais OU por zona, não os dois.', en: 'Use total OR per-zone limits, not both.' } })
    const [mn, mx] = total ? [a.total_min_node_count, a.total_max_node_count] : [a.min_node_count, a.max_node_count]
    if (typeof mn === 'number' && typeof mx === 'number' && mx < mn) out.push({ severity: 'error', path: `autoscaling.0.${total ? 'total_max_node_count' : 'max_node_count'}`, msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    if (v.node_count !== undefined) out.push({ severity: 'warning', path: 'node_count', msg: { pt: 'Com escala automática não fixe nós por zona; o Terraform brigaria com o autoscaler.', en: 'With autoscaling do not fix nodes per zone; Terraform would fight the autoscaler.' } })
  } else if (v.node_count === undefined) out.push({ severity: 'warning', path: 'autoscaling', msg: { pt: 'Sem escala automática nem número de nós, o pool nasce com 1 nó por zona.', en: 'Without autoscaling or a node count, the pool starts with 1 node per zone.' } })
  const n = on(v.node_config)
  const gpu = n ? first(n.guest_accelerator) : undefined
  const mt = typeof n?.machine_type === 'string' ? n.machine_type : 'e2-medium'
  if (gpu && /^(e2|n2|n2d|c3|t2a|t2d)-/.test(mt)) out.push({ severity: 'error', path: 'node_config.0.machine_type', msg: { pt: `${mt} não aceita GPU; use n1-, g2- (L4) ou a2-/a3-.`, en: `${mt} takes no GPU; use n1-, g2- (L4) or a2-/a3-.` } })
  if (gpu && gpu.type === 'nvidia-l4' && !/^g2-/.test(mt)) out.push({ severity: 'error', path: 'node_config.0.machine_type', msg: { pt: 'GPUs L4 só existem em máquinas g2-.', en: 'L4 GPUs only exist on g2- machines.' } })
  if (gpu && !((n!.taint as BlockItem[] | undefined) ?? []).length) out.push({ severity: 'warning', path: 'node_config.0.taint', msg: { pt: 'Sem taint, pods comuns ocupam os nós com GPU (caros).', en: 'Without a taint, regular pods take the (expensive) GPU nodes.' } })
  if (!n?.service_account) out.push({ severity: 'warning', path: 'node_config.0.service_account', msg: { pt: 'Sem conta de serviço os nós usam a conta padrão do Compute Engine (papel Editor).', en: 'Without a service account nodes use the Compute Engine default account (Editor role).' } })
  if (cluster && on(cluster.values.workload_identity_config) && first(n?.workload_metadata_config)?.mode !== 'GKE_METADATA') out.push({ severity: 'warning', path: 'node_config.0.workload_metadata_config', msg: { pt: 'O cluster tem Workload Identity; use GKE_METADATA para os pods aproveitarem.', en: 'The cluster has Workload Identity; use GKE_METADATA so pods use it.' } })
  if (n?.spot === true && a && !a.location_policy) out.push({ severity: 'warning', path: 'autoscaling.0.location_policy', msg: { pt: 'Para spot use a distribuição ANY: o autoscaler procura capacidade em qualquer zona.', en: 'For spot use the ANY distribution: the autoscaler looks for capacity in any zone.' } })
  return out
}

export { NODE_ROLES }
