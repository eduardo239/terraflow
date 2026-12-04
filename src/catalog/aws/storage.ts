import { isRef, type BlockItem, type ResourceDef, type ResourceLike, type StringField, type Values } from '../types'
import { find, type Out, policyIssues, refTo, tagsField } from './common'

const storage = 'aws-storage'
const security = 'aws-security'

const first = (v: Values[string]) => (v as BlockItem[] | undefined)?.[0]
const json = (attr: string, label: StringField['label'], o: Partial<StringField> = {}): StringField => ({ attr, kind: 'string', label, multiline: true, ...o })
const slug = (b: string, max: number) => b.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+/, '').slice(0, max).replace(/-+$/, '')

export const BUCKET_NAME = { re: '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$', msg: { pt: '3–63 caracteres: minúsculas, números, . e -, começando e terminando com letra ou número.', en: '3–63 characters: lowercase letters, digits, . and -, starting and ending with a letter or digit.' } }

/** Resources of `type` whose `bucket` points to this bucket. */
const bucketChildren = (ctx: { self: ResourceLike; resources: ResourceLike[] }, type: string) =>
  ctx.resources.filter((r) => r.type === type && isRef(r.values.bucket) && r.values.bucket.$ref === ctx.self.id)

const bucketRef = (): StringField => refTo('bucket', { pt: 'Bucket', en: 'Bucket' }, ['aws_s3_bucket'], 'id', { required: true, pattern: BUCKET_NAME })
/** One configuration of each kind per bucket. */
const perBucket = (v: Values) => JSON.stringify(v.bucket ?? '')
const kmsArn = (attr: string, label: StringField['label'] = { pt: 'Chave KMS', en: 'KMS key' }, o: Partial<StringField> = {}): StringField =>
  refTo(attr, label, ['aws_kms_key'], 'arn', { autoLink: false, placeholder: 'arn:aws:kms:us-east-1:123456789012:key/…', ...o })

/** Statements of a JSON policy that allow anyone (Principal "*"). */
function publicStatements(policy: unknown): Record<string, unknown>[] {
  if (typeof policy !== 'string') return []
  try {
    const s = (JSON.parse(policy) as { Statement?: unknown }).Statement
    const list = (Array.isArray(s) ? s : s ? [s] : []) as Record<string, unknown>[]
    return list.filter((x) => {
      const p = x?.Principal as Record<string, unknown> | string | undefined
      const aws = typeof p === 'object' && p ? ([] as unknown[]).concat(p.AWS ?? []) : []
      return x.Effect === 'Allow' && (p === '*' || aws.includes('*'))
    })
  } catch { return [] }
}

// ------------------------------------------------------------------ S3

