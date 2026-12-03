import { isRef, isRefList, type BlockItem, type FieldDef, type Issue, type Pattern, type ResourceDef, type ResourceLike, type StringField, type ValidateCtx, type Values } from '../types'
import { labelsField, projectField, regionField, target } from './common'

/**
 * Gemini Platform (Vertex AI), Colab Enterprise and Workbench.
 *
 * Not covered because hashicorp/google has no resource for them: Gemini tuning jobs,
 * batch prediction jobs, model upload outside a training pipeline, and Model Monitoring
 * jobs. Training pipelines put models in the Model Registry; custom jobs run fine-tuning
 * code for open models; online evaluators and endpoint request logging cover monitoring.
 */

type Out = Omit<Issue, 'resource'>[]

const slug = (base: string, max: number) => base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, max).replace(/^-+|-+$/g, '')
const underscore = (base: string, max: number) => base.toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^[^a-z_]+/, '').slice(0, max).replace(/_+$/, '') || 'x'
/** Display names may repeat in Vertex AI; only an identical configuration counts as a duplicate. */
const sameConfig = (v: Values) => JSON.stringify(v)

const VERTEX_REGIONS = ['us-central1', 'us-east4', 'europe-west4', 'southamerica-east1', 'asia-southeast1']
const MACHINES = ['n1-standard-4', 'n1-standard-8', 'e2-standard-4', 'g2-standard-8', 'g2-standard-12', 'a2-highgpu-1g', 'a2-ultragpu-1g', 'a3-highgpu-8g', 'ct5lp-hightpu-4t']
const ACCELERATORS = ['NVIDIA_TESLA_T4', 'NVIDIA_L4', 'NVIDIA_TESLA_A100', 'NVIDIA_A100_80GB', 'NVIDIA_H100_80GB', 'NVIDIA_H200_141GB', 'NVIDIA_B200', 'TPU_V5_LITEPOD', 'TPU_V6E']
const DURATION: Pattern = { re: '^\\d+(\\.\\d+)?s$', msg: { pt: 'Duração em segundos, ex.: 3600s.', en: 'Duration in seconds, e.g. 3600s.' } }
const GCS: Pattern = { re: '^gs://[a-z0-9][a-z0-9._-]{1,220}(/\\S*)?$', msg: { pt: 'Caminho gs://bucket/pasta.', en: 'A gs://bucket/path.' } }
const DIGITS: Pattern = { re: '^\\d+$', msg: { pt: 'Número inteiro.', en: 'Whole number.' } }
const RESOURCE_ID: Pattern = { re: '^[a-z][a-z0-9-]{0,62}$', msg: { pt: 'Minúsculas, números e hífens, começando com letra (até 63).', en: 'Lowercase letters, digits and hyphens, starting with a letter (up to 63).' } }
const FEATURE_ID: Pattern = { re: '^[a-z_][a-z0-9_]{0,59}$', msg: { pt: 'Minúsculas, números e _, começando com letra ou _ (até 60).', en: 'Lowercase letters, digits and _, starting with a letter or _ (up to 60).' } }

const location = (attr = 'location', required = true): StringField => ({ ...regionField, attr, label: { pt: 'Região', en: 'Region' }, required, suggestions: VERTEX_REGIONS })
const vertexRegion = (required = false): StringField => location('region', required)
const displayName: StringField = { attr: 'display_name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' }, required: true, pattern: { re: '^.{1,128}$', msg: { pt: 'Até 128 caracteres.', en: 'Up to 128 characters.' } } }
const description: FieldDef = { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } }
const advProject: StringField = { ...projectField }

const gcsField = (attr: string, label: StringField['label'], o: Partial<StringField> = {}): StringField => ({
  attr, kind: 'string', label, placeholder: 'gs://my-bucket/output', pattern: GCS,
  help: { pt: 'Um bucket deste módulo (gs://nome) ou um caminho gs:// existente.', en: 'A bucket of this module (gs://name) or an existing gs:// path.' },
  ref: { targets: ['google_storage_bucket'], output: 'url' }, autoLink: true, ...o,
})
const saEmail = (attr = 'service_account', o: Partial<StringField> = {}): StringField => ({
  attr, kind: 'string', label: { pt: 'Conta de serviço', en: 'Service account' },
  help: { pt: 'Vazio = agente de serviço padrão do Vertex AI (amplo demais para produção).', en: 'Empty = the default Vertex AI service agent (too broad for production).' },
  ref: { targets: ['google_service_account'], output: 'email' }, autoLink: true,
  pattern: { re: '^\\S+@\\S+\\.iam\\.gserviceaccount\\.com$', msg: { pt: 'E-mail de conta de serviço.', en: 'Service account email.' } }, ...o,
})
const networkRef = (attr = 'network'): StringField => ({ attr, kind: 'string', label: { pt: 'Rede VPC', en: 'VPC network' }, placeholder: 'projects/my-project/global/networks/default', ref: { targets: ['google_compute_network'], output: 'id' } })
const subnetRef = (attr = 'subnetwork'): StringField => ({ attr, kind: 'string', label: { pt: 'Sub-rede', en: 'Subnet' }, placeholder: 'projects/my-project/regions/us-central1/subnetworks/default', ref: { targets: ['google_compute_subnetwork'], output: 'id' } })
const json = (attr: string, label: StringField['label'], o: Partial<StringField> = {}): StringField => ({ attr, kind: 'string', label, multiline: true, ...o })

const machineFields = (defaultType = 'n1-standard-4'): FieldDef[] => [
  { attr: 'machine_type', kind: 'string', label: { pt: 'Tipo de máquina', en: 'Machine type' }, default: defaultType, suggestions: MACHINES },
  { attr: 'accelerator_type', kind: 'string', label: { pt: 'Acelerador (GPU/TPU)', en: 'Accelerator (GPU/TPU)' }, suggestions: ACCELERATORS },
  { attr: 'accelerator_count', kind: 'number', label: { pt: 'Quantidade de aceleradores', en: 'Accelerator count' }, min: 0, max: 16, integer: true },
]
const machineSpec = (min?: number, defaultType?: string): FieldDef => ({ attr: 'machine_spec', kind: 'block', label: { pt: 'Máquina', en: 'Machine' }, min, max: 1, fields: machineFields(defaultType) })
const dedicatedResources = (attr = 'dedicated_resources', extra: FieldDef[] = []): FieldDef => ({
  attr, kind: 'block', label: { pt: 'Recursos dedicados', en: 'Dedicated resources' }, min: 1, max: 1,
  fields: [
    machineSpec(1, 'g2-standard-12'),
    { attr: 'min_replica_count', kind: 'number', label: { pt: 'Réplicas mínimas', en: 'Min replicas' }, required: true, default: 1, min: 1, max: 1000, integer: true },
    { attr: 'max_replica_count', kind: 'number', label: { pt: 'Réplicas máximas', en: 'Max replicas' }, default: 1, min: 1, max: 1000, integer: true },
    ...extra,
  ],
})

/** Accelerator type and count go together; replicas min ≤ max. */
function machineIssues(path: string, spec: BlockItem | undefined): Out {
  if (!spec) return []
  const out: Out = []
  const type = typeof spec.accelerator_type === 'string' && spec.accelerator_type
  const count = typeof spec.accelerator_count === 'number' ? spec.accelerator_count : 0
  if (type && !count) out.push({ severity: 'error', path: `${path}.accelerator_count`, msg: { pt: 'Informe quantos aceleradores.', en: 'Set how many accelerators.' } })
  if (!type && count) out.push({ severity: 'error', path: `${path}.accelerator_type`, msg: { pt: 'Escolha o tipo de acelerador.', en: 'Choose the accelerator type.' } })
  if (type && /^NVIDIA/.test(type) && typeof spec.machine_type === 'string' && /^(e2|n2|c3)-/.test(spec.machine_type)) out.push({ severity: 'error', path: `${path}.machine_type`, msg: { pt: `${spec.machine_type} não aceita GPU; use n1-, g2-, a2- ou a3-.`, en: `${spec.machine_type} takes no GPU; use n1-, g2-, a2- or a3-.` } })
  return out
}
function replicaIssues(path: string, r: BlockItem | undefined): Out {
  const min = Number(r?.min_replica_count ?? 0), max = Number(r?.max_replica_count ?? min)
  return r && max < min ? [{ severity: 'error', path: `${path}.max_replica_count`, msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } }] : []
}
function jsonIssues(path: string, v: Values[string], required = false): Out {
  if (typeof v !== 'string' || !v.trim()) return []
  try { JSON.parse(v); return [] } catch { return [{ severity: required ? 'error' : 'warning', path, msg: { pt: 'JSON inválido.', en: 'Invalid JSON.' } }] }
}
const first = (v: Values[string]) => (v as BlockItem[] | undefined)?.[0]
/** Region of a resource value: literal or the module default. */
const regionOf = (v: Values[string]) => (typeof v === 'string' && v ? v : 'var.region')
function sameRegionAs(path: string, mine: Values[string], ctx: ValidateCtx, ref: Values[string], attr = 'region'): Out {
  const t = target(ctx, ref)
  if (!t) return []
  const theirs = t.values[attr] ?? t.values.location ?? t.values.region
  return regionOf(theirs) !== regionOf(mine) && typeof theirs === 'string' && typeof mine === 'string'
    ? [{ severity: 'error', path, msg: { pt: `${t.name} está em outra região.`, en: `${t.name} is in another region.` } }]
    : []
}

/** Pools, jobs and endpoints fail until aiplatform.googleapis.com is on in their project. */
const needsApi = (...services: string[]) => (v: Values, resources: ResourceLike[]) => resources
  .filter((r) => r.type === 'google_project_service' && services.includes(String(r.values.service)) && JSON.stringify(r.values.project ?? null) === JSON.stringify(v.project ?? null))
  .map((r) => r.id)
const AI_API = needsApi('aiplatform.googleapis.com')

// ------------------------------------------------------------------ data and features

