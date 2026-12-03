import { isRef, type BlockItem, type Issue, type Pattern, type ResourceDef } from '../types'
import { descriptionField, labelsField, nameField, projectField, target } from './common'

const DURATION: Pattern = { re: '^\\d+(\\.\\d{1,9})?s$', msg: { pt: 'Duração em segundos com "s", ex.: 604800s (7 dias).', en: 'Duration in seconds with "s", e.g. 604800s (7 days).' } }
const seconds = (v: unknown) => (typeof v === 'string' && /^\d+(\.\d+)?s$/.test(v) ? Number(v.slice(0, -1)) : undefined)
const LOCATIONS = ['US', 'EU', 'ASIA', 'us-central1', 'us-east1', 'southamerica-east1', 'europe-west1', 'NAM4', 'EUR4']

// ------------------------------------------------------------------ Cloud Storage

export const bucket: ResourceDef = {
  type: 'google_storage_bucket',
  label: { pt: 'Bucket do Cloud Storage', en: 'Cloud Storage bucket' },
  short: 'Bucket',
  description: { pt: 'Bucket de objetos. O nome é único no mundo inteiro.', en: 'Object storage bucket. The name is globally unique.' },
  icon: 'bucket',
  color: '#1e88e5',
  lane: 'storage',
  group: 'data',
  prefix: 'bucket',
  docs: 'storage_bucket',
  fields: [
    {
      attr: 'name',
      kind: 'string',
      label: { pt: 'Nome', en: 'Name' },
      help: { pt: 'Único no mundo. Dica: inclua o ID do projeto.', en: 'Globally unique. Tip: include the project ID.' },
      required: true,
      pattern: { re: '^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$', msg: { pt: '3–63 caracteres: minúsculas, números, - e _, começando e terminando com letra ou número.', en: '3–63 characters: lowercase letters, digits, - and _, starting and ending with a letter or digit.' } },
    },
    { attr: 'location', kind: 'string', label: { pt: 'Local', en: 'Location' }, help: { pt: 'Região (us-central1), birregião (NAM4) ou multirregião (US, EU, ASIA).', en: 'Region (us-central1), dual-region (NAM4) or multi-region (US, EU, ASIA).' }, required: true, default: { $var: 'region' }, vars: ['region'], suggestions: LOCATIONS },
    { attr: 'storage_class', kind: 'enum', label: { pt: 'Classe padrão', en: 'Default storage class' }, options: ['STANDARD', 'NEARLINE', 'COLDLINE', 'ARCHIVE'], default: 'STANDARD' },
    { attr: 'uniform_bucket_level_access', kind: 'bool', label: { pt: 'Acesso uniforme (só IAM, sem ACLs)', en: 'Uniform bucket-level access (IAM only, no ACLs)' }, default: true },
    { attr: 'public_access_prevention', kind: 'enum', label: { pt: 'Bloquear acesso público', en: 'Public access prevention' }, help: { pt: 'enforced impede tornar objetos públicos.', en: 'enforced prevents making objects public.' }, options: ['enforced', 'inherited'], default: 'enforced' },
    { attr: 'versioning', kind: 'block', label: { pt: 'Versionamento', en: 'Versioning' }, max: 1, fields: [{ attr: 'enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, default: true, required: true }] },
    {
      attr: 'lifecycle_rule',
      kind: 'block',
      label: { pt: 'Regras de ciclo de vida', en: 'Lifecycle rules' },
      help: { pt: 'Ex.: apagar objetos com mais de 30 dias, ou mover para COLDLINE.', en: 'E.g. delete objects older than 30 days, or move them to COLDLINE.' },
      max: 100,
      fields: [
        {
          attr: 'action', kind: 'block', label: { pt: 'Ação', en: 'Action' }, min: 1, max: 1,
          fields: [
            { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['Delete', 'SetStorageClass', 'AbortIncompleteMultipartUpload'], default: 'Delete', required: true },
            { attr: 'storage_class', kind: 'enum', label: { pt: 'Nova classe', en: 'New class' }, options: ['NEARLINE', 'COLDLINE', 'ARCHIVE'], help: { pt: 'Só com SetStorageClass.', en: 'SetStorageClass only.' } },
          ],
        },
        {
          attr: 'condition', kind: 'block', label: { pt: 'Condição', en: 'Condition' }, min: 1, max: 1,
          fields: [
            { attr: 'age', kind: 'number', label: { pt: 'Idade (dias)', en: 'Age (days)' }, min: 1, integer: true, default: 30 },
            { attr: 'num_newer_versions', kind: 'number', label: { pt: 'Versões mais novas', en: 'Newer versions' }, help: { pt: 'Para buckets com versionamento.', en: 'For versioned buckets.' }, min: 1, integer: true },
            { attr: 'with_state', kind: 'enum', label: { pt: 'Estado', en: 'State' }, options: ['LIVE', 'ARCHIVED', 'ANY'] },
            { attr: 'matches_prefix', kind: 'list', label: { pt: 'Prefixos', en: 'Prefixes' }, advanced: true },
            { attr: 'matches_storage_class', kind: 'list', label: { pt: 'Classes atuais', en: 'Current classes' }, suggestions: ['STANDARD', 'NEARLINE', 'COLDLINE', 'ARCHIVE'], advanced: true },
          ],
        },
      ],
    },
    { attr: 'soft_delete_policy', kind: 'block', label: { pt: 'Exclusão reversível', en: 'Soft delete' }, max: 1, advanced: true, fields: [{ attr: 'retention_duration_seconds', kind: 'number', label: { pt: 'Retenção (s)', en: 'Retention (s)' }, help: { pt: '0 desliga; 604800 = 7 dias (padrão).', en: '0 turns it off; 604800 = 7 days (default).' }, min: 0, max: 7776000, integer: true, default: 604800 }] },
    { attr: 'retention_policy', kind: 'block', label: { pt: 'Retenção obrigatória', en: 'Retention policy' }, max: 1, advanced: true, fields: [{ attr: 'retention_period', kind: 'string', label: { pt: 'Período (s)', en: 'Period (s)' }, placeholder: '2592000', required: true, pattern: { re: '^\\d+$', msg: { pt: 'Segundos, ex.: 2592000 (30 dias).', en: 'Seconds, e.g. 2592000 (30 days).' } } }] },
    { attr: 'autoclass', kind: 'block', label: { pt: 'Autoclass', en: 'Autoclass' }, help: { pt: 'Move objetos de classe sozinho; não combina com classe padrão ≠ STANDARD.', en: 'Moves objects between classes automatically; requires STANDARD default class.' }, max: 1, advanced: true, fields: [{ attr: 'enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, default: true, required: true }] },
    { attr: 'logging', kind: 'block', label: { pt: 'Logs de acesso', en: 'Access logs' }, max: 1, advanced: true, fields: [{ attr: 'log_bucket', kind: 'string', label: { pt: 'Bucket de logs', en: 'Log bucket' }, required: true, ref: { targets: ['google_storage_bucket'], output: 'name' } }] },
    { attr: 'force_destroy', kind: 'bool', label: { pt: 'Apagar objetos ao destruir', en: 'Delete objects on destroy' }, help: { pt: 'Cuidado: terraform destroy apaga todo o conteúdo.', en: 'Careful: terraform destroy deletes all content.' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'url', expr: 'url', description: { pt: 'URL gs:// do bucket', en: 'Bucket gs:// URL' } }],
  summary: (v) => `${typeof v.location === 'string' ? v.location : 'var.region'} · ${v.storage_class ?? 'STANDARD'}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    if (typeof v.name === 'string' && (v.name.startsWith('goog') || v.name.includes('google'))) out.push({ severity: 'error', path: 'name', msg: { pt: 'O nome não pode começar com "goog" nem conter "google".', en: 'The name cannot start with "goog" or contain "google".' } })
    ;((v.lifecycle_rule as BlockItem[] | undefined) ?? []).forEach((r, i) => {
      const a = (r.action as BlockItem[] | undefined)?.[0]
      if (a?.type === 'SetStorageClass' && !a.storage_class) out.push({ severity: 'error', path: `lifecycle_rule.${i}.action.0.storage_class`, msg: { pt: 'SetStorageClass precisa da nova classe.', en: 'SetStorageClass needs the new class.' } })
      if (a?.type !== 'SetStorageClass' && a?.storage_class) out.push({ severity: 'error', path: `lifecycle_rule.${i}.action.0.storage_class`, msg: { pt: 'Nova classe só com SetStorageClass.', en: 'New class only with SetStorageClass.' } })
      const c = (r.condition as BlockItem[] | undefined)?.[0] ?? {}
      if (!Object.keys(c).some((k) => c[k] !== undefined && c[k] !== '')) out.push({ severity: 'error', path: `lifecycle_rule.${i}.condition`, msg: { pt: 'Defina ao menos uma condição.', en: 'Define at least one condition.' } })
      if (typeof c.num_newer_versions === 'number' && !(v.versioning as BlockItem[] | undefined)?.[0]?.enabled) out.push({ severity: 'warning', path: `lifecycle_rule.${i}.condition.0.num_newer_versions`, msg: { pt: 'Versões mais novas só existem com versionamento ligado.', en: 'Newer versions only exist with versioning on.' } })
    })
    if ((v.autoclass as BlockItem[] | undefined)?.[0]?.enabled && v.storage_class && v.storage_class !== 'STANDARD') out.push({ severity: 'error', path: 'storage_class', msg: { pt: 'Com Autoclass a classe padrão precisa ser STANDARD.', en: 'With Autoclass the default class must be STANDARD.' } })
    const log = target(ctx, (v.logging as BlockItem[] | undefined)?.[0]?.log_bucket)
    if (log?.id === ctx.self.id) out.push({ severity: 'error', path: 'logging.0.log_bucket', msg: { pt: 'Use outro bucket para os logs de acesso.', en: 'Use another bucket for access logs.' } })
    return out
  },
}

// ------------------------------------------------------------------ Pub/Sub

const PUBSUB_NAME: Pattern = { re: '^[a-zA-Z][a-zA-Z0-9._~+%-]{2,254}$', msg: { pt: '3–255 caracteres começando com letra: letras, números, - _ . ~ + %.', en: '3–255 characters starting with a letter: letters, digits, - _ . ~ + %.' } }
const pubsubName = (help: { pt: string; en: string }) => ({ ...nameField(help), pattern: PUBSUB_NAME })
const checkGoog = (v: Record<string, unknown>, out: Omit<Issue, 'resource'>[]) => {
  if (typeof v.name === 'string' && v.name.startsWith('goog')) out.push({ severity: 'error', path: 'name', msg: { pt: 'O nome não pode começar com "goog".', en: 'The name cannot start with "goog".' } })
}

export const topic: ResourceDef = {
  type: 'google_pubsub_topic',
  label: { pt: 'Tópico Pub/Sub', en: 'Pub/Sub topic' },
  short: 'Topic',
  description: { pt: 'Canal de mensagens assíncronas; publicadores enviam, assinaturas recebem.', en: 'Asynchronous messaging channel; publishers send, subscriptions receive.' },
  icon: 'topic',
  color: '#8e24aa',
  lane: 'topic',
  group: 'data',
  prefix: 'topic',
  docs: 'pubsub_topic',
  fields: [
    pubsubName({ pt: 'Nome do tópico.', en: 'Topic name.' }),
    { attr: 'message_retention_duration', kind: 'string', label: { pt: 'Reter mensagens por', en: 'Retain messages for' }, help: { pt: 'Permite reprocessar (seek). Entre 600s e 2678400s (31 dias).', en: 'Allows replay (seek). Between 600s and 2678400s (31 days).' }, placeholder: '86400s', pattern: DURATION },
    { attr: 'message_storage_policy', kind: 'block', label: { pt: 'Regiões permitidas', en: 'Allowed regions' }, help: { pt: 'Restringe onde as mensagens ficam armazenadas.', en: 'Restricts where messages are stored.' }, max: 1, advanced: true, fields: [{ attr: 'allowed_persistence_regions', kind: 'list', label: { pt: 'Regiões', en: 'Regions' }, required: true, suggestions: ['us-central1', 'southamerica-east1', 'europe-west1'] }] },
    { attr: 'kms_key_name', kind: 'string', label: { pt: 'Chave KMS (CMEK)', en: 'KMS key (CMEK)' }, advanced: true, placeholder: 'projects/p/locations/l/keyRings/r/cryptoKeys/k' },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do tópico', en: 'Topic ID' } }],
  summary: (v) => (typeof v.message_retention_duration === 'string' ? `retain ${v.message_retention_duration}` : 'topic'),
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    checkGoog(v, out)
    const s = seconds(v.message_retention_duration)
    if (s !== undefined && (s < 600 || s > 2678400)) out.push({ severity: 'error', path: 'message_retention_duration', msg: { pt: 'Entre 600s (10 min) e 2678400s (31 dias).', en: 'Between 600s (10 min) and 2678400s (31 days).' } })
    return out
  },
}

export const subscription: ResourceDef = {
  type: 'google_pubsub_subscription',
  label: { pt: 'Assinatura Pub/Sub', en: 'Pub/Sub subscription' },
  short: 'Subscription',
  description: { pt: 'Recebe as mensagens de um tópico, por pull ou push para um endpoint HTTPS.', en: 'Receives messages from a topic, by pull or push to an HTTPS endpoint.' },
  icon: 'subscription',
  color: '#ab47bc',
  lane: 'consumer',
  group: 'data',
  prefix: 'sub',
  docs: 'pubsub_subscription',
  fields: [
    pubsubName({ pt: 'Nome da assinatura.', en: 'Subscription name.' }),
    { attr: 'topic', kind: 'ref', label: { pt: 'Tópico', en: 'Topic' }, targets: ['google_pubsub_topic'], output: 'id', required: true },
    { attr: 'ack_deadline_seconds', kind: 'number', label: { pt: 'Prazo de confirmação (s)', en: 'Ack deadline (s)' }, min: 10, max: 600, integer: true, default: 20 },
    { attr: 'message_retention_duration', kind: 'string', label: { pt: 'Reter mensagens por', en: 'Retain messages for' }, help: { pt: 'Entre 600s e 604800s (7 dias, padrão).', en: 'Between 600s and 604800s (7 days, default).' }, placeholder: '604800s', pattern: DURATION },
    {
      attr: 'push_config',
      kind: 'block',
      label: { pt: 'Push', en: 'Push' },
      help: { pt: 'Desligado = pull (o consumidor busca as mensagens).', en: 'Off = pull (the consumer fetches messages).' },
      max: 1,
      fields: [
        { attr: 'push_endpoint', kind: 'string', label: { pt: 'Endpoint HTTPS', en: 'HTTPS endpoint' }, help: { pt: 'URL https:// ou um serviço do Cloud Run deste módulo.', en: 'An https:// URL or a Cloud Run service of this module.' }, required: true, placeholder: 'https://service-xyz.run.app/events', ref: { targets: ['google_cloud_run_v2_service'], output: 'uri' }, pattern: { re: '^https://\\S+$', msg: { pt: 'URL https://.', en: 'An https:// URL.' } } },
        {
          attr: 'oidc_token', kind: 'block', label: { pt: 'Autenticar com token OIDC', en: 'Authenticate with an OIDC token' }, help: { pt: 'Necessário para serviços do Cloud Run privados. A conta precisa de roles/run.invoker.', en: 'Required for private Cloud Run services. The account needs roles/run.invoker.' }, max: 1,
          fields: [
            { attr: 'service_account_email', kind: 'string', label: { pt: 'Conta de serviço', en: 'Service account' }, required: true, ref: { targets: ['google_service_account'], output: 'email' }, autoLink: true },
            { attr: 'audience', kind: 'string', label: { pt: 'Audiência', en: 'Audience' }, help: { pt: 'Vazio = a URL do endpoint.', en: 'Empty = the endpoint URL.' }, advanced: true },
          ],
        },
        { attr: 'attributes', kind: 'map', label: { pt: 'Atributos', en: 'Attributes' }, advanced: true },
      ],
    },
    {
      attr: 'dead_letter_policy',
      kind: 'block',
      label: { pt: 'Fila de mensagens mortas', en: 'Dead-letter topic' },
      help: { pt: 'Após N tentativas a mensagem vai para outro tópico. A conta do Pub/Sub precisa publicar nele.', en: 'After N attempts the message goes to another topic. The Pub/Sub service agent needs publish rights on it.' },
      max: 1,
      fields: [
        { attr: 'dead_letter_topic', kind: 'ref', label: { pt: 'Tópico', en: 'Topic' }, targets: ['google_pubsub_topic'], output: 'id' },
        { attr: 'max_delivery_attempts', kind: 'number', label: { pt: 'Tentativas', en: 'Max attempts' }, min: 5, max: 100, integer: true, default: 5 },
      ],
    },
    {
      attr: 'retry_policy',
      kind: 'block',
      label: { pt: 'Espera entre tentativas', en: 'Retry backoff' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'minimum_backoff', kind: 'string', label: { pt: 'Mínimo', en: 'Minimum' }, placeholder: '10s', pattern: DURATION },
        { attr: 'maximum_backoff', kind: 'string', label: { pt: 'Máximo', en: 'Maximum' }, placeholder: '600s', pattern: DURATION },
      ],
    },
    { attr: 'expiration_policy', kind: 'block', label: { pt: 'Expirar se inativa', en: 'Expire when inactive' }, help: { pt: 'Padrão: 31 dias sem atividade.', en: 'Default: 31 days without activity.' }, max: 1, advanced: true, fields: [{ attr: 'ttl', kind: 'string', label: { pt: 'Tempo', en: 'TTL' }, required: true, placeholder: '2678400s', pattern: DURATION }] },
    { attr: 'filter', kind: 'string', label: { pt: 'Filtro', en: 'Filter' }, placeholder: 'attributes.type = "order"', advanced: true },
    { attr: 'enable_message_ordering', kind: 'bool', label: { pt: 'Entrega ordenada', en: 'Message ordering' }, advanced: true },
    { attr: 'enable_exactly_once_delivery', kind: 'bool', label: { pt: 'Entrega exatamente uma vez', en: 'Exactly-once delivery' }, help: { pt: 'Só pull.', en: 'Pull only.' }, advanced: true },
    { attr: 'retain_acked_messages', kind: 'bool', label: { pt: 'Reter mensagens confirmadas', en: 'Retain acked messages' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da assinatura', en: 'Subscription ID' } }],
  summary: (v) => ((v.push_config as BlockItem[] | undefined)?.length ? 'push' : 'pull') + ((v.dead_letter_policy as BlockItem[] | undefined)?.length ? ' · DLQ' : ''),
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    checkGoog(v, out)
    const dl = (v.dead_letter_policy as BlockItem[] | undefined)?.[0]
    if (dl && isRef(dl.dead_letter_topic) && isRef(v.topic) && dl.dead_letter_topic.$ref === v.topic.$ref) out.push({ severity: 'error', path: 'dead_letter_policy.0.dead_letter_topic', msg: { pt: 'Use um tópico diferente do tópico assinado.', en: 'Use a topic other than the subscribed one.' } })
    if (dl && !isRef(dl.dead_letter_topic)) out.push({ severity: 'error', path: 'dead_letter_policy.0.dead_letter_topic', msg: { pt: 'Escolha o tópico de mensagens mortas.', en: 'Pick the dead-letter topic.' } })
    const push = (v.push_config as BlockItem[] | undefined)?.[0]
    const run = push ? target(ctx, push.push_endpoint) : undefined
    if (run && !(push!.oidc_token as BlockItem[] | undefined)?.length) {
      const open = ctx.resources.some((r) => r.type === 'google_cloud_run_v2_service_iam_member' && isRef(r.values.name) && r.values.name.$ref === run.id && r.values.member === 'allUsers') || run.values.invoker_iam_disabled === true
      if (!open) out.push({ severity: 'error', path: 'push_config.0.oidc_token', msg: { pt: `${run.name} exige autenticação; ative o token OIDC com uma conta que tenha roles/run.invoker.`, en: `${run.name} requires authentication; enable the OIDC token with an account that has roles/run.invoker.` } })
    }
    if (v.enable_exactly_once_delivery === true && (v.push_config as BlockItem[] | undefined)?.length) out.push({ severity: 'error', path: 'enable_exactly_once_delivery', msg: { pt: 'Entrega exatamente uma vez só funciona com pull.', en: 'Exactly-once delivery only works with pull.' } })
    const s = seconds(v.message_retention_duration)
    if (s !== undefined && (s < 600 || s > 604800)) out.push({ severity: 'error', path: 'message_retention_duration', msg: { pt: 'Entre 600s (10 min) e 604800s (7 dias).', en: 'Between 600s (10 min) and 604800s (7 days).' } })
    const rp = (v.retry_policy as BlockItem[] | undefined)?.[0]
    const min = seconds(rp?.minimum_backoff), max = seconds(rp?.maximum_backoff)
    if ((min !== undefined && min > 600) || (max !== undefined && max > 600)) out.push({ severity: 'error', path: 'retry_policy', msg: { pt: 'Espera de no máximo 600s.', en: 'Backoff of at most 600s.' } })
    if (min !== undefined && max !== undefined && min > max) out.push({ severity: 'error', path: 'retry_policy.0.maximum_backoff', msg: { pt: 'Máximo menor que o mínimo.', en: 'Maximum is lower than minimum.' } })
    const ttl = seconds((v.expiration_policy as BlockItem[] | undefined)?.[0]?.ttl)
    if (ttl !== undefined && ttl < 86400) out.push({ severity: 'error', path: 'expiration_policy.0.ttl', msg: { pt: 'Mínimo de 1 dia (86400s).', en: 'At least 1 day (86400s).' } })
    return out
  },
}

// ------------------------------------------------------------------ Eventarc

const EVENT_TYPES = ['google.cloud.pubsub.topic.v1.messagePublished', 'google.cloud.storage.object.v1.finalized', 'google.cloud.storage.object.v1.deleted', 'google.cloud.storage.object.v1.archived', 'google.cloud.storage.object.v1.metadataUpdated', 'google.cloud.audit.log.v1.written']

export const eventarcTrigger: ResourceDef = {
  type: 'google_eventarc_trigger',
  label: { pt: 'Gatilho Eventarc', en: 'Eventarc trigger' },
  short: 'Eventarc',
  description: { pt: 'Entrega eventos (Pub/Sub, Cloud Storage, Audit Logs) para Cloud Run, Workflows ou um endpoint HTTP.', en: 'Routes events (Pub/Sub, Cloud Storage, Audit Logs) to Cloud Run, Workflows or an HTTP endpoint.' },
  icon: 'event',
  color: '#c2185b',
  lane: 'consumer',
  group: 'data',
  prefix: 'trigger',
  docs: 'eventarc_trigger',
  fields: [
    nameField({ pt: 'Nome do gatilho.', en: 'Trigger name.' }),
    { attr: 'location', kind: 'string', label: { pt: 'Local', en: 'Location' }, help: { pt: 'Região do gatilho; eventos do Cloud Storage exigem a mesma região do bucket.', en: 'Trigger region; Cloud Storage events require the bucket region.' }, required: true, default: { $var: 'region' }, vars: ['region'], suggestions: ['us-central1', 'southamerica-east1', 'europe-west1', 'global'] },
    {
      attr: 'matching_criteria',
      kind: 'block',
      label: { pt: 'Filtros de evento', en: 'Event filters' },
      help: { pt: 'Sempre inclua attribute = type. Para Cloud Storage, inclua também bucket.', en: 'Always include attribute = type. For Cloud Storage, also include bucket.' },
      min: 1,
      fields: [
        { attr: 'attribute', kind: 'string', label: { pt: 'Atributo', en: 'Attribute' }, required: true, default: 'type', suggestions: ['type', 'bucket', 'serviceName', 'methodName', 'resourceName'] },
        { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' }, required: true, default: 'google.cloud.pubsub.topic.v1.messagePublished', suggestions: EVENT_TYPES, ref: { targets: ['google_storage_bucket'], output: 'name' } },
        { attr: 'operator', kind: 'enum', label: { pt: 'Operador', en: 'Operator' }, options: ['match-path-pattern'], advanced: true },
      ],
    },
    {
      attr: 'destination',
      kind: 'block',
      label: { pt: 'Destino', en: 'Destination' },
      min: 1,
      max: 1,
      fields: [
        {
          attr: 'cloud_run_service', kind: 'block', label: { pt: 'Serviço do Cloud Run', en: 'Cloud Run service' }, max: 1,
          fields: [
            { attr: 'service', kind: 'string', label: { pt: 'Serviço', en: 'Service' }, required: true, ref: { targets: ['google_cloud_run_v2_service'], output: 'name' }, autoLink: true, pattern: { re: '^[a-z]([-a-z0-9]{0,47}[a-z0-9])?$', msg: { pt: 'Nome do serviço do Cloud Run.', en: 'Cloud Run service name.' } } },
            { attr: 'region', kind: 'string', label: { pt: 'Região', en: 'Region' }, vars: ['region'], help: { pt: 'Vazio = região do gatilho.', en: 'Empty = trigger region.' } },
            { attr: 'path', kind: 'string', label: { pt: 'Caminho', en: 'Path' }, placeholder: '/events' },
          ],
        },
        { attr: 'workflow', kind: 'string', label: { pt: 'Workflow', en: 'Workflow' }, placeholder: 'projects/p/locations/l/workflows/w', advanced: true },
        { attr: 'http_endpoint', kind: 'block', label: { pt: 'Endpoint HTTP interno', en: 'Internal HTTP endpoint' }, max: 1, advanced: true, fields: [{ attr: 'uri', kind: 'string', label: { pt: 'URI', en: 'URI' }, required: true, placeholder: 'http://10.10.0.5/events' }] },
      ],
    },
    {
      attr: 'transport',
      kind: 'block',
      label: { pt: 'Tópico de origem (Pub/Sub)', en: 'Source topic (Pub/Sub)' },
      help: { pt: 'Para eventos messagePublished de um tópico existente.', en: 'For messagePublished events from an existing topic.' },
      max: 1,
      fields: [{ attr: 'pubsub', kind: 'block', label: { pt: 'Pub/Sub', en: 'Pub/Sub' }, min: 1, max: 1, fields: [{ attr: 'topic', kind: 'string', label: { pt: 'Tópico', en: 'Topic' }, ref: { targets: ['google_pubsub_topic'], output: 'id' }, autoLink: true, placeholder: 'projects/p/topics/t' }] }],
    },
    { attr: 'service_account', kind: 'string', label: { pt: 'Conta de serviço', en: 'Service account' }, help: { pt: 'Precisa de roles/eventarc.eventReceiver e permissão para invocar o destino.', en: 'Needs roles/eventarc.eventReceiver and permission to invoke the destination.' }, placeholder: 'trigger@project.iam.gserviceaccount.com' },
    { attr: 'event_data_content_type', kind: 'enum', label: { pt: 'Formato do evento', en: 'Event data format' }, options: ['application/json', 'application/protobuf'], advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do gatilho', en: 'Trigger ID' } }],
  summary: (v) => {
    const type = ((v.matching_criteria as BlockItem[] | undefined) ?? []).find((m) => m.attribute === 'type')?.value
    return typeof type === 'string' ? type.replace(/^google\.cloud\./, '').replace(/\.v1\./, ' ') : '—'
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const mc = (v.matching_criteria as BlockItem[] | undefined) ?? []
    const type = mc.find((m) => m.attribute === 'type')?.value
    if (!type) out.push({ severity: 'error', path: 'matching_criteria', msg: { pt: 'Inclua um filtro attribute = type.', en: 'Include an attribute = type filter.' } })
    const attrs = mc.map((m) => m.attribute)
    if (new Set(attrs).size !== attrs.length) out.push({ severity: 'error', path: 'matching_criteria', msg: { pt: 'Cada atributo só pode aparecer uma vez.', en: 'Each attribute can appear only once.' } })
    const pubsub = (v.transport as BlockItem[] | undefined)?.[0]
    if (type === 'google.cloud.pubsub.topic.v1.messagePublished' && !pubsub) out.push({ severity: 'warning', path: 'transport', msg: { pt: 'Sem tópico de origem o Eventarc cria um tópico novo; escolha um para receber mensagens de um tópico existente.', en: 'Without a source topic Eventarc creates a new one; pick one to receive messages from an existing topic.' } })
    if (typeof type === 'string' && type.startsWith('google.cloud.storage.')) {
      const b = mc.find((m) => m.attribute === 'bucket')
      if (!b) out.push({ severity: 'error', path: 'matching_criteria', msg: { pt: 'Eventos do Cloud Storage exigem o filtro attribute = bucket.', en: 'Cloud Storage events require an attribute = bucket filter.' } })
      const bk = b ? target(ctx, b.value) : undefined
      if (bk && typeof bk.values.location === 'string' && typeof v.location === 'string' && bk.values.location.toLowerCase() !== v.location.toLowerCase()) {
        out.push({ severity: 'error', path: 'location', msg: { pt: `O bucket ${bk.name} fica em ${bk.values.location}; o gatilho precisa estar no mesmo local.`, en: `Bucket ${bk.name} is in ${bk.values.location}; the trigger must be in the same location.` } })
      }
    }
    const d = (v.destination as BlockItem[] | undefined)?.[0]
    const dests = d ? ['cloud_run_service', 'workflow', 'http_endpoint'].filter((k) => (Array.isArray(d[k]) ? (d[k] as unknown[]).length : d[k])) : []
    if (dests.length !== 1) out.push({ severity: 'error', path: 'destination', msg: { pt: 'Escolha exatamente um destino.', en: 'Pick exactly one destination.' } })
    if (!v.service_account && !(typeof type === 'string' && type.startsWith('google.cloud.pubsub.'))) out.push({ severity: 'warning', path: 'service_account', msg: { pt: 'Sem conta de serviço é usada a conta padrão do Compute Engine; prefira uma dedicada.', en: 'Without a service account the Compute Engine default account is used; prefer a dedicated one.' } })
    return out
  },
}

// ------------------------------------------------------------------ Artifact Registry

export const artifactRepo: ResourceDef = {
  type: 'google_artifact_registry_repository',
  label: { pt: 'Repositório do Artifact Registry', en: 'Artifact Registry repository' },
  short: 'Registry',
  description: { pt: 'Repositório de imagens de contêiner e pacotes (Docker, npm, Maven, Python…).', en: 'Repository for container images and packages (Docker, npm, Maven, Python…).' },
  icon: 'registry',
  color: '#3f51b5',
  lane: 'storage',
  group: 'data',
  prefix: 'repo',
  docs: 'artifact_registry_repository',
  nameAttrs: ['repository_id'],
  fields: [
    { attr: 'repository_id', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$', msg: { pt: 'Minúsculas, números e hífens, começando com letra.', en: 'Lowercase letters, digits and hyphens, starting with a letter.' } } },
    { attr: 'format', kind: 'enum', label: { pt: 'Formato', en: 'Format' }, options: ['DOCKER', 'NPM', 'PYTHON', 'MAVEN', 'GO', 'APT', 'YUM', 'KFP', 'GENERIC'], default: 'DOCKER', required: true },
    { attr: 'location', kind: 'string', label: { pt: 'Local', en: 'Location' }, default: { $var: 'region' }, vars: ['region'], suggestions: ['us-central1', 'southamerica-east1', 'europe-west1', 'us', 'europe', 'asia'] },
    descriptionField,
    { attr: 'docker_config', kind: 'block', label: { pt: 'Docker', en: 'Docker' }, max: 1, fields: [{ attr: 'immutable_tags', kind: 'bool', label: { pt: 'Tags imutáveis', en: 'Immutable tags' }, default: true }] },
    {
      attr: 'cleanup_policies',
      kind: 'block',
      label: { pt: 'Políticas de limpeza', en: 'Cleanup policies' },
      help: { pt: 'Ex.: apagar imagens sem tag com mais de 30 dias, manter as 10 mais recentes.', en: 'E.g. delete untagged images older than 30 days, keep the 10 most recent.' },
      fields: [
        { attr: 'id', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, default: 'delete-untagged' },
        { attr: 'action', kind: 'enum', label: { pt: 'Ação', en: 'Action' }, options: ['DELETE', 'KEEP'], default: 'DELETE' },
        {
          attr: 'condition', kind: 'block', label: { pt: 'Condição', en: 'Condition' }, max: 1,
          fields: [
            { attr: 'tag_state', kind: 'enum', label: { pt: 'Estado da tag', en: 'Tag state' }, options: ['TAGGED', 'UNTAGGED', 'ANY'], default: 'UNTAGGED' },
            { attr: 'older_than', kind: 'string', label: { pt: 'Mais antigo que', en: 'Older than' }, placeholder: '2592000s', default: '2592000s', pattern: DURATION },
            { attr: 'tag_prefixes', kind: 'list', label: { pt: 'Prefixos de tag', en: 'Tag prefixes' } },
            { attr: 'package_name_prefixes', kind: 'list', label: { pt: 'Prefixos de pacote', en: 'Package prefixes' }, advanced: true },
          ],
        },
        {
          attr: 'most_recent_versions', kind: 'block', label: { pt: 'Manter as mais recentes', en: 'Keep most recent' }, max: 1,
          fields: [
            { attr: 'keep_count', kind: 'number', label: { pt: 'Quantidade', en: 'Count' }, min: 1, integer: true, default: 10 },
            { attr: 'package_name_prefixes', kind: 'list', label: { pt: 'Prefixos de pacote', en: 'Package prefixes' }, advanced: true },
          ],
        },
      ],
    },
    { attr: 'cleanup_policy_dry_run', kind: 'bool', label: { pt: 'Limpeza só simulada', en: 'Cleanup dry run' }, help: { pt: 'Registra o que seria apagado, sem apagar.', en: 'Logs what would be deleted, without deleting.' } },
    { attr: 'kms_key_name', kind: 'string', label: { pt: 'Chave KMS (CMEK)', en: 'KMS key (CMEK)' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'registry_uri', expr: 'registry_uri', description: { pt: 'Endereço do repositório (docker push/pull)', en: 'Repository address (docker push/pull)' } }],
  summary: (v) => `${v.format ?? '—'} · ${typeof v.location === 'string' ? v.location : 'var.region'}`,
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    if ((v.docker_config as BlockItem[] | undefined)?.length && v.format !== 'DOCKER') out.push({ severity: 'error', path: 'docker_config', msg: { pt: 'Configuração Docker só para formato DOCKER.', en: 'Docker settings only for DOCKER format.' } })
    const ids: string[] = []
    ;((v.cleanup_policies as BlockItem[] | undefined) ?? []).forEach((p, i) => {
      const cond = (p.condition as BlockItem[] | undefined)?.length
      const recent = (p.most_recent_versions as BlockItem[] | undefined)?.length
      if (!cond && !recent) out.push({ severity: 'error', path: `cleanup_policies.${i}.condition`, msg: { pt: 'Defina uma condição ou "manter as mais recentes".', en: 'Define a condition or "keep most recent".' } })
      if (cond && recent) out.push({ severity: 'error', path: `cleanup_policies.${i}.most_recent_versions`, msg: { pt: 'Use condição ou "manter as mais recentes", não os dois.', en: 'Use a condition or "keep most recent", not both.' } })
      if (recent && p.action !== 'KEEP') out.push({ severity: 'error', path: `cleanup_policies.${i}.action`, msg: { pt: '"Manter as mais recentes" exige a ação KEEP.', en: '"Keep most recent" requires the KEEP action.' } })
      if (typeof p.id === 'string') ids.push(p.id)
    })
    if (new Set(ids).size !== ids.length) out.push({ severity: 'error', path: 'cleanup_policies', msg: { pt: 'Nomes de política repetidos.', en: 'Duplicate policy names.' } })
    return out
  },
}
