import { isRef, isRefList, isVar, type BlockItem, type Issue, type ResourceDef, type ResourceLike, type ValidateCtx, type Value } from '../types'
import { descriptionField, IPV4, ipInCidr, labelsField, nameField, projectField, regionField, sameRegion, target } from './common'

const LINK_LOCAL = '169.254.0.0/16'
const IP_RANGE = { re: '^(\\d{1,3}\\.){3}\\d{1,3}/\\d{1,2}$', msg: { pt: 'IP com prefixo, ex.: 169.254.0.1/30.', en: 'IP with prefix, e.g. 169.254.0.1/30.' } }
const routerAsn = (r: ResourceLike | undefined) => {
  const asn = (r?.values.bgp as BlockItem[] | undefined)?.[0]?.asn
  return typeof asn === 'number' ? asn : undefined
}
const sameRouter = (a: Value, b: Value) => !isRef(a) || !isRef(b) || a.$ref === b.$ref
const networkOf = (ctx: ValidateCtx, v: Value) => { const r = target(ctx, v); return r && isRef(r.values.network) ? r.values.network.$ref : undefined }

// ------------------------------------------------------------------ HA VPN

export const haVpnGateway: ResourceDef = {
  type: 'google_compute_ha_vpn_gateway',
  label: { pt: 'Gateway HA VPN', en: 'HA VPN gateway' },
  short: 'HA VPN',
  description: { pt: 'Gateway de VPN com duas interfaces (SLA de 99,99% com dois túneis).', en: 'VPN gateway with two interfaces (99.99% SLA with two tunnels).' },
  icon: 'vpn',
  color: '#00838f',
  lane: 'vpn-gateway',
  group: 'hybrid',
  prefix: 'vpngw',
  docs: 'compute_ha_vpn_gateway',
  fields: [
    nameField({ pt: 'Nome do gateway.', en: 'Gateway name.' }),
    { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', required: true },
    regionField,
    descriptionField,
    { attr: 'stack_type', kind: 'enum', label: { pt: 'Pilha IP', en: 'IP stack' }, options: ['IPV4_ONLY', 'IPV4_IPV6'], advanced: true },
    {
      attr: 'vpn_interfaces',
      kind: 'block',
      label: { pt: 'HA VPN sobre Interconnect', en: 'HA VPN over Interconnect' },
      help: { pt: 'Só para VPN criptografada sobre anexos do Interconnect.', en: 'Only for encrypted VPN over Interconnect attachments.' },
      max: 2,
      advanced: true,
      fields: [
        { attr: 'id', kind: 'number', label: { pt: 'Interface', en: 'Interface' }, min: 0, max: 1, integer: true },
        { attr: 'interconnect_attachment', kind: 'ref', label: { pt: 'Anexo do Interconnect', en: 'Interconnect attachment' }, targets: ['google_compute_interconnect_attachment'], output: 'self_link' },
      ],
    },
    labelsField,
    projectField,
  ],
  outputs: [
    { name: 'interface0_ip', expr: 'vpn_interfaces[0].ip_address', description: { pt: 'IP público da interface 0', en: 'Public IP of interface 0' } },
    { name: 'interface1_ip', expr: 'vpn_interfaces[1].ip_address', description: { pt: 'IP público da interface 1', en: 'Public IP of interface 1' } },
  ],
  summary: (v) => (typeof v.region === 'string' ? v.region : 'var.region'),
  validate: (_v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const tunnels = ctx.resources.filter((r) => r.type === 'google_compute_vpn_tunnel' && isRef(r.values.vpn_gateway) && r.values.vpn_gateway.$ref === ctx.self.id)
    const used = new Set(tunnels.map((t) => t.values.vpn_gateway_interface))
    if (tunnels.length && !(used.has(0) && used.has(1))) {
      out.push({ severity: 'warning', path: 'name', msg: { pt: 'Para o SLA de 99,99% use túneis nas duas interfaces (0 e 1).', en: 'For the 99.99% SLA use tunnels on both interfaces (0 and 1).' } })
    }
    return out
  },
}

const REDUNDANCY: Record<string, number> = { SINGLE_IP_INTERNALLY_REDUNDANT: 1, TWO_IPS_REDUNDANCY: 2, FOUR_IPS_REDUNDANCY: 4 }

export const externalVpnGateway: ResourceDef = {
  type: 'google_compute_external_vpn_gateway',
  label: { pt: 'Gateway VPN externo (peer)', en: 'External VPN gateway (peer)' },
  short: 'Peer VPN',
  description: { pt: 'Representa o equipamento de VPN do outro lado (on-premises ou outra nuvem).', en: 'Represents the VPN device on the other side (on-premises or another cloud).' },
  icon: 'vpn-peer',
  color: '#4dd0e1',
  lane: 'vpn-gateway',
  group: 'hybrid',
  prefix: 'peergw',
  docs: 'compute_external_vpn_gateway',
  fields: [
    nameField({ pt: 'Nome do gateway externo.', en: 'External gateway name.' }),
    { attr: 'redundancy_type', kind: 'enum', label: { pt: 'Redundância', en: 'Redundancy' }, help: { pt: '1, 2 ou 4 IPs públicos do lado de lá.', en: '1, 2 or 4 public IPs on the other side.' }, options: Object.keys(REDUNDANCY), default: 'TWO_IPS_REDUNDANCY' },
    {
      attr: 'interface',
      kind: 'block',
      label: { pt: 'Interfaces', en: 'Interfaces' },
      max: 4,
      fields: [
        { attr: 'id', kind: 'number', label: { pt: 'Número', en: 'Number' }, min: 0, max: 3, integer: true, default: 0, required: true },
        { attr: 'ip_address', kind: 'string', label: { pt: 'IP público', en: 'Public IP' }, placeholder: '203.0.113.10', pattern: IPV4, required: true },
      ],
    },
    descriptionField,
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'id', expr: 'id', description: { pt: 'ID do gateway externo', en: 'External gateway ID' } }],
  summary: (v) => ((v.interface as BlockItem[] | undefined) ?? []).map((i) => i.ip_address).filter(Boolean).join(', ') || '—',
  validate: (v) => {
    const out: Omit<Issue, 'resource'>[] = []
    const ifs = (v.interface as BlockItem[] | undefined) ?? []
    const want = REDUNDANCY[String(v.redundancy_type ?? 'TWO_IPS_REDUNDANCY')] ?? 2
    if (ifs.length !== want) out.push({ severity: 'error', path: 'interface', msg: { pt: `${v.redundancy_type ?? 'TWO_IPS_REDUNDANCY'} exige ${want} interface(s).`, en: `${v.redundancy_type ?? 'TWO_IPS_REDUNDANCY'} requires ${want} interface(s).` } })
    const ids = ifs.map((i) => i.id)
    if (new Set(ids).size !== ids.length) out.push({ severity: 'error', path: 'interface', msg: { pt: 'Números de interface repetidos.', en: 'Duplicate interface numbers.' } })
    ifs.forEach((i, n) => { if (typeof i.id === 'number' && i.id >= want) out.push({ severity: 'error', path: `interface.${n}.id`, msg: { pt: `Use de 0 a ${want - 1}.`, en: `Use 0 to ${want - 1}.` } }) })
    return out
  },
}

