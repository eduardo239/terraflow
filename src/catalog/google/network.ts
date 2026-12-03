import { isRef, type Issue, type ResourceDef } from '../types'
import { descriptionField, nameField, projectField } from './common'

export const network: ResourceDef = {
  type: 'google_compute_network',
  label: { pt: 'Rede VPC', en: 'VPC network' },
  short: 'VPC',
  description: { pt: 'Rede virtual global onde ficam sub-redes, regras de firewall e VMs.', en: 'Global virtual network that holds subnets, firewall rules and VMs.' },
  icon: 'network',
  color: '#4285f4',
  lane: 'network',
  prefix: 'vpc',
  docs: 'compute_network',
  group: 'network',
  fields: [
    nameField({ pt: 'Nome da rede no GCP.', en: 'Network name in GCP.' }),
    descriptionField,
    {
      attr: 'auto_create_subnetworks',
      kind: 'bool',
      label: { pt: 'Criar sub-redes automaticamente', en: 'Auto-create subnetworks' },
      help: { pt: 'Desligado = modo personalizado: você define as sub-redes (recomendado).', en: 'Off = custom mode: you define the subnets (recommended).' },
      default: false,
    },
    {
      attr: 'routing_mode',
      kind: 'enum',
      label: { pt: 'Modo de roteamento', en: 'Routing mode' },
      options: ['REGIONAL', 'GLOBAL'],
      default: 'REGIONAL',
    },
    {
      attr: 'mtu',
      kind: 'number',
      label: { pt: 'MTU', en: 'MTU' },
      help: { pt: 'Entre 1300 e 8896 bytes. Vazio = 1460.', en: 'Between 1300 and 8896 bytes. Empty = 1460.' },
      min: 1300,
      max: 8896,
      integer: true,
      advanced: true,
    },
    {
      attr: 'delete_default_routes_on_create',
      kind: 'bool',
      label: { pt: 'Remover rota padrão para a internet', en: 'Delete default internet route' },
      advanced: true,
    },
    projectField,
  ],
  outputs: [
    { name: 'id', expr: 'id', description: { pt: 'ID da rede', en: 'Network ID' } },
    { name: 'self_link', expr: 'self_link', description: { pt: 'URI da rede', en: 'Network URI' } },
  ],
  summary: (v) => `${v.auto_create_subnetworks ? 'auto' : 'custom'} · ${v.routing_mode ?? 'REGIONAL'}`,
  validate: (v, ctx) => {
    const issues: Omit<Issue, 'resource'>[] = []
    const hasSubnets = ctx.resources.some((r) => r.type === 'google_compute_subnetwork' && isRef(r.values.network) && r.values.network.$ref === ctx.self.id)
    if (v.auto_create_subnetworks && hasSubnets) {
      issues.push({ severity: 'warning', path: 'auto_create_subnetworks', msg: { pt: 'Rede em modo automático também cria sub-redes em todas as regiões; prefira o modo personalizado ao definir sub-redes.', en: 'Auto mode also creates subnets in every region; prefer custom mode when defining subnets.' } })
    }
    return issues
  },
}
