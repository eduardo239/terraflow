import { isRef, isVar, type BlockItem, type FieldDef, type Issue, type ResourceDef, type ValidateCtx, type Values } from '../types'
import { descriptionField, GCP_NAME, labelsField, LABEL_KEY, nameField, NETWORK_TAG, projectField, regionField, target } from './common'
import { IMAGES, MACHINE_TYPES } from './instance'

const ZONES = ['us-central1-a', 'us-east1-b', 'southamerica-east1-a', 'europe-west1-b']
const DISK_TYPES = ['pd-balanced', 'pd-ssd', 'pd-standard', 'pd-extreme', 'hyperdisk-balanced', 'hyperdisk-throughput', 'hyperdisk-extreme']
/** Google Front End / health checker ranges that must reach the backends. */
export const HEALTH_CHECK_RANGES = ['35.191.0.0/16', '130.211.0.0/22']

const zoneField: FieldDef = { attr: 'zone', kind: 'string', label: { pt: 'Zona', en: 'Zone' }, default: { $var: 'zone' }, vars: ['zone'], suggestions: ZONES }

const spotCheck = (v: Values, out: Omit<Issue, 'resource'>[]) => {
  const sched = (v.scheduling as BlockItem[] | undefined)?.[0]
  if (sched?.provisioning_model === 'SPOT' && (sched.automatic_restart === true || sched.on_host_maintenance === 'MIGRATE')) {
    out.push({ severity: 'error', path: 'scheduling.0.provisioning_model', msg: { pt: 'VMs SPOT exigem reinício automático desligado e manutenção TERMINATE.', en: 'SPOT VMs require automatic restart off and TERMINATE on host maintenance.' } })
  }
}

// ------------------------------------------------------------------ disk

export const disk: ResourceDef = {
  type: 'google_compute_disk',
  label: { pt: 'Disco permanente', en: 'Persistent disk' },
  short: 'Disk',
  description: { pt: 'Disco zonal independente da VM; anexe a uma VM em "Discos adicionais".', en: 'Zonal disk independent of the VM; attach it to a VM under "Additional disks".' },
  icon: 'disk',
  color: '#ef6c00',
  lane: 'disk',
  group: 'compute',
  prefix: 'disk',
  docs: 'compute_disk',
  fields: [
    nameField({ pt: 'Nome do disco no GCP.', en: 'Disk name in GCP.' }),
    zoneField,
    { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: DISK_TYPES, default: 'pd-balanced' },
    { attr: 'size', kind: 'number', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, min: 1, max: 65536, integer: true, default: 100 },
    { attr: 'image', kind: 'string', label: { pt: 'Imagem de origem', en: 'Source image' }, suggestions: IMAGES, help: { pt: 'Vazio = disco em branco.', en: 'Empty = blank disk.' } },
    { attr: 'snapshot', kind: 'string', label: { pt: 'Snapshot de origem', en: 'Source snapshot' }, advanced: true },
    { attr: 'provisioned_iops', kind: 'number', label: { pt: 'IOPS provisionados', en: 'Provisioned IOPS' }, min: 1, integer: true, advanced: true, help: { pt: 'pd-extreme e hyperdisk.', en: 'pd-extreme and hyperdisk.' } },
    { attr: 'provisioned_throughput', kind: 'number', label: { pt: 'Throughput provisionado (MB/s)', en: 'Provisioned throughput (MB/s)' }, min: 1, integer: true, advanced: true, help: { pt: 'Só hyperdisk.', en: 'Hyperdisk only.' } },
    descriptionField,
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'self_link', expr: 'self_link', description: { pt: 'URI do disco', en: 'Disk URI' } }],
  summary: (v) => `${v.type ?? 'pd-standard'} · ${typeof v.size === 'number' ? v.size + ' GB' : 'auto'}`,
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const type = String(v.type ?? '')
    if (v.image && v.snapshot) out.push({ severity: 'error', path: 'snapshot', msg: { pt: 'Use imagem ou snapshot, não os dois.', en: 'Use an image or a snapshot, not both.' } })
    if (typeof v.provisioned_iops === 'number' && !/^(pd-extreme|hyperdisk)/.test(type)) out.push({ severity: 'error', path: 'provisioned_iops', msg: { pt: 'IOPS provisionados só em pd-extreme e hyperdisk.', en: 'Provisioned IOPS only on pd-extreme and hyperdisk.' } })
    if (typeof v.provisioned_throughput === 'number' && !type.startsWith('hyperdisk')) out.push({ severity: 'error', path: 'provisioned_throughput', msg: { pt: 'Throughput provisionado só em hyperdisk.', en: 'Provisioned throughput only on hyperdisk.' } })
    if (type === 'pd-extreme' && typeof v.size === 'number' && v.size < 500) out.push({ severity: 'error', path: 'size', msg: { pt: 'pd-extreme exige no mínimo 500 GB.', en: 'pd-extreme requires at least 500 GB.' } })
    return out
  },
}