export const s3Bucket: ResourceDef = {
  type: 'aws_s3_bucket',
  label: { pt: 'Bucket S3', en: 'S3 bucket' },
  short: 'S3',
  description: { pt: 'Armazenamento de objetos. Versionamento, criptografia, bloqueio de acesso público, ciclo de vida e política são recursos à parte.', en: 'Object storage. Versioning, encryption, public access block, lifecycle and policy are separate resources.' },
  icon: 'bucket', color: '#3f8624', lane: 'aws-s3', group: storage, prefix: 'bucket', docs: 's3_bucket',
  autoName: (b) => slug(b, 63), nameAttrs: ['bucket'], uniqueKey: (v) => String(v.bucket ?? ''),
  fields: [
    { attr: 'bucket', kind: 'string', label: { pt: 'Nome', en: 'Name' }, help: { pt: 'Único em toda a AWS (todas as contas).', en: 'Unique across all of AWS (every account).' }, required: true, pattern: BUCKET_NAME },
    { attr: 'force_destroy', kind: 'bool', label: { pt: 'Apagar mesmo com objetos', en: 'Delete even with objects' }, help: { pt: 'O destroy apaga todos os objetos sem pedir confirmação.', en: 'Destroy deletes every object without asking.' }, default: false },
    { attr: 'object_lock_enabled', kind: 'bool', label: { pt: 'Object Lock (WORM)', en: 'Object Lock (WORM)' }, help: { pt: 'Só na criação; exige versionamento.', en: 'Only at creation; requires versioning.' }, advanced: true },
    tagsField,
  ],
  outputs: [
    { name: 'name', expr: 'id', description: { pt: 'Nome do bucket', en: 'Bucket name' } },
    { name: 'arn', expr: 'arn', description: { pt: 'ARN do bucket', en: 'Bucket ARN' } },
  ],
  summary: (v) => (v.force_destroy === true ? 'force destroy' : 'bucket'),
  validate: (v, ctx) => {
    const out: Out = []
    const name = typeof v.bucket === 'string' ? v.bucket : ''
    if (name.includes('..') || /^\d+\.\d+\.\d+\.\d+$/.test(name) || /^xn--|^sthree-|-s3alias$|--ol-s3$/.test(name)) out.push({ severity: 'error', path: 'bucket', msg: { pt: 'Nome reservado ou inválido (sem "..", formato de IP, xn--, sthree-, -s3alias).', en: 'Reserved or invalid name (no "..", IP format, xn--, sthree-, -s3alias).' } })
    if (v.force_destroy === true) out.push({ severity: 'warning', path: 'force_destroy', msg: { pt: 'Um destroy apaga todos os objetos do bucket.', en: 'A destroy deletes every object in the bucket.' } })
    if (!bucketChildren(ctx, 'aws_s3_bucket_public_access_block').length) out.push({ severity: 'warning', path: 'bucket', msg: { pt: 'Sem bloqueio de acesso público (aws_s3_bucket_public_access_block) uma política ou ACL pode expor o bucket.', en: 'Without a public access block (aws_s3_bucket_public_access_block) a policy or ACL can expose the bucket.' } })
    const ver = bucketChildren(ctx, 'aws_s3_bucket_versioning')[0]
    if (v.object_lock_enabled === true && first(ver?.values.versioning_configuration)?.status !== 'Enabled') out.push({ severity: 'error', path: 'object_lock_enabled', msg: { pt: 'Object Lock exige versionamento ativado (aws_s3_bucket_versioning).', en: 'Object Lock requires versioning enabled (aws_s3_bucket_versioning).' } })
    return out
  },
}

export const s3Versioning: ResourceDef = {
  type: 'aws_s3_bucket_versioning',
  label: { pt: 'Versionamento do bucket', en: 'Bucket versioning' },
  short: 'Versioning',
  description: { pt: 'Guarda versões anteriores dos objetos: protege contra exclusões e sobrescritas acidentais.', en: 'Keeps previous object versions: protects against accidental deletes and overwrites.' },
  icon: 'disk', color: '#5a9c3a', lane: 'aws-s3-config', group: storage, prefix: 'versioning', docs: 's3_bucket_versioning',
  autoName: () => null, uniqueKey: perBucket,
  fields: [
    bucketRef(),
    { attr: 'versioning_configuration', kind: 'block', label: { pt: 'Configuração', en: 'Configuration' }, min: 1, max: 1, fields: [
      { attr: 'status', kind: 'enum', label: { pt: 'Estado', en: 'Status' }, help: { pt: 'Depois de ativado, só dá para suspender, não desativar.', en: 'Once enabled it can only be suspended, not disabled.' }, options: ['Enabled', 'Suspended'], default: 'Enabled', required: true },
    ] },
  ],
  outputs: [],
  summary: (v) => String(first(v.versioning_configuration)?.status ?? '—'),
  validate: (v) => (first(v.versioning_configuration)?.status === 'Suspended' ? [{ severity: 'warning', path: 'versioning_configuration.0.status', msg: { pt: 'Versionamento suspenso: novas gravações não guardam versão anterior.', en: 'Versioning suspended: new writes keep no previous version.' } }] : []),
}