export const aiDataset: ResourceDef = {
  type: 'google_vertex_ai_dataset',
  label: { pt: 'Dataset gerenciado', en: 'Managed dataset' },
  short: 'Dataset',
  description: { pt: 'Dataset do Gemini Platform (imagem, texto, tabela, série temporal ou vídeo) usado em treinos e avaliações.', en: 'Gemini Platform dataset (image, text, tabular, time series or video) used by training and evaluation.' },
  icon: 'dataset', color: '#1e88e5', lane: 'ai-data', group: 'ai-data', prefix: 'dataset', docs: 'vertex_ai_dataset',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [
    displayName,
    {
      attr: 'metadata_schema_uri', kind: 'string', label: { pt: 'Tipo de dados', en: 'Data type' }, required: true,
      default: 'gs://google-cloud-aiplatform/schema/dataset/metadata/tabular_1.0.0.yaml',
      suggestions: ['image', 'text', 'tabular', 'time_series', 'video'].map((k) => `gs://google-cloud-aiplatform/schema/dataset/metadata/${k}_1.0.0.yaml`),
      pattern: { re: '^gs://google-cloud-aiplatform/schema/dataset/metadata/[a-z_]+_\\d+\\.\\d+\\.\\d+\\.yaml$', msg: { pt: 'Um schema de gs://google-cloud-aiplatform/schema/dataset/metadata/.', en: 'A schema from gs://google-cloud-aiplatform/schema/dataset/metadata/.' } },
    },
    vertexRegion(),
    labelsField,
    advProject,
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome completo do dataset', en: 'Full dataset name' } }],
  summary: (v) => String(v.metadata_schema_uri ?? '').replace(/^.*\/([a-z_]+)_\d.*$/, '$1') || '—',
  dependsOn: AI_API,
}

export const featureGroup: ResourceDef = {
  type: 'google_vertex_ai_feature_group',
  label: { pt: 'Grupo de features', en: 'Feature group' },
  short: 'Feature group',
  description: { pt: 'Registra uma tabela do BigQuery como fonte de features (Feature Store).', en: 'Registers a BigQuery table as a source of features (Feature Store).' },
  icon: 'table', color: '#1565c0', lane: 'ai-data', group: 'ai-data', prefix: 'feature_group', docs: 'vertex_ai_feature_group',
  autoName: (b) => underscore(b, 60), uniqueKey: (v) => `${regionOf(v.region)}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: FEATURE_ID },
    {
      attr: 'big_query', kind: 'block', label: { pt: 'Fonte no BigQuery', en: 'BigQuery source' }, min: 1, max: 1,
      fields: [
        {
          attr: 'big_query_source', kind: 'block', label: { pt: 'Tabela', en: 'Table' }, min: 1, max: 1,
          fields: [{
            attr: 'input_uri', kind: 'string', label: { pt: 'Tabela ou view', en: 'Table or view' }, required: true, placeholder: 'bq://my-project.dataset.table',
            help: { pt: 'Uma tabela deste módulo ou bq://projeto.dataset.tabela.', en: 'A table of this module or bq://project.dataset.table.' },
            ref: { targets: ['google_bigquery_table'], output: 'id', byType: { google_bigquery_table: { output: 'id', build: (t) => `bq://{${t.id}.project}.{${t.id}.dataset_id}.{${t.id}.table_id}` } } },
            autoLink: true,
            pattern: { re: '^bq://[a-z0-9.:-]+\\.[A-Za-z0-9_]+\\.[A-Za-z0-9_$-]+$', msg: { pt: 'Use bq://projeto.dataset.tabela.', en: 'Use bq://project.dataset.table.' } },
          }],
        },
        { attr: 'entity_id_columns', kind: 'list', label: { pt: 'Colunas de ID da entidade', en: 'Entity ID columns' }, default: ['entity_id'], placeholder: 'user_id' },
      ],
    },
    description,
    vertexRegion(),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.name ?? '—'),
  dependsOn: AI_API,
}

export const featureGroupFeature: ResourceDef = {
  type: 'google_vertex_ai_feature_group_feature',
  label: { pt: 'Feature', en: 'Feature' },
  short: 'Feature',
  description: { pt: 'Uma coluna do grupo de features exposta como feature.', en: 'A column of the feature group exposed as a feature.' },
  icon: 'variable', color: '#42a5f5', lane: 'ai-data', group: 'ai-data', prefix: 'feature', docs: 'vertex_ai_feature_group_feature',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.feature_group ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'feature_group', kind: 'string', label: { pt: 'Grupo de features', en: 'Feature group' }, required: true, ref: { targets: ['google_vertex_ai_feature_group'], output: 'name' }, autoLink: true, pattern: FEATURE_ID },
    { attr: 'name', kind: 'string', label: { pt: 'Nome (coluna)', en: 'Name (column)' }, required: true, pattern: FEATURE_ID, placeholder: 'age' },
    { attr: 'version_column_name', kind: 'string', label: { pt: 'Coluna de origem', en: 'Source column' }, help: { pt: 'Vazio = coluna com o mesmo nome.', en: 'Empty = the column with the same name.' }, advanced: true },
    description,
    vertexRegion(true),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.name ?? '—'),
  validate: (v, ctx) => sameRegionAs('region', v.region, ctx, v.feature_group),
}

export const featureOnlineStore: ResourceDef = {
  type: 'google_vertex_ai_feature_online_store',
  label: { pt: 'Online store de features', en: 'Feature online store' },
  short: 'Online store',
  description: { pt: 'Serve features com baixa latência (Bigtable) para inferência e agentes.', en: 'Serves features at low latency (Bigtable) to inference and agents.' },
  icon: 'cache', color: '#0d47a1', lane: 'ai-feature', group: 'ai-data', prefix: 'online_store', docs: 'vertex_ai_feature_online_store',
  autoName: (b) => underscore(b, 60), uniqueKey: (v) => `${regionOf(v.region)}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: FEATURE_ID },
    {
      attr: 'bigtable', kind: 'block', label: { pt: 'Bigtable', en: 'Bigtable' }, help: { pt: 'O modo "otimizado" foi descontinuado pelo Google; novas stores usam Bigtable.', en: 'The "optimized" mode was deprecated by Google; new stores use Bigtable.' }, min: 1, max: 1,
      fields: [
        {
          attr: 'auto_scaling', kind: 'block', label: { pt: 'Escala automática', en: 'Autoscaling' }, min: 1, max: 1,
          fields: [
            { attr: 'min_node_count', kind: 'number', label: { pt: 'Nós mínimos', en: 'Min nodes' }, required: true, default: 1, min: 1, integer: true },
            { attr: 'max_node_count', kind: 'number', label: { pt: 'Nós máximos', en: 'Max nodes' }, required: true, default: 3, min: 1, integer: true },
            { attr: 'cpu_utilization_target', kind: 'number', label: { pt: 'Meta de CPU (%)', en: 'CPU target (%)' }, min: 10, max: 80, integer: true },
          ],
        },
      ],
    },
    {
      attr: 'dedicated_serving_endpoint', kind: 'block', label: { pt: 'Endpoint dedicado', en: 'Dedicated endpoint' }, max: 1, advanced: true,
      fields: [{
        attr: 'private_service_connect_config', kind: 'block', label: { pt: 'Private Service Connect', en: 'Private Service Connect' }, max: 1,
        fields: [
          { attr: 'enable_private_service_connect', kind: 'bool', label: { pt: 'Ativar PSC', en: 'Enable PSC' }, required: true, default: true },
          { attr: 'project_allowlist', kind: 'list', label: { pt: 'Projetos permitidos', en: 'Allowed projects' } },
        ],
      }],
    },
    { attr: 'force_destroy', kind: 'bool', label: { pt: 'Apagar views junto no destroy', en: 'Delete views on destroy' }, advanced: true },
    vertexRegion(),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => { const a = first(first(v.bigtable)?.auto_scaling); return a ? `bigtable · ${String(a.min_node_count)}–${String(a.max_node_count)} nodes` : 'bigtable' },
  validate: (v) => {
    const out: Out = []
    const a = first(first(v.bigtable)?.auto_scaling)
    if (a && Number(a.max_node_count) < Number(a.min_node_count)) out.push({ severity: 'error', path: 'bigtable.0.auto_scaling.0.max_node_count', msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    return out
  },
  dependsOn: AI_API,
}

export const featureView: ResourceDef = {
  type: 'google_vertex_ai_feature_online_store_featureview',
  label: { pt: 'Feature view', en: 'Feature view' },
  short: 'Feature view',
  description: { pt: 'Conjunto de features sincronizado para a online store, a partir de grupos de features ou de uma tabela.', en: 'Set of features synced into the online store, from feature groups or a table.' },
  icon: 'record', color: '#1976d2', lane: 'ai-feature', group: 'ai-data', prefix: 'feature_view', docs: 'vertex_ai_feature_online_store_featureview',
  autoName: (b) => underscore(b, 60), uniqueKey: (v) => `${JSON.stringify(v.feature_online_store ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'feature_online_store', kind: 'string', label: { pt: 'Online store', en: 'Online store' }, required: true, ref: { targets: ['google_vertex_ai_feature_online_store'], output: 'name' }, autoLink: true, pattern: FEATURE_ID },
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, pattern: FEATURE_ID },
    {
      attr: 'feature_registry_source', kind: 'block', label: { pt: 'Grupos de features', en: 'Feature groups' }, max: 1,
      fields: [{
        attr: 'feature_groups', kind: 'block', label: { pt: 'Grupo', en: 'Group' }, min: 1,
        fields: [
          { attr: 'feature_group_id', kind: 'string', label: { pt: 'Grupo de features', en: 'Feature group' }, required: true, ref: { targets: ['google_vertex_ai_feature_group'], output: 'name' }, autoLink: true, pattern: FEATURE_ID },
          { attr: 'feature_ids', kind: 'refs', label: { pt: 'Features', en: 'Features' }, required: true, targets: ['google_vertex_ai_feature_group_feature'], output: 'name', literal: FEATURE_ID },
        ],
      }],
    },
    {
      attr: 'big_query_source', kind: 'block', label: { pt: 'Tabela do BigQuery', en: 'BigQuery table' }, max: 1, advanced: true,
      fields: [
        { attr: 'uri', kind: 'string', label: { pt: 'Tabela', en: 'Table' }, required: true, placeholder: 'bq://my-project.dataset.table', pattern: { re: '^bq://\\S+$', msg: { pt: 'Use bq://projeto.dataset.tabela.', en: 'Use bq://project.dataset.table.' } } },
        { attr: 'entity_id_columns', kind: 'list', label: { pt: 'Colunas de ID da entidade', en: 'Entity ID columns' }, required: true },
      ],
    },
    {
      attr: 'sync_config', kind: 'block', label: { pt: 'Sincronização', en: 'Sync' }, max: 1,
      fields: [
        { attr: 'cron', kind: 'string', label: { pt: 'Agenda (cron)', en: 'Schedule (cron)' }, placeholder: '0 * * * *', default: '0 * * * *' },
        { attr: 'continuous', kind: 'bool', label: { pt: 'Contínua', en: 'Continuous' }, advanced: true },
      ],
    },
    vertexRegion(),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => (first(v.feature_registry_source) ? 'feature groups' : first(v.big_query_source) ? 'bigquery' : '—'),
  validate: (v, ctx) => {
    const out: Out = []
    const n = (first(v.feature_registry_source) ? 1 : 0) + (first(v.big_query_source) ? 1 : 0)
    if (n !== 1) out.push({ severity: 'error', path: 'feature_registry_source', msg: { pt: 'Use exatamente uma fonte: grupos de features ou tabela do BigQuery.', en: 'Use exactly one source: feature groups or a BigQuery table.' } })
    const s = first(v.sync_config)
    if (s && s.continuous === true && s.cron) out.push({ severity: 'error', path: 'sync_config.0.cron', msg: { pt: 'Sincronização contínua não usa cron.', en: 'Continuous sync does not use cron.' } })
    const groups = (first(v.feature_registry_source)?.feature_groups as BlockItem[] | undefined) ?? []
    groups.forEach((g, i) => {
      const feats = isRefList(g.feature_ids) ? g.feature_ids : []
      for (const f of feats) {
        const ft = target(ctx, f)
        if (ft && isRef(g.feature_group_id) && JSON.stringify(ft.values.feature_group) !== JSON.stringify(g.feature_group_id)) out.push({ severity: 'error', path: `feature_registry_source.0.feature_groups.${i}.feature_ids`, msg: { pt: `A feature ${ft.name} é de outro grupo.`, en: `Feature ${ft.name} belongs to another group.` } })
      }
    })
    return out
  },
}

