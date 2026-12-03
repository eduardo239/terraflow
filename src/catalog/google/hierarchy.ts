import { isRef, isVar, type Issue, type ResourceDef, type StringField } from '../types'
import { LABEL_KEY, projectField, target } from './common'

const PROJECT_ID = {
  re: '^[a-z][a-z0-9-]{4,28}[a-z0-9]$',
  msg: { pt: 'ID do projeto: 6–30 caracteres, minúsculas, números e hífens, começando com letra e sem terminar em hífen. Precisa ser único no mundo.', en: 'Project ID: 6–30 characters, lowercase letters, digits and hyphens, starting with a letter and not ending with a hyphen. Must be globally unique.' },
}

const DISPLAY_NAME = {
  re: "^[A-Za-z0-9 '\"!_-]{4,30}$",
  msg: { pt: 'Nome de exibição: 4–30 caracteres (letras, números, espaço, hífen, _, aspas, !).', en: 'Display name: 4–30 characters (letters, digits, space, hyphen, _, quotes, !).' },
}

const FOLDER_NAME = {
  re: '^[A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ _-]{1,28}[A-Za-z0-9À-ÿ]$',
  msg: { pt: 'Nome da pasta: 3–30 caracteres; letras, números, espaço, hífen e _, começando e terminando com letra ou número.', en: 'Folder name: 3–30 characters; letters, digits, space, hyphen and _, starting and ending with a letter or digit.' },
}

const SERVICES = [
  'compute.googleapis.com', 'container.googleapis.com', 'run.googleapis.com', 'storage.googleapis.com', 'pubsub.googleapis.com',
  'eventarc.googleapis.com', 'artifactregistry.googleapis.com', 'dns.googleapis.com', 'servicenetworking.googleapis.com',
  'iam.googleapis.com', 'cloudresourcemanager.googleapis.com', 'logging.googleapis.com', 'monitoring.googleapis.com', 'secretmanager.googleapis.com',
]

/** A project created in this module, as a literal project ID, or `var.project_id`. */
const projectRef = (attr: string, label: StringField['label'], help: StringField['help']): StringField => ({
  attr,
  kind: 'string',
  label,
  help,
  required: true,
  vars: ['project_id'],
  ref: { targets: ['google_project'], output: 'project_id' },
  autoLink: true,
  pattern: PROJECT_ID,
})

const slug = (base: string, max: number) => base.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, max).replace(/-+$/, '')

export const folder: ResourceDef = {
  type: 'google_folder',
  label: { pt: 'Pasta', en: 'Folder' },
  short: 'Folder',
  description: { pt: 'Pasta da hierarquia de recursos, dentro da organização ou de outra pasta.', en: 'Resource hierarchy folder, under the organization or another folder.' },
  icon: 'folder',
  color: '#78909c',
  lane: 'folder',
  group: 'org',
  prefix: 'folder',
  docs: 'google_folder',
  nameAttrs: ['display_name'],
  autoName: (base) => slug(base, 30),
  uniqueKey: (v) => `${isRef(v.parent) ? v.parent.$ref : JSON.stringify(v.parent ?? '')}|${String(v.display_name ?? '').toLowerCase()}`,
  fields: [
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: FOLDER_NAME },
    {
      attr: 'parent',
      kind: 'string',
      label: { pt: 'Pai', en: 'Parent' },
      help: { pt: 'var.org_id (organização), outra pasta deste módulo ou organizations/ID / folders/ID.', en: 'var.org_id (organization), another folder of this module, or organizations/ID / folders/ID.' },
      placeholder: 'organizations/123456789012',
      required: true,
      default: { $var: 'org_id' },
      vars: ['org_id'],
      varFormat: 'organizations/{var}',
      ref: { targets: ['google_folder'], output: 'name' },
      pattern: { re: '^(organizations|folders)/\\d+$', msg: { pt: 'Use organizations/ID ou folders/ID.', en: 'Use organizations/ID or folders/ID.' } },
    },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, advanced: true },
  ],
  outputs: [
    { name: 'name', expr: 'name', description: { pt: 'Nome do recurso (folders/ID)', en: 'Resource name (folders/ID)' } },
    { name: 'folder_id', expr: 'folder_id', description: { pt: 'ID numérico da pasta', en: 'Numeric folder ID' } },
  ],
  summary: (v) => (isVar(v.parent) ? 'org' : isRef(v.parent) ? 'subfolder' : typeof v.parent === 'string' ? v.parent : '—'),
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    // A folder cannot be its own ancestor.
    const seen = new Set([ctx.self.id])
    let cur = target(ctx, v.parent)
    while (cur && cur.type === 'google_folder') {
      if (seen.has(cur.id)) { out.push({ severity: 'error', path: 'parent', msg: { pt: 'Ciclo: a pasta acaba sendo pai de si mesma.', en: 'Cycle: the folder ends up as its own parent.' } }); break }
      seen.add(cur.id)
      cur = target(ctx, cur.values.parent)
    }
    if (seen.size > 10) out.push({ severity: 'error', path: 'parent', msg: { pt: 'O GCP permite no máximo 10 níveis de pastas.', en: 'GCP allows at most 10 levels of folders.' } })
    return out
  },
}