export const vpnTunnel: ResourceDef = {
  type: 'google_compute_vpn_tunnel',
  label: { pt: 'Túnel VPN', en: 'VPN tunnel' },
  short: 'Tunnel',
  description: { pt: 'Túnel IPsec de uma interface do HA VPN até o peer, com rotas dinâmicas (BGP) no Cloud Router.', en: 'IPsec tunnel from an HA VPN interface to the peer, with dynamic routes (BGP) on the Cloud Router.' },
  icon: 'tunnel',
  color: '#0097a7',
  lane: 'link',
  group: 'hybrid',
  prefix: 'tunnel',
  docs: 'compute_vpn_tunnel',
  fields: [
    nameField({ pt: 'Nome do túnel.', en: 'Tunnel name.' }),
    regionField,
    { attr: 'vpn_gateway', kind: 'ref', label: { pt: 'Gateway HA VPN', en: 'HA VPN gateway' }, targets: ['google_compute_ha_vpn_gateway'], output: 'id', required: true },
    { attr: 'vpn_gateway_interface', kind: 'number', label: { pt: 'Interface do gateway', en: 'Gateway interface' }, min: 0, max: 1, integer: true, default: 0, required: true },
    { attr: 'peer_external_gateway', kind: 'ref', label: { pt: 'Gateway externo', en: 'External gateway' }, targets: ['google_compute_external_vpn_gateway'], output: 'id', help: { pt: 'Peer fora do Google Cloud.', en: 'Peer outside Google Cloud.' } },
    { attr: 'peer_external_gateway_interface', kind: 'number', label: { pt: 'Interface do gateway externo', en: 'External gateway interface' }, min: 0, max: 3, integer: true },
    { attr: 'peer_gcp_gateway', kind: 'ref', label: { pt: 'Gateway HA VPN do peer (GCP ↔ GCP)', en: 'Peer HA VPN gateway (GCP ↔ GCP)' }, targets: ['google_compute_ha_vpn_gateway'], output: 'id' },
    { attr: 'router', kind: 'ref', label: { pt: 'Cloud Router', en: 'Cloud Router' }, targets: ['google_compute_router'], output: 'id', required: true },
    {
      attr: 'shared_secret',
      kind: 'string',
      label: { pt: 'Chave pré-compartilhada', en: 'Pre-shared key' },
      help: { pt: 'Use var.vpn_shared_secret (variável sensível, passe com TF_VAR_vpn_shared_secret).', en: 'Use var.vpn_shared_secret (sensitive variable, pass it with TF_VAR_vpn_shared_secret).' },
      default: { $var: 'vpn_shared_secret' },
      vars: ['vpn_shared_secret'],
      required: true,
    },
    { attr: 'ike_version', kind: 'number', label: { pt: 'Versão IKE', en: 'IKE version' }, min: 1, max: 2, integer: true, default: 2, advanced: true },
    descriptionField,
    labelsField,
    projectField,
  ],
  outputs: [{ name: 'self_link', expr: 'self_link', description: { pt: 'URI do túnel', en: 'Tunnel URI' } }],
  summary: (v) => `if${typeof v.vpn_gateway_interface === 'number' ? v.vpn_gateway_interface : '?'} → ${isRef(v.peer_gcp_gateway) ? 'GCP' : `peer if${typeof v.peer_external_gateway_interface === 'number' ? v.peer_external_gateway_interface : '?'}`}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const ext = isRef(v.peer_external_gateway), gcp = isRef(v.peer_gcp_gateway)
    if (ext === gcp) out.push({ severity: 'error', path: 'peer_external_gateway', msg: { pt: 'Escolha um peer: gateway externo ou gateway HA VPN do GCP.', en: 'Pick one peer: an external gateway or a GCP HA VPN gateway.' } })
    if (ext && typeof v.peer_external_gateway_interface !== 'number') out.push({ severity: 'error', path: 'peer_external_gateway_interface', msg: { pt: 'Informe a interface do gateway externo.', en: 'Set the external gateway interface.' } })
    if (!ext && typeof v.peer_external_gateway_interface === 'number') out.push({ severity: 'error', path: 'peer_external_gateway_interface', msg: { pt: 'Só com gateway externo.', en: 'External gateway only.' } })
    const peer = target(ctx, v.peer_external_gateway)
    if (peer && typeof v.peer_external_gateway_interface === 'number') {
      const ids = ((peer.values.interface as BlockItem[] | undefined) ?? []).map((i) => i.id)
      if (!ids.includes(v.peer_external_gateway_interface)) out.push({ severity: 'error', path: 'peer_external_gateway_interface', msg: { pt: `O gateway ${peer.name} não tem a interface ${v.peer_external_gateway_interface}.`, en: `Gateway ${peer.name} has no interface ${v.peer_external_gateway_interface}.` } })
    }
    if (isRef(v.peer_gcp_gateway) && isRef(v.vpn_gateway) && v.peer_gcp_gateway.$ref === v.vpn_gateway.$ref) out.push({ severity: 'error', path: 'peer_gcp_gateway', msg: { pt: 'O peer não pode ser o próprio gateway.', en: 'The peer cannot be the gateway itself.' } })
    const gw = target(ctx, v.vpn_gateway), router = target(ctx, v.router)
    if (gw && router && networkOf(ctx, v.vpn_gateway) !== networkOf(ctx, v.router)) out.push({ severity: 'error', path: 'router', msg: { pt: 'O Cloud Router e o gateway precisam estar na mesma VPC.', en: 'The Cloud Router and the gateway must be in the same VPC.' } })
    for (const [r, path] of [[gw, 'vpn_gateway'], [router, 'router']] as const) {
      if (r && !sameRegion(v.region, r.values.region)) out.push({ severity: 'error', path, msg: { pt: `${r.name} está em outra região.`, en: `${r.name} is in another region.` } })
    }
    if (router && routerAsn(router) === undefined) out.push({ severity: 'error', path: 'router', msg: { pt: `Ative o BGP (ASN) no Cloud Router ${router.name} para rotas dinâmicas.`, en: `Enable BGP (ASN) on Cloud Router ${router.name} for dynamic routes.` } })
    if (typeof v.shared_secret === 'string' && v.shared_secret) out.push({ severity: 'warning', path: 'shared_secret', msg: { pt: 'Chave em texto fica no código e no histórico do git; prefira var.vpn_shared_secret.', en: 'A literal key ends up in code and git history; prefer var.vpn_shared_secret.' } })
    const dup = ctx.resources.some((r) => r.id !== ctx.self.id && r.type === 'google_compute_vpn_tunnel' && JSON.stringify(r.values.vpn_gateway) === JSON.stringify(v.vpn_gateway) && r.values.vpn_gateway_interface === v.vpn_gateway_interface && JSON.stringify(r.values.peer_external_gateway) === JSON.stringify(v.peer_external_gateway) && r.values.peer_external_gateway_interface === v.peer_external_gateway_interface && JSON.stringify(r.values.peer_gcp_gateway) === JSON.stringify(v.peer_gcp_gateway))
    if (dup) out.push({ severity: 'error', path: 'vpn_gateway_interface', msg: { pt: 'Já existe um túnel entre estas mesmas interfaces.', en: 'A tunnel already connects these same interfaces.' } })
    return out
  },
}

// ------------------------------------------------------------------ Cloud Router BGP sessions

export const routerInterface: ResourceDef = {
  type: 'google_compute_router_interface',
  label: { pt: 'Interface do Cloud Router', en: 'Cloud Router interface' },
  short: 'Interface',
  description: { pt: 'Interface BGP do Cloud Router num túnel VPN ou anexo do Interconnect.', en: 'Cloud Router BGP interface on a VPN tunnel or Interconnect attachment.' },
  icon: 'bgp',
  color: '#5e35b1',
  lane: 'bgp',
  group: 'hybrid',
  prefix: 'rif',
  docs: 'compute_router_interface',
  fields: [
    nameField({ pt: 'Nome da interface.', en: 'Interface name.' }),
    { attr: 'router', kind: 'ref', label: { pt: 'Cloud Router', en: 'Cloud Router' }, targets: ['google_compute_router'], output: 'name', required: true },
    regionField,
    { attr: 'vpn_tunnel', kind: 'ref', label: { pt: 'Túnel VPN', en: 'VPN tunnel' }, targets: ['google_compute_vpn_tunnel'], output: 'name' },
    { attr: 'interconnect_attachment', kind: 'ref', label: { pt: 'Anexo do Interconnect', en: 'Interconnect attachment' }, targets: ['google_compute_interconnect_attachment'], output: 'name' },
    {
      attr: 'ip_range',
      kind: 'string',
      label: { pt: 'IP do Cloud Router', en: 'Cloud Router IP' },
      help: { pt: 'VPN: um /30 de 169.254.0.0/16, ex.: 169.254.0.1/30. Interconnect: aponte para o anexo (cloud_router_ip_address).', en: 'VPN: a /30 from 169.254.0.0/16, e.g. 169.254.0.1/30. Interconnect: point to the attachment (cloud_router_ip_address).' },
      placeholder: '169.254.0.1/30',
      pattern: IP_RANGE,
      ref: { targets: ['google_compute_interconnect_attachment'], output: 'cloud_router_ip_address' },
    },
    projectField,
  ],
  outputs: [],
  summary: (v) => (typeof v.ip_range === 'string' ? v.ip_range : isRef(v.interconnect_attachment) ? 'interconnect' : '—'),
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const tun = isRef(v.vpn_tunnel), att = isRef(v.interconnect_attachment)
    if (tun === att) out.push({ severity: 'error', path: 'vpn_tunnel', msg: { pt: 'Escolha um túnel VPN ou um anexo do Interconnect.', en: 'Pick a VPN tunnel or an Interconnect attachment.' } })
    const link = target(ctx, tun ? v.vpn_tunnel : v.interconnect_attachment)
    if (link && !sameRouter(link.values.router, v.router)) out.push({ severity: 'error', path: 'router', msg: { pt: `${link.name} usa outro Cloud Router.`, en: `${link.name} uses another Cloud Router.` } })
    if (typeof v.ip_range === 'string' && tun) {
      const [ip, len] = v.ip_range.split('/')
      if (ipInCidr(ip, LINK_LOCAL) === false) out.push({ severity: 'error', path: 'ip_range', msg: { pt: 'Use um endereço de 169.254.0.0/16.', en: 'Use an address from 169.254.0.0/16.' } })
      if (len !== '30') out.push({ severity: 'warning', path: 'ip_range', msg: { pt: 'Sessões BGP de VPN normalmente usam /30.', en: 'VPN BGP sessions usually use /30.' } })
    }
    if (tun && !v.ip_range) out.push({ severity: 'error', path: 'ip_range', msg: { pt: 'Informe o IP do Cloud Router no túnel.', en: 'Set the Cloud Router IP on the tunnel.' } })
    return out
  },
}

export const routerPeer: ResourceDef = {
  type: 'google_compute_router_peer',
  label: { pt: 'Sessão BGP (peer)', en: 'BGP session (peer)' },
  short: 'BGP peer',
  description: { pt: 'Sessão BGP do Cloud Router com o roteador do outro lado.', en: 'Cloud Router BGP session with the router on the other side.' },
  icon: 'bgp',
  color: '#7e57c2',
  lane: 'bgp',
  group: 'hybrid',
  prefix: 'peer',
  docs: 'compute_router_peer',
  fields: [
    nameField({ pt: 'Nome da sessão.', en: 'Session name.' }),
    { attr: 'router', kind: 'ref', label: { pt: 'Cloud Router', en: 'Cloud Router' }, targets: ['google_compute_router'], output: 'name', required: true },
    regionField,
    { attr: 'interface', kind: 'ref', label: { pt: 'Interface do Cloud Router', en: 'Cloud Router interface' }, targets: ['google_compute_router_interface'], output: 'name', required: true },
    { attr: 'peer_ip_address', kind: 'string', label: { pt: 'IP BGP do peer', en: 'Peer BGP IP' }, placeholder: '169.254.0.2', pattern: IPV4 },
    { attr: 'peer_asn', kind: 'number', label: { pt: 'ASN do peer', en: 'Peer ASN' }, required: true, min: 1, max: 4294967294, integer: true, default: 65001 },
    { attr: 'advertised_route_priority', kind: 'number', label: { pt: 'Prioridade das rotas (MED)', en: 'Route priority (MED)' }, help: { pt: 'Menor = preferida. Use valores diferentes para ativo/passivo.', en: 'Lower = preferred. Use different values for active/passive.' }, min: 0, max: 65535, integer: true },
    { attr: 'advertise_mode', kind: 'enum', label: { pt: 'Modo de anúncio', en: 'Advertise mode' }, options: ['DEFAULT', 'CUSTOM'], advanced: true },
    { attr: 'advertised_groups', kind: 'list', label: { pt: 'Grupos anunciados', en: 'Advertised groups' }, suggestions: ['ALL_SUBNETS'], advanced: true },
    {
      attr: 'advertised_ip_ranges', kind: 'block', label: { pt: 'Faixas anunciadas', en: 'Advertised ranges' }, advanced: true,
      fields: [
        { attr: 'range', kind: 'string', label: { pt: 'Faixa CIDR', en: 'CIDR range' }, required: true, cidr: true, placeholder: '10.0.0.0/8' },
        { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
      ],
    },
    {
      attr: 'bfd', kind: 'block', label: { pt: 'BFD', en: 'BFD' }, help: { pt: 'Detecção rápida de falha do link.', en: 'Fast link failure detection.' }, max: 1, advanced: true,
      fields: [
        { attr: 'session_initialization_mode', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['ACTIVE', 'PASSIVE', 'DISABLED'], default: 'ACTIVE', required: true },
        { attr: 'min_transmit_interval', kind: 'number', label: { pt: 'Envio mínimo (ms)', en: 'Min transmit (ms)' }, min: 1000, max: 30000, integer: true },
        { attr: 'min_receive_interval', kind: 'number', label: { pt: 'Recebimento mínimo (ms)', en: 'Min receive (ms)' }, min: 1000, max: 30000, integer: true },
        { attr: 'multiplier', kind: 'number', label: { pt: 'Multiplicador', en: 'Multiplier' }, min: 5, max: 16, integer: true },
      ],
    },
    { attr: 'enable', kind: 'bool', label: { pt: 'Ativa', en: 'Enabled' }, advanced: true },
    projectField,
  ],
  outputs: [],
  summary: (v) => `AS${typeof v.peer_asn === 'number' ? v.peer_asn : '?'} · ${typeof v.peer_ip_address === 'string' ? v.peer_ip_address : '—'}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const iface = target(ctx, v.interface)
    const router = target(ctx, v.router)
    if (iface && !sameRouter(iface.values.router, v.router)) out.push({ severity: 'error', path: 'interface', msg: { pt: 'A interface pertence a outro Cloud Router.', en: 'The interface belongs to another Cloud Router.' } })
    const asn = routerAsn(router)
    if (router && asn === undefined) out.push({ severity: 'error', path: 'router', msg: { pt: `Ative o BGP (ASN) no Cloud Router ${router.name}.`, en: `Enable BGP (ASN) on Cloud Router ${router.name}.` } })
    if (asn !== undefined && v.peer_asn === asn && !isRef(iface?.values.interconnect_attachment)) out.push({ severity: 'error', path: 'peer_asn', msg: { pt: 'O ASN do peer precisa ser diferente do ASN do Cloud Router.', en: "The peer ASN must differ from the Cloud Router's ASN." } })
    const range = iface && typeof iface.values.ip_range === 'string' ? iface.values.ip_range : undefined
    if (range && typeof v.peer_ip_address === 'string') {
      const [own] = range.split('/')
      if (ipInCidr(v.peer_ip_address, range) === false) out.push({ severity: 'error', path: 'peer_ip_address', msg: { pt: `O IP do peer precisa estar em ${range}.`, en: `The peer IP must be inside ${range}.` } })
      if (v.peer_ip_address === own) out.push({ severity: 'error', path: 'peer_ip_address', msg: { pt: 'O IP do peer é o mesmo do Cloud Router.', en: 'The peer IP equals the Cloud Router IP.' } })
    }
    if (iface && isRef(iface.values.vpn_tunnel) && !v.peer_ip_address) out.push({ severity: 'error', path: 'peer_ip_address', msg: { pt: 'Informe o IP BGP do peer.', en: 'Set the peer BGP IP.' } })
    const custom = v.advertise_mode === 'CUSTOM'
    const hasCustom = ((v.advertised_groups as string[] | undefined) ?? []).length > 0 || ((v.advertised_ip_ranges as BlockItem[] | undefined) ?? []).length > 0
    if (!custom && hasCustom) out.push({ severity: 'error', path: 'advertise_mode', msg: { pt: 'Grupos e faixas anunciadas exigem o modo CUSTOM.', en: 'Advertised groups and ranges require CUSTOM mode.' } })
    return out
  },
}