// ------------------------------------------------------------------ training, registry and pipelines

export const persistentResource: ResourceDef = {
  type: 'google_vertex_ai_persistent_resource',
  label: { pt: 'Cluster de treino persistente', en: 'Persistent training cluster' },
  short: 'Persistent resource',
  description: { pt: 'Máquinas reservadas que ficam ligadas para jobs de treino (ou Ray) começarem sem esperar. Cobra enquanto existir.', en: 'Reserved machines kept running so training (or Ray) jobs start without waiting. Billed while it exists.' },
  icon: 'group', color: '#6a1b9a', lane: 'ai-train', group: 'ai-train', prefix: 'training_cluster', docs: 'vertex_ai_persistent_resource',
  autoName: (b) => slug(b, 63), uniqueKey: (v) => `${regionOf(v.location)}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'ID', en: 'ID' }, required: true, pattern: RESOURCE_ID },
    { ...displayName, required: false },
    {
      attr: 'resource_pools', kind: 'block', label: { pt: 'Pool de máquinas', en: 'Machine pool' }, min: 1,
      fields: [
        { attr: 'id', kind: 'string', label: { pt: 'ID do pool', en: 'Pool ID' }, pattern: RESOURCE_ID },
        machineSpec(1),
        { attr: 'replica_count', kind: 'string', label: { pt: 'Réplicas', en: 'Replicas' }, default: '1', pattern: DIGITS },
        { attr: 'disk_spec', kind: 'block', label: { pt: 'Disco', en: 'Disk' }, max: 1, advanced: true, fields: [
          { attr: 'boot_disk_type', kind: 'string', label: { pt: 'Tipo', en: 'Type' }, suggestions: ['pd-ssd', 'pd-standard', 'hyperdisk-balanced'] },
          { attr: 'boot_disk_size_gb', kind: 'number', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, min: 100, max: 64000, integer: true },
        ] },
        { attr: 'autoscaling_spec', kind: 'block', label: { pt: 'Escala automática', en: 'Autoscaling' }, max: 1, advanced: true, fields: [
          { attr: 'min_replica_count', kind: 'string', label: { pt: 'Mínimo', en: 'Min' }, pattern: DIGITS },
          { attr: 'max_replica_count', kind: 'string', label: { pt: 'Máximo', en: 'Max' }, pattern: DIGITS },
        ] },
      ],
    },
    { attr: 'resource_runtime_spec', kind: 'block', label: { pt: 'Ray', en: 'Ray' }, max: 1, advanced: true, fields: [
      { attr: 'ray_spec', kind: 'block', label: { pt: 'Ray no Vertex AI', en: 'Ray on Vertex AI' }, max: 1, fields: [{ attr: 'image_uri', kind: 'string', label: { pt: 'Imagem', en: 'Image' } }] },
    ] },
    location('location', false),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => `${((v.resource_pools as BlockItem[] | undefined) ?? []).length} pool(s)`,
  validate: (v) => ((v.resource_pools as BlockItem[] | undefined) ?? []).flatMap((p, i) => machineIssues(`resource_pools.${i}.machine_spec.0`, first(p.machine_spec))),
  dependsOn: AI_API,
}

export const customJob: ResourceDef = {
  type: 'google_vertex_ai_custom_job',
  label: { pt: 'Job de treino / ajuste fino', en: 'Training / fine-tuning job' },
  short: 'Custom job',
  description: { pt: 'Roda um contêiner de treino (ex.: ajuste fino LoRA de um modelo aberto) uma vez, no apply. Registra métricas no TensorBoard e grava os artefatos no Cloud Storage.', en: 'Runs a training container (e.g. LoRA fine-tuning of an open model) once, on apply. Logs metrics to TensorBoard and writes artifacts to Cloud Storage.' },
  icon: 'job', color: '#7b1fa2', lane: 'ai-train', group: 'ai-train', prefix: 'train_job', docs: 'vertex_ai_custom_job',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [
    displayName,
    {
      attr: 'job_spec', kind: 'block', label: { pt: 'Especificação', en: 'Specification' }, min: 1, max: 1,
      fields: [
        {
          attr: 'worker_pool_specs', kind: 'block', label: { pt: 'Pool de workers', en: 'Worker pool' }, min: 1, max: 4,
          help: { pt: 'O primeiro pool é o chefe (1 réplica).', en: 'The first pool is the chief (1 replica).' },
          fields: [
            machineSpec(undefined, 'g2-standard-12'),
            { attr: 'replica_count', kind: 'number', label: { pt: 'Réplicas', en: 'Replicas' }, default: 1, min: 1, integer: true },
            { attr: 'container_spec', kind: 'block', label: { pt: 'Contêiner', en: 'Container' }, max: 1, fields: [
              { attr: 'image_uri', kind: 'string', label: { pt: 'Imagem', en: 'Image' }, required: true, placeholder: 'us-docker.pkg.dev/my-project/train/trainer:latest', suggestions: ['us-docker.pkg.dev/vertex-ai/training/pytorch-gpu.2-4.py310:latest', 'us-docker.pkg.dev/vertex-ai/training/tf-gpu.2-17.py310:latest'] },
              { attr: 'command', kind: 'list', label: { pt: 'Comando', en: 'Command' } },
              { attr: 'args', kind: 'list', label: { pt: 'Argumentos', en: 'Arguments' }, placeholder: '--epochs=3' },
              { attr: 'env', kind: 'block', label: { pt: 'Variável de ambiente', en: 'Environment variable' }, advanced: true, fields: [
                { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
                { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' }, required: true },
              ] },
            ] },
            { attr: 'disk_spec', kind: 'block', label: { pt: 'Disco', en: 'Disk' }, max: 1, advanced: true, fields: [
              { attr: 'boot_disk_type', kind: 'string', label: { pt: 'Tipo', en: 'Type' }, suggestions: ['pd-ssd', 'pd-standard'] },
              { attr: 'boot_disk_size_gb', kind: 'number', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, min: 100, max: 64000, integer: true },
            ] },
          ],
        },
        saEmail(),
        { attr: 'base_output_directory', kind: 'block', label: { pt: 'Saída (modelo e checkpoints)', en: 'Output (model and checkpoints)' }, max: 1, fields: [gcsField('output_uri_prefix', { pt: 'Pasta no Cloud Storage', en: 'Cloud Storage folder' }, { required: true })] },
        { attr: 'tensorboard', kind: 'string', label: { pt: 'TensorBoard (experimentos)', en: 'TensorBoard (experiments)' }, ref: { targets: ['google_vertex_ai_tensorboard'], output: 'id' }, autoLink: true, placeholder: 'projects/P/locations/R/tensorboards/ID' },
        { attr: 'persistent_resource_id', kind: 'string', label: { pt: 'Cluster persistente', en: 'Persistent cluster' }, ref: { targets: ['google_vertex_ai_persistent_resource'], output: 'name' }, pattern: RESOURCE_ID, advanced: true },
        { attr: 'scheduling', kind: 'block', label: { pt: 'Agendamento', en: 'Scheduling' }, max: 1, advanced: true, fields: [
          { attr: 'timeout', kind: 'string', label: { pt: 'Tempo máximo', en: 'Timeout' }, placeholder: '86400s', pattern: DURATION },
          { attr: 'strategy', kind: 'enum', label: { pt: 'Estratégia', en: 'Strategy' }, help: { pt: 'SPOT e FLEX_START saem mais baratos e podem demorar ou ser interrompidos.', en: 'SPOT and FLEX_START are cheaper and may wait or be preempted.' }, options: ['STANDARD', 'SPOT', 'FLEX_START'] },
          { attr: 'max_wait_duration', kind: 'string', label: { pt: 'Espera máxima por recursos', en: 'Max wait for resources' }, pattern: DURATION },
          { attr: 'restart_job_on_worker_restart', kind: 'bool', label: { pt: 'Reiniciar se um worker reiniciar', en: 'Restart on worker restart' } },
        ] },
        { attr: 'enable_web_access', kind: 'bool', label: { pt: 'Shell interativo', en: 'Interactive shell' }, advanced: true },
        { attr: 'experiment', kind: 'string', label: { pt: 'Experimento (Vertex AI Experiments)', en: 'Experiment (Vertex AI Experiments)' }, placeholder: 'projects/P/locations/R/metadataStores/default/contexts/my-experiment', advanced: true },
        { attr: 'network', kind: 'string', label: { pt: 'Rede (peering)', en: 'Network (peering)' }, placeholder: 'projects/123456789/global/networks/my-vpc', advanced: true },
      ],
    },
    vertexRegion(true),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => {
    const pools = (first(v.job_spec)?.worker_pool_specs as BlockItem[] | undefined) ?? []
    const m = first(pools[0]?.machine_spec)
    return `${pools.length} pool(s)${m?.accelerator_type ? ` · ${String(m.accelerator_count ?? 1)}× ${String(m.accelerator_type).replace(/^NVIDIA_(TESLA_)?/, '')}` : ''}`
  },
  validate: (v, ctx) => {
    const out: Out = []
    const spec = first(v.job_spec)
    const pools = (spec?.worker_pool_specs as BlockItem[] | undefined) ?? []
    pools.forEach((p, i) => {
      out.push(...machineIssues(`job_spec.0.worker_pool_specs.${i}.machine_spec.0`, first(p.machine_spec)))
      if (!first(p.container_spec)) out.push({ severity: 'error', path: `job_spec.0.worker_pool_specs.${i}.container_spec`, msg: { pt: 'Defina o contêiner do pool.', en: 'Define the pool container.' } })
      if (!first(p.machine_spec) && !spec?.persistent_resource_id) out.push({ severity: 'error', path: `job_spec.0.worker_pool_specs.${i}.machine_spec`, msg: { pt: 'Defina a máquina (ou use um cluster persistente).', en: 'Define the machine (or use a persistent cluster).' } })
    })
    if (pools[0] && Number(pools[0].replica_count ?? 1) !== 1) out.push({ severity: 'error', path: 'job_spec.0.worker_pool_specs.0.replica_count', msg: { pt: 'O primeiro pool (chefe) tem 1 réplica.', en: 'The first (chief) pool has 1 replica.' } })
    if (spec?.tensorboard && !spec.service_account) out.push({ severity: 'error', path: 'job_spec.0.service_account', msg: { pt: 'Enviar logs ao TensorBoard exige uma conta de serviço.', en: 'Uploading to TensorBoard requires a service account.' } })
    if (spec?.persistent_resource_id) out.push(...sameRegionAs('region', v.region, ctx, spec.persistent_resource_id, 'location'))
    if (!spec?.service_account) out.push({ severity: 'warning', path: 'job_spec.0.service_account', msg: { pt: 'Sem conta de serviço o job usa o agente padrão; prefira uma conta com papéis mínimos.', en: 'Without a service account the job uses the default agent; prefer a least-privilege account.' } })
    return out
  },
  dependsOn: AI_API,
}

const TRAINING_DEFINITIONS = ['automl_tabular', 'automl_image_classification', 'automl_text_classification', 'automl_forecasting', 'custom_task'].map((k) => `gs://google-cloud-aiplatform/schema/trainingjob/definition/${k}_1.0.0.yaml`)

export const trainingPipeline: ResourceDef = {
  type: 'google_vertex_ai_training_pipeline',
  label: { pt: 'Treino com registro no Model Registry', en: 'Training into the Model Registry' },
  short: 'Training pipeline',
  description: { pt: 'Treina (AutoML ou tarefa customizada) e publica o modelo no Model Registry; com "modelo pai" vira uma nova versão.', en: 'Trains (AutoML or a custom task) and publishes the model to the Model Registry; with a "parent model" it becomes a new version.' },
  icon: 'registry', color: '#4a148c', lane: 'ai-train', group: 'ai-train', prefix: 'model', docs: 'vertex_ai_training_pipeline',
  nameAttrs: ['display_name', 'model_id'], autoName: (b) => slug(b, 63), uniqueKey: (v) => `${regionOf(v.region)}|${String(v.model_id ?? '')}`,
  fields: [
    displayName,
    { attr: 'model_id', kind: 'string', label: { pt: 'ID do modelo no registro', en: 'Model ID in the registry' }, required: true, pattern: RESOURCE_ID },
    { attr: 'training_task_definition', kind: 'string', label: { pt: 'Tipo de treino', en: 'Training type' }, required: true, default: TRAINING_DEFINITIONS[0], suggestions: TRAINING_DEFINITIONS, pattern: GCS },
    json('training_task_inputs', { pt: 'Parâmetros (JSON)', en: 'Parameters (JSON)' }, { required: true, default: '{"targetColumn":"label","predictionType":"classification","trainBudgetMilliNodeHours":"1000"}' }),
    {
      attr: 'input_data_config', kind: 'block', label: { pt: 'Dados', en: 'Data' }, max: 1,
      fields: [
        { attr: 'dataset_id', kind: 'string', label: { pt: 'Dataset', en: 'Dataset' }, required: true, ref: { targets: ['google_vertex_ai_dataset'], output: 'element(split("/", {}.name), 5)' }, autoLink: true, pattern: DIGITS },
        { attr: 'fraction_split', kind: 'block', label: { pt: 'Divisão treino/validação/teste', en: 'Train/validation/test split' }, max: 1, fields: [
          { attr: 'training_fraction', kind: 'number', label: { pt: 'Treino', en: 'Training' }, default: 0.8, min: 0, max: 1 },
          { attr: 'validation_fraction', kind: 'number', label: { pt: 'Validação', en: 'Validation' }, default: 0.1, min: 0, max: 1 },
          { attr: 'test_fraction', kind: 'number', label: { pt: 'Teste', en: 'Test' }, default: 0.1, min: 0, max: 1 },
        ] },
      ],
    },
    {
      attr: 'model_to_upload', kind: 'block', label: { pt: 'Modelo no registro', en: 'Registry model' }, max: 1,
      fields: [
        { ...displayName, label: { pt: 'Nome do modelo', en: 'Model name' } },
        description,
        { attr: 'version_aliases', kind: 'list', label: { pt: 'Aliases da versão', en: 'Version aliases' }, placeholder: 'champion', itemPattern: { re: '^[a-z][a-z0-9-]{0,126}[a-z0-9]$', msg: { pt: 'Minúsculas, números e hífens.', en: 'Lowercase letters, digits and hyphens.' } } },
        { attr: 'version_description', kind: 'string', label: { pt: 'Descrição da versão', en: 'Version description' } },
        { attr: 'container_spec', kind: 'block', label: { pt: 'Contêiner de serving', en: 'Serving container' }, max: 1, advanced: true, fields: [
          { attr: 'image_uri', kind: 'string', label: { pt: 'Imagem', en: 'Image' }, required: true },
          { attr: 'predict_route', kind: 'string', label: { pt: 'Rota de predição', en: 'Predict route' } },
          { attr: 'health_route', kind: 'string', label: { pt: 'Rota de saúde', en: 'Health route' } },
        ] },
      ],
    },
    { attr: 'parent_model', kind: 'string', label: { pt: 'Modelo pai (nova versão)', en: 'Parent model (new version)' }, placeholder: 'projects/P/locations/R/models/123', pattern: { re: '^projects/[^/]+/locations/[^/]+/models/[^/]+$', msg: { pt: 'Use projects/P/locations/R/models/ID.', en: 'Use projects/P/locations/R/models/ID.' } }, advanced: true },
    vertexRegion(),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.training_task_definition ?? '').replace(/^.*\/([a-z_]+)_\d.*$/, '$1'),
  validate: (v, ctx) => {
    const out: Out = jsonIssues('training_task_inputs', v.training_task_inputs, true)
    const split = first(first(v.input_data_config)?.fraction_split)
    if (split) {
      const sum = ['training_fraction', 'validation_fraction', 'test_fraction'].reduce((a, k) => a + Number(split[k] ?? 0), 0)
      if (Math.abs(sum - 1) > 1e-6) out.push({ severity: 'error', path: 'input_data_config.0.fraction_split', msg: { pt: `As frações somam ${sum.toFixed(2)}; precisam somar 1.`, en: `Fractions add up to ${sum.toFixed(2)}; they must add up to 1.` } })
    }
    const custom = String(v.training_task_definition ?? '').includes('custom_task')
    if (!custom && !first(v.input_data_config)) out.push({ severity: 'error', path: 'input_data_config', msg: { pt: 'Treino AutoML precisa de um dataset.', en: 'AutoML training needs a dataset.' } })
    if (!first(v.model_to_upload)) out.push({ severity: 'warning', path: 'model_to_upload', msg: { pt: 'Sem "modelo no registro" nada vai para o Model Registry.', en: 'Without a "registry model" nothing reaches the Model Registry.' } })
    const ds = first(v.input_data_config)?.dataset_id
    out.push(...sameRegionAs('region', v.region, ctx, ds))
    return out
  },
  dependsOn: AI_API,
}

export const pipelineJob: ResourceDef = {
  type: 'google_vertex_ai_pipeline_job',
  label: { pt: 'Execução de pipeline (Kubeflow)', en: 'Pipeline run (Kubeflow)' },
  short: 'Pipeline',
  description: { pt: 'Executa um pipeline do Template Gallery ou um pipeline compilado (JSON), uma vez, no apply.', en: 'Runs a Template Gallery pipeline or a compiled pipeline (JSON) once, on apply.' },
  icon: 'workflow', color: '#8e24aa', lane: 'ai-train', group: 'ai-train', prefix: 'pipeline', docs: 'vertex_ai_pipeline_job',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [
    { ...displayName, required: false },
    { attr: 'template_uri', kind: 'string', label: { pt: 'Template (Template Gallery / Artifact Registry)', en: 'Template (Template Gallery / Artifact Registry)' }, placeholder: 'https://us-kfp.pkg.dev/ml-pipeline/google-cloud-registry/…', pattern: { re: '^https://[a-z0-9-]+-kfp\\.pkg\\.dev/\\S+$', msg: { pt: 'URL https://REGIÃO-kfp.pkg.dev/….', en: 'An https://REGION-kfp.pkg.dev/… URL.' } } },
    json('pipeline_spec', { pt: 'Pipeline compilado (JSON)', en: 'Compiled pipeline (JSON)' }, { advanced: true }),
    {
      attr: 'runtime_config', kind: 'block', label: { pt: 'Execução', en: 'Run' }, min: 1, max: 1,
      fields: [
        gcsField('gcs_output_directory', { pt: 'Pasta de artefatos', en: 'Artifacts folder' }, { required: true }),
        { attr: 'parameter_values', kind: 'map', label: { pt: 'Parâmetros', en: 'Parameters' } },
        { attr: 'failure_policy', kind: 'enum', label: { pt: 'Em caso de falha', en: 'On failure' }, options: ['PIPELINE_FAILURE_POLICY_FAIL_SLOW', 'PIPELINE_FAILURE_POLICY_FAIL_FAST'], advanced: true },
      ],
    },
    saEmail(),
    { attr: 'pipeline_job_id', kind: 'string', label: { pt: 'ID da execução', en: 'Run ID' }, pattern: RESOURCE_ID, advanced: true },
    { attr: 'network', kind: 'string', label: { pt: 'Rede (peering)', en: 'Network (peering)' }, advanced: true },
    vertexRegion(),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => (v.template_uri ? 'template' : v.pipeline_spec ? 'spec' : '—'),
  validate: (v) => {
    const out: Out = jsonIssues('pipeline_spec', v.pipeline_spec, true)
    if (!!v.template_uri === !!v.pipeline_spec) out.push({ severity: 'error', path: 'template_uri', msg: { pt: 'Use um template OU um pipeline compilado.', en: 'Use a template OR a compiled pipeline.' } })
    if (!v.service_account) out.push({ severity: 'warning', path: 'service_account', msg: { pt: 'Sem conta de serviço o pipeline usa a conta padrão do Compute Engine.', en: 'Without a service account the pipeline uses the Compute Engine default account.' } })
    return out
  },
  dependsOn: AI_API,
}

// ------------------------------------------------------------------ experiments (TensorBoard)

export const tensorboard: ResourceDef = {
  type: 'google_vertex_ai_tensorboard',
  label: { pt: 'TensorBoard (experimentos)', en: 'TensorBoard (experiments)' },
  short: 'TensorBoard',
  description: { pt: 'Armazena métricas de treino e compara execuções; base do Vertex AI Experiments.', en: 'Stores training metrics and compares runs; backs Vertex AI Experiments.' },
  icon: 'dataset', color: '#ef6c00', lane: 'ai-experiment', group: 'ai-train', prefix: 'tensorboard', docs: 'vertex_ai_tensorboard',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [displayName, description, vertexRegion(), labelsField, advProject],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'Nome completo do TensorBoard', en: 'Full TensorBoard name' } }],
  summary: () => 'tensorboard',
  dependsOn: AI_API,
}

