# Changelog

Este projeto segue [Semantic Versioning](https://semver.org/lang/pt-BR/). A versão do app fica em `package.json`; o formato do arquivo de projeto (`terraflow.json`) tem versão própria (`formatVersion`), com migrações em `src/core/project.ts`.

## [1.10.0] — 2026-12-04

### Adicionado
- AWS, armazenamento: bucket S3 com versionamento, criptografia padrão (SSE-S3 ou KMS), bloqueio de acesso público, ciclo de vida e política. A política pode apontar para uma distribuição CloudFront e gerar a leitura via Origin Access Control.
- AWS, chaves e segredos: chave KMS e alias, segredo do Secrets Manager, parâmetro do Parameter Store.
- AWS, DNS, certificados e CDN: zona e registro do Route 53 (inclusive alias para ALB e CloudFront, e registro de validação gerado a partir do certificado), certificado ACM e validação, Origin Access Control e distribuição CloudFront.
- AWS, filas, eventos, alarmes e APIs: fila SQS (DLQ apontando para outra fila) e política da fila (gerada a partir de uma assinatura SNS → SQS), tópico e assinatura SNS, regra e alvo do EventBridge, alarme do CloudWatch, API HTTP do API Gateway com integração, rota e estágio, permissão de invocação da Lambda.
- Validações: bucket sem bloqueio de acesso público, política pública recusada pelo bloqueio, Object Lock sem versionamento, transições do ciclo de vida, rotação de chaves KMS, janela de recuperação de segredos, SecureString escrita no código, alias com TTL ou valores, CNAME no topo da zona, nome fora da zona, certificado que não cobre os domínios da distribuição, certificado não validado, origem S3 sem OAC ou com a chave aws/s3, métodos do CloudFront, FIFO e DLQ, assinatura ou alvo sem permissão de invocação ou sem política na fila, agendamentos inválidos, períodos de alarme, rotas mal formadas.
- Modelos “AWS: site estático (S3 + CloudFront)” e “AWS: API serverless (API Gateway + Lambda)”.

### Corrigido
- Num ambiente vazio, os botões “+ Pasta”, “+ Repositório GitHub” e “+ Organização AWS” não faziam nada: o mapa capturava o ponteiro para arrastar e engolia o clique.

## [1.9.0] — 2026-12-04

### Adicionado
- AWS, computação: instância EC2 (AMI por `resolve:ssm:`, sem data source), launch template (user data em `base64encode`), Auto Scaling group, Application/Network Load Balancer, target group e listener (encaminhar, redirecionar HTTP → HTTPS, resposta fixa).
- AWS, contêineres e Lambda: repositório ECR, cluster, task definition e serviço ECS (Fargate), cluster e node group do EKS, função Lambda (zip no S3 ou imagem do ECR).
- AWS, bancos: grupo de sub-redes do RDS, banco RDS, cluster e instância Aurora (inclusive Serverless v2), tabela DynamoDB (com índices globais, TTL e PITR), grupo de sub-redes e cache Valkey/Redis do ElastiCache. Senha do banco gerenciada pela AWS no Secrets Manager por padrão.
- Validações: IMDSv2, sub-redes e security groups de VPCs diferentes, ALB público em sub-rede privada ou numa zona só, HTTPS sem certificado, combinações de CPU e memória do Fargate, target group que não é do tipo ip para tarefas awsvpc, contêiner inexistente no balanceador, papéis que não confiam no serviço certo (Lambda, EKS, EC2), snapshot final e senha do banco, Aurora sem instâncias, atributos e índices do DynamoDB, failover do ElastiCache.
- Contagens que o autoscaler controla (Auto Scaling, serviço ECS, node group do EKS) entram em `ignore_changes`.
- Campos de texto podem ser envolvidos numa função na saída (`base64encode(...)`).
- Modelos “AWS: web com Auto Scaling e RDS”, “AWS: contêineres (ECS Fargate) e Lambda” e “AWS: EKS”.

## [1.8.0] — 2026-12-03

### Adicionado
- Provider da AWS (`hashicorp/aws` 6.74.0), no mesmo módulo que Google Cloud e GitHub (`aws.tf`, variável `aws_region`).
- Rede: VPC, sub-rede, internet gateway, IP elástico, NAT gateway (público ou privado), tabela de rotas, rota, associação, security group com regras de entrada e saída, endpoint de VPC (Gateway e Interface), peering, Transit Gateway e anexo de VPC, grupo de logs e VPC Flow Logs.
- Contas e IAM: AWS Organizations, OUs, contas, SCPs e aplicação; provider OIDC, papel, política, anexos, perfil de instância, grupo, usuário, grupos do usuário, política de senhas e alias da conta.
- O GitHub Actions assume papéis da AWS sem chave: um papel pode confiar num repositório do GitHub (política de confiança gerada para o provider OIDC, limitada ao repositório), e variáveis do Actions recebem o ARN do papel.
- Validações: sub-rede fora da VPC ou sobreposta, NAT público em sub-rede sem rota para a internet, rota sem alvo ou com alvo de outra VPC, endpoint Gateway para serviço sem suporte, DNS privado sem nomes DNS na VPC, peering com blocos sobrepostos, portas sensíveis abertas para a internet, security group sem regra de saída, JSON de políticas (Principal "*", Action e Resource "*", limites de tamanho), confiança no GitHub sem condição em `sub`, níveis e ciclos de OU, tipos de SCP não ativados.
- Modelos “AWS: VPC em duas zonas”, “AWS: organização e contas” e “GitHub → AWS (sem chave)”.

## [1.7.0] — 2026-12-03

### Adicionado
- GKE: cluster Autopilot ou Standard (VPC nativa com faixas secundárias, nós privados, acesso ao control plane por DNS ou redes autorizadas, Workload Identity, canal de versões, janela de manutenção, complementos, Gateway API, Secret Manager, postura de segurança, Binary Authorization, provisionamento automático de nós, fleet) e node pool (escala automática, spot, GPU com driver, taints, Workload Identity nos pods, manutenção e estratégia de atualização).
- Validações do GKE: node pool em cluster Autopilot, faixas secundárias que não existem na sub-rede, sub-rede em outra região ou VPC, control plane aberto (inclusive 0.0.0.0/0), nós privados sem Cloud NAT ou Private Google Access, GPU em máquina que não aceita, pool com GPU sem taint, nós com a conta padrão do Compute Engine.
- Modelo “GKE privado”: cluster Standard regional com dois node pools (geral e GPU L4 spot que escala a zero) e conta de serviço de nós com papéis mínimos.

## [1.6.0] — 2026-12-03

### Adicionado
- Gemini Platform (Vertex AI): Model Garden (modelos abertos e do Hugging Face em endpoint dedicado), endpoint de inferência com log de requisições no BigQuery e PSC, pool de implantação compartilhado, dataset gerenciado, Feature Store (grupo de features, feature, online store Bigtable e feature view), job de treino / ajuste fino, cluster de treino persistente, treino com registro no Model Registry, execução de pipeline, TensorBoard com experimentos e execuções, métrica e caso de avaliação, e monitor de qualidade de agentes (avaliação online).
- Colab Enterprise (modelo de runtime, runtime, execução e agendamento de notebook) e Workbench, com permissões IAM no modelo do Colab e na instância.
- Modelos “Gemini Platform: MLOps” e “Colab Enterprise e Workbench”.
- Referências que montam valores de vários atributos (ex.: `bq://projeto.dataset.tabela`) ou envolvem um atributo numa expressão (ex.: o ID do dataset a partir do nome completo).
- O teste do catálogo também falha com blocos obsoletos no schema.

### Não incluído
- Job de tuning do Gemini, batch prediction, upload de modelo e Model Monitoring: o provider `hashicorp/google` 8.12.0 não tem recurso para eles.

## [1.5.0] — 2026-12-03

### Adicionado
- Provider do GitHub (`integrations/github` 6.13.0) no mesmo módulo que o Google Cloud: repositório, branch, branch padrão, proteção de branch, ruleset, pull request, arquivo no repositório (ex.: workflow), environment, variáveis do Actions (do repositório e do environment), time, acesso do time e colaborador.
- Workload Identity Federation: pool e provider OIDC (GitHub Actions por padrão, com mapeamento de atributos e condição exigida pelo Google).
- IAM na conta de serviço (`google_service_account_iam_member`) e em recursos: bucket, repositório do Artifact Registry, tópico do Pub/Sub e dataset do BigQuery.
- O membro de qualquer permissão IAM pode ser um repositório do GitHub (principalSet pelo pool) ou um pool inteiro.
- Diagrama com faixas do GitHub acima do Google Cloud e menu "Adicionar" por provider; o README gerado traz o fluxo GitHub → Google Cloud em passos e em Mermaid.
- Modelo “GitHub → Google Cloud (sem chave)”.

### Alterado
- Formato do arquivo de projeto 2: `providers` (versão de cada provider usado) no lugar de `provider`; arquivos do formato 1 são migrados ao abrir.
- Recursos do GitHub vão para `github.tf`; `versions.tf`, `providers.tf` e `.terraform.lock.hcl` trazem todos os providers usados. Nova variável `github_owner`.
- `npm run sync-schema` sincroniza todos os providers (ou os indicados).
- O app passa a se chamar Terraflow (antes Terranow). O arquivo de projeto agora é `terraflow.json`, com `format: "terraflow.project"`; projetos `terranow.project`, o autosave e as preferências de tema e idioma anteriores continuam sendo lidos.

## [1.4.0] — 2026-12-03

### Adicionado
- Cloud Run: serviço e job (contêineres, variáveis e secrets, recursos, escala, direct VPC egress ou conector, volumes do Cloud SQL e de buckets) e permissão de invocação.
- Cloud Functions de 2ª geração (código no Cloud Storage, HTTP ou eventos do Pub/Sub e Cloud Storage).
- Conector de acesso VPC (`google_vpc_access_connector`).
- Eventarc e assinaturas push do Pub/Sub podem apontar para serviços do Cloud Run deste módulo; push com token OIDC.
- Modelo “Serverless”.

## [1.3.0] — 2026-12-03

### Adicionado
- VPC Service Controls: política de acesso, nível de acesso e perímetro de serviço (aplicado e dry run).
- IAM: conta de serviço, papel personalizado e permissões em projeto, pasta e organização (com IAM Conditions).
- Política da organização (`google_org_policy_policy`) na organização, em pastas ou projetos.
- Bancos de dados: Cloud SQL (instância, banco e usuário), AlloyDB (cluster e instâncias), Spanner (instância e banco), Firestore, Memorystore for Redis.
- BigQuery: dataset e tabela (schema JSON, partição, clustering, view).
- Filestore e conexão de acesso a serviços privados (`google_service_networking_connection`).
- Variável sensível `db_password`.
- Referências formatadas (`"projects/${google_project.x.number}"`), listas que misturam recursos do módulo e valores literais, e nomes compostos a partir do pai (`<política>/servicePerimeters/<nome>`, `<pai>/policies/<restrição>`).
- `depends_on` automático na conexão de acesso a serviços privados e na instância primária do AlloyDB.
- Modelos “Banco privado”, “Guardrails da organização” e “Analytics”.

### Corrigido
- Alinhamento do HCL igual ao `terraform fmt` quando há heredoc no meio dos atributos.
- Recursos sem nome no GCP (permissões IAM, ligações de Shared VPC, APIs) agora acusam duplicatas.

## [1.2.0] — 2026-12-03

### Adicionado
- Hierarquia: pasta (`google_folder`), projeto (`google_project`), API ativada (`google_project_service`), Shared VPC host e projeto de serviço.
- Computação: disco (`google_compute_disk`, anexável à VM em `attached_disk`), health check, instance template (com `name_prefix` e `lifecycle { create_before_destroy = true }`), grupos de instâncias zonal e regional.
- Armazenamento e eventos: bucket do Cloud Storage, tópico e assinatura Pub/Sub, gatilho Eventarc, repositório do Artifact Registry.
- VPN e Interconnect: gateway HA VPN, gateway VPN externo, túnel VPN, interface e sessão BGP do Cloud Router, anexo do Interconnect (Partner e Dedicated).
- Variáveis do módulo `org_id` e `billing_account` (com padrão nas configurações) e `vpn_shared_secret` (sensível, sem padrão).
- Campos de texto que também aceitam referência: `project` de qualquer recurso pode apontar para um `google_project` do módulo.
- `depends_on` automático nas APIs ativadas do projeto de destino.
- Menu "Adicionar" agrupado por categoria; novas faixas no diagrama.
- Modelos “Shared VPC”, “Grupo de VMs”, “Eventos e artefatos” e “HA VPN”.
- Validações dos novos recursos (ciclos de pastas, ASN 16550 no Partner Interconnect, IPs BGP, redundância do peer, liberação dos health checkers no firewall, regras de ciclo de vida, Eventarc × local do bucket, entre outras).

## [1.1.0] — 2026-12-03

### Adicionado
- Novos recursos (`hashicorp/google` 8.12.0): Cloud Router (`google_compute_router`, com BGP opcional), Cloud NAT (`google_compute_router_nat`), endereços IP regional e global (`google_compute_address`, `google_compute_global_address`), endpoints Private Service Connect para APIs do Google (`google_compute_global_forwarding_rule`) e para serviços publicados (`google_compute_forwarding_rule`), Cloud DNS (`google_dns_managed_zone`, `google_dns_record_set`).
- IP externo reservado na VM (`access_config.nat_ip`).
- Campo de referências múltiplas (ex.: `nat_ips` do Cloud NAT), com ligações no diagrama.
- Modelo “Rede privada”: Cloud Router + Cloud NAT + endpoint PSC para APIs do Google + zona DNS privada `googleapis.com`.
- Validações dos novos recursos (regiões, sub-redes, faixas, ASN, PSC, DNS).

### Corrigido
- Nomes de outputs repetidos entre recursos agora recebem sufixo (`_2`) em vez de gerar um módulo inválido.
- Criar um recurso não preenche mais `subnetwork` sozinho em campos opcionais fora da VM.

## [1.0.0] — 2026-12-02

### Adicionado
- Catálogo Google Cloud fixado em `hashicorp/google` **8.12.0**: `google_compute_network`, `google_compute_subnetwork`, `google_compute_firewall`, `google_compute_instance`.
- Formulários por recurso (campos básicos e avançados, blocos aninhados, referências, variáveis do módulo).
- Diagrama em faixas com linhagem, minimapa, busca e ligações firewall → VM por tags.
- Geração de `versions.tf`, `providers.tf`, `main.tf`, `variables.tf`, `outputs.tf`, `.terraform.lock.hcl`, `README.md` e `terraflow.json`; download em `.zip`.
- Validação: obrigatórios, nomes RFC 1035, CIDRs (sobreposição na mesma VPC), regras de firewall expostas à internet, SPOT, referências quebradas.
- Modelos “Rede básica” e “VM web”; salvamento automático no navegador; importação/exportação do projeto.
- Interface em português e inglês, tema claro/escuro.