// ------------------------------------------------------------------ health check

const port = (d?: number): FieldDef => ({ attr: 'port', kind: 'number', label: { pt: 'Porta', en: 'Port' }, min: 1, max: 65535, integer: true, default: d })
const portSpec: FieldDef = { attr: 'port_specification', kind: 'enum', label: { pt: 'Origem da porta', en: 'Port source' }, options: ['USE_FIXED_PORT', 'USE_NAMED_PORT', 'USE_SERVING_PORT'], advanced: true }
const httpLike = (attr: string, label: string, d: number): FieldDef => ({
  attr,
  kind: 'block',
  label: { pt: label, en: label },
  max: 1,
  fields: [
    port(d),
    { attr: 'request_path', kind: 'string', label: { pt: 'Caminho', en: 'Path' }, default: '/', placeholder: '/healthz' },
    { attr: 'host', kind: 'string', label: { pt: 'Cabeçalho Host', en: 'Host header' }, advanced: true },
    { attr: 'response', kind: 'string', label: { pt: 'Resposta esperada', en: 'Expected response' }, advanced: true },
    portSpec,
  ],
})
const PROTOCOLS = ['http_health_check', 'https_health_check', 'http2_health_check', 'tcp_health_check', 'grpc_health_check']

export const healthCheck: ResourceDef = {
  type: 'google_compute_health_check',
  label: { pt: 'Health check', en: 'Health check' },
  short: 'Health',
  description: { pt: 'Verificação de saúde global, usada pela autorrecuperação de grupos de instâncias e por load balancers.', en: 'Global health check, used by instance group autohealing and load balancers.' },
  icon: 'health',
  color: '#43a047',
  lane: 'health',
  group: 'compute',
  prefix: 'hc',
  docs: 'compute_health_check',
  fields: [
    nameField({ pt: 'Nome do health check.', en: 'Health check name.' }),
    httpLike('http_health_check', 'HTTP', 80),
    httpLike('https_health_check', 'HTTPS', 443),
    { ...(httpLike('http2_health_check', 'HTTP/2', 443) as Extract<FieldDef, { kind: 'block' }>), advanced: true },
    { attr: 'tcp_health_check', kind: 'block', label: { pt: 'TCP', en: 'TCP' }, max: 1, fields: [port(80), { attr: 'request', kind: 'string', label: { pt: 'Envio', en: 'Request' }, advanced: true }, { attr: 'response', kind: 'string', label: { pt: 'Resposta esperada', en: 'Expected response' }, advanced: true }, portSpec] },
    { attr: 'grpc_health_check', kind: 'block', label: { pt: 'gRPC', en: 'gRPC' }, max: 1, advanced: true, fields: [port(443), { attr: 'grpc_service_name', kind: 'string', label: { pt: 'Serviço gRPC', en: 'gRPC service' } }, portSpec] },
    { attr: 'check_interval_sec', kind: 'number', label: { pt: 'Intervalo (s)', en: 'Interval (s)' }, min: 1, max: 300, integer: true, default: 10 },
    { attr: 'timeout_sec', kind: 'number', label: { pt: 'Timeout (s)', en: 'Timeout (s)' }, min: 1, max: 300, integer: true, default: 5 },
    { attr: 'healthy_threshold', kind: 'number', label: { pt: 'Sucessos para saudável', en: 'Healthy threshold' }, min: 1, max: 10, integer: true, default: 2 },
    { attr: 'unhealthy_threshold', kind: 'number', label: { pt: 'Falhas para não saudável', en: 'Unhealthy threshold' }, min: 1, max: 10, integer: true, default: 3 },
    descriptionField,
    { attr: 'log_config', kind: 'block', label: { pt: 'Logs', en: 'Logging' }, max: 1, advanced: true, fields: [{ attr: 'enable', kind: 'bool', label: { pt: 'Ativar', en: 'Enable' }, default: true }] },
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do health check', en: 'Health check ID' } }],
  summary: (v) => {
    const p = PROTOCOLS.find((k) => (v[k] as BlockItem[] | undefined)?.length)
    if (!p) return '—'
    const b = (v[p] as BlockItem[])[0]
    return `${p.replace('_health_check', '').toUpperCase()}${typeof b.port === 'number' ? ':' + b.port : ''}${typeof b.request_path === 'string' ? b.request_path : ''}`
  },
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const set = PROTOCOLS.filter((k) => (v[k] as BlockItem[] | undefined)?.length)
    if (set.length !== 1) out.push({ severity: 'error', path: set[1] ?? 'http_health_check', msg: { pt: 'Escolha exatamente um protocolo (HTTP, HTTPS, HTTP/2, TCP ou gRPC).', en: 'Pick exactly one protocol (HTTP, HTTPS, HTTP/2, TCP or gRPC).' } })
    if (typeof v.timeout_sec === 'number' && typeof v.check_interval_sec === 'number' && v.timeout_sec > v.check_interval_sec) {
      out.push({ severity: 'error', path: 'timeout_sec', msg: { pt: 'O timeout não pode passar do intervalo.', en: 'The timeout cannot exceed the interval.' } })
    }
    return out
  },
}