export const tensorboardExperiment: ResourceDef = {
  type: 'google_vertex_ai_tensorboard_experiment',
  label: { pt: 'Experimento', en: 'Experiment' },
  short: 'Experiment',
  description: { pt: 'Agrupa execuções de treino comparáveis no TensorBoard.', en: 'Groups comparable training runs in TensorBoard.' },
  icon: 'event', color: '#f57c00', lane: 'ai-experiment', group: 'ai-train', prefix: 'experiment', docs: 'vertex_ai_tensorboard_experiment',
  nameAttrs: ['tensorboard_experiment_id'], autoName: (b) => slug(b, 128), uniqueKey: (v) => `${JSON.stringify(v.tensorboard ?? '')}|${String(v.tensorboard_experiment_id ?? '')}`,
  fields: [
    { attr: 'tensorboard', kind: 'string', label: { pt: 'TensorBoard', en: 'TensorBoard' }, required: true, ref: { targets: ['google_vertex_ai_tensorboard'], output: 'name' }, autoLink: true },
    { attr: 'tensorboard_experiment_id', kind: 'string', label: { pt: 'ID', en: 'ID' }, required: true, pattern: { re: '^[a-z0-9][a-z0-9-]{0,127}$', msg: { pt: 'Minúsculas, números e hífens (até 128).', en: 'Lowercase letters, digits and hyphens (up to 128).' } } },
    { ...displayName, required: false },
    description,
    location(),
    { attr: 'source', kind: 'string', label: { pt: 'Origem', en: 'Source' }, advanced: true },
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.tensorboard_experiment_id ?? '—'),
  validate: (v, ctx) => sameRegionAs('location', v.location, ctx, v.tensorboard),
}

