import { isRef, isRefList, type BlockItem, type FieldDef, type RefsField, type ResourceDef, type ResourceLike, type StringField, type Values } from '../types'
import { find, nameTag, type Out, refTo, subnetsField, tagName, tagsField, vpcField, vpcOf } from './common'
import { isPublicSubnet } from './network'

const compute = 'aws-compute'
const containers = 'aws-containers'

const first = (v: Values[string]) => (v as BlockItem[] | undefined)?.[0]
const dash = (b: string, max: number) => b.replace(/_/g, '-').replace(/[^A-Za-z0-9-]/g, '-').slice(0, max).replace(/-+$/, '')

export const AL2023 = 'resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64'
const AMI_SUGGESTIONS = [AL2023, 'resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64', 'resolve:ssm:/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id']
const AMI = { re: '^(ami-[0-9a-f]{8,17}|resolve:ssm:\\S+)$', msg: { pt: 'Use ami-… ou resolve:ssm:/caminho/do/parâmetro.', en: 'Use ami-… or resolve:ssm:/parameter/path.' } }
const INSTANCE_TYPES = ['t3.micro', 't3.small', 't3.medium', 't4g.small', 'm7i.large', 'm7g.large', 'c7i.large', 'r7i.large', 'g6.xlarge']
const sgRefs = (attr = 'vpc_security_group_ids', label: StringField['label'] = { pt: 'Security groups', en: 'Security groups' }): RefsField => ({
  attr, kind: 'refs', label, targets: ['aws_security_group'], output: 'id', literal: { re: '^sg-[0-9a-f]{8,17}$', msg: { pt: 'Use sg-….', en: 'Use sg-….' } },
})
const roleArn = (attr: string, label: StringField['label'], required = false): StringField => refTo(attr, label, ['aws_iam_role'], 'arn', { required, autoLink: false, pattern: { re: '^arn:aws[a-z-]*:iam::\\d{12}:role/\\S+$', msg: { pt: 'ARN de papel do IAM.', en: 'IAM role ARN.' } } })
const metadataOptions: FieldDef = {
  attr: 'metadata_options', kind: 'block', label: { pt: 'Metadados da instância (IMDS)', en: 'Instance metadata (IMDS)' }, max: 1,
  fields: [
    { attr: 'http_tokens', kind: 'enum', label: { pt: 'Exigir IMDSv2', en: 'Require IMDSv2' }, help: { pt: 'required bloqueia o IMDSv1, alvo comum de ataques SSRF.', en: 'required blocks IMDSv1, a common SSRF target.' }, options: ['required', 'optional'], default: 'required' },
    { attr: 'http_endpoint', kind: 'enum', label: { pt: 'Endpoint', en: 'Endpoint' }, options: ['enabled', 'disabled'], default: 'enabled' },
    { attr: 'http_put_response_hop_limit', kind: 'number', label: { pt: 'Saltos (2 para contêineres)', en: 'Hops (2 for containers)' }, default: 2, min: 1, max: 64, integer: true },
  ],
}
const imdsIssue = (path: string, m: BlockItem | undefined): Out => (m?.http_tokens !== 'required' ? [{ severity: 'warning', path, msg: { pt: 'Sem IMDSv2 obrigatório, uma falha de SSRF pode vazar as credenciais da instância.', en: 'Without mandatory IMDSv2, an SSRF bug can leak the instance credentials.' } }] : [])
const userData = (wrap?: string): StringField => ({ attr: 'user_data', kind: 'string', label: { pt: 'Script de inicialização (user data)', en: 'Startup script (user data)' }, multiline: true, placeholder: '#!/bin/bash\ndnf install -y nginx\nsystemctl enable --now nginx', wrap })

/** Security groups referenced by a list, as resources. */
const sgsOf = (ctx: { resources: ResourceLike[] }, v: Values[string]) => (isRefList(v) ? v : []).map((x) => find(ctx, x)).filter((x): x is ResourceLike => !!x)
const subnetsOf = sgsOf

function sameVpc(path: string, ctx: { resources: ResourceLike[] }, subnetIds: Values[string], sgIds: Values[string]): Out {
  const subs = subnetsOf(ctx, subnetIds), sgs = sgsOf(ctx, sgIds)
  const vpcs = new Set([...subs, ...sgs].map((r) => vpcOf(r.values.vpc_id)).filter(Boolean))
  return vpcs.size > 1 ? [{ severity: 'error', path, msg: { pt: 'Sub-redes e security groups precisam ser da mesma VPC.', en: 'Subnets and security groups must be in the same VPC.' } }] : []
}
const azsOf = (ctx: { resources: ResourceLike[] }, v: Values[string]) => new Set(subnetsOf(ctx, v).map((s) => s.values.availability_zone).filter(Boolean))

// ------------------------------------------------------------------ EC2