export const project: ResourceDef = {
  type: 'google_project',
  label: { pt: 'Projeto', en: 'Project' },
  short: 'Project',
  description: { pt: 'Projeto do Google Cloud, numa organização ou pasta, com conta de faturamento.', en: 'Google Cloud project, in an organization or folder, with a billing account.' },
  icon: 'project',
  color: '#546e7a',
  lane: 'project',
  group: 'org',
  prefix: 'project',
  docs: 'google_project',
  nameAttrs: ['project_id', 'name'],
  autoName: (base) => {
    const s = slug(base, 30).replace(/^[^a-z]+/, '')
    return s.length >= 6 ? s : `${s || 'project'}-000`.slice(0, 30)
  },
  fields: [
    { attr: 'project_id', kind: 'string', label: { pt: 'ID do projeto', en: 'Project ID' }, help: { pt: 'Único no mundo e imutável.', en: 'Globally unique and immutable.' }, required: true, pattern: PROJECT_ID },
    { attr: 'name', kind: 'string', label: { pt: 'Nome de exibição', en: 'Display name' }, required: true, pattern: DISPLAY_NAME },
    {
      attr: 'folder_id',
      kind: 'string',
      label: { pt: 'Pasta', en: 'Folder' },
      help: { pt: 'Pasta deste módulo ou folders/ID. Use a pasta ou a organização, não as duas.', en: 'A folder of this module or folders/ID. Use the folder or the organization, not both.' },
      placeholder: 'folders/123456789012',
      ref: { targets: ['google_folder'], output: 'name' },
      autoLink: true,
      pattern: { re: '^(folders/)?\\d+$', msg: { pt: 'Use folders/ID ou o ID numérico.', en: 'Use folders/ID or the numeric ID.' } },
    },
    { attr: 'org_id', kind: 'string', label: { pt: 'Organização', en: 'Organization' }, help: { pt: 'Só se o projeto ficar direto na organização.', en: 'Only when the project sits directly under the organization.' }, vars: ['org_id'], pattern: { re: '^\\d+$', msg: { pt: 'ID numérico da organização.', en: 'Numeric organization ID.' } } },
    { attr: 'billing_account', kind: 'string', label: { pt: 'Conta de faturamento', en: 'Billing account' }, default: { $var: 'billing_account' }, vars: ['billing_account'], placeholder: '012345-6789AB-CDEF01', pattern: { re: '^[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$', msg: { pt: 'Formato 012345-6789AB-CDEF01.', en: 'Format 012345-6789AB-CDEF01.' } } },
    { attr: 'auto_create_network', kind: 'bool', label: { pt: 'Criar a rede "default"', en: 'Create the "default" network' }, help: { pt: 'Desligado é o recomendado: crie suas próprias VPCs.', en: 'Off is recommended: create your own VPCs.' }, default: false },
    { attr: 'labels', kind: 'map', label: { pt: 'Labels', en: 'Labels' }, keyPattern: LABEL_KEY },
    { attr: 'deletion_policy', kind: 'enum', label: { pt: 'Ao destruir', en: 'On destroy' }, help: { pt: 'PREVENT bloqueia o terraform destroy; DELETE apaga o projeto; ABANDON só remove do state.', en: 'PREVENT blocks terraform destroy; DELETE deletes the project; ABANDON only removes it from state.' }, options: ['PREVENT', 'DELETE', 'ABANDON'], advanced: true },
  ],
  outputs: [
    { name: 'project_id', expr: 'project_id', description: { pt: 'ID do projeto', en: 'Project ID' } },
    { name: 'number', expr: 'number', description: { pt: 'Número do projeto', en: 'Project number' } },
  ],
  summary: (v) => (typeof v.project_id === 'string' && v.project_id ? v.project_id : '—'),
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const hasFolder = v.folder_id !== undefined && v.folder_id !== ''
    const hasOrg = v.org_id !== undefined && v.org_id !== ''
    if (hasFolder && hasOrg) out.push({ severity: 'error', path: 'org_id', msg: { pt: 'Escolha a pasta ou a organização, não as duas.', en: 'Pick the folder or the organization, not both.' } })
    if (!hasFolder && !hasOrg) out.push({ severity: 'warning', path: 'folder_id', msg: { pt: 'Sem pasta nem organização o projeto fica sem pai (só funciona em contas sem organização).', en: 'With no folder or organization the project has no parent (only works for accounts without an organization).' } })
    if (v.billing_account === undefined) out.push({ severity: 'warning', path: 'billing_account', msg: { pt: 'Sem faturamento quase nenhuma API funciona no projeto.', en: 'Without billing almost no API works in the project.' } })
    return out
  },
}

