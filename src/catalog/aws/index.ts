import type { ProviderDef, SchemaBlock } from '../types'
import { autoscalingGroup, ecrRepository, ecsCluster, ecsService, eksCluster, eksNodeGroup, instance, lambdaFunction, launchTemplate, listener, loadBalancer, targetGroup, taskDefinition } from './compute'
import { auroraCluster, auroraInstance, cacheReplicationGroup, cacheSubnetGroup, dbInstance, dbSubnetGroup, dynamoTable } from './database'
import { account, accountAlias, group, groupPolicyAttachment, instanceProfile, oidcProvider, organization, organizationalUnit, orgPolicy, orgPolicyAttachment, passwordPolicy, policy, role, rolePolicyAttachment, user, userGroups } from './iam'
import { egressRule, eip, flowLog, ingressRule, internetGateway, logGroup, natGateway, route, routeAssociation, routeTable, securityGroup, subnet, tgwAttachment, transitGateway, vpc, vpcEndpoint, vpcPeering } from './network'
import meta from './provider.json'
import schema from './schema.json'
import lockFile from './terraform.lock.hcl?raw'

export const aws: ProviderDef = {
  id: 'aws',
  name: 'AWS',
  local: 'aws',
  source: meta.source,
  version: meta.version,
  terraformVersion: schema.terraformVersion,
  lockFile,
  schema: schema.resources as Record<string, { block: SchemaBlock }>,
  // Dependency order: generated aws.tf follows it.
  resources: [
    organization, organizationalUnit, account, orgPolicy, orgPolicyAttachment,
    oidcProvider, policy, role, rolePolicyAttachment, instanceProfile, group, groupPolicyAttachment, user, userGroups, passwordPolicy, accountAlias,
    vpc, subnet, internetGateway, eip, natGateway, transitGateway, tgwAttachment, vpcPeering,
    routeTable, route, routeAssociation, vpcEndpoint,
    securityGroup, ingressRule, egressRule,
    logGroup, flowLog,
    instance, launchTemplate, targetGroup, loadBalancer, listener, autoscalingGroup,
    ecrRepository, lambdaFunction, ecsCluster, taskDefinition, ecsService, eksCluster, eksNodeGroup,
    dbSubnetGroup, dbInstance, auroraCluster, auroraInstance, dynamoTable, cacheSubnetGroup, cacheReplicationGroup,
  ],
  groups: [
    { id: 'aws-network', label: { pt: 'Rede (VPC)', en: 'Networking (VPC)' } },
    { id: 'aws-org', label: { pt: 'Organizations e contas', en: 'Organizations and accounts' } },
    { id: 'aws-iam', label: { pt: 'IAM', en: 'IAM' } },
    { id: 'aws-compute', label: { pt: 'Computação (EC2 e balanceadores)', en: 'Compute (EC2 and load balancers)' } },
    { id: 'aws-containers', label: { pt: 'Contêineres e Lambda', en: 'Containers and Lambda' } },
    { id: 'aws-db', label: { pt: 'Bancos de dados', en: 'Databases' } },
  ],
  // Below the Google Cloud bands.
  lanes: [
    { id: 'aws-org', label: { pt: 'AWS: organização e OUs', en: 'AWS: organization and OUs' }, col: 0, band: 20 },
    { id: 'aws-account', label: { pt: 'AWS: contas', en: 'AWS: accounts' }, col: 1, band: 20 },
    { id: 'aws-scp', label: { pt: 'AWS: SCPs', en: 'AWS: SCPs' }, col: 2, band: 20 },
    { id: 'aws-identity', label: { pt: 'AWS: OIDC, usuários e grupos', en: 'AWS: OIDC, users and groups' }, col: 0, band: 21 },
    { id: 'aws-role', label: { pt: 'AWS: papéis', en: 'AWS: roles' }, col: 1, band: 21 },
    { id: 'aws-policy', label: { pt: 'AWS: políticas', en: 'AWS: policies' }, col: 2, band: 21 },
    { id: 'aws-attach', label: { pt: 'AWS: anexos', en: 'AWS: attachments' }, col: 3, band: 21 },
    { id: 'aws-vpc', label: { pt: 'AWS: VPCs e Transit Gateway', en: 'AWS: VPCs and Transit Gateway' }, col: 0, band: 22 },
    { id: 'aws-subnet', label: { pt: 'AWS: sub-redes', en: 'AWS: subnets' }, col: 1, band: 22 },
    { id: 'aws-route', label: { pt: 'AWS: rotas', en: 'AWS: routes' }, col: 2, band: 22 },
    { id: 'aws-gateway', label: { pt: 'AWS: gateways, IPs e endpoints', en: 'AWS: gateways, IPs and endpoints' }, col: 3, band: 22 },
    { id: 'aws-sg', label: { pt: 'AWS: security groups', en: 'AWS: security groups' }, col: 1, band: 23 },
    { id: 'aws-sg-rule', label: { pt: 'AWS: regras', en: 'AWS: rules' }, col: 2, band: 23 },
    { id: 'aws-connect', label: { pt: 'AWS: peering, anexos e logs', en: 'AWS: peering, attachments and logs' }, col: 3, band: 23 },
    { id: 'aws-compute', label: { pt: 'AWS: instâncias e templates', en: 'AWS: instances and templates' }, col: 0, band: 24 },
    { id: 'aws-asg', label: { pt: 'AWS: Auto Scaling', en: 'AWS: Auto Scaling' }, col: 1, band: 24 },
    { id: 'aws-lb', label: { pt: 'AWS: balanceadores e listeners', en: 'AWS: load balancers and listeners' }, col: 2, band: 24 },
    { id: 'aws-tg', label: { pt: 'AWS: target groups', en: 'AWS: target groups' }, col: 3, band: 24 },
    { id: 'aws-registry', label: { pt: 'AWS: ECR', en: 'AWS: ECR' }, col: 0, band: 25 },
    { id: 'aws-cluster', label: { pt: 'AWS: clusters ECS e EKS', en: 'AWS: ECS and EKS clusters' }, col: 1, band: 25 },
    { id: 'aws-service', label: { pt: 'AWS: tarefas, serviços e nós', en: 'AWS: tasks, services and nodes' }, col: 2, band: 25 },
    { id: 'aws-lambda', label: { pt: 'AWS: Lambda', en: 'AWS: Lambda' }, col: 3, band: 25 },
    { id: 'aws-db-net', label: { pt: 'AWS: grupos de sub-redes', en: 'AWS: subnet groups' }, col: 0, band: 26 },
    { id: 'aws-db', label: { pt: 'AWS: bancos e caches', en: 'AWS: databases and caches' }, col: 1, band: 26 },
    { id: 'aws-db-instance', label: { pt: 'AWS: instâncias Aurora', en: 'AWS: Aurora instances' }, col: 2, band: 26 },
  ],
  providerArgs: [{ attr: 'region', var: 'aws_region' }],
  mark: 'AWS',
  file: 'aws.tf',
}
