import type { ProviderDef, SchemaBlock } from '../types'
import { address } from './address'
import { aiDataset, colabExecution, colabRuntime, colabSchedule, colabTemplate, customJob, deploymentPool, endpoint, evaluationItem, evaluationMetric, featureGroup, featureGroupFeature, featureOnlineStore, featureView, modelGarden, onlineEvaluator, persistentResource, pipelineJob, tensorboard, tensorboardExperiment, tensorboardRun, trainingPipeline, workbench } from './ai'
import { disk, healthCheck, instanceGroup, instanceTemplate, regionInstanceGroup } from './compute'
import { artifactRepo, bucket, eventarcTrigger, subscription, topic } from './data'
import { alloydbCluster, alloydbInstance, bqDataset, bqTable, filestore, firestore, redis, serviceNetworking, spannerDatabase, spannerInstance, sqlDatabase, sqlInstance, sqlUser } from './databases'
import { dnsRecord, dnsZone } from './dns'
import { gkeCluster, gkeNodePool } from './gke'
import { firewall } from './firewall'
import { globalAddress } from './global-address'
import { folder, project, projectService, sharedVpcHost, sharedVpcService } from './hierarchy'
import { externalVpnGateway, haVpnGateway, interconnectAttachment, routerInterface, routerPeer, vpnTunnel } from './hybrid'
import { instance } from './instance'
import { network } from './network'
import meta from './provider.json'
import { pscEndpoint, pscGoogleApis } from './psc'
import { router } from './router'
import { cloudFunction, runIamMember, runJob, runService, vpcConnector } from './serverless'
import { routerNat } from './router-nat'
import schema from './schema.json'
import { accessLevel, accessPolicy, artifactRepoIamMember, bucketIamMember, colabTemplateIamMember, customRole, workbenchIamMember, datasetIamMember, folderIamMember, orgIamMember, orgPolicy, projectIamMember, serviceAccount, serviceAccountIamMember, servicePerimeter, topicIamMember, wifPool, wifProvider } from './security'
import { subnetwork } from './subnetwork'
import lockFile from './terraform.lock.hcl?raw'

