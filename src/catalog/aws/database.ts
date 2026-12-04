import { isRefList, type BlockItem, type FieldDef, type ResourceDef, type ResourceLike, type StringField, type Values } from '../types'
import { find, type Out, refTo, subnetsField, tagsField, vpcOf } from './common'
import { isPublicSubnet } from './network'

const group = 'aws-db'
const first = (v: Values[string]) => (v as BlockItem[] | undefined)?.[0]
const dbId = (b: string, max = 63) => (b.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^[^a-z]+/, '').slice(0, max).replace(/-+$/, '') || 'db')
const DB_ID = { re: '^[a-z]([a-z0-9]|-(?!-)){0,62}$', msg: { pt: 'Até 63 caracteres: minúsculas, números e hífens (sem "--"), começando com letra.', en: 'Up to 63 characters: lowercase letters, digits and hyphens (no "--"), starting with a letter.' } }
const sgs = (attr = 'vpc_security_group_ids'): FieldDef => ({ attr, kind: 'refs', label: { pt: 'Security groups', en: 'Security groups' }, targets: ['aws_security_group'], output: 'id', literal: { re: '^sg-[0-9a-f]{8,17}$', msg: { pt: 'Use sg-….', en: 'Use sg-….' } } })
const subnetGroupRef = (attr: string, targets: string[]): StringField => refTo(attr, { pt: 'Grupo de sub-redes', en: 'Subnet group' }, targets, 'name', { required: true })
const snapshotFields: FieldDef[] = [
  { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, default: true },
  { attr: 'skip_final_snapshot', kind: 'bool', label: { pt: 'Sem snapshot final ao apagar', en: 'No final snapshot on delete' }, default: false },
  { attr: 'final_snapshot_identifier', kind: 'string', label: { pt: 'Nome do snapshot final', en: 'Final snapshot name' }, pattern: DB_ID },
  { attr: 'backup_retention_period', kind: 'number', label: { pt: 'Backups (dias)', en: 'Backups (days)' }, default: 7, min: 0, max: 35, integer: true },
]
const managedPassword: FieldDef = { attr: 'manage_master_user_password', kind: 'bool', label: { pt: 'Senha no Secrets Manager (gerenciada pela AWS)', en: 'Password in Secrets Manager (AWS managed)' }, help: { pt: 'A AWS gera, guarda e gira a senha; nada de senha no Terraform.', en: 'AWS generates, stores and rotates the password; no password in Terraform.' }, default: true }

/** Common checks for RDS instances and Aurora clusters. */
function dbIssues(v: Values, ctx: { self: ResourceLike; resources: ResourceLike[] }, subnetAttr: string, pwdAttr: string): Out {
  const out: Out = []
  if (v.skip_final_snapshot !== true && !v.final_snapshot_identifier) out.push({ severity: 'error', path: 'final_snapshot_identifier', msg: { pt: 'Sem nome do snapshot final o destroy falha; informe o nome ou marque "sem snapshot final".', en: 'Without a final snapshot name destroy fails; set it or tick "no final snapshot".' } })
  if (v.skip_final_snapshot === true) out.push({ severity: 'warning', path: 'skip_final_snapshot', msg: { pt: 'Ao apagar, os dados somem sem snapshot.', en: 'On delete, data is gone with no snapshot.' } })
  if (v.manage_master_user_password !== true && !v[pwdAttr]) out.push({ severity: 'error', path: 'manage_master_user_password', msg: { pt: 'Use a senha gerenciada pela AWS ou informe a senha (var.db_password).', en: 'Use the AWS-managed password or set one (var.db_password).' } })
  if (v.manage_master_user_password === true && v[pwdAttr]) out.push({ severity: 'error', path: pwdAttr, msg: { pt: 'Com a senha gerenciada pela AWS não informe senha.', en: 'With the AWS-managed password do not set one.' } })
  if (v.storage_encrypted === false) out.push({ severity: 'warning', path: 'storage_encrypted', msg: { pt: 'Banco sem criptografia em repouso; não dá para ativar depois sem recriar.', en: 'Database not encrypted at rest; it cannot be turned on later without recreating.' } })
  if (v.publicly_accessible === true) out.push({ severity: 'warning', path: 'publicly_accessible', msg: { pt: 'Banco com endereço público; mantenha em sub-redes privadas.', en: 'Database with a public address; keep it in private subnets.' } })
  if (v.backup_retention_period === 0) out.push({ severity: 'warning', path: 'backup_retention_period', msg: { pt: 'Sem backups automáticos não há restauração para um ponto no tempo.', en: 'Without automated backups there is no point-in-time restore.' } })
  const sg = find(ctx, v[subnetAttr])
  for (const s of (sg && isRefList(sg.values.subnet_ids) ? sg.values.subnet_ids : []).map((x) => find(ctx, x)).filter((x): x is ResourceLike => !!x)) {
    if (isPublicSubnet(s, ctx.resources) && v.publicly_accessible !== true) out.push({ severity: 'warning', path: subnetAttr, msg: { pt: `O grupo usa a sub-rede pública ${s.name}; prefira sub-redes privadas.`, en: `The group uses public subnet ${s.name}; prefer private subnets.` } })
  }
  return out
}

