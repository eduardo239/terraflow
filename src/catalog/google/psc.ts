import { isRef, type Issue, type ResourceDef } from '../types'
import { descriptionField, nameField, networkOfSubnet, projectField, regionField, sameRegion, target } from './common'

/** PSC endpoints for Google APIs: 1–20 lowercase letters and digits, starting with a letter. */
const PSC_APIS_NAME = {
  re: '^[a-z][a-z0-9]{0,19}$',
  msg: { pt: 'Endpoints PSC para APIs do Google: 1–20 letras minúsculas e números, começando com letra (sem hífen).', en: 'PSC endpoints for Google APIs: 1–20 lowercase letters and digits, starting with a letter (no hyphens).' },
}

const SERVICE_ATTACHMENT = {
  re: '^(https://www\\.googleapis\\.com/compute/v1/)?projects/[^/\\s]+/regions/[^/\\s]+/serviceAttachments/[^/\\s]+$',
  msg: { pt: 'URI do service attachment: projects/PROJETO/regions/REGIÃO/serviceAttachments/NOME.', en: 'Service attachment URI: projects/PROJECT/regions/REGION/serviceAttachments/NAME.' },
}

/** Consumer endpoint for Google APIs (all-apis / vpc-sc bundles). */
export const pscGoogleApis: ResourceDef = {
  type: 'google_compute_global_forwarding_rule',
  label: { pt: 'Endpoint PSC (APIs do Google)', en: 'PSC endpoint (Google APIs)' },
  short: 'PSC APIs',
  description: { pt: 'Private Service Connect: acesso privado às APIs do Google por um IP interno da VPC.', en: 'Private Service Connect: private access to Google APIs through an internal VPC IP.' },
  icon: 'psc',
  color: '#d81b60',
  lane: 'psc',
  prefix: 'psc_apis',
  docs: 'compute_global_forwarding_rule',
  group: 'network',
  fixed: { load_balancing_scheme: '""' },
  autoName: (base) => {
    const s = base.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^[^a-z]+/, '')
    return (s || 'psc').slice(0, 20)
  },
  fields: [
    { ...nameField({ pt: 'Nome do endpoint (até 20 caracteres, sem hífen).', en: 'Endpoint name (up to 20 characters, no hyphens).' }), pattern: PSC_APIS_NAME },
    {
      attr: 'target',
      kind: 'enum',
      label: { pt: 'Pacote de APIs', en: 'API bundle' },
      help: { pt: 'all-apis = todas as APIs. vpc-sc = só APIs compatíveis com VPC Service Controls.', en: 'all-apis = every API. vpc-sc = only APIs supported by VPC Service Controls.' },
      options: ['all-apis', 'vpc-sc'],
      default: 'all-apis',
      required: true,
    },
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true },
    { attr: 'ip_address', kind: 'ref', label: { pt: 'Endereço IP global (PSC)', en: 'Global IP address (PSC)' }, targets: ['google_compute_global_address'], output: 'id', required: true, help: { pt: 'Endereço global com finalidade PRIVATE_SERVICE_CONNECT.', en: 'Global address with purpose PRIVATE_SERVICE_CONNECT.' } },
    { attr: 'no_automate_dns_zone', kind: 'bool', label: { pt: 'Não criar zona DNS automática (p.googleapis.com)', en: 'Skip automatic DNS zone (p.googleapis.com)' }, advanced: true },
    projectField,
  ],
  outputs: [{ name: 'ip_address', expr: 'ip_address', description: { pt: 'IP do endpoint', en: 'Endpoint IP' } }],
  summary: (v) => String(v.target ?? 'all-apis'),
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const ip = target(ctx, v.ip_address)
    if (ip) {
      if (ip.values.purpose !== 'PRIVATE_SERVICE_CONNECT') out.push({ severity: 'error', path: 'ip_address', msg: { pt: `${ip.name} precisa ter finalidade PRIVATE_SERVICE_CONNECT.`, en: `${ip.name} must have purpose PRIVATE_SERVICE_CONNECT.` } })
      if (isRef(ip.values.network) && isRef(v.network) && ip.values.network.$ref !== v.network.$ref) out.push({ severity: 'error', path: 'ip_address', msg: { pt: `${ip.name} pertence a outra VPC.`, en: `${ip.name} belongs to another VPC.` } })
    }
    return out
  },
}