export const google: ProviderDef = {
  id: 'google',
  name: 'Google Cloud',
  local: 'google',
  source: meta.source,
  version: meta.version,
  terraformVersion: schema.terraformVersion,
  lockFile,
  schema: schema.resources as Record<string, { block: SchemaBlock }>,
  // Dependency order: generated main.tf follows it.
  resources: [
    folder, project, projectService, sharedVpcHost, sharedVpcService,
    network, subnetwork, firewall, address, globalAddress,
    disk, healthCheck, instance, instanceTemplate, instanceGroup, regionInstanceGroup,
    gkeCluster, gkeNodePool,
    router, routerNat, haVpnGateway, externalVpnGateway, interconnectAttachment, vpnTunnel, routerInterface, routerPeer,
    pscGoogleApis, pscEndpoint, dnsZone, dnsRecord,
    serviceAccount, customRole, wifPool, wifProvider, serviceAccountIamMember, projectIamMember, folderIamMember, orgIamMember, orgPolicy,
    accessPolicy, accessLevel, servicePerimeter,
    serviceNetworking, sqlInstance, sqlDatabase, sqlUser, alloydbCluster, alloydbInstance, spannerInstance, spannerDatabase, firestore, redis,
    bqDataset, bqTable,
    bucket, filestore, artifactRepo, topic,
    vpcConnector, runService, runJob, cloudFunction, runIamMember,
    subscription, eventarcTrigger,
    bucketIamMember, artifactRepoIamMember, topicIamMember, datasetIamMember,
    aiDataset, featureGroup, featureGroupFeature, featureOnlineStore, featureView,
    tensorboard, tensorboardExperiment, tensorboardRun, persistentResource, customJob, trainingPipeline, pipelineJob,
    deploymentPool, modelGarden, endpoint,
    evaluationMetric, evaluationItem, onlineEvaluator,
    colabTemplate, colabRuntime, colabExecution, colabSchedule, workbench,
    colabTemplateIamMember, workbenchIamMember,
  ],
  groups: [
    { id: 'org', label: { pt: 'Organização e projetos', en: 'Organization and projects' } },
    { id: 'network', label: { pt: 'Rede', en: 'Networking' } },
    { id: 'compute', label: { pt: 'Computação', en: 'Compute' } },
    { id: 'gke', label: { pt: 'Kubernetes (GKE)', en: 'Kubernetes (GKE)' } },
    { id: 'serverless', label: { pt: 'Serverless', en: 'Serverless' } },
    { id: 'hybrid', label: { pt: 'VPN e Interconnect', en: 'VPN and Interconnect' } },
    { id: 'databases', label: { pt: 'Bancos de dados e analytics', en: 'Databases and analytics' } },
    { id: 'data', label: { pt: 'Armazenamento e eventos', en: 'Storage and events' } },
    { id: 'security', label: { pt: 'IAM, Workload Identity, políticas e VPC-SC', en: 'IAM, Workload Identity, policies and VPC-SC' } },
    { id: 'ai', label: { pt: 'Gemini Platform: Model Garden e endpoints', en: 'Gemini Platform: Model Garden and endpoints' } },
    { id: 'ai-data', label: { pt: 'Gemini Platform: datasets e Feature Store', en: 'Gemini Platform: datasets and Feature Store' } },
    { id: 'ai-train', label: { pt: 'Gemini Platform: treino, Model Registry, pipelines e experimentos', en: 'Gemini Platform: training, Model Registry, pipelines and experiments' } },
    { id: 'ai-eval', label: { pt: 'Gemini Platform: avaliação e monitoramento', en: 'Gemini Platform: evaluation and monitoring' } },
    { id: 'notebooks', label: { pt: 'Colab Enterprise e Workbench', en: 'Colab Enterprise and Workbench' } },
  ],
  // Columns 0–3; bands stack top to bottom. Each (col, band) cell holds one lane.
  lanes: [
    { id: 'folder', label: { pt: 'Pastas', en: 'Folders' }, col: 0, band: -1 },
    { id: 'project', label: { pt: 'Projetos', en: 'Projects' }, col: 1, band: -1 },
    { id: 'project-config', label: { pt: 'APIs e Shared VPC', en: 'APIs and Shared VPC' }, col: 2, band: -1 },
    { id: 'network', label: { pt: 'Rede', en: 'Network' }, col: 0, band: 0 },
    { id: 'subnet', label: { pt: 'Sub-redes', en: 'Subnets' }, col: 1, band: 0 },
    { id: 'compute', label: { pt: 'VMs e templates', en: 'VMs and templates' }, col: 2, band: 0 },
    { id: 'group', label: { pt: 'Grupos de instâncias', en: 'Instance groups' }, col: 3, band: 0 },
    { id: 'gke-cluster', label: { pt: 'Clusters GKE', en: 'GKE clusters' }, col: 2, band: 0.5 },
    { id: 'gke-pool', label: { pt: 'Node pools', en: 'Node pools' }, col: 3, band: 0.5 },
    { id: 'security', label: { pt: 'Firewall', en: 'Firewall' }, col: 1, band: 1 },
    { id: 'disk', label: { pt: 'Discos', en: 'Disks' }, col: 2, band: 1 },
    { id: 'health', label: { pt: 'Health checks', en: 'Health checks' }, col: 3, band: 1 },
    { id: 'connector', label: { pt: 'Conectores VPC', en: 'VPC connectors' }, col: 1, band: 1.5 },
    { id: 'serverless', label: { pt: 'Cloud Run e Functions', en: 'Cloud Run and Functions' }, col: 2, band: 1.5 },
    { id: 'run-iam', label: { pt: 'Quem invoca', en: 'Invokers' }, col: 3, band: 1.5 },
    { id: 'router', label: { pt: 'Cloud Router', en: 'Cloud Router' }, col: 1, band: 2 },
    { id: 'nat', label: { pt: 'Cloud NAT', en: 'Cloud NAT' }, col: 2, band: 2 },
    { id: 'vpn-gateway', label: { pt: 'Gateways VPN', en: 'VPN gateways' }, col: 1, band: 3 },
    { id: 'link', label: { pt: 'Túneis e VLANs', en: 'Tunnels and VLANs' }, col: 2, band: 3 },
    { id: 'bgp', label: { pt: 'BGP', en: 'BGP' }, col: 3, band: 3 },
    { id: 'address', label: { pt: 'Endereços IP', en: 'IP addresses' }, col: 1, band: 4 },
    { id: 'psc', label: { pt: 'Private Service Connect', en: 'Private Service Connect' }, col: 2, band: 4 },
    { id: 'psa', label: { pt: 'Acesso a serviços privados', en: 'Private services access' }, col: 3, band: 4 },
    { id: 'dns', label: { pt: 'Zonas DNS', en: 'DNS zones' }, col: 1, band: 5 },
    { id: 'records', label: { pt: 'Registros DNS', en: 'DNS records' }, col: 2, band: 5 },
    { id: 'storage', label: { pt: 'Buckets e repositórios', en: 'Buckets and repositories' }, col: 1, band: 6 },
    { id: 'topic', label: { pt: 'Tópicos', en: 'Topics' }, col: 2, band: 6 },
    { id: 'consumer', label: { pt: 'Assinaturas e gatilhos', en: 'Subscriptions and triggers' }, col: 3, band: 6 },
    { id: 'db-instance', label: { pt: 'Bancos de dados', en: 'Databases' }, col: 1, band: 7 },
    { id: 'db-child', label: { pt: 'Bancos, usuários e instâncias', en: 'Databases, users and instances' }, col: 2, band: 7 },
    { id: 'dataset', label: { pt: 'Datasets do BigQuery', en: 'BigQuery datasets' }, col: 1, band: 8 },
    { id: 'table', label: { pt: 'Tabelas do BigQuery', en: 'BigQuery tables' }, col: 2, band: 8 },
    { id: 'wif', label: { pt: 'Workload Identity Federation', en: 'Workload Identity Federation' }, col: 0, band: 9 },
    { id: 'identity', label: { pt: 'Contas de serviço e papéis', en: 'Service accounts and roles' }, col: 1, band: 9 },
    { id: 'iam', label: { pt: 'Permissões IAM', en: 'IAM bindings' }, col: 2, band: 9 },
    { id: 'org-policy', label: { pt: 'Políticas da organização', en: 'Organization policies' }, col: 3, band: 9 },
    { id: 'access-policy', label: { pt: 'Políticas de acesso', en: 'Access policies' }, col: 0, band: 10 },
    { id: 'access-level', label: { pt: 'Níveis de acesso', en: 'Access levels' }, col: 1, band: 10 },
    { id: 'perimeter', label: { pt: 'Perímetros VPC-SC', en: 'VPC-SC perimeters' }, col: 2, band: 10 },
    { id: 'ai-data', label: { pt: 'Datasets e features', en: 'Datasets and features' }, col: 0, band: 11 },
    { id: 'ai-feature', label: { pt: 'Feature Store online', en: 'Online Feature Store' }, col: 1, band: 11 },
    { id: 'ai-train', label: { pt: 'Treino, registro e pipelines', en: 'Training, registry and pipelines' }, col: 2, band: 11 },
    { id: 'ai-experiment', label: { pt: 'Experimentos (TensorBoard)', en: 'Experiments (TensorBoard)' }, col: 3, band: 11 },
    { id: 'ai-model', label: { pt: 'Model Garden e pools', en: 'Model Garden and pools' }, col: 1, band: 12 },
    { id: 'ai-endpoint', label: { pt: 'Endpoints', en: 'Endpoints' }, col: 2, band: 12 },
    { id: 'ai-eval', label: { pt: 'Avaliação e monitoramento', en: 'Evaluation and monitoring' }, col: 3, band: 12 },
    { id: 'nb-template', label: { pt: 'Modelos do Colab', en: 'Colab templates' }, col: 1, band: 13 },
    { id: 'notebook', label: { pt: 'Notebooks (Colab e Workbench)', en: 'Notebooks (Colab and Workbench)' }, col: 2, band: 13 },
  ],
  providerArgs: [
    { attr: 'project', var: 'project_id' },
    { attr: 'region', var: 'region' },
    { attr: 'zone', var: 'zone' },
  ],
  mark: 'G',
  file: 'main.tf',
}
