import { isRef, isRefList, isVar, type BlockItem, type FieldDef, type Issue, type Pattern, type ResourceDef, type StringField, type ValidateCtx, type Values } from '../types'
import { labelsField, projectField, regionField, target } from './common'
import { overlaps, parseCidr } from '../../core/cidr'

const HELLO = 'us-docker.pkg.dev/cloudrun/container/hello'
const RUN_NAME: Pattern = { re: '^[a-z]([-a-z0-9]{0,47}[a-z0-9])?$', msg: { pt: 'Até 49 caracteres: minúsculas, números e hífens, começando com letra.', en: 'Up to 49 characters: lowercase letters, digits and hyphens, starting with a letter.' } }
const DURATION_S: Pattern = { re: '^\\d+s$', msg: { pt: 'Segundos com "s", ex.: 300s.', en: 'Seconds with "s", e.g. 300s.' } }
const seconds = (v: unknown) => (typeof v === 'string' && /^\d+s$/.test(v) ? Number(v.slice(0, -1)) : undefined)
const slug = (base: string, max: number) => base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, max).replace(/-+$/, '')

const locationField: StringField = { ...regionField, attr: 'location', required: true }
const serviceAccountEmail = (attr: string): StringField => ({
  attr,
  kind: 'string',
  label: { pt: 'Conta de serviço', en: 'Service account' },
  help: { pt: 'Conta de serviço deste módulo ou e-mail. Vazio = conta padrão do Compute Engine (ampla demais).', en: 'A service account of this module or an email. Empty = Compute Engine default account (too broad).' },
  placeholder: 'app@project.iam.gserviceaccount.com',
  ref: { targets: ['google_service_account'], output: 'email' },
  autoLink: true,
  pattern: { re: '^\\S+@\\S+\\.iam\\.gserviceaccount\\.com$|^\\S+@developer\\.gserviceaccount\\.com$', msg: { pt: 'E-mail de conta de serviço.', en: 'Service account email.' } },
})

// ------------------------------------------------------------------ shared container/template fields

const containers = (withPorts: boolean): FieldDef => ({
  attr: 'containers',
  kind: 'block',
  label: { pt: 'Contêiner', en: 'Container' },
  min: 1,
  max: 10,
  fields: [
    { attr: 'image', kind: 'string', label: { pt: 'Imagem', en: 'Image' }, help: { pt: 'Ex.: REGIÃO-docker.pkg.dev/PROJETO/REPO/app:tag', en: 'E.g. REGION-docker.pkg.dev/PROJECT/REPO/app:tag' }, required: true, default: HELLO, suggestions: [HELLO, 'us-docker.pkg.dev/cloudrun/container/job'] },
    { attr: 'args', kind: 'list', label: { pt: 'Argumentos', en: 'Arguments' }, advanced: true },
    { attr: 'command', kind: 'list', label: { pt: 'Comando (entrypoint)', en: 'Command (entrypoint)' }, advanced: true },
    {
      attr: 'env',
      kind: 'block',
      label: { pt: 'Variáveis de ambiente', en: 'Environment variables' },
      fields: [
        { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[A-Za-z_][A-Za-z0-9_]*$', msg: { pt: 'Letras, números e _.', en: 'Letters, digits and _.' } } },
        { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' } },
        {
          attr: 'value_source', kind: 'block', label: { pt: 'Do Secret Manager', en: 'From Secret Manager' }, max: 1, advanced: true,
          fields: [{ attr: 'secret_key_ref', kind: 'block', label: { pt: 'Secret', en: 'Secret' }, min: 1, max: 1, fields: [
            { attr: 'secret', kind: 'string', label: { pt: 'Nome do secret', en: 'Secret name' }, required: true },
            { attr: 'version', kind: 'string', label: { pt: 'Versão', en: 'Version' }, default: 'latest', required: true },
          ] }],
        },
      ],
    },
    {
      attr: 'resources', kind: 'block', label: { pt: 'Recursos', en: 'Resources' }, max: 1,
      fields: [
        { attr: 'limits', kind: 'map', label: { pt: 'Limites', en: 'Limits' }, help: { pt: 'cpu = "1", memory = "512Mi".', en: 'cpu = "1", memory = "512Mi".' }, default: { cpu: '1', memory: '512Mi' } },
        ...(withPorts ? [
          { attr: 'cpu_idle', kind: 'bool', label: { pt: 'CPU só durante requisições', en: 'CPU only during requests' }, help: { pt: 'Desligado = CPU sempre alocada (cobrança por instância).', en: 'Off = CPU always allocated (instance-based billing).' }, default: true } as FieldDef,
          { attr: 'startup_cpu_boost', kind: 'bool', label: { pt: 'CPU extra na inicialização', en: 'Startup CPU boost' } } as FieldDef,
        ] : []),
      ],
    },
    ...(withPorts ? [{ attr: 'ports', kind: 'block', label: { pt: 'Porta', en: 'Port' }, max: 1, fields: [{ attr: 'container_port', kind: 'number', label: { pt: 'Porta do contêiner', en: 'Container port' }, min: 1, max: 65535, integer: true, default: 8080 }] } as FieldDef] : []),
    {
      attr: 'volume_mounts', kind: 'block', label: { pt: 'Volumes montados', en: 'Volume mounts' }, advanced: true,
      fields: [
        { attr: 'name', kind: 'string', label: { pt: 'Volume', en: 'Volume' }, required: true },
        { attr: 'mount_path', kind: 'string', label: { pt: 'Caminho', en: 'Path' }, required: true, placeholder: '/cloudsql' },
      ],
    },
  ],
})

const volumes: FieldDef = {
  attr: 'volumes',
  kind: 'block',
  label: { pt: 'Volumes', en: 'Volumes' },
  advanced: true,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, default: 'cloudsql' },
    { attr: 'cloud_sql_instance', kind: 'block', label: { pt: 'Cloud SQL (socket Unix)', en: 'Cloud SQL (Unix socket)' }, max: 1, fields: [
      { attr: 'instances', kind: 'refs', label: { pt: 'Instâncias', en: 'Instances' }, targets: ['google_sql_database_instance'], output: 'connection_name', literal: { re: '^[a-z0-9:.-]+:[a-z0-9-]+:[a-z0-9-]+$', msg: { pt: 'Use projeto:região:instância.', en: 'Use project:region:instance.' } } },
    ] },
    { attr: 'gcs', kind: 'block', label: { pt: 'Bucket do Cloud Storage', en: 'Cloud Storage bucket' }, max: 1, fields: [
      { attr: 'bucket', kind: 'string', label: { pt: 'Bucket', en: 'Bucket' }, required: true, ref: { targets: ['google_storage_bucket'], output: 'name' } },
      { attr: 'read_only', kind: 'bool', label: { pt: 'Só leitura', en: 'Read only' } },
    ] },
  ],
}