/** Consumer endpoint for a published service (service attachment). */
export const pscEndpoint: ResourceDef = {
  type: 'google_compute_forwarding_rule',
  label: { pt: 'Endpoint PSC (serviço publicado)', en: 'PSC endpoint (published service)' },
  short: 'PSC',
  description: { pt: 'Private Service Connect: consome um serviço publicado (service attachment) de outro projeto ou de um parceiro por um IP interno.', en: 'Private Service Connect: consumes a published service (service attachment) from another project or a partner through an internal IP.' },
  icon: 'psc',
  color: '#ad1457',
  lane: 'psc',
  prefix: 'psc',
  docs: 'compute_forwarding_rule',
  group: 'network',
  fixed: { load_balancing_scheme: '""' },
  fields: [
    nameField({ pt: 'Nome do endpoint no GCP.', en: 'Endpoint name in GCP.' }),
    regionField,
    {
      attr: 'target',
      kind: 'string',
      label: { pt: 'Service attachment', en: 'Service attachment' },
      help: { pt: 'URI fornecida pelo produtor do serviço.', en: 'URI provided by the service producer.' },
      placeholder: 'projects/producer/regions/us-central1/serviceAttachments/my-service',
      pattern: SERVICE_ATTACHMENT,
      required: true,
    },
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true },
    { attr: 'ip_address', kind: 'ref', label: { pt: 'Endereço IP interno', en: 'Internal IP address' }, targets: ['google_compute_address'], output: 'id', required: true, help: { pt: 'Endereço regional INTERNAL numa sub-rede desta VPC.', en: 'Regional INTERNAL address in a subnet of this VPC.' } },
    { attr: 'allow_psc_global_access', kind: 'bool', label: { pt: 'Acesso global', en: 'Global access' }, help: { pt: 'Permite clientes de outras regiões.', en: 'Allows clients from other regions.' } },
    descriptionField,
    { attr: 'no_automate_dns_zone', kind: 'bool', label: { pt: 'Não criar zona DNS automática', en: 'Skip automatic DNS zone' }, advanced: true },
    { attr: 'recreate_closed_psc', kind: 'bool', label: { pt: 'Recriar se a conexão for fechada', en: 'Recreate if the connection is closed' }, advanced: true },
    projectField,
  ],
  outputs: [
    { name: 'ip_address', expr: 'ip_address', description: { pt: 'IP do endpoint', en: 'Endpoint IP' } },
    { name: 'psc_connection_status', expr: 'psc_connection_status', description: { pt: 'Status da conexão PSC', en: 'PSC connection status' } },
  ],
  summary: (v) => {
    const t = typeof v.target === 'string' ? v.target.split('/').pop() : ''
    return t || '—'
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const ip = target(ctx, v.ip_address)
    if (ip) {
      if (ip.values.address_type !== 'INTERNAL') out.push({ severity: 'error', path: 'ip_address', msg: { pt: `${ip.name} precisa ser INTERNAL.`, en: `${ip.name} must be INTERNAL.` } })
      if (!sameRegion(v.region, ip.values.region)) out.push({ severity: 'error', path: 'ip_address', msg: { pt: `${ip.name} está em outra região.`, en: `${ip.name} is in another region.` } })
      const net = networkOfSubnet(ctx, ip.values.subnetwork)
      if (net && isRef(v.network) && net !== v.network.$ref) out.push({ severity: 'error', path: 'ip_address', msg: { pt: `${ip.name} está numa sub-rede de outra VPC.`, en: `${ip.name} is in a subnet of another VPC.` } })
    }
    const m = typeof v.target === 'string' ? /regions\/([^/]+)\//.exec(v.target) : null
    if (m && typeof v.region === 'string' && v.region && m[1] !== v.region) {
      out.push({ severity: 'error', path: 'target', msg: { pt: `O service attachment está em ${m[1]}; o endpoint precisa estar na mesma região.`, en: `The service attachment is in ${m[1]}; the endpoint must be in the same region.` } })
    }
    return out
  },
}