export const instance: ResourceDef = {
  type: 'aws_instance',
  label: { pt: 'Instância EC2', en: 'EC2 instance' },
  short: 'EC2',
  description: { pt: 'Máquina virtual. Acesse pelo Session Manager (papel com AmazonSSMManagedInstanceCore), sem SSH aberto.', en: 'Virtual machine. Reach it through Session Manager (role with AmazonSSMManagedInstanceCore), with no open SSH.' },
  icon: 'vm', color: '#ed7100', lane: 'aws-compute', group: compute, prefix: 'ec2', docs: 'instance',
  autoName: () => null, initValues: nameTag, uniqueKey: (v) => tagName(v) || JSON.stringify(v),
  fields: [
    { attr: 'ami', kind: 'string', label: { pt: 'Imagem (AMI)', en: 'Image (AMI)' }, help: { pt: 'resolve:ssm: busca sempre a AMI mais nova da AWS na região, sem data source.', en: 'resolve:ssm: always picks AWS’s latest AMI in the region, with no data source.' }, required: true, default: AL2023, suggestions: AMI_SUGGESTIONS, pattern: AMI },
    { attr: 'instance_type', kind: 'string', label: { pt: 'Tipo', en: 'Type' }, required: true, default: 't3.micro', suggestions: INSTANCE_TYPES, pattern: { re: '^[a-z0-9-]+\\.[a-z0-9]+$', msg: { pt: 'Ex.: t3.micro.', en: 'E.g. t3.micro.' } } },
    refTo('subnet_id', { pt: 'Sub-rede', en: 'Subnet' }, ['aws_subnet'], 'id', { required: true }),
    sgRefs(),
    refTo('iam_instance_profile', { pt: 'Perfil de instância (papel)', en: 'Instance profile (role)' }, ['aws_iam_instance_profile'], 'name'),
    { attr: 'associate_public_ip_address', kind: 'bool', label: { pt: 'IP público', en: 'Public IP' } },
    userData(),
    metadataOptions,
    { attr: 'root_block_device', kind: 'block', label: { pt: 'Disco raiz', en: 'Root disk' }, max: 1, fields: [
      { attr: 'volume_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['gp3', 'gp2', 'io2', 'st1'], default: 'gp3' },
      { attr: 'volume_size', kind: 'number', label: { pt: 'Tamanho (GiB)', en: 'Size (GiB)' }, default: 20, min: 1, max: 16384, integer: true },
      { attr: 'encrypted', kind: 'bool', label: { pt: 'Criptografado', en: 'Encrypted' }, default: true },
      { attr: 'delete_on_termination', kind: 'bool', label: { pt: 'Apagar com a instância', en: 'Delete with the instance' }, default: true, advanced: true },
    ] },
    { attr: 'monitoring', kind: 'bool', label: { pt: 'Monitoramento detalhado (1 min)', en: 'Detailed monitoring (1 min)' }, advanced: true },
    { attr: 'disable_api_termination', kind: 'bool', label: { pt: 'Proteção contra término', en: 'Termination protection' }, advanced: true },
    { attr: 'key_name', kind: 'string', label: { pt: 'Par de chaves SSH', en: 'SSH key pair' }, advanced: true },
    { attr: 'credit_specification', kind: 'block', label: { pt: 'Créditos de CPU (t2/t3/t4g)', en: 'CPU credits (t2/t3/t4g)' }, max: 1, advanced: true, fields: [{ attr: 'cpu_credits', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['standard', 'unlimited'] }] },
    { attr: 'user_data_replace_on_change', kind: 'bool', label: { pt: 'Recriar ao mudar o user data', en: 'Replace when user data changes' }, advanced: true },
    tagsField,
  ],
  outputs: [
    { name: 'id', expr: 'id', description: { pt: 'ID da instância', en: 'Instance ID' } },
    { name: 'private_ip', expr: 'private_ip', description: { pt: 'IP privado', en: 'Private IP' } },
  ],
  summary: (v) => String(v.instance_type ?? 't3.micro'),
  validate: (v, ctx) => {
    const out = imdsIssue('metadata_options', first(v.metadata_options))
    out.push(...sameVpc('vpc_security_group_ids', ctx, isRef(v.subnet_id) ? [v.subnet_id] : [], v.vpc_security_group_ids))
    const s = find(ctx, v.subnet_id)
    if (v.associate_public_ip_address === true && s && !isPublicSubnet(s, ctx.resources)) out.push({ severity: 'warning', path: 'associate_public_ip_address', msg: { pt: `IP público numa sub-rede sem rota para a internet (${s.name}).`, en: `Public IP in a subnet without an internet route (${s.name}).` } })
    if (!(isRefList(v.vpc_security_group_ids) && v.vpc_security_group_ids.length)) out.push({ severity: 'warning', path: 'vpc_security_group_ids', msg: { pt: 'Sem security group a instância usa o grupo padrão da VPC.', en: 'Without a security group the instance uses the VPC default group.' } })
    if (first(v.root_block_device)?.encrypted === false) out.push({ severity: 'warning', path: 'root_block_device.0.encrypted', msg: { pt: 'Disco sem criptografia.', en: 'Unencrypted disk.' } })
    return out
  },
}

export const launchTemplate: ResourceDef = {
  type: 'aws_launch_template',
  label: { pt: 'Launch template', en: 'Launch template' },
  short: 'Launch template',
  description: { pt: 'Molde de instância (AMI, tipo, rede, disco, papel) usado por Auto Scaling groups.', en: 'Instance blueprint (AMI, type, network, disk, role) used by Auto Scaling groups.' },
  icon: 'template', color: '#d45b07', lane: 'aws-compute', group: compute, prefix: 'lt', docs: 'launch_template',
  autoName: (b) => dash(b, 128), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-zA-Z0-9()./_-]{3,128}$', msg: { pt: '3–128 caracteres: letras, números e ( ) . / _ -.', en: '3–128 characters: letters, digits and ( ) . / _ -.' } } },
    { attr: 'image_id', kind: 'string', label: { pt: 'Imagem (AMI)', en: 'Image (AMI)' }, required: true, default: AL2023, suggestions: AMI_SUGGESTIONS, pattern: AMI },
    { attr: 'instance_type', kind: 'string', label: { pt: 'Tipo', en: 'Type' }, default: 't3.small', suggestions: INSTANCE_TYPES },
    sgRefs(),
    { attr: 'iam_instance_profile', kind: 'block', label: { pt: 'Perfil de instância', en: 'Instance profile' }, max: 1, fields: [refTo('name', { pt: 'Perfil', en: 'Profile' }, ['aws_iam_instance_profile'], 'name')] },
    userData('base64encode({})'),
    metadataOptions,
    { attr: 'block_device_mappings', kind: 'block', label: { pt: 'Disco', en: 'Disk' }, max: 4, fields: [
      { attr: 'device_name', kind: 'string', label: { pt: 'Dispositivo', en: 'Device' }, default: '/dev/xvda' },
      { attr: 'ebs', kind: 'block', label: { pt: 'EBS', en: 'EBS' }, max: 1, fields: [
        { attr: 'volume_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['gp3', 'gp2', 'io2'], default: 'gp3' },
        { attr: 'volume_size', kind: 'number', label: { pt: 'Tamanho (GiB)', en: 'Size (GiB)' }, default: 20, min: 1, max: 16384, integer: true },
        { attr: 'encrypted', kind: 'enum', label: { pt: 'Criptografado', en: 'Encrypted' }, options: ['true', 'false'], default: 'true' },
        { attr: 'delete_on_termination', kind: 'enum', label: { pt: 'Apagar com a instância', en: 'Delete with the instance' }, options: ['true', 'false'], default: 'true' },
      ] },
    ] },
    { attr: 'monitoring', kind: 'block', label: { pt: 'Monitoramento detalhado', en: 'Detailed monitoring' }, max: 1, advanced: true, fields: [{ attr: 'enabled', kind: 'bool', label: { pt: 'Ativado', en: 'Enabled' }, default: true }] },
    { attr: 'update_default_version', kind: 'bool', label: { pt: 'Nova versão vira a padrão', en: 'New version becomes default' }, default: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => String(v.instance_type ?? '—'),
  validate: (v) => imdsIssue('metadata_options', first(v.metadata_options)),
}

export const autoscalingGroup: ResourceDef = {
  type: 'aws_autoscaling_group',
  label: { pt: 'Auto Scaling group', en: 'Auto Scaling group' },
  short: 'ASG',
  description: { pt: 'Mantém N instâncias de um launch template em várias zonas, substituindo as que falham e escalando com a carga.', en: 'Keeps N instances of a launch template across zones, replacing failed ones and scaling with load.' },
  icon: 'group', color: '#c45500', lane: 'aws-asg', group: compute, prefix: 'asg', docs: 'autoscaling_group',
  autoName: (b) => dash(b, 255), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
    { attr: 'launch_template', kind: 'block', label: { pt: 'Launch template', en: 'Launch template' }, min: 1, max: 1, fields: [
      refTo('name', { pt: 'Template', en: 'Template' }, ['aws_launch_template'], 'name', { required: true }),
      { attr: 'version', kind: 'string', label: { pt: 'Versão', en: 'Version' }, default: '$Latest', suggestions: ['$Latest', '$Default'] },
    ] },
    { attr: 'min_size', kind: 'number', label: { pt: 'Mínimo', en: 'Min' }, required: true, default: 2, min: 0, integer: true },
    { attr: 'max_size', kind: 'number', label: { pt: 'Máximo', en: 'Max' }, required: true, default: 6, min: 0, integer: true },
    { attr: 'desired_capacity', kind: 'number', label: { pt: 'Desejado', en: 'Desired' }, help: { pt: 'Vazio = mínimo; o Terraform não briga com a escala.', en: 'Empty = min; Terraform does not fight scaling.' }, min: 0, integer: true, advanced: true },
    subnetsField('vpc_zone_identifier', true),
    { attr: 'target_group_arns', kind: 'refs', label: { pt: 'Target groups', en: 'Target groups' }, targets: ['aws_lb_target_group'], output: 'arn', literal: { re: '^arn:aws[a-z-]*:elasticloadbalancing:\\S+$', msg: { pt: 'ARN de target group.', en: 'Target group ARN.' } } },
    { attr: 'health_check_type', kind: 'enum', label: { pt: 'Verificação de saúde', en: 'Health check' }, help: { pt: 'ELB substitui instâncias que o balanceador marca como doentes.', en: 'ELB replaces instances the load balancer marks unhealthy.' }, options: ['EC2', 'ELB'] },
    { attr: 'health_check_grace_period', kind: 'number', label: { pt: 'Carência (s)', en: 'Grace period (s)' }, default: 300, min: 0, integer: true },
    { attr: 'instance_refresh', kind: 'block', label: { pt: 'Atualização gradual', en: 'Instance refresh' }, help: { pt: 'Troca as instâncias aos poucos quando o template muda.', en: 'Replaces instances gradually when the template changes.' }, max: 1, fields: [{ attr: 'strategy', kind: 'enum', label: { pt: 'Estratégia', en: 'Strategy' }, options: ['Rolling'], default: 'Rolling', required: true }] },
    { attr: 'capacity_rebalance', kind: 'bool', label: { pt: 'Rebalancear spot', en: 'Spot capacity rebalance' }, advanced: true },
    { attr: 'max_instance_lifetime', kind: 'number', label: { pt: 'Vida máxima da instância (s)', en: 'Max instance lifetime (s)' }, min: 86400, max: 31536000, integer: true, advanced: true },
  ],
  outputs: [],
  summary: (v) => `${String(v.min_size ?? '?')}–${String(v.max_size ?? '?')}`,
  // The autoscaler owns the desired count once the group exists.
  lifecycle: { ignore_changes: '[desired_capacity]' },
  validate: (v, ctx) => {
    const out: Out = []
    const mn = Number(v.min_size ?? 0), mx = Number(v.max_size ?? 0)
    if (mx < mn) out.push({ severity: 'error', path: 'max_size', msg: { pt: 'Máximo menor que o mínimo.', en: 'Max is lower than min.' } })
    if (typeof v.desired_capacity === 'number' && (v.desired_capacity < mn || v.desired_capacity > mx)) out.push({ severity: 'error', path: 'desired_capacity', msg: { pt: 'O desejado fica entre o mínimo e o máximo.', en: 'Desired must be between min and max.' } })
    if (azsOf(ctx, v.vpc_zone_identifier).size < 2) out.push({ severity: 'warning', path: 'vpc_zone_identifier', msg: { pt: 'Use sub-redes em pelo menos duas zonas para resistir à queda de uma.', en: 'Use subnets in at least two zones to survive one going down.' } })
    if (isRefList(v.target_group_arns) && v.target_group_arns.length && v.health_check_type !== 'ELB') out.push({ severity: 'warning', path: 'health_check_type', msg: { pt: 'Com target groups use a verificação ELB, senão instâncias doentes no balanceador continuam no grupo.', en: 'With target groups use the ELB check, otherwise instances unhealthy in the load balancer stay in the group.' } })
    return out
  },
}

// ------------------------------------------------------------------ load balancing

export const loadBalancer: ResourceDef = {
  type: 'aws_lb',
  label: { pt: 'Load balancer (ALB/NLB)', en: 'Load balancer (ALB/NLB)' },
  short: 'LB',
  description: { pt: 'Application (HTTP/HTTPS) ou Network (TCP/UDP) Load Balancer em sub-redes de duas ou mais zonas.', en: 'Application (HTTP/HTTPS) or Network (TCP/UDP) Load Balancer in subnets of two or more zones.' },
  icon: 'router', color: '#8c4fff', lane: 'aws-lb', group: compute, prefix: 'alb', docs: 'lb',
  autoName: (b) => dash(b, 32), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^(?!internal-)[a-zA-Z0-9]([a-zA-Z0-9-]{0,30}[a-zA-Z0-9])?$', msg: { pt: 'Até 32 caracteres: letras, números e hífens, sem começar com internal-.', en: 'Up to 32 characters: letters, digits and hyphens, not starting with internal-.' } } },
    { attr: 'load_balancer_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['application', 'network'], default: 'application' },
    { attr: 'internal', kind: 'bool', label: { pt: 'Interno (sem internet)', en: 'Internal (no internet)' }, default: false },
    subnetsField('subnets', true),
    sgRefs('security_groups'),
    { attr: 'drop_invalid_header_fields', kind: 'bool', label: { pt: 'Descartar cabeçalhos inválidos', en: 'Drop invalid headers' }, default: true },
    { attr: 'enable_deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' } },
    { attr: 'idle_timeout', kind: 'number', label: { pt: 'Ociosidade (s)', en: 'Idle timeout (s)' }, min: 1, max: 4000, integer: true, advanced: true },
    { attr: 'enable_cross_zone_load_balancing', kind: 'bool', label: { pt: 'Entre zonas (NLB)', en: 'Cross-zone (NLB)' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'dns_name', expr: 'dns_name', description: { pt: 'Nome DNS', en: 'DNS name' } }],
  summary: (v) => `${String(v.load_balancer_type ?? 'application')}${v.internal === true ? ' · internal' : ''}`,
  validate: (v, ctx) => {
    const out = sameVpc('subnets', ctx, v.subnets, v.security_groups)
    if (azsOf(ctx, v.subnets).size < 2 && (v.load_balancer_type ?? 'application') === 'application') out.push({ severity: 'error', path: 'subnets', msg: { pt: 'Um ALB exige sub-redes em pelo menos duas zonas.', en: 'An ALB requires subnets in at least two zones.' } })
    if (v.internal !== true) for (const s of subnetsOf(ctx, v.subnets)) if (!isPublicSubnet(s, ctx.resources)) out.push({ severity: 'error', path: 'subnets', msg: { pt: `Balanceador público na sub-rede privada ${s.name}: não receberia tráfego da internet.`, en: `Public load balancer in private subnet ${s.name}: it would get no internet traffic.` } })
    if ((v.load_balancer_type ?? 'application') === 'application' && !(isRefList(v.security_groups) && v.security_groups.length)) out.push({ severity: 'warning', path: 'security_groups', msg: { pt: 'Sem security group o ALB usa o grupo padrão da VPC.', en: 'Without a security group the ALB uses the VPC default group.' } })
    return out
  },
}

export const targetGroup: ResourceDef = {
  type: 'aws_lb_target_group',
  label: { pt: 'Target group', en: 'Target group' },
  short: 'Target group',
  description: { pt: 'Destinos do balanceador (instâncias, IPs ou Lambda) com verificação de saúde.', en: 'Load balancer targets (instances, IPs or Lambda) with health checks.' },
  icon: 'health', color: '#6b2fd6', lane: 'aws-tg', group: compute, prefix: 'tg', docs: 'lb_target_group',
  autoName: (b) => dash(b, 32), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-zA-Z0-9]([a-zA-Z0-9-]{0,30}[a-zA-Z0-9])?$', msg: { pt: 'Até 32 caracteres: letras, números e hífens.', en: 'Up to 32 characters: letters, digits and hyphens.' } } },
    { attr: 'target_type', kind: 'enum', label: { pt: 'Tipo de destino', en: 'Target type' }, help: { pt: 'ip para ECS Fargate e EKS.', en: 'ip for ECS Fargate and EKS.' }, options: ['instance', 'ip', 'lambda', 'alb'], default: 'instance' },
    { attr: 'port', kind: 'number', label: { pt: 'Porta', en: 'Port' }, default: 80, min: 1, max: 65535, integer: true },
    { attr: 'protocol', kind: 'enum', label: { pt: 'Protocolo', en: 'Protocol' }, options: ['HTTP', 'HTTPS', 'TCP', 'TLS', 'UDP', 'TCP_UDP'], default: 'HTTP' },
    { ...vpcField(false) },
    { attr: 'health_check', kind: 'block', label: { pt: 'Verificação de saúde', en: 'Health check' }, max: 1, fields: [
      { attr: 'path', kind: 'string', label: { pt: 'Caminho', en: 'Path' }, default: '/health' },
      { attr: 'matcher', kind: 'string', label: { pt: 'Códigos OK', en: 'OK codes' }, default: '200-399' },
      { attr: 'interval', kind: 'number', label: { pt: 'Intervalo (s)', en: 'Interval (s)' }, default: 15, min: 5, max: 300, integer: true },
      { attr: 'healthy_threshold', kind: 'number', label: { pt: 'Saudável após', en: 'Healthy after' }, default: 3, min: 2, max: 10, integer: true },
      { attr: 'unhealthy_threshold', kind: 'number', label: { pt: 'Doente após', en: 'Unhealthy after' }, default: 3, min: 2, max: 10, integer: true },
      { attr: 'timeout', kind: 'number', label: { pt: 'Tempo limite (s)', en: 'Timeout (s)' }, min: 2, max: 120, integer: true, advanced: true },
    ] },
    { attr: 'deregistration_delay', kind: 'string', label: { pt: 'Drenagem (s)', en: 'Draining (s)' }, default: '30', pattern: { re: '^\\d+$', msg: { pt: 'Segundos.', en: 'Seconds.' } }, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${String(v.protocol ?? 'HTTP')}:${String(v.port ?? '')} · ${String(v.target_type ?? 'instance')}`,
  validate: (v) => {
    const out: Out = []
    if (v.target_type !== 'lambda' && !v.vpc_id) out.push({ severity: 'error', path: 'vpc_id', msg: { pt: 'Escolha a VPC dos destinos.', en: 'Choose the targets’ VPC.' } })
    if (v.target_type === 'lambda' && (v.port !== undefined || v.protocol !== undefined)) out.push({ severity: 'error', path: 'port', msg: { pt: 'Destino Lambda não usa porta nem protocolo.', en: 'A Lambda target takes no port or protocol.' } })
    return out
  },
}

export const listener: ResourceDef = {
  type: 'aws_lb_listener',
  label: { pt: 'Listener', en: 'Listener' },
  short: 'Listener',
  description: { pt: 'Porta do balanceador e o que fazer com as requisições: encaminhar, redirecionar (HTTP → HTTPS) ou responder fixo.', en: 'Load balancer port and what to do with requests: forward, redirect (HTTP → HTTPS) or fixed response.' },
  icon: 'event', color: '#7a3fe0', lane: 'aws-lb', group: compute, prefix: 'listener', docs: 'lb_listener',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.load_balancer_arn ?? '')}|${String(v.port ?? '')}`,
  fields: [
    refTo('load_balancer_arn', { pt: 'Load balancer', en: 'Load balancer' }, ['aws_lb'], 'arn', { required: true }),
    { attr: 'port', kind: 'number', label: { pt: 'Porta', en: 'Port' }, default: 443, min: 1, max: 65535, integer: true },
    { attr: 'protocol', kind: 'enum', label: { pt: 'Protocolo', en: 'Protocol' }, options: ['HTTPS', 'HTTP', 'TCP', 'TLS', 'UDP', 'TCP_UDP'], default: 'HTTPS' },
    { attr: 'certificate_arn', kind: 'string', label: { pt: 'Certificado (ACM)', en: 'Certificate (ACM)' }, placeholder: 'arn:aws:acm:us-east-1:123456789012:certificate/…', pattern: { re: '^arn:aws[a-z-]*:acm:\\S+$', msg: { pt: 'ARN de certificado do ACM.', en: 'ACM certificate ARN.' } } },
    { attr: 'ssl_policy', kind: 'string', label: { pt: 'Política TLS', en: 'TLS policy' }, default: 'ELBSecurityPolicy-TLS13-1-2-2021-06', suggestions: ['ELBSecurityPolicy-TLS13-1-2-2021-06', 'ELBSecurityPolicy-TLS13-1-3-2021-06'] },
    {
      attr: 'default_action', kind: 'block', label: { pt: 'Ação', en: 'Action' }, min: 1, max: 1,
      fields: [
        { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['forward', 'redirect', 'fixed-response'], default: 'forward', required: true },
        refTo('target_group_arn', { pt: 'Target group (forward)', en: 'Target group (forward)' }, ['aws_lb_target_group'], 'arn'),
        { attr: 'redirect', kind: 'block', label: { pt: 'Redirecionar', en: 'Redirect' }, max: 1, fields: [
          { attr: 'status_code', kind: 'enum', label: { pt: 'Código', en: 'Status code' }, options: ['HTTP_301', 'HTTP_302'], default: 'HTTP_301', required: true },
          { attr: 'protocol', kind: 'enum', label: { pt: 'Protocolo', en: 'Protocol' }, options: ['HTTPS', 'HTTP', '#{protocol}'], default: 'HTTPS' },
          { attr: 'port', kind: 'string', label: { pt: 'Porta', en: 'Port' }, default: '443' },
        ] },
        { attr: 'fixed_response', kind: 'block', label: { pt: 'Resposta fixa', en: 'Fixed response' }, max: 1, fields: [
          { attr: 'content_type', kind: 'enum', label: { pt: 'Tipo de conteúdo', en: 'Content type' }, options: ['text/plain', 'application/json', 'text/html'], default: 'text/plain', required: true },
          { attr: 'status_code', kind: 'string', label: { pt: 'Código', en: 'Status code' }, default: '404' },
          { attr: 'message_body', kind: 'string', label: { pt: 'Corpo', en: 'Body' } },
        ] },
      ],
    },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${String(v.protocol ?? 'HTTPS')}:${String(v.port ?? '')} → ${String(first(v.default_action)?.type ?? '?')}`,
  validate: (v, ctx) => {
    const out: Out = []
    const a = first(v.default_action)
    const https = v.protocol === 'HTTPS' || v.protocol === 'TLS' || v.protocol === undefined
    if (https && !v.certificate_arn) out.push({ severity: 'error', path: 'certificate_arn', msg: { pt: 'HTTPS/TLS exige um certificado do ACM.', en: 'HTTPS/TLS requires an ACM certificate.' } })
    if (!https && v.certificate_arn) out.push({ severity: 'error', path: 'certificate_arn', msg: { pt: 'Certificado só em listeners HTTPS ou TLS.', en: 'Certificates only on HTTPS or TLS listeners.' } })
    if (a?.type === 'forward' && !a.target_group_arn) out.push({ severity: 'error', path: 'default_action.0.target_group_arn', msg: { pt: 'Escolha o target group.', en: 'Choose the target group.' } })
    if (a?.type === 'redirect' && !first(a.redirect)) out.push({ severity: 'error', path: 'default_action.0.redirect', msg: { pt: 'Defina o redirecionamento.', en: 'Define the redirect.' } })
    if (a?.type === 'fixed-response' && !first(a.fixed_response)) out.push({ severity: 'error', path: 'default_action.0.fixed_response', msg: { pt: 'Defina a resposta fixa.', en: 'Define the fixed response.' } })
    if (v.protocol === 'HTTP' && a?.type === 'forward') out.push({ severity: 'warning', path: 'protocol', msg: { pt: 'Tráfego HTTP sem TLS; prefira redirecionar para HTTPS.', en: 'Plain HTTP traffic; prefer redirecting to HTTPS.' } })
    const lb = find(ctx, v.load_balancer_arn), tg = find(ctx, a?.target_group_arn)
    if (lb && tg && vpcOf(tg.values.vpc_id) && subnetsOf(ctx, lb.values.subnets).some((s) => vpcOf(s.values.vpc_id) !== vpcOf(tg.values.vpc_id))) out.push({ severity: 'error', path: 'default_action.0.target_group_arn', msg: { pt: `O target group ${tg.name} é de outra VPC.`, en: `Target group ${tg.name} belongs to another VPC.` } })
    return out
  },
}

// ------------------------------------------------------------------ Lambda, ECR, ECS, EKS

export const lambdaFunction: ResourceDef = {
  type: 'aws_lambda_function',
  label: { pt: 'Função Lambda', en: 'Lambda function' },
  short: 'Lambda',
  description: { pt: 'Código sem servidor, a partir de um .zip no S3 ou de uma imagem no ECR.', en: 'Serverless code, from a .zip in S3 or an ECR image.' },
  icon: 'function', color: '#ed7100', lane: 'aws-lambda', group: containers, prefix: 'fn', docs: 'lambda_function',
  autoName: (b) => dash(b, 64), uniqueKey: (v) => String(v.function_name ?? ''),
  nameAttrs: ['function_name'],
  fields: [
    { attr: 'function_name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-zA-Z0-9_-]{1,64}$', msg: { pt: 'Até 64 caracteres: letras, números, _ e -.', en: 'Up to 64 characters: letters, digits, _ and -.' } } },
    roleArn('role', { pt: 'Papel de execução', en: 'Execution role' }, true),
    { attr: 'package_type', kind: 'enum', label: { pt: 'Pacote', en: 'Package' }, options: ['Zip', 'Image'], default: 'Zip' },
    { attr: 'runtime', kind: 'string', label: { pt: 'Runtime (Zip)', en: 'Runtime (Zip)' }, default: 'python3.13', suggestions: ['python3.13', 'nodejs22.x', 'java21', 'dotnet8', 'provided.al2023'] },
    { attr: 'handler', kind: 'string', label: { pt: 'Handler (Zip)', en: 'Handler (Zip)' }, default: 'app.handler' },
    { attr: 's3_bucket', kind: 'string', label: { pt: 'Bucket do código (Zip)', en: 'Code bucket (Zip)' } },
    { attr: 's3_key', kind: 'string', label: { pt: 'Arquivo .zip (Zip)', en: '.zip file (Zip)' }, placeholder: 'functions/app.zip' },
    { attr: 'image_uri', kind: 'string', label: { pt: 'Imagem (Image)', en: 'Image (Image)' }, placeholder: '123456789012.dkr.ecr.us-east-1.amazonaws.com/app:1.0', ref: { targets: ['aws_ecr_repository'], output: 'repository_url', format: '{}:latest' } },
    { attr: 'architectures', kind: 'list', label: { pt: 'Arquitetura', en: 'Architecture' }, help: { pt: 'arm64 (Graviton) custa menos.', en: 'arm64 (Graviton) costs less.' }, default: ['arm64'], suggestions: ['arm64', 'x86_64'] },
    { attr: 'memory_size', kind: 'number', label: { pt: 'Memória (MB)', en: 'Memory (MB)' }, default: 512, min: 128, max: 10240, integer: true },
    { attr: 'timeout', kind: 'number', label: { pt: 'Tempo limite (s)', en: 'Timeout (s)' }, default: 30, min: 1, max: 900, integer: true },
    { attr: 'environment', kind: 'block', label: { pt: 'Variáveis de ambiente', en: 'Environment variables' }, max: 1, fields: [{ attr: 'variables', kind: 'map', label: { pt: 'Variáveis', en: 'Variables' } }] },
    { attr: 'vpc_config', kind: 'block', label: { pt: 'Na VPC', en: 'In the VPC' }, max: 1, fields: [{ ...subnetsField('subnet_ids', true) }, { ...sgRefs('security_group_ids'), required: true }] },
    { attr: 'tracing_config', kind: 'block', label: { pt: 'X-Ray', en: 'X-Ray' }, max: 1, advanced: true, fields: [{ attr: 'mode', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['Active', 'PassThrough'], default: 'Active', required: true }] },
    { attr: 'logging_config', kind: 'block', label: { pt: 'Logs', en: 'Logs' }, max: 1, advanced: true, fields: [
      { attr: 'log_format', kind: 'enum', label: { pt: 'Formato', en: 'Format' }, options: ['JSON', 'Text'], default: 'JSON', required: true },
      refTo('log_group', { pt: 'Grupo de logs', en: 'Log group' }, ['aws_cloudwatch_log_group'], 'name'),
    ] },
    { attr: 'reserved_concurrent_executions', kind: 'number', label: { pt: 'Concorrência reservada', en: 'Reserved concurrency' }, min: -1, integer: true, advanced: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN da função', en: 'Function ARN' } }],
  summary: (v) => (v.package_type === 'Image' ? 'image' : String(v.runtime ?? '—')),
  validate: (v, ctx) => {
    const out: Out = []
    const image = v.package_type === 'Image'
    if (image && !v.image_uri) out.push({ severity: 'error', path: 'image_uri', msg: { pt: 'Pacote Image precisa da imagem.', en: 'An Image package needs the image.' } })
    if (image && (v.runtime || v.handler || v.s3_bucket)) out.push({ severity: 'error', path: 'runtime', msg: { pt: 'Pacote Image não usa runtime, handler nem S3.', en: 'An Image package takes no runtime, handler or S3.' } })
    if (!image && (!v.runtime || !v.handler)) out.push({ severity: 'error', path: 'runtime', msg: { pt: 'Pacote Zip precisa de runtime e handler.', en: 'A Zip package needs runtime and handler.' } })
    if (!image && (!v.s3_bucket || !v.s3_key)) out.push({ severity: 'error', path: 's3_bucket', msg: { pt: 'Informe o bucket e o .zip do código.', en: 'Set the code bucket and .zip.' } })
    if (!image && v.image_uri) out.push({ severity: 'error', path: 'image_uri', msg: { pt: 'Imagem só com o pacote Image.', en: 'Image only with the Image package.' } })
    const vc = first(v.vpc_config)
    if (vc) out.push(...sameVpc('vpc_config.0.subnet_ids', ctx, vc.subnet_ids, vc.security_group_ids))
    const r = find(ctx, v.role)
    if (r && typeof r.values.assume_role_policy === 'string' && !r.values.assume_role_policy.includes('lambda.amazonaws.com')) out.push({ severity: 'error', path: 'role', msg: { pt: `O papel ${r.name} não confia em lambda.amazonaws.com.`, en: `Role ${r.name} does not trust lambda.amazonaws.com.` } })
    return out
  },
}

export const ecrRepository: ResourceDef = {
  type: 'aws_ecr_repository',
  label: { pt: 'Repositório ECR', en: 'ECR repository' },
  short: 'ECR',
  description: { pt: 'Registro privado de imagens de contêiner, com varredura de vulnerabilidades.', en: 'Private container image registry, with vulnerability scanning.' },
  icon: 'registry', color: '#dd6b10', lane: 'aws-registry', group: containers, prefix: 'ecr', docs: 'ecr_repository',
  autoName: (b) => b.toLowerCase().replace(/_/g, '-').slice(0, 256), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$', msg: { pt: 'Minúsculas, números e . _ - /.', en: 'Lowercase letters, digits and . _ - /.' } } },
    { attr: 'image_tag_mutability', kind: 'enum', label: { pt: 'Tags', en: 'Tags' }, help: { pt: 'IMMUTABLE impede sobrescrever uma tag já publicada.', en: 'IMMUTABLE prevents overwriting a published tag.' }, options: ['IMMUTABLE', 'MUTABLE'], default: 'IMMUTABLE' },
    { attr: 'image_scanning_configuration', kind: 'block', label: { pt: 'Varredura', en: 'Scanning' }, max: 1, fields: [{ attr: 'scan_on_push', kind: 'bool', label: { pt: 'Varrer ao publicar', en: 'Scan on push' }, required: true, default: true }] },
    { attr: 'encryption_configuration', kind: 'block', label: { pt: 'Criptografia', en: 'Encryption' }, max: 1, advanced: true, fields: [
      { attr: 'encryption_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['AES256', 'KMS'] },
      { attr: 'kms_key', kind: 'string', label: { pt: 'Chave KMS', en: 'KMS key' } },
    ] },
    { attr: 'force_delete', kind: 'bool', label: { pt: 'Apagar com imagens', en: 'Delete with images' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'url', expr: 'repository_url', description: { pt: 'URL do repositório', en: 'Repository URL' } }],
  summary: (v) => String(v.image_tag_mutability ?? 'IMMUTABLE').toLowerCase(),
}

export const ecsCluster: ResourceDef = {
  type: 'aws_ecs_cluster',
  label: { pt: 'Cluster ECS', en: 'ECS cluster' },
  short: 'ECS',
  description: { pt: 'Agrupa serviços de contêiner (Fargate ou EC2).', en: 'Groups container services (Fargate or EC2).' },
  icon: 'group', color: '#e07b00', lane: 'aws-cluster', group: containers, prefix: 'ecs', docs: 'ecs_cluster',
  autoName: (b) => dash(b, 255), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[a-zA-Z0-9_-]{1,255}$', msg: { pt: 'Letras, números, _ e -.', en: 'Letters, digits, _ and -.' } } },
    { attr: 'setting', kind: 'block', label: { pt: 'Container Insights', en: 'Container Insights' }, max: 1, fields: [
      { attr: 'name', kind: 'enum', label: { pt: 'Configuração', en: 'Setting' }, options: ['containerInsights'], default: 'containerInsights', required: true },
      { attr: 'value', kind: 'enum', label: { pt: 'Valor', en: 'Value' }, options: ['enhanced', 'enabled', 'disabled'], default: 'enhanced', required: true },
    ] },
    tagsField,
  ],
  outputs: [],
  summary: () => 'ecs',
}

const FARGATE_MEMORY: Record<string, [number, number, number]> = { '256': [512, 2048, 1024], '512': [1024, 4096, 1024], '1024': [2048, 8192, 1024], '2048': [4096, 16384, 1024], '4096': [8192, 30720, 1024], '8192': [16384, 61440, 4096], '16384': [32768, 122880, 8192] }

export const taskDefinition: ResourceDef = {
  type: 'aws_ecs_task_definition',
  label: { pt: 'Task definition (ECS)', en: 'Task definition (ECS)' },
  short: 'Task definition',
  description: { pt: 'Contêineres, CPU, memória e papéis de uma tarefa do ECS.', en: 'Containers, CPU, memory and roles of an ECS task.' },
  icon: 'template', color: '#c46200', lane: 'aws-service', group: containers, prefix: 'task', docs: 'ecs_task_definition',
  autoName: (b) => dash(b, 255), uniqueKey: (v) => String(v.family ?? ''),
  nameAttrs: ['family'],
  fields: [
    { attr: 'family', kind: 'string', label: { pt: 'Família', en: 'Family' }, required: true, pattern: { re: '^[a-zA-Z0-9_-]{1,255}$', msg: { pt: 'Letras, números, _ e -.', en: 'Letters, digits, _ and -.' } } },
    { attr: 'requires_compatibilities', kind: 'list', label: { pt: 'Compatível com', en: 'Compatible with' }, default: ['FARGATE'], suggestions: ['FARGATE', 'EC2'] },
    { attr: 'network_mode', kind: 'enum', label: { pt: 'Rede', en: 'Network mode' }, options: ['awsvpc', 'bridge', 'host', 'none'], default: 'awsvpc' },
    { attr: 'cpu', kind: 'string', label: { pt: 'CPU (unidades)', en: 'CPU (units)' }, help: { pt: '1024 = 1 vCPU.', en: '1024 = 1 vCPU.' }, default: '512', suggestions: Object.keys(FARGATE_MEMORY) },
    { attr: 'memory', kind: 'string', label: { pt: 'Memória (MiB)', en: 'Memory (MiB)' }, default: '1024', suggestions: ['512', '1024', '2048', '4096', '8192'] },
    roleArn('execution_role_arn', { pt: 'Papel de execução (baixar imagem, logs, segredos)', en: 'Execution role (pull image, logs, secrets)' }),
    roleArn('task_role_arn', { pt: 'Papel da tarefa (acesso da aplicação)', en: 'Task role (application access)' }),
    {
      attr: 'container_definitions', kind: 'string', label: { pt: 'Contêineres (JSON)', en: 'Containers (JSON)' }, required: true, multiline: true,
      default: JSON.stringify([{ name: 'app', image: 'public.ecr.aws/nginx/nginx:stable', essential: true, portMappings: [{ containerPort: 80, protocol: 'tcp' }] }], null, 2),
    },
    { attr: 'runtime_platform', kind: 'block', label: { pt: 'Plataforma', en: 'Platform' }, max: 1, fields: [
      { attr: 'operating_system_family', kind: 'enum', label: { pt: 'Sistema', en: 'OS' }, options: ['LINUX', 'WINDOWS_SERVER_2022_CORE'], default: 'LINUX' },
      { attr: 'cpu_architecture', kind: 'enum', label: { pt: 'Arquitetura', en: 'Architecture' }, options: ['X86_64', 'ARM64'], default: 'ARM64' },
    ] },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${String(v.cpu ?? '?')} CPU · ${String(v.memory ?? '?')} MiB`,
  validate: (v) => {
    const out: Out = []
    let defs: unknown
    try { defs = JSON.parse(String(v.container_definitions ?? '')) } catch { out.push({ severity: 'error', path: 'container_definitions', msg: { pt: 'JSON inválido.', en: 'Invalid JSON.' } }) }
    if (defs !== undefined && (!Array.isArray(defs) || !defs.length || defs.some((c) => !c || typeof c !== 'object' || !c.name || !c.image))) out.push({ severity: 'error', path: 'container_definitions', msg: { pt: 'Uma lista de contêineres, cada um com "name" e "image".', en: 'A list of containers, each with "name" and "image".' } })
    const fargate = ((v.requires_compatibilities as string[] | undefined) ?? []).includes('FARGATE')
    if (fargate) {
      if ((v.network_mode ?? 'awsvpc') !== 'awsvpc') out.push({ severity: 'error', path: 'network_mode', msg: { pt: 'Fargate só usa awsvpc.', en: 'Fargate only uses awsvpc.' } })
      const range = FARGATE_MEMORY[String(v.cpu)]
      const mem = Number(v.memory)
      if (!range) out.push({ severity: 'error', path: 'cpu', msg: { pt: `No Fargate a CPU é ${Object.keys(FARGATE_MEMORY).join(', ')}.`, en: `On Fargate CPU is ${Object.keys(FARGATE_MEMORY).join(', ')}.` } })
      else if (v.cpu === '256' ? ![512, 1024, 2048].includes(mem) : mem < range[0] || mem > range[1] || (mem - range[0]) % range[2] !== 0) out.push({ severity: 'error', path: 'memory', msg: { pt: `Com ${String(v.cpu)} de CPU a memória vai de ${range[0]} a ${range[1]} MiB.`, en: `With ${String(v.cpu)} CPU, memory goes from ${range[0]} to ${range[1]} MiB.` } })
      if (!v.execution_role_arn) out.push({ severity: 'warning', path: 'execution_role_arn', msg: { pt: 'Sem papel de execução o Fargate não baixa imagens privadas nem envia logs.', en: 'Without an execution role Fargate cannot pull private images or ship logs.' } })
    }
    return out
  },
}

export const ecsService: ResourceDef = {
  type: 'aws_ecs_service',
  label: { pt: 'Serviço ECS', en: 'ECS service' },
  short: 'ECS service',
  description: { pt: 'Mantém N tarefas rodando, atrás de um target group, com rollback automático em deploy falho.', en: 'Keeps N tasks running, behind a target group, with automatic rollback on a failed deployment.' },
  icon: 'run', color: '#a85200', lane: 'aws-service', group: containers, prefix: 'svc', docs: 'ecs_service',
  autoName: (b) => dash(b, 255), uniqueKey: (v) => `${JSON.stringify(v.cluster ?? '')}|${String(v.name ?? '')}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
    refTo('cluster', { pt: 'Cluster', en: 'Cluster' }, ['aws_ecs_cluster'], 'id', { required: true }),
    refTo('task_definition', { pt: 'Task definition', en: 'Task definition' }, ['aws_ecs_task_definition'], 'arn', { required: true }),
    { attr: 'desired_count', kind: 'number', label: { pt: 'Tarefas', en: 'Tasks' }, default: 2, min: 0, integer: true },
    { attr: 'launch_type', kind: 'enum', label: { pt: 'Execução', en: 'Launch type' }, options: ['FARGATE', 'EC2', 'EXTERNAL'], default: 'FARGATE' },
    { attr: 'network_configuration', kind: 'block', label: { pt: 'Rede (awsvpc)', en: 'Network (awsvpc)' }, max: 1, fields: [
      { ...subnetsField('subnets', true) },
      sgRefs('security_groups'),
      { attr: 'assign_public_ip', kind: 'bool', label: { pt: 'IP público', en: 'Public IP' }, default: false },
    ] },
    { attr: 'load_balancer', kind: 'block', label: { pt: 'Target group', en: 'Target group' }, max: 5, fields: [
      refTo('target_group_arn', { pt: 'Target group', en: 'Target group' }, ['aws_lb_target_group'], 'arn'),
      { attr: 'container_name', kind: 'string', label: { pt: 'Contêiner', en: 'Container' }, required: true, default: 'app' },
      { attr: 'container_port', kind: 'number', label: { pt: 'Porta do contêiner', en: 'Container port' }, required: true, default: 80, min: 1, max: 65535, integer: true },
    ] },
    { attr: 'deployment_circuit_breaker', kind: 'block', label: { pt: 'Rollback automático', en: 'Automatic rollback' }, max: 1, fields: [
      { attr: 'enable', kind: 'bool', label: { pt: 'Detectar deploy falho', en: 'Detect failed deployment' }, required: true, default: true },
      { attr: 'rollback', kind: 'bool', label: { pt: 'Voltar à versão anterior', en: 'Roll back' }, required: true, default: true },
    ] },
    { attr: 'health_check_grace_period_seconds', kind: 'number', label: { pt: 'Carência da verificação (s)', en: 'Health check grace (s)' }, min: 0, integer: true, advanced: true },
    { attr: 'enable_execute_command', kind: 'bool', label: { pt: 'ECS Exec (shell nas tarefas)', en: 'ECS Exec (shell into tasks)' }, advanced: true },
    { attr: 'propagate_tags', kind: 'enum', label: { pt: 'Propagar tags', en: 'Propagate tags' }, options: ['SERVICE', 'TASK_DEFINITION', 'NONE'], advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${String(v.desired_count ?? 1)}× ${String(v.launch_type ?? 'FARGATE')}`,
  // Autoscaling (if any) owns the task count.
  lifecycle: { ignore_changes: '[desired_count]' },
  validate: (v, ctx) => {
    const out: Out = []
    const td = find(ctx, v.task_definition)
    const awsvpc = !td || (td.values.network_mode ?? 'awsvpc') === 'awsvpc'
    const net = first(v.network_configuration)
    if (awsvpc && !net) out.push({ severity: 'error', path: 'network_configuration', msg: { pt: 'Tarefas awsvpc precisam de sub-redes.', en: 'awsvpc tasks need subnets.' } })
    if (net) out.push(...sameVpc('network_configuration.0.subnets', ctx, net.subnets, net.security_groups))
    if (net?.assign_public_ip === true) out.push({ severity: 'warning', path: 'network_configuration.0.assign_public_ip', msg: { pt: 'Tarefas com IP público ficam expostas; use sub-redes privadas com NAT.', en: 'Tasks with public IPs are exposed; use private subnets with NAT.' } })
    for (const [i, lb] of ((v.load_balancer as BlockItem[] | undefined) ?? []).entries()) {
      const tg = find(ctx, lb.target_group_arn)
      if (tg && awsvpc && (tg.values.target_type ?? 'instance') !== 'ip') out.push({ severity: 'error', path: `load_balancer.${i}.target_group_arn`, msg: { pt: `Tarefas awsvpc precisam de target group do tipo ip (${tg.name} é ${String(tg.values.target_type ?? 'instance')}).`, en: `awsvpc tasks need an ip target group (${tg.name} is ${String(tg.values.target_type ?? 'instance')}).` } })
      try {
        const names = (JSON.parse(String(td?.values.container_definitions ?? '[]')) as { name?: string }[]).map((c) => c.name)
        if (td && typeof lb.container_name === 'string' && !names.includes(lb.container_name)) out.push({ severity: 'error', path: `load_balancer.${i}.container_name`, msg: { pt: `A task definition não tem o contêiner "${lb.container_name}".`, en: `The task definition has no "${lb.container_name}" container.` } })
      } catch { /* reported on the task definition */ }
    }
    return out
  },
}

export const eksCluster: ResourceDef = {
  type: 'aws_eks_cluster',
  label: { pt: 'Cluster EKS', en: 'EKS cluster' },
  short: 'EKS',
  description: { pt: 'Kubernetes gerenciado. O acesso é por entradas de acesso (API) no lugar do aws-auth ConfigMap.', en: 'Managed Kubernetes. Access uses access entries (API) instead of the aws-auth ConfigMap.' },
  icon: 'gke', color: '#ff9900', lane: 'aws-cluster', group: containers, prefix: 'eks', docs: 'eks_cluster',
  autoName: (b) => dash(b, 100), uniqueKey: (v) => String(v.name ?? ''),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[0-9A-Za-z][A-Za-z0-9_-]{0,99}$', msg: { pt: 'Até 100 caracteres: letras, números, _ e -.', en: 'Up to 100 characters: letters, digits, _ and -.' } } },
    roleArn('role_arn', { pt: 'Papel do cluster', en: 'Cluster role' }, true),
    { attr: 'version', kind: 'string', label: { pt: 'Versão do Kubernetes', en: 'Kubernetes version' }, placeholder: '1.34', pattern: { re: '^1\\.\\d{2}$', msg: { pt: 'Ex.: 1.34.', en: 'E.g. 1.34.' } } },
    { attr: 'vpc_config', kind: 'block', label: { pt: 'Rede', en: 'Network' }, min: 1, max: 1, fields: [
      subnetsField('subnet_ids', true),
      { attr: 'endpoint_private_access', kind: 'bool', label: { pt: 'API pela VPC', en: 'API from the VPC' }, default: true },
      { attr: 'endpoint_public_access', kind: 'bool', label: { pt: 'API pela internet', en: 'API from the internet' }, default: false },
      { attr: 'public_access_cidrs', kind: 'list', label: { pt: 'IPs liberados na API pública', en: 'IPs allowed on the public API' }, cidr: true },
      sgRefs('security_group_ids', { pt: 'Security groups extras', en: 'Extra security groups' }),
    ] },
    { attr: 'access_config', kind: 'block', label: { pt: 'Acesso ao cluster', en: 'Cluster access' }, max: 1, fields: [
      { attr: 'authentication_mode', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['API', 'API_AND_CONFIG_MAP', 'CONFIG_MAP'], default: 'API' },
      { attr: 'bootstrap_cluster_creator_admin_permissions', kind: 'bool', label: { pt: 'Quem cria vira admin', en: 'Creator becomes admin' }, default: true },
    ] },
    { attr: 'enabled_cluster_log_types', kind: 'list', label: { pt: 'Logs do control plane', en: 'Control plane logs' }, default: ['api', 'audit', 'authenticator'], suggestions: ['api', 'audit', 'authenticator', 'controllerManager', 'scheduler'] },
    { attr: 'upgrade_policy', kind: 'block', label: { pt: 'Suporte', en: 'Support' }, max: 1, advanced: true, fields: [{ attr: 'support_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, help: { pt: 'EXTENDED cobra a mais após o fim do suporte padrão.', en: 'EXTENDED costs extra after standard support ends.' }, options: ['STANDARD', 'EXTENDED'] }] },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'endpoint', expr: 'endpoint', description: { pt: 'Endpoint da API', en: 'API endpoint' } }],
  summary: (v) => String(v.version ?? 'latest'),
  validate: (v, ctx) => {
    const out: Out = []
    const vc = first(v.vpc_config)
    if (vc && azsOf(ctx, vc.subnet_ids).size < 2) out.push({ severity: 'error', path: 'vpc_config.0.subnet_ids', msg: { pt: 'O EKS exige sub-redes em pelo menos duas zonas.', en: 'EKS requires subnets in at least two zones.' } })
    if (vc?.endpoint_public_access !== false && !((vc?.public_access_cidrs as string[] | undefined) ?? []).length) out.push({ severity: 'warning', path: 'vpc_config.0.public_access_cidrs', msg: { pt: 'API do Kubernetes aberta para a internet inteira; limite os IPs ou deixe só o acesso privado.', en: 'Kubernetes API open to the whole internet; limit the IPs or keep private access only.' } })
    if (vc?.endpoint_public_access === false && vc.endpoint_private_access === false) out.push({ severity: 'error', path: 'vpc_config.0.endpoint_private_access', msg: { pt: 'Ative ao menos um acesso à API.', en: 'Enable at least one API access.' } })
    const r = find(ctx, v.role_arn)
    if (r && typeof r.values.assume_role_policy === 'string' && !r.values.assume_role_policy.includes('eks.amazonaws.com')) out.push({ severity: 'error', path: 'role_arn', msg: { pt: `O papel ${r.name} não confia em eks.amazonaws.com.`, en: `Role ${r.name} does not trust eks.amazonaws.com.` } })
    return out
  },
}

export const eksNodeGroup: ResourceDef = {
  type: 'aws_eks_node_group',
  label: { pt: 'Node group do EKS', en: 'EKS node group' },
  short: 'Node group',
  description: { pt: 'Nós gerenciados do EKS (on-demand ou spot), em sub-redes privadas.', en: 'Managed EKS nodes (on-demand or spot), in private subnets.' },
  icon: 'group', color: '#ffb347', lane: 'aws-service', group: containers, prefix: 'nodes', docs: 'eks_node_group',
  autoName: (b) => dash(b, 63), uniqueKey: (v) => `${JSON.stringify(v.cluster_name ?? '')}|${String(v.node_group_name ?? '')}`,
  nameAttrs: ['node_group_name'],
  fields: [
    refTo('cluster_name', { pt: 'Cluster', en: 'Cluster' }, ['aws_eks_cluster'], 'name', { required: true }),
    { attr: 'node_group_name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, pattern: { re: '^[0-9A-Za-z][A-Za-z0-9_-]{0,62}$', msg: { pt: 'Até 63 caracteres.', en: 'Up to 63 characters.' } } },
    roleArn('node_role_arn', { pt: 'Papel dos nós', en: 'Node role' }, true),
    subnetsField('subnet_ids', true),
    { attr: 'scaling_config', kind: 'block', label: { pt: 'Escala', en: 'Scaling' }, min: 1, max: 1, fields: [
      { attr: 'min_size', kind: 'number', label: { pt: 'Mínimo', en: 'Min' }, required: true, default: 1, min: 0, integer: true },
      { attr: 'max_size', kind: 'number', label: { pt: 'Máximo', en: 'Max' }, required: true, default: 4, min: 1, integer: true },
      { attr: 'desired_size', kind: 'number', label: { pt: 'Desejado', en: 'Desired' }, required: true, default: 2, min: 0, integer: true },
    ] },
    { attr: 'instance_types', kind: 'list', label: { pt: 'Tipos de instância', en: 'Instance types' }, help: { pt: 'Para spot, liste vários tipos parecidos.', en: 'For spot, list several similar types.' }, default: ['t3.large'], suggestions: ['t3.large', 'm7i.large', 'm7g.large', 'c7i.large'] },
    { attr: 'capacity_type', kind: 'enum', label: { pt: 'Capacidade', en: 'Capacity' }, options: ['ON_DEMAND', 'SPOT'], default: 'ON_DEMAND' },
    { attr: 'ami_type', kind: 'enum', label: { pt: 'AMI', en: 'AMI' }, options: ['AL2023_x86_64_STANDARD', 'AL2023_ARM_64_STANDARD', 'BOTTLEROCKET_x86_64', 'BOTTLEROCKET_ARM_64', 'AL2023_x86_64_NVIDIA'], default: 'AL2023_x86_64_STANDARD' },
    { attr: 'disk_size', kind: 'number', label: { pt: 'Disco (GiB)', en: 'Disk (GiB)' }, min: 20, integer: true, advanced: true },
    { attr: 'labels', kind: 'map', label: { pt: 'Labels do Kubernetes', en: 'Kubernetes labels' }, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => { const s = first(v.scaling_config); return `${String(s?.min_size ?? '?')}–${String(s?.max_size ?? '?')} · ${String(v.capacity_type ?? 'ON_DEMAND').toLowerCase()}` },
  lifecycle: { ignore_changes: '[scaling_config[0].desired_size]' },
  validate: (v, ctx) => {
    const out: Out = []
    const s = first(v.scaling_config)
    if (s && (Number(s.desired_size) < Number(s.min_size) || Number(s.desired_size) > Number(s.max_size))) out.push({ severity: 'error', path: 'scaling_config.0.desired_size', msg: { pt: 'O desejado fica entre o mínimo e o máximo.', en: 'Desired must be between min and max.' } })
    if (v.capacity_type === 'SPOT' && ((v.instance_types as string[] | undefined) ?? []).length < 2) out.push({ severity: 'warning', path: 'instance_types', msg: { pt: 'Spot com um só tipo fica sem capacidade com mais frequência.', en: 'Spot with a single type runs out of capacity more often.' } })
    for (const sub of subnetsOf(ctx, v.subnet_ids)) if (isPublicSubnet(sub, ctx.resources)) out.push({ severity: 'warning', path: 'subnet_ids', msg: { pt: `Nós na sub-rede pública ${sub.name}; prefira sub-redes privadas com NAT.`, en: `Nodes in public subnet ${sub.name}; prefer private subnets with NAT.` } })
    const r = find(ctx, v.node_role_arn)
    if (r && typeof r.values.assume_role_policy === 'string' && !r.values.assume_role_policy.includes('ec2.amazonaws.com')) out.push({ severity: 'error', path: 'node_role_arn', msg: { pt: `O papel ${r.name} não confia em ec2.amazonaws.com.`, en: `Role ${r.name} does not trust ec2.amazonaws.com.` } })
    return out
  },
}