export const tensorboardRun: ResourceDef = {
  type: 'google_vertex_ai_tensorboard_run',
  label: { pt: 'Execução do experimento', en: 'Experiment run' },
  short: 'Run',
  description: { pt: 'Uma execução dentro do experimento, onde o job grava as métricas.', en: 'A run inside the experiment, where the job writes metrics.' },
  icon: 'run', color: '#ffa726', lane: 'ai-experiment', group: 'ai-train', prefix: 'run', docs: 'vertex_ai_tensorboard_run',
  nameAttrs: ['tensorboard_run_id', 'display_name'], autoName: (b) => slug(b, 128), uniqueKey: (v) => `${JSON.stringify(v.experiment ?? '')}|${String(v.tensorboard_run_id ?? '')}`,
  fields: [
    { attr: 'tensorboard', kind: 'string', label: { pt: 'TensorBoard', en: 'TensorBoard' }, required: true, ref: { targets: ['google_vertex_ai_tensorboard'], output: 'name' }, autoLink: true },
    { attr: 'experiment', kind: 'string', label: { pt: 'Experimento', en: 'Experiment' }, required: true, ref: { targets: ['google_vertex_ai_tensorboard_experiment'], output: 'tensorboard_experiment_id' }, autoLink: true },
    { attr: 'tensorboard_run_id', kind: 'string', label: { pt: 'ID', en: 'ID' }, required: true, pattern: { re: '^[a-z0-9][a-z0-9-]{0,127}$', msg: { pt: 'Minúsculas, números e hífens (até 128).', en: 'Lowercase letters, digits and hyphens (up to 128).' } } },
    displayName,
    description,
    location(),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.tensorboard_run_id ?? '—'),
  validate: (v, ctx) => {
    const exp = target(ctx, v.experiment)
    if (exp && JSON.stringify(exp.values.tensorboard) !== JSON.stringify(v.tensorboard)) return [{ severity: 'error', path: 'experiment', msg: { pt: `O experimento ${exp.name} é de outro TensorBoard.`, en: `Experiment ${exp.name} belongs to another TensorBoard.` } }]
    return sameRegionAs('location', v.location, ctx, v.experiment)
  },
}

// ------------------------------------------------------------------ models and endpoints

const PSC: FieldDef = {
  attr: 'private_service_connect_config', kind: 'block', label: { pt: 'Private Service Connect', en: 'Private Service Connect' }, max: 1, advanced: true,
  fields: [
    { attr: 'enable_private_service_connect', kind: 'bool', label: { pt: 'Ativar PSC', en: 'Enable PSC' }, required: true, default: true },
    { attr: 'project_allowlist', kind: 'list', label: { pt: 'Projetos permitidos', en: 'Allowed projects' } },
  ],
}

/** 10-digit numeric endpoint ID derived from the name (Vertex AI requires digits, no leading zero). */
export const numericId = (s: string) => {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return String(1_000_000_000 + (h % 8_999_999_999)).slice(0, 10)
}

export const endpoint: ResourceDef = {
  type: 'google_vertex_ai_endpoint',
  label: { pt: 'Endpoint de inferência', en: 'Inference endpoint' },
  short: 'Endpoint',
  description: { pt: 'Endpoint onde modelos do registro são implantados para predição online; pode registrar requisições e respostas no BigQuery (monitoramento).', en: 'Endpoint where registry models are deployed for online prediction; can log requests and responses to BigQuery (monitoring).' },
  icon: 'psc', color: '#00838f', lane: 'ai-endpoint', group: 'ai', prefix: 'endpoint', docs: 'vertex_ai_endpoint',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: (v) => `${regionOf(v.location)}|${String(v.name ?? '')}`,
  initValues: (b) => ({ name: numericId(b) }),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'ID numérico', en: 'Numeric ID' }, help: { pt: 'Até 10 dígitos, sem zero à esquerda; é o ID do endpoint na API.', en: 'Up to 10 digits, no leading zero; the endpoint ID in the API.' }, required: true, pattern: { re: '^[1-9]\\d{0,9}$', msg: { pt: 'Até 10 dígitos, sem zero à esquerda.', en: 'Up to 10 digits, no leading zero.' } } },
    displayName,
    description,
    location(),
    { attr: 'dedicated_endpoint_enabled', kind: 'bool', label: { pt: 'Endpoint dedicado (DNS próprio)', en: 'Dedicated endpoint (own DNS)' }, help: { pt: 'Isola o tráfego e permite payloads maiores e streaming.', en: 'Isolates traffic and allows larger payloads and streaming.' } },
    {
      attr: 'predict_request_response_logging_config', kind: 'block', label: { pt: 'Registrar requisições no BigQuery', en: 'Log requests to BigQuery' }, max: 1,
      fields: [
        { attr: 'enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, default: true },
        { attr: 'sampling_rate', kind: 'number', label: { pt: 'Amostragem (0–1)', en: 'Sampling (0–1)' }, default: 1, min: 0, max: 1 },
        { attr: 'bigquery_destination', kind: 'block', label: { pt: 'Destino', en: 'Destination' }, max: 1, fields: [{
          attr: 'output_uri', kind: 'string', label: { pt: 'Dataset ou tabela', en: 'Dataset or table' }, placeholder: 'bq://my-project.dataset',
          ref: { targets: ['google_bigquery_dataset', 'google_bigquery_table'], output: 'id', byType: {
            google_bigquery_dataset: { output: 'id', build: (d) => `bq://{${d.id}.project}.{${d.id}.dataset_id}` },
            google_bigquery_table: { output: 'id', build: (t) => `bq://{${t.id}.project}.{${t.id}.dataset_id}.{${t.id}.table_id}` },
          } },
          autoLink: true,
          pattern: { re: '^bq://\\S+$', msg: { pt: 'Use bq://projeto.dataset[.tabela].', en: 'Use bq://project.dataset[.table].' } },
        }] },
      ],
    },
    PSC,
    { attr: 'encryption_spec', kind: 'block', label: { pt: 'Chave CMEK', en: 'CMEK key' }, max: 1, advanced: true, fields: [{ attr: 'kms_key_name', kind: 'string', label: { pt: 'Chave do Cloud KMS', en: 'Cloud KMS key' }, required: true }] },
    labelsField,
    advProject,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'Nome completo do endpoint', en: 'Full endpoint name' } }],
  summary: (v) => `${regionOf(v.location)}${first(v.predict_request_response_logging_config) ? ' · logging' : ''}`,
  validate: (v) => {
    const out: Out = []
    const log = first(v.predict_request_response_logging_config)
    if (log && log.enabled !== false && !first(log.bigquery_destination)) out.push({ severity: 'error', path: 'predict_request_response_logging_config.0.bigquery_destination', msg: { pt: 'Informe o dataset do BigQuery que recebe os registros.', en: 'Set the BigQuery dataset receiving the logs.' } })
    if (!log) out.push({ severity: 'warning', path: 'predict_request_response_logging_config', msg: { pt: 'Sem registro de requisições não há como monitorar a qualidade das respostas.', en: 'Without request logging there is no way to monitor response quality.' } })
    return out
  },
  dependsOn: AI_API,
}

