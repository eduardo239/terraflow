# Terraflow

Construtor visual de módulos Terraform que roda **100% no navegador**. Escolha recursos, preencha formulários simples, veja o diagrama das conexões e baixe um módulo pronto, fixado na versão exata do provider.

| Provider | Versão fixada | Recursos |
|---|---|---|
| Google Cloud (`hashicorp/google`) | **8.12.0** | 94 recursos, listados abaixo |
| GitHub (`integrations/github`) | **6.13.0** | 13 recursos, listados abaixo |
| AWS (`hashicorp/aws`) | **6.74.0** | 81 recursos, listados abaixo |

Um mesmo módulo pode misturar os três: o código do Google Cloud vai para `main.tf`, o da AWS para `aws.tf`, o do GitHub para `github.tf`, e `versions.tf`, `providers.tf` e o lock file trazem só os providers usados.

### Catálogo

| Grupo | Recursos |
|---|---|
| Organização e projetos | `google_folder` · `google_project` · `google_project_service` · `google_compute_shared_vpc_host_project` · `google_compute_shared_vpc_service_project` |
| Rede | `google_service_networking_connection` (acesso a serviços privados) · `google_compute_network` · `google_compute_subnetwork` · `google_compute_firewall` · `google_compute_address` · `google_compute_global_address` · `google_compute_router` · `google_compute_router_nat` · `google_compute_forwarding_rule` (PSC) · `google_compute_global_forwarding_rule` (PSC para APIs do Google) · `google_dns_managed_zone` · `google_dns_record_set` |
| Computação | `google_compute_instance` · `google_compute_disk` · `google_compute_health_check` · `google_compute_instance_template` · `google_compute_instance_group_manager` · `google_compute_region_instance_group_manager` |
| Kubernetes (GKE) | `google_container_cluster` (Autopilot ou Standard) · `google_container_node_pool` |
| Serverless | `google_cloud_run_v2_service` · `google_cloud_run_v2_job` · `google_cloud_run_v2_service_iam_member` · `google_cloudfunctions2_function` · `google_vpc_access_connector` |
| VPN e Interconnect | `google_compute_ha_vpn_gateway` · `google_compute_external_vpn_gateway` · `google_compute_vpn_tunnel` · `google_compute_router_interface` · `google_compute_router_peer` · `google_compute_interconnect_attachment` |
| Bancos de dados e analytics | `google_sql_database_instance` · `google_sql_database` · `google_sql_user` · `google_alloydb_cluster` · `google_alloydb_instance` · `google_spanner_instance` · `google_spanner_database` · `google_firestore_database` · `google_redis_instance` · `google_bigquery_dataset` · `google_bigquery_table` |
| IAM, Workload Identity, políticas e VPC-SC | `google_service_account` · `google_project_iam_custom_role` · `google_iam_workload_identity_pool` · `google_iam_workload_identity_pool_provider` · `google_service_account_iam_member` · `google_project_iam_member` · `google_folder_iam_member` · `google_organization_iam_member` · `google_storage_bucket_iam_member` · `google_artifact_registry_repository_iam_member` · `google_pubsub_topic_iam_member` · `google_bigquery_dataset_iam_member` · `google_org_policy_policy` · `google_access_context_manager_access_policy` · `google_access_context_manager_access_level` · `google_access_context_manager_service_perimeter` |
| Armazenamento e eventos | `google_storage_bucket` · `google_filestore_instance` · `google_artifact_registry_repository` · `google_pubsub_topic` · `google_pubsub_subscription` · `google_eventarc_trigger` |