export const s3Encryption: ResourceDef = {
  type: 'aws_s3_bucket_server_side_encryption_configuration',
  label: { pt: 'Criptografia do bucket', en: 'Bucket encryption' },
  short: 'Encryption',
  description: { pt: 'Criptografia padrão dos objetos: SSE-S3 (AES256) ou com uma chave KMS própria.', en: 'Default object encryption: SSE-S3 (AES256) or with your own KMS key.' },
  icon: 'vpn', color: '#5a9c3a', lane: 'aws-s3-config', group: storage, prefix: 'encryption', docs: 's3_bucket_server_side_encryption_configuration',
  autoName: () => null, uniqueKey: perBucket,
  fields: [
    bucketRef(),
    { attr: 'rule', kind: 'block', label: { pt: 'Regra', en: 'Rule' }, min: 1, max: 1, fields: [
      { attr: 'apply_server_side_encryption_by_default', kind: 'block', label: { pt: 'Padrão', en: 'Default' }, min: 1, max: 1, fields: [
        { attr: 'sse_algorithm', kind: 'enum', label: { pt: 'Algoritmo', en: 'Algorithm' }, options: ['aws:kms', 'AES256', 'aws:kms:dsse'], default: 'aws:kms', required: true },
        kmsArn('kms_master_key_id', { pt: 'Chave KMS (vazio = chave aws/s3)', en: 'KMS key (empty = aws/s3 key)' }),
      ] },
      { attr: 'bucket_key_enabled', kind: 'bool', label: { pt: 'Bucket Key (menos chamadas ao KMS)', en: 'Bucket Key (fewer KMS calls)' }, default: true },
    ] },
  ],
  outputs: [],
  summary: (v) => String(first(first(v.rule)?.apply_server_side_encryption_by_default)?.sse_algorithm ?? '—'),
  validate: (v) => {
    const d = first(first(v.rule)?.apply_server_side_encryption_by_default)
    return d?.sse_algorithm === 'AES256' && d.kms_master_key_id ? [{ severity: 'error', path: 'rule.0.apply_server_side_encryption_by_default.0.kms_master_key_id', msg: { pt: 'AES256 não usa chave KMS; escolha aws:kms.', en: 'AES256 takes no KMS key; choose aws:kms.' } }] : []
  },
}

const PAB = ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets'] as const

export const s3PublicAccessBlock: ResourceDef = {
  type: 'aws_s3_bucket_public_access_block',
  label: { pt: 'Bloqueio de acesso público', en: 'Public access block' },
  short: 'Public access block',
  description: { pt: 'Impede que ACLs ou políticas tornem o bucket público. Deixe tudo ligado, a menos que o bucket precise ser público.', en: 'Stops ACLs or policies from making the bucket public. Keep everything on unless the bucket must be public.' },
  icon: 'firewall', color: '#5a9c3a', lane: 'aws-s3-config', group: storage, prefix: 'public_access', docs: 's3_bucket_public_access_block',
  autoName: () => null, uniqueKey: perBucket,
  fields: [
    bucketRef(),
    { attr: 'block_public_acls', kind: 'bool', label: { pt: 'Bloquear ACLs públicas novas', en: 'Block new public ACLs' }, default: true },
    { attr: 'ignore_public_acls', kind: 'bool', label: { pt: 'Ignorar ACLs públicas', en: 'Ignore public ACLs' }, default: true },
    { attr: 'block_public_policy', kind: 'bool', label: { pt: 'Bloquear políticas públicas', en: 'Block public policies' }, default: true },
    { attr: 'restrict_public_buckets', kind: 'bool', label: { pt: 'Restringir buckets públicos', en: 'Restrict public buckets' }, default: true },
  ],
  outputs: [],
  summary: (v) => (PAB.every((k) => v[k] === true) ? 'all blocked' : `${PAB.filter((k) => v[k] === true).length}/4 blocked`),
  validate: (v) => (PAB.some((k) => v[k] !== true) ? [{ severity: 'warning', path: PAB.find((k) => v[k] !== true), msg: { pt: 'Nem tudo está bloqueado; o bucket pode ficar público.', en: 'Not everything is blocked; the bucket may become public.' } }] : []),
}

const STORAGE_CLASSES = ['STANDARD_IA', 'INTELLIGENT_TIERING', 'ONEZONE_IA', 'GLACIER_IR', 'GLACIER', 'DEEP_ARCHIVE']

