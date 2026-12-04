import type { ProviderDef, SchemaBlock } from '../types'
import { autoscalingGroup, ecrRepository, ecsCluster, ecsService, eksCluster, eksNodeGroup, instance, lambdaFunction, launchTemplate, listener, loadBalancer, targetGroup, taskDefinition } from './compute'
import { auroraCluster, auroraInstance, cacheReplicationGroup, cacheSubnetGroup, dbInstance, dbSubnetGroup, dynamoTable } from './database'
import { account, accountAlias, group, groupPolicyAttachment, instanceProfile, oidcProvider, organization, organizationalUnit, orgPolicy, orgPolicyAttachment, passwordPolicy, policy, role, rolePolicyAttachment, user, userGroups } from './iam'
import { acmCertificate, acmValidation, cloudfront, originAccessControl, route53Record, route53Zone } from './edge'
import { apiIntegration, apiRoute, apiStage, eventRule, eventTarget, httpApi, lambdaPermission, metricAlarm, snsSubscription, snsTopic, sqsQueue, sqsQueuePolicy } from './integration'
import { kmsAlias, kmsKey, s3Bucket, s3BucketPolicy, s3Encryption, s3Lifecycle, s3PublicAccessBlock, s3Versioning, secret, ssmParameter } from './storage'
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
    s3Bucket, s3Versioning, s3Encryption, s3PublicAccessBlock, s3Lifecycle,
    kmsKey, kmsAlias, secret, ssmParameter,
    acmCertificate, route53Zone, route53Record, acmValidation, originAccessControl, cloudfront, s3BucketPolicy,
    sqsQueue, snsTopic, snsSubscription, sqsQueuePolicy,
    eventRule, eventTarget, metricAlarm,
    httpApi, apiIntegration, apiRoute, apiStage, lambdaPermission,
  ],
  groups: [
    { id: 'aws-network', label: { pt: 'Rede (VPC)', en: 'Networking (VPC)' } },
    { id: 'aws-org', label: { pt: 'Organizations e contas', en: 'Organizations and accounts' } },
    { id: 'aws-iam', label: { pt: 'IAM', en: 'IAM' } },
    { id: 'aws-compute', label: { pt: 'Computação (EC2 e balanceadores)', en: 'Compute (EC2 and load balancers)' } },
    { id: 'aws-containers', label: { pt: 'Contêineres e Lambda', en: 'Containers and Lambda' } },
    { id: 'aws-db', label: { pt: 'Bancos de dados', en: 'Databases' } },
    { id: 'aws-storage', label: { pt: 'Armazenamento (S3)', en: 'Storage (S3)' } },
    { id: 'aws-security', label: { pt: 'Chaves, segredos e parâmetros', en: 'Keys, secrets and parameters' } },
    { id: 'aws-edge', label: { pt: 'DNS, certificados e CDN', en: 'DNS, certificates and CDN' } },
    { id: 'aws-integration', label: { pt: 'Filas, eventos, alarmes e APIs', en: 'Queues, events, alarms and APIs' } },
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
    { id: 'aws-s3', label: { pt: 'AWS: buckets S3', en: 'AWS: S3 buckets' }, col: 0, band: 27 },
    { id: 'aws-s3-config', label: { pt: 'AWS: configuração dos buckets', en: 'AWS: bucket settings' }, col: 1, band: 27 },
    { id: 'aws-kms', label: { pt: 'AWS: chaves KMS', en: 'AWS: KMS keys' }, col: 2, band: 27 },
    { id: 'aws-secret', label: { pt: 'AWS: segredos e parâmetros', en: 'AWS: secrets and parameters' }, col: 3, band: 27 },
    { id: 'aws-dns', label: { pt: 'AWS: zonas Route 53', en: 'AWS: Route 53 zones' }, col: 0, band: 28 },
    { id: 'aws-dns-record', label: { pt: 'AWS: registros e certificados', en: 'AWS: records and certificates' }, col: 1, band: 28 },
    { id: 'aws-cdn', label: { pt: 'AWS: CloudFront', en: 'AWS: CloudFront' }, col: 2, band: 28 },
    { id: 'aws-api', label: { pt: 'AWS: APIs', en: 'AWS: APIs' }, col: 0, band: 29 },
    { id: 'aws-api-part', label: { pt: 'AWS: integrações, rotas e estágios', en: 'AWS: integrations, routes and stages' }, col: 1, band: 29 },
    { id: 'aws-queue', label: { pt: 'AWS: filas e tópicos', en: 'AWS: queues and topics' }, col: 2, band: 29 },
    { id: 'aws-event', label: { pt: 'AWS: eventos, assinaturas e permissões', en: 'AWS: events, subscriptions and permissions' }, col: 3, band: 29 },
    { id: 'aws-alarm', label: { pt: 'AWS: alarmes', en: 'AWS: alarms' }, col: 0, band: 30 },
  ],
  providerArgs: [{ attr: 'region', var: 'aws_region' }],
  mark: 'AWS',
  file: 'aws.tf',
}