// ------------------------------------------------------------------ instance template

const PREFIX = {
  re: '^[a-z]([-a-z0-9]{0,35}[a-z0-9-])?$',
  msg: { pt: 'Prefixo: até 37 caracteres, minúsculas, números e hífens, começando com letra.', en: 'Prefix: up to 37 characters, lowercase letters, digits and hyphens, starting with a letter.' },
}

export const instanceTemplate: ResourceDef = {
  type: 'google_compute_instance_template',
  label: { pt: 'Instance template', en: 'Instance template' },
  short: 'Template',
  description: { pt: 'Modelo imutável de VM para grupos de instâncias. Usa name_prefix + create_before_destroy para trocar sem derrubar o grupo.', en: 'Immutable VM blueprint for instance groups. Uses name_prefix + create_before_destroy to roll out without breaking the group.' },
  icon: 'template',
  color: '#fbc02d',
  lane: 'compute',
  group: 'compute',
  prefix: 'tpl',
  docs: 'compute_instance_template',
  nameAttrs: ['name_prefix'],
  autoName: (base) => `${base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, 36).replace(/-+$/, '')}-`,
  lifecycle: { create_before_destroy: 'true' },
  fields: [
    { attr: 'name_prefix', kind: 'string', label: { pt: 'Prefixo do nome', en: 'Name prefix' }, help: { pt: 'O Terraform acrescenta um sufixo único a cada versão.', en: 'Terraform appends a unique suffix to each version.' }, required: true, pattern: PREFIX },
    { attr: 'machine_type', kind: 'string', label: { pt: 'Tipo de máquina', en: 'Machine type' }, required: true, default: 'e2-small', suggestions: MACHINE_TYPES },
    {
      attr: 'disk',
      kind: 'block',
      label: { pt: 'Discos', en: 'Disks' },
      min: 1,
      fields: [
        { attr: 'source_image', kind: 'string', label: { pt: 'Imagem', en: 'Image' }, default: 'debian-cloud/debian-12', suggestions: IMAGES },
        { attr: 'boot', kind: 'bool', label: { pt: 'Disco de inicialização', en: 'Boot disk' }, default: true },
        { attr: 'disk_size_gb', kind: 'number', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, min: 10, max: 65536, integer: true, default: 20 },
        { attr: 'disk_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: DISK_TYPES, default: 'pd-balanced' },
        { attr: 'auto_delete', kind: 'bool', label: { pt: 'Apagar com a VM', en: 'Delete with the VM' }, advanced: true },
        { attr: 'device_name', kind: 'string', label: { pt: 'Nome do dispositivo', en: 'Device name' }, advanced: true, pattern: GCP_NAME },
      ],
    },
    {
      attr: 'network_interface',
      kind: 'block',
      label: { pt: 'Interface de rede', en: 'Network interface' },
      min: 1,
      fields: [
        { attr: 'subnetwork', kind: 'ref', label: { pt: 'Sub-rede', en: 'Subnetwork' }, targets: ['google_compute_subnetwork'], output: 'id', autoLink: true },
        { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', help: { pt: 'Só se não escolher sub-rede.', en: 'Only when no subnetwork is chosen.' } },
        { attr: 'subnetwork_project', kind: 'string', label: { pt: 'Projeto da sub-rede (Shared VPC)', en: 'Subnetwork project (Shared VPC)' }, advanced: true, ref: { targets: ['google_project'], output: 'project_id' } },
        { attr: 'access_config', kind: 'block', label: { pt: 'IP externo efêmero', en: 'Ephemeral external IP' }, max: 1, help: { pt: 'Prefira Cloud NAT para saída.', en: 'Prefer Cloud NAT for egress.' }, fields: [{ attr: 'network_tier', kind: 'enum', label: { pt: 'Nível de rede', en: 'Network tier' }, options: ['PREMIUM', 'STANDARD'] }] },
      ],
    },
    { attr: 'tags', kind: 'list', label: { pt: 'Tags de rede', en: 'Network tags' }, itemPattern: NETWORK_TAG },
    { attr: 'labels', kind: 'map', label: { pt: 'Labels', en: 'Labels' }, keyPattern: LABEL_KEY },
    { attr: 'metadata_startup_script', kind: 'string', label: { pt: 'Script de inicialização', en: 'Startup script' }, multiline: true, placeholder: '#!/bin/bash\napt-get update' },
    { attr: 'metadata', kind: 'map', label: { pt: 'Metadados', en: 'Metadata' }, advanced: true, keyPattern: { re: '^[A-Za-z0-9_-]{1,128}$', msg: { pt: 'Letras, números, _ e -.', en: 'Letters, digits, _ and -.' } } },
    { ...regionField, default: undefined, advanced: true, help: { pt: 'Vazio = template global (recomendado).', en: 'Empty = global template (recommended).' } },
    descriptionField,
    {
      attr: 'service_account',
      kind: 'block',
      label: { pt: 'Conta de serviço', en: 'Service account' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'email', kind: 'string', label: { pt: 'E-mail', en: 'Email' }, help: { pt: 'Vazio = conta padrão do Compute Engine.', en: 'Empty = Compute Engine default account.' } },
        { attr: 'scopes', kind: 'list', label: { pt: 'Escopos', en: 'Scopes' }, default: ['cloud-platform'], required: true },
      ],
    },
    {
      attr: 'scheduling',
      kind: 'block',
      label: { pt: 'Agendamento', en: 'Scheduling' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'provisioning_model', kind: 'enum', label: { pt: 'Modelo', en: 'Provisioning model' }, options: ['STANDARD', 'SPOT'] },
        { attr: 'automatic_restart', kind: 'bool', label: { pt: 'Reiniciar automaticamente', en: 'Automatic restart' } },
        { attr: 'on_host_maintenance', kind: 'enum', label: { pt: 'Em manutenção do host', en: 'On host maintenance' }, options: ['MIGRATE', 'TERMINATE'] },
      ],
    },
    {
      attr: 'shielded_instance_config',
      kind: 'block',
      label: { pt: 'VM protegida (Shielded VM)', en: 'Shielded VM' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'enable_secure_boot', kind: 'bool', label: { pt: 'Inicialização segura', en: 'Secure boot' }, default: true },
        { attr: 'enable_vtpm', kind: 'bool', label: { pt: 'vTPM', en: 'vTPM' }, default: true },
        { attr: 'enable_integrity_monitoring', kind: 'bool', label: { pt: 'Monitoramento de integridade', en: 'Integrity monitoring' }, default: true },
      ],
    },
    { attr: 'can_ip_forward', kind: 'bool', label: { pt: 'Encaminhamento de IP', en: 'IP forwarding' }, advanced: true },
    projectField,
  ],
  outputs: [{ name: 'self_link_unique', expr: 'self_link_unique', description: { pt: 'URI única desta versão do template', en: 'Unique URI of this template version' } }],
  summary: (v) => `${typeof v.machine_type === 'string' ? v.machine_type : '—'}`,
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const disks = (v.disk as BlockItem[] | undefined) ?? []
    const boots = disks.filter((d) => d.boot === true).length
    if (disks.length && boots !== 1) out.push({ severity: 'error', path: 'disk', msg: { pt: 'Marque exatamente um disco como de inicialização.', en: 'Mark exactly one disk as boot disk.' } })
    disks.forEach((d, i) => {
      if (d.boot === true && !d.source_image) out.push({ severity: 'error', path: `disk.${i}.source_image`, msg: { pt: 'O disco de inicialização precisa de uma imagem.', en: 'The boot disk needs an image.' } })
    })
    ;((v.network_interface as BlockItem[] | undefined) ?? []).forEach((nic, i) => {
      if (!isRef(nic.subnetwork) && !isRef(nic.network)) out.push({ severity: 'error', path: `network_interface.${i}.subnetwork`, msg: { pt: 'Escolha uma sub-rede (ou uma rede VPC).', en: 'Choose a subnetwork (or a VPC network).' } })
    })
    spotCheck(v, out)
    return out
  },
}

