import { looksLikeIpv6Cidr, overlaps, parseCidr } from '../../core/cidr'
import { isRef, isRefList, type FieldDef, type ResourceDef, type ResourceLike, type Values } from '../types'
import { AZS, CIDR, find, nameTag, type Out, refTo, subnetsField, tagName, tagsField, vpcField, vpcOf } from './common'

const group = 'aws-network'

/** Subnets whose route table sends 0.0.0.0/0 to an internet gateway. */
export function isPublicSubnet(subnet: ResourceLike, resources: ResourceLike[]): boolean {
  const tables = resources.filter((a) => a.type === 'aws_route_table_association' && isRef(a.values.subnet_id) && a.values.subnet_id.$ref === subnet.id).map((a) => (isRef(a.values.route_table_id) ? a.values.route_table_id.$ref : ''))
  return resources.some((r) => r.type === 'aws_route' && isRef(r.values.route_table_id) && tables.includes(r.values.route_table_id.$ref) && r.values.destination_cidr_block === '0.0.0.0/0' && isRef(r.values.gateway_id) && resources.find((g) => g.id === (r.values.gateway_id as { $ref: string }).$ref)?.type === 'aws_internet_gateway')
}

export const vpc: ResourceDef = {
  type: 'aws_vpc',
  label: { pt: 'VPC', en: 'VPC' },
  short: 'VPC',
  description: { pt: 'Rede isolada numa região, com o bloco CIDR de onde saem as sub-redes.', en: 'Isolated network in a region, with the CIDR block subnets are carved from.' },
  icon: 'network', color: '#8c4fff', lane: 'aws-vpc', group, prefix: 'vpc', docs: 'vpc',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${String(v.cidr_block ?? '')}|${tagName(v)}`,
  fields: [
    { attr: 'cidr_block', kind: 'string', label: { pt: 'Bloco CIDR', en: 'CIDR block' }, help: { pt: 'Entre /16 e /28. Não sobreponha outras redes que vão se conectar (peering, Transit Gateway, VPN).', en: 'Between /16 and /28. Do not overlap networks it will connect to (peering, Transit Gateway, VPN).' }, required: true, default: '10.0.0.0/16', cidr: true, pattern: CIDR },
    { attr: 'enable_dns_hostnames', kind: 'bool', label: { pt: 'Nomes DNS para instâncias', en: 'DNS hostnames for instances' }, help: { pt: 'Necessário para endpoints de interface com DNS privado.', en: 'Needed by interface endpoints with private DNS.' }, default: true },
    { attr: 'enable_dns_support', kind: 'bool', label: { pt: 'Resolução DNS', en: 'DNS resolution' }, default: true },
    { attr: 'instance_tenancy', kind: 'enum', label: { pt: 'Locação', en: 'Tenancy' }, options: ['default', 'dedicated'], advanced: true },
    { attr: 'assign_generated_ipv6_cidr_block', kind: 'bool', label: { pt: 'Bloco IPv6 da Amazon', en: 'Amazon IPv6 block' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da VPC', en: 'VPC ID' } }],
  summary: (v) => String(v.cidr_block ?? '—'),
  validate: (v) => {
    const c = typeof v.cidr_block === 'string' ? parseCidr(v.cidr_block) : null
    return c && (c.prefix < 16 || c.prefix > 28) ? [{ severity: 'error', path: 'cidr_block', msg: { pt: 'A AWS aceita blocos de /16 a /28.', en: 'AWS accepts blocks from /16 to /28.' } }] : []
  },
}

export const subnet: ResourceDef = {
  type: 'aws_subnet',
  label: { pt: 'Sub-rede', en: 'Subnet' },
  short: 'Subnet',
  description: { pt: 'Faixa da VPC numa zona de disponibilidade. Pública = rota para o internet gateway; privada = saída pelo NAT.', en: 'Range of the VPC in one availability zone. Public = route to the internet gateway; private = egress through NAT.' },
  icon: 'subnet', color: '#7d3cff', lane: 'aws-subnet', group, prefix: 'subnet', docs: 'subnet',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${vpcOf(v.vpc_id)}|${String(v.cidr_block ?? '')}`,
  fields: [
    vpcField(),
    { attr: 'cidr_block', kind: 'string', label: { pt: 'Bloco CIDR', en: 'CIDR block' }, required: true, default: '10.0.1.0/24', cidr: true, pattern: CIDR },
    { attr: 'availability_zone', kind: 'string', label: { pt: 'Zona de disponibilidade', en: 'Availability zone' }, help: { pt: 'Espalhe sub-redes por 2 ou 3 zonas.', en: 'Spread subnets across 2 or 3 zones.' }, placeholder: 'us-east-1a', suggestions: AZS, pattern: { re: '^[a-z]{2}(-[a-z]+)+-\\d[a-z]$', msg: { pt: 'Ex.: us-east-1a.', en: 'E.g. us-east-1a.' } } },
    { attr: 'map_public_ip_on_launch', kind: 'bool', label: { pt: 'IP público nas instâncias', en: 'Public IP on instances' }, help: { pt: 'Só em sub-redes públicas.', en: 'Public subnets only.' } },
    { attr: 'ipv6_cidr_block', kind: 'string', label: { pt: 'Bloco IPv6', en: 'IPv6 block' }, advanced: true },
    { attr: 'assign_ipv6_address_on_creation', kind: 'bool', label: { pt: 'IPv6 nas instâncias', en: 'IPv6 on instances' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID da sub-rede', en: 'Subnet ID' } }],
  summary: (v) => `${String(v.cidr_block ?? '—')}${v.availability_zone ? ` · ${String(v.availability_zone)}` : ''}`,
  validate: (v, ctx) => {
    const out: Out = []
    const parent = find(ctx, v.vpc_id)
    const mine = typeof v.cidr_block === 'string' ? parseCidr(v.cidr_block) : null
    const outer = parent && typeof parent.values.cidr_block === 'string' ? parseCidr(parent.values.cidr_block) : null
    if (mine && outer && (mine.start < outer.start || mine.end > outer.end)) out.push({ severity: 'error', path: 'cidr_block', msg: { pt: `${String(v.cidr_block)} está fora da VPC ${parent!.name} (${String(parent!.values.cidr_block)}).`, en: `${String(v.cidr_block)} is outside VPC ${parent!.name} (${String(parent!.values.cidr_block)}).` } })
    if (mine && (mine.prefix < 16 || mine.prefix > 28)) out.push({ severity: 'error', path: 'cidr_block', msg: { pt: 'Sub-redes vão de /16 a /28.', en: 'Subnets range from /16 to /28.' } })
    for (const r of ctx.resources) {
      if (r.id === ctx.self.id || r.type !== 'aws_subnet' || vpcOf(r.values.vpc_id) !== vpcOf(v.vpc_id)) continue
      const other = typeof r.values.cidr_block === 'string' ? parseCidr(r.values.cidr_block) : null
      if (mine && other && overlaps(mine, other)) out.push({ severity: 'error', path: 'cidr_block', msg: { pt: `Sobrepõe a sub-rede ${r.name} (${String(r.values.cidr_block)}).`, en: `Overlaps subnet ${r.name} (${String(r.values.cidr_block)}).` } })
    }
    const pub = isPublicSubnet(ctx.self, ctx.resources)
    if (v.map_public_ip_on_launch === true && !pub) out.push({ severity: 'warning', path: 'map_public_ip_on_launch', msg: { pt: 'Dá IP público mas a sub-rede não tem rota para um internet gateway.', en: 'Assigns public IPs but the subnet has no route to an internet gateway.' } })
    if (!ctx.resources.some((a) => a.type === 'aws_route_table_association' && isRef(a.values.subnet_id) && a.values.subnet_id.$ref === ctx.self.id)) out.push({ severity: 'warning', path: 'vpc_id', msg: { pt: 'Sem associação a uma tabela de rotas, a sub-rede usa a tabela principal da VPC.', en: 'Without a route table association the subnet uses the VPC main route table.' } })
    return out
  },
}

export const internetGateway: ResourceDef = {
  type: 'aws_internet_gateway',
  label: { pt: 'Internet gateway', en: 'Internet gateway' },
  short: 'IGW',
  description: { pt: 'Liga a VPC à internet; sub-redes com rota 0.0.0.0/0 para ele são públicas.', en: 'Connects the VPC to the internet; subnets routing 0.0.0.0/0 to it are public.' },
  icon: 'router', color: '#e7157b', lane: 'aws-gateway', group, prefix: 'igw', docs: 'internet_gateway',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => vpcOf(v.vpc_id),
  fields: [vpcField(), tagsField],
  outputs: [],
  summary: () => 'internet',
}

export const eip: ResourceDef = {
  type: 'aws_eip',
  label: { pt: 'IP elástico', en: 'Elastic IP' },
  short: 'EIP',
  description: { pt: 'IP público fixo, ex.: para um NAT gateway.', en: 'Fixed public IP, e.g. for a NAT gateway.' },
  icon: 'address', color: '#f58536', lane: 'aws-gateway', group, prefix: 'eip', docs: 'eip',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${tagName(v)}|${JSON.stringify(v.address ?? '')}`,
  fields: [
    { attr: 'domain', kind: 'enum', label: { pt: 'Domínio', en: 'Domain' }, options: ['vpc'], default: 'vpc', required: true },
    { attr: 'network_border_group', kind: 'string', label: { pt: 'Grupo de borda', en: 'Network border group' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'public_ip', expr: 'public_ip', description: { pt: 'IP público', en: 'Public IP' } }],
  summary: () => 'eip',
  validate: (_v, ctx) => (ctx.resources.some((r) => r.type === 'aws_nat_gateway' && isRef(r.values.allocation_id) && r.values.allocation_id.$ref === ctx.self.id) ? [] : [{ severity: 'warning', path: 'domain', msg: { pt: 'IP elástico sem uso também é cobrado.', en: 'An unused Elastic IP is billed too.' } }]),
}

export const natGateway: ResourceDef = {
  type: 'aws_nat_gateway',
  label: { pt: 'NAT gateway', en: 'NAT gateway' },
  short: 'NAT',
  description: { pt: 'Saída para a internet das sub-redes privadas. Público: fica numa sub-rede pública com IP elástico.', en: 'Internet egress for private subnets. Public: lives in a public subnet with an Elastic IP.' },
  icon: 'nat', color: '#ff9900', lane: 'aws-gateway', group, prefix: 'nat', docs: 'nat_gateway',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${JSON.stringify(v.subnet_id ?? '')}|${tagName(v)}`,
  fields: [
    refTo('subnet_id', { pt: 'Sub-rede (pública)', en: 'Subnet (public)' }, ['aws_subnet'], 'id', { required: true }),
    refTo('allocation_id', { pt: 'IP elástico', en: 'Elastic IP' }, ['aws_eip']),
    { attr: 'connectivity_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, help: { pt: 'private = só para outras redes (sem internet).', en: 'private = to other networks only (no internet).' }, options: ['public', 'private'], default: 'public' },
    tagsField,
  ],
  outputs: [],
  summary: (v) => String(v.connectivity_type ?? 'public'),
  validate: (v, ctx) => {
    const out: Out = []
    const pub = v.connectivity_type !== 'private'
    if (pub && !v.allocation_id) out.push({ severity: 'error', path: 'allocation_id', msg: { pt: 'NAT público precisa de um IP elástico.', en: 'A public NAT needs an Elastic IP.' } })
    if (!pub && v.allocation_id) out.push({ severity: 'error', path: 'allocation_id', msg: { pt: 'NAT privado não usa IP elástico.', en: 'A private NAT takes no Elastic IP.' } })
    const s = find(ctx, v.subnet_id)
    if (pub && s && !isPublicSubnet(s, ctx.resources)) out.push({ severity: 'error', path: 'subnet_id', msg: { pt: `A sub-rede ${s.name} não é pública (sem rota 0.0.0.0/0 para o internet gateway); o NAT não sairia para a internet.`, en: `Subnet ${s.name} is not public (no 0.0.0.0/0 route to the internet gateway); the NAT would not reach the internet.` } })
    return out
  },
}

export const routeTable: ResourceDef = {
  type: 'aws_route_table',
  label: { pt: 'Tabela de rotas', en: 'Route table' },
  short: 'Route table',
  description: { pt: 'Rotas aplicadas às sub-redes associadas. Use uma pública e uma privada por zona.', en: 'Routes applied to associated subnets. Use one public and one private per zone.' },
  icon: 'table', color: '#6f42c1', lane: 'aws-route', group, prefix: 'rt', docs: 'route_table',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${vpcOf(v.vpc_id)}|${tagName(v)}`,
  fields: [vpcField(), tagsField],
  outputs: [],
  summary: (v) => tagName(v) || '—',
}

const ROUTE_TARGETS = ['gateway_id', 'nat_gateway_id', 'transit_gateway_id', 'vpc_peering_connection_id', 'vpc_endpoint_id'] as const

export const route: ResourceDef = {
  type: 'aws_route',
  label: { pt: 'Rota', en: 'Route' },
  short: 'Route',
  description: { pt: 'Destino → alvo (internet gateway, NAT, Transit Gateway, peering ou endpoint).', en: 'Destination → target (internet gateway, NAT, Transit Gateway, peering or endpoint).' },
  icon: 'bgp', color: '#5a32a3', lane: 'aws-route', group, prefix: 'route', docs: 'route',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.route_table_id ?? '')}|${String(v.destination_cidr_block ?? v.destination_ipv6_cidr_block ?? '')}`,
  fields: [
    refTo('route_table_id', { pt: 'Tabela de rotas', en: 'Route table' }, ['aws_route_table'], 'id', { required: true }),
    { attr: 'destination_cidr_block', kind: 'string', label: { pt: 'Destino (CIDR)', en: 'Destination (CIDR)' }, default: '0.0.0.0/0', cidr: true, pattern: CIDR },
    { attr: 'destination_ipv6_cidr_block', kind: 'string', label: { pt: 'Destino IPv6', en: 'IPv6 destination' }, advanced: true },
    refTo('gateway_id', { pt: 'Internet gateway', en: 'Internet gateway' }, ['aws_internet_gateway'], 'id', { autoLink: false }),
    refTo('nat_gateway_id', { pt: 'NAT gateway', en: 'NAT gateway' }, ['aws_nat_gateway'], 'id', { autoLink: false }),
    refTo('transit_gateway_id', { pt: 'Transit Gateway', en: 'Transit Gateway' }, ['aws_ec2_transit_gateway'], 'id', { autoLink: false }),
    refTo('vpc_peering_connection_id', { pt: 'Peering de VPC', en: 'VPC peering' }, ['aws_vpc_peering_connection'], 'id', { autoLink: false }),
    refTo('vpc_endpoint_id', { pt: 'Endpoint de VPC (Gateway Load Balancer)', en: 'VPC endpoint (Gateway Load Balancer)' }, ['aws_vpc_endpoint'], 'id', { autoLink: false, advanced: true }),
  ],
  outputs: [],
  summary: (v) => {
    const t = ROUTE_TARGETS.find((k) => v[k])
    return `${String(v.destination_cidr_block ?? v.destination_ipv6_cidr_block ?? '?')} → ${t ? t.replace(/_id$/, '').replace('gateway', 'igw').replace('nat_igw', 'nat') : '?'}`
  },
  validate: (v, ctx) => {
    const out: Out = []
    const targets = ROUTE_TARGETS.filter((k) => v[k])
    if (targets.length !== 1) out.push({ severity: 'error', path: 'gateway_id', msg: { pt: 'Escolha exatamente um alvo para a rota.', en: 'Choose exactly one route target.' } })
    if (!v.destination_cidr_block === !v.destination_ipv6_cidr_block) out.push({ severity: 'error', path: 'destination_cidr_block', msg: { pt: 'Use um destino IPv4 OU IPv6.', en: 'Use an IPv4 OR an IPv6 destination.' } })
    if (typeof v.destination_ipv6_cidr_block === 'string' && v.destination_ipv6_cidr_block && !looksLikeIpv6Cidr(v.destination_ipv6_cidr_block)) out.push({ severity: 'error', path: 'destination_ipv6_cidr_block', msg: { pt: 'CIDR IPv6 inválido.', en: 'Invalid IPv6 CIDR.' } })
    const rt = find(ctx, v.route_table_id)
    for (const k of ['gateway_id', 'nat_gateway_id'] as const) {
      const t = find(ctx, v[k])
      const tv = t?.type === 'aws_nat_gateway' ? find(ctx, t.values.subnet_id)?.values.vpc_id : t?.values.vpc_id
      if (rt && t && tv !== undefined && vpcOf(tv) !== vpcOf(rt.values.vpc_id)) out.push({ severity: 'error', path: k, msg: { pt: `${t.name} é de outra VPC.`, en: `${t.name} belongs to another VPC.` } })
    }
    const dup = ctx.resources.find((r) => r.id !== ctx.self.id && r.type === 'aws_route' && JSON.stringify(r.values.route_table_id) === JSON.stringify(v.route_table_id) && r.values.destination_cidr_block === v.destination_cidr_block && v.destination_cidr_block)
    if (dup) out.push({ severity: 'error', path: 'destination_cidr_block', msg: { pt: `A rota ${dup.name} já cobre ${String(v.destination_cidr_block)} nesta tabela.`, en: `Route ${dup.name} already covers ${String(v.destination_cidr_block)} in this table.` } })
    return out
  },
}

export const routeAssociation: ResourceDef = {
  type: 'aws_route_table_association',
  label: { pt: 'Associação de sub-rede', en: 'Subnet association' },
  short: 'RT association',
  description: { pt: 'Liga uma sub-rede a uma tabela de rotas.', en: 'Attaches a subnet to a route table.' },
  icon: 'share', color: '#8a63d2', lane: 'aws-route', group, prefix: 'rta', docs: 'route_table_association',
  autoName: () => null, uniqueKey: (v) => JSON.stringify(v.subnet_id ?? v.gateway_id ?? ''),
  fields: [
    refTo('subnet_id', { pt: 'Sub-rede', en: 'Subnet' }, ['aws_subnet']),
    refTo('route_table_id', { pt: 'Tabela de rotas', en: 'Route table' }, ['aws_route_table'], 'id', { required: true }),
    refTo('gateway_id', { pt: 'Ou gateway (edge association)', en: 'Or gateway (edge association)' }, ['aws_internet_gateway'], 'id', { autoLink: false, advanced: true }),
  ],
  outputs: [],
  summary: () => 'subnet → table',
  validate: (v, ctx) => {
    const out: Out = []
    if (!v.subnet_id === !v.gateway_id) out.push({ severity: 'error', path: 'subnet_id', msg: { pt: 'Associe uma sub-rede OU um gateway.', en: 'Associate a subnet OR a gateway.' } })
    const s = find(ctx, v.subnet_id), rt = find(ctx, v.route_table_id)
    if (s && rt && vpcOf(s.values.vpc_id) !== vpcOf(rt.values.vpc_id)) out.push({ severity: 'error', path: 'route_table_id', msg: { pt: `A tabela ${rt.name} é de outra VPC.`, en: `Table ${rt.name} belongs to another VPC.` } })
    return out
  },
}

export const securityGroup: ResourceDef = {
  type: 'aws_security_group',
  label: { pt: 'Security group', en: 'Security group' },
  short: 'SG',
  description: { pt: 'Firewall com estado ligado às interfaces. As regras são recursos separados (entrada e saída).', en: 'Stateful firewall attached to interfaces. Rules are separate resources (ingress and egress).' },
  icon: 'firewall', color: '#dd344c', lane: 'aws-sg', group, prefix: 'sg', docs: 'security_group',
  autoName: (b) => b.replace(/_/g, '-').slice(0, 255), uniqueKey: (v) => `${vpcOf(v.vpc_id)}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^(?!sg-)[ -~]{1,255}$', msg: { pt: 'Até 255 caracteres ASCII, sem começar com sg-.', en: 'Up to 255 ASCII characters, not starting with sg-.' } } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, help: { pt: 'Mudar a descrição recria o security group.', en: 'Changing the description recreates the security group.' }, default: 'Managed by Terraform' },
    vpcField(),
    { attr: 'revoke_rules_on_delete', kind: 'bool', label: { pt: 'Revogar regras ao apagar', en: 'Revoke rules on delete' }, help: { pt: 'Evita travar o destroy quando outro grupo referencia este.', en: 'Avoids a stuck destroy when another group references this one.' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do security group', en: 'Security group ID' } }],
  summary: (v) => String(v.name ?? '—'),
  validate: (_v, ctx) => (ctx.resources.some((r) => r.type === 'aws_vpc_security_group_egress_rule' && isRef(r.values.security_group_id) && r.values.security_group_id.$ref === ctx.self.id)
    ? []
    : [{ severity: 'warning', path: 'name', msg: { pt: 'Sem regra de saída: o Terraform remove a regra padrão e nada sai deste grupo.', en: 'No egress rule: Terraform removes the default rule and nothing leaves this group.' } }]),
}

const SENSITIVE: Record<number, string> = { 22: 'SSH', 3389: 'RDP', 3306: 'MySQL', 5432: 'PostgreSQL', 6379: 'Redis', 27017: 'MongoDB', 1433: 'SQL Server' }

const ruleFields = (dir: 'in' | 'out'): FieldDef[] => [
  refTo('security_group_id', { pt: 'Security group', en: 'Security group' }, ['aws_security_group'], 'id', { required: true }),
  { attr: 'ip_protocol', kind: 'string', label: { pt: 'Protocolo', en: 'Protocol' }, help: { pt: '-1 = todos (sem portas).', en: '-1 = all (no ports).' }, required: true, default: dir === 'in' ? 'tcp' : '-1', suggestions: ['tcp', 'udp', 'icmp', '-1'] },
  { attr: 'from_port', kind: 'number', label: { pt: 'Porta inicial', en: 'From port' }, default: dir === 'in' ? 443 : undefined, min: -1, max: 65535, integer: true },
  { attr: 'to_port', kind: 'number', label: { pt: 'Porta final', en: 'To port' }, default: dir === 'in' ? 443 : undefined, min: -1, max: 65535, integer: true },
  { attr: 'cidr_ipv4', kind: 'string', label: { pt: dir === 'in' ? 'Origem (CIDR IPv4)' : 'Destino (CIDR IPv4)', en: dir === 'in' ? 'Source (IPv4 CIDR)' : 'Destination (IPv4 CIDR)' }, default: dir === 'out' ? '0.0.0.0/0' : undefined, cidr: true, pattern: CIDR, ref: { targets: ['aws_vpc', 'aws_subnet'], output: 'cidr_block' } },
  refTo('referenced_security_group_id', { pt: dir === 'in' ? 'Ou origem: outro security group' : 'Ou destino: outro security group', en: dir === 'in' ? 'Or source: another security group' : 'Or destination: another security group' }, ['aws_security_group'], 'id', { autoLink: false }),
  { attr: 'cidr_ipv6', kind: 'string', label: { pt: 'CIDR IPv6', en: 'IPv6 CIDR' }, advanced: true },
  { attr: 'prefix_list_id', kind: 'string', label: { pt: 'Prefix list', en: 'Prefix list' }, placeholder: 'pl-…', advanced: true },
  { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
  tagsField,
]

const ruleIssues = (dir: 'in' | 'out') => (v: Values, ctx: { self: ResourceLike; resources: ResourceLike[] }): Out => {
  const out: Out = []
  const sources = ['cidr_ipv4', 'cidr_ipv6', 'referenced_security_group_id', 'prefix_list_id'].filter((k) => v[k] !== undefined && v[k] !== '')
  if (sources.length !== 1) out.push({ severity: 'error', path: 'cidr_ipv4', msg: { pt: `Defina exatamente ${dir === 'in' ? 'uma origem' : 'um destino'}: CIDR IPv4, CIDR IPv6, security group ou prefix list.`, en: `Set exactly one ${dir === 'in' ? 'source' : 'destination'}: IPv4 CIDR, IPv6 CIDR, security group or prefix list.` } })
  const all = v.ip_protocol === '-1' || v.ip_protocol === 'all'
  if (all && (v.from_port !== undefined || v.to_port !== undefined)) out.push({ severity: 'error', path: 'from_port', msg: { pt: 'Protocolo -1 (todos) não usa portas.', en: 'Protocol -1 (all) takes no ports.' } })
  if (!all && ['tcp', 'udp', '6', '17'].includes(String(v.ip_protocol)) && (v.from_port === undefined || v.to_port === undefined)) out.push({ severity: 'error', path: 'from_port', msg: { pt: 'TCP e UDP precisam de porta inicial e final.', en: 'TCP and UDP need from and to ports.' } })
  if (typeof v.from_port === 'number' && typeof v.to_port === 'number' && v.to_port < v.from_port) out.push({ severity: 'error', path: 'to_port', msg: { pt: 'Porta final menor que a inicial.', en: 'To port is lower than from port.' } })
  if (dir === 'in' && (v.cidr_ipv4 === '0.0.0.0/0' || v.cidr_ipv6 === '::/0')) {
    const lo = typeof v.from_port === 'number' ? v.from_port : 0, hi = typeof v.to_port === 'number' ? v.to_port : 65535
    const exposed = all ? Object.values(SENSITIVE) : Object.entries(SENSITIVE).filter(([p]) => Number(p) >= lo && Number(p) <= hi).map(([, n]) => n)
    if (exposed.length) out.push({ severity: 'warning', path: 'cidr_ipv4', msg: { pt: `Expõe ${exposed.join(', ')} para a internet. Prefira o Session Manager ou faixas restritas.`, en: `Exposes ${exposed.join(', ')} to the internet. Prefer Session Manager or narrow ranges.` } })
  }
  const sg = find(ctx, v.security_group_id), other = find(ctx, v.referenced_security_group_id)
  if (sg && other && vpcOf(sg.values.vpc_id) !== vpcOf(other.values.vpc_id)) out.push({ severity: 'warning', path: 'referenced_security_group_id', msg: { pt: `${other.name} é de outra VPC; só funciona com peering ou Transit Gateway com referência de grupos.`, en: `${other.name} is in another VPC; it only works with peering or a Transit Gateway with group referencing.` } })
  return out
}

export const ingressRule: ResourceDef = {
  type: 'aws_vpc_security_group_ingress_rule',
  label: { pt: 'Regra de entrada', en: 'Ingress rule' },
  short: 'SG ingress',
  description: { pt: 'Permite tráfego de entrada num security group.', en: 'Allows inbound traffic to a security group.' },
  icon: 'firewall', color: '#f05164', lane: 'aws-sg-rule', group, prefix: 'allow_in', docs: 'vpc_security_group_ingress_rule',
  autoName: () => null, uniqueKey: (v) => JSON.stringify([v.security_group_id, v.ip_protocol, v.from_port, v.to_port, v.cidr_ipv4, v.referenced_security_group_id, v.cidr_ipv6, v.prefix_list_id]),
  fields: ruleFields('in'),
  outputs: [],
  summary: (v) => `${String(v.ip_protocol ?? '?')}${v.from_port !== undefined ? `/${String(v.from_port)}${v.to_port !== v.from_port ? `-${String(v.to_port)}` : ''}` : ''} ← ${typeof v.cidr_ipv4 === 'string' ? v.cidr_ipv4 : v.referenced_security_group_id ? 'sg' : '…'}`,
  validate: ruleIssues('in'),
}

export const egressRule: ResourceDef = {
  type: 'aws_vpc_security_group_egress_rule',
  label: { pt: 'Regra de saída', en: 'Egress rule' },
  short: 'SG egress',
  description: { pt: 'Permite tráfego de saída de um security group.', en: 'Allows outbound traffic from a security group.' },
  icon: 'firewall', color: '#c7254e', lane: 'aws-sg-rule', group, prefix: 'allow_out', docs: 'vpc_security_group_egress_rule',
  autoName: () => null, uniqueKey: (v) => JSON.stringify([v.security_group_id, v.ip_protocol, v.from_port, v.to_port, v.cidr_ipv4, v.referenced_security_group_id, v.cidr_ipv6, v.prefix_list_id]),
  fields: ruleFields('out'),
  outputs: [],
  summary: (v) => `${String(v.ip_protocol ?? '?')} → ${typeof v.cidr_ipv4 === 'string' ? v.cidr_ipv4 : v.referenced_security_group_id ? 'sg' : '…'}`,
  validate: ruleIssues('out'),
}

export const vpcEndpoint: ResourceDef = {
  type: 'aws_vpc_endpoint',
  label: { pt: 'Endpoint de VPC', en: 'VPC endpoint' },
  short: 'Endpoint',
  description: { pt: 'Acesso privado a serviços da AWS sem passar pela internet. Gateway (S3, DynamoDB, grátis) ou Interface (PrivateLink).', en: 'Private access to AWS services without the internet. Gateway (S3, DynamoDB, free) or Interface (PrivateLink).' },
  icon: 'psc', color: '#3f8624', lane: 'aws-gateway', group, prefix: 'endpoint', docs: 'vpc_endpoint',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${vpcOf(v.vpc_id)}|${String(v.service_name ?? '')}`,
  fields: [
    vpcField(),
    { attr: 'service_name', kind: 'string', label: { pt: 'Serviço', en: 'Service' }, help: { pt: 'com.amazonaws.REGIÃO.serviço, na região do provider.', en: 'com.amazonaws.REGION.service, in the provider region.' }, required: true, default: 'com.amazonaws.us-east-1.s3', suggestions: ['s3', 'dynamodb', 'ssm', 'ssmmessages', 'ec2messages', 'ecr.api', 'ecr.dkr', 'logs', 'sts', 'secretsmanager', 'kms'].map((s) => `com.amazonaws.us-east-1.${s}`), pattern: { re: '^com\\.amazonaws\\.[a-z0-9-]+\\.[a-z0-9.-]+$|^com\\.amazonaws\\.vpce\\.\\S+$', msg: { pt: 'Ex.: com.amazonaws.us-east-1.s3.', en: 'E.g. com.amazonaws.us-east-1.s3.' } } },
    { attr: 'vpc_endpoint_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['Gateway', 'Interface', 'GatewayLoadBalancer'], default: 'Gateway' },
    { attr: 'route_table_ids', kind: 'refs', label: { pt: 'Tabelas de rotas (Gateway)', en: 'Route tables (Gateway)' }, targets: ['aws_route_table'], output: 'id', literal: { re: '^rtb-[0-9a-f]{8,17}$', msg: { pt: 'Use rtb-….', en: 'Use rtb-….' } } },
    subnetsField('subnet_ids'),
    { attr: 'security_group_ids', kind: 'refs', label: { pt: 'Security groups (Interface)', en: 'Security groups (Interface)' }, targets: ['aws_security_group'], output: 'id', literal: { re: '^sg-[0-9a-f]{8,17}$', msg: { pt: 'Use sg-….', en: 'Use sg-….' } } },
    { attr: 'private_dns_enabled', kind: 'bool', label: { pt: 'DNS privado (Interface)', en: 'Private DNS (Interface)' } },
    { attr: 'policy', kind: 'string', label: { pt: 'Política do endpoint (JSON)', en: 'Endpoint policy (JSON)' }, multiline: true, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${String(v.service_name ?? '').replace(/^com\.amazonaws\.[^.]+\./, '')} · ${String(v.vpc_endpoint_type ?? 'Gateway')}`,
  validate: (v, ctx) => {
    const out: Out = []
    const type = String(v.vpc_endpoint_type ?? 'Gateway')
    const svc = String(v.service_name ?? '').replace(/^com\.amazonaws\.[^.]+\./, '')
    const rts = isRefList(v.route_table_ids) ? v.route_table_ids : [], subs = isRefList(v.subnet_ids) ? v.subnet_ids : [], sgs = isRefList(v.security_group_ids) ? v.security_group_ids : []
    if (type === 'Gateway' && !['s3', 'dynamodb'].includes(svc)) out.push({ severity: 'error', path: 'vpc_endpoint_type', msg: { pt: 'Endpoints Gateway só existem para S3 e DynamoDB.', en: 'Gateway endpoints exist only for S3 and DynamoDB.' } })
    if (type === 'Gateway' && (subs.length || sgs.length || v.private_dns_enabled !== undefined)) out.push({ severity: 'error', path: 'subnet_ids', msg: { pt: 'Endpoint Gateway usa tabelas de rotas, não sub-redes, security groups nem DNS privado.', en: 'A Gateway endpoint uses route tables, not subnets, security groups or private DNS.' } })
    if (type === 'Gateway' && !rts.length) out.push({ severity: 'warning', path: 'route_table_ids', msg: { pt: 'Sem tabelas de rotas o endpoint não é usado.', en: 'Without route tables the endpoint is not used.' } })
    if (type === 'Interface' && rts.length) out.push({ severity: 'error', path: 'route_table_ids', msg: { pt: 'Endpoint Interface usa sub-redes, não tabelas de rotas.', en: 'An Interface endpoint uses subnets, not route tables.' } })
    if (type === 'Interface' && !subs.length) out.push({ severity: 'error', path: 'subnet_ids', msg: { pt: 'Escolha as sub-redes (uma por zona).', en: 'Choose the subnets (one per zone).' } })
    const v2 = find(ctx, v.vpc_id)
    if (type === 'Interface' && v.private_dns_enabled === true && v2 && v2.values.enable_dns_hostnames !== true) out.push({ severity: 'error', path: 'private_dns_enabled', msg: { pt: `DNS privado exige "nomes DNS para instâncias" na VPC ${v2.name}.`, en: `Private DNS requires "DNS hostnames" on VPC ${v2.name}.` } })
    return out
  },
}

export const vpcPeering: ResourceDef = {
  type: 'aws_vpc_peering_connection',
  label: { pt: 'Peering de VPC', en: 'VPC peering' },
  short: 'Peering',
  description: { pt: 'Liga duas VPCs (mesma conta ou não). Sem trânsito: cada par precisa do próprio peering e das rotas.', en: 'Connects two VPCs (same account or not). Non-transitive: each pair needs its own peering and routes.' },
  icon: 'psa', color: '#a166ff', lane: 'aws-connect', group, prefix: 'peering', docs: 'vpc_peering_connection',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => [vpcOf(v.vpc_id), vpcOf(v.peer_vpc_id)].sort().join('|'),
  fields: [
    vpcField(),
    { ...vpcField(), attr: 'peer_vpc_id', label: { pt: 'VPC par', en: 'Peer VPC' }, autoLink: false },
    { attr: 'auto_accept', kind: 'bool', label: { pt: 'Aceitar automaticamente', en: 'Auto-accept' }, help: { pt: 'Só na mesma conta e região.', en: 'Same account and region only.' }, default: true },
    { attr: 'peer_owner_id', kind: 'string', label: { pt: 'Conta do par', en: 'Peer account' }, pattern: { re: '^\\d{12}$', msg: { pt: '12 dígitos.', en: '12 digits.' } }, advanced: true },
    { attr: 'peer_region', kind: 'string', label: { pt: 'Região do par', en: 'Peer region' }, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: () => 'peering',
  validate: (v, ctx) => {
    const out: Out = []
    if (vpcOf(v.vpc_id) && vpcOf(v.vpc_id) === vpcOf(v.peer_vpc_id)) out.push({ severity: 'error', path: 'peer_vpc_id', msg: { pt: 'Uma VPC não faz peering com ela mesma.', en: 'A VPC cannot peer with itself.' } })
    const a = find(ctx, v.vpc_id), b = find(ctx, v.peer_vpc_id)
    const ca = a && typeof a.values.cidr_block === 'string' ? parseCidr(a.values.cidr_block) : null, cb = b && typeof b.values.cidr_block === 'string' ? parseCidr(b.values.cidr_block) : null
    if (ca && cb && overlaps(ca, cb)) out.push({ severity: 'error', path: 'peer_vpc_id', msg: { pt: `As VPCs ${a!.name} e ${b!.name} têm blocos sobrepostos; peering não aceita.`, en: `VPCs ${a!.name} and ${b!.name} overlap; peering does not allow it.` } })
    if (v.auto_accept === true && (v.peer_owner_id || v.peer_region)) out.push({ severity: 'error', path: 'auto_accept', msg: { pt: 'Entre contas ou regiões o outro lado precisa aceitar (aws_vpc_peering_connection_accepter).', en: 'Across accounts or regions the other side must accept (aws_vpc_peering_connection_accepter).' } })
    if (!ctx.resources.some((r) => r.type === 'aws_route' && isRef(r.values.vpc_peering_connection_id) && r.values.vpc_peering_connection_id.$ref === ctx.self.id)) out.push({ severity: 'warning', path: 'vpc_id', msg: { pt: 'Sem rotas apontando para o peering, nenhum tráfego passa por ele.', en: 'Without routes pointing to the peering no traffic uses it.' } })
    return out
  },
}

export const transitGateway: ResourceDef = {
  type: 'aws_ec2_transit_gateway',
  label: { pt: 'Transit Gateway', en: 'Transit Gateway' },
  short: 'TGW',
  description: { pt: 'Hub regional que liga muitas VPCs, VPNs e Direct Connect, com roteamento transitivo.', en: 'Regional hub connecting many VPCs, VPNs and Direct Connect, with transitive routing.' },
  icon: 'interconnect', color: '#7aa116', lane: 'aws-vpc', group, prefix: 'tgw', docs: 'ec2_transit_gateway',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => tagName(v),
  fields: [
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'amazon_side_asn', kind: 'number', label: { pt: 'ASN do lado da Amazon', en: 'Amazon side ASN' }, default: 64512, min: 64512, max: 4294967294, integer: true },
    { attr: 'default_route_table_association', kind: 'enum', label: { pt: 'Associar à tabela padrão', en: 'Associate with default table' }, options: ['enable', 'disable'] },
    { attr: 'default_route_table_propagation', kind: 'enum', label: { pt: 'Propagar para a tabela padrão', en: 'Propagate to default table' }, options: ['enable', 'disable'] },
    { attr: 'dns_support', kind: 'enum', label: { pt: 'DNS entre VPCs', en: 'DNS across VPCs' }, options: ['enable', 'disable'] },
    { attr: 'security_group_referencing_support', kind: 'enum', label: { pt: 'Referência a security groups', en: 'Security group referencing' }, options: ['enable', 'disable'], advanced: true },
    { attr: 'auto_accept_shared_attachments', kind: 'enum', label: { pt: 'Aceitar anexos compartilhados', en: 'Auto-accept shared attachments' }, options: ['enable', 'disable'], advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do Transit Gateway', en: 'Transit Gateway ID' } }],
  summary: (v) => `ASN ${String(v.amazon_side_asn ?? 64512)}`,
}

export const tgwAttachment: ResourceDef = {
  type: 'aws_ec2_transit_gateway_vpc_attachment',
  label: { pt: 'Anexo de VPC ao Transit Gateway', en: 'Transit Gateway VPC attachment' },
  short: 'TGW attachment',
  description: { pt: 'Conecta uma VPC ao Transit Gateway por uma sub-rede em cada zona.', en: 'Connects a VPC to the Transit Gateway through one subnet per zone.' },
  icon: 'tunnel', color: '#8fb92a', lane: 'aws-connect', group, prefix: 'tgw_attach', docs: 'ec2_transit_gateway_vpc_attachment',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${JSON.stringify(v.transit_gateway_id ?? '')}|${vpcOf(v.vpc_id)}`,
  fields: [
    refTo('transit_gateway_id', { pt: 'Transit Gateway', en: 'Transit Gateway' }, ['aws_ec2_transit_gateway'], 'id', { required: true }),
    vpcField(),
    subnetsField('subnet_ids', true),
    { attr: 'appliance_mode_support', kind: 'enum', label: { pt: 'Modo appliance (firewall)', en: 'Appliance mode (firewall)' }, options: ['enable', 'disable'], advanced: true },
    { attr: 'dns_support', kind: 'enum', label: { pt: 'DNS', en: 'DNS' }, options: ['enable', 'disable'], advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${isRefList(v.subnet_ids) ? v.subnet_ids.length : 0} subnet(s)`,
  validate: (v, ctx) => {
    const out: Out = []
    const subs = (isRefList(v.subnet_ids) ? v.subnet_ids : []).map((s) => find(ctx, s)).filter((s): s is ResourceLike => !!s)
    for (const s of subs) if (vpcOf(s.values.vpc_id) !== vpcOf(v.vpc_id)) out.push({ severity: 'error', path: 'subnet_ids', msg: { pt: `A sub-rede ${s.name} é de outra VPC.`, en: `Subnet ${s.name} belongs to another VPC.` } })
    const azs = subs.map((s) => s.values.availability_zone).filter((z): z is string => typeof z === 'string')
    if (new Set(azs).size !== azs.length) out.push({ severity: 'error', path: 'subnet_ids', msg: { pt: 'Use no máximo uma sub-rede por zona.', en: 'Use at most one subnet per zone.' } })
    return out
  },
}

export const logGroup: ResourceDef = {
  type: 'aws_cloudwatch_log_group',
  label: { pt: 'Grupo de logs (CloudWatch)', en: 'Log group (CloudWatch)' },
  short: 'Log group',
  description: { pt: 'Guarda logs, ex.: VPC Flow Logs, com retenção definida.', en: 'Stores logs, e.g. VPC Flow Logs, with a set retention.' },
  icon: 'record', color: '#e7157b', lane: 'aws-connect', group, prefix: 'logs', docs: 'cloudwatch_log_group',
  autoName: (b) => `/${b.replace(/_/g, '-')}`, uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[\\w./#-]{1,512}$', msg: { pt: 'Letras, números, _ . / # e -.', en: 'Letters, digits, _ . / # and -.' } } },
    { attr: 'retention_in_days', kind: 'number', label: { pt: 'Retenção (dias)', en: 'Retention (days)' }, help: { pt: '0 = para sempre (e cobra para sempre).', en: '0 = forever (and billed forever).' }, default: 90, min: 0, integer: true },
    { attr: 'log_group_class', kind: 'enum', label: { pt: 'Classe', en: 'Class' }, options: ['STANDARD', 'INFREQUENT_ACCESS'], advanced: true },
    { attr: 'kms_key_id', kind: 'string', label: { pt: 'Chave KMS', en: 'KMS key' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN do grupo', en: 'Group ARN' } }],
  summary: (v) => `${String(v.retention_in_days ?? '∞')}d`,
  validate: (v) => {
    const ok = [0, 1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653]
    return typeof v.retention_in_days === 'number' && !ok.includes(v.retention_in_days) ? [{ severity: 'error', path: 'retention_in_days', msg: { pt: `Valores aceitos: ${ok.join(', ')}.`, en: `Allowed values: ${ok.join(', ')}.` } }] : []
  },
}

export const flowLog: ResourceDef = {
  type: 'aws_flow_log',
  label: { pt: 'VPC Flow Logs', en: 'VPC Flow Logs' },
  short: 'Flow log',
  description: { pt: 'Registra o tráfego aceito e rejeitado da VPC no CloudWatch ou no S3.', en: 'Records accepted and rejected VPC traffic to CloudWatch or S3.' },
  icon: 'event', color: '#d13212', lane: 'aws-connect', group, prefix: 'flow_log', docs: 'flow_log',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => `${vpcOf(v.vpc_id)}|${JSON.stringify(v.subnet_id ?? '')}|${JSON.stringify(v.log_destination ?? '')}`,
  fields: [
    refTo('vpc_id', { pt: 'VPC', en: 'VPC' }, ['aws_vpc']),
    refTo('subnet_id', { pt: 'Ou sub-rede', en: 'Or subnet' }, ['aws_subnet'], 'id', { autoLink: false, advanced: true }),
    { attr: 'traffic_type', kind: 'enum', label: { pt: 'Tráfego', en: 'Traffic' }, options: ['ALL', 'ACCEPT', 'REJECT'], default: 'ALL' },
    { attr: 'log_destination_type', kind: 'enum', label: { pt: 'Destino', en: 'Destination' }, options: ['cloud-watch-logs', 's3', 'kinesis-data-firehose'], default: 'cloud-watch-logs' },
    refTo('log_destination', { pt: 'Grupo de logs ou bucket (ARN)', en: 'Log group or bucket (ARN)' }, ['aws_cloudwatch_log_group'], 'arn', { pattern: { re: '^arn:aws[a-z-]*:\\S+$', msg: { pt: 'Um ARN.', en: 'An ARN.' } } }),
    refTo('iam_role_arn', { pt: 'Papel IAM (CloudWatch)', en: 'IAM role (CloudWatch)' }, ['aws_iam_role'], 'arn', { autoLink: false }),
    { attr: 'max_aggregation_interval', kind: 'number', label: { pt: 'Agregação (s)', en: 'Aggregation (s)' }, help: { pt: '60 ou 600.', en: '60 or 600.' }, min: 60, max: 600, integer: true, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${String(v.traffic_type ?? 'ALL')} → ${String(v.log_destination_type ?? 'cloud-watch-logs')}`,
  validate: (v) => {
    const out: Out = []
    if (!v.vpc_id === !v.subnet_id) out.push({ severity: 'error', path: 'vpc_id', msg: { pt: 'Registre uma VPC OU uma sub-rede.', en: 'Log a VPC OR a subnet.' } })
    const cw = (v.log_destination_type ?? 'cloud-watch-logs') === 'cloud-watch-logs'
    if (cw && !v.iam_role_arn) out.push({ severity: 'error', path: 'iam_role_arn', msg: { pt: 'Para o CloudWatch o Flow Logs precisa de um papel que possa gravar logs.', en: 'For CloudWatch, Flow Logs needs a role allowed to write logs.' } })
    if (!cw && v.iam_role_arn) out.push({ severity: 'warning', path: 'iam_role_arn', msg: { pt: 'No S3 o papel não é usado; a permissão vem da política do bucket.', en: 'For S3 the role is not used; access comes from the bucket policy.' } })
    if (!v.log_destination) out.push({ severity: 'error', path: 'log_destination', msg: { pt: 'Escolha o grupo de logs ou o bucket.', en: 'Choose the log group or bucket.' } })
    if (v.max_aggregation_interval !== undefined && v.max_aggregation_interval !== 60 && v.max_aggregation_interval !== 600) out.push({ severity: 'error', path: 'max_aggregation_interval', msg: { pt: 'Use 60 ou 600.', en: 'Use 60 or 600.' } })
    return out
  },
}