// ------------------------------------------------------------------ Interconnect

export const interconnectAttachment: ResourceDef = {
  type: 'google_compute_interconnect_attachment',
  label: { pt: 'Anexo do Interconnect (VLAN)', en: 'Interconnect attachment (VLAN)' },
  short: 'VLAN',
  description: { pt: 'VLAN do Dedicated ou Partner Interconnect ligada a um Cloud Router.', en: 'Dedicated or Partner Interconnect VLAN attached to a Cloud Router.' },
  icon: 'interconnect',
  color: '#00695c',
  lane: 'link',
  group: 'hybrid',
  prefix: 'vlan',
  docs: 'compute_interconnect_attachment',
  fields: [
    nameField({ pt: 'Nome do anexo.', en: 'Attachment name.' }),
    regionField,
    { attr: 'router', kind: 'ref', label: { pt: 'Cloud Router', en: 'Cloud Router' }, targets: ['google_compute_router'], output: 'id', required: true },
    { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, help: { pt: 'PARTNER = via provedor parceiro (gera chave de pareamento). DEDICATED = conexão física própria.', en: 'PARTNER = through a partner provider (generates a pairing key). DEDICATED = your own physical connection.' }, options: ['PARTNER', 'DEDICATED'], default: 'PARTNER' },
    { attr: 'edge_availability_domain', kind: 'enum', label: { pt: 'Domínio de disponibilidade', en: 'Availability domain' }, help: { pt: 'PARTNER: crie dois anexos, um em cada domínio, para 99,99%.', en: 'PARTNER: create two attachments, one per domain, for 99.99%.' }, options: ['AVAILABILITY_DOMAIN_1', 'AVAILABILITY_DOMAIN_2', 'AVAILABILITY_DOMAIN_ANY'] },
    { attr: 'interconnect', kind: 'string', label: { pt: 'Interconnect', en: 'Interconnect' }, help: { pt: 'DEDICATED: URI da conexão física.', en: 'DEDICATED: URI of the physical connection.' }, placeholder: 'projects/p/global/interconnects/my-interconnect' },
    { attr: 'vlan_tag8021q', kind: 'number', label: { pt: 'VLAN (802.1Q)', en: 'VLAN (802.1Q)' }, help: { pt: 'DEDICATED: 2–4093.', en: 'DEDICATED: 2–4093.' }, min: 2, max: 4093, integer: true },
    { attr: 'bandwidth', kind: 'enum', label: { pt: 'Banda', en: 'Bandwidth' }, help: { pt: 'DEDICATED.', en: 'DEDICATED.' }, options: ['BPS_50M', 'BPS_100M', 'BPS_200M', 'BPS_300M', 'BPS_400M', 'BPS_500M', 'BPS_1G', 'BPS_2G', 'BPS_5G', 'BPS_10G', 'BPS_20G', 'BPS_50G', 'BPS_100G'] },
    { attr: 'mtu', kind: 'enum', label: { pt: 'MTU', en: 'MTU' }, options: ['1440', '1460', '1500', '8896'], advanced: true },
    { attr: 'admin_enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, help: { pt: 'PARTNER: deixe desligado até o parceiro provisionar, se preferir ativar manualmente.', en: 'PARTNER: keep off until the partner provisions it, if you prefer to activate manually.' }, advanced: true },
    { attr: 'encryption', kind: 'enum', label: { pt: 'Criptografia', en: 'Encryption' }, help: { pt: 'IPSEC = HA VPN sobre Interconnect.', en: 'IPSEC = HA VPN over Interconnect.' }, options: ['NONE', 'IPSEC'], advanced: true },
    { attr: 'ipsec_internal_addresses', kind: 'refs', label: { pt: 'Faixas para os gateways de VPN', en: 'Ranges for the VPN gateways' }, targets: ['google_compute_address'], output: 'self_link', help: { pt: 'Endereços com finalidade IPSEC_INTERCONNECT.', en: 'Addresses with purpose IPSEC_INTERCONNECT.' }, advanced: true },
    { attr: 'candidate_subnets', kind: 'list', label: { pt: 'Sub-redes candidatas (BGP)', en: 'Candidate subnets (BGP)' }, placeholder: '169.254.10.0/29', advanced: true },
    descriptionField,
    labelsField,
    projectField,
  ],
  outputs: [
    { name: 'pairing_key', expr: 'pairing_key', description: { pt: 'Chave para informar ao parceiro', en: 'Key to give to the partner' }, when: (v) => v.type !== 'DEDICATED' },
    { name: 'cloud_router_ip_address', expr: 'cloud_router_ip_address', description: { pt: 'IP BGP do Cloud Router', en: 'Cloud Router BGP IP' } },
    { name: 'customer_router_ip_address', expr: 'customer_router_ip_address', description: { pt: 'IP BGP do seu roteador', en: 'Your router BGP IP' } },
  ],
  summary: (v) => `${v.type ?? 'PARTNER'}${typeof v.vlan_tag8021q === 'number' ? ` · VLAN ${v.vlan_tag8021q}` : ''}${typeof v.edge_availability_domain === 'string' ? ' · ' + v.edge_availability_domain.replace('AVAILABILITY_DOMAIN_', 'AD') : ''}`,
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const dedicated = v.type === 'DEDICATED'
    const router = target(ctx, v.router)
    const asn = routerAsn(router)
    if (dedicated) {
      if (!v.interconnect) out.push({ severity: 'error', path: 'interconnect', msg: { pt: 'DEDICATED precisa da URI do Interconnect.', en: 'DEDICATED needs the Interconnect URI.' } })
      if (v.edge_availability_domain) out.push({ severity: 'error', path: 'edge_availability_domain', msg: { pt: 'Domínio de disponibilidade só em PARTNER.', en: 'Availability domain only for PARTNER.' } })
      if (router && asn === undefined) out.push({ severity: 'error', path: 'router', msg: { pt: `Ative o BGP (ASN) no Cloud Router ${router.name}.`, en: `Enable BGP (ASN) on Cloud Router ${router.name}.` } })
    } else {
      if (!v.edge_availability_domain) out.push({ severity: 'error', path: 'edge_availability_domain', msg: { pt: 'PARTNER precisa do domínio de disponibilidade.', en: 'PARTNER needs the availability domain.' } })
      for (const k of ['interconnect', 'vlan_tag8021q', 'bandwidth', 'candidate_subnets'] as const) {
        if (v[k] !== undefined) out.push({ severity: 'error', path: k, msg: { pt: 'No PARTNER isso é definido pelo parceiro.', en: 'For PARTNER this is set by the partner.' } })
      }
      if (router && asn !== 16550) out.push({ severity: 'error', path: 'router', msg: { pt: `Partner Interconnect exige o Cloud Router ${router.name} com ASN 16550.`, en: `Partner Interconnect requires Cloud Router ${router.name} with ASN 16550.` } })
    }
    if (router && !sameRegion(v.region, router.values.region)) out.push({ severity: 'error', path: 'region', msg: { pt: `O Cloud Router ${router.name} está em outra região.`, en: `Cloud Router ${router.name} is in another region.` } })
    const ipsec = v.encryption === 'IPSEC'
    const addrs = isRefList(v.ipsec_internal_addresses) ? v.ipsec_internal_addresses.filter(isRef) : []
    if (ipsec && router && router.values.encrypted_interconnect_router !== true) out.push({ severity: 'error', path: 'encryption', msg: { pt: `IPSEC exige o Cloud Router ${router.name} marcado como "para Interconnect criptografado".`, en: `IPSEC requires Cloud Router ${router.name} flagged "for encrypted Interconnect".` } })
    if (!ipsec && addrs.length) out.push({ severity: 'error', path: 'ipsec_internal_addresses', msg: { pt: 'Só com criptografia IPSEC.', en: 'IPSEC encryption only.' } })
    for (const a of addrs) {
      const ad = target(ctx, a)
      if (ad && ad.values.purpose !== 'IPSEC_INTERCONNECT') out.push({ severity: 'error', path: 'ipsec_internal_addresses', msg: { pt: `${ad.name} precisa ter finalidade IPSEC_INTERCONNECT.`, en: `${ad.name} must have purpose IPSEC_INTERCONNECT.` } })
    }
    if (!dedicated && typeof v.edge_availability_domain === 'string' && v.edge_availability_domain !== 'AVAILABILITY_DOMAIN_ANY') {
      const domains = new Set(ctx.resources.filter((r) => r.type === 'google_compute_interconnect_attachment' && r.values.type !== 'DEDICATED' && !isVar(r.values.edge_availability_domain)).map((r) => r.values.edge_availability_domain))
      if (domains.size === 1) out.push({ severity: 'warning', path: 'edge_availability_domain', msg: { pt: 'Para 99,99% crie outro anexo no outro domínio de disponibilidade.', en: 'For 99.99% create another attachment in the other availability domain.' } })
    }
    return out
  },
}
