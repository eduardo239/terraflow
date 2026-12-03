import { isRef, isRefList, isVar, type BlockItem, type FieldDef, type Issue, type Pattern, type ResourceDef, type ResourceLike, type ValidateCtx, type Value, type Values } from '../types'
import { descriptionField, labelsField, nameField, projectField, regionField, target } from './common'

const SERVICE_NETWORKING = 'servicenetworking.googleapis.com'
const slug = (base: string, max: number) => base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, max).replace(/-+$/, '')
const underscore = (base: string) => base.replace(/[^A-Za-z0-9]/g, '_').replace(/_+/g, '_').replace(/_+$/, '')
const dbPassword: FieldDef = {
  attr: 'password',
  kind: 'string',
  label: { pt: 'Senha', en: 'Password' },
  help: { pt: 'Use var.db_password (sensível, passe com TF_VAR_db_password).', en: 'Use var.db_password (sensitive, pass it with TF_VAR_db_password).' },
  default: { $var: 'db_password' },
  vars: ['db_password'],
}
const literalSecret = (v: Value, path: string, out: Omit<Issue, 'resource'>[]) => {
  if (typeof v === 'string' && v) out.push({ severity: 'warning', path, msg: { pt: 'Senha em texto fica no código e no histórico do git; prefira var.db_password.', en: 'A literal password ends up in code and git history; prefer var.db_password.' } })
}

/** Private services access connections of a VPC (ids). */
const psaFor = (network: Value, resources: ResourceLike[]) =>
  isRef(network) ? resources.filter((r) => r.type === 'google_service_networking_connection' && isRef(r.values.network) && r.values.network.$ref === network.$ref).map((r) => r.id) : []
const needsPsa = (network: Value, ctx: ValidateCtx, path: string, out: Omit<Issue, 'resource'>[]) => {
  if (isRef(network) && !psaFor(network, ctx.resources).length) {
    out.push({ severity: 'warning', path, msg: { pt: 'Acesso privado exige uma "Conexão de acesso a serviços privados" nesta VPC (crie uma, ou confirme que já existe).', en: 'Private access needs a "Private services access connection" on this VPC (create one, or make sure it already exists).' } })
  }
}

// ------------------------------------------------------------------ private services access

export const serviceNetworking: ResourceDef = {
  type: 'google_service_networking_connection',
  label: { pt: 'Conexão de acesso a serviços privados', en: 'Private services access connection' },
  short: 'PSA',
  description: { pt: 'Peering da VPC com a rede de serviços do Google (Cloud SQL, AlloyDB, Memorystore, Filestore) usando faixas reservadas.', en: 'Peers the VPC with Google services (Cloud SQL, AlloyDB, Memorystore, Filestore) using reserved ranges.' },
  icon: 'psa',
  color: '#00796b',
  lane: 'psa',
  group: 'network',
  prefix: 'psa',
  docs: 'service_networking_connection',
  autoName: () => null,
  uniqueKey: (v) => `${JSON.stringify(v.network ?? '')}|${String(v.service ?? '')}`,
  fields: [
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true },
    { attr: 'service', kind: 'string', label: { pt: 'Serviço', en: 'Service' }, required: true, default: SERVICE_NETWORKING, suggestions: [SERVICE_NETWORKING, 'netapp.servicenetworking.goog'] },
    { attr: 'reserved_peering_ranges', kind: 'refs', label: { pt: 'Faixas reservadas', en: 'Reserved ranges' }, help: { pt: 'Endereços IP globais com finalidade VPC_PEERING (ex.: /16).', en: 'Global IP addresses with purpose VPC_PEERING (e.g. /16).' }, targets: ['google_compute_global_address'], output: 'name', required: true },
    { attr: 'deletion_policy', kind: 'enum', label: { pt: 'Ao destruir', en: 'On destroy' }, help: { pt: 'ABANDON evita erro quando ainda há instâncias usando o peering.', en: 'ABANDON avoids errors while instances still use the peering.' }, options: ['ABANDON'], advanced: true },
  ],
  outputs: [{ name: 'peering', expr: 'peering', description: { pt: 'Nome do peering criado', en: 'Name of the created peering' } }],
  summary: (v) => `${isRefList(v.reserved_peering_ranges) ? v.reserved_peering_ranges.length : 0} range(s)`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    for (const r of isRefList(v.reserved_peering_ranges) ? v.reserved_peering_ranges : []) {
      const a = target(ctx, r)
      if (!a) continue
      if (a.values.purpose !== 'VPC_PEERING') out.push({ severity: 'error', path: 'reserved_peering_ranges', msg: { pt: `${a.name} precisa ter finalidade VPC_PEERING.`, en: `${a.name} must have purpose VPC_PEERING.` } })
      if (isRef(a.values.network) && isRef(v.network) && a.values.network.$ref !== v.network.$ref) out.push({ severity: 'error', path: 'reserved_peering_ranges', msg: { pt: `${a.name} pertence a outra VPC.`, en: `${a.name} belongs to another VPC.` } })
    }
    return out
  },
}

// ------------------------------------------------------------------ Cloud SQL

const SQL_VERSIONS = ['POSTGRES_17', 'POSTGRES_16', 'POSTGRES_15', 'MYSQL_8_4', 'MYSQL_8_0', 'SQLSERVER_2022_STANDARD', 'SQLSERVER_2022_ENTERPRISE']
const SQL_TIERS = ['db-f1-micro', 'db-g1-small', 'db-custom-1-3840', 'db-custom-2-7680', 'db-custom-4-15360', 'db-perf-optimized-N-2', 'db-perf-optimized-N-4', 'db-perf-optimized-N-8']
const sqlSettings = (v: Values) => (v.settings as BlockItem[] | undefined)?.[0]
const sqlIp = (v: Values) => (sqlSettings(v)?.ip_configuration as BlockItem[] | undefined)?.[0]

