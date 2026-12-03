import { isRef, type BlockItem, type Issue, type ResourceDef } from '../types'
import { descriptionField, IPV4, labelsField, nameField, projectField, target } from './common'

const FQDN = {
  re: '^(\\*\\.)?([A-Za-z0-9_]([-A-Za-z0-9_]{0,61}[A-Za-z0-9])?\\.)+$',
  msg: { pt: 'Nome DNS completo terminado em ponto, ex.: exemplo.com.', en: 'Fully qualified DNS name ending with a dot, e.g. example.com.' },
}

export const dnsZone: ResourceDef = {
  type: 'google_dns_managed_zone',
  label: { pt: 'Zona DNS', en: 'DNS zone' },
  short: 'DNS zone',
  description: { pt: 'Zona do Cloud DNS: pública (internet) ou privada (visível só nas VPCs escolhidas).', en: 'Cloud DNS zone: public (internet) or private (visible only in the chosen VPCs).' },
  icon: 'dns',
  color: '#6d4c41',
  lane: 'dns',
  prefix: 'zone',
  docs: 'dns_managed_zone',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome da zona no Cloud DNS (não é o domínio).', en: 'Zone name in Cloud DNS (not the domain).' }),
    { attr: 'dns_name', kind: 'string', label: { pt: 'Domínio', en: 'Domain' }, placeholder: 'exemplo.internal.', required: true, pattern: { ...FQDN, re: FQDN.re.replace('(\\*\\.)?', '') } },
    { attr: 'visibility', kind: 'enum', label: { pt: 'Visibilidade', en: 'Visibility' }, options: ['private', 'public'], default: 'private', required: true },
    {
      attr: 'private_visibility_config',
      kind: 'block',
      label: { pt: 'VPCs com acesso', en: 'VPCs with access' },
      help: { pt: 'Obrigatório em zonas privadas.', en: 'Required for private zones.' },
      max: 1,
      fields: [
        {
          attr: 'networks',
          kind: 'block',
          label: { pt: 'Redes', en: 'Networks' },
          min: 1,
          fields: [{ attr: 'network_url', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true }],
        },
      ],
    },
    descriptionField,
    {
      attr: 'dnssec_config',
      kind: 'block',
      label: { pt: 'DNSSEC', en: 'DNSSEC' },
      help: { pt: 'Só para zonas públicas.', en: 'Public zones only.' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'state', kind: 'enum', label: { pt: 'Estado', en: 'State' }, options: ['on', 'off', 'transfer'], default: 'on' },
        { attr: 'non_existence', kind: 'enum', label: { pt: 'Prova de inexistência', en: 'Non-existence proof' }, options: ['nsec3', 'nsec'] },
      ],
    },
    {
      attr: 'cloud_logging_config',
      kind: 'block',
      label: { pt: 'Logs de consultas', en: 'Query logging' },
      max: 1,
      advanced: true,
      fields: [{ attr: 'enable_logging', kind: 'bool', label: { pt: 'Ativar', en: 'Enable' }, default: true, required: true }],
    },
    { attr: 'force_destroy', kind: 'bool', label: { pt: 'Apagar registros ao destruir', en: 'Delete records on destroy' }, advanced: true },
    labelsField,
    projectField,
  ],
  outputs: [
    { name: 'name_servers', expr: 'name_servers', description: { pt: 'Servidores de nome (delegue o domínio para eles)', en: 'Name servers (delegate the domain to them)' }, when: (v) => v.visibility === 'public' },
  ],
  summary: (v) => `${typeof v.dns_name === 'string' && v.dns_name ? v.dns_name : '—'} · ${v.visibility ?? 'public'}`,
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const pvc = (v.private_visibility_config as BlockItem[] | undefined)?.[0]
    const nets = (pvc?.networks as BlockItem[] | undefined) ?? []
    const priv = v.visibility === 'private'
    if (priv && !nets.length) out.push({ severity: 'error', path: 'private_visibility_config', msg: { pt: 'Zona privada precisa de ao menos uma VPC.', en: 'A private zone needs at least one VPC.' } })
    if (!priv && pvc) out.push({ severity: 'error', path: 'private_visibility_config', msg: { pt: 'Zonas públicas não têm VPCs com acesso.', en: 'Public zones have no VPC access list.' } })
    if (priv && (v.dnssec_config as BlockItem[] | undefined)?.length) out.push({ severity: 'error', path: 'dnssec_config', msg: { pt: 'DNSSEC só existe em zonas públicas.', en: 'DNSSEC only exists for public zones.' } })
    const ids = nets.map((n) => (isRef(n.network_url) ? n.network_url.$ref : '')).filter(Boolean)
    if (new Set(ids).size !== ids.length) out.push({ severity: 'warning', path: 'private_visibility_config', msg: { pt: 'A mesma VPC aparece mais de uma vez.', en: 'The same VPC appears more than once.' } })
    return out
  },
}

const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS', 'PTR']