| Gemini Platform (Vertex AI) | Model Garden: `google_vertex_ai_endpoint_with_model_garden_deployment` · endpoints: `google_vertex_ai_endpoint` · `google_vertex_ai_deployment_resource_pool` · datasets: `google_vertex_ai_dataset` · Feature Store: `google_vertex_ai_feature_group` · `google_vertex_ai_feature_group_feature` · `google_vertex_ai_feature_online_store` · `google_vertex_ai_feature_online_store_featureview` · treino e ajuste fino: `google_vertex_ai_custom_job` · `google_vertex_ai_persistent_resource` · Model Registry: `google_vertex_ai_training_pipeline` · pipelines: `google_vertex_ai_pipeline_job` · experimentos: `google_vertex_ai_tensorboard` · `google_vertex_ai_tensorboard_experiment` · `google_vertex_ai_tensorboard_run` · avaliação: `google_vertex_ai_evaluation_metric` · `google_vertex_ai_evaluation_item` · monitoramento: `google_vertex_ai_online_evaluator` (e log de requisições do endpoint no BigQuery) |
| Colab Enterprise e Workbench | `google_colab_runtime_template` · `google_colab_runtime` · `google_colab_notebook_execution` · `google_colab_schedule` · `google_workbench_instance` · `google_colab_runtime_template_iam_member` · `google_workbench_instance_iam_member` |
| **AWS**: rede | `aws_vpc` · `aws_subnet` · `aws_internet_gateway` · `aws_eip` · `aws_nat_gateway` · `aws_route_table` · `aws_route` · `aws_route_table_association` · `aws_security_group` · `aws_vpc_security_group_ingress_rule` · `aws_vpc_security_group_egress_rule` · `aws_vpc_endpoint` · `aws_vpc_peering_connection` · `aws_ec2_transit_gateway` · `aws_ec2_transit_gateway_vpc_attachment` · `aws_cloudwatch_log_group` · `aws_flow_log` |
| **AWS**: computação | `aws_instance` · `aws_launch_template` · `aws_autoscaling_group` · `aws_lb` · `aws_lb_target_group` · `aws_lb_listener` |
| **AWS**: contêineres e Lambda | `aws_ecr_repository` · `aws_ecs_cluster` · `aws_ecs_task_definition` · `aws_ecs_service` · `aws_eks_cluster` · `aws_eks_node_group` · `aws_lambda_function` |
| **AWS**: bancos de dados | `aws_db_subnet_group` · `aws_db_instance` · `aws_rds_cluster` · `aws_rds_cluster_instance` · `aws_dynamodb_table` · `aws_elasticache_subnet_group` · `aws_elasticache_replication_group` |
| **AWS**: armazenamento | `aws_s3_bucket` · `aws_s3_bucket_versioning` · `aws_s3_bucket_server_side_encryption_configuration` · `aws_s3_bucket_public_access_block` · `aws_s3_bucket_lifecycle_configuration` · `aws_s3_bucket_policy` |
| **AWS**: chaves e segredos | `aws_kms_key` · `aws_kms_alias` · `aws_secretsmanager_secret` · `aws_ssm_parameter` |
| **AWS**: DNS, certificados e CDN | `aws_route53_zone` · `aws_route53_record` · `aws_acm_certificate` · `aws_acm_certificate_validation` · `aws_cloudfront_origin_access_control` · `aws_cloudfront_distribution` |
| **AWS**: filas, eventos, alarmes e APIs | `aws_sqs_queue` · `aws_sqs_queue_policy` · `aws_sns_topic` · `aws_sns_topic_subscription` · `aws_cloudwatch_event_rule` · `aws_cloudwatch_event_target` · `aws_cloudwatch_metric_alarm` · `aws_apigatewayv2_api` · `aws_apigatewayv2_integration` · `aws_apigatewayv2_route` · `aws_apigatewayv2_stage` · `aws_lambda_permission` |
| **AWS**: Organizations e contas | `aws_organizations_organization` · `aws_organizations_organizational_unit` · `aws_organizations_account` · `aws_organizations_policy` (SCP) · `aws_organizations_policy_attachment` |
| **AWS**: IAM | `aws_iam_openid_connect_provider` · `aws_iam_role` · `aws_iam_policy` · `aws_iam_role_policy_attachment` · `aws_iam_instance_profile` · `aws_iam_group` · `aws_iam_group_policy_attachment` · `aws_iam_user` · `aws_iam_user_group_membership` · `aws_iam_account_password_policy` · `aws_iam_account_alias` |
| **GitHub**: repositório e branches | `github_repository` · `github_branch` · `github_branch_default` |
| **GitHub**: pull requests e regras | `github_repository_pull_request` · `github_branch_protection` · `github_repository_ruleset` |
| **GitHub**: Actions e deploy | `github_repository_file` (ex.: workflow) · `github_repository_environment` · `github_actions_variable` · `github_actions_environment_variable` |
| **GitHub**: times e acesso | `github_team` · `github_team_repository` · `github_repository_collaborator` |

O provider `hashicorp/google` 8.12.0 não tem recurso para job de tuning do Gemini, batch prediction, upload de modelo fora de um treino nem Model Monitoring; por isso eles não aparecem no catálogo.

A organização não é um recurso do Terraform: ela entra como a variável `var.org_id`, pai de pastas e projetos.

## Recursos