export const sqlInstance: ResourceDef = {
  type: 'google_sql_database_instance',
  label: { pt: 'Instância do Cloud SQL', en: 'Cloud SQL instance' },
  short: 'Cloud SQL',
  description: { pt: 'PostgreSQL, MySQL ou SQL Server gerenciado. Prefira IP privado (acesso a serviços privados).', en: 'Managed PostgreSQL, MySQL or SQL Server. Prefer private IP (private services access).' },
  icon: 'database',
  color: '#1565c0',
  lane: 'db-instance',
  group: 'databases',
  prefix: 'sql',
  docs: 'sql_database_instance',
  dependsOn: (v, resources) => psaFor(sqlIp(v)?.private_network, resources),
  fields: [
    nameField({ pt: 'Nome da instância (não pode ser reutilizado por até uma semana após excluir).', en: 'Instance name (cannot be reused for up to a week after deletion).' }),
    { attr: 'database_version', kind: 'enum', label: { pt: 'Versão', en: 'Version' }, options: SQL_VERSIONS, default: 'POSTGRES_16', required: true },
    regionField,
    {
      attr: 'settings',
      kind: 'block',
      label: { pt: 'Configuração', en: 'Settings' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'tier', kind: 'string', label: { pt: 'Tipo de máquina', en: 'Machine tier' }, required: true, default: 'db-custom-2-7680', suggestions: SQL_TIERS },
        { attr: 'edition', kind: 'enum', label: { pt: 'Edição', en: 'Edition' }, help: { pt: 'ENTERPRISE_PLUS exige tiers db-perf-optimized-*.', en: 'ENTERPRISE_PLUS requires db-perf-optimized-* tiers.' }, options: ['ENTERPRISE', 'ENTERPRISE_PLUS'], default: 'ENTERPRISE' },
        { attr: 'availability_type', kind: 'enum', label: { pt: 'Disponibilidade', en: 'Availability' }, help: { pt: 'REGIONAL = alta disponibilidade com failover automático.', en: 'REGIONAL = high availability with automatic failover.' }, options: ['ZONAL', 'REGIONAL'], default: 'ZONAL' },
        { attr: 'disk_type', kind: 'enum', label: { pt: 'Disco', en: 'Disk' }, options: ['PD_SSD', 'PD_HDD'], default: 'PD_SSD' },
        { attr: 'disk_size', kind: 'number', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, min: 10, max: 65536, integer: true, default: 20 },
        { attr: 'disk_autoresize', kind: 'bool', label: { pt: 'Crescer o disco sozinho', en: 'Auto-grow disk' }, default: true },
        { attr: 'deletion_protection_enabled', kind: 'bool', label: { pt: 'Proteção contra exclusão (GCP)', en: 'Deletion protection (GCP)' }, default: true },
        {
          attr: 'ip_configuration',
          kind: 'block',
          label: { pt: 'Rede', en: 'Networking' },
          min: 1,
          max: 1,
          fields: [
            { attr: 'private_network', kind: 'ref', label: { pt: 'VPC (IP privado)', en: 'VPC (private IP)' }, targets: ['google_compute_network'], output: 'id', autoLink: true },
            { attr: 'ipv4_enabled', kind: 'bool', label: { pt: 'IP público', en: 'Public IP' }, default: false },
            { attr: 'ssl_mode', kind: 'enum', label: { pt: 'TLS', en: 'TLS' }, options: ['ENCRYPTED_ONLY', 'TRUSTED_CLIENT_CERTIFICATE_REQUIRED', 'ALLOW_UNENCRYPTED_AND_ENCRYPTED'], default: 'ENCRYPTED_ONLY' },
            { attr: 'authorized_networks', kind: 'block', label: { pt: 'Redes autorizadas (IP público)', en: 'Authorized networks (public IP)' }, fields: [{ attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' } }, { attr: 'value', kind: 'string', label: { pt: 'CIDR', en: 'CIDR' }, required: true, cidr: true }] },
            { attr: 'allocated_ip_range', kind: 'string', label: { pt: 'Faixa reservada', en: 'Allocated range' }, help: { pt: 'Faixa VPC_PEERING específica (opcional).', en: 'Specific VPC_PEERING range (optional).' }, ref: { targets: ['google_compute_global_address'], output: 'name' }, advanced: true },
            { attr: 'enable_private_path_for_google_cloud_services', kind: 'bool', label: { pt: 'Caminho privado para BigQuery etc.', en: 'Private path for BigQuery etc.' }, advanced: true },
          ],
        },
        {
          attr: 'backup_configuration',
          kind: 'block',
          label: { pt: 'Backups', en: 'Backups' },
          max: 1,
          fields: [
            { attr: 'enabled', kind: 'bool', label: { pt: 'Ativados', en: 'Enabled' }, default: true },
            { attr: 'start_time', kind: 'string', label: { pt: 'Início (UTC)', en: 'Start (UTC)' }, placeholder: '03:00', default: '03:00', pattern: { re: '^([01]\\d|2[0-3]):[0-5]\\d$', msg: { pt: 'HH:MM.', en: 'HH:MM.' } } },
            { attr: 'point_in_time_recovery_enabled', kind: 'bool', label: { pt: 'Recuperação pontual (PostgreSQL / SQL Server)', en: 'Point-in-time recovery (PostgreSQL / SQL Server)' } },
            { attr: 'binary_log_enabled', kind: 'bool', label: { pt: 'Log binário (MySQL)', en: 'Binary log (MySQL)' } },
            { attr: 'transaction_log_retention_days', kind: 'number', label: { pt: 'Retenção de logs (dias)', en: 'Log retention (days)' }, min: 1, max: 35, integer: true, advanced: true },
          ],
        },
        { attr: 'database_flags', kind: 'block', label: { pt: 'Flags', en: 'Flags' }, advanced: true, fields: [{ attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, suggestions: ['cloudsql.iam_authentication', 'max_connections', 'log_min_duration_statement'] }, { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' }, required: true }] },
        {
          attr: 'maintenance_window', kind: 'block', label: { pt: 'Janela de manutenção', en: 'Maintenance window' }, max: 1, advanced: true,
          fields: [
            { attr: 'day', kind: 'number', label: { pt: 'Dia (1 = segunda)', en: 'Day (1 = Monday)' }, min: 1, max: 7, integer: true, default: 7 },
            { attr: 'hour', kind: 'number', label: { pt: 'Hora (UTC)', en: 'Hour (UTC)' }, min: 0, max: 23, integer: true, default: 4 },
            { attr: 'update_track', kind: 'enum', label: { pt: 'Trilha', en: 'Track' }, options: ['canary', 'stable', 'week5'] },
          ],
        },
        { attr: 'insights_config', kind: 'block', label: { pt: 'Query Insights', en: 'Query Insights' }, max: 1, advanced: true, fields: [{ attr: 'query_insights_enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, default: true }] },
        { attr: 'user_labels', kind: 'map', label: { pt: 'Labels', en: 'Labels' }, advanced: true },
      ],
    },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão (Terraform)', en: 'Deletion protection (Terraform)' }, help: { pt: 'Padrão ligado: terraform destroy falha até desligar.', en: 'On by default: terraform destroy fails until turned off.' }, advanced: true },
    projectField,
  ],
  outputs: [
    { name: 'connection_name', expr: 'connection_name', description: { pt: 'Nome de conexão (Cloud SQL Auth Proxy)', en: 'Connection name (Cloud SQL Auth Proxy)' } },
    { name: 'private_ip', expr: 'private_ip_address', description: { pt: 'IP privado', en: 'Private IP' }, when: (v) => isRef(sqlIp(v)?.private_network) },
  ],
  summary: (v) => `${String(v.database_version ?? '—').replace('_', ' ')} · ${typeof sqlSettings(v)?.tier === 'string' ? sqlSettings(v)!.tier : '—'}${sqlSettings(v)?.availability_type === 'REGIONAL' ? ' · HA' : ''}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const s = sqlSettings(v)
    const ip = sqlIp(v)
    const version = String(v.database_version ?? '')
    const tier = typeof s?.tier === 'string' ? s.tier : ''
    if (s?.edition === 'ENTERPRISE_PLUS' && tier && !tier.startsWith('db-perf-optimized-')) out.push({ severity: 'error', path: 'settings.0.tier', msg: { pt: 'ENTERPRISE_PLUS usa tiers db-perf-optimized-*.', en: 'ENTERPRISE_PLUS uses db-perf-optimized-* tiers.' } })
    if (s?.edition !== 'ENTERPRISE_PLUS' && tier.startsWith('db-perf-optimized-')) out.push({ severity: 'error', path: 'settings.0.edition', msg: { pt: 'Tiers db-perf-optimized-* exigem ENTERPRISE_PLUS.', en: 'db-perf-optimized-* tiers require ENTERPRISE_PLUS.' } })
    if (version.startsWith('SQLSERVER') && /^db-(f1|g1)-/.test(tier)) out.push({ severity: 'error', path: 'settings.0.tier', msg: { pt: 'SQL Server não roda em tiers compartilhados.', en: 'SQL Server does not run on shared-core tiers.' } })
    if (ip && ip.ipv4_enabled !== true && !isRef(ip.private_network)) out.push({ severity: 'error', path: 'settings.0.ip_configuration.0.private_network', msg: { pt: 'Sem IP público nem VPC ninguém consegue conectar.', en: 'Without public IP or a VPC nobody can connect.' } })
    const nets = ((ip?.authorized_networks as BlockItem[] | undefined) ?? []).map((n) => n.value)
    if (nets.includes('0.0.0.0/0')) out.push({ severity: 'warning', path: 'settings.0.ip_configuration.0.authorized_networks', msg: { pt: '0.0.0.0/0 expõe o banco para a internet.', en: '0.0.0.0/0 exposes the database to the internet.' } })
    if (nets.length && ip?.ipv4_enabled !== true) out.push({ severity: 'error', path: 'settings.0.ip_configuration.0.authorized_networks', msg: { pt: 'Redes autorizadas só valem com IP público.', en: 'Authorized networks only apply with public IP.' } })
    if (ip?.ssl_mode === 'ALLOW_UNENCRYPTED_AND_ENCRYPTED') out.push({ severity: 'warning', path: 'settings.0.ip_configuration.0.ssl_mode', msg: { pt: 'Conexões sem TLS são aceitas.', en: 'Unencrypted connections are accepted.' } })
    needsPsa(ip?.private_network, ctx, 'settings.0.ip_configuration.0.private_network', out)
    const b = (s?.backup_configuration as BlockItem[] | undefined)?.[0]
    if (b?.binary_log_enabled === true && !version.startsWith('MYSQL')) out.push({ severity: 'error', path: 'settings.0.backup_configuration.0.binary_log_enabled', msg: { pt: 'Log binário é só do MySQL.', en: 'Binary log is MySQL only.' } })
    if (b?.point_in_time_recovery_enabled === true && version.startsWith('MYSQL')) out.push({ severity: 'error', path: 'settings.0.backup_configuration.0.point_in_time_recovery_enabled', msg: { pt: 'No MySQL a recuperação pontual vem do log binário.', en: 'On MySQL point-in-time recovery comes from the binary log.' } })
    if (s?.availability_type === 'REGIONAL' && (!b || b.enabled === false)) out.push({ severity: 'error', path: 'settings.0.backup_configuration', msg: { pt: 'Alta disponibilidade (REGIONAL) exige backups ativados.', en: 'High availability (REGIONAL) requires backups enabled.' } })
    if (s?.availability_type === 'REGIONAL' && version.startsWith('MYSQL') && b?.binary_log_enabled !== true) out.push({ severity: 'error', path: 'settings.0.backup_configuration.0.binary_log_enabled', msg: { pt: 'MySQL REGIONAL exige log binário.', en: 'REGIONAL MySQL requires the binary log.' } })
    if (!b) out.push({ severity: 'warning', path: 'settings.0.backup_configuration', msg: { pt: 'Sem backups automáticos.', en: 'No automatic backups.' } })
    return out
  },
}

export const sqlDatabase: ResourceDef = {
  type: 'google_sql_database',
  label: { pt: 'Banco do Cloud SQL', en: 'Cloud SQL database' },
  short: 'SQL DB',
  description: { pt: 'Banco de dados dentro de uma instância do Cloud SQL.', en: 'Database inside a Cloud SQL instance.' },
  icon: 'table',
  color: '#1976d2',
  lane: 'db-child',
  group: 'databases',
  prefix: 'db',
  docs: 'sql_database',
  autoName: (base) => underscore(base).toLowerCase().slice(0, 63),
  uniqueKey: (v) => `${JSON.stringify(v.instance ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[A-Za-z0-9_$-]{1,63}$', msg: { pt: 'Letras, números, _ $ e -.', en: 'Letters, digits, _ $ and -.' } } },
    { attr: 'instance', kind: 'ref', label: { pt: 'Instância', en: 'Instance' }, targets: ['google_sql_database_instance'], output: 'name', required: true },
    { attr: 'charset', kind: 'string', label: { pt: 'Charset', en: 'Charset' }, suggestions: ['UTF8', 'utf8mb4'], advanced: true },
    { attr: 'collation', kind: 'string', label: { pt: 'Collation', en: 'Collation' }, suggestions: ['en_US.UTF8', 'utf8mb4_0900_ai_ci'], advanced: true },
    projectField,
  ],
  outputs: [],
  summary: (v) => (typeof v.name === 'string' ? v.name : '—'),
}

export const sqlUser: ResourceDef = {
  type: 'google_sql_user',
  label: { pt: 'Usuário do Cloud SQL', en: 'Cloud SQL user' },
  short: 'SQL user',
  description: { pt: 'Usuário do banco: senha (BUILT_IN) ou login IAM (sem senha, recomendado).', en: 'Database user: password (BUILT_IN) or IAM login (passwordless, recommended).' },
  icon: 'identity',
  color: '#42a5f5',
  lane: 'db-child',
  group: 'databases',
  prefix: 'sql_user',
  docs: 'sql_user',
  autoName: () => null,
  uniqueKey: (v) => `${JSON.stringify(v.instance ?? '')}|${String(v.name ?? '')}|${String(v.host ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Usuário', en: 'User' }, help: { pt: 'IAM: e-mail do usuário; conta de serviço no PostgreSQL sem ".gserviceaccount.com".', en: 'IAM: user email; service account on PostgreSQL without ".gserviceaccount.com".' }, required: true, default: 'app' },
    { attr: 'instance', kind: 'ref', label: { pt: 'Instância', en: 'Instance' }, targets: ['google_sql_database_instance'], output: 'name', required: true },
    { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['BUILT_IN', 'CLOUD_IAM_USER', 'CLOUD_IAM_SERVICE_ACCOUNT', 'CLOUD_IAM_GROUP'] },
    dbPassword,
    { attr: 'host', kind: 'string', label: { pt: 'Host (MySQL)', en: 'Host (MySQL)' }, placeholder: '%', advanced: true },
    projectField,
  ],
  outputs: [],
  summary: (v) => `${typeof v.name === 'string' ? v.name : '—'}${typeof v.type === 'string' && v.type !== 'BUILT_IN' ? ' · IAM' : ''}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const iam = typeof v.type === 'string' && v.type !== 'BUILT_IN'
    const hasPw = v.password !== undefined && v.password !== ''
    if (iam && hasPw) out.push({ severity: 'error', path: 'password', msg: { pt: 'Usuários IAM não têm senha.', en: 'IAM users have no password.' } })
    if (!iam && !hasPw) out.push({ severity: 'error', path: 'password', msg: { pt: 'Usuários BUILT_IN precisam de senha (var.db_password).', en: 'BUILT_IN users need a password (var.db_password).' } })
    literalSecret(v.password, 'password', out)
    const inst = target(ctx, v.instance)
    const version = String(inst?.values.database_version ?? '')
    if (iam && inst) {
      const flags = ((sqlSettings(inst.values)?.database_flags as BlockItem[] | undefined) ?? [])
      const flag = version.startsWith('MYSQL') ? 'cloudsql_iam_authentication' : 'cloudsql.iam_authentication'
      if (!flags.some((f) => f.name === flag && f.value === 'on')) out.push({ severity: 'warning', path: 'type', msg: { pt: `Ative a flag ${flag}=on na instância ${inst.name} para login IAM.`, en: `Turn on flag ${flag}=on on instance ${inst.name} for IAM login.` } })
    }
    if (v.host !== undefined && inst && !version.startsWith('MYSQL')) out.push({ severity: 'error', path: 'host', msg: { pt: 'Host só existe no MySQL.', en: 'Host only exists on MySQL.' } })
    if (v.type === 'CLOUD_IAM_SERVICE_ACCOUNT' && typeof v.name === 'string' && version.startsWith('POSTGRES') && v.name.endsWith('.gserviceaccount.com')) out.push({ severity: 'error', path: 'name', msg: { pt: 'No PostgreSQL remova ".gserviceaccount.com" do nome.', en: 'On PostgreSQL drop ".gserviceaccount.com" from the name.' } })
    return out
  },
}

// ------------------------------------------------------------------ BigQuery

const BQ_ID: Pattern = { re: '^[A-Za-z0-9_]{1,1024}$', msg: { pt: 'Letras, números e _ (sem hífen).', en: 'Letters, digits and _ (no hyphen).' } }
interface BqField { name?: unknown; type?: unknown; fields?: unknown }

export const bqDataset: ResourceDef = {
  type: 'google_bigquery_dataset',
  label: { pt: 'Dataset do BigQuery', en: 'BigQuery dataset' },
  short: 'Dataset',
  description: { pt: 'Contêiner de tabelas e views do BigQuery, num local fixo.', en: 'Container for BigQuery tables and views, in a fixed location.' },
  icon: 'dataset',
  color: '#1a73e8',
  lane: 'dataset',
  group: 'databases',
  prefix: 'dataset',
  docs: 'bigquery_dataset',
  nameAttrs: ['dataset_id'],
  autoName: (base) => underscore(base),
  fields: [
    { attr: 'dataset_id', kind: 'string', label: { pt: 'ID do dataset', en: 'Dataset ID' }, required: true, pattern: BQ_ID },
    { attr: 'location', kind: 'string', label: { pt: 'Local', en: 'Location' }, help: { pt: 'Não muda depois. US/EU (multirregião) ou uma região.', en: 'Cannot change later. US/EU (multi-region) or a region.' }, default: 'US', vars: ['region'], suggestions: ['US', 'EU', 'us-central1', 'southamerica-east1', 'europe-west1'] },
    { attr: 'friendly_name', kind: 'string', label: { pt: 'Nome amigável', en: 'Friendly name' } },
    descriptionField,
    { attr: 'default_table_expiration_ms', kind: 'number', label: { pt: 'Expiração padrão das tabelas (ms)', en: 'Default table expiration (ms)' }, help: { pt: 'Mínimo 3600000 (1 h).', en: 'At least 3600000 (1 h).' }, min: 3600000, integer: true, advanced: true },
    { attr: 'default_partition_expiration_ms', kind: 'number', label: { pt: 'Expiração padrão das partições (ms)', en: 'Default partition expiration (ms)' }, min: 1, integer: true, advanced: true },
    { attr: 'max_time_travel_hours', kind: 'enum', label: { pt: 'Time travel (horas)', en: 'Time travel (hours)' }, options: ['48', '72', '96', '120', '144', '168'], advanced: true },
    { attr: 'storage_billing_model', kind: 'enum', label: { pt: 'Cobrança de armazenamento', en: 'Storage billing' }, options: ['LOGICAL', 'PHYSICAL'], advanced: true },
    { attr: 'default_encryption_configuration', kind: 'block', label: { pt: 'Chave KMS (CMEK)', en: 'KMS key (CMEK)' }, max: 1, advanced: true, fields: [{ attr: 'kms_key_name', kind: 'string', label: { pt: 'Chave', en: 'Key' }, required: true }] },
    { attr: 'delete_contents_on_destroy', kind: 'bool', label: { pt: 'Apagar tabelas ao destruir', en: 'Delete tables on destroy' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do dataset', en: 'Dataset ID' } }],
  summary: (v) => (typeof v.location === 'string' ? v.location : isVar(v.location) ? 'var.region' : 'US'),
}

export const bqTable: ResourceDef = {
  type: 'google_bigquery_table',
  label: { pt: 'Tabela do BigQuery', en: 'BigQuery table' },
  short: 'Table',
  description: { pt: 'Tabela (com schema JSON, partição e clustering) ou view do BigQuery.', en: 'BigQuery table (with JSON schema, partitioning and clustering) or view.' },
  icon: 'table',
  color: '#4285f4',
  lane: 'table',
  group: 'databases',
  prefix: 'table',
  docs: 'bigquery_table',
  nameAttrs: ['table_id'],
  autoName: (base) => underscore(base),
  uniqueKey: (v) => `${JSON.stringify(v.dataset_id ?? '')}|${String(v.table_id ?? '')}`,
  fields: [
    { attr: 'dataset_id', kind: 'ref', label: { pt: 'Dataset', en: 'Dataset' }, targets: ['google_bigquery_dataset'], output: 'dataset_id', required: true },
    { attr: 'table_id', kind: 'string', label: { pt: 'ID da tabela', en: 'Table ID' }, required: true, pattern: { re: '^[A-Za-z0-9_-]{1,1024}$', msg: { pt: 'Letras, números, _ e -.', en: 'Letters, digits, _ and -.' } } },
    { attr: 'schema', kind: 'string', label: { pt: 'Schema (JSON)', en: 'Schema (JSON)' }, multiline: true, placeholder: '[\n  {"name": "id", "type": "STRING", "mode": "REQUIRED"},\n  {"name": "created_at", "type": "TIMESTAMP"}\n]' },
    { attr: 'time_partitioning', kind: 'block', label: { pt: 'Partição por tempo', en: 'Time partitioning' }, max: 1, fields: [
      { attr: 'type', kind: 'enum', label: { pt: 'Granularidade', en: 'Granularity' }, options: ['DAY', 'HOUR', 'MONTH', 'YEAR'], default: 'DAY', required: true },
      { attr: 'field', kind: 'string', label: { pt: 'Coluna', en: 'Column' }, help: { pt: 'Vazio = hora de ingestão.', en: 'Empty = ingestion time.' } },
      { attr: 'expiration_ms', kind: 'number', label: { pt: 'Expiração das partições (ms)', en: 'Partition expiration (ms)' }, min: 1, integer: true },
    ] },
    { attr: 'clustering', kind: 'list', label: { pt: 'Clustering (até 4 colunas)', en: 'Clustering (up to 4 columns)' } },
    { attr: 'require_partition_filter', kind: 'bool', label: { pt: 'Exigir filtro de partição', en: 'Require partition filter' }, help: { pt: 'Evita consultas que varrem a tabela inteira.', en: 'Prevents queries that scan the whole table.' } },
    { attr: 'view', kind: 'block', label: { pt: 'View (consulta)', en: 'View (query)' }, max: 1, advanced: true, fields: [
      { attr: 'query', kind: 'string', label: { pt: 'SQL', en: 'SQL' }, required: true, multiline: true },
      { attr: 'use_legacy_sql', kind: 'bool', label: { pt: 'SQL legado', en: 'Legacy SQL' }, default: false },
    ] },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão (Terraform)', en: 'Deletion protection (Terraform)' }, help: { pt: 'Padrão ligado.', en: 'On by default.' }, advanced: true },
    descriptionField,
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da tabela', en: 'Table ID' } }],
  summary: (v) => ((v.view as BlockItem[] | undefined)?.length ? 'view' : (v.time_partitioning as BlockItem[] | undefined)?.length ? `partitioned ${String((v.time_partitioning as BlockItem[])[0].type ?? '')}` : 'table'),
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const isView = !!(v.view as BlockItem[] | undefined)?.length
    let fields: BqField[] | undefined
    if (typeof v.schema === 'string' && v.schema.trim()) {
      try {
        const parsed: unknown = JSON.parse(v.schema)
        if (!Array.isArray(parsed) || !parsed.every((f) => f && typeof f === 'object' && typeof (f as BqField).name === 'string' && typeof (f as BqField).type === 'string')) {
          out.push({ severity: 'error', path: 'schema', msg: { pt: 'O schema é uma lista de objetos com "name" e "type".', en: 'The schema is a list of objects with "name" and "type".' } })
        } else fields = parsed as BqField[]
      } catch {
        out.push({ severity: 'error', path: 'schema', msg: { pt: 'Schema não é JSON válido.', en: 'Schema is not valid JSON.' } })
      }
    }
    if (isView && ((v.time_partitioning as BlockItem[] | undefined)?.length || (v.clustering as string[] | undefined)?.length)) out.push({ severity: 'error', path: 'view', msg: { pt: 'Views não têm partição nem clustering.', en: 'Views have no partitioning or clustering.' } })
    if (!isView && !fields) out.push({ severity: 'warning', path: 'schema', msg: { pt: 'Sem schema a tabela nasce vazia (o schema virá da primeira carga).', en: 'Without a schema the table starts empty (the schema comes from the first load).' } })
    const cl = (v.clustering as string[] | undefined) ?? []
    if (cl.length > 4) out.push({ severity: 'error', path: 'clustering', msg: { pt: 'No máximo 4 colunas.', en: 'At most 4 columns.' } })
    const names = new Set((fields ?? []).map((f) => String(f.name)))
    if (fields) for (const c of cl) if (!names.has(c)) out.push({ severity: 'error', path: 'clustering', msg: { pt: `Coluna ${c} não está no schema.`, en: `Column ${c} is not in the schema.` } })
    const tp = (v.time_partitioning as BlockItem[] | undefined)?.[0]
    if (tp && typeof tp.field === 'string' && fields) {
      const f = fields.find((x) => x.name === tp.field)
      if (!f) out.push({ severity: 'error', path: 'time_partitioning.0.field', msg: { pt: `Coluna ${tp.field} não está no schema.`, en: `Column ${tp.field} is not in the schema.` } })
      else if (!['TIMESTAMP', 'DATE', 'DATETIME'].includes(String(f.type).toUpperCase())) out.push({ severity: 'error', path: 'time_partitioning.0.field', msg: { pt: 'A coluna de partição precisa ser TIMESTAMP, DATE ou DATETIME.', en: 'The partition column must be TIMESTAMP, DATE or DATETIME.' } })
    }
    if (v.require_partition_filter === true && !tp) out.push({ severity: 'error', path: 'require_partition_filter', msg: { pt: 'Só faz sentido com partição.', en: 'Only makes sense with partitioning.' } })
    const ds = target(ctx, v.dataset_id)
    if (ds && JSON.stringify(ds.values.project ?? null) !== JSON.stringify(v.project ?? null)) out.push({ severity: 'error', path: 'project', msg: { pt: `A tabela precisa estar no mesmo projeto do dataset ${ds.name}.`, en: `The table must be in the same project as dataset ${ds.name}.` } })
    return out
  },
}

// ------------------------------------------------------------------ Spanner

export const spannerInstance: ResourceDef = {
  type: 'google_spanner_instance',
  label: { pt: 'Instância do Spanner', en: 'Spanner instance' },
  short: 'Spanner',
  description: { pt: 'Banco relacional distribuído com escala horizontal. Capacidade em nós ou processing units.', en: 'Horizontally scalable distributed relational database. Capacity in nodes or processing units.' },
  icon: 'spanner',
  color: '#0d47a1',
  lane: 'db-instance',
  group: 'databases',
  prefix: 'spanner',
  docs: 'spanner_instance',
  nameAttrs: ['name', 'display_name'],
  autoName: (base) => { const s = slug(base, 30).replace(/^[^a-z]+/, ''); return s.length >= 6 ? s : `${s || 'spanner'}-000`.slice(0, 30) },
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'ID', en: 'ID' }, required: true, pattern: { re: '^[a-z][-a-z0-9]{4,28}[a-z0-9]$', msg: { pt: '6–30 caracteres: minúsculas, números e hífens.', en: '6–30 characters: lowercase letters, digits and hyphens.' } } },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' }, required: true, pattern: { re: '^.{4,30}$', msg: { pt: '4–30 caracteres.', en: '4–30 characters.' } } },
    { attr: 'config', kind: 'string', label: { pt: 'Configuração', en: 'Configuration' }, help: { pt: 'regional-<região> ou multirregional (nam3, eur3, nam-eur-asia1…).', en: 'regional-<region> or multi-region (nam3, eur3, nam-eur-asia1…).' }, required: true, default: 'regional-us-central1', suggestions: ['regional-us-central1', 'regional-southamerica-east1', 'regional-europe-west1', 'nam3', 'nam6', 'eur3', 'nam-eur-asia1'] },
    { attr: 'edition', kind: 'enum', label: { pt: 'Edição', en: 'Edition' }, help: { pt: 'Multirregional exige ENTERPRISE_PLUS.', en: 'Multi-region requires ENTERPRISE_PLUS.' }, options: ['STANDARD', 'ENTERPRISE', 'ENTERPRISE_PLUS'], default: 'STANDARD' },
    { attr: 'processing_units', kind: 'number', label: { pt: 'Processing units', en: 'Processing units' }, help: { pt: '100 a 1000 (múltiplos de 100), depois múltiplos de 1000. 1000 = 1 nó.', en: '100 to 1000 (multiples of 100), then multiples of 1000. 1000 = 1 node.' }, min: 100, integer: true, default: 100 },
    { attr: 'num_nodes', kind: 'number', label: { pt: 'Nós', en: 'Nodes' }, min: 1, integer: true, advanced: true },
    {
      attr: 'autoscaling_config', kind: 'block', label: { pt: 'Autoescalonamento', en: 'Autoscaling' }, max: 1, advanced: true,
      fields: [
        { attr: 'autoscaling_limits', kind: 'block', label: { pt: 'Limites', en: 'Limits' }, max: 1, fields: [
          { attr: 'min_processing_units', kind: 'number', label: { pt: 'Mínimo (PU)', en: 'Min (PU)' }, min: 100, integer: true, default: 1000 },
          { attr: 'max_processing_units', kind: 'number', label: { pt: 'Máximo (PU)', en: 'Max (PU)' }, min: 100, integer: true, default: 3000 },
        ] },
        { attr: 'autoscaling_targets', kind: 'block', label: { pt: 'Metas', en: 'Targets' }, max: 1, fields: [
          { attr: 'high_priority_cpu_utilization_percent', kind: 'number', label: { pt: 'CPU alta prioridade (%)', en: 'High-priority CPU (%)' }, min: 10, max: 90, integer: true, default: 65 },
          { attr: 'storage_utilization_percent', kind: 'number', label: { pt: 'Armazenamento (%)', en: 'Storage (%)' }, min: 10, max: 99, integer: true, default: 95 },
        ] },
      ],
    },
    { attr: 'default_backup_schedule_type', kind: 'enum', label: { pt: 'Backup automático de novos bancos', en: 'Automatic backups for new databases' }, options: ['AUTOMATIC', 'NONE'], advanced: true },
    { attr: 'force_destroy', kind: 'bool', label: { pt: 'Apagar backups ao destruir', en: 'Delete backups on destroy' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da instância', en: 'Instance ID' } }],
  summary: (v) => `${typeof v.config === 'string' ? v.config.replace('regional-', '') : '—'} · ${typeof v.processing_units === 'number' ? v.processing_units + ' PU' : typeof v.num_nodes === 'number' ? v.num_nodes + ' nodes' : 'autoscale'}`,
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const auto = !!(v.autoscaling_config as BlockItem[] | undefined)?.length
    const n = [typeof v.processing_units === 'number', typeof v.num_nodes === 'number', auto].filter(Boolean).length
    if (n !== 1) out.push({ severity: 'error', path: 'processing_units', msg: { pt: 'Use exatamente um: processing units, nós ou autoescalonamento.', en: 'Use exactly one: processing units, nodes or autoscaling.' } })
    const pu = v.processing_units
    if (typeof pu === 'number' && !((pu <= 1000 && pu % 100 === 0) || (pu > 1000 && pu % 1000 === 0))) out.push({ severity: 'error', path: 'processing_units', msg: { pt: 'Use 100–1000 em múltiplos de 100, ou múltiplos de 1000.', en: 'Use 100–1000 in multiples of 100, or multiples of 1000.' } })
    if (typeof v.config === 'string' && v.config && !v.config.startsWith('regional-') && v.edition !== 'ENTERPRISE_PLUS') out.push({ severity: 'error', path: 'edition', msg: { pt: 'Configurações multirregionais exigem ENTERPRISE_PLUS.', en: 'Multi-region configurations require ENTERPRISE_PLUS.' } })
    if (auto) {
      const a = (v.autoscaling_config as BlockItem[])[0]
      if (!(a.autoscaling_limits as BlockItem[] | undefined)?.length || !(a.autoscaling_targets as BlockItem[] | undefined)?.length) out.push({ severity: 'error', path: 'autoscaling_config', msg: { pt: 'Autoescalonamento precisa de limites e metas.', en: 'Autoscaling needs limits and targets.' } })
      const l = (a.autoscaling_limits as BlockItem[] | undefined)?.[0]
      if (l && typeof l.min_processing_units === 'number' && typeof l.max_processing_units === 'number' && l.min_processing_units > l.max_processing_units) out.push({ severity: 'error', path: 'autoscaling_config.0.autoscaling_limits.0.max_processing_units', msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    }
    return out
  },
}

export const spannerDatabase: ResourceDef = {
  type: 'google_spanner_database',
  label: { pt: 'Banco do Spanner', en: 'Spanner database' },
  short: 'Spanner DB',
  description: { pt: 'Banco numa instância do Spanner, com DDL inicial.', en: 'Database in a Spanner instance, with initial DDL.' },
  icon: 'table',
  color: '#1565c0',
  lane: 'db-child',
  group: 'databases',
  prefix: 'spanner_db',
  docs: 'spanner_database',
  autoName: (base) => slug(base, 30).replace(/^[^a-z]+/, '') || 'db',
  uniqueKey: (v) => `${JSON.stringify(v.instance ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'instance', kind: 'ref', label: { pt: 'Instância', en: 'Instance' }, targets: ['google_spanner_instance'], output: 'name', required: true },
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z][a-z0-9_-]{0,28}[a-z0-9]$', msg: { pt: '2–30 caracteres: minúsculas, números, _ e -.', en: '2–30 characters: lowercase letters, digits, _ and -.' } } },
    { attr: 'database_dialect', kind: 'enum', label: { pt: 'Dialeto', en: 'Dialect' }, options: ['GOOGLE_STANDARD_SQL', 'POSTGRESQL'] },
    { attr: 'ddl', kind: 'list', label: { pt: 'DDL', en: 'DDL' }, help: { pt: 'Um comando por item; separe com ";".', en: 'One statement per item; separate with ";".' }, placeholder: 'CREATE TABLE t (id STRING(36) NOT NULL) PRIMARY KEY (id)', split: ';' },
    { attr: 'version_retention_period', kind: 'string', label: { pt: 'Retenção de versões (PITR)', en: 'Version retention (PITR)' }, help: { pt: '1h a 7d, ex.: 3d.', en: '1h to 7d, e.g. 3d.' }, placeholder: '1h', pattern: { re: '^\\d+[smhd]$', msg: { pt: 'Ex.: 1h, 3d.', en: 'E.g. 1h, 3d.' } } },
    { attr: 'enable_drop_protection', kind: 'bool', label: { pt: 'Proteção contra DROP (GCP)', en: 'Drop protection (GCP)' } },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão (Terraform)', en: 'Deletion protection (Terraform)' }, help: { pt: 'Padrão ligado.', en: 'On by default.' }, advanced: true },
    projectField,
  ],
  outputs: [],
  summary: (v) => `${((v.ddl as string[] | undefined) ?? []).length} DDL`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const ddl = (v.ddl as string[] | undefined) ?? []
    const pg = v.database_dialect === 'POSTGRESQL'
    if (pg && ddl.some((s) => /\)\s*PRIMARY KEY\s*\(/i.test(s))) out.push({ severity: 'error', path: 'ddl', msg: { pt: 'No dialeto PostgreSQL a PRIMARY KEY fica dentro dos parênteses.', en: 'In the PostgreSQL dialect PRIMARY KEY goes inside the parentheses.' } })
    const r = typeof v.version_retention_period === 'string' ? /^(\d+)([smhd])$/.exec(v.version_retention_period) : null
    if (r) {
      const secs = Number(r[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[r[2] as 's' | 'm' | 'h' | 'd']
      if (secs < 3600 || secs > 604800) out.push({ severity: 'error', path: 'version_retention_period', msg: { pt: 'Entre 1h e 7d.', en: 'Between 1h and 7d.' } })
    }
    const inst = target(ctx, v.instance)
    if (inst && JSON.stringify(inst.values.project ?? null) !== JSON.stringify(v.project ?? null)) out.push({ severity: 'error', path: 'project', msg: { pt: `O banco precisa estar no mesmo projeto da instância ${inst.name}.`, en: `The database must be in the same project as instance ${inst.name}.` } })
    return out
  },
}

// ------------------------------------------------------------------ Firestore

export const firestore: ResourceDef = {
  type: 'google_firestore_database',
  label: { pt: 'Banco do Firestore', en: 'Firestore database' },
  short: 'Firestore',
  description: { pt: 'Banco de documentos serverless (modo nativo) ou Datastore.', en: 'Serverless document database (native mode) or Datastore.' },
  icon: 'firestore',
  color: '#ffa000',
  lane: 'db-instance',
  group: 'databases',
  prefix: 'firestore',
  docs: 'firestore_database',
  autoName: () => null,
  uniqueKey: (v) => `${JSON.stringify(v.project ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, help: { pt: '"(default)" é o banco que os SDKs usam sem configuração.', en: '"(default)" is the database SDKs use without configuration.' }, required: true, default: '(default)', pattern: { re: '^(\\(default\\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$', msg: { pt: '(default) ou 4–63 caracteres minúsculos.', en: '(default) or 4–63 lowercase characters.' } } },
    { attr: 'location_id', kind: 'string', label: { pt: 'Local', en: 'Location' }, help: { pt: 'Não muda depois. nam5/eur3 = multirregião.', en: 'Cannot change later. nam5/eur3 = multi-region.' }, required: true, default: 'nam5', vars: ['region'], suggestions: ['nam5', 'eur3', 'us-central1', 'southamerica-east1', 'europe-west1'] },
    { attr: 'type', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['FIRESTORE_NATIVE', 'DATASTORE_MODE'], default: 'FIRESTORE_NATIVE', required: true },
    { attr: 'point_in_time_recovery_enablement', kind: 'enum', label: { pt: 'Recuperação pontual (7 dias)', en: 'Point-in-time recovery (7 days)' }, options: ['POINT_IN_TIME_RECOVERY_ENABLED', 'POINT_IN_TIME_RECOVERY_DISABLED'] },
    { attr: 'delete_protection_state', kind: 'enum', label: { pt: 'Proteção contra exclusão', en: 'Delete protection' }, options: ['DELETE_PROTECTION_ENABLED', 'DELETE_PROTECTION_DISABLED'], default: 'DELETE_PROTECTION_ENABLED' },
    { attr: 'database_edition', kind: 'enum', label: { pt: 'Edição', en: 'Edition' }, options: ['STANDARD', 'ENTERPRISE'], advanced: true },
    { attr: 'concurrency_mode', kind: 'enum', label: { pt: 'Concorrência', en: 'Concurrency' }, options: ['OPTIMISTIC', 'PESSIMISTIC', 'OPTIMISTIC_WITH_ENTITY_GROUPS'], advanced: true },
    { attr: 'deletion_policy', kind: 'enum', label: { pt: 'Ao destruir', en: 'On destroy' }, help: { pt: 'Padrão ABANDON: terraform destroy não apaga o banco.', en: 'Default ABANDON: terraform destroy does not delete the database.' }, options: ['ABANDON', 'DELETE'], advanced: true },
    projectField,
  ],
  outputs: [],
  summary: (v) => `${v.type === 'DATASTORE_MODE' ? 'Datastore' : 'native'} · ${typeof v.location_id === 'string' ? v.location_id : 'var.region'}`,
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    if (v.deletion_policy === 'DELETE' && v.delete_protection_state !== 'DELETE_PROTECTION_DISABLED') out.push({ severity: 'warning', path: 'deletion_policy', msg: { pt: 'Com proteção ligada o destroy vai falhar mesmo com DELETE.', en: 'With protection on, destroy fails even with DELETE.' } })
    return out
  },
}

// ------------------------------------------------------------------ Filestore

const FILESTORE_MIN: Record<string, number> = { BASIC_HDD: 1024, BASIC_SSD: 2560, ZONAL: 1024, REGIONAL: 1024 }
const ZONAL_TIERS = ['BASIC_HDD', 'BASIC_SSD', 'ZONAL']

export const filestore: ResourceDef = {
  type: 'google_filestore_instance',
  label: { pt: 'Instância do Filestore', en: 'Filestore instance' },
  short: 'Filestore',
  description: { pt: 'Compartilhamento NFS gerenciado para VMs e GKE.', en: 'Managed NFS share for VMs and GKE.' },
  icon: 'nfs',
  color: '#0277bd',
  lane: 'storage',
  group: 'data',
  prefix: 'nfs',
  docs: 'filestore_instance',
  dependsOn: (v, resources) => {
    const n = (v.networks as BlockItem[] | undefined)?.[0]
    return n?.connect_mode === 'PRIVATE_SERVICE_ACCESS' ? psaFor(n.network, resources) : []
  },
  fields: [
    nameField({ pt: 'Nome da instância.', en: 'Instance name.' }),
    { attr: 'tier', kind: 'enum', label: { pt: 'Nível', en: 'Tier' }, help: { pt: 'BASIC/ZONAL ficam numa zona; REGIONAL numa região.', en: 'BASIC/ZONAL live in a zone; REGIONAL in a region.' }, options: ['BASIC_HDD', 'BASIC_SSD', 'ZONAL', 'REGIONAL'], default: 'BASIC_HDD', required: true },
    { attr: 'location', kind: 'string', label: { pt: 'Zona ou região', en: 'Zone or region' }, default: { $var: 'zone' }, vars: ['zone', 'region'], suggestions: ['us-central1-a', 'southamerica-east1-a', 'us-central1'] },
    {
      attr: 'file_shares', kind: 'block', label: { pt: 'Compartilhamento', en: 'File share' }, min: 1, max: 1,
      fields: [
        { attr: 'name', kind: 'string', label: { pt: 'Nome do compartilhamento', en: 'Share name' }, required: true, default: 'share1', pattern: { re: '^[a-z][a-z0-9_]{0,15}$', msg: { pt: 'Até 16 caracteres: minúsculas, números e _.', en: 'Up to 16 characters: lowercase letters, digits and _.' } } },
        { attr: 'capacity_gb', kind: 'number', label: { pt: 'Capacidade (GB)', en: 'Capacity (GB)' }, required: true, min: 1024, integer: true, default: 1024 },
        { attr: 'nfs_export_options', kind: 'block', label: { pt: 'Quem pode montar', en: 'Who can mount' }, max: 10, advanced: true, fields: [
          { attr: 'ip_ranges', kind: 'list', label: { pt: 'Faixas de IP', en: 'IP ranges' }, cidr: true },
          { attr: 'access_mode', kind: 'enum', label: { pt: 'Acesso', en: 'Access' }, options: ['READ_WRITE', 'READ_ONLY'] },
          { attr: 'squash_mode', kind: 'enum', label: { pt: 'Root squash', en: 'Root squash' }, options: ['NO_ROOT_SQUASH', 'ROOT_SQUASH'] },
        ] },
      ],
    },
    {
      attr: 'networks', kind: 'block', label: { pt: 'Rede', en: 'Network' }, min: 1, max: 1,
      fields: [
        { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'name', required: true },
        { attr: 'modes', kind: 'list', label: { pt: 'Modos', en: 'Modes' }, default: ['MODE_IPV4'], required: true, suggestions: ['MODE_IPV4'] },
        { attr: 'connect_mode', kind: 'enum', label: { pt: 'Conexão', en: 'Connect mode' }, options: ['DIRECT_PEERING', 'PRIVATE_SERVICE_ACCESS'] },
        { attr: 'reserved_ip_range', kind: 'string', label: { pt: 'Faixa reservada', en: 'Reserved range' }, advanced: true, placeholder: '10.0.0.0/29' },
      ],
    },
    { attr: 'protocol', kind: 'enum', label: { pt: 'Protocolo', en: 'Protocol' }, options: ['NFS_V3', 'NFS_V4_1'], advanced: true },
    { attr: 'deletion_protection_enabled', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, advanced: true },
    descriptionField,
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'ip', expr: 'networks[0].ip_addresses[0]', description: { pt: 'IP para montar o NFS', en: 'IP to mount the NFS share' } }],
  summary: (v) => `${v.tier ?? '—'} · ${String((v.file_shares as BlockItem[] | undefined)?.[0]?.capacity_gb ?? '?')} GB`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const tier = String(v.tier ?? '')
    const cap = (v.file_shares as BlockItem[] | undefined)?.[0]?.capacity_gb
    const min = FILESTORE_MIN[tier]
    if (typeof cap === 'number' && min && cap < min) out.push({ severity: 'error', path: 'file_shares.0.capacity_gb', msg: { pt: `${tier} exige no mínimo ${min} GB.`, en: `${tier} requires at least ${min} GB.` } })
    const loc = isVar(v.location) ? v.location.$var : typeof v.location === 'string' ? (/-[a-z]$/.test(v.location) ? 'zone' : 'region') : 'zone'
    if (ZONAL_TIERS.includes(tier) && loc === 'region') out.push({ severity: 'error', path: 'location', msg: { pt: `${tier} fica numa zona (ex.: us-central1-a).`, en: `${tier} lives in a zone (e.g. us-central1-a).` } })
    if (tier === 'REGIONAL' && loc === 'zone') out.push({ severity: 'error', path: 'location', msg: { pt: 'REGIONAL fica numa região (ex.: us-central1).', en: 'REGIONAL lives in a region (e.g. us-central1).' } })
    const n = (v.networks as BlockItem[] | undefined)?.[0]
    if (n?.connect_mode === 'PRIVATE_SERVICE_ACCESS') needsPsa(n.network, ctx, 'networks.0.connect_mode', out)
    return out
  },
}

// ------------------------------------------------------------------ Memorystore for Redis

export const redis: ResourceDef = {
  type: 'google_redis_instance',
  label: { pt: 'Memorystore (Redis)', en: 'Memorystore (Redis)' },
  short: 'Redis',
  description: { pt: 'Redis gerenciado, acessível só pela VPC.', en: 'Managed Redis, reachable only from the VPC.' },
  icon: 'cache',
  color: '#d32f2f',
  lane: 'db-instance',
  group: 'databases',
  prefix: 'redis',
  docs: 'redis_instance',
  dependsOn: (v, resources) => (v.connect_mode === 'PRIVATE_SERVICE_ACCESS' ? psaFor(v.authorized_network, resources) : []),
  fields: [
    { ...nameField({ pt: 'Nome da instância.', en: 'Instance name.' }), pattern: { re: '^[a-z]([-a-z0-9]{0,38}[a-z0-9])?$', msg: { pt: 'Até 40 caracteres: minúsculas, números e hífens.', en: 'Up to 40 characters: lowercase letters, digits and hyphens.' } } },
    { attr: 'tier', kind: 'enum', label: { pt: 'Nível', en: 'Tier' }, help: { pt: 'STANDARD_HA = réplica com failover automático.', en: 'STANDARD_HA = replica with automatic failover.' }, options: ['BASIC', 'STANDARD_HA'], default: 'STANDARD_HA' },
    { attr: 'memory_size_gb', kind: 'number', label: { pt: 'Memória (GB)', en: 'Memory (GB)' }, required: true, min: 1, max: 300, integer: true, default: 1 },
    regionField,
    { attr: 'redis_version', kind: 'enum', label: { pt: 'Versão', en: 'Version' }, options: ['REDIS_7_2', 'REDIS_7_0', 'REDIS_6_X'], default: 'REDIS_7_2' },
    { attr: 'authorized_network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', autoLink: true },
    { attr: 'connect_mode', kind: 'enum', label: { pt: 'Conexão', en: 'Connect mode' }, help: { pt: 'PRIVATE_SERVICE_ACCESS é o recomendado (e obrigatório com Shared VPC).', en: 'PRIVATE_SERVICE_ACCESS is recommended (and required with Shared VPC).' }, options: ['DIRECT_PEERING', 'PRIVATE_SERVICE_ACCESS'], default: 'PRIVATE_SERVICE_ACCESS' },
    { attr: 'auth_enabled', kind: 'bool', label: { pt: 'Exigir AUTH', en: 'Require AUTH' }, default: true },
    { attr: 'transit_encryption_mode', kind: 'enum', label: { pt: 'TLS', en: 'TLS' }, options: ['SERVER_AUTHENTICATION', 'DISABLED'], default: 'SERVER_AUTHENTICATION' },
    { attr: 'replica_count', kind: 'number', label: { pt: 'Réplicas de leitura', en: 'Read replicas' }, help: { pt: 'Só STANDARD_HA, 1–5 com réplicas de leitura ativas.', en: 'STANDARD_HA only, 1–5 with read replicas on.' }, min: 0, max: 5, integer: true, advanced: true },
    { attr: 'read_replicas_mode', kind: 'enum', label: { pt: 'Réplicas de leitura', en: 'Read replicas mode' }, options: ['READ_REPLICAS_DISABLED', 'READ_REPLICAS_ENABLED'], advanced: true },
    { attr: 'reserved_ip_range', kind: 'string', label: { pt: 'Faixa reservada', en: 'Reserved range' }, help: { pt: 'PSA: nome da faixa VPC_PEERING.', en: 'PSA: name of the VPC_PEERING range.' }, ref: { targets: ['google_compute_global_address'], output: 'name' }, advanced: true },
    { attr: 'persistence_config', kind: 'block', label: { pt: 'Persistência (RDB)', en: 'Persistence (RDB)' }, max: 1, advanced: true, fields: [
      { attr: 'persistence_mode', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['RDB', 'DISABLED'], default: 'RDB' },
      { attr: 'rdb_snapshot_period', kind: 'enum', label: { pt: 'Frequência', en: 'Period' }, options: ['ONE_HOUR', 'SIX_HOURS', 'TWELVE_HOURS', 'TWENTY_FOUR_HOURS'], default: 'TWENTY_FOUR_HOURS' },
    ] },
    { attr: 'redis_configs', kind: 'map', label: { pt: 'Configurações do Redis', en: 'Redis configs' }, advanced: true },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' }, advanced: true },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão (Terraform)', en: 'Deletion protection (Terraform)' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [
    { name: 'host', expr: 'host', description: { pt: 'IP do Redis', en: 'Redis IP' } },
    { name: 'port', expr: 'port', description: { pt: 'Porta do Redis', en: 'Redis port' } },
  ],
  summary: (v) => `${v.tier ?? 'BASIC'} · ${typeof v.memory_size_gb === 'number' ? v.memory_size_gb : '?'} GB`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const basic = v.tier !== 'STANDARD_HA'
    if (basic && (typeof v.replica_count === 'number' && v.replica_count > 0 || v.read_replicas_mode === 'READ_REPLICAS_ENABLED')) out.push({ severity: 'error', path: 'replica_count', msg: { pt: 'Réplicas só no STANDARD_HA.', en: 'Replicas only on STANDARD_HA.' } })
    if (v.read_replicas_mode === 'READ_REPLICAS_ENABLED' && typeof v.memory_size_gb === 'number' && v.memory_size_gb < 5) out.push({ severity: 'error', path: 'memory_size_gb', msg: { pt: 'Réplicas de leitura exigem pelo menos 5 GB.', en: 'Read replicas require at least 5 GB.' } })
    if (!isRef(v.authorized_network)) out.push({ severity: 'warning', path: 'authorized_network', msg: { pt: 'Sem VPC o Redis vai para a rede "default".', en: 'Without a VPC Redis goes to the "default" network.' } })
    if (v.connect_mode === 'PRIVATE_SERVICE_ACCESS') needsPsa(v.authorized_network, ctx, 'connect_mode', out)
    if (v.auth_enabled === false) out.push({ severity: 'warning', path: 'auth_enabled', msg: { pt: 'Sem AUTH qualquer VM da VPC acessa o Redis.', en: 'Without AUTH any VM in the VPC can reach Redis.' } })
    return out
  },
}

// ------------------------------------------------------------------ AlloyDB

const ALLOY_ID: Pattern = { re: '^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$', msg: { pt: 'Minúsculas, números e hífens, começando com letra.', en: 'Lowercase letters, digits and hyphens, starting with a letter.' } }

export const alloydbCluster: ResourceDef = {
  type: 'google_alloydb_cluster',
  label: { pt: 'Cluster do AlloyDB', en: 'AlloyDB cluster' },
  short: 'AlloyDB',
  description: { pt: 'PostgreSQL compatível de alto desempenho. Precisa de acesso a serviços privados na VPC.', en: 'High-performance PostgreSQL-compatible database. Needs private services access on the VPC.' },
  icon: 'alloydb',
  color: '#283593',
  lane: 'db-instance',
  group: 'databases',
  prefix: 'alloydb',
  docs: 'alloydb_cluster',
  nameAttrs: ['cluster_id'],
  dependsOn: (v, resources) => psaFor((v.network_config as BlockItem[] | undefined)?.[0]?.network, resources),
  fields: [
    { attr: 'cluster_id', kind: 'string', label: { pt: 'ID do cluster', en: 'Cluster ID' }, required: true, pattern: ALLOY_ID },
    { attr: 'location', kind: 'string', label: { pt: 'Região', en: 'Region' }, required: true, default: { $var: 'region' }, vars: ['region'], suggestions: ['us-central1', 'southamerica-east1', 'europe-west1'] },
    { attr: 'network_config', kind: 'block', label: { pt: 'Rede', en: 'Network' }, min: 1, max: 1, fields: [
      { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true },
      { attr: 'allocated_ip_range', kind: 'string', label: { pt: 'Faixa reservada', en: 'Allocated range' }, ref: { targets: ['google_compute_global_address'], output: 'name' }, advanced: true },
    ] },
    { attr: 'initial_user', kind: 'block', label: { pt: 'Usuário inicial', en: 'Initial user' }, max: 1, fields: [
      { attr: 'user', kind: 'string', label: { pt: 'Usuário', en: 'User' }, default: 'postgres' },
      dbPassword,
    ] },
    { attr: 'database_version', kind: 'enum', label: { pt: 'Versão', en: 'Version' }, options: ['POSTGRES_16', 'POSTGRES_15', 'POSTGRES_14'], advanced: true },
    { attr: 'continuous_backup_config', kind: 'block', label: { pt: 'Backup contínuo (PITR)', en: 'Continuous backup (PITR)' }, max: 1, fields: [
      { attr: 'enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, default: true },
      { attr: 'recovery_window_days', kind: 'number', label: { pt: 'Janela (dias)', en: 'Window (days)' }, min: 1, max: 35, integer: true, default: 14 },
    ] },
    { attr: 'automated_backup_policy', kind: 'block', label: { pt: 'Backups automáticos', en: 'Automated backups' }, max: 1, advanced: true, fields: [
      { attr: 'enabled', kind: 'bool', label: { pt: 'Ativados', en: 'Enabled' }, default: true },
      { attr: 'backup_window', kind: 'string', label: { pt: 'Duração da janela', en: 'Window length' }, placeholder: '3600s' },
      { attr: 'quantity_based_retention', kind: 'block', label: { pt: 'Manter os últimos', en: 'Keep the last' }, max: 1, fields: [{ attr: 'count', kind: 'number', label: { pt: 'Quantidade', en: 'Count' }, min: 1, max: 100, integer: true, default: 7 }] },
    ] },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' } },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão (Terraform)', en: 'Deletion protection (Terraform)' }, advanced: true },
    { attr: 'deletion_policy', kind: 'enum', label: { pt: 'Ao destruir', en: 'On destroy' }, help: { pt: 'FORCE apaga também as instâncias.', en: 'FORCE also deletes the instances.' }, options: ['DEFAULT', 'FORCE'], advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome do cluster', en: 'Cluster name' } }],
  summary: (v) => (typeof v.location === 'string' ? v.location : 'var.region'),
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const nc = (v.network_config as BlockItem[] | undefined)?.[0]
    needsPsa(nc?.network, ctx, 'network_config.0.network', out)
    literalSecret((v.initial_user as BlockItem[] | undefined)?.[0]?.password, 'initial_user.0.password', out)
    const primaries = ctx.resources.filter((r) => r.type === 'google_alloydb_instance' && isRef(r.values.cluster) && r.values.cluster.$ref === ctx.self.id && r.values.instance_type === 'PRIMARY')
    if (!primaries.length) out.push({ severity: 'warning', path: 'cluster_id', msg: { pt: 'O cluster precisa de uma instância PRIMARY para receber conexões.', en: 'The cluster needs a PRIMARY instance to accept connections.' } })
    return out
  },
}

const CPU_COUNTS = [1, 2, 4, 8, 16, 32, 64, 96, 128]

export const alloydbInstance: ResourceDef = {
  type: 'google_alloydb_instance',
  label: { pt: 'Instância do AlloyDB', en: 'AlloyDB instance' },
  short: 'AlloyDB inst',
  description: { pt: 'Instância PRIMARY (leitura e escrita) ou pool de leitura de um cluster AlloyDB.', en: 'PRIMARY (read-write) instance or read pool of an AlloyDB cluster.' },
  icon: 'database',
  color: '#3949ab',
  lane: 'db-child',
  group: 'databases',
  prefix: 'alloydb_inst',
  docs: 'alloydb_instance',
  nameAttrs: ['instance_id'],
  // Read pools must be created after the primary of the same cluster.
  dependsOn: (v, resources) => (v.instance_type === 'READ_POOL' && isRef(v.cluster) ? resources.filter((r) => r.type === 'google_alloydb_instance' && r.values.instance_type === 'PRIMARY' && isRef(r.values.cluster) && r.values.cluster.$ref === (v.cluster as { $ref: string }).$ref).map((r) => r.id) : []),
  fields: [
    { attr: 'cluster', kind: 'ref', label: { pt: 'Cluster', en: 'Cluster' }, targets: ['google_alloydb_cluster'], output: 'name', required: true },
    { attr: 'instance_id', kind: 'string', label: { pt: 'ID da instância', en: 'Instance ID' }, required: true, pattern: ALLOY_ID },
    { attr: 'instance_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['PRIMARY', 'READ_POOL'], default: 'PRIMARY', required: true },
    { attr: 'availability_type', kind: 'enum', label: { pt: 'Disponibilidade', en: 'Availability' }, options: ['REGIONAL', 'ZONAL'] },
    { attr: 'machine_config', kind: 'block', label: { pt: 'Máquina', en: 'Machine' }, max: 1, fields: [{ attr: 'cpu_count', kind: 'number', label: { pt: 'vCPUs', en: 'vCPUs' }, help: { pt: '2, 4, 8, 16, 32, 64, 96 ou 128.', en: '2, 4, 8, 16, 32, 64, 96 or 128.' }, min: 1, max: 128, integer: true, default: 2 }] },
    { attr: 'read_pool_config', kind: 'block', label: { pt: 'Pool de leitura', en: 'Read pool' }, max: 1, fields: [{ attr: 'node_count', kind: 'number', label: { pt: 'Nós', en: 'Nodes' }, min: 1, max: 20, integer: true, default: 1 }] },
    { attr: 'database_flags', kind: 'map', label: { pt: 'Flags', en: 'Flags' }, advanced: true },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' }, advanced: true },
    labelsField,
  ],
  outputs: [{ name: 'ip_address', expr: 'ip_address', description: { pt: 'IP privado', en: 'Private IP' } }],
  summary: (v) => `${v.instance_type ?? 'PRIMARY'} · ${String((v.machine_config as BlockItem[] | undefined)?.[0]?.cpu_count ?? '?')} vCPU`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const pool = v.instance_type === 'READ_POOL'
    const rp = (v.read_pool_config as BlockItem[] | undefined)?.length
    if (pool && !rp) out.push({ severity: 'error', path: 'read_pool_config', msg: { pt: 'READ_POOL precisa do número de nós.', en: 'READ_POOL needs the node count.' } })
    if (!pool && rp) out.push({ severity: 'error', path: 'read_pool_config', msg: { pt: 'Pool de leitura só em READ_POOL.', en: 'Read pool only for READ_POOL.' } })
    const cpu = (v.machine_config as BlockItem[] | undefined)?.[0]?.cpu_count
    if (typeof cpu === 'number' && !CPU_COUNTS.includes(cpu)) out.push({ severity: 'error', path: 'machine_config.0.cpu_count', msg: { pt: `vCPUs inválidas: ${cpu}.`, en: `Invalid vCPU count: ${cpu}.` } })
    if (!pool && isRef(v.cluster)) {
      const other = ctx.resources.find((r) => r.id !== ctx.self.id && r.type === ctx.self.type && r.values.instance_type === 'PRIMARY' && isRef(r.values.cluster) && r.values.cluster.$ref === (v.cluster as { $ref: string }).$ref)
      if (other) out.push({ severity: 'error', path: 'instance_type', msg: { pt: `O cluster já tem a PRIMARY ${other.name}.`, en: `The cluster already has PRIMARY ${other.name}.` } })
    }
    return out
  },
}