export const deploymentPool: ResourceDef = {
  type: 'google_vertex_ai_deployment_resource_pool',
  label: { pt: 'Pool de implantação compartilhado', en: 'Shared deployment pool' },
  short: 'Deployment pool',
  description: { pt: 'Máquinas compartilhadas por vários modelos implantados (co-hosting), para economizar GPU.', en: 'Machines shared by several deployed models (co-hosting), to save GPUs.' },
  icon: 'group', color: '#00695c', lane: 'ai-model', group: 'ai', prefix: 'deploy_pool', docs: 'vertex_ai_deployment_resource_pool',
  autoName: (b) => slug(b, 63), uniqueKey: (v) => `${regionOf(v.region)}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'ID', en: 'ID' }, required: true, pattern: RESOURCE_ID },
    dedicatedResources(),
    vertexRegion(),
    advProject,
  ],
  outputs: [],
  summary: (v) => String(first(first(v.dedicated_resources)?.machine_spec)?.machine_type ?? '—'),
  validate: (v) => [...machineIssues('dedicated_resources.0.machine_spec.0', first(first(v.dedicated_resources)?.machine_spec)), ...replicaIssues('dedicated_resources.0', first(v.dedicated_resources))],
  dependsOn: AI_API,
}

export const modelGarden: ResourceDef = {
  type: 'google_vertex_ai_endpoint_with_model_garden_deployment',
  label: { pt: 'Modelo do Model Garden', en: 'Model Garden model' },
  short: 'Model Garden',
  description: { pt: 'Implanta um modelo aberto do Model Garden (Gemma, Llama…) ou do Hugging Face num endpoint novo, com GPU dedicada.', en: 'Deploys an open model from Model Garden (Gemma, Llama…) or Hugging Face to a new endpoint, on dedicated GPUs.' },
  icon: 'registry', color: '#00897b', lane: 'ai-model', group: 'ai', prefix: 'garden', docs: 'vertex_ai_endpoint_with_model_garden_deployment',
  autoName: () => null, uniqueKey: sameConfig,
  fields: [
    {
      attr: 'publisher_model_name', kind: 'string', label: { pt: 'Modelo', en: 'Model' }, default: 'publishers/google/models/gemma3@gemma-3-1b-it',
      suggestions: ['publishers/google/models/gemma3@gemma-3-1b-it', 'publishers/google/models/gemma3@gemma-3-12b-it', 'publishers/meta/models/llama3-3@llama-3.3-70b-instruct-fp8', 'publishers/google/models/paligemma@paligemma-224-float32'],
      pattern: { re: '^publishers/[a-z0-9-]+/models/[^@\\s]+@\\S+$', msg: { pt: 'Use publishers/EDITOR/models/MODELO@VERSÃO.', en: 'Use publishers/PUBLISHER/models/MODEL@VERSION.' } },
    },
    { attr: 'hugging_face_model_id', kind: 'string', label: { pt: 'Ou modelo do Hugging Face', en: 'Or Hugging Face model' }, placeholder: 'google/gemma-3-1b-it', pattern: { re: '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$', msg: { pt: 'Use autor/modelo.', en: 'Use author/model.' } }, advanced: true },
    location(),
    {
      attr: 'model_config', kind: 'block', label: { pt: 'Modelo', en: 'Model' }, max: 1,
      fields: [
        { attr: 'accept_eula', kind: 'bool', label: { pt: 'Aceito a licença do modelo', en: 'I accept the model license' }, help: { pt: 'Obrigatório para modelos com licença (Gemma, Llama).', en: 'Required for licensed models (Gemma, Llama).' } },
        { attr: 'model_display_name', kind: 'string', label: { pt: 'Nome no Model Registry', en: 'Name in the Model Registry' } },
        { attr: 'hugging_face_cache_enabled', kind: 'bool', label: { pt: 'Cache do Hugging Face', en: 'Hugging Face cache' }, advanced: true },
      ],
    },
    {
      attr: 'deploy_config', kind: 'block', label: { pt: 'Implantação', en: 'Deployment' }, max: 1,
      fields: [
        dedicatedResources('dedicated_resources', [{ attr: 'spot', kind: 'bool', label: { pt: 'VMs spot (mais baratas, interrompíveis)', en: 'Spot VMs (cheaper, preemptible)' } }]),
        { attr: 'fast_tryout_enabled', kind: 'bool', label: { pt: 'Teste rápido (sem SLA)', en: 'Fast try-out (no SLA)' }, advanced: true },
      ],
    },
    {
      attr: 'endpoint_config', kind: 'block', label: { pt: 'Endpoint', en: 'Endpoint' }, max: 1,
      fields: [
        { attr: 'endpoint_display_name', kind: 'string', label: { pt: 'Nome do endpoint', en: 'Endpoint name' } },
        { attr: 'dedicated_endpoint_enabled', kind: 'bool', label: { pt: 'Endpoint dedicado', en: 'Dedicated endpoint' }, default: true },
      ],
    },
    advProject,
  ],
  outputs: [{ name: 'endpoint', expr: 'endpoint', description: { pt: 'ID do endpoint criado', en: 'ID of the created endpoint' } }],
  summary: (v) => String(v.publisher_model_name ?? v.hugging_face_model_id ?? '—').replace(/^publishers\/[^/]+\/models\//, ''),
  validate: (v) => {
    const out: Out = []
    if (!!v.publisher_model_name === !!v.hugging_face_model_id) out.push({ severity: 'error', path: 'publisher_model_name', msg: { pt: 'Escolha um modelo do Model Garden OU do Hugging Face.', en: 'Choose a Model Garden OR a Hugging Face model.' } })
    if (/gemma|llama/i.test(String(v.publisher_model_name ?? v.hugging_face_model_id ?? '')) && first(v.model_config)?.accept_eula !== true) out.push({ severity: 'error', path: 'model_config.0.accept_eula', msg: { pt: 'Este modelo exige aceitar a licença.', en: 'This model requires accepting its license.' } })
    const d = first(first(v.deploy_config)?.dedicated_resources)
    out.push(...machineIssues('deploy_config.0.dedicated_resources.0.machine_spec.0', first(d?.machine_spec)), ...replicaIssues('deploy_config.0.dedicated_resources.0', d))
    return out
  },
  dependsOn: AI_API,
}

// ------------------------------------------------------------------ evaluation and monitoring

export const evaluationMetric: ResourceDef = {
  type: 'google_vertex_ai_evaluation_metric',
  label: { pt: 'Métrica de avaliação', en: 'Evaluation metric' },
  short: 'Eval metric',
  description: { pt: 'Métrica reutilizável (LLM como juiz, rubricas ou código) para avaliar respostas de modelos e agentes.', en: 'Reusable metric (LLM as judge, rubrics or code) to evaluate model and agent responses.' },
  icon: 'health', color: '#c2185b', lane: 'ai-eval', group: 'ai-eval', prefix: 'metric', docs: 'vertex_ai_evaluation_metric',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [
    displayName,
    json('metric', { pt: 'Definição (JSON, camelCase)', en: 'Definition (JSON, camelCase)' }, { help: { pt: 'Formato do recurso Metric da API, ex.: {"pointwiseMetricSpec": {...}} ou {"llmBasedMetricSpec": {...}}.', en: 'Metric resource format of the API, e.g. {"pointwiseMetricSpec": {...}} or {"llmBasedMetricSpec": {...}}.' }, default: '{"pointwiseMetricSpec":{"metricPromptTemplate":"Rate how helpful the response is from 1 to 5.\\nPrompt: {prompt}\\nResponse: {response}"}}' }),
    description,
    gcsField('gcs_uri', { pt: 'Ou definição no Cloud Storage', en: 'Or definition in Cloud Storage' }, { autoLink: false, advanced: true }),
    vertexRegion(true),
    labelsField,
    advProject,
  ],
  outputs: [{ name: 'name', expr: 'name', description: { pt: 'Nome completo da métrica', en: 'Full metric name' } }],
  summary: (v) => { try { return Object.keys(JSON.parse(String(v.metric)))[0] ?? '—' } catch { return v.gcs_uri ? 'gcs' : '—' } },
  validate: (v) => {
    const out = jsonIssues('metric', v.metric, true)
    if (!v.metric === !v.gcs_uri) out.push({ severity: 'error', path: 'metric', msg: { pt: 'Defina a métrica em JSON OU no Cloud Storage.', en: 'Define the metric as JSON OR in Cloud Storage.' } })
    return out
  },
  dependsOn: AI_API,
}

const evalResponse = (attr: string, label: StringField['label'], o: { list?: boolean; candidate?: string } = {}): FieldDef => ({
  attr, kind: 'block', label, max: o.list ? 8 : 1,
  fields: [
    { attr: 'candidate', kind: 'string', label: { pt: 'Candidato (modelo ou agente)', en: 'Candidate (model or agent)' }, required: true, default: o.candidate, placeholder: 'gemini-2.5-flash' },
    { attr: 'text', kind: 'string', label: { pt: 'Resposta', en: 'Response' }, multiline: true },
  ],
})

export const evaluationItem: ResourceDef = {
  type: 'google_vertex_ai_evaluation_item',
  label: { pt: 'Caso de avaliação', en: 'Evaluation case' },
  short: 'Eval case',
  description: { pt: 'Um prompt com a resposta esperada e as respostas dos candidatos, para comparar modelos ou versões.', en: 'A prompt with the expected answer and candidate answers, to compare models or versions.' },
  icon: 'record', color: '#ad1457', lane: 'ai-eval', group: 'ai-eval', prefix: 'eval_case', docs: 'vertex_ai_evaluation_item',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [
    displayName,
    { attr: 'evaluation_item_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['REQUEST', 'RESULT'], default: 'REQUEST', required: true },
    {
      attr: 'evaluation_request', kind: 'block', label: { pt: 'Caso', en: 'Case' }, max: 1,
      fields: [
        { attr: 'prompt', kind: 'block', label: { pt: 'Prompt', en: 'Prompt' }, min: 1, max: 1, fields: [{ attr: 'text', kind: 'string', label: { pt: 'Texto', en: 'Text' }, multiline: true, required: true }] },
        evalResponse('golden_response', { pt: 'Resposta esperada', en: 'Expected answer' }, { candidate: 'reference' }),
        evalResponse('candidate_responses', { pt: 'Resposta do candidato', en: 'Candidate answer' }, { list: true }),
      ],
    },
    gcsField('gcs_uri', { pt: 'Ou casos no Cloud Storage', en: 'Or cases in Cloud Storage' }, { autoLink: false, advanced: true }),
    vertexRegion(true),
    labelsField,
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.evaluation_item_type ?? 'REQUEST'),
  validate: (v) => (!first(v.evaluation_request) && !v.gcs_uri ? [{ severity: 'error', path: 'evaluation_request', msg: { pt: 'Defina o caso ou um arquivo no Cloud Storage.', en: 'Define the case or a Cloud Storage file.' } }] : []),
  dependsOn: AI_API,
}

export const onlineEvaluator: ResourceDef = {
  type: 'google_vertex_ai_online_evaluator',
  label: { pt: 'Monitor de qualidade (avaliação online)', en: 'Quality monitor (online evaluation)' },
  short: 'Online evaluator',
  description: { pt: 'Avalia periodicamente uma amostra das conversas de um agente em produção (traces do Cloud Observability) com as métricas escolhidas.', en: 'Periodically evaluates a sample of a production agent’s conversations (Cloud Observability traces) with the chosen metrics.' },
  icon: 'health', color: '#880e4f', lane: 'ai-eval', group: 'ai-eval', prefix: 'quality_monitor', docs: 'vertex_ai_online_evaluator',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: (v) => `${JSON.stringify(v.agent_resource ?? '')}|${String(v.display_name ?? '')}`,
  fields: [
    { attr: 'agent_resource', kind: 'string', label: { pt: 'Agente monitorado', en: 'Monitored agent' }, required: true, placeholder: 'projects/P/locations/us-central1/reasoningEngines/123', help: { pt: 'Nome do agente (Agent Runtime) cujos traces são avaliados. Não muda depois de criado.', en: 'Name of the agent (Agent Runtime) whose traces are evaluated. Immutable.' } },
    { ...displayName, required: false },
    {
      attr: 'cloud_observability', kind: 'block', label: { pt: 'Fonte (Cloud Observability)', en: 'Source (Cloud Observability)' }, min: 1, max: 1,
      fields: [
        { attr: 'open_telemetry', kind: 'block', label: { pt: 'OpenTelemetry', en: 'OpenTelemetry' }, min: 1, max: 1, fields: [{ attr: 'semconv_version', kind: 'string', label: { pt: 'Versão das convenções semânticas', en: 'Semantic conventions version' }, required: true, default: '1.39.0', pattern: { re: '^\\d+\\.\\d+\\.\\d+$', msg: { pt: 'Ex.: 1.39.0.', en: 'E.g. 1.39.0.' } } }] },
        { attr: 'trace_scope', kind: 'block', label: { pt: 'Avaliar cada trace', en: 'Evaluate each trace' }, max: 1, fields: [] },
        { attr: 'session_scope', kind: 'block', label: { pt: 'Avaliar a sessão inteira', en: 'Evaluate the whole session' }, max: 1, fields: [
          { attr: 'inactivity_trigger', kind: 'block', label: { pt: 'Encerrar sessão após inatividade', en: 'End session after inactivity' }, max: 1, fields: [{ attr: 'threshold', kind: 'string', label: { pt: 'Inatividade', en: 'Inactivity' }, required: true, default: '600s', pattern: DURATION }] },
        ] },
        { attr: 'trace_view', kind: 'string', label: { pt: 'Trace view', en: 'Trace view' }, advanced: true },
        { attr: 'log_view', kind: 'string', label: { pt: 'Log view', en: 'Log view' }, advanced: true },
      ],
    },
    {
      attr: 'config', kind: 'block', label: { pt: 'Amostragem', en: 'Sampling' }, min: 1, max: 1,
      fields: [
        { attr: 'random_sampling', kind: 'block', label: { pt: 'Aleatória', en: 'Random' }, min: 1, max: 1, fields: [{ attr: 'percentage', kind: 'number', label: { pt: 'Percentual', en: 'Percentage' }, required: true, default: 10, min: 1, max: 100, integer: true }] },
        { attr: 'max_evaluated_samples_per_run', kind: 'string', label: { pt: 'Máximo por execução (0 = sem limite)', en: 'Max per run (0 = no limit)' }, pattern: DIGITS },
      ],
    },
    {
      attr: 'metric_sources', kind: 'block', label: { pt: 'Métrica', en: 'Metric' }, min: 1,
      fields: [
        { attr: 'metric_resource_name', kind: 'string', label: { pt: 'Métrica deste módulo', en: 'Metric of this module' }, ref: { targets: ['google_vertex_ai_evaluation_metric'], output: 'name' }, autoLink: true },
        json('metric', { pt: 'Ou métrica inline (JSON)', en: 'Or inline metric (JSON)' }, { placeholder: '{"predefinedMetricSpec":{"metricSpecName":"..."}}' }),
      ],
    },
    vertexRegion(),
    advProject,
  ],
  outputs: [],
  summary: (v) => `${String(first(first(v.config)?.random_sampling)?.percentage ?? '?')}% · ${((v.metric_sources as BlockItem[] | undefined) ?? []).length} metric(s)`,
  validate: (v) => {
    const out: Out = []
    const co = first(v.cloud_observability)
    const scopes = ((co?.trace_scope as BlockItem[] | undefined)?.length ? 1 : 0) + ((co?.session_scope as BlockItem[] | undefined)?.length ? 1 : 0)
    if (co && scopes !== 1) out.push({ severity: 'error', path: 'cloud_observability.0.trace_scope', msg: { pt: 'Escolha avaliar cada trace OU a sessão inteira.', en: 'Choose to evaluate each trace OR the whole session.' } })
    ;((v.metric_sources as BlockItem[] | undefined) ?? []).forEach((m, i) => {
      if (!m.metric === !m.metric_resource_name) out.push({ severity: 'error', path: `metric_sources.${i}.metric_resource_name`, msg: { pt: 'Use uma métrica do módulo OU uma métrica inline.', en: 'Use a module metric OR an inline metric.' } })
      out.push(...jsonIssues(`metric_sources.${i}.metric`, m.metric, true))
    })
    return out
  },
  dependsOn: AI_API,
}

// ------------------------------------------------------------------ Colab Enterprise and Workbench

const notebookSource: FieldDef[] = [
  { attr: 'gcs_notebook_source', kind: 'block', label: { pt: 'Notebook no Cloud Storage', en: 'Notebook in Cloud Storage' }, max: 1, fields: [gcsField('uri', { pt: 'Arquivo .ipynb', en: '.ipynb file' }, { required: true, autoLink: false, placeholder: 'gs://my-bucket/notebooks/train.ipynb' })] },
]
const templateRef = (attr: string, required = false): StringField => ({ attr, kind: 'string', label: { pt: 'Modelo de runtime', en: 'Runtime template' }, required, ref: { targets: ['google_colab_runtime_template'], output: 'id' }, autoLink: true, placeholder: 'projects/P/locations/R/notebookRuntimeTemplates/ID' })

export const colabTemplate: ResourceDef = {
  type: 'google_colab_runtime_template',
  label: { pt: 'Modelo de runtime do Colab Enterprise', en: 'Colab Enterprise runtime template' },
  short: 'Colab template',
  description: { pt: 'Define máquina, GPU, rede, desligamento por inatividade e imagem dos notebooks do Colab Enterprise.', en: 'Defines machine, GPU, network, idle shutdown and image of Colab Enterprise notebooks.' },
  icon: 'template', color: '#f9a825', lane: 'nb-template', group: 'notebooks', prefix: 'colab_template', docs: 'colab_runtime_template',
  nameAttrs: ['display_name', 'name'], autoName: (b) => slug(b, 63), uniqueKey: (v) => `${regionOf(v.location)}|${String(v.name ?? v.display_name ?? '')}`,
  fields: [
    displayName,
    { attr: 'name', kind: 'string', label: { pt: 'ID', en: 'ID' }, pattern: RESOURCE_ID },
    location(),
    machineSpec(undefined, 'e2-standard-4'),
    { attr: 'idle_shutdown_config', kind: 'block', label: { pt: 'Desligar por inatividade', en: 'Idle shutdown' }, max: 1, fields: [{ attr: 'idle_timeout', kind: 'string', label: { pt: 'Depois de', en: 'After' }, default: '3600s', pattern: DURATION }] },
    { attr: 'network_spec', kind: 'block', label: { pt: 'Rede', en: 'Network' }, max: 1, fields: [
      networkRef(),
      subnetRef(),
      { attr: 'enable_internet_access', kind: 'bool', label: { pt: 'Acesso à internet', en: 'Internet access' } },
    ] },
    { attr: 'data_persistent_disk_spec', kind: 'block', label: { pt: 'Disco de dados', en: 'Data disk' }, max: 1, advanced: true, fields: [
      { attr: 'disk_type', kind: 'string', label: { pt: 'Tipo', en: 'Type' }, suggestions: ['pd-standard', 'pd-ssd', 'pd-balanced'] },
      { attr: 'disk_size_gb', kind: 'string', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, pattern: DIGITS },
    ] },
    { attr: 'software_config', kind: 'block', label: { pt: 'Software', en: 'Software' }, max: 1, advanced: true, fields: [
      { attr: 'colab_image', kind: 'block', label: { pt: 'Imagem do Colab', en: 'Colab image' }, max: 1, fields: [{ attr: 'release_name', kind: 'string', label: { pt: 'Versão', en: 'Release' }, placeholder: 'py311' }] },
      { attr: 'post_startup_script_config', kind: 'block', label: { pt: 'Script pós-inicialização', en: 'Post-startup script' }, max: 1, fields: [
        { attr: 'post_startup_script', kind: 'string', label: { pt: 'Script', en: 'Script' }, multiline: true },
        { attr: 'post_startup_script_behavior', kind: 'enum', label: { pt: 'Quando rodar', en: 'When to run' }, options: ['RUN_ONCE', 'RUN_EVERY_START', 'DOWNLOAD_AND_RUN_EVERY_START'] },
      ] },
      { attr: 'env', kind: 'block', label: { pt: 'Variável de ambiente', en: 'Environment variable' }, fields: [
        { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' } },
        { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' } },
      ] },
    ] },
    { attr: 'euc_config', kind: 'block', label: { pt: 'Credenciais do usuário final', en: 'End-user credentials' }, max: 1, advanced: true, fields: [{ attr: 'euc_disabled', kind: 'bool', label: { pt: 'Desativar (usar conta de serviço)', en: 'Disable (use a service account)' } }] },
    { attr: 'shielded_vm_config', kind: 'block', label: { pt: 'VM protegida', en: 'Shielded VM' }, max: 1, advanced: true, fields: [{ attr: 'enable_secure_boot', kind: 'bool', label: { pt: 'Secure Boot', en: 'Secure Boot' }, default: true }] },
    { attr: 'network_tags', kind: 'list', label: { pt: 'Tags de rede', en: 'Network tags' }, advanced: true },
    description,
    labelsField,
    advProject,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'Nome completo do modelo de runtime', en: 'Full runtime template name' } }],
  summary: (v) => String(first(v.machine_spec)?.machine_type ?? 'e2-standard-4'),
  validate: (v) => {
    const out = machineIssues('machine_spec.0', first(v.machine_spec))
    if (!first(v.idle_shutdown_config)) out.push({ severity: 'warning', path: 'idle_shutdown_config', msg: { pt: 'Sem desligamento por inatividade o runtime fica ligado (e cobrando).', en: 'Without idle shutdown the runtime keeps running (and billing).' } })
    if (first(v.network_spec)?.enable_internet_access === true) out.push({ severity: 'warning', path: 'network_spec.0.enable_internet_access', msg: { pt: 'Notebooks com internet podem vazar dados; prefira acesso privado.', en: 'Notebooks with internet access can leak data; prefer private access.' } })
    return out
  },
  dependsOn: AI_API,
}

export const colabRuntime: ResourceDef = {
  type: 'google_colab_runtime',
  label: { pt: 'Runtime do Colab Enterprise', en: 'Colab Enterprise runtime' },
  short: 'Colab runtime',
  description: { pt: 'Runtime atribuído a um usuário, criado a partir de um modelo.', en: 'Runtime assigned to a user, created from a template.' },
  icon: 'vm', color: '#fbc02d', lane: 'notebook', group: 'notebooks', prefix: 'colab_runtime', docs: 'colab_runtime',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: (v) => `${regionOf(v.location)}|${String(v.name ?? v.display_name ?? '')}`,
  fields: [
    displayName,
    { attr: 'runtime_user', kind: 'string', label: { pt: 'Usuário', en: 'User' }, required: true, placeholder: 'ana@example.com', pattern: { re: '^\\S+@\\S+$', msg: { pt: 'E-mail do usuário.', en: 'User email.' } } },
    { attr: 'notebook_runtime_template_ref', kind: 'block', label: { pt: 'Modelo', en: 'Template' }, min: 1, max: 1, fields: [templateRef('notebook_runtime_template', true)] },
    location(),
    { attr: 'desired_state', kind: 'enum', label: { pt: 'Estado', en: 'State' }, options: ['RUNNING', 'STOPPED'], default: 'STOPPED' },
    { attr: 'auto_upgrade', kind: 'bool', label: { pt: 'Atualizar automaticamente', en: 'Auto-upgrade' }, advanced: true },
    { attr: 'name', kind: 'string', label: { pt: 'ID', en: 'ID' }, pattern: RESOURCE_ID, advanced: true },
    description,
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.runtime_user ?? '—'),
  validate: (v, ctx) => sameRegionAs('location', v.location, ctx, first(v.notebook_runtime_template_ref)?.notebook_runtime_template),
}

export const colabExecution: ResourceDef = {
  type: 'google_colab_notebook_execution',
  label: { pt: 'Execução de notebook', en: 'Notebook execution' },
  short: 'Notebook run',
  description: { pt: 'Roda um notebook uma vez, no apply, e grava o resultado no Cloud Storage.', en: 'Runs a notebook once, on apply, and writes the result to Cloud Storage.' },
  icon: 'job', color: '#f57f17', lane: 'notebook', group: 'notebooks', prefix: 'notebook_run', docs: 'colab_notebook_execution',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [
    displayName,
    ...notebookSource,
    { attr: 'direct_notebook_source', kind: 'block', label: { pt: 'Ou conteúdo do notebook', en: 'Or notebook content' }, max: 1, advanced: true, fields: [{ attr: 'content', kind: 'string', label: { pt: 'JSON do .ipynb', en: '.ipynb JSON' }, required: true, multiline: true }] },
    templateRef('notebook_runtime_template_resource_name'),
    gcsField('gcs_output_uri', { pt: 'Saída', en: 'Output' }, { required: true }),
    saEmail(),
    { attr: 'execution_user', kind: 'string', label: { pt: 'Ou executar como usuário', en: 'Or run as user' }, advanced: true },
    { attr: 'execution_timeout', kind: 'string', label: { pt: 'Tempo máximo', en: 'Timeout' }, default: '3600s', pattern: DURATION },
    location(),
    { attr: 'notebook_execution_job_id', kind: 'string', label: { pt: 'ID', en: 'ID' }, pattern: RESOURCE_ID, advanced: true },
    advProject,
  ],
  outputs: [],
  summary: (v) => String(first(v.gcs_notebook_source)?.uri ?? '—').replace(/^gs:\/\/[^/]+\//, ''),
  validate: (v) => {
    const out: Out = []
    const n = (first(v.gcs_notebook_source) ? 1 : 0) + (first(v.direct_notebook_source) ? 1 : 0)
    if (n !== 1) out.push({ severity: 'error', path: 'gcs_notebook_source', msg: { pt: 'Use exatamente uma fonte do notebook.', en: 'Use exactly one notebook source.' } })
    if (!!v.service_account === !!v.execution_user) out.push({ severity: 'error', path: 'service_account', msg: { pt: 'Execute como conta de serviço OU como usuário.', en: 'Run as a service account OR as a user.' } })
    if (!v.notebook_runtime_template_resource_name) out.push({ severity: 'error', path: 'notebook_runtime_template_resource_name', msg: { pt: 'Escolha o modelo de runtime.', en: 'Choose the runtime template.' } })
    return out
  },
  dependsOn: AI_API,
}

export const colabSchedule: ResourceDef = {
  type: 'google_colab_schedule',
  label: { pt: 'Agendamento de notebook', en: 'Notebook schedule' },
  short: 'Notebook schedule',
  description: { pt: 'Roda um notebook periodicamente (cron), ex.: retreino ou relatório diário.', en: 'Runs a notebook periodically (cron), e.g. retraining or a daily report.' },
  icon: 'event', color: '#ff8f00', lane: 'notebook', group: 'notebooks', prefix: 'notebook_schedule', docs: 'colab_schedule',
  nameAttrs: ['display_name'], autoName: (b) => slug(b, 128), uniqueKey: sameConfig,
  fields: [
    displayName,
    { attr: 'cron', kind: 'string', label: { pt: 'Agenda (cron)', en: 'Schedule (cron)' }, required: true, default: 'TZ=America/Sao_Paulo 0 6 * * *', help: { pt: 'Prefixe TZ=… para o fuso.', en: 'Prefix TZ=… for the time zone.' } },
    { attr: 'max_concurrent_run_count', kind: 'string', label: { pt: 'Execuções simultâneas', en: 'Concurrent runs' }, required: true, default: '1', pattern: DIGITS },
    {
      attr: 'create_notebook_execution_job_request', kind: 'block', label: { pt: 'Execução', en: 'Execution' }, min: 1, max: 1,
      fields: [{
        attr: 'notebook_execution_job', kind: 'block', label: { pt: 'Job', en: 'Job' }, min: 1, max: 1,
        fields: [
          displayName,
          ...notebookSource,
          templateRef('notebook_runtime_template_resource_name'),
          gcsField('gcs_output_uri', { pt: 'Saída', en: 'Output' }, { required: true }),
          saEmail(),
          { attr: 'execution_timeout', kind: 'string', label: { pt: 'Tempo máximo', en: 'Timeout' }, default: '3600s', pattern: DURATION },
        ],
      }],
    },
    { attr: 'allow_queueing', kind: 'bool', label: { pt: 'Enfileirar se já estiver rodando', en: 'Queue if already running' }, advanced: true },
    { attr: 'max_run_count', kind: 'string', label: { pt: 'Máximo de execuções', en: 'Max runs' }, pattern: DIGITS, advanced: true },
    { attr: 'desired_state', kind: 'enum', label: { pt: 'Estado', en: 'State' }, options: ['ACTIVE', 'PAUSED'], advanced: true },
    location(),
    advProject,
  ],
  outputs: [],
  summary: (v) => String(v.cron ?? '—'),
  validate: (v) => {
    const job = first(first(v.create_notebook_execution_job_request)?.notebook_execution_job)
    const out: Out = []
    if (job && !first(job.gcs_notebook_source)) out.push({ severity: 'error', path: 'create_notebook_execution_job_request.0.notebook_execution_job.0.gcs_notebook_source', msg: { pt: 'Informe o notebook a executar.', en: 'Set the notebook to run.' } })
    if (job && !job.service_account) out.push({ severity: 'error', path: 'create_notebook_execution_job_request.0.notebook_execution_job.0.service_account', msg: { pt: 'Agendamentos rodam como conta de serviço.', en: 'Schedules run as a service account.' } })
    if (job && !job.notebook_runtime_template_resource_name) out.push({ severity: 'error', path: 'create_notebook_execution_job_request.0.notebook_execution_job.0.notebook_runtime_template_resource_name', msg: { pt: 'Escolha o modelo de runtime.', en: 'Choose the runtime template.' } })
    return out
  },
  dependsOn: AI_API,
}

const ZONES = ['us-central1-a', 'us-central1-b', 'southamerica-east1-a', 'europe-west4-a', 'asia-southeast1-b']

export const workbench: ResourceDef = {
  type: 'google_workbench_instance',
  label: { pt: 'Instância do Workbench', en: 'Workbench instance' },
  short: 'Workbench',
  description: { pt: 'JupyterLab gerenciado numa VM do Compute Engine, com GPU opcional, rede privada e conta de serviço.', en: 'Managed JupyterLab on a Compute Engine VM, with optional GPU, private network and service account.' },
  icon: 'vm', color: '#e65100', lane: 'notebook', group: 'notebooks', prefix: 'workbench', docs: 'workbench_instance',
  autoName: (b) => slug(b, 63), uniqueKey: (v) => `${String(v.location ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: RESOURCE_ID },
    { attr: 'location', kind: 'string', label: { pt: 'Zona', en: 'Zone' }, required: true, default: { $var: 'zone' }, vars: ['zone'], suggestions: ZONES },
    {
      attr: 'gce_setup', kind: 'block', label: { pt: 'VM', en: 'VM' }, max: 1,
      fields: [
        { attr: 'machine_type', kind: 'string', label: { pt: 'Tipo de máquina', en: 'Machine type' }, default: 'e2-standard-4', suggestions: ['e2-standard-4', 'n1-standard-8', 'g2-standard-8', 'a2-highgpu-1g'] },
        { attr: 'accelerator_configs', kind: 'block', label: { pt: 'GPU', en: 'GPU' }, max: 4, fields: [
          { attr: 'type', kind: 'string', label: { pt: 'Tipo', en: 'Type' }, suggestions: ['NVIDIA_TESLA_T4', 'NVIDIA_L4', 'NVIDIA_TESLA_A100', 'NVIDIA_A100_80GB'] },
          { attr: 'core_count', kind: 'string', label: { pt: 'Quantidade', en: 'Count' }, default: '1', pattern: DIGITS },
        ] },
        { attr: 'disable_public_ip', kind: 'bool', label: { pt: 'Sem IP público', en: 'No public IP' }, default: true },
        { attr: 'network_interfaces', kind: 'block', label: { pt: 'Rede', en: 'Network' }, max: 1, fields: [
          networkRef(),
          subnetRef('subnet'),
          { attr: 'nic_type', kind: 'enum', label: { pt: 'Placa de rede', en: 'NIC type' }, options: ['VIRTIO_NET', 'GVNIC'], advanced: true },
        ] },
        { attr: 'service_accounts', kind: 'block', label: { pt: 'Conta de serviço', en: 'Service account' }, max: 1, fields: [saEmail('email')] },
        { attr: 'boot_disk', kind: 'block', label: { pt: 'Disco de boot', en: 'Boot disk' }, max: 1, advanced: true, fields: [
          { attr: 'disk_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['PD_STANDARD', 'PD_SSD', 'PD_BALANCED', 'PD_EXTREME'] },
          { attr: 'disk_size_gb', kind: 'string', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, pattern: DIGITS },
        ] },
        { attr: 'data_disks', kind: 'block', label: { pt: 'Disco de dados', en: 'Data disk' }, max: 1, advanced: true, fields: [
          { attr: 'disk_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['PD_STANDARD', 'PD_SSD', 'PD_BALANCED', 'PD_EXTREME'] },
          { attr: 'disk_size_gb', kind: 'string', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, pattern: DIGITS },
        ] },
        { attr: 'vm_image', kind: 'block', label: { pt: 'Imagem', en: 'Image' }, max: 1, advanced: true, fields: [
          { attr: 'project', kind: 'string', label: { pt: 'Projeto da imagem', en: 'Image project' }, default: 'cloud-notebooks-managed' },
          { attr: 'family', kind: 'string', label: { pt: 'Família', en: 'Family' }, default: 'workbench-instances' },
        ] },
        { attr: 'shielded_instance_config', kind: 'block', label: { pt: 'VM protegida', en: 'Shielded VM' }, max: 1, advanced: true, fields: [
          { attr: 'enable_secure_boot', kind: 'bool', label: { pt: 'Secure Boot', en: 'Secure Boot' }, default: true },
          { attr: 'enable_vtpm', kind: 'bool', label: { pt: 'vTPM', en: 'vTPM' }, default: true },
          { attr: 'enable_integrity_monitoring', kind: 'bool', label: { pt: 'Monitorar integridade', en: 'Integrity monitoring' }, default: true },
        ] },
        { attr: 'metadata', kind: 'map', label: { pt: 'Metadados', en: 'Metadata' }, help: { pt: 'Ex.: idle-timeout-seconds = 10800 desliga por inatividade.', en: 'E.g. idle-timeout-seconds = 10800 shuts down when idle.' }, default: { 'idle-timeout-seconds': '10800' } },
        { attr: 'tags', kind: 'list', label: { pt: 'Tags de rede', en: 'Network tags' }, advanced: true },
      ],
    },
    { attr: 'instance_owners', kind: 'list', label: { pt: 'Dono (usuário único)', en: 'Owner (single user)' }, help: { pt: 'Só esse usuário acessa o JupyterLab. Não muda depois de criado.', en: 'Only this user can open JupyterLab. Immutable.' }, itemPattern: { re: '^\\S+@\\S+$', msg: { pt: 'E-mail.', en: 'Email.' } } },
    { attr: 'disable_proxy_access', kind: 'bool', label: { pt: 'Desativar acesso pelo proxy', en: 'Disable proxy access' }, advanced: true },
    { attr: 'enable_deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, advanced: true },
    { attr: 'desired_state', kind: 'enum', label: { pt: 'Estado', en: 'State' }, options: ['ACTIVE', 'STOPPED'], advanced: true },
    labelsField,
    advProject,
  ],
  outputs: [{ name: 'proxy_uri', expr: 'proxy_uri', description: { pt: 'URL do JupyterLab', en: 'JupyterLab URL' } }],
  summary: (v) => String(first(v.gce_setup)?.machine_type ?? 'e2-standard-4'),
  validate: (v) => {
    const out: Out = []
    const g = first(v.gce_setup)
    const accel = first(g?.accelerator_configs)
    if (accel && typeof g?.machine_type === 'string' && /^(e2|n2|c3)-/.test(g.machine_type)) out.push({ severity: 'error', path: 'gce_setup.0.machine_type', msg: { pt: `${g.machine_type} não aceita GPU; use n1-, g2- ou a2-.`, en: `${g.machine_type} takes no GPU; use n1-, g2- or a2-.` } })
    if (g?.disable_public_ip !== true) out.push({ severity: 'warning', path: 'gce_setup.0.disable_public_ip', msg: { pt: 'Instância com IP público; prefira sem IP e acesso pelo proxy.', en: 'Instance with a public IP; prefer no IP and proxy access.' } })
    if (g?.disable_public_ip === true && !first(g.network_interfaces)) out.push({ severity: 'warning', path: 'gce_setup.0.network_interfaces', msg: { pt: 'Sem IP público, escolha uma sub-rede com Cloud NAT ou Private Google Access.', en: 'Without a public IP, pick a subnet with Cloud NAT or Private Google Access.' } })
    return out
  },
  dependsOn: needsApi('notebooks.googleapis.com'),
}