export const s3Lifecycle: ResourceDef = {
  type: 'aws_s3_bucket_lifecycle_configuration',
  label: { pt: 'Ciclo de vida do bucket', en: 'Bucket lifecycle' },
  short: 'Lifecycle',
  description: { pt: 'Move objetos para classes mais baratas e apaga versões antigas e uploads incompletos.', en: 'Moves objects to cheaper classes and deletes old versions and incomplete uploads.' },
  icon: 'workflow', color: '#5a9c3a', lane: 'aws-s3-config', group: storage, prefix: 'lifecycle', docs: 's3_bucket_lifecycle_configuration',
  autoName: () => null, uniqueKey: perBucket,
  fields: [
    bucketRef(),
    { attr: 'rule', kind: 'block', label: { pt: 'Regra', en: 'Rule' }, min: 1, fields: [
      { attr: 'id', kind: 'string', label: { pt: 'Nome da regra', en: 'Rule name' }, required: true, default: 'default' },
      { attr: 'status', kind: 'enum', label: { pt: 'Estado', en: 'Status' }, options: ['Enabled', 'Disabled'], default: 'Enabled', required: true },
      { attr: 'filter', kind: 'block', label: { pt: 'Filtro (vazio = bucket inteiro)', en: 'Filter (empty = whole bucket)' }, min: 1, max: 1, fields: [
        { attr: 'prefix', kind: 'string', label: { pt: 'Prefixo', en: 'Prefix' }, placeholder: 'logs/' },
      ] },
      { attr: 'transition', kind: 'block', label: { pt: 'Transição de classe', en: 'Storage class transition' }, max: 6, fields: [
        { attr: 'days', kind: 'number', label: { pt: 'Após (dias)', en: 'After (days)' }, default: 30, min: 0, integer: true },
        { attr: 'storage_class', kind: 'enum', label: { pt: 'Classe', en: 'Class' }, options: STORAGE_CLASSES, default: 'STANDARD_IA', required: true },
      ] },
      { attr: 'expiration', kind: 'block', label: { pt: 'Expirar objetos', en: 'Expire objects' }, max: 1, fields: [
        { attr: 'days', kind: 'number', label: { pt: 'Após (dias)', en: 'After (days)' }, default: 365, min: 1, integer: true },
      ] },
      { attr: 'noncurrent_version_expiration', kind: 'block', label: { pt: 'Apagar versões antigas', en: 'Delete old versions' }, max: 1, fields: [
        { attr: 'noncurrent_days', kind: 'number', label: { pt: 'Após (dias)', en: 'After (days)' }, required: true, default: 90, min: 1, integer: true },
        { attr: 'newer_noncurrent_versions', kind: 'number', label: { pt: 'Manter as N mais recentes', en: 'Keep the N most recent' }, min: 1, max: 100, integer: true, advanced: true },
      ] },
      { attr: 'abort_incomplete_multipart_upload', kind: 'block', label: { pt: 'Abortar uploads incompletos', en: 'Abort incomplete uploads' }, max: 1, fields: [
        { attr: 'days_after_initiation', kind: 'number', label: { pt: 'Após (dias)', en: 'After (days)' }, default: 7, min: 1, integer: true },
      ] },
    ] },
  ],
  outputs: [],
  summary: (v) => `${(v.rule as BlockItem[] | undefined)?.length ?? 0} rule(s)`,
  validate: (v) => {
    const out: Out = []
    const rules = (v.rule as BlockItem[] | undefined) ?? []
    const ids = rules.map((r) => r.id)
    if (new Set(ids).size !== ids.length) out.push({ severity: 'error', path: 'rule', msg: { pt: 'Nomes de regra repetidos.', en: 'Duplicate rule names.' } })
    rules.forEach((r, i) => {
      const exp = first(r.expiration)
      for (const [j, t] of ((r.transition as BlockItem[] | undefined) ?? []).entries()) {
        if (exp && typeof exp.days === 'number' && typeof t.days === 'number' && t.days >= exp.days) out.push({ severity: 'error', path: `rule.${i}.transition.${j}.days`, msg: { pt: 'A transição precisa acontecer antes da expiração.', en: 'The transition must happen before expiration.' } })
        if (t.storage_class !== 'INTELLIGENT_TIERING' && t.storage_class !== 'GLACIER_IR' && t.storage_class !== 'GLACIER' && t.storage_class !== 'DEEP_ARCHIVE' && typeof t.days === 'number' && t.days < 30) out.push({ severity: 'error', path: `rule.${i}.transition.${j}.days`, msg: { pt: 'STANDARD_IA e ONEZONE_IA exigem pelo menos 30 dias.', en: 'STANDARD_IA and ONEZONE_IA require at least 30 days.' } })
      }
      if (!r.transition && !r.expiration && !r.noncurrent_version_expiration && !r.abort_incomplete_multipart_upload) out.push({ severity: 'error', path: `rule.${i}`, msg: { pt: 'A regra precisa de ao menos uma ação (transição, expiração…).', en: 'The rule needs at least one action (transition, expiration…).' } })
    })
    return out
  },
}