const vpcAccess: FieldDef = {
  attr: 'vpc_access',
  kind: 'block',
  label: { pt: 'Saída pela VPC', en: 'VPC egress' },
  help: { pt: 'Para alcançar Cloud SQL, Redis ou VMs por IP privado. Prefira direct VPC egress (sem conector).', en: 'To reach Cloud SQL, Redis or VMs over private IP. Prefer direct VPC egress (no connector).' },
  max: 1,
  fields: [
    { attr: 'network_interfaces', kind: 'block', label: { pt: 'Direct VPC egress', en: 'Direct VPC egress' }, max: 1, fields: [
      { attr: 'subnetwork', kind: 'ref', label: { pt: 'Sub-rede', en: 'Subnetwork' }, targets: ['google_compute_subnetwork'], output: 'id', autoLink: true },
      { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id' },
      { attr: 'tags', kind: 'list', label: { pt: 'Tags de rede', en: 'Network tags' } },
    ] },
    { attr: 'connector', kind: 'string', label: { pt: 'Conector de acesso VPC', en: 'VPC access connector' }, help: { pt: 'Alternativa ao direct VPC egress.', en: 'Alternative to direct VPC egress.' }, ref: { targets: ['google_vpc_access_connector'], output: 'id' }, advanced: true },
    { attr: 'egress', kind: 'enum', label: { pt: 'Tráfego pela VPC', en: 'Traffic through the VPC' }, help: { pt: 'ALL_TRAFFIC também manda a internet pela VPC (útil com Cloud NAT e IP fixo).', en: 'ALL_TRAFFIC also sends internet traffic through the VPC (useful with Cloud NAT and a fixed IP).' }, options: ['PRIVATE_RANGES_ONLY', 'ALL_TRAFFIC'], default: 'PRIVATE_RANGES_ONLY' },
  ],
}

/** Checks shared by services and jobs on their (inner) template. */
function checkTemplate(t: BlockItem | undefined, prefix: string, ctx: ValidateCtx, region: unknown, out: Omit<Issue, 'resource'>[]) {
  if (!t) return
  const vols = ((t.volumes as BlockItem[] | undefined) ?? [])
  const volNames = vols.map((x) => x.name)
  if (new Set(volNames).size !== volNames.length) out.push({ severity: 'error', path: `${prefix}.volumes`, msg: { pt: 'Nomes de volume repetidos.', en: 'Duplicate volume names.' } })
  vols.forEach((vol, i) => {
    const kinds = ['cloud_sql_instance', 'gcs'].filter((k) => (vol[k] as BlockItem[] | undefined)?.length)
    if (kinds.length !== 1) out.push({ severity: 'error', path: `${prefix}.volumes.${i}`, msg: { pt: 'Cada volume é de um tipo: Cloud SQL ou bucket.', en: 'Each volume has one type: Cloud SQL or bucket.' } })
    if ((vol.gcs as BlockItem[] | undefined)?.length && t.execution_environment === 'EXECUTION_ENVIRONMENT_GEN1') out.push({ severity: 'error', path: `${prefix}.execution_environment`, msg: { pt: 'Volumes de bucket exigem o ambiente GEN2.', en: 'Bucket volumes require the GEN2 environment.' } })
    const inst = ((vol.cloud_sql_instance as BlockItem[] | undefined)?.[0]?.instances)
    for (const ref of isRefList(inst) ? inst.filter(isRef) : []) {
      const sql = target(ctx, ref)
      const r = sql?.values.region
      if (sql && typeof r === 'string' && typeof region === 'string' && r !== region) out.push({ severity: 'warning', path: `${prefix}.volumes.${i}.cloud_sql_instance`, msg: { pt: `${sql.name} está em ${r}; conexões entre regiões têm mais latência.`, en: `${sql.name} is in ${r}; cross-region connections add latency.` } })
    }
  })
  const cs = (t.containers as BlockItem[] | undefined) ?? []
  cs.forEach((c, i) => {
    for (const m of (c.volume_mounts as BlockItem[] | undefined) ?? []) {
      if (!volNames.includes(m.name)) out.push({ severity: 'error', path: `${prefix}.containers.${i}.volume_mounts`, msg: { pt: `Volume "${String(m.name)}" não existe.`, en: `Volume "${String(m.name)}" does not exist.` } })
    }
    const names = ((c.env as BlockItem[] | undefined) ?? []).map((e) => e.name)
    if (new Set(names).size !== names.length) out.push({ severity: 'error', path: `${prefix}.containers.${i}.env`, msg: { pt: 'Variáveis de ambiente repetidas.', en: 'Duplicate environment variables.' } })
    ;((c.env as BlockItem[] | undefined) ?? []).forEach((e, j) => {
      if (e.value !== undefined && (e.value_source as BlockItem[] | undefined)?.length) out.push({ severity: 'error', path: `${prefix}.containers.${i}.env.${j}.value`, msg: { pt: 'Use valor ou secret, não os dois.', en: 'Use a value or a secret, not both.' } })
      if (typeof e.name === 'string' && /(PASSWORD|SECRET|TOKEN|API_KEY)/i.test(e.name) && typeof e.value === 'string' && e.value) out.push({ severity: 'warning', path: `${prefix}.containers.${i}.env.${j}.value`, msg: { pt: 'Parece um segredo em texto; use o Secret Manager.', en: 'Looks like a plain-text secret; use Secret Manager.' } })
    })
    const mem = ((c.resources as BlockItem[] | undefined)?.[0]?.limits as Record<string, string> | undefined)?.memory
    if (mem && !/^\d+(Mi|Gi)$/.test(mem)) out.push({ severity: 'error', path: `${prefix}.containers.${i}.resources`, msg: { pt: 'Memória em Mi ou Gi, ex.: 512Mi.', en: 'Memory in Mi or Gi, e.g. 512Mi.' } })
  })
  const ports = cs.filter((c) => (c.ports as BlockItem[] | undefined)?.length).length
  if (cs.length > 1 && ports !== 1) out.push({ severity: 'error', path: `${prefix}.containers`, msg: { pt: 'Com vários contêineres, exatamente um expõe a porta (o de entrada).', en: 'With several containers, exactly one exposes the port (the ingress one).' } })
  const vpc = (t.vpc_access as BlockItem[] | undefined)?.[0]
  if (vpc) {
    const ni = (vpc.network_interfaces as BlockItem[] | undefined)?.[0]
    const direct = !!ni && (isRef(ni.subnetwork) || isRef(ni.network))
    const connector = vpc.connector !== undefined
    if (direct === connector) out.push({ severity: 'error', path: `${prefix}.vpc_access`, msg: { pt: 'Use direct VPC egress (sub-rede) ou conector, exatamente um.', en: 'Use direct VPC egress (subnetwork) or a connector, exactly one.' } })
    const sub = target(ctx, ni?.subnetwork)
    if (sub && typeof sub.values.region === 'string' && typeof region === 'string' && sub.values.region !== region) out.push({ severity: 'error', path: `${prefix}.vpc_access.0.network_interfaces.0.subnetwork`, msg: { pt: `A sub-rede ${sub.name} está em outra região.`, en: `Subnetwork ${sub.name} is in another region.` } })
  }
  const sa = t.service_account
  if (sa === undefined) out.push({ severity: 'warning', path: `${prefix}.service_account`, msg: { pt: 'Sem conta de serviço é usada a conta padrão do Compute Engine; crie uma dedicada.', en: 'Without a service account the Compute Engine default account is used; create a dedicated one.' } })
}

// ------------------------------------------------------------------ Cloud Run service

export const runService: ResourceDef = {
  type: 'google_cloud_run_v2_service',
  label: { pt: 'Serviço do Cloud Run', en: 'Cloud Run service' },
  short: 'Cloud Run',
  description: { pt: 'Contêiner HTTP serverless com escala automática (até zero).', en: 'Serverless HTTP container with automatic scaling (down to zero).' },
  icon: 'run',
  color: '#4285f4',
  lane: 'serverless',
  group: 'serverless',
  prefix: 'run',
  docs: 'cloud_run_v2_service',
  autoName: (base) => slug(base, 49),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: RUN_NAME },
    locationField,
    { attr: 'ingress', kind: 'enum', label: { pt: 'Quem alcança o serviço', en: 'Who can reach the service' }, help: { pt: 'INTERNAL_ONLY = só a VPC e serviços do projeto. INTERNAL_LOAD_BALANCER = só via load balancer.', en: 'INTERNAL_ONLY = only the VPC and project services. INTERNAL_LOAD_BALANCER = only through a load balancer.' }, options: ['INGRESS_TRAFFIC_ALL', 'INGRESS_TRAFFIC_INTERNAL_ONLY', 'INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER'], default: 'INGRESS_TRAFFIC_ALL' },
    {
      attr: 'template',
      kind: 'block',
      label: { pt: 'Revisão', en: 'Revision' },
      min: 1,
      max: 1,
      fields: [
        containers(true),
        serviceAccountEmail('service_account'),
        { attr: 'scaling', kind: 'block', label: { pt: 'Escala', en: 'Scaling' }, max: 1, fields: [
          { attr: 'min_instance_count', kind: 'number', label: { pt: 'Mínimo de instâncias', en: 'Min instances' }, help: { pt: '> 0 evita partida a frio (cobra sempre).', en: '> 0 avoids cold starts (always billed).' }, min: 0, max: 1000, integer: true, default: 0 },
          { attr: 'max_instance_count', kind: 'number', label: { pt: 'Máximo de instâncias', en: 'Max instances' }, min: 1, max: 1000, integer: true, default: 10 },
        ] },
        { attr: 'max_instance_request_concurrency', kind: 'number', label: { pt: 'Requisições simultâneas por instância', en: 'Concurrent requests per instance' }, min: 1, max: 1000, integer: true, default: 80 },
        { attr: 'timeout', kind: 'string', label: { pt: 'Timeout da requisição', en: 'Request timeout' }, placeholder: '300s', pattern: DURATION_S },
        vpcAccess,
        volumes,
        { attr: 'execution_environment', kind: 'enum', label: { pt: 'Ambiente de execução', en: 'Execution environment' }, options: ['EXECUTION_ENVIRONMENT_GEN2', 'EXECUTION_ENVIRONMENT_GEN1'], advanced: true },
        { attr: 'session_affinity', kind: 'bool', label: { pt: 'Afinidade de sessão', en: 'Session affinity' }, advanced: true },
        { attr: 'labels', kind: 'map', label: { pt: 'Labels da revisão', en: 'Revision labels' }, advanced: true },
      ],
    },
    { attr: 'invoker_iam_disabled', kind: 'bool', label: { pt: 'Sem checagem de IAM (público)', en: 'Skip IAM check (public)' }, help: { pt: 'Qualquer pessoa na internet pode chamar. Prefira run.invoker para allUsers, que fica visível no IAM.', en: 'Anyone on the internet can call it. Prefer run.invoker for allUsers, which stays visible in IAM.' }, advanced: true },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão (Terraform)', en: 'Deletion protection (Terraform)' }, help: { pt: 'Padrão ligado: terraform destroy falha até desligar.', en: 'On by default: terraform destroy fails until turned off.' }, advanced: true },
    { attr: 'default_uri_disabled', kind: 'bool', label: { pt: 'Desligar a URL run.app', en: 'Disable the run.app URL' }, advanced: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'uri', expr: 'uri', description: { pt: 'URL do serviço', en: 'Service URL' } }],
  summary: (v) => {
    const t = (v.template as BlockItem[] | undefined)?.[0]
    const img = ((t?.containers as BlockItem[] | undefined)?.[0]?.image as string | undefined) ?? '—'
    const ingress = v.ingress === 'INGRESS_TRAFFIC_ALL' || v.ingress === undefined ? 'public' : 'internal'
    return `${ingress} · ${img.split('/').pop()}`
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const t = (v.template as BlockItem[] | undefined)?.[0]
    checkTemplate(t, 'template.0', ctx, v.location, out)
    const sc = (t?.scaling as BlockItem[] | undefined)?.[0]
    if (sc && typeof sc.min_instance_count === 'number' && typeof sc.max_instance_count === 'number' && sc.min_instance_count > sc.max_instance_count) out.push({ severity: 'error', path: 'template.0.scaling.0.max_instance_count', msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    const to = seconds(t?.timeout)
    if (to !== undefined && (to < 1 || to > 3600)) out.push({ severity: 'error', path: 'template.0.timeout', msg: { pt: 'Entre 1s e 3600s.', en: 'Between 1s and 3600s.' } })
    const cpu = ((t?.containers as BlockItem[] | undefined) ?? []).map((c) => ((c.resources as BlockItem[] | undefined)?.[0]?.limits as Record<string, string> | undefined)?.cpu)
    if (typeof t?.max_instance_request_concurrency === 'number' && t.max_instance_request_concurrency > 1 && cpu.some((c) => c !== undefined && Number(c) < 1)) out.push({ severity: 'error', path: 'template.0.max_instance_request_concurrency', msg: { pt: 'Menos de 1 CPU exige concorrência 1.', en: 'Less than 1 CPU requires concurrency 1.' } })
    if (v.invoker_iam_disabled === true && (v.ingress === undefined || v.ingress === 'INGRESS_TRAFFIC_ALL')) out.push({ severity: 'warning', path: 'invoker_iam_disabled', msg: { pt: 'O serviço fica aberto para a internet sem autenticação.', en: 'The service is open to the internet without authentication.' } })
    return out
  },
}

// ------------------------------------------------------------------ Cloud Run job

export const runJob: ResourceDef = {
  type: 'google_cloud_run_v2_job',
  label: { pt: 'Job do Cloud Run', en: 'Cloud Run job' },
  short: 'Run job',
  description: { pt: 'Contêiner que roda até terminar (lotes, migrações, tarefas agendadas), em tarefas paralelas.', en: 'Container that runs to completion (batches, migrations, scheduled tasks), in parallel tasks.' },
  icon: 'job',
  color: '#5c6bc0',
  lane: 'serverless',
  group: 'serverless',
  prefix: 'job',
  docs: 'cloud_run_v2_job',
  autoName: (base) => slug(base, 63),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$', msg: { pt: 'Minúsculas, números e hífens, começando com letra.', en: 'Lowercase letters, digits and hyphens, starting with a letter.' } } },
    locationField,
    {
      attr: 'template',
      kind: 'block',
      label: { pt: 'Execução', en: 'Execution' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'task_count', kind: 'number', label: { pt: 'Tarefas', en: 'Tasks' }, help: { pt: 'Cada tarefa recebe CLOUD_RUN_TASK_INDEX.', en: 'Each task gets CLOUD_RUN_TASK_INDEX.' }, min: 1, max: 10000, integer: true, default: 1 },
        { attr: 'parallelism', kind: 'number', label: { pt: 'Em paralelo', en: 'Parallelism' }, min: 0, max: 1000, integer: true },
        {
          attr: 'template',
          kind: 'block',
          label: { pt: 'Tarefa', en: 'Task' },
          min: 1,
          max: 1,
          fields: [
            containers(false),
            serviceAccountEmail('service_account'),
            { attr: 'timeout', kind: 'string', label: { pt: 'Timeout por tarefa', en: 'Timeout per task' }, help: { pt: 'Até 168h (604800s).', en: 'Up to 168h (604800s).' }, placeholder: '600s', default: '600s', pattern: DURATION_S },
            { attr: 'max_retries', kind: 'number', label: { pt: 'Tentativas por tarefa', en: 'Retries per task' }, min: 0, max: 10, integer: true, default: 3 },
            vpcAccess,
            volumes,
            { attr: 'execution_environment', kind: 'enum', label: { pt: 'Ambiente de execução', en: 'Execution environment' }, options: ['EXECUTION_ENVIRONMENT_GEN2', 'EXECUTION_ENVIRONMENT_GEN1'], advanced: true },
          ],
        },
      ],
    },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão (Terraform)', en: 'Deletion protection (Terraform)' }, help: { pt: 'Padrão ligado.', en: 'On by default.' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do job', en: 'Job ID' } }],
  summary: (v) => { const t = (v.template as BlockItem[] | undefined)?.[0]; return `${typeof t?.task_count === 'number' ? t.task_count : 1} task(s)` },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const outer = (v.template as BlockItem[] | undefined)?.[0]
    const inner = (outer?.template as BlockItem[] | undefined)?.[0]
    checkTemplate(inner, 'template.0.template.0', ctx, v.location, out)
    if (typeof outer?.parallelism === 'number' && typeof outer.task_count === 'number' && outer.parallelism > outer.task_count) out.push({ severity: 'warning', path: 'template.0.parallelism', msg: { pt: 'Paralelismo maior que o número de tarefas não tem efeito.', en: 'Parallelism above the task count has no effect.' } })
    const to = seconds(inner?.timeout)
    if (to !== undefined && to > 604800) out.push({ severity: 'error', path: 'template.0.template.0.timeout', msg: { pt: 'No máximo 604800s (7 dias).', en: 'At most 604800s (7 days).' } })
    return out
  },
}