// ------------------------------------------------------------------ managed instance groups

function migFields(regional: boolean): FieldDef[] {
  return [
    nameField({ pt: 'Nome do grupo no GCP.', en: 'Group name in GCP.' }),
    { attr: 'base_instance_name', kind: 'string', label: { pt: 'Prefixo das VMs', en: 'VM name prefix' }, help: { pt: 'As VMs viram <prefixo>-xxxx.', en: 'VMs become <prefix>-xxxx.' }, required: true, pattern: GCP_NAME },
    regional ? regionField : zoneField,
    {
      attr: 'version',
      kind: 'block',
      label: { pt: 'Template', en: 'Template' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'instance_template', kind: 'ref', label: { pt: 'Instance template', en: 'Instance template' }, targets: ['google_compute_instance_template'], output: 'id', required: true },
        { attr: 'name', kind: 'string', label: { pt: 'Nome da versão', en: 'Version name' }, advanced: true },
      ],
    },
    { attr: 'target_size', kind: 'number', label: { pt: 'Quantidade de VMs', en: 'Number of VMs' }, help: { pt: 'Deixe vazio se usar autoscaler.', en: 'Leave empty when using an autoscaler.' }, min: 0, max: 10000, integer: true, default: 2 },
    {
      attr: 'named_port',
      kind: 'block',
      label: { pt: 'Portas nomeadas', en: 'Named ports' },
      help: { pt: 'Usadas por load balancers, ex.: http = 80.', en: 'Used by load balancers, e.g. http = 80.' },
      fields: [
        { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, default: 'http', pattern: GCP_NAME },
        { attr: 'port', kind: 'number', label: { pt: 'Porta', en: 'Port' }, required: true, min: 1, max: 65535, integer: true, default: 80 },
      ],
    },
    {
      attr: 'auto_healing_policies',
      kind: 'block',
      label: { pt: 'Autorrecuperação', en: 'Autohealing' },
      help: { pt: 'Recria VMs que falham no health check.', en: 'Recreates VMs that fail the health check.' },
      max: 1,
      fields: [
        { attr: 'health_check', kind: 'ref', label: { pt: 'Health check', en: 'Health check' }, targets: ['google_compute_health_check'], output: 'id', required: true },
        { attr: 'initial_delay_sec', kind: 'number', label: { pt: 'Espera inicial (s)', en: 'Initial delay (s)' }, help: { pt: 'Tempo para a VM subir antes de ser verificada.', en: 'Time for the VM to boot before being checked.' }, required: true, min: 0, max: 3600, integer: true, default: 300 },
      ],
    },
    ...(regional ? [
      { attr: 'distribution_policy_zones', kind: 'list', label: { pt: 'Zonas', en: 'Zones' }, help: { pt: 'Vazio = zonas escolhidas pelo GCP na região.', en: 'Empty = zones picked by GCP in the region.' }, suggestions: ZONES, advanced: true } as FieldDef,
      { attr: 'distribution_policy_target_shape', kind: 'enum', label: { pt: 'Distribuição', en: 'Distribution shape' }, options: ['EVEN', 'BALANCED', 'ANY', 'ANY_SINGLE_ZONE'], advanced: true } as FieldDef,
    ] : []),
    {
      attr: 'update_policy',
      kind: 'block',
      label: { pt: 'Política de atualização', en: 'Update policy' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['PROACTIVE', 'OPPORTUNISTIC'], default: 'PROACTIVE', required: true },
        { attr: 'minimal_action', kind: 'enum', label: { pt: 'Ação mínima', en: 'Minimal action' }, options: ['REPLACE', 'RESTART', 'REFRESH', 'NONE'], default: 'REPLACE', required: true },
        { attr: 'replacement_method', kind: 'enum', label: { pt: 'Substituição', en: 'Replacement method' }, options: ['SUBSTITUTE', 'RECREATE'] },
        { attr: 'max_surge_fixed', kind: 'number', label: { pt: 'VMs extras durante a troca', en: 'Max surge (VMs)' }, min: 0, integer: true },
        { attr: 'max_unavailable_fixed', kind: 'number', label: { pt: 'VMs indisponíveis durante a troca', en: 'Max unavailable (VMs)' }, min: 0, integer: true },
      ],
    },
    descriptionField,
    { attr: 'wait_for_instances', kind: 'bool', label: { pt: 'Esperar as VMs ficarem prontas', en: 'Wait for instances' }, advanced: true },
    projectField,
  ]
}