/** Read-only policy for a CloudFront distribution with Origin Access Control in front of the bucket it serves. */
function cloudfrontRead(dist: ResourceLike, resources: ResourceLike[]): string | null {
  const origin = ((dist.values.origin as BlockItem[] | undefined) ?? []).find((o) => isRef(o.domain_name) && resources.find((r) => r.id === (o.domain_name as { $ref: string }).$ref)?.type === 'aws_s3_bucket')
  if (!origin) return null
  const bucket = (origin.domain_name as { $ref: string }).$ref
  return JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'AllowCloudFrontRead', Effect: 'Allow', Principal: { Service: 'cloudfront.amazonaws.com' }, Action: 's3:GetObject', Resource: `{${bucket}.arn}/*`, Condition: { StringEquals: { 'AWS:SourceArn': `{${dist.id}.arn}` } } }] })
}

export const s3BucketPolicy: ResourceDef = {
  type: 'aws_s3_bucket_policy',
  label: { pt: 'Política do bucket', en: 'Bucket policy' },
  short: 'Bucket policy',
  description: { pt: 'Quem pode acessar o bucket. Aponte para uma distribuição CloudFront para gerar a leitura via Origin Access Control.', en: 'Who can access the bucket. Point it at a CloudFront distribution to build read access through Origin Access Control.' },
  icon: 'policy', color: '#5a9c3a', lane: 'aws-s3-config', group: storage, prefix: 'bucket_policy', docs: 's3_bucket_policy',
  autoName: () => null, uniqueKey: perBucket,
  fields: [
    bucketRef(),
    json('policy', { pt: 'Documento (JSON)', en: 'Document (JSON)' }, {
      help: { pt: 'JSON, ou uma distribuição CloudFront deste módulo: gera s3:GetObject só para ela.', en: 'JSON, or a CloudFront distribution of this module: builds s3:GetObject for it only.' },
      required: true,
      default: JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'DenyInsecureTransport', Effect: 'Deny', Principal: '*', Action: 's3:*', Resource: ['arn:aws:s3:::my-bucket', 'arn:aws:s3:::my-bucket/*'], Condition: { Bool: { 'aws:SecureTransport': 'false' } } }] }, null, 2),
      ref: { targets: ['aws_cloudfront_distribution'], output: 'arn', byType: { aws_cloudfront_distribution: { output: 'arn', build: cloudfrontRead } } },
    }),
  ],
  outputs: [],
  summary: (v) => (isRef(v.policy) ? 'CloudFront read' : (() => { try { const s = JSON.parse(String(v.policy)).Statement; return `${Array.isArray(s) ? s.length : 1} statement(s)` } catch { return '—' } })()),
  validate: (v, ctx) => {
    const out = policyIssues('policy', v.policy)
    const dist = find(ctx, v.policy)
    if (dist && !cloudfrontRead(dist, ctx.resources)) out.push({ severity: 'error', path: 'policy', msg: { pt: `A distribuição ${dist.name} não tem origem apontando para um bucket deste módulo.`, en: `Distribution ${dist.name} has no origin pointing to a bucket of this module.` } })
    if (dist && isRef(v.bucket)) {
      const origin = ((dist.values.origin as BlockItem[] | undefined) ?? []).find((o) => isRef(o.domain_name) && (o.domain_name as { $ref: string }).$ref === (v.bucket as { $ref: string }).$ref)
      if (!origin && cloudfrontRead(dist, ctx.resources)) out.push({ severity: 'error', path: 'bucket', msg: { pt: 'A distribuição serve outro bucket.', en: 'The distribution serves a different bucket.' } })
    }
    if (publicStatements(v.policy).length) {
      out.push({ severity: 'warning', path: 'policy', msg: { pt: 'Principal "*" com Allow torna o bucket público.', en: 'Principal "*" with Allow makes the bucket public.' } })
      const b = find(ctx, v.bucket)
      const pab = b && ctx.resources.find((r) => r.type === 'aws_s3_bucket_public_access_block' && isRef(r.values.bucket) && r.values.bucket.$ref === b.id)
      if (pab?.values.block_public_policy === true) out.push({ severity: 'error', path: 'policy', msg: { pt: 'O bloqueio de acesso público (block_public_policy) vai recusar esta política.', en: 'The public access block (block_public_policy) will reject this policy.' } })
    }
    return out
  },
}