/** Subnet groups need two zones and a single VPC. */
function subnetGroupIssues(v: Values, ctx: { resources: ResourceLike[] }): Out {
  const subs = (isRefList(v.subnet_ids) ? v.subnet_ids : []).map((x) => find(ctx, x)).filter((x): x is ResourceLike => !!x)
  const out: Out = []
  if (new Set(subs.map((s) => vpcOf(s.values.vpc_id))).size > 1) out.push({ severity: 'error', path: 'subnet_ids', msg: { pt: 'As sub-redes precisam ser da mesma VPC.', en: 'Subnets must be in the same VPC.' } })
  const azs = new Set(subs.map((s) => s.values.availability_zone).filter(Boolean))
  if (subs.length && azs.size < 2) out.push({ severity: 'error', path: 'subnet_ids', msg: { pt: 'Use sub-redes em pelo menos duas zonas.', en: 'Use subnets in at least two zones.' } })
  return out
}

export const dbSubnetGroup: ResourceDef = {
  type: 'aws_db_subnet_group',
  label: { pt: 'Grupo de sub-redes do RDS', en: 'RDS subnet group' },
  short: 'DB subnet group',
  description: { pt: 'Sub-redes privadas (duas ou mais zonas) onde ficam o RDS e o Aurora.', en: 'Private subnets (two or more zones) where RDS and Aurora live.' },
  icon: 'subnet', color: '#2e73b8', lane: 'aws-db-net', group, prefix: 'db_subnets', docs: 'db_subnet_group',
  autoName: (b) => dbId(b, 255), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z0-9 ._-]{1,255}$', msg: { pt: 'Minúsculas, números, espaço e . _ -.', en: 'Lowercase letters, digits, space and . _ -.' } } },
    subnetsField('subnet_ids', true),
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, default: 'Managed by Terraform' },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${isRefList(v.subnet_ids) ? v.subnet_ids.length : 0} subnet(s)`,
  validate: subnetGroupIssues,
}

const RDS_ENGINES = ['postgres', 'mysql', 'mariadb', 'sqlserver-ex', 'sqlserver-se', 'oracle-se2']

export const dbInstance: ResourceDef = {
  type: 'aws_db_instance',
  label: { pt: 'Banco RDS', en: 'RDS database' },
  short: 'RDS',
  description: { pt: 'PostgreSQL, MySQL, MariaDB, SQL Server ou Oracle gerenciado, com backups, Multi-AZ e criptografia.', en: 'Managed PostgreSQL, MySQL, MariaDB, SQL Server or Oracle, with backups, Multi-AZ and encryption.' },
  icon: 'database', color: '#2e73b8', lane: 'aws-db', group, prefix: 'rds', docs: 'db_instance',
  autoName: (b) => dbId(b), uniqueKey: (v) => String(v.identifier ?? ''),
  nameAttrs: ['identifier'],
  fields: [
    { attr: 'identifier', kind: 'string', label: { pt: 'Identificador', en: 'Identifier' }, required: true, pattern: DB_ID },
    { attr: 'engine', kind: 'enum', label: { pt: 'Motor', en: 'Engine' }, options: RDS_ENGINES, default: 'postgres', required: true },
    { attr: 'engine_version', kind: 'string', label: { pt: 'Versão', en: 'Version' }, placeholder: '17', suggestions: ['17', '16', '8.4', '8.0'] },
    { attr: 'instance_class', kind: 'string', label: { pt: 'Classe', en: 'Class' }, required: true, default: 'db.t4g.micro', suggestions: ['db.t4g.micro', 'db.t4g.medium', 'db.m7g.large', 'db.r7g.large'], pattern: { re: '^db\\.[a-z0-9]+\\.[a-z0-9]+$', msg: { pt: 'Ex.: db.t4g.micro.', en: 'E.g. db.t4g.micro.' } } },
    { attr: 'allocated_storage', kind: 'number', label: { pt: 'Disco (GiB)', en: 'Storage (GiB)' }, default: 20, min: 20, max: 65536, integer: true },
    { attr: 'max_allocated_storage', kind: 'number', label: { pt: 'Crescer até (GiB)', en: 'Grow up to (GiB)' }, help: { pt: 'Ativa o aumento automático do disco.', en: 'Turns on storage autoscaling.' }, default: 100, min: 0, max: 65536, integer: true },
    { attr: 'storage_type', kind: 'enum', label: { pt: 'Tipo de disco', en: 'Storage type' }, options: ['gp3', 'gp2', 'io2'], default: 'gp3' },
    { attr: 'storage_encrypted', kind: 'bool', label: { pt: 'Criptografado', en: 'Encrypted' }, default: true },
    { attr: 'db_name', kind: 'string', label: { pt: 'Banco inicial', en: 'Initial database' }, pattern: { re: '^[A-Za-z][A-Za-z0-9_]{0,62}$', msg: { pt: 'Letras, números e _, começando com letra.', en: 'Letters, digits and _, starting with a letter.' } } },
    { attr: 'username', kind: 'string', label: { pt: 'Usuário administrador', en: 'Admin user' }, default: 'dbadmin', pattern: { re: '^[A-Za-z][A-Za-z0-9_]{0,15}$', msg: { pt: 'Até 16 caracteres, começando com letra.', en: 'Up to 16 characters, starting with a letter.' } } },
    managedPassword,
    { attr: 'password', kind: 'string', label: { pt: 'Senha (se não for gerenciada)', en: 'Password (if not managed)' }, vars: ['db_password'], advanced: true },
    subnetGroupRef('db_subnet_group_name', ['aws_db_subnet_group']),
    sgs(),
    { attr: 'multi_az', kind: 'bool', label: { pt: 'Multi-AZ (réplica em espera)', en: 'Multi-AZ (standby replica)' }, default: true },
    { attr: 'publicly_accessible', kind: 'bool', label: { pt: 'Endereço público', en: 'Public address' }, default: false },
    ...snapshotFields,
    { attr: 'performance_insights_enabled', kind: 'bool', label: { pt: 'Performance Insights', en: 'Performance Insights' }, advanced: true },
    { attr: 'iam_database_authentication_enabled', kind: 'bool', label: { pt: 'Login por IAM', en: 'IAM authentication' }, advanced: true },
    { attr: 'auto_minor_version_upgrade', kind: 'bool', label: { pt: 'Atualizar versões menores', en: 'Auto minor upgrades' }, default: true, advanced: true },
    { attr: 'port', kind: 'number', label: { pt: 'Porta', en: 'Port' }, min: 1150, max: 65535, integer: true, advanced: true },
    { attr: 'enabled_cloudwatch_logs_exports', kind: 'list', label: { pt: 'Logs no CloudWatch', en: 'Logs to CloudWatch' }, suggestions: ['postgresql', 'upgrade', 'error', 'general', 'slowquery'], advanced: true },
    tagsField,
  ],
  outputs: [
    { name: 'endpoint', expr: 'address', description: { pt: 'Endereço do banco', en: 'Database address' } },
    { name: 'secret_arn', expr: 'master_user_secret[0].secret_arn', description: { pt: 'Segredo com a senha', en: 'Secret holding the password' }, when: (v) => v.manage_master_user_password === true },
  ],
  summary: (v) => `${String(v.engine ?? 'postgres')} · ${String(v.instance_class ?? '')}${v.multi_az === true ? ' · multi-AZ' : ''}`,
  validate: (v, ctx) => {
    const out = dbIssues(v, ctx, 'db_subnet_group_name', 'password')
    if (typeof v.max_allocated_storage === 'number' && v.max_allocated_storage !== 0 && v.max_allocated_storage < Number(v.allocated_storage ?? 20)) out.push({ severity: 'error', path: 'max_allocated_storage', msg: { pt: 'O limite de crescimento é menor que o disco.', en: 'The growth limit is below the storage size.' } })
    if (v.multi_az !== true) out.push({ severity: 'warning', path: 'multi_az', msg: { pt: 'Sem Multi-AZ a queda de uma zona derruba o banco.', en: 'Without Multi-AZ losing one zone takes the database down.' } })
    return out
  },
}

export const auroraCluster: ResourceDef = {
  type: 'aws_rds_cluster',
  label: { pt: 'Cluster Aurora', en: 'Aurora cluster' },
  short: 'Aurora',
  description: { pt: 'Aurora PostgreSQL ou MySQL, com armazenamento replicado em 3 zonas; instâncias provisionadas ou Serverless v2.', en: 'Aurora PostgreSQL or MySQL, with storage replicated across 3 zones; provisioned or Serverless v2 instances.' },
  icon: 'alloydb', color: '#205b98', lane: 'aws-db', group, prefix: 'aurora', docs: 'rds_cluster',
  autoName: (b) => dbId(b), uniqueKey: (v) => String(v.cluster_identifier ?? ''),
  nameAttrs: ['cluster_identifier'],
  fields: [
    { attr: 'cluster_identifier', kind: 'string', label: { pt: 'Identificador', en: 'Identifier' }, required: true, pattern: DB_ID },
    { attr: 'engine', kind: 'enum', label: { pt: 'Motor', en: 'Engine' }, options: ['aurora-postgresql', 'aurora-mysql'], default: 'aurora-postgresql', required: true },
    { attr: 'engine_version', kind: 'string', label: { pt: 'Versão', en: 'Version' }, placeholder: '17.4', suggestions: ['17.4', '16.8', '8.0.mysql_aurora.3.08.0'] },
    { attr: 'database_name', kind: 'string', label: { pt: 'Banco inicial', en: 'Initial database' }, pattern: { re: '^[A-Za-z][A-Za-z0-9_]{0,62}$', msg: { pt: 'Letras, números e _, começando com letra.', en: 'Letters, digits and _, starting with a letter.' } } },
    { attr: 'master_username', kind: 'string', label: { pt: 'Usuário administrador', en: 'Admin user' }, default: 'dbadmin' },
    managedPassword,
    { attr: 'master_password', kind: 'string', label: { pt: 'Senha (se não for gerenciada)', en: 'Password (if not managed)' }, vars: ['db_password'], advanced: true },
    subnetGroupRef('db_subnet_group_name', ['aws_db_subnet_group']),
    sgs(),
    { attr: 'storage_encrypted', kind: 'bool', label: { pt: 'Criptografado', en: 'Encrypted' }, default: true },
    { attr: 'serverlessv2_scaling_configuration', kind: 'block', label: { pt: 'Serverless v2 (ACU)', en: 'Serverless v2 (ACU)' }, help: { pt: 'Use com instâncias db.serverless. 0 ACU pausa quando ocioso.', en: 'Use with db.serverless instances. 0 ACU pauses when idle.' }, max: 1, fields: [
      { attr: 'min_capacity', kind: 'number', label: { pt: 'Mínimo', en: 'Min' }, required: true, default: 0.5, min: 0, max: 256 },
      { attr: 'max_capacity', kind: 'number', label: { pt: 'Máximo', en: 'Max' }, required: true, default: 8, min: 1, max: 256 },
      { attr: 'seconds_until_auto_pause', kind: 'number', label: { pt: 'Pausar após (s)', en: 'Pause after (s)' }, min: 300, max: 86400, integer: true, advanced: true },
    ] },
    ...snapshotFields,
    { attr: 'iam_database_authentication_enabled', kind: 'bool', label: { pt: 'Login por IAM', en: 'IAM authentication' }, advanced: true },
    { attr: 'enable_http_endpoint', kind: 'bool', label: { pt: 'Data API', en: 'Data API' }, advanced: true },
    { attr: 'enabled_cloudwatch_logs_exports', kind: 'list', label: { pt: 'Logs no CloudWatch', en: 'Logs to CloudWatch' }, suggestions: ['postgresql', 'audit', 'error', 'general', 'slowquery'], advanced: true },
    tagsField,
  ],
  outputs: [
    { name: 'endpoint', expr: 'endpoint', description: { pt: 'Endpoint de escrita', en: 'Writer endpoint' } },
    { name: 'reader_endpoint', expr: 'reader_endpoint', description: { pt: 'Endpoint de leitura', en: 'Reader endpoint' } },
  ],
  summary: (v) => `${String(v.engine ?? 'aurora-postgresql')}${first(v.serverlessv2_scaling_configuration) ? ' · serverless v2' : ''}`,
  validate: (v, ctx) => {
    const out = dbIssues(v, ctx, 'db_subnet_group_name', 'master_password')
    const s = first(v.serverlessv2_scaling_configuration)
    if (s && Number(s.max_capacity) < Number(s.min_capacity)) out.push({ severity: 'error', path: 'serverlessv2_scaling_configuration.0.max_capacity', msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    const members = ctx.resources.filter((r) => r.type === 'aws_rds_cluster_instance' && JSON.stringify(r.values.cluster_identifier) === JSON.stringify({ $ref: ctx.self.id }))
    if (!members.length) out.push({ severity: 'error', path: 'cluster_identifier', msg: { pt: 'Um cluster Aurora precisa de ao menos uma instância (aws_rds_cluster_instance).', en: 'An Aurora cluster needs at least one instance (aws_rds_cluster_instance).' } })
    else if (members.length === 1) out.push({ severity: 'warning', path: 'cluster_identifier', msg: { pt: 'Com uma instância só, uma falha leva minutos para recriar; adicione uma réplica em outra zona.', en: 'With one instance a failure takes minutes to recover; add a replica in another zone.' } })
    if (members.some((m) => m.values.instance_class === 'db.serverless') && !s) out.push({ severity: 'error', path: 'serverlessv2_scaling_configuration', msg: { pt: 'Instâncias db.serverless exigem a escala Serverless v2.', en: 'db.serverless instances require Serverless v2 scaling.' } })
    return out
  },
}

export const auroraInstance: ResourceDef = {
  type: 'aws_rds_cluster_instance',
  label: { pt: 'Instância Aurora', en: 'Aurora instance' },
  short: 'Aurora instance',
  description: { pt: 'Instância de escrita ou réplica de leitura do cluster.', en: 'Writer or read replica instance of the cluster.' },
  icon: 'database', color: '#4b8fd6', lane: 'aws-db-instance', group, prefix: 'aurora_node', docs: 'rds_cluster_instance',
  autoName: (b) => dbId(b), uniqueKey: (v) => String(v.identifier ?? ''),
  nameAttrs: ['identifier'],
  fields: [
    { attr: 'identifier', kind: 'string', label: { pt: 'Identificador', en: 'Identifier' }, pattern: DB_ID },
    refTo('cluster_identifier', { pt: 'Cluster', en: 'Cluster' }, ['aws_rds_cluster'], 'id', { required: true }),
    refTo('engine', { pt: 'Motor (do cluster)', en: 'Engine (of the cluster)' }, ['aws_rds_cluster'], 'engine', { required: true, suggestions: ['aurora-postgresql', 'aurora-mysql'] }),
    { attr: 'instance_class', kind: 'string', label: { pt: 'Classe', en: 'Class' }, required: true, default: 'db.serverless', suggestions: ['db.serverless', 'db.t4g.medium', 'db.r7g.large', 'db.r8g.large'] },
    { attr: 'availability_zone', kind: 'string', label: { pt: 'Zona', en: 'Zone' }, placeholder: 'us-east-1a', advanced: true },
    { attr: 'publicly_accessible', kind: 'bool', label: { pt: 'Endereço público', en: 'Public address' }, default: false },
    { attr: 'performance_insights_enabled', kind: 'bool', label: { pt: 'Performance Insights', en: 'Performance Insights' }, advanced: true },
    { attr: 'promotion_tier', kind: 'number', label: { pt: 'Prioridade no failover (0 = primeiro)', en: 'Failover priority (0 = first)' }, min: 0, max: 15, integer: true, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => String(v.instance_class ?? '—'),
  validate: (v) => (v.publicly_accessible === true ? [{ severity: 'warning', path: 'publicly_accessible', msg: { pt: 'Instância com endereço público.', en: 'Instance with a public address.' } }] : []),
}

export const dynamoTable: ResourceDef = {
  type: 'aws_dynamodb_table',
  label: { pt: 'Tabela DynamoDB', en: 'DynamoDB table' },
  short: 'DynamoDB',
  description: { pt: 'NoSQL serverless com chave de partição (e ordenação), índices secundários, TTL e recuperação para um ponto no tempo.', en: 'Serverless NoSQL with partition (and sort) key, secondary indexes, TTL and point-in-time recovery.' },
  icon: 'table', color: '#3b48cc', lane: 'aws-db', group, prefix: 'table', docs: 'dynamodb_table',
  autoName: (b) => b.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 255), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[A-Za-z0-9_.-]{3,255}$', msg: { pt: '3–255 caracteres: letras, números, _ . -.', en: '3–255 characters: letters, digits, _ . -.' } } },
    { attr: 'billing_mode', kind: 'enum', label: { pt: 'Cobrança', en: 'Billing' }, options: ['PAY_PER_REQUEST', 'PROVISIONED'], default: 'PAY_PER_REQUEST' },
    { attr: 'hash_key', kind: 'string', label: { pt: 'Chave de partição', en: 'Partition key' }, required: true, default: 'pk' },
    { attr: 'range_key', kind: 'string', label: { pt: 'Chave de ordenação', en: 'Sort key' }, default: 'sk' },
    { attr: 'attribute', kind: 'block', label: { pt: 'Atributo de chave', en: 'Key attribute' }, help: { pt: 'Declare só atributos usados em chaves (tabela e índices).', en: 'Declare only attributes used in keys (table and indexes).' }, min: 1, fields: [
      { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
      { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['S', 'N', 'B'], default: 'S', required: true },
    ] },
    { attr: 'global_secondary_index', kind: 'block', label: { pt: 'Índice global (GSI)', en: 'Global index (GSI)' }, max: 20, fields: [
      { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
      { attr: 'projection_type', kind: 'enum', label: { pt: 'Projeção', en: 'Projection' }, options: ['ALL', 'KEYS_ONLY', 'INCLUDE'], default: 'ALL', required: true },
      { attr: 'key_schema', kind: 'block', label: { pt: 'Chave', en: 'Key' }, min: 1, max: 2, fields: [
        { attr: 'attribute_name', kind: 'string', label: { pt: 'Atributo', en: 'Attribute' }, required: true },
        { attr: 'key_type', kind: 'enum', label: { pt: 'Papel', en: 'Role' }, options: ['HASH', 'RANGE'], default: 'HASH', required: true },
      ] },
      { attr: 'non_key_attributes', kind: 'list', label: { pt: 'Atributos extras (INCLUDE)', en: 'Extra attributes (INCLUDE)' } },
    ] },
    { attr: 'point_in_time_recovery', kind: 'block', label: { pt: 'Recuperação para um ponto no tempo', en: 'Point-in-time recovery' }, max: 1, fields: [{ attr: 'enabled', kind: 'bool', label: { pt: 'Ativada', en: 'Enabled' }, required: true, default: true }] },
    { attr: 'server_side_encryption', kind: 'block', label: { pt: 'Chave KMS própria', en: 'Customer KMS key' }, max: 1, advanced: true, fields: [
      { attr: 'enabled', kind: 'bool', label: { pt: 'Ativada', en: 'Enabled' }, required: true, default: true },
      { attr: 'kms_key_arn', kind: 'string', label: { pt: 'Chave KMS', en: 'KMS key' } },
    ] },
    { attr: 'ttl', kind: 'block', label: { pt: 'Expiração (TTL)', en: 'Expiry (TTL)' }, max: 1, fields: [
      { attr: 'attribute_name', kind: 'string', label: { pt: 'Atributo (epoch em segundos)', en: 'Attribute (epoch seconds)' }, default: 'expires_at' },
      { attr: 'enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, default: true },
    ] },
    { attr: 'read_capacity', kind: 'number', label: { pt: 'Leitura (PROVISIONED)', en: 'Read (PROVISIONED)' }, min: 1, integer: true, advanced: true },
    { attr: 'write_capacity', kind: 'number', label: { pt: 'Escrita (PROVISIONED)', en: 'Write (PROVISIONED)' }, min: 1, integer: true, advanced: true },
    { attr: 'stream_enabled', kind: 'bool', label: { pt: 'Streams', en: 'Streams' }, advanced: true },
    { attr: 'stream_view_type', kind: 'enum', label: { pt: 'Conteúdo do stream', en: 'Stream content' }, options: ['NEW_AND_OLD_IMAGES', 'NEW_IMAGE', 'OLD_IMAGE', 'KEYS_ONLY'], advanced: true },
    { attr: 'deletion_protection_enabled', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, default: true },
    { attr: 'table_class', kind: 'enum', label: { pt: 'Classe', en: 'Class' }, options: ['STANDARD', 'STANDARD_INFREQUENT_ACCESS'], advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN da tabela', en: 'Table ARN' } }],
  summary: (v) => `${String(v.hash_key ?? '?')}${v.range_key ? ` / ${String(v.range_key)}` : ''} · ${v.billing_mode === 'PROVISIONED' ? 'provisioned' : 'on-demand'}`,
  validate: (v) => {
    const out: Out = []
    const attrs = ((v.attribute as BlockItem[] | undefined) ?? []).map((a) => String(a.name ?? ''))
    const gsis = (v.global_secondary_index as BlockItem[] | undefined) ?? []
    const keys = new Set([v.hash_key, v.range_key, ...gsis.flatMap((g) => ((g.key_schema as BlockItem[] | undefined) ?? []).map((k) => k.attribute_name))].filter((x): x is string => typeof x === 'string' && !!x))
    for (const k of keys) if (!attrs.includes(k)) out.push({ severity: 'error', path: 'attribute', msg: { pt: `Declare o atributo de chave "${k}".`, en: `Declare the key attribute "${k}".` } })
    for (const a of attrs) if (a && !keys.has(a)) out.push({ severity: 'error', path: 'attribute', msg: { pt: `"${a}" não é usado em nenhuma chave; o DynamoDB rejeita atributos declarados à toa.`, en: `"${a}" is not used by any key; DynamoDB rejects unused declared attributes.` } })
    if (new Set(attrs).size !== attrs.length) out.push({ severity: 'error', path: 'attribute', msg: { pt: 'Atributo repetido.', en: 'Duplicate attribute.' } })
    gsis.forEach((g, i) => {
      const ks = (g.key_schema as BlockItem[] | undefined) ?? []
      if (ks.filter((k) => k.key_type === 'HASH').length !== 1) out.push({ severity: 'error', path: `global_secondary_index.${i}.key_schema`, msg: { pt: 'Cada índice tem exatamente uma chave HASH.', en: 'Each index has exactly one HASH key.' } })
      if (g.projection_type === 'INCLUDE' && !((g.non_key_attributes as string[] | undefined) ?? []).length) out.push({ severity: 'error', path: `global_secondary_index.${i}.non_key_attributes`, msg: { pt: 'Projeção INCLUDE precisa dos atributos extras.', en: 'INCLUDE projection needs the extra attributes.' } })
    })
    const prov = v.billing_mode === 'PROVISIONED'
    if (prov && (!v.read_capacity || !v.write_capacity)) out.push({ severity: 'error', path: 'read_capacity', msg: { pt: 'PROVISIONED exige capacidade de leitura e escrita.', en: 'PROVISIONED requires read and write capacity.' } })
    if (!prov && (v.read_capacity || v.write_capacity)) out.push({ severity: 'error', path: 'read_capacity', msg: { pt: 'Sob demanda não usa capacidade provisionada.', en: 'On-demand takes no provisioned capacity.' } })
    if (v.stream_enabled === true && !v.stream_view_type) out.push({ severity: 'error', path: 'stream_view_type', msg: { pt: 'Escolha o conteúdo do stream.', en: 'Choose the stream content.' } })
    if (first(v.point_in_time_recovery)?.enabled !== true) out.push({ severity: 'warning', path: 'point_in_time_recovery', msg: { pt: 'Sem PITR não dá para desfazer gravações erradas.', en: 'Without PITR wrong writes cannot be undone.' } })
    return out
  },
}

export const cacheSubnetGroup: ResourceDef = {
  type: 'aws_elasticache_subnet_group',
  label: { pt: 'Grupo de sub-redes do ElastiCache', en: 'ElastiCache subnet group' },
  short: 'Cache subnet group',
  description: { pt: 'Sub-redes privadas onde ficam os nós do Valkey/Redis.', en: 'Private subnets where Valkey/Redis nodes live.' },
  icon: 'subnet', color: '#c925d1', lane: 'aws-db-net', group, prefix: 'cache_subnets', docs: 'elasticache_subnet_group',
  autoName: (b) => dbId(b, 255), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z0-9-]{1,255}$', msg: { pt: 'Minúsculas, números e hífens.', en: 'Lowercase letters, digits and hyphens.' } } },
    subnetsField('subnet_ids', true),
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${isRefList(v.subnet_ids) ? v.subnet_ids.length : 0} subnet(s)`,
  validate: subnetGroupIssues,
}