export const dnsRecord: ResourceDef = {
  type: 'google_dns_record_set',
  label: { pt: 'Registro DNS', en: 'DNS record' },
  short: 'Record',
  description: { pt: 'Conjunto de registros (A, CNAME, TXT…) numa zona do Cloud DNS.', en: 'Record set (A, CNAME, TXT…) in a Cloud DNS zone.' },
  icon: 'record',
  color: '#8d6e63',
  lane: 'records',
  prefix: 'rec',
  docs: 'dns_record_set',
  group: 'network',
  autoName: () => null,
  uniqueKey: (v) => `${isRef(v.managed_zone) ? v.managed_zone.$ref : ''}|${String(v.name ?? '').toLowerCase()}|${String(v.type ?? '')}`,
  fields: [
    { attr: 'managed_zone', kind: 'ref', label: { pt: 'Zona DNS', en: 'DNS zone' }, targets: ['google_dns_managed_zone'], output: 'name', required: true },
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, help: { pt: 'Nome completo, terminado em ponto e dentro do domínio da zona, ex.: www.exemplo.com.', en: 'Full name, ending with a dot and inside the zone domain, e.g. www.example.com.' }, placeholder: 'www.exemplo.com.', required: true, pattern: FQDN },
    { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: RECORD_TYPES, default: 'A', required: true },
    { attr: 'ttl', kind: 'number', label: { pt: 'TTL (s)', en: 'TTL (s)' }, min: 0, max: 2147483647, integer: true, default: 300 },
    { attr: 'rrdatas', kind: 'list', label: { pt: 'Valores', en: 'Values' }, help: { pt: 'A: IPv4. CNAME: um nome terminado em ponto. TXT: texto entre aspas.', en: 'A: IPv4. CNAME: one name ending with a dot. TXT: quoted text.' }, required: true },
    projectField,
  ],
  outputs: [],
  summary: (v) => `${v.type ?? 'A'} ${typeof v.name === 'string' && v.name ? v.name : '—'}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const name = typeof v.name === 'string' ? v.name.toLowerCase() : ''
    const zone = target(ctx, v.managed_zone)
    const domain = zone && typeof zone.values.dns_name === 'string' ? zone.values.dns_name.toLowerCase() : ''
    if (name && domain && name !== domain && !name.endsWith('.' + domain)) {
      out.push({ severity: 'error', path: 'name', msg: { pt: `O nome precisa terminar em ${domain} (domínio da zona ${zone!.name}).`, en: `The name must end with ${domain} (domain of zone ${zone!.name}).` } })
    }
    const data = (v.rrdatas as string[] | undefined) ?? []
    const ipv4 = new RegExp(IPV4.re)
    switch (v.type) {
      case 'A': {
        const bad = data.filter((x) => !ipv4.test(x))
        if (bad.length) out.push({ severity: 'error', path: 'rrdatas', msg: { pt: `Registros A usam IPv4: ${bad.join(', ')}.`, en: `A records take IPv4 addresses: ${bad.join(', ')}.` } })
        break
      }
      case 'AAAA': {
        const bad = data.filter((x) => !/^[0-9a-fA-F:]+$/.test(x) || !x.includes(':'))
        if (bad.length) out.push({ severity: 'error', path: 'rrdatas', msg: { pt: `Registros AAAA usam IPv6: ${bad.join(', ')}.`, en: `AAAA records take IPv6 addresses: ${bad.join(', ')}.` } })
        break
      }
      case 'CNAME':
        if (data.length > 1) out.push({ severity: 'error', path: 'rrdatas', msg: { pt: 'CNAME aceita um único valor.', en: 'CNAME takes a single value.' } })
        if (data.some((x) => !x.endsWith('.'))) out.push({ severity: 'error', path: 'rrdatas', msg: { pt: 'O destino do CNAME precisa terminar em ponto.', en: 'The CNAME target must end with a dot.' } })
        if (name && name === domain) out.push({ severity: 'error', path: 'type', msg: { pt: 'CNAME não pode ficar no topo da zona.', en: 'CNAME cannot be at the zone apex.' } })
        break
      case 'MX':
        if (data.some((x) => !/^\d+\s+\S+\.$/.test(x))) out.push({ severity: 'error', path: 'rrdatas', msg: { pt: 'MX: "prioridade servidor.", ex.: 10 mail.exemplo.com.', en: 'MX: "priority server.", e.g. 10 mail.example.com.' } })
        break
    }
    if (v.type === 'CNAME' || !name) return out
    const cname = ctx.resources.some((r) => r.id !== ctx.self.id && r.type === 'google_dns_record_set' && r.values.type === 'CNAME' && String(r.values.name ?? '').toLowerCase() === name && isRef(r.values.managed_zone) && isRef(v.managed_zone) && r.values.managed_zone.$ref === v.managed_zone.$ref)
    if (cname) out.push({ severity: 'error', path: 'name', msg: { pt: 'Já existe um CNAME com este nome; CNAME não convive com outros tipos.', en: 'A CNAME already uses this name; CNAME cannot coexist with other types.' } })
    return out
  },
}