// ------------------------------------------------------------------ KMS, Secrets Manager, Parameter Store

const KEY_SPECS = ['SYMMETRIC_DEFAULT', 'RSA_2048', 'RSA_3072', 'RSA_4096', 'ECC_NIST_P256', 'ECC_NIST_P384', 'ECC_SECG_P256K1', 'HMAC_256', 'HMAC_512']

export const kmsKey: ResourceDef = {
  type: 'aws_kms_key',
  label: { pt: 'Chave KMS', en: 'KMS key' },
  short: 'KMS key',
  description: { pt: 'Chave gerenciada pelo cliente para criptografar S3, RDS, EBS, segredos e filas, com rotação anual.', en: 'Customer managed key to encrypt S3, RDS, EBS, secrets and queues, with yearly rotation.' },
  icon: 'key', color: '#dd344c', lane: 'aws-kms', group: security, prefix: 'key', docs: 'kms_key',
  autoName: () => null, initValues: (b) => ({ description: b.replace(/_/g, '-') }),
  fields: [
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'enable_key_rotation', kind: 'bool', label: { pt: 'Rotação automática', en: 'Automatic rotation' }, default: true },
    { attr: 'deletion_window_in_days', kind: 'number', label: { pt: 'Espera antes de apagar (dias)', en: 'Wait before deletion (days)' }, help: { pt: 'Dados criptografados com uma chave apagada ficam ilegíveis para sempre.', en: 'Data encrypted with a deleted key is unreadable forever.' }, default: 30, min: 7, max: 30, integer: true },
    { attr: 'key_usage', kind: 'enum', label: { pt: 'Uso', en: 'Usage' }, options: ['ENCRYPT_DECRYPT', 'SIGN_VERIFY', 'GENERATE_VERIFY_MAC', 'KEY_AGREEMENT'], advanced: true },
    { attr: 'customer_master_key_spec', kind: 'enum', label: { pt: 'Tipo de chave', en: 'Key spec' }, options: KEY_SPECS, advanced: true },
    { attr: 'multi_region', kind: 'bool', label: { pt: 'Multirregião', en: 'Multi-Region' }, advanced: true },
    json('policy', { pt: 'Política da chave (JSON)', en: 'Key policy (JSON)' }, { help: { pt: 'Vazio = a conta inteira administra a chave pelo IAM.', en: 'Empty = the whole account manages the key through IAM.' }, advanced: true }),
    tagsField,
  ],
  outputs: [
    { name: 'arn', expr: 'arn', description: { pt: 'ARN da chave', en: 'Key ARN' } },
    { name: 'key_id', expr: 'key_id', description: { pt: 'ID da chave', en: 'Key ID' } },
  ],
  summary: (v) => `${String(v.customer_master_key_spec ?? 'symmetric')}${v.enable_key_rotation === true ? ' · rotation' : ''}`,
  validate: (v) => {
    const out: Out = typeof v.policy === 'string' && v.policy.trim() ? policyIssues('policy', v.policy) : []
    const symmetric = !v.customer_master_key_spec || v.customer_master_key_spec === 'SYMMETRIC_DEFAULT'
    if (symmetric && v.enable_key_rotation !== true) out.push({ severity: 'warning', path: 'enable_key_rotation', msg: { pt: 'Sem rotação a mesma chave é usada para sempre.', en: 'Without rotation the same key is used forever.' } })
    if (!symmetric && v.enable_key_rotation === true) out.push({ severity: 'error', path: 'enable_key_rotation', msg: { pt: 'Rotação automática só existe para chaves simétricas.', en: 'Automatic rotation only exists for symmetric keys.' } })
    const spec = String(v.customer_master_key_spec ?? 'SYMMETRIC_DEFAULT')
    const usage = v.key_usage
    if (usage === 'GENERATE_VERIFY_MAC' && !spec.startsWith('HMAC')) out.push({ severity: 'error', path: 'customer_master_key_spec', msg: { pt: 'GENERATE_VERIFY_MAC exige uma chave HMAC_*.', en: 'GENERATE_VERIFY_MAC requires an HMAC_* key.' } })
    if (spec.startsWith('HMAC') && usage !== 'GENERATE_VERIFY_MAC') out.push({ severity: 'error', path: 'key_usage', msg: { pt: 'Chaves HMAC usam GENERATE_VERIFY_MAC.', en: 'HMAC keys use GENERATE_VERIFY_MAC.' } })
    return out
  },
}