function migValidate(regional: boolean) {
  return (v: Values, ctx: ValidateCtx): Omit<Issue, 'resource'>[] => {
    const out: Omit<Issue, 'resource'>[] = []
    const tpl = target(ctx, (v.version as BlockItem[] | undefined)?.[0]?.instance_template)
    if (tpl && !regional && typeof tpl.values.region === 'string' && tpl.values.region && typeof v.zone === 'string' && !v.zone.startsWith(tpl.values.region + '-')) {
      out.push({ severity: 'error', path: 'version.0.instance_template', msg: { pt: `O template é regional (${tpl.values.region}) e a zona é ${v.zone}.`, en: `The template is regional (${tpl.values.region}) and the zone is ${v.zone}.` } })
    }
    if (tpl && regional && typeof tpl.values.region === 'string' && tpl.values.region && typeof v.region === 'string' && v.region && !isVar(v.region) && tpl.values.region !== v.region) {
      out.push({ severity: 'error', path: 'version.0.instance_template', msg: { pt: `O template é de ${tpl.values.region}; o grupo está em ${v.region}.`, en: `The template belongs to ${tpl.values.region}; the group is in ${v.region}.` } })
    }
    const heal = (v.auto_healing_policies as BlockItem[] | undefined)?.[0]
    if (heal) {
      const open = ctx.resources.some((r) => r.type === 'google_compute_firewall' && r.values.disabled !== true && HEALTH_CHECK_RANGES.every((c) => ((r.values.source_ranges as string[] | undefined) ?? []).includes(c)))
      if (!open) out.push({ severity: 'warning', path: 'auto_healing_policies', msg: { pt: `Crie uma regra de firewall liberando ${HEALTH_CHECK_RANGES.join(' e ')} na porta do health check, senão todas as VMs serão recriadas em loop.`, en: `Create a firewall rule allowing ${HEALTH_CHECK_RANGES.join(' and ')} on the health check port, or every VM will be recreated in a loop.` } })
    }
    const up = (v.update_policy as BlockItem[] | undefined)?.[0]
    if (up) {
      const surge = typeof up.max_surge_fixed === 'number' ? up.max_surge_fixed : undefined
      const unavailable = typeof up.max_unavailable_fixed === 'number' ? up.max_unavailable_fixed : undefined
      if (surge === 0 && unavailable === 0) out.push({ severity: 'error', path: 'update_policy.0.max_surge_fixed', msg: { pt: 'VMs extras e indisponíveis não podem ser ambas 0.', en: 'Max surge and max unavailable cannot both be 0.' } })
      if (up.replacement_method === 'RECREATE' && surge) out.push({ severity: 'error', path: 'update_policy.0.max_surge_fixed', msg: { pt: 'RECREATE exige VMs extras = 0.', en: 'RECREATE requires max surge = 0.' } })
      const zones = ((v.distribution_policy_zones as string[] | undefined) ?? []).length || 3
      for (const [k, n] of [['max_surge_fixed', surge], ['max_unavailable_fixed', unavailable]] as const) {
        if (regional && n !== undefined && n > 0 && n < zones) out.push({ severity: 'error', path: `update_policy.0.${k}`, msg: { pt: `Em grupos regionais use 0 ou pelo menos o número de zonas (${zones}).`, en: `Regional groups need 0 or at least the number of zones (${zones}).` } })
      }
    }
    return out
  }
}