export const cacheReplicationGroup: ResourceDef = {
  type: 'aws_elasticache_replication_group',
  label: { pt: 'Cache Valkey/Redis (ElastiCache)', en: 'Valkey/Redis cache (ElastiCache)' },
  short: 'ElastiCache',
  description: { pt: 'Cache em memória com réplica, failover automático e criptografia em trânsito e em repouso.', en: 'In-memory cache with a replica, automatic failover and encryption in transit and at rest.' },
  icon: 'cache', color: '#c925d1', lane: 'aws-db', group, prefix: 'cache', docs: 'elasticache_replication_group',
  autoName: (b) => dbId(b, 40), uniqueKey: (v) => String(v.replication_group_id ?? ''),
  nameAttrs: ['replication_group_id'],
  fields: [
    { attr: 'replication_group_id', kind: 'string', label: { pt: 'ID', en: 'ID' }, required: true, pattern: { re: '^[a-z]([a-z0-9]|-(?!-)){0,39}$', msg: { pt: 'Até 40 caracteres: minúsculas, números e hífens.', en: 'Up to 40 characters: lowercase letters, digits and hyphens.' } } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, required: true, default: 'Managed by Terraform' },
    { attr: 'engine', kind: 'enum', label: { pt: 'Motor', en: 'Engine' }, help: { pt: 'Valkey é compatível com Redis e mais barato.', en: 'Valkey is Redis-compatible and cheaper.' }, options: ['valkey', 'redis'], default: 'valkey' },
    { attr: 'engine_version', kind: 'string', label: { pt: 'Versão', en: 'Version' }, placeholder: '8.1' },
    { attr: 'node_type', kind: 'string', label: { pt: 'Tipo de nó', en: 'Node type' }, default: 'cache.t4g.small', suggestions: ['cache.t4g.micro', 'cache.t4g.small', 'cache.m7g.large', 'cache.r7g.large'] },
    { attr: 'num_cache_clusters', kind: 'number', label: { pt: 'Nós (primário + réplicas)', en: 'Nodes (primary + replicas)' }, default: 2, min: 1, max: 6, integer: true },
    { attr: 'automatic_failover_enabled', kind: 'bool', label: { pt: 'Failover automático', en: 'Automatic failover' }, default: true },
    { attr: 'multi_az_enabled', kind: 'bool', label: { pt: 'Multi-AZ', en: 'Multi-AZ' }, default: true },
    subnetGroupRef('subnet_group_name', ['aws_elasticache_subnet_group']),
    sgs('security_group_ids'),
    { attr: 'at_rest_encryption_enabled', kind: 'enum', label: { pt: 'Criptografia em repouso', en: 'Encryption at rest' }, options: ['true', 'false'], default: 'true' },
    { attr: 'transit_encryption_enabled', kind: 'bool', label: { pt: 'TLS', en: 'TLS' }, default: true },
    { attr: 'port', kind: 'number', label: { pt: 'Porta', en: 'Port' }, min: 1, max: 65535, integer: true, advanced: true },
    { attr: 'maintenance_window', kind: 'string', label: { pt: 'Janela de manutenção', en: 'Maintenance window' }, placeholder: 'sun:05:00-sun:06:00', advanced: true },
    { attr: 'apply_immediately', kind: 'bool', label: { pt: 'Aplicar já (sem esperar a janela)', en: 'Apply now (no window)' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'endpoint', expr: 'primary_endpoint_address', description: { pt: 'Endpoint primário', en: 'Primary endpoint' } }],
  summary: (v) => `${String(v.engine ?? 'valkey')} · ${String(v.num_cache_clusters ?? 1)}× ${String(v.node_type ?? '')}`,
  validate: (v) => {
    const out: Out = []
    const n = Number(v.num_cache_clusters ?? 1)
    if ((v.automatic_failover_enabled === true || v.multi_az_enabled === true) && n < 2) out.push({ severity: 'error', path: 'num_cache_clusters', msg: { pt: 'Failover e Multi-AZ precisam de pelo menos 2 nós.', en: 'Failover and Multi-AZ need at least 2 nodes.' } })
    if (v.multi_az_enabled === true && v.automatic_failover_enabled !== true) out.push({ severity: 'error', path: 'automatic_failover_enabled', msg: { pt: 'Multi-AZ exige failover automático.', en: 'Multi-AZ requires automatic failover.' } })
    if (v.transit_encryption_enabled !== true) out.push({ severity: 'warning', path: 'transit_encryption_enabled', msg: { pt: 'Sem TLS o tráfego do cache vai em texto puro.', en: 'Without TLS cache traffic travels in plain text.' } })
    if (n === 1) out.push({ severity: 'warning', path: 'num_cache_clusters', msg: { pt: 'Um nó só: uma falha apaga o cache.', en: 'A single node: one failure wipes the cache.' } })
    return out
  },
}