export const kmsAlias: ResourceDef = {
  type: 'aws_kms_alias',
  label: { pt: 'Alias da chave KMS', en: 'KMS key alias' },
  short: 'KMS alias',
  description: { pt: 'Nome amigável (alias/…) para uma chave; trocar a chave não muda quem usa o alias.', en: 'Friendly name (alias/…) for a key; swapping the key does not affect who uses the alias.' },
  icon: 'record', color: '#dd344c', lane: 'aws-kms', group: security, prefix: 'key_alias', docs: 'kms_alias',
  autoName: (b) => `alias/${b.replace(/[^A-Za-z0-9/_-]/g, '-')}`.slice(0, 256),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Alias', en: 'Alias' }, required: true, pattern: { re: '^alias/[A-Za-z0-9/_-]{1,250}$', msg: { pt: 'alias/ seguido de letras, números, / _ -.', en: 'alias/ followed by letters, digits, / _ -.' } } },
    refTo('target_key_id', { pt: 'Chave', en: 'Key' }, ['aws_kms_key'], 'key_id', { required: true }),
  ],
  outputs: [],
  summary: (v) => String(v.name ?? '—'),
  validate: (v) => (typeof v.name === 'string' && v.name.startsWith('alias/aws/') ? [{ severity: 'error', path: 'name', msg: { pt: 'alias/aws/ é reservado para chaves da AWS.', en: 'alias/aws/ is reserved for AWS managed keys.' } }] : []),
}

export const secret: ResourceDef = {
  type: 'aws_secretsmanager_secret',
  label: { pt: 'Segredo (Secrets Manager)', en: 'Secret (Secrets Manager)' },
  short: 'Secret',
  description: { pt: 'Guarda senhas, tokens e chaves de API, com rotação e acesso por IAM. O valor fica fora do Terraform (console, CLI ou rotação).', en: 'Stores passwords, tokens and API keys, with rotation and IAM access. The value stays out of Terraform (console, CLI or rotation).' },
  icon: 'vpn', color: '#dd344c', lane: 'aws-secret', group: security, prefix: 'secret', docs: 'secretsmanager_secret',
  autoName: (b) => b.replace(/_/g, '-').replace(/[^\w/+=.@-]/g, '-').slice(0, 512),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, placeholder: 'prod/app/api-key', pattern: { re: '^[\\w/+=.@-]{1,512}$', msg: { pt: 'Letras, números e / _ + = . @ -.', en: 'Letters, digits and / _ + = . @ -.' } } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    kmsArn('kms_key_id', { pt: 'Chave KMS (vazio = aws/secretsmanager)', en: 'KMS key (empty = aws/secretsmanager)' }),
    { attr: 'recovery_window_in_days', kind: 'number', label: { pt: 'Recuperável por (dias)', en: 'Recoverable for (days)' }, help: { pt: '0 apaga na hora; 7–30 permite restaurar.', en: '0 deletes at once; 7–30 allows restoring.' }, default: 30, min: 0, max: 30, integer: true },
    json('policy', { pt: 'Política do segredo (JSON)', en: 'Secret policy (JSON)' }, { advanced: true }),
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN do segredo', en: 'Secret ARN' } }],
  summary: (v) => (v.kms_key_id ? 'CMK' : 'aws/secretsmanager'),
  validate: (v) => {
    const out: Out = typeof v.policy === 'string' && v.policy.trim() ? policyIssues('policy', v.policy) : []
    const w = v.recovery_window_in_days
    if (typeof w === 'number' && w > 0 && w < 7) out.push({ severity: 'error', path: 'recovery_window_in_days', msg: { pt: 'Use 0 ou de 7 a 30 dias.', en: 'Use 0 or 7 to 30 days.' } })
    if (w === 0) out.push({ severity: 'warning', path: 'recovery_window_in_days', msg: { pt: 'Com 0 o segredo é apagado sem chance de recuperação.', en: 'With 0 the secret is deleted with no chance of recovery.' } })
    return out
  },
}