- **Diagrama em faixas** (Rede → Sub-redes → Computação; abaixo Firewall, Cloud Router → Cloud NAT, Endereços IP → Private Service Connect e Zonas → Registros DNS), com zoom/pan, minimapa, busca (`/`) e destaque da linhagem ao passar o mouse. Regras de firewall aparecem ligadas às VMs que alcançam (mesma VPC e tags de destino).
- **Inspetor** com formulário por recurso: campos básicos e avançados, blocos aninhados (`allow`, `boot_disk`, `network_interface`, …), referências entre recursos e variáveis do módulo (`var.project_id`, `var.region`, `var.zone`, `var.org_id`, `var.billing_account` e `var.vpn_shared_secret` e `var.db_password`, sensíveis e sem valor padrão). O campo `project` de qualquer recurso pode apontar para um projeto criado no próprio módulo; o gerador acrescenta `depends_on` nas APIs ativadas nesse projeto e, para Cloud SQL, AlloyDB, Memorystore e Filestore com acesso privado, na conexão de acesso a serviços privados da VPC. Cada campo mostra o atributo Terraform e a descrição oficial do schema.
- **Validação na hora**: obrigatórios, nomes RFC 1035, CIDRs inválidos ou sobrepostos na mesma VPC, SSH/RDP abertos para `0.0.0.0/0`, VMs SPOT mal configuradas, referências quebradas, regiões divergentes, IPs fora da sub-rede ou colidindo com ela, NAT manual sem IPs, ASN BGP não privado, endpoint PSC com IP errado, registros DNS fora do domínio da zona ou CNAME em conflito.
- **Saída**: `versions.tf`, `providers.tf`, `main.tf`, `variables.tf`, `outputs.tf`, `.terraform.lock.hcl` (hashes para 5 plataformas), `README.md` e `terraflow.json` (para reabrir o projeto), em `.zip`. Já sai formatado como `terraform fmt`.
- Módulo raiz (com provider) ou módulo filho; restrição de versão exata (`8.12.0`) ou compatível (`~> 8.12`).
- **GitHub → Google Cloud sem chave**: o membro de qualquer permissão IAM pode ser um repositório do GitHub (vira `principalSet://…/attribute.repository/dono/repo` pelo pool de Workload Identity), a condição do provider de WIF pode apontar para o repositório, e variáveis do Actions podem receber o nome do provider e o e-mail da conta de serviço. O diagrama mostra o caminho repositório → branch → PR → regras → WIF → conta de serviço → papéis, e o `README.md` gerado repete esse fluxo em passos e num diagrama Mermaid (que o GitHub desenha).
- Modelos prontos (rede básica, VM web, rede privada, Shared VPC, grupo de VMs, eventos e artefatos, HA VPN, banco privado, guardrails da organização, analytics, serverless, GKE privado, AWS: VPC em duas zonas, AWS: organização e contas, GitHub → AWS, AWS: web com Auto Scaling e RDS, AWS: contêineres (ECS Fargate) e Lambda, AWS: EKS, AWS: site estático (S3 + CloudFront), AWS: API serverless, GitHub → Google Cloud, Gemini Platform MLOps, Colab Enterprise e Workbench), salvamento automático no navegador, português e inglês, tema claro/escuro.

## Versão correta, sem quebrar

1. `src/catalog/<provider>/provider.json` fixa a versão de cada provider.
2. `npm run sync-schema` baixa cada provider com o Terraform, grava o schema oficial (`schema.json`) e o lock file com hashes; o módulo gerado junta os lock files dos providers usados.
3. `tests/catalog.test.ts` falha se algum campo do catálogo não existir no schema, tiver o tipo errado, estiver obsoleto ou se faltar algum atributo/bloco obrigatório.
4. O CI regenera o schema e exige que não haja diferença, gera os módulos de exemplo e roda `terraform fmt -check`, `init` e `validate` em todos.

### Atualizar o provider

```bash
# 1. edite "version" em src/catalog/<provider>/provider.json
npm run sync-schema          # ou: npm run sync-schema -- github
npm test          # mostra campos removidos/renomeados na nova versão
npm run examples  # gera .examples/ para validar com terraform
```

Ajuste o catálogo até os testes passarem, registre no `CHANGELOG.md` e suba a versão do app.

## Adicionar recursos ou providers

- **Recurso**: crie `src/catalog/google/<recurso>.ts` (um `ResourceDef` com campos, saídas, resumo e validações), registre em `src/catalog/google/index.ts`, adicione o tipo em `provider.json` e rode `npm run sync-schema`.
- **Provider**: crie `src/catalog/<provider>/` no mesmo formato (com `lanes`, `groups`, `providerArgs` e o arquivo `.tf` de saída), registre em `src/catalog/index.ts` e acrescente o catálogo em `tests/catalog.test.ts`. Projeto, gerador, validação e diagrama são genéricos.

## Versionamento

- App: SemVer em `package.json` (mostrado no rodapé e no cabeçalho do código gerado), histórico em `CHANGELOG.md`.
- Arquivo de projeto: `format: "terraflow.project"`, `formatVersion: 2` (`providers` com a versão de cada provider usado; arquivos da versão 1 são migrados). Mudanças incompatíveis sobem o número e ganham uma migração em `src/core/project.ts`. Projetos de outra versão do provider são abertos e atualizados para a versão do catálogo, com aviso.

## Desenvolvimento

```bash
npm ci
npm run dev        # servidor local
npm test           # catálogo × schema, gerador (incl. terraform fmt, se instalado), validação, import, zip, i18n
npm run build      # build de produção em dist/
```

## Publicação no GitHub Pages

1. Crie o repositório e faça push da branch `main`.
2. Em **Settings → Pages**, selecione **Source: GitHub Actions**.
3. O workflow `Deploy to GitHub Pages` roda os testes, gera o build e publica.

## Segurança

Veja [SECURITY.md](SECURITY.md). Em resumo: tudo local, CSP restritiva sem rede externa, escape de todo valor no HCL gerado, importação validada campo a campo, actions fixadas por SHA, dependências sem scripts de instalação.

Terraflow não é afiliado ao Google, ao GitHub nem à HashiCorp. Terraform é marca da HashiCorp; GitHub é marca da GitHub, Inc.