// ------------------------------------------------------------------ invoker IAM

export const runIamMember: ResourceDef = {
  type: 'google_cloud_run_v2_service_iam_member',
  label: { pt: 'Permissão para invocar (Cloud Run)', en: 'Invoker permission (Cloud Run)' },
  short: 'Run IAM',
  description: { pt: 'Quem pode chamar um serviço do Cloud Run ou uma Cloud Function (2ª geração). allUsers = público.', en: 'Who may call a Cloud Run service or a Cloud Function (2nd gen). allUsers = public.' },
  icon: 'iam',
  color: '#7986cb',
  lane: 'run-iam',
  group: 'serverless',
  prefix: 'run_invoker',
  docs: 'cloud_run_v2_service_iam',
  autoName: () => null,
  uniqueKey: (v) => `${JSON.stringify(v.name ?? '')}|${JSON.stringify(v.role ?? '')}|${JSON.stringify(v.member ?? '')}`,
  fields: [
    {
      attr: 'name',
      kind: 'string',
      label: { pt: 'Serviço ou função', en: 'Service or function' },
      required: true,
      ref: { targets: ['google_cloud_run_v2_service', 'google_cloudfunctions2_function'], output: 'name', byType: { google_cloudfunctions2_function: { output: 'service_config[0].service' } } },
      autoLink: true,
      pattern: RUN_NAME,
    },
    { ...locationField, required: false, help: { pt: 'A mesma região do serviço.', en: 'Same region as the service.' } },
    { attr: 'role', kind: 'string', label: { pt: 'Papel', en: 'Role' }, required: true, default: 'roles/run.invoker', suggestions: ['roles/run.invoker', 'roles/run.developer', 'roles/run.viewer'] },
    {
      attr: 'member',
      kind: 'string',
      label: { pt: 'Membro', en: 'Member' },
      help: { pt: 'Conta de serviço deste módulo, allUsers (público) ou user:/group:/serviceAccount:…', en: 'A service account of this module, allUsers (public) or user:/group:/serviceAccount:…' },
      required: true,
      suggestions: ['allUsers'],
      ref: { targets: ['google_service_account'], output: 'member' },
      pattern: { re: '^((user|serviceAccount|group|domain|principal|principalSet):\\S+|allUsers|allAuthenticatedUsers)$', msg: { pt: 'Use allUsers, user:, group: ou serviceAccount:…', en: 'Use allUsers, user:, group: or serviceAccount:…' } },
    },
    projectField,
  ],
  outputs: [],
  summary: (v) => (v.member === 'allUsers' ? 'public' : typeof v.role === 'string' ? v.role.replace('roles/', '') : '—'),
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const svc = target(ctx, v.name)
    if (svc && !isVar(v.location) && typeof v.location === 'string' && typeof svc.values.location === 'string' && v.location !== svc.values.location) out.push({ severity: 'error', path: 'location', msg: { pt: `${svc.name} está em ${svc.values.location}.`, en: `${svc.name} is in ${svc.values.location}.` } })
    if (svc && JSON.stringify(svc.values.location ?? null) !== JSON.stringify(v.location ?? null) && (isVar(v.location) !== isVar(svc.values.location))) out.push({ severity: 'warning', path: 'location', msg: { pt: 'Confira se a região é a mesma do serviço.', en: 'Make sure the region matches the service.' } })
    if (v.member === 'allUsers' || v.member === 'allAuthenticatedUsers') {
      const ingress = svc?.type === 'google_cloud_run_v2_service' ? svc.values.ingress : (svc?.values.service_config as BlockItem[] | undefined)?.[0]?.ingress_settings
      if (ingress === 'INGRESS_TRAFFIC_INTERNAL_ONLY' || ingress === 'ALLOW_INTERNAL_ONLY') out.push({ severity: 'warning', path: 'member', msg: { pt: 'O serviço só aceita tráfego interno; allUsers não o torna público.', en: 'The service only accepts internal traffic; allUsers does not make it public.' } })
      else out.push({ severity: 'warning', path: 'member', msg: { pt: 'Qualquer pessoa na internet poderá chamar este serviço.', en: 'Anyone on the internet will be able to call this service.' } })
    }
    if (svc?.type === 'google_cloudfunctions2_function' && v.role !== 'roles/run.invoker') out.push({ severity: 'warning', path: 'role', msg: { pt: 'Funções de 2ª geração são chamadas com roles/run.invoker.', en: '2nd gen functions are called with roles/run.invoker.' } })
    return out
  },
}