export const ssmParameter: ResourceDef = {
  type: 'aws_ssm_parameter',
  label: { pt: 'Parâmetro (Parameter Store)', en: 'Parameter (Parameter Store)' },
  short: 'Parameter',
  description: { pt: 'Configuração em /caminho/hierárquico, lida por apps, Lambda e ECS. SecureString é criptografado com KMS.', en: 'Configuration in a /hierarchical/path, read by apps, Lambda and ECS. SecureString is KMS-encrypted.' },
  icon: 'variable', color: '#e7157b', lane: 'aws-secret', group: security, prefix: 'param', docs: 'ssm_parameter',
  autoName: (b) => `/${b.replace(/_/g, '-').replace(/[^\w.\-/]/g, '-')}`.slice(0, 2048),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, placeholder: '/app/prod/log-level', pattern: { re: '^[\\w.\\-/]{1,2048}$', msg: { pt: 'Letras, números e _ . - /.', en: 'Letters, digits and _ . - /.' } } },
    { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['String', 'StringList', 'SecureString'], default: 'String', required: true },
    { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' }, multiline: true, vars: ['db_password'], help: { pt: 'Fica no state do Terraform; para segredos use uma variável sensível.', en: 'Stored in Terraform state; for secrets use a sensitive variable.' } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    refTo('key_id', { pt: 'Chave KMS (SecureString)', en: 'KMS key (SecureString)' }, ['aws_kms_key'], 'key_id', { autoLink: false, advanced: true }),
    { attr: 'tier', kind: 'enum', label: { pt: 'Nível', en: 'Tier' }, options: ['Standard', 'Advanced', 'Intelligent-Tiering'], advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN do parâmetro', en: 'Parameter ARN' } }],
  summary: (v) => String(v.type ?? 'String'),
  validate: (v) => {
    const out: Out = []
    const set = v.value !== undefined && v.value !== null && v.value !== ''
    if (!set) out.push({ severity: 'error', path: 'value', msg: { pt: 'Informe o valor.', en: 'Set the value.' } })
    if (v.type === 'SecureString' && typeof v.value === 'string' && v.value) out.push({ severity: 'warning', path: 'value', msg: { pt: 'Segredo escrito no código; use uma variável sensível (var.db_password).', en: 'Secret written in code; use a sensitive variable (var.db_password).' } })
    if (v.key_id && v.type !== 'SecureString') out.push({ severity: 'error', path: 'key_id', msg: { pt: 'Chave KMS só com SecureString.', en: 'KMS key only with SecureString.' } })
    if (typeof v.value === 'string' && v.value.length > 4096 && (v.tier ?? 'Standard') === 'Standard') out.push({ severity: 'error', path: 'value', msg: { pt: 'Standard aceita até 4 KB; use Advanced.', en: 'Standard holds up to 4 KB; use Advanced.' } })
    if (typeof v.name === 'string' && v.name.includes('/') && !v.name.startsWith('/')) out.push({ severity: 'error', path: 'name', msg: { pt: 'Nomes hierárquicos começam com /.', en: 'Hierarchical names start with /.' } })
    return out
  },
}