const migSummary = (v: Values) => `${typeof v.target_size === 'number' ? v.target_size : 'auto'} VMs${(v.auto_healing_policies as BlockItem[] | undefined)?.length ? ' · autoheal' : ''}`

export const instanceGroup: ResourceDef = {
  type: 'google_compute_instance_group_manager',
  label: { pt: 'Grupo de instâncias (zonal)', en: 'Instance group (zonal)' },
  short: 'MIG',
  description: { pt: 'Grupo gerenciado de VMs idênticas numa zona, criado a partir de um instance template.', en: 'Managed group of identical VMs in one zone, created from an instance template.' },
  icon: 'group',
  color: '#f57f17',
  lane: 'group',
  group: 'compute',
  prefix: 'mig',
  docs: 'compute_instance_group_manager',
  nameAttrs: ['name', 'base_instance_name'],
  fields: migFields(false),
  outputs: [{ name: 'instance_group', expr: 'instance_group', description: { pt: 'URI do grupo de instâncias (backend de load balancer)', en: 'Instance group URI (load balancer backend)' } }],
  summary: migSummary,
  validate: migValidate(false),
}

export const regionInstanceGroup: ResourceDef = {
  type: 'google_compute_region_instance_group_manager',
  label: { pt: 'Grupo de instâncias (regional)', en: 'Instance group (regional)' },
  short: 'Regional MIG',
  description: { pt: 'Grupo gerenciado de VMs espalhado por várias zonas da região (mais disponibilidade).', en: 'Managed group of VMs spread across several zones in the region (higher availability).' },
  icon: 'group',
  color: '#e65100',
  lane: 'group',
  group: 'compute',
  prefix: 'rmig',
  docs: 'compute_region_instance_group_manager',
  nameAttrs: ['name', 'base_instance_name'],
  fields: migFields(true),
  outputs: [{ name: 'instance_group', expr: 'instance_group', description: { pt: 'URI do grupo de instâncias (backend de load balancer)', en: 'Instance group URI (load balancer backend)' } }],
  summary: migSummary,
  validate: migValidate(true),
}