export const projectService: ResourceDef = {
  type: 'google_project_service',
  label: { pt: 'API ativada', en: 'Enabled API' },
  short: 'API',
  description: { pt: 'Ativa uma API do Google Cloud num projeto (ex.: compute.googleapis.com).', en: 'Enables a Google Cloud API in a project (e.g. compute.googleapis.com).' },
  icon: 'api',
  color: '#90a4ae',
  lane: 'project-config',
  group: 'org',
  prefix: 'api',
  docs: 'google_project_service',
  autoName: () => null,
  uniqueKey: (v) => `${isRef(v.project) ? v.project.$ref : JSON.stringify(v.project ?? '')}|${String(v.service ?? '')}`,
  fields: [
    { ...projectField, required: false, advanced: false, autoLink: true, help: { pt: 'Vazio = projeto do provider.', en: 'Empty = provider project.' } },
    { attr: 'service', kind: 'string', label: { pt: 'API', en: 'API' }, required: true, default: 'compute.googleapis.com', suggestions: SERVICES, pattern: { re: '^[a-z0-9.-]+\\.googleapis\\.com$', msg: { pt: 'Nome da API, ex.: compute.googleapis.com.', en: 'API name, e.g. compute.googleapis.com.' } } },
    { attr: 'disable_on_destroy', kind: 'bool', label: { pt: 'Desativar a API ao destruir', en: 'Disable the API on destroy' }, help: { pt: 'Desligado evita quebrar outros recursos que usam a API.', en: 'Off avoids breaking other resources that use the API.' }, default: false },
    { attr: 'disable_dependent_services', kind: 'bool', label: { pt: 'Desativar também APIs dependentes', en: 'Also disable dependent APIs' }, advanced: true },
  ],
  outputs: [],
  summary: (v) => (typeof v.service === 'string' ? v.service.replace('.googleapis.com', '') : '—'),
}

export const sharedVpcHost: ResourceDef = {
  type: 'google_compute_shared_vpc_host_project',
  label: { pt: 'Shared VPC: projeto host', en: 'Shared VPC host project' },
  short: 'SVPC host',
  description: { pt: 'Habilita um projeto como host de Shared VPC: as redes dele podem ser usadas por projetos de serviço.', en: 'Enables a project as Shared VPC host: its networks can be used by service projects.' },
  icon: 'share',
  color: '#26a69a',
  lane: 'project-config',
  group: 'org',
  prefix: 'svpc_host',
  docs: 'compute_shared_vpc_host_project',
  autoName: () => null,
  uniqueKey: (v) => (isRef(v.project) ? v.project.$ref : JSON.stringify(v.project ?? '')),
  fields: [projectRef('project', { pt: 'Projeto host', en: 'Host project' }, { pt: 'Exige a API compute.googleapis.com e permissão de Shared VPC Admin na organização.', en: 'Requires the compute.googleapis.com API and the Shared VPC Admin role on the organization.' })],
  outputs: [],
  summary: () => 'host',
}

export const sharedVpcService: ResourceDef = {
  type: 'google_compute_shared_vpc_service_project',
  label: { pt: 'Shared VPC: projeto de serviço', en: 'Shared VPC service project' },
  short: 'SVPC service',
  description: { pt: 'Liga um projeto de serviço ao host de Shared VPC. Lembre de dar compute.networkUser nas sub-redes.', en: 'Attaches a service project to the Shared VPC host. Remember to grant compute.networkUser on the subnets.' },
  icon: 'share',
  color: '#4db6ac',
  lane: 'project-config',
  group: 'org',
  prefix: 'svpc_service',
  docs: 'compute_shared_vpc_service_project',
  autoName: () => null,
  uniqueKey: (v) => (isRef(v.service_project) ? v.service_project.$ref : JSON.stringify(v.service_project ?? '')),
  fields: [
    {
      attr: 'host_project',
      kind: 'string',
      label: { pt: 'Projeto host', en: 'Host project' },
      help: { pt: 'Aponte para o "Shared VPC: projeto host" deste módulo (garante a ordem) ou digite o ID.', en: 'Point to this module\'s "Shared VPC host project" (ensures ordering) or type the ID.' },
      required: true,
      ref: { targets: ['google_compute_shared_vpc_host_project'], output: 'project' },
      autoLink: true,
      pattern: PROJECT_ID,
    },
    { ...projectRef('service_project', { pt: 'Projeto de serviço', en: 'Service project' }, undefined), autoLink: false },
  ],
  outputs: [],
  summary: () => 'service',
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const host = target(ctx, v.host_project)
    const hostProject = host ? host.values.project : v.host_project
    const same = isRef(hostProject) && isRef(v.service_project) ? hostProject.$ref === v.service_project.$ref : typeof hostProject === 'string' && hostProject === v.service_project
    if (same) out.push({ severity: 'error', path: 'service_project', msg: { pt: 'O projeto de serviço não pode ser o próprio host.', en: 'The service project cannot be the host itself.' } })
    const otherHost = ctx.resources.some((r) => r.type === 'google_compute_shared_vpc_host_project' && JSON.stringify(r.values.project) === JSON.stringify(v.service_project))
    if (otherHost) out.push({ severity: 'error', path: 'service_project', msg: { pt: 'Este projeto já é host de Shared VPC; um host não pode ser projeto de serviço.', en: 'This project is already a Shared VPC host; a host cannot be a service project.' } })
    return out
  },
}