// ------------------------------------------------------------------ Serverless VPC Access connector

export const vpcConnector: ResourceDef = {
  type: 'google_vpc_access_connector',
  label: { pt: 'Conector de acesso VPC', en: 'VPC access connector' },
  short: 'Connector',
  description: { pt: 'Leva Cloud Functions (e Cloud Run, se preferir) até a VPC. Usa VMs próprias numa faixa /28.', en: 'Brings Cloud Functions (and Cloud Run, if you prefer) into the VPC. Runs its own VMs in a /28 range.' },
  icon: 'connector',
  color: '#26a69a',
  lane: 'connector',
  group: 'serverless',
  prefix: 'connector',
  docs: 'vpc_access_connector',
  autoName: (base) => slug(base, 25),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z][-a-z0-9]{0,23}[a-z0-9]$', msg: { pt: 'Até 25 caracteres: minúsculas, números e hífens.', en: 'Up to 25 characters: lowercase letters, digits and hyphens.' } } },
    regionField,
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'name', help: { pt: 'Com uma faixa /28 nova. Ou use uma sub-rede /28 existente.', en: 'With a new /28 range. Or use an existing /28 subnet.' } },
    { attr: 'ip_cidr_range', kind: 'string', label: { pt: 'Faixa /28', en: '/28 range' }, placeholder: '10.8.0.0/28', cidr: true },
    { attr: 'subnet', kind: 'block', label: { pt: 'Sub-rede /28 existente', en: 'Existing /28 subnet' }, max: 1, fields: [
      { attr: 'name', kind: 'string', label: { pt: 'Sub-rede', en: 'Subnetwork' }, ref: { targets: ['google_compute_subnetwork'], output: 'name' } },
      { attr: 'project_id', kind: 'string', label: { pt: 'Projeto da sub-rede (Shared VPC)', en: 'Subnetwork project (Shared VPC)' }, ref: { targets: ['google_project'], output: 'project_id' }, advanced: true },
    ] },
    { attr: 'machine_type', kind: 'enum', label: { pt: 'Tipo de máquina', en: 'Machine type' }, options: ['e2-micro', 'f1-micro', 'e2-standard-4'], default: 'e2-micro' },
    { attr: 'min_instances', kind: 'number', label: { pt: 'Mínimo de instâncias', en: 'Min instances' }, min: 2, max: 9, integer: true, default: 2 },
    { attr: 'max_instances', kind: 'number', label: { pt: 'Máximo de instâncias', en: 'Max instances' }, help: { pt: 'Não diminui depois de criado.', en: 'Cannot shrink after creation.' }, min: 3, max: 10, integer: true, default: 3 },
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do conector', en: 'Connector ID' } }],
  summary: (v) => `${typeof v.ip_cidr_range === 'string' ? v.ip_cidr_range : 'subnet'} · ${v.machine_type ?? 'e2-micro'}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const viaRange = isRef(v.network) || v.ip_cidr_range !== undefined
    const viaSubnet = !!(v.subnet as BlockItem[] | undefined)?.length
    if (viaRange === viaSubnet) out.push({ severity: 'error', path: 'ip_cidr_range', msg: { pt: 'Use rede + faixa /28 ou uma sub-rede existente, exatamente um.', en: 'Use network + /28 range or an existing subnet, exactly one.' } })
    if (viaRange && (!isRef(v.network) || typeof v.ip_cidr_range !== 'string')) out.push({ severity: 'error', path: isRef(v.network) ? 'ip_cidr_range' : 'network', msg: { pt: 'Rede e faixa /28 andam juntas.', en: 'Network and /28 range go together.' } })
    const range = typeof v.ip_cidr_range === 'string' ? parseCidr(v.ip_cidr_range) : null
    if (range && range.prefix !== 28) out.push({ severity: 'error', path: 'ip_cidr_range', msg: { pt: 'A faixa precisa ser /28.', en: 'The range must be a /28.' } })
    if (range && isRef(v.network)) {
      for (const s of ctx.resources) {
        if (s.type !== 'google_compute_subnetwork' || !isRef(s.values.network) || s.values.network.$ref !== (v.network as { $ref: string }).$ref || typeof s.values.ip_cidr_range !== 'string') continue
        const c = parseCidr(s.values.ip_cidr_range)
        if (c && overlaps(c, range)) out.push({ severity: 'error', path: 'ip_cidr_range', msg: { pt: `Sobrepõe a sub-rede ${s.name} (${s.values.ip_cidr_range}).`, en: `Overlaps subnet ${s.name} (${s.values.ip_cidr_range}).` } })
      }
    }
    const sub = target(ctx, (v.subnet as BlockItem[] | undefined)?.[0]?.name)
    if (sub && typeof sub.values.ip_cidr_range === 'string' && !sub.values.ip_cidr_range.endsWith('/28')) out.push({ severity: 'error', path: 'subnet.0.name', msg: { pt: `A sub-rede ${sub.name} precisa ser /28.`, en: `Subnet ${sub.name} must be a /28.` } })
    if (typeof v.min_instances === 'number' && typeof v.max_instances === 'number' && v.max_instances <= v.min_instances) out.push({ severity: 'error', path: 'max_instances', msg: { pt: 'O máximo precisa ser maior que o mínimo.', en: 'Max must be greater than min.' } })
    return out
  },
}

// ------------------------------------------------------------------ Cloud Functions (2nd gen)

const RUNTIMES = ['nodejs22', 'nodejs20', 'python313', 'python312', 'go123', 'java21', 'dotnet8', 'ruby33', 'php83']
const FN_EVENTS = ['google.cloud.pubsub.topic.v1.messagePublished', 'google.cloud.storage.object.v1.finalized', 'google.cloud.storage.object.v1.deleted', 'google.cloud.audit.log.v1.written']

export const cloudFunction: ResourceDef = {
  type: 'google_cloudfunctions2_function',
  label: { pt: 'Cloud Function (2ª geração)', en: 'Cloud Function (2nd gen)' },
  short: 'Function',
  description: { pt: 'Função serverless a partir do código-fonte, chamada por HTTP ou por eventos (Pub/Sub, Cloud Storage).', en: 'Serverless function from source code, called over HTTP or by events (Pub/Sub, Cloud Storage).' },
  icon: 'function',
  color: '#1e88e5',
  lane: 'serverless',
  group: 'serverless',
  prefix: 'fn',
  docs: 'cloudfunctions2_function',
  autoName: (base) => slug(base, 63),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$', msg: { pt: 'Minúsculas, números e hífens, começando com letra.', en: 'Lowercase letters, digits and hyphens, starting with a letter.' } } },
    locationField,
    {
      attr: 'build_config',
      kind: 'block',
      label: { pt: 'Código', en: 'Code' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'runtime', kind: 'string', label: { pt: 'Runtime', en: 'Runtime' }, required: true, default: 'nodejs22', suggestions: RUNTIMES },
        { attr: 'entry_point', kind: 'string', label: { pt: 'Função de entrada', en: 'Entry point' }, required: true, default: 'handler' },
        {
          attr: 'source', kind: 'block', label: { pt: 'Fonte (zip no Cloud Storage)', en: 'Source (zip in Cloud Storage)' }, min: 1, max: 1,
          fields: [{ attr: 'storage_source', kind: 'block', label: { pt: 'Cloud Storage', en: 'Cloud Storage' }, min: 1, max: 1, fields: [
            { attr: 'bucket', kind: 'string', label: { pt: 'Bucket', en: 'Bucket' }, required: true, ref: { targets: ['google_storage_bucket'], output: 'name' }, autoLink: true },
            { attr: 'object', kind: 'string', label: { pt: 'Objeto (.zip)', en: 'Object (.zip)' }, required: true, default: 'function-source.zip', help: { pt: 'Envie o zip do código antes do apply (gcloud storage cp).', en: 'Upload the code zip before apply (gcloud storage cp).' } },
          ] }],
        },
        { attr: 'environment_variables', kind: 'map', label: { pt: 'Variáveis de build', en: 'Build environment variables' }, advanced: true },
        { attr: 'docker_repository', kind: 'string', label: { pt: 'Repositório da imagem', en: 'Image repository' }, help: { pt: 'Artifact Registry deste módulo (padrão: gcf-artifacts).', en: 'Artifact Registry of this module (default: gcf-artifacts).' }, ref: { targets: ['google_artifact_registry_repository'], output: 'id' }, advanced: true },
      ],
    },
    {
      attr: 'service_config',
      kind: 'block',
      label: { pt: 'Execução', en: 'Runtime settings' },
      min: 1,
      max: 1,
      fields: [
        { attr: 'available_memory', kind: 'string', label: { pt: 'Memória', en: 'Memory' }, default: '256M', suggestions: ['128Mi', '256M', '512M', '1G', '2G', '4G', '8G', '16G', '32G'], pattern: { re: '^\\d+(k|M|G|Mi|Gi)$', msg: { pt: 'Ex.: 256M, 1G, 512Mi.', en: 'E.g. 256M, 1G, 512Mi.' } } },
        { attr: 'available_cpu', kind: 'string', label: { pt: 'CPU', en: 'CPU' }, help: { pt: 'Vazio = calculada pela memória.', en: 'Empty = derived from memory.' }, suggestions: ['0.167', '0.333', '0.583', '1', '2', '4'], advanced: true },
        { attr: 'timeout_seconds', kind: 'number', label: { pt: 'Timeout (s)', en: 'Timeout (s)' }, help: { pt: 'HTTP até 3600; eventos até 540.', en: 'HTTP up to 3600; events up to 540.' }, min: 1, max: 3600, integer: true, default: 60 },
        { attr: 'min_instance_count', kind: 'number', label: { pt: 'Mínimo de instâncias', en: 'Min instances' }, min: 0, integer: true },
        { attr: 'max_instance_count', kind: 'number', label: { pt: 'Máximo de instâncias', en: 'Max instances' }, min: 1, integer: true, default: 10 },
        { attr: 'max_instance_request_concurrency', kind: 'number', label: { pt: 'Requisições simultâneas', en: 'Concurrent requests' }, help: { pt: '> 1 exige pelo menos 1 CPU.', en: '> 1 requires at least 1 CPU.' }, min: 1, max: 1000, integer: true, advanced: true },
        { attr: 'ingress_settings', kind: 'enum', label: { pt: 'Quem alcança a função', en: 'Who can reach the function' }, options: ['ALLOW_ALL', 'ALLOW_INTERNAL_ONLY', 'ALLOW_INTERNAL_AND_GCLB'], default: 'ALLOW_INTERNAL_ONLY' },
        serviceAccountEmail('service_account_email'),
        { attr: 'environment_variables', kind: 'map', label: { pt: 'Variáveis de ambiente', en: 'Environment variables' } },
        { attr: 'vpc_connector', kind: 'string', label: { pt: 'Conector de acesso VPC', en: 'VPC access connector' }, ref: { targets: ['google_vpc_access_connector'], output: 'id' }, advanced: true },
        { attr: 'vpc_connector_egress_settings', kind: 'enum', label: { pt: 'Tráfego pelo conector', en: 'Traffic through the connector' }, options: ['PRIVATE_RANGES_ONLY', 'ALL_TRAFFIC'], advanced: true },
        { attr: 'direct_vpc_network_interface', kind: 'block', label: { pt: 'Direct VPC egress', en: 'Direct VPC egress' }, max: 1, advanced: true, fields: [
          { attr: 'subnetwork', kind: 'string', label: { pt: 'Sub-rede', en: 'Subnetwork' }, ref: { targets: ['google_compute_subnetwork'], output: 'id' } },
          { attr: 'network', kind: 'string', label: { pt: 'Rede VPC', en: 'VPC network' }, ref: { targets: ['google_compute_network'], output: 'id' } },
        ] },
        { attr: 'direct_vpc_egress', kind: 'enum', label: { pt: 'Tráfego pela VPC (direct)', en: 'Traffic through the VPC (direct)' }, options: ['VPC_EGRESS_PRIVATE_RANGES_ONLY', 'VPC_EGRESS_ALL_TRAFFIC'], advanced: true },
        { attr: 'all_traffic_on_latest_revision', kind: 'bool', label: { pt: 'Tráfego sempre na última versão', en: 'All traffic on latest revision' }, advanced: true },
      ],
    },
    {
      attr: 'event_trigger',
      kind: 'block',
      label: { pt: 'Gatilho de evento', en: 'Event trigger' },
      help: { pt: 'Desligado = função HTTP.', en: 'Off = HTTP function.' },
      max: 1,
      fields: [
        { attr: 'event_type', kind: 'string', label: { pt: 'Evento', en: 'Event' }, required: true, default: 'google.cloud.pubsub.topic.v1.messagePublished', suggestions: FN_EVENTS },
        { attr: 'pubsub_topic', kind: 'string', label: { pt: 'Tópico', en: 'Topic' }, ref: { targets: ['google_pubsub_topic'], output: 'id' }, autoLink: true },
        {
          attr: 'event_filters', kind: 'block', label: { pt: 'Filtros', en: 'Filters' }, help: { pt: 'Cloud Storage: attribute = bucket.', en: 'Cloud Storage: attribute = bucket.' },
          fields: [
            { attr: 'attribute', kind: 'string', label: { pt: 'Atributo', en: 'Attribute' }, required: true, default: 'bucket' },
            { attr: 'value', kind: 'string', label: { pt: 'Valor', en: 'Value' }, required: true, ref: { targets: ['google_storage_bucket'], output: 'name' } },
          ],
        },
        { attr: 'retry_policy', kind: 'enum', label: { pt: 'Repetir em caso de erro', en: 'Retry on failure' }, options: ['RETRY_POLICY_DO_NOT_RETRY', 'RETRY_POLICY_RETRY'] },
        { attr: 'trigger_region', kind: 'string', label: { pt: 'Região do gatilho', en: 'Trigger region' }, help: { pt: 'Cloud Storage: a região do bucket.', en: 'Cloud Storage: the bucket region.' }, vars: ['region'], advanced: true },
        serviceAccountEmail('service_account_email'),
      ],
    },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'url', expr: 'url', description: { pt: 'URL da função', en: 'Function URL' } }],
  summary: (v) => {
    const rt = (v.build_config as BlockItem[] | undefined)?.[0]?.runtime
    const ev = (v.event_trigger as BlockItem[] | undefined)?.[0]?.event_type
    return `${typeof rt === 'string' ? rt : '—'} · ${typeof ev === 'string' ? ev.split('.').slice(2, 4).join(' ') : 'HTTP'}`
  },
  validate: (v: Values, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const sc = (v.service_config as BlockItem[] | undefined)?.[0]
    const ev = (v.event_trigger as BlockItem[] | undefined)?.[0]
    const type = typeof ev?.event_type === 'string' ? ev.event_type : ''
    if (ev && typeof sc?.timeout_seconds === 'number' && sc.timeout_seconds > 540) out.push({ severity: 'error', path: 'service_config.0.timeout_seconds', msg: { pt: 'Funções de evento aceitam até 540s.', en: 'Event functions allow up to 540s.' } })
    if (type === 'google.cloud.pubsub.topic.v1.messagePublished' && ev?.pubsub_topic === undefined) out.push({ severity: 'error', path: 'event_trigger.0.pubsub_topic', msg: { pt: 'Escolha o tópico.', en: 'Pick the topic.' } })
    if (type && type !== 'google.cloud.pubsub.topic.v1.messagePublished' && ev?.pubsub_topic !== undefined) out.push({ severity: 'error', path: 'event_trigger.0.pubsub_topic', msg: { pt: 'Tópico só para eventos do Pub/Sub.', en: 'Topic only for Pub/Sub events.' } })
    if (type.startsWith('google.cloud.storage.')) {
      const f = ((ev?.event_filters as BlockItem[] | undefined) ?? []).find((x) => x.attribute === 'bucket')
      if (!f) out.push({ severity: 'error', path: 'event_trigger.0.event_filters', msg: { pt: 'Eventos do Cloud Storage exigem o filtro bucket.', en: 'Cloud Storage events require the bucket filter.' } })
      const b = f ? target(ctx, f.value) : undefined
      const src = (((v.build_config as BlockItem[] | undefined)?.[0]?.source as BlockItem[] | undefined)?.[0]?.storage_source as BlockItem[] | undefined)?.[0]?.bucket
      if (b && isRef(src) && src.$ref === b.id) out.push({ severity: 'warning', path: 'event_trigger.0.event_filters', msg: { pt: 'O gatilho observa o mesmo bucket do código-fonte; cada novo zip vai disparar a função.', en: 'The trigger watches the source-code bucket; every new zip fires the function.' } })
    }
    const conc = sc?.max_instance_request_concurrency
    if (typeof conc === 'number' && conc > 1 && sc?.available_cpu !== undefined && Number(sc.available_cpu) < 1) out.push({ severity: 'error', path: 'service_config.0.max_instance_request_concurrency', msg: { pt: 'Concorrência > 1 exige pelo menos 1 CPU.', en: 'Concurrency > 1 requires at least 1 CPU.' } })
    if (sc?.vpc_connector !== undefined && (sc.direct_vpc_network_interface as BlockItem[] | undefined)?.length) out.push({ severity: 'error', path: 'service_config.0.vpc_connector', msg: { pt: 'Use conector ou direct VPC egress, não os dois.', en: 'Use a connector or direct VPC egress, not both.' } })
    if (typeof sc?.min_instance_count === 'number' && typeof sc.max_instance_count === 'number' && sc.min_instance_count > sc.max_instance_count) out.push({ severity: 'error', path: 'service_config.0.max_instance_count', msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    if (sc && sc.service_account_email === undefined) out.push({ severity: 'warning', path: 'service_config.0.service_account_email', msg: { pt: 'Sem conta de serviço é usada a conta padrão do Compute Engine; crie uma dedicada.', en: 'Without a service account the Compute Engine default account is used; create a dedicated one.' } })
    if (!RUNTIMES.includes(String((v.build_config as BlockItem[] | undefined)?.[0]?.runtime ?? 'nodejs22'))) out.push({ severity: 'warning', path: 'build_config.0.runtime', msg: { pt: 'Runtime fora da lista conhecida; confira se é suportado.', en: 'Runtime not in the known list; check it is supported.' } })
    return out
  },
}
